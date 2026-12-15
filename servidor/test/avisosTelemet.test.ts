// Alertas de Telemet por WhatsApp y email (15/12/2026) contra Postgres real, con Telemet y Twilio falsos (nunca sale un
// WhatsApp ni un email de verdad): el receptor firmado (vector del informe de Telemet), el dedupe, la política de avisos
// viejos y de episodios cerrados, el bloqueo por vigencia, el canal de Twilio con sus plantillas, el límite diario, las
// respuestas al número (firma de Twilio con el ejemplo de su documentación) y el número de cada equipo en la app.
import { createHmac, randomUUID } from 'node:crypto'
import request from 'supertest'
import { Secret, TOTP } from 'otpauth'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { guardarSecreto, SECRETOS } from '../src/lib/parametros'
import { firmaValida, procesarEventoTelemet } from '../src/avisos/telemet'
import { firmaTwilioValida, LIMITE_DESTINATARIOS_DIA, mantenerWhatsApp, normalizarTelefono } from '../src/avisos/twilio'
import { mensajeAlerta, PLANTILLAS, TIPOS_ALERTA } from '../src/avisos/textos'
import { formatearDecimal, formatearDuracion } from '../src/lib/fecha'
import type { CanalWhatsApp } from '../src/avisos/avisos'
import { crearArnes, EMAIL_ADMIN, type Arnes } from './arnes'

// ─── Vector de prueba del informe de Telemet (cuerpo exacto, en una línea) ───
const SECRETO_VECTOR = 'secreto-solo-para-pruebas-no-usar-en-produccion'
const HORA_VECTOR = '1797184805'
const CUERPO_VECTOR = '{"id":"6f1c2b1e-0000-4000-8000-000000000001","tipo":"alerta","ocurrido_en":"2026-12-13T18:00:05Z","datos":{"alerta_id":1234,"equipo_id":"3f2a9c4e-8b1d-4e6f-9a2b-1c3d5e7f9a0b","serie":"00b20198","nombre_equipo":"Cámara de frío 1","usuario_id":"duenio@ejemplo.com","destinatarios":[{"usuario_id":"duenio@ejemplo.com","mail":"duenio@ejemplo.com"},{"usuario_id":"tecnico@ejemplo.com","mail":"tecnico@ejemplo.com"}],"tipo":"temperatura_alta","valor":9.4,"minimo":2.0,"maximo":8.0,"unidad":"°C","inicio":"2026-12-13T18:00:05Z","fin":null}}'
const FIRMA_VECTOR = 'sha256=2122c466dca711e209a03b6095072b172e445475911a141e93e3b1c1cd9f64fd'

