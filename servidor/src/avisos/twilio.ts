// WhatsApp por Twilio (15/12/2026), según la documentación oficial vigente de Twilio (leída el 15/12/2026):
//   - Messages API: POST /2010-04-01/Accounts/{sid}/Messages.json (form) con From/To "whatsapp:+…", ContentSid (HX…),
//     ContentVariables (JSON {"1": "…"}) y StatusCallback (Twilio avisa el estado con MessageStatus y ErrorCode).
//   - Content API: POST https://content.twilio.com/v1/Content (JSON: friendly_name, language, variables, types
//     {"twilio/text": {body}}), GET /v1/Content (paginado por meta.next_page_url), POST
//     /v1/Content/{sid}/ApprovalRequests/whatsapp {name, category} y GET /v1/Content/{sid}/ApprovalRequests (whatsapp:
//     name, category, status, rejection_reason). Una plantilla enviada a aprobación no se edita.
//   - Senders API v2 (la v1 se retira el 01/09/2026): GET /v2/Channels/Senders?Channel=whatsapp ("senders", sender_id
//     "whatsapp:+E164"), GET y POST /v2/Channels/Senders/{sid} con JSON {webhook: {callback_url, callback_method}}.
//   - Firma de los webhooks de Twilio (X-Twilio-Signature): HMAC-SHA1 con el Auth Token, en base64, de la URL exacta
//     más cada parámetro del form ordenado alfabéticamente (nombre + valor).
// Lo derivado se configura solo (ESTANDARES D4): al guardar las credenciales, al arrancar y cada hora se crean las
// plantillas que falten (idempotente, por nombre), se mandan a aprobación, se lee su estado y se apunta el webhook
// entrante del número a Centinela (solo si no tiene otro: nunca se pisa el de otro sistema). Nunca se compra nada.
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Contexto } from '../contexto'
import { filas, una } from '../lib/db'
import { registrarBitacora } from '../lib/bitacora'
import { leerSecreto, SECRETOS } from '../lib/parametros'
import { avisarSuperadmin } from '../comercial/emails'
import { PLANTILLAS, plantillaDe, valorVariable } from './textos'
import type { Aviso, CanalWhatsApp, ResultadoCanal } from './avisos'

/** Límite inicial de Meta para un número nuevo: destinatarios distintos en 24 horas (informe de Telemet). */
export const LIMITE_DESTINATARIOS_DIA = 250

export class ErrorTwilio extends Error {
  constructor(public estado: number, mensaje: string, public codigo?: number | null) { super(mensaje) }
}

/** E.164 ("+5491155556666") de lo que escriba la persona (espacios, guiones, paréntesis, "whatsapp:"), o null. */
export function normalizarTelefono(v: string): string | null {
  const limpio = v.trim().replace(/^whatsapp:/i, '').replace(/[\s\-().]/g, '')
  return /^\+[1-9]\d{7,14}$/.test(limpio) ? limpio : null
}

export interface CredencialesTwilio { accountSid: string; authToken: string; remitente: string }

export async function credencialesTwilio(ctx: Contexto): Promise<CredencialesTwilio | null> {
  const [accountSid, authToken, remitente] = await Promise.all([
    leerSecreto(ctx.db, ctx.cifrador, SECRETOS.twilioAccountSid), leerSecreto(ctx.db, ctx.cifrador, SECRETOS.twilioAuthToken),
    leerSecreto(ctx.db, ctx.cifrador, SECRETOS.twilioRemitente),
  ])
  return accountSid && authToken && remitente ? { accountSid, authToken, remitente } : null
}

export interface RemitenteTwilio { sid: string; sender_id: string; status?: string; webhook?: { callback_url?: string | null } | null }
export interface ContenidoTwilio { sid: string; friendly_name: string }
export interface AprobacionTwilio { name?: string; category?: string; status?: string; rejection_reason?: string | null }

