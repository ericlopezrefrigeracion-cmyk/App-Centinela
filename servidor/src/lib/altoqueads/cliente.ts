// Cliente AltoqueAds para el servidor del producto (Node 18+, sin dependencias): cada evento (registro, primer pago,
// pago, consulta, solicitud…) se encola y sale en segundo plano a AltoqueAds (que lo sube a Google Ads) y, si está
// configurado, a Google Analytics 4 por Measurement Protocol. Cola persistente (cola.ts) con reintentos: nunca
// bloquea ni demora el registro, el pago ni la consulta. El producto no guarda ninguna clave de Google Ads.
//
//   const ak = crearClienteAltoqueads({ url, token, ga4: { measurementId, apiSecret }, cola, ahoraMs: () => Date.now() })
//   await ak.registrar({ id: `registro:${org.id}`, tipo: 'registro', atribucion: org.atribucion, emailSha256: emailSha256(email) })
//   setInterval(() => void ak.procesar(), 60_000)   // y un latido cada tanto: ak.latido()
import { createHash } from 'node:crypto'
import type { Atribucion } from './atribucion'
import type { Cola, Destino, FilaCola } from './cola'

/** Lo que el producto avisa. Mismo contrato que /api/ingest/events (docs/EVENTOS.md de AltoqueAds). */
export interface EventoProducto {
  /** Único por proyecto: "registro:<org>", "pago:<id de Mercado Pago>"… */
  id: string
  /** registro, primer_pago, pago, consulta, solicitud, activacion, baja… (minúsculas). */
  tipo: string
  subtipo?: string
  /** Cuándo pasó (ms). Si no viene, ahora. */
  ocurridoMs?: number
  /** Id del usuario/cuenta en el producto (nunca email ni nombre). */
  usuario?: string
  /** Id de la conversión para Google Ads (si no, el id). */
  orderId?: string
  valor?: number
  moneda?: string
  /** La atribución de primer contacto guardada en la cuenta/organización. */
  atribucion?: Atribucion | null
  /** SHA-256 del email normalizado (emailSha256), solo si la Política aceptada lo permite. */
  emailSha256?: string | null
  /** Parámetros extra para GA4 (no van a AltoqueAds). */
  ga4?: Record<string, string | number>
}

export interface OpcionesCliente {
  /** https://ads.altoque.pro/api/ingest/events (PANEL_ANUNCIOS_URL). */
  url: string
  /** Token del proyecto (PANEL_ANUNCIOS_TOKEN). */
  token: string
  /** GA4_MEASUREMENT_ID y GA4_API_SECRET; sin esto no se manda nada a GA4. */
  ga4?: { measurementId: string; apiSecret: string } | null
  cola: Cola
  /** El reloj del producto (ms): el módulo no lee la hora por su cuenta. */
  ahoraMs: () => number
  fetch?: typeof fetch
  /** Dónde avisar lo que falla (sin datos personales). */
  log?: (mensaje: string, datos?: Record<string, unknown>) => void
  /** Tipos de evento que no van a GA4 (por ejemplo, los que el navegador ya manda). */
  sinGa4?: string[]
  /** ms → ISO 8601 con zona (por defecto, en UTC). */
  isoDeMs?: (ms: number) => string
}

/** Nombre del evento de GA4 para cada tipo (los mismos que marca como clave el alta de AltoqueAds). */
export const EVENTO_GA4: Record<string, string> = {
  registro: 'sign_up', primer_pago: 'primera_venta', pago: 'purchase', consulta: 'consulta', solicitud: 'generate_lead',
}

/** Intentos antes de dar un envío por fallido (queda en la cola con el error, para revisarlo). */
export const INTENTOS_MAXIMOS = 10
/** Minutos de espera según los intentos fallidos: 1, 5, 15 min, 1, 3, 6, 12 h. */
export function esperaMinutos(intentos: number): number {
  const esperas = [1, 5, 15, 60, 180, 360, 720]
  return esperas[Math.min(Math.max(intentos - 1, 0), esperas.length - 1)]!
}
const EVENTOS_POR_ENVIO = 500
const TIEMPO_MAXIMO_MS = 10_000
/** Lo más viejo que acepta el Measurement Protocol (72 horas). */
const MS_MAXIMO_GA4 = 72 * 3_600_000

/**
 * El email como lo pide Google: sin espacios, en minúsculas y, en gmail.com/googlemail.com, sin los puntos antes de la
 * arroba; después SHA-256 en hexadecimal. Nunca mandar el email en claro.
 */