// ─── Twilio falso ───
const ACCOUNT_SID = `AC${'0'.repeat(32)}`
const AUTH_TOKEN = 'token-de-prueba-de-twilio-123'
const REMITENTE = '+5491100000000'
const SENDER_SID = `XE${'a'.repeat(32)}`
const twilio = {
  llamadas: [] as { url: string; metodo: string; cuerpo: string }[],
  contenidos: [] as { sid: string; friendly_name: string }[],
  aprobaciones: new Map<string, { status: string; category: string }>(),
  webhook: null as string | null,
}
// ─── Telemet falso: cada token es una cuenta con sus equipos y su rol ───
const cuentas = new Map<string, { mail: string; equipos: { id: string; nombre: string; rol: string }[] }>([
  ['token-propietario-1', { mail: 'propietario@prueba.com', equipos: [{ id: 'eq-propio-1', nombre: 'Heladera', rol: 'propietario' }, { id: 'eq-ajeno-1', nombre: 'Otra', rol: 'lector' }] }],
])
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json' } })
const falso = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url)
  const metodo = init?.method ?? 'GET'
  const cuerpo = typeof init?.body === 'string' ? init.body : ''
  if (u.startsWith('https://api.telemet.prueba')) {
    const token = new Headers(init?.headers).get('authorization')?.replace(/^Bearer /, '') ?? ''
    const c = cuentas.get(token)
    if (!c) return json({ detail: 'no' }, 401)
    if (u.endsWith('/app/perfil')) return json({ mail: c.mail, nombre: 'Ana' })
    if (u.endsWith('/app/equipos')) return json(c.equipos.map(e => ({ equipo: { id: e.id, nombre: e.nombre }, rol: e.rol })))
    return json({})
  }
  twilio.llamadas.push({ url: u, metodo, cuerpo })
  if (/\/Accounts\/AC\w+\.json$/.test(u)) return json({ sid: ACCOUNT_SID, status: 'active' })
  if (u.startsWith('https://messaging.twilio.com/v2/Channels/Senders?')) return json({ senders: [{ sid: SENDER_SID, sender_id: `whatsapp:${REMITENTE}` }], meta: { key: 'senders', next_page_url: null } })
  if (u === `https://messaging.twilio.com/v2/Channels/Senders/${SENDER_SID}`) {
    if (metodo === 'POST') twilio.webhook = (JSON.parse(cuerpo) as { webhook: { callback_url: string } }).webhook.callback_url
    return json({ sid: SENDER_SID, sender_id: `whatsapp:${REMITENTE}`, webhook: { callback_url: twilio.webhook } })
  }
  if (u.startsWith('https://content.twilio.com/v1/Content?')) return json({ contents: twilio.contenidos, meta: { key: 'contents', next_page_url: null } })
  if (u === 'https://content.twilio.com/v1/Content' && metodo === 'POST') {
    const c = { sid: `HX${String(twilio.contenidos.length + 1).padStart(32, '0')}`, friendly_name: (JSON.parse(cuerpo) as { friendly_name: string }).friendly_name }
    twilio.contenidos.push(c)
    return json(c, 201)
  }
  const ap = /\/v1\/Content\/(HX\w+)\/ApprovalRequests(\/whatsapp)?$/.exec(u)
  if (ap) {
    if (ap[2]) { twilio.aprobaciones.set(ap[1]!, { status: 'received', category: 'UTILITY' }); return json({}, 201) }
    return json({ whatsapp: twilio.aprobaciones.get(ap[1]!) ?? { status: 'unsubmitted' } })
  }
  if (/\/Messages\.json$/.test(u)) return json({ sid: `SM${randomUUID().replace(/-/g, '')}`, status: 'queued' }, 201)
  return json({ message: 'no encontrado' }, 404)
}) as typeof fetch

let a: Arnes
const SECRETO = 'secreto-del-webhook-de-telemet-123'

const esperar = async (cond: () => Promise<boolean>, ms = 5000) => {
  // performance.now: con la fecha falsa (vector de Telemet) Date.now no avanza.
  const hasta = performance.now() + ms
  while (performance.now() < hasta) { if (await cond()) return; await new Promise(r => setTimeout(r, 50)) }
  throw new Error('No se cumplió a tiempo')
}
const estadoDe = async (id: string) => (await a.db.query('SELECT estado, resultado FROM eventos_telemet WHERE id = $1', [id])).rows[0] as { estado: string; resultado: Record<string, unknown> } | undefined
const procesado = (id: string) => esperar(async () => ['procesado', 'ignorado', 'error'].includes((await estadoDe(id))?.estado ?? ''))
const contar = async (sql: string, p: unknown[] = []) => (await a.db.query(sql, p)).rows[0].n as number

/** Un aviso firmado como lo firma Telemet, con la hora de ahora. */
function aviso(cuerpo: object, o: { secreto?: string; hora?: number; firma?: string; id?: string } = {}) {
  const texto = JSON.stringify(cuerpo)
  const hora = String(o.hora ?? Math.floor(Date.now() / 1000))
  const firma = o.firma ?? `sha256=${createHmac('sha256', o.secreto ?? SECRETO).update(`${hora}.${texto}`).digest('hex')}`
  return request(a.app).post('/api/webhooks/telemet').set('Content-Type', 'application/json')
    .set('X-Telemet-Evento', o.id ?? (cuerpo as { id: string }).id).set('X-Telemet-Hora', hora).set('X-Telemet-Firma', firma).send(texto)
}
function alerta(datos: Record<string, unknown> = {}, ocurrido = new Date().toISOString()) {
  return {
    id: randomUUID(), tipo: 'alerta', ocurrido_en: ocurrido,
    datos: {
      alerta_id: 1, equipo_id: 'eq-1', serie: '00aa11bb', nombre_equipo: 'Cámara 1', usuario_id: 'nadie@prueba.com',
      destinatarios: [{ usuario_id: 'nadie@prueba.com', mail: 'nadie@prueba.com' }], tipo: 'sin_conexion', valor: null, minimo: 2, maximo: 8, unidad: '°C',
      inicio: ocurrido, fin: null, ...datos,
    },
  }
}