export function crearClienteTwilio(f: typeof fetch, accountSid: string, authToken: string) {
  const auth = `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`
  async function pedir<T>(url: string, o: { metodo?: string; json?: unknown; form?: Record<string, string> } = {}): Promise<T> {
    const headers: Record<string, string> = { Authorization: auth, Accept: 'application/json' }
    let body: string | undefined
    if (o.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(o.json) }
    if (o.form) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(o.form).toString() }
    let r: Response
    try {
      r = await f(url, { method: o.metodo ?? (body ? 'POST' : 'GET'), headers, body, signal: AbortSignal.timeout(15_000) })
    } catch {
      throw new ErrorTwilio(0, 'Twilio no respondió (red o tiempo de espera).')
    }
    const d = await r.json().catch(() => ({})) as Record<string, unknown>
    if (!r.ok) {
      const codigo = typeof d.code === 'number' ? d.code : null
      const mensaje = typeof d.message === 'string' ? d.message.slice(0, 250) : `HTTP ${r.status}`
      throw new ErrorTwilio(r.status, `Twilio respondió ${r.status}${codigo ? ` (código ${codigo})` : ''}: ${mensaje}`, codigo)
    }
    return d as T
  }
  async function paginas<T>(url: string, maximo = 10): Promise<T[]> {
    const todos: T[] = []
    let siguiente: string | null = url
    for (let i = 0; siguiente && i < maximo; i++) {
      const d: Record<string, unknown> & { meta?: { key?: string; next_page_url?: string | null } } = await pedir(siguiente)
      const clave = d.meta?.key ?? Object.keys(d).find(k => Array.isArray(d[k])) ?? ''
      todos.push(...((d[clave] as T[] | undefined) ?? []))
      siguiente = d.meta?.next_page_url ?? null
    }
    return todos
  }
  const sid = encodeURIComponent(accountSid)
  return {
    cuenta: () => pedir<{ sid: string; status?: string }>(`https://api.twilio.com/2010-04-01/Accounts/${sid}.json`),
    remitentes: () => paginas<RemitenteTwilio>('https://messaging.twilio.com/v2/Channels/Senders?Channel=whatsapp&PageSize=50'),
    remitente: (s: string) => pedir<RemitenteTwilio>(`https://messaging.twilio.com/v2/Channels/Senders/${encodeURIComponent(s)}`),
    apuntarWebhook: (s: string, url: string) => pedir<RemitenteTwilio>(`https://messaging.twilio.com/v2/Channels/Senders/${encodeURIComponent(s)}`,
      { metodo: 'POST', json: { webhook: { callback_url: url, callback_method: 'POST' } } }),
    contenidos: () => paginas<ContenidoTwilio>('https://content.twilio.com/v1/Content?PageSize=500'),
    crearContenido: (c: { friendly_name: string; language: string; variables: Record<string, string>; types: Record<string, unknown> }) =>
      pedir<ContenidoTwilio>('https://content.twilio.com/v1/Content', { json: c }),
    pedirAprobacion: (contentSid: string, nombre: string) =>
      pedir<unknown>(`https://content.twilio.com/v1/Content/${encodeURIComponent(contentSid)}/ApprovalRequests/whatsapp`, { json: { name: nombre, category: 'UTILITY' } }),
    aprobacion: async (contentSid: string): Promise<AprobacionTwilio | null> => {
      try {
        const d = await pedir<{ whatsapp?: AprobacionTwilio }>(`https://content.twilio.com/v1/Content/${encodeURIComponent(contentSid)}/ApprovalRequests`)
        return d.whatsapp ?? null
      } catch (e) {
        if (e instanceof ErrorTwilio && e.estado === 404) return null
        throw e
      }
    },
    enviar: (m: { de: string; para: string; contentSid: string; variables: Record<string, string>; estadoUrl: string }) =>
      pedir<{ sid: string; status: string }>(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        form: { From: `whatsapp:${m.de}`, To: `whatsapp:${m.para}`, ContentSid: m.contentSid, ContentVariables: JSON.stringify(m.variables), StatusCallback: m.estadoUrl },
      }),
  }
}
export type ClienteTwilio = ReturnType<typeof crearClienteTwilio>