export function emailSha256(email: string): string {
  let e = email.trim().toLowerCase()
  const [usuario, dominio] = e.split('@')
  if (usuario && (dominio === 'gmail.com' || dominio === 'googlemail.com')) e = `${usuario.replace(/\./g, '')}@${dominio}`
  return createHash('sha256').update(e).digest('hex')
}

/** Instante (ms) → ISO 8601 en UTC. Es el único lugar del módulo que arma una fecha: si el producto tiene su propia
 * utilidad de fechas (un guardián que no deja usar Date), la pasa en opciones.isoDeMs. */
export const isoDeMsUtc = (ms: number): string => new Date(ms).toISOString()

/** El evento como lo recibe /api/ingest/events. */
export function cuerpoAltoqueads(e: EventoProducto, ahoraMs: number, isoDeMs: (ms: number) => string = isoDeMsUtc) {
  const a = e.atribucion ?? {}
  return {
    id: e.id, tipo: e.tipo,
    ...(e.subtipo ? { subtipo: e.subtipo } : {}),
    ...(e.usuario ? { usuario: e.usuario } : {}),
    fecha: isoDeMs(e.ocurridoMs ?? ahoraMs),
    ...(e.orderId ? { order_id: e.orderId } : {}),
    ...(e.valor !== undefined ? { valor: e.valor, moneda: e.moneda ?? 'ARS' } : {}),
    ...(a.gclid ? { gclid: a.gclid } : {}),
    ...(a.gbraid ? { gbraid: a.gbraid } : {}),
    ...(a.wbraid ? { wbraid: a.wbraid } : {}),
    ...(a.utm ? { utm: a.utm } : {}),
    ...(a.landing ? { landing: a.landing } : {}),
    ...(e.emailSha256 ? { email_sha256: e.emailSha256 } : {}),
  }
}

/** El cuerpo del Measurement Protocol de un evento (con la campaña de primer contacto como parámetros). */
export function cuerpoGa4(e: EventoProducto, ahoraMs: number) {
  const a = e.atribucion ?? {}
  const conCookie = !!a.gaClientId
  // Sin la cookie _ga: un client_id propio y fijo del usuario (sin consentimiento de publicidad).
  const clientId = a.gaClientId ?? `${parseInt(createHash('sha256').update(e.usuario ?? e.id).digest('hex').slice(0, 8), 16)}.1`
  const campana: Record<string, string> = {}
  if (a.gclid) campana.gclid = a.gclid
  if (a.gbraid) campana.gbraid = a.gbraid
  if (a.wbraid) campana.wbraid = a.wbraid
  for (const [k, v] of Object.entries(a.utm ?? {})) if (v) campana[`utm_${k}`] = v
  if (a.landing) campana.landing = a.landing
  for (const k of Object.keys(campana)) campana[k] = campana[k]!.slice(0, 100)
  const consentimiento = conCookie ? 'GRANTED' : 'DENIED'
  return {
    client_id: clientId,
    timestamp_micros: (e.ocurridoMs ?? ahoraMs) * 1000,
    consent: { ad_user_data: consentimiento, ad_personalization: consentimiento },
    events: [{
      name: EVENTO_GA4[e.tipo] ?? e.tipo,
      params: {
        ...campana,
        ...(e.valor !== undefined ? { value: e.valor, currency: e.moneda ?? 'ARS' } : {}),
        ...(e.tipo === 'pago' || e.tipo === 'primer_pago' ? { transaction_id: e.orderId ?? e.id } : {}),
        ...(e.ga4 ?? {}),
        engagement_time_msec: 1,
      },
    }],
  }
}