async function sesion(): Promise<string[]> {
  await request(a.app).post('/api/auth/recuperar').send({ email: EMAIL_ADMIN })
  const token = /token=([A-Za-z0-9_-]+)/.exec(a.correo.enviados.filter(m => m.para === EMAIL_ADMIN).at(-1)!.html)![1]!
  await request(a.app).post('/api/auth/restablecer').send({ token, contrasena: 'contraseña-de-prueba-larga' })
  const r1 = await request(a.app).post('/api/auth/ingresar').send({ email: EMAIL_ADMIN, contrasena: 'contraseña-de-prueba-larga' })
  const codigo = new TOTP({ secret: Secret.fromBase32(r1.body.secreto) }).generate()
  return (await request(a.app).post('/api/auth/2fa').send({ desafio: r1.body.desafio, codigo })).headers['set-cookie'] as unknown as string[]
}

beforeAll(async () => {
  a = await crearArnes({ fetch: falso })
  await guardarSecreto(a.db, a.ctx.cifrador, SECRETOS.telemetWebhook, SECRETO)
})
afterAll(async () => { vi.useRealTimers(); await a?.cerrar() })

describe('firma de Telemet', () => {
  it('el vector del informe de Telemet da la firma esperada, y otro secreto no', () => {
    expect(firmaValida(CUERPO_VECTOR, HORA_VECTOR, FIRMA_VECTOR, [SECRETO_VECTOR])).toBe(true)
    expect(firmaValida(CUERPO_VECTOR, HORA_VECTOR, FIRMA_VECTOR, ['otro-secreto', SECRETO_VECTOR])).toBe(true)
    expect(firmaValida(CUERPO_VECTOR, HORA_VECTOR, FIRMA_VECTOR, ['otro-secreto'])).toBe(false)
    expect(firmaValida(CUERPO_VECTOR, '1797184806', FIRMA_VECTOR, [SECRETO_VECTOR])).toBe(false)
    expect(firmaValida(CUERPO_VECTOR, HORA_VECTOR, 'sha256=corta', [SECRETO_VECTOR])).toBe(false)
  })

  it('el vector entero contra el receptor: 200, guardado y email a los dos destinatarios', async () => {
    await guardarSecreto(a.db, a.ctx.cifrador, SECRETOS.telemetWebhook, SECRETO_VECTOR)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Number(HORA_VECTOR) * 1000 + 3000)
    try {
      const r = await request(a.app).post('/api/webhooks/telemet').set('Content-Type', 'application/json')
        .set('X-Telemet-Evento', '6f1c2b1e-0000-4000-8000-000000000001').set('X-Telemet-Hora', HORA_VECTOR).set('X-Telemet-Firma', FIRMA_VECTOR).send(CUERPO_VECTOR)
      expect(r.status).toBe(200)
      await procesado('6f1c2b1e-0000-4000-8000-000000000001')
    } finally {
      vi.useRealTimers()
      // Se vuelve al secreto de las demás pruebas (guardado directo, sin rotación).
      await guardarSecreto(a.db, a.ctx.cifrador, SECRETOS.telemetWebhook, SECRETO)
    }
    expect((await estadoDe('6f1c2b1e-0000-4000-8000-000000000001'))).toMatchObject({ estado: 'procesado', resultado: { email: 'enviado', whatsapp: 'sin_numero', destinatarios: 2 } })
    const mails = a.correo.enviados.filter(m => m.asunto === 'Temperatura alta en Cámara de frío 1')
    expect(mails.map(m => m.para).sort()).toEqual(['duenio@ejemplo.com', 'tecnico@ejemplo.com'])
    // 9.4 → "9,4 °C" y máximo 8.0 → "8 °C" (coma decimal, sin ",0").
    expect(mails[0]!.texto).toContain('marca 9,4 °C, por encima del máximo de 8 °C')
  })
})