/** Firma de un webhook de Twilio (form): la URL exacta + cada parámetro ordenado (nombre y valor), HMAC-SHA1 en base64. */
export function firmaTwilioValida(url: string, params: Record<string, unknown>, firma: string | undefined, authToken: string): boolean {
  if (!firma) return false
  const datos = url + Object.keys(params).sort().map(k => {
    const v = params[k]
    return Array.isArray(v) ? v.map(String).sort().map(x => k + x).join('') : k + String(v ?? '')
  }).join('')
  const esperada = Buffer.from(createHmac('sha1', authToken).update(datos, 'utf8').digest('base64'))
  const recibida = Buffer.from(firma)
  return esperada.length === recibida.length && timingSafeEqual(esperada, recibida)
}

export const urlEntrante = (ctx: Contexto) => `${ctx.config.APP_URL}/api/webhooks/twilio/entrante`
export const urlEstado = (ctx: Contexto) => `${ctx.config.APP_URL}/api/webhooks/twilio/estado`

/** Una plantilla sirve si Meta la aprobó y sigue siendo UTILITY (Meta puede pasarla a MARKETING después). */
export const plantillaUsable = (p: { estado: string; categoria: string | null }) =>
  p.estado.toLowerCase() === 'approved' && (!p.categoria || p.categoria.toUpperCase() === 'UTILITY')

interface FilaPlantilla { clave: string; nombre: string; account_sid: string; content_sid: string; estado: string; categoria: string | null; motivo: string | null }

/** Manda una plantilla (alerta o confirmación) y deja todo en whatsapp_envios. Nunca reintenta: un error queda anotado. */
export async function enviarPlantilla(ctx: Contexto, p: {
  cliente: ClienteTwilio; cred: CredencialesTwilio; telefono: string; clave: string; variables: Record<string, string>
  equipoId?: string | null; eventoId?: string | null
}): Promise<ResultadoCanal> {
  const anotar = (estado: string, extra: { sid?: string; error?: string } = {}) => ctx.db.query(
    'INSERT INTO whatsapp_envios (equipo_id, evento_id, telefono, plantilla, twilio_sid, estado, error) VALUES ($1, $2, $3, $4, $5, $6, $7)',
    [p.equipoId ?? null, p.eventoId ?? null, p.telefono, p.clave, extra.sid ?? null, estado, extra.error ?? null])
  const pl = await una<FilaPlantilla>(ctx.db, 'SELECT * FROM plantillas_whatsapp WHERE clave = $1 AND account_sid = $2', [p.clave, p.cred.accountSid])
  if (!pl || !plantillaUsable(pl) || pl.nombre !== plantillaDe(p.clave)?.nombre) {
    await anotar('sin_canal')
    await registrarBitacora(ctx.db, { accion: 'whatsapp_sin_canal', entidad: 'equipo', entidadId: p.equipoId ?? null, detalle: { plantilla: p.clave, estado: pl?.estado ?? 'sin_crear' } })
    return 'sin_canal'
  }
  // Límite de Meta: destinatarios distintos en 24 horas (los que ya recibieron hoy no suman).
  const uso = await una<{ n: number; ya: boolean }>(ctx.db,
    `SELECT count(DISTINCT telefono)::int AS n, coalesce(bool_or(telefono = $1), false) AS ya FROM whatsapp_envios
     WHERE twilio_sid IS NOT NULL AND estado NOT IN ('failed', 'undelivered') AND creado_en > now() - interval '24 hours'`, [p.telefono])
  if (!uso?.ya && (uso?.n ?? 0) >= LIMITE_DESTINATARIOS_DIA) {
    await anotar('limite')
    await registrarBitacora(ctx.db, { accion: 'whatsapp_limite', entidad: 'equipo', entidadId: p.equipoId ?? null, detalle: { plantilla: p.clave, limite: LIMITE_DESTINATARIOS_DIA } })
    return 'limite'
  }
  const variables = Object.fromEntries(Object.entries(p.variables).map(([k, v]) => [k, valorVariable(v, 120)]))
  try {
    const m = await p.cliente.enviar({ de: p.cred.remitente, para: p.telefono, contentSid: pl.content_sid, variables, estadoUrl: urlEstado(ctx) })
    await anotar(m.status || 'queued', { sid: m.sid })
    ctx.integraciones.ok('whatsapp')
    return 'enviado'
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    await anotar('error', { error })
    await registrarBitacora(ctx.db, { accion: 'whatsapp_error', entidad: 'equipo', entidadId: p.equipoId ?? null, detalle: { plantilla: p.clave, error } })
    ctx.integraciones.error('whatsapp', err)
    return 'error'
  }
}