export function crearClienteAltoqueads(o: OpcionesCliente) {
  const pedir = o.fetch ?? fetch
  const log = o.log ?? (() => {})
  let enCurso: Promise<void> | null = null

  /** Encola el evento (AltoqueAds y, si corresponde, GA4). No espera a nadie: nunca frena al producto. */
  async function registrar(e: EventoProducto): Promise<void> {
    const ahora = o.ahoraMs()
    const conTiempo = { ...e, ocurridoMs: e.ocurridoMs ?? ahora }
    const filas: { id: string; destino: Destino; datos: unknown; proximoMs: number }[] = [{ id: `altoqueads:${e.id}`, destino: 'altoqueads', datos: conTiempo, proximoMs: ahora }]
    if (o.ga4 && !(o.sinGa4 ?? []).includes(e.tipo)) filas.push({ id: `ga4:${e.id}`, destino: 'ga4', datos: conTiempo, proximoMs: ahora })
    await o.cola.agregar(filas)
  }

  async function reintentar(f: FilaCola, error: string): Promise<void> {
    const intentos = f.intentos + 1
    if (intentos >= INTENTOS_MAXIMOS) {
      await o.cola.marcar(f.id, { estado: 'fallido', intentos, error })
      log('cliente-altoqueads: envío fallido después de los reintentos', { id: f.id, error })
      return
    }
    await o.cola.marcar(f.id, { estado: 'pendiente', intentos, proximoMs: o.ahoraMs() + esperaMinutos(intentos) * 60_000, error })
  }

  async function enviarAltoqueads(filas: FilaCola[]): Promise<void> {
    const ahora = o.ahoraMs()
    let r: Response
    try {
      r = await pedir(o.url, {
        method: 'POST', headers: { Authorization: `Bearer ${o.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventos: filas.map(f => cuerpoAltoqueads(f.datos as EventoProducto, ahora, o.isoDeMs)) }), signal: AbortSignal.timeout(TIEMPO_MAXIMO_MS),
      })
    } catch (err) {
      for (const f of filas) await reintentar(f, `sin respuesta: ${err instanceof Error ? err.message : String(err)}`)
      return
    }
    if (r.ok) { for (const f of filas) await o.cola.marcar(f.id, { estado: 'enviado', error: null }); return }
    const texto = (await r.text().catch(() => '')).slice(0, 300)
    // 400: un evento mal armado. Si es un lote, de a uno para que no frene a los demás; si es uno, queda fallido.
    if (r.status === 400 || r.status === 413) {
      if (filas.length > 1) { for (const f of filas) await enviarAltoqueads([f]); return }
      await o.cola.marcar(filas[0]!.id, { estado: 'fallido', intentos: filas[0]!.intentos + 1, error: `AltoqueAds respondió ${r.status}: ${texto}` })
      log('cliente-altoqueads: AltoqueAds rechazó un evento', { id: filas[0]!.id, estado: r.status })
      return
    }
    // 401 (token mal cargado), 429 o 5xx: se reintenta más tarde.
    if (r.status === 401) log('cliente-altoqueads: AltoqueAds rechazó el token (revisá PANEL_ANUNCIOS_TOKEN)')
    for (const f of filas) await reintentar(f, `AltoqueAds respondió ${r.status}: ${texto}`)
  }

  async function enviarGa4(f: FilaCola): Promise<void> {
    if (!o.ga4) return
    const e = f.datos as EventoProducto
    // Measurement Protocol no acepta eventos de más de 72 horas: si quedó tanto en la cola, ya no sale.
    if (o.ahoraMs() - (e.ocurridoMs ?? 0) > MS_MAXIMO_GA4) { await o.cola.marcar(f.id, { estado: 'fallido', error: 'más de 72 horas: GA4 ya no lo acepta' }); return }
    try {
      const r = await pedir(`https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(o.ga4.measurementId)}&api_secret=${encodeURIComponent(o.ga4.apiSecret)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpoGa4(e, o.ahoraMs())), signal: AbortSignal.timeout(TIEMPO_MAXIMO_MS),
      })
      // GA4 contesta 2xx aunque el evento no sirva (no hay detalle): 2xx es enviado.
      if (r.ok) await o.cola.marcar(f.id, { estado: 'enviado', error: null })
      else await reintentar(f, `GA4 respondió ${r.status}`)
    } catch (err) {
      await reintentar(f, `GA4 sin respuesta: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  /** Manda lo pendiente (AltoqueAds en lotes de hasta 500, GA4 de a uno). Si ya hay una vuelta en curso, espera esa. */
  function procesar(): Promise<void> {
    enCurso ??= (async () => {
      for (;;) {
        const filas = await o.cola.pendientes('altoqueads', o.ahoraMs(), EVENTOS_POR_ENVIO)
        if (!filas.length) break
        await enviarAltoqueads(filas)
        if (filas.length < EVENTOS_POR_ENVIO) break
      }
      for (const f of await o.cola.pendientes('ga4', o.ahoraMs(), 200)) await enviarGa4(f)
    })().catch(err => log('cliente-altoqueads: falló una vuelta de la cola', { error: err instanceof Error ? err.message : String(err) })).finally(() => { enCurso = null })
    return enCurso
  }

  /** Avisa a AltoqueAds que el sitio está vivo aunque no haya eventos (un lote vacío). Devuelve si lo aceptó. */
  async function latido(): Promise<boolean> {
    try {
      const r = await pedir(o.url, { method: 'POST', headers: { Authorization: `Bearer ${o.token}`, 'Content-Type': 'application/json' }, body: '{"eventos":[]}', signal: AbortSignal.timeout(TIEMPO_MAXIMO_MS) })
      return r.ok
    } catch { return false }
  }

  return { registrar, procesar, latido }
}