describe('receptor POST /api/webhooks/telemet', () => {
  it('sin cabeceras → 400; hora vieja → 401; firma inválida → 401; id distinto del de la cabecera → 400', async () => {
    const c = alerta()
    await request(a.app).post('/api/webhooks/telemet').set('Content-Type', 'application/json').send(JSON.stringify(c)).expect(400)
    await aviso(c, { hora: Math.floor(Date.now() / 1000) - 301 }).expect(401)
    await aviso(c, { secreto: 'otro-secreto-cualquiera' }).expect(401)
    await aviso(c, { id: randomUUID() }).expect(400)
    await aviso({ ...c, ocurrido_en: 'ayer' }).expect(400)
    expect(await contar('SELECT count(*)::int AS n FROM eventos_telemet WHERE id = $1', [c.id])).toBe(0)
  })

  it('el mismo aviso dos veces: se guarda y se avisa una sola vez', async () => {
    const c = alerta({ equipo_id: 'eq-dup', nombre_equipo: 'Duplicado', usuario_id: 'dup@prueba.com', destinatarios: [{ usuario_id: 'dup@prueba.com', mail: 'dup@prueba.com' }] })
    await aviso(c).expect(200)
    const r2 = await aviso(c).expect(200)
    expect(r2.body.repetido).toBe(true)
    await procesado(c.id)
    expect(a.correo.enviados.filter(m => m.para === 'dup@prueba.com')).toHaveLength(1)
  })

  it('equipo no vigente: guardado y bloqueado, no sale nada', async () => {
    await a.db.query("INSERT INTO clientes (mail, origen, origen_motivo, gratis_hasta) VALUES ('vencido@prueba.com', 'existente', 'prueba', '2020-01-01')")
    const c = alerta({ equipo_id: 'eq-vencido', usuario_id: 'vencido@prueba.com', destinatarios: [{ usuario_id: 'vencido@prueba.com', mail: 'vencido@prueba.com' }] })
    await aviso(c).expect(200)
    await procesado(c.id)
    expect((await estadoDe(c.id))!.resultado).toMatchObject({ email: 'bloqueado', cuentaConocida: true })
    expect(a.correo.enviados.some(m => m.para === 'vencido@prueba.com')).toBe(false)
    expect(await contar("SELECT count(*)::int AS n FROM bitacora WHERE accion = 'aviso_bloqueado'")).toBeGreaterThanOrEqual(1)
  })

  it('tipo de aviso o de alerta desconocido: 200 y a la bitácora, sin mandar nada', async () => {
    const otro = { id: randomUUID(), tipo: 'equipo_nuevo', ocurrido_en: new Date().toISOString(), datos: { lo: 'que sea' } }
    await aviso(otro).expect(200)
    await procesado(otro.id)
    expect((await estadoDe(otro.id))!.estado).toBe('ignorado')
    const raro = alerta({ tipo: 'bateria_baja' })
    await aviso(raro).expect(200)
    await procesado(raro.id)
    expect((await estadoDe(raro.id))).toMatchObject({ estado: 'ignorado', resultado: { motivo: 'tipo_alerta_desconocido' } })
    expect(await contar("SELECT count(*)::int AS n FROM bitacora WHERE accion IN ('telemet_aviso_desconocido', 'telemet_alerta_desconocida')")).toBe(2)
  })

  it('el secreto anterior vale 7 días después de reemplazarlo; después, no', async () => {
    await guardarSecreto(a.db, a.ctx.cifrador, SECRETOS.telemetWebhookAnterior, 'secreto-anterior-de-telemet-1')
    await aviso(alerta(), { secreto: 'secreto-anterior-de-telemet-1' }).expect(200)
    await a.db.query("UPDATE secretos SET actualizado_en = now() - interval '8 days' WHERE clave = $1", [SECRETOS.telemetWebhookAnterior])
    await aviso(alerta(), { secreto: 'secreto-anterior-de-telemet-1' }).expect(401)
    await aviso(alerta()).expect(200)
  })
})