/** El canal de WhatsApp de enviarAviso, con las credenciales cargadas; null si falta cargar Twilio. */
export async function canalWhatsApp(ctx: Contexto): Promise<CanalWhatsApp | null> {
  const cred = await credencialesTwilio(ctx)
  if (!cred) return null
  const cliente = crearClienteTwilio(ctx.fetch, cred.accountSid, cred.authToken)
  return {
    async enviar(telefono: string, a: Aviso) {
      if (!a.whatsapp) return 'sin_canal'
      return enviarPlantilla(ctx, { cliente, cred, telefono, clave: a.whatsapp.plantilla, variables: a.whatsapp.variables, equipoId: a.equipoId ?? null, eventoId: a.whatsapp.eventoId ?? null })
    },
  }
}

/** La confirmación (opt-in) de un número recién cargado. Si la plantilla todavía no está aprobada, queda pendiente. */
export async function enviarConfirmacion(ctx: Contexto, equipoId: string): Promise<'enviada' | 'pendiente' | 'error'> {
  const fila = await una<{ telefono: string; nombre_equipo: string | null }>(ctx.db, 'SELECT telefono, nombre_equipo FROM whatsapp_equipos WHERE equipo_id = $1', [equipoId])
  const cred = await credencialesTwilio(ctx)
  if (!fila || !cred) return 'pendiente'
  const pl = await una<FilaPlantilla>(ctx.db, 'SELECT * FROM plantillas_whatsapp WHERE clave = $1 AND account_sid = $2', ['confirmacion', cred.accountSid])
  // Sin plantilla aprobada no se anota "sin canal" cada vez: queda pendiente y sale sola cuando Meta la apruebe.
  if (!pl || !plantillaUsable(pl)) return 'pendiente'
  const cliente = crearClienteTwilio(ctx.fetch, cred.accountSid, cred.authToken)
  const r = await enviarPlantilla(ctx, { cliente, cred, telefono: fila.telefono, clave: 'confirmacion', variables: { 1: fila.nombre_equipo || `el equipo ${equipoId}` }, equipoId })
  if (r === 'limite' || r === 'sin_canal') return 'pendiente'
  const estado = r === 'enviado' ? 'enviada' : 'error'
  await ctx.db.query(
    "UPDATE whatsapp_equipos SET confirmacion = $2, confirmacion_en = now(), confirmacion_error = $3 WHERE equipo_id = $1",
    [equipoId, estado, estado === 'error' ? 'Twilio no aceptó el mensaje (el motivo está en la bitácora)' : null])
  return estado
}

export interface EstadoWebhookEntrante { estado: 'configurado' | 'ajeno' | 'no_encontrado'; url: string; otroHost?: string | null }
export interface ResultadoWhatsApp { plantillas: { clave: string; estado: string }[]; webhook: EstadoWebhookEntrante; confirmaciones: number }

/** Lo último que dejó el mantenimiento (para Integraciones): se vuelve a calcular al arrancar y cada hora. */
let ultimoWebhook: EstadoWebhookEntrante | null = null
export const webhookEntranteActual = () => ultimoWebhook
let fallaAvisada = false

/** Crea las plantillas que falten (por nombre, sin duplicar), las manda a aprobación y anota su estado. */
async function asegurarPlantillas(ctx: Contexto, cliente: ClienteTwilio, accountSid: string): Promise<{ clave: string; estado: string }[]> {
  const guardadas = await filas<FilaPlantilla>(ctx.db, 'SELECT * FROM plantillas_whatsapp')
  let existentes: ContenidoTwilio[] | null = null
  const out: { clave: string; estado: string }[] = []
  for (const p of PLANTILLAS) {
    let fila = guardadas.find(g => g.clave === p.clave && g.account_sid === accountSid && g.nombre === p.nombre)
    if (!fila) {
      existentes ??= await cliente.contenidos()
      const ya = existentes.find(c => c.friendly_name === p.nombre)
      const contentSid = ya?.sid ?? (await cliente.crearContenido({ friendly_name: p.nombre, language: 'es', variables: p.ejemplos, types: { 'twilio/text': { body: p.cuerpo } } })).sid
      await ctx.db.query(
        `INSERT INTO plantillas_whatsapp (clave, nombre, account_sid, content_sid) VALUES ($1, $2, $3, $4)
         ON CONFLICT (clave) DO UPDATE SET nombre = EXCLUDED.nombre, account_sid = EXCLUDED.account_sid, content_sid = EXCLUDED.content_sid,
           estado = 'sin_enviar', categoria = NULL, motivo = NULL, actualizado_en = now()`,
        [p.clave, p.nombre, accountSid, contentSid])
      fila = { clave: p.clave, nombre: p.nombre, account_sid: accountSid, content_sid: contentSid, estado: 'sin_enviar', categoria: null, motivo: null }
    }
    let ap = await cliente.aprobacion(fila.content_sid)
    if (!ap?.status || ap.status === 'unsubmitted') {
      await cliente.pedirAprobacion(fila.content_sid, p.nombre)
      ap = await cliente.aprobacion(fila.content_sid)
    }
    const estado = ap?.status ?? 'received'
    if (estado !== fila.estado || (ap?.category ?? null) !== fila.categoria) {
      await ctx.db.query('UPDATE plantillas_whatsapp SET estado = $2, categoria = $3, motivo = $4, actualizado_en = now() WHERE clave = $1',
        [p.clave, estado, ap?.category ?? null, ap?.rejection_reason || null])
      await registrarBitacora(ctx.db, { accion: 'whatsapp_plantilla', entidad: 'plantilla', entidadId: p.nombre, detalle: { estado, categoria: ap?.category ?? null, motivo: ap?.rejection_reason || null } })
    }
    out.push({ clave: p.clave, estado })
  }
  return out
}

/** Apunta el webhook entrante del número a Centinela, solo si está vacío: si ya tiene otro (otro sistema), no se toca. */
async function asegurarWebhookEntrante(ctx: Contexto, cliente: ClienteTwilio, remitente: string): Promise<EstadoWebhookEntrante> {
  const url = urlEntrante(ctx)
  const s = (await cliente.remitentes()).find(x => x.sender_id === `whatsapp:${remitente}`)
  if (!s) return { estado: 'no_encontrado', url }
  const actual = (await cliente.remitente(s.sid)).webhook?.callback_url ?? ''
  if (actual === url) return { estado: 'configurado', url }
  if (actual) {
    let otroHost: string | null = null
    try { otroHost = new URL(actual).host } catch { /* no es una URL */ }
    return { estado: 'ajeno', url, otroHost }
  }
  await cliente.apuntarWebhook(s.sid, url)
  await registrarBitacora(ctx.db, { accion: 'whatsapp_webhook_configurado', entidad: 'integracion', entidadId: SECRETOS.twilioRemitente, detalle: { url } })
  return { estado: 'configurado', url }
}

/**
 * Lo derivado de las credenciales de Twilio (D4): plantillas, aprobación, webhook entrante y las confirmaciones que
 * esperaban la aprobación. Al guardar, al arrancar y cada hora; si falla, al semáforo y un aviso a Eric por tanda.
 */