describe('política de avisos viejos y episodios', () => {
  it('ocurrido hace más de 30 minutos: email sí, WhatsApp no', async () => {
    await a.db.query("INSERT INTO whatsapp_equipos (equipo_id, telefono, cargado_por) VALUES ('EQ-VIEJO', '+5491122223333', 'x@prueba.com')")
    const enviados: string[] = []
    const canal: CanalWhatsApp = { async enviar(t) { enviados.push(t); return 'enviado' } }
    const hace31 = new Date(Date.now() - 31 * 60_000).toISOString()
    const c = alerta({ equipo_id: 'eq-viejo', usuario_id: 'viejo@prueba.com', destinatarios: [{ usuario_id: 'viejo@prueba.com', mail: 'viejo@prueba.com' }] }, hace31)
    await a.ctx.db.query('INSERT INTO eventos_telemet (id, tipo, tipo_alerta, equipo_id, ocurrido_en, inicio, cuerpo) VALUES ($1, $2, $3, $4, $5, $5, $6)',
      [c.id, 'alerta', 'sin_conexion', 'EQ-VIEJO', hace31, JSON.stringify(c)])
    await procesarEventoTelemet(a.ctx, c.id, { canal })
    expect(enviados).toEqual([])
    expect((await estadoDe(c.id))!.resultado).toMatchObject({ email: 'enviado', whatsapp: 'aviso_viejo' })
    // El mismo aviso reciente sí sale por WhatsApp.
    const nuevo = alerta({ equipo_id: 'eq-viejo', usuario_id: 'viejo@prueba.com', destinatarios: [] })
    await a.ctx.db.query('INSERT INTO eventos_telemet (id, tipo, tipo_alerta, equipo_id, ocurrido_en, cuerpo) VALUES ($1, $2, $3, $4, $5, $6)',
      [nuevo.id, 'alerta', 'sin_conexion', 'EQ-VIEJO', nuevo.ocurrido_en, JSON.stringify(nuevo)])
    await procesarEventoTelemet(a.ctx, nuevo.id, { canal })
    expect(enviados).toEqual(['+5491122223333'])
  })

  it('la apertura que llega después de su cierre (mismo equipo y mismo inicio) no se manda', async () => {
    const inicio = new Date(Date.now() - 10 * 60_000).toISOString()
    const cierre = alerta({ equipo_id: 'eq-orden', tipo: 'reconectado', inicio, fin: new Date().toISOString(), usuario_id: 'orden@prueba.com', destinatarios: [] })
    const apertura = alerta({ equipo_id: 'eq-orden', tipo: 'sin_conexion', inicio, usuario_id: 'orden@prueba.com', destinatarios: [] }, inicio)
    await aviso(cierre).expect(200)
    await procesado(cierre.id)
    await aviso(apertura).expect(200)
    await procesado(apertura.id)
    expect((await estadoDe(apertura.id))).toMatchObject({ estado: 'ignorado', resultado: { motivo: 'episodio_cerrado' } })
    expect(a.correo.enviados.filter(m => m.para === 'orden@prueba.com').map(m => m.asunto)).toEqual(['Cámara 1 volvió a conectarse'])
  })
})