export async function mantenerWhatsApp(ctx: Contexto, motivo: string): Promise<ResultadoWhatsApp | null> {
  const cred = await credencialesTwilio(ctx)
  if (!cred) return null
  const cliente = crearClienteTwilio(ctx.fetch, cred.accountSid, cred.authToken)
  try {
    const plantillas = await asegurarPlantillas(ctx, cliente, cred.accountSid)
    const webhook = await asegurarWebhookEntrante(ctx, cliente, cred.remitente)
    ultimoWebhook = webhook
    let confirmaciones = 0
    const pendientes = await filas<{ equipo_id: string }>(ctx.db, "SELECT equipo_id FROM whatsapp_equipos WHERE confirmacion = 'pendiente' ORDER BY creado_en LIMIT 50")
    for (const p of pendientes) if (await enviarConfirmacion(ctx, p.equipo_id) === 'enviada') confirmaciones++
    ctx.integraciones.ok('whatsapp_plantillas')
    fallaAvisada = false
    return { plantillas, webhook, confirmaciones }
  } catch (err) {
    ctx.integraciones.error('whatsapp_plantillas', err)
    ctx.log.warn({ err, motivo }, 'No se pudieron mantener las plantillas de WhatsApp')
    if (!fallaAvisada) {
      fallaAvisada = true
      await avisarSuperadmin(ctx, {
        asunto: 'Centinela: falló la configuración de WhatsApp (Twilio)', titulo: 'WhatsApp de Centinela',
        texto: `No se pudieron crear o revisar las plantillas de WhatsApp en Twilio: ${err instanceof Error ? err.message : String(err)}\n\nSe reintenta sola cada hora. Mientras tanto, las alertas salen por email.`,
        boton: { texto: 'Abrir Integraciones', ruta: '/admin/integraciones' },
      })
    }
    throw err
  }
}

/** Lo que responde un cliente al número (sin bot). "BAJA" borra el número de sus equipos y se le confirma. */
export async function guardarWhatsAppRecibido(ctx: Contexto, b: Record<string, unknown>): Promise<{ respuesta: string | null }> {
  const de = normalizarTelefono(String(b.From ?? '')) ?? String(b.From ?? '').slice(0, 40)
  const texto = typeof b.Body === 'string' ? b.Body.slice(0, 1600) : null
  const r = await ctx.db.query(
    'INSERT INTO whatsapp_recibidos (twilio_sid, de, perfil, texto, adjuntos) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (twilio_sid) DO NOTHING',
    [typeof b.MessageSid === 'string' ? b.MessageSid : null, de, typeof b.ProfileName === 'string' ? b.ProfileName.slice(0, 120) : null, texto, Number(b.NumMedia) || 0])
  if (!r.rowCount) return { respuesta: null }
  await registrarBitacora(ctx.db, { accion: 'whatsapp_recibido', entidad: 'whatsapp', entidadId: de, detalle: { texto: texto?.slice(0, 120) ?? null } })
  const pedido = (texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase()
  if (!['BAJA', 'STOP'].includes(pedido)) return { respuesta: null }
  const borrados = await ctx.db.query<{ equipo_id: string }>('DELETE FROM whatsapp_equipos WHERE telefono = $1 RETURNING equipo_id', [de])
  await registrarBitacora(ctx.db, { accion: 'whatsapp_baja', entidad: 'whatsapp', entidadId: de, detalle: { equipos: borrados.rows.map(x => x.equipo_id) } })
  return { respuesta: borrados.rowCount ? 'Listo: no te vamos a mandar más alertas por WhatsApp a este número. Las seguís recibiendo por email.' : null }
}

/** El aviso de estado de Twilio de cada mensaje (queued, sent, delivered, read, failed, undelivered). */
export async function aplicarEstadoWhatsApp(ctx: Contexto, b: Record<string, unknown>): Promise<void> {
  const sid = typeof b.MessageSid === 'string' ? b.MessageSid : null
  const estado = typeof b.MessageStatus === 'string' ? b.MessageStatus.slice(0, 30) : null
  if (!sid || !estado) return
  const codigo = b.ErrorCode ? String(b.ErrorCode).slice(0, 20) : null
  const r = await ctx.db.query<{ equipo_id: string | null; plantilla: string }>(
    'UPDATE whatsapp_envios SET estado = $2, error = coalesce($3, error), actualizado_en = now() WHERE twilio_sid = $1 RETURNING equipo_id, plantilla',
    [sid, estado, codigo ? `Código ${codigo}` : null])
  const fila = r.rows[0]
  if (fila && ['failed', 'undelivered'].includes(estado)) {
    await registrarBitacora(ctx.db, { accion: 'whatsapp_no_entregado', entidad: 'equipo', entidadId: fila.equipo_id, detalle: { plantilla: fila.plantilla, estado, codigo } })
    ctx.integraciones.error('whatsapp', `Un WhatsApp no se entregó (${estado}${codigo ? `, código ${codigo}` : ''})`)
  }
}