describe('WhatsApp por Twilio', () => {
  let cookies: string[]
  beforeAll(async () => { cookies = await sesion() })

  it('credenciales: se verifican, se guardan y se crean las plantillas (una vez), se piden aprobar y se apunta el webhook', async () => {
    await request(a.app).put('/api/admin/integraciones/twilio').set('Cookie', cookies).send({ accountSid: ACCOUNT_SID, authToken: AUTH_TOKEN, remitente: '+54 9 11 2222 0000' }).expect(400)
    const r = await request(a.app).put('/api/admin/integraciones/twilio').set('Cookie', cookies).send({ accountSid: ACCOUNT_SID, authToken: AUTH_TOKEN, remitente: '+54 9 11 0000 0000' }).expect(200)
    expect(r.body.whatsapp).toMatchObject({ ok: true, webhook: 'configurado' })
    expect(twilio.contenidos).toHaveLength(PLANTILLAS.length)
    expect(twilio.aprobaciones.size).toBe(PLANTILLAS.length)
    expect(twilio.webhook).toBe('https://clientes.telemet.com.ar/api/webhooks/twilio/entrante')
    // Idempotente: otra vuelta no crea ni pide nada de nuevo.
    await mantenerWhatsApp(a.ctx, 'prueba')
    expect(twilio.contenidos).toHaveLength(PLANTILLAS.length)
    expect(twilio.llamadas.filter(l => l.metodo === 'POST' && /ApprovalRequests\/whatsapp$/.test(l.url))).toHaveLength(PLANTILLAS.length)
    // El panel no deja cargar las de Twilio sueltas.
    await request(a.app).put(`/api/admin/integraciones/${SECRETOS.twilioAuthToken}`).set('Cookie', cookies).send({ valor: 'otro-token-cualquiera' }).expect(400)
  })

  it('un webhook entrante de otro sistema no se pisa', async () => {
    twilio.webhook = 'https://otro-sistema.ejemplo.com/api/whatsapp/webhook'
    const m = await mantenerWhatsApp(a.ctx, 'prueba')
    expect(m!.webhook).toMatchObject({ estado: 'ajeno', otroHost: 'otro-sistema.ejemplo.com' })
    expect(twilio.webhook).toBe('https://otro-sistema.ejemplo.com/api/whatsapp/webhook')
    twilio.webhook = 'https://clientes.telemet.com.ar/api/webhooks/twilio/entrante'
  })

  it('sin la plantilla aprobada queda "sin_canal"; aprobada, sale con sus variables', async () => {
    await a.db.query("INSERT INTO whatsapp_equipos (equipo_id, telefono, cargado_por) VALUES ('EQ-WA', '+5491133334444', 'x@prueba.com')")
    const c = alerta({ equipo_id: 'eq-wa', tipo: 'temperatura_alta', valor: 9.4, maximo: 8, usuario_id: 'wa@prueba.com', destinatarios: [] })
    await aviso(c).expect(200)
    await procesado(c.id)
    expect((await estadoDe(c.id))!.resultado).toMatchObject({ email: 'enviado', whatsapp: 'sin_canal' })
    expect(await contar("SELECT count(*)::int AS n FROM bitacora WHERE accion = 'whatsapp_sin_canal'")).toBeGreaterThanOrEqual(1)

    await a.db.query("UPDATE plantillas_whatsapp SET estado = 'approved', categoria = 'UTILITY'")
    const antes = twilio.llamadas.length
    const c2 = alerta({ equipo_id: 'eq-wa', tipo: 'temperatura_alta', valor: 9.4, maximo: 8, usuario_id: 'wa@prueba.com', destinatarios: [] })
    await aviso(c2).expect(200)
    await procesado(c2.id)
    expect((await estadoDe(c2.id))!.resultado).toMatchObject({ whatsapp: 'enviado' })
    const envio = twilio.llamadas.slice(antes).find(l => /Messages\.json$/.test(l.url))!
    const form = new URLSearchParams(envio.cuerpo)
    expect(form.get('To')).toBe('whatsapp:+5491133334444')
    expect(form.get('From')).toBe('whatsapp:+5491100000000')
    expect(form.get('ContentSid')).toMatch(/^HX/)
    expect(form.get('StatusCallback')).toBe('https://clientes.telemet.com.ar/api/webhooks/twilio/estado')
    expect(JSON.parse(form.get('ContentVariables')!)).toMatchObject({ 1: 'Cámara 1', 2: '9,4 °C', 3: '8 °C' })
  })

  it(`tope de ${LIMITE_DESTINATARIOS_DIA} destinatarios distintos por día`, async () => {
    await a.db.query(`INSERT INTO whatsapp_envios (telefono, plantilla, twilio_sid, estado)
      SELECT '+54911' || lpad(g::text, 8, '0'), 'sin_conexion', 'SMtope' || g, 'delivered' FROM generate_series(1, $1) g`, [LIMITE_DESTINATARIOS_DIA])
    await a.db.query("INSERT INTO whatsapp_equipos (equipo_id, telefono, cargado_por) VALUES ('EQ-TOPE', '+5491155550000', 'x@prueba.com')")
    const c = alerta({ equipo_id: 'eq-tope', usuario_id: 'tope@prueba.com', destinatarios: [] })
    await aviso(c).expect(200)
    await procesado(c.id)
    expect((await estadoDe(c.id))!.resultado).toMatchObject({ email: 'enviado', whatsapp: 'limite' })
    await a.db.query("DELETE FROM whatsapp_envios WHERE twilio_sid LIKE 'SMtope%'")
  })

  it('la firma de Twilio: el ejemplo de su documentación', () => {
    const params = { CallSid: 'CA1234567890ABCDE', Caller: '+12349013030', Digits: '1234', From: '+12349013030', To: '+18005551212' }
    expect(firmaTwilioValida('https://mycompany.com/myapp.php?foo=1&bar=2', params, '0/KCTR6DLpKmkAf8muzZqo1nDgQ=', '12345')).toBe(true)
    expect(firmaTwilioValida('https://mycompany.com/myapp.php?foo=1&bar=2', { ...params, Digits: '1235' }, '0/KCTR6DLpKmkAf8muzZqo1nDgQ=', '12345')).toBe(false)
  })

  it('respuestas al número: firma inválida → 403; válida, quedan guardadas; BAJA borra el número y se confirma', async () => {
    const url = 'https://clientes.telemet.com.ar/api/webhooks/twilio/entrante'
    const firmar = (p: Record<string, string>) => createHmac('sha1', AUTH_TOKEN).update(url + Object.keys(p).sort().map(k => k + p[k]).join('')).digest('base64')
    const p1 = { MessageSid: 'SMrespuesta1', From: 'whatsapp:+5491133334444', To: `whatsapp:${REMITENTE}`, Body: 'Gracias, ya lo reviso', NumMedia: '0', ProfileName: 'Ana' }
    await request(a.app).post('/api/webhooks/twilio/entrante').type('form').set('X-Twilio-Signature', 'firma-falsa').send(p1).expect(403)
    await request(a.app).post('/api/webhooks/twilio/entrante').type('form').set('X-Twilio-Signature', firmar(p1)).send(p1).expect(200)
    expect(await contar("SELECT count(*)::int AS n FROM whatsapp_recibidos WHERE texto = 'Gracias, ya lo reviso'")).toBe(1)
    const p2 = { ...p1, MessageSid: 'SMrespuesta2', Body: ' baja ' }
    const r = await request(a.app).post('/api/webhooks/twilio/entrante').type('form').set('X-Twilio-Signature', firmar(p2)).send(p2).expect(200)
    expect(r.text).toContain('<Message>')
    expect(await contar("SELECT count(*)::int AS n FROM whatsapp_equipos WHERE telefono = '+5491133334444'")).toBe(0)
  })

  it('el estado de un mensaje que no se entregó queda en el envío y en la bitácora', async () => {
    await a.db.query("INSERT INTO whatsapp_envios (equipo_id, telefono, plantilla, twilio_sid, estado) VALUES ('EQ-X', '+5491100001111', 'sin_conexion', 'SMestado1', 'queued')")
    const url = 'https://clientes.telemet.com.ar/api/webhooks/twilio/estado'
    const p = { MessageSid: 'SMestado1', MessageStatus: 'undelivered', ErrorCode: '63016' }
    const firma = createHmac('sha1', AUTH_TOKEN).update(url + Object.keys(p).sort().map(k => k + p[k as keyof typeof p]).join('')).digest('base64')
    await request(a.app).post('/api/webhooks/twilio/estado').type('form').set('X-Twilio-Signature', firma).send(p).expect(200)
    expect((await a.db.query("SELECT estado, error FROM whatsapp_envios WHERE twilio_sid = 'SMestado1'")).rows[0]).toEqual({ estado: 'undelivered', error: 'Código 63016' })
    expect(await contar("SELECT count(*)::int AS n FROM bitacora WHERE accion = 'whatsapp_no_entregado'")).toBe(1)
  })
})

describe('número de WhatsApp del equipo (app)', () => {
  const comoCliente = (token: string) => ({
    get: (ruta: string) => request(a.app).get(`/api/cliente${ruta}`).set('Authorization', `Bearer ${token}`),
    put: (ruta: string, cuerpo: object) => request(a.app).put(`/api/cliente${ruta}`).set('Authorization', `Bearer ${token}`).send(cuerpo),
    del: (ruta: string) => request(a.app).delete(`/api/cliente${ruta}`).set('Authorization', `Bearer ${token}`),
  })

  it('solo el propietario lo carga; se valida E.164 y sale la confirmación', async () => {
    const c = comoCliente('token-propietario-1')
    await c.put('/whatsapp/eq-ajeno-1', { telefono: '+5491166667777' }).expect(403)
    await c.put('/whatsapp/eq-propio-1', { telefono: '11 6666 7777' }).expect(400)
    await request(a.app).put('/api/cliente/whatsapp/eq-propio-1').send({ telefono: '+5491166667777' }).expect(401)
    const r = await c.put('/whatsapp/eq-propio-1', { telefono: '+54 9 11 6666-7777' }).expect(200)
    // La plantilla de confirmación quedó aprobada en la prueba anterior: sale enseguida.
    expect(r.body).toMatchObject({ telefono: '+5491166667777', confirmacion: 'enviada' })
    expect((await c.get('/whatsapp/eq-propio-1').expect(200)).body).toMatchObject({ telefono: '+5491166667777', confirmacion: 'enviada' })
    const fila = (await a.db.query("SELECT w.telefono, c.mail FROM whatsapp_equipos w JOIN clientes c ON c.id = w.cliente_id WHERE w.equipo_id = 'EQ-PROPIO-1'")).rows[0]
    expect(fila).toEqual({ telefono: '+5491166667777', mail: 'propietario@prueba.com' })
    await c.del('/whatsapp/eq-propio-1').expect(200)
    expect((await c.get('/whatsapp/eq-propio-1').expect(200)).body.telefono).toBeNull()
  })
})

describe('textos y plantillas', () => {
  it('números con coma decimal y signo menos, y duraciones en palabras', () => {
    expect(formatearDecimal(9.4)).toBe('9,4')
    expect(formatearDecimal(8)).toBe('8')
    expect(formatearDecimal(-18.25)).toBe('−18,3')
    expect(formatearDecimal(-0.01)).toBe('0')
    expect(formatearDuracion(30_000)).toBe('menos de un minuto')
    expect(formatearDuracion(45 * 60_000)).toBe('45 minutos')
    expect(formatearDuracion(60 * 60_000)).toBe('1 hora')
    expect(formatearDuracion(125 * 60_000)).toBe('2 horas y 5 minutos')
    expect(formatearDuracion(25 * 3600_000)).toBe('1 día y 1 hora')
  })

  it('cada plantilla: nombre válido para Meta, variables seguidas sin empezar ni terminar con una, y suficientes palabras fijas', () => {
    expect(PLANTILLAS.map(p => p.clave).sort()).toEqual([...TIPOS_ALERTA, 'confirmacion'].sort())
    for (const p of PLANTILLAS) {
      expect(p.nombre).toMatch(/^[a-z0-9_]+$/)
      const numeros = [...p.cuerpo.matchAll(/\{\{(\d+)\}\}/g)].map(m => Number(m[1]))
      expect(numeros).toEqual(numeros.map((_, i) => i + 1))
      expect(Object.keys(p.ejemplos).map(Number)).toEqual(numeros)
      expect(p.cuerpo.trim()).not.toMatch(/^\{\{/)
      expect(p.cuerpo.trim()).not.toMatch(/\}\}\W*$/)
      expect(p.cuerpo).not.toMatch(/\}\}\s*\{\{/)
      const fijas = p.cuerpo.replace(/\{\{\d+\}\}/g, ' ').split(/\s+/).filter(w => /\p{L}/u.test(w)).length
      expect(fijas).toBeGreaterThanOrEqual(2 * numeros.length + 1)
      expect(p.cuerpo.length).toBeLessThanOrEqual(1024)
    }
  })

  it('el texto de cada tipo lleva el equipo y los datos concretos', () => {
    const ahora = new Date('2026-12-13T18:30:05Z')
    const base = { nombre_equipo: 'Freezer', serie: null, valor: null, minimo: -24, maximo: -16, inicio: '2026-12-13T18:00:05Z', fin: '2026-12-13T18:30:05Z' }
    expect(mensajeAlerta({ ...base, tipo: 'temperatura_baja', valor: -25.5, fin: null }, ahora)!.texto).toContain('marca −25,5 °C, por debajo del mínimo de −24 °C')
    expect(mensajeAlerta({ ...base, tipo: 'normalizada', valor: -20 }, ahora)!.variables).toMatchObject({ 2: '−20 °C', 3: '30 minutos' })
    expect(mensajeAlerta({ ...base, tipo: 'reconectado' }, ahora)!.variables[2]).toBe('30 minutos')
    expect(mensajeAlerta({ ...base, tipo: 'sensor_sin_lectura', fin: null }, ahora)!.texto).toContain('Revisá el cable del sensor.')
    expect(mensajeAlerta({ ...base, nombre_equipo: null, serie: '00b20198', tipo: 'sin_conexion', fin: null }, ahora)!.asunto).toBe('Sin conexión con el equipo 00b20198')
    expect(mensajeAlerta({ ...base, tipo: 'otra_cosa' }, ahora)).toBeNull()
  })

  it('teléfonos en E.164', () => {
    expect(normalizarTelefono('+54 9 11 5555-6666')).toBe('+5491155556666')
    expect(normalizarTelefono('whatsapp:+5491155556666')).toBe('+5491155556666')
    expect(normalizarTelefono('11 5555 6666')).toBeNull()
    expect(normalizarTelefono('+0123456789')).toBeNull()
    expect(normalizarTelefono('+12')).toBeNull()
  })
})
