// Conexión automática de la casilla (ESTANDARES.md D4/D5): el 04/12/2026 cuatro toques de "Conectar" dejaron cuatro
// webhooks iguales en Resend. Ahora la conexión es idempotente (reutiliza, limpia duplicados, candado en la base), se
// hace sola al guardar la API key (que se verifica antes) y la casilla se sincroniza contra la lista de recibidos.
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Secret, TOTP } from 'otpauth'
import { conectarCasilla, mantenerCasilla, urlWebhookCasilla } from '../src/lib/conexionCasilla'
import { isoDeResend } from '../src/lib/correo'
import { ahoraMs, isoDeMs } from '../src/lib/fecha'
import { leerSecreto, SECRETOS } from '../src/lib/parametros'
import { crearArnes, EMAIL_ADMIN, type Arnes } from './arnes'

let a: Arnes
let cookies: string[]
// La URL se escribe a mano (no con urlWebhookCasilla) para que el test no copie la cuenta del código.
const URL_NUESTRA = 'https://clientes.telemet.com.ar/api/webhooks/resend'
const URL_AJENA = 'https://ads.altoque.pro/api/webhooks/resend'

async function sesion(): Promise<string[]> {
  await request(a.app).post('/api/auth/recuperar').send({ email: EMAIL_ADMIN })
  const token = /token=([A-Za-z0-9_-]+)/.exec(a.correo.enviados.at(-1)!.html)![1]!
  await request(a.app).post('/api/auth/restablecer').send({ token, contrasena: 'contraseña-de-prueba-larga' })
  const r1 = await request(a.app).post('/api/auth/ingresar').send({ email: EMAIL_ADMIN, contrasena: 'contraseña-de-prueba-larga' })
  const codigo = new TOTP({ secret: Secret.fromBase32(r1.body.secreto) }).generate()
  return (await request(a.app).post('/api/auth/2fa').send({ desafio: r1.body.desafio, codigo })).headers['set-cookie'] as unknown as string[]
}

const deps = () => ({ db: a.db, cifrador: a.ctx.cifrador, correo: a.ctx.correo, appUrl: a.ctx.config.APP_URL })
const nuestros = () => [...a.correo.cuenta.values()].filter(w => w.endpoint === URL_NUESTRA)
const guardado = () => leerSecreto(a.db, a.ctx.cifrador, SECRETOS.resendWebhook)
/** Agrega un webhook a la "cuenta" de Resend como si alguien lo hubiera creado antes. */
function sembrar(id: string, endpoint: string, creado: string, secreto: string) {
  a.correo.cuenta.set(id, { id, endpoint, creado, habilitado: true, eventos: ['email.received'], secreto })
}

beforeAll(async () => { a = await crearArnes(); cookies = await sesion() })
afterAll(async () => { await a.cerrar() })

describe('conexión de la casilla', () => {
  it('la URL del webhook es la del dominio, con o sin barra final', () => {
    expect(urlWebhookCasilla('https://clientes.telemet.com.ar')).toBe(URL_NUESTRA)
    expect(urlWebhookCasilla('https://clientes.telemet.com.ar/')).toBe(URL_NUESTRA)
  })

  it('las fechas de Resend (con espacio y +00) pasan a ISO', () => {
    expect(isoDeResend('2026-12-04 19:39:25.811231+00')).toBe('2026-12-04T19:39:25.811Z')
    expect(isoDeResend('2026-12-04T19:37:24.123Z')).toBe('2026-12-04T19:37:24.123Z')
  })

  it('dos conexiones seguidas dejan un solo webhook y el secreto guardado es el suyo', async () => {
    a.correo.cuenta.clear()
    const r1 = await conectarCasilla(deps())
    const r2 = await conectarCasilla(deps())
    expect(nuestros()).toHaveLength(1)
    expect(a.correo.creados()).toBe(1)
    expect(r1).toMatchObject({ reutilizado: false, habia: 0, borrados: 0, secretoActualizado: true })
    expect(r2).toMatchObject({ reutilizado: true, habia: 1, borrados: 0, secretoActualizado: false })
    expect(await guardado()).toBe(nuestros()[0]!.secreto)
  })

  it('con duplicados queda el del secreto guardado, se borran los sobrantes y no se tocan los de otras URL', async () => {
    a.correo.cuenta.clear()
    const base = ahoraMs()
    const secretoMedio = 'whsec_bWVkaW8tZGUtbG9zLXRyZXM='
    sembrar('wh_1', URL_NUESTRA, isoDeMs(base - 3000), 'whsec_dmllam8=')
    sembrar('wh_2', URL_NUESTRA, isoDeMs(base - 2000), secretoMedio)
    sembrar('wh_3', URL_NUESTRA, isoDeMs(base - 1000), 'whsec_bnVldm8=')
    sembrar('wh_ajeno', URL_AJENA, isoDeMs(base - 5000), 'whsec_YWplbm8=')
    // El secreto guardado es el del segundo (como si se hubiera conectado con ese).
    const { guardarSecreto } = await import('../src/lib/parametros')
    await guardarSecreto(a.db, a.ctx.cifrador, SECRETOS.resendWebhook, secretoMedio)
    const r = await conectarCasilla(deps())
    expect(r).toMatchObject({ webhookId: 'wh_2', reutilizado: true, habia: 3, borrados: 2, secretoActualizado: false })
    expect(nuestros().map(w => w.id)).toEqual(['wh_2'])
    expect(a.correo.cuenta.has('wh_ajeno')).toBe(true)
    expect(await guardado()).toBe(secretoMedio)
  })

  it('con duplicados y sin secreto que coincida, queda el más viejo y se guarda su secreto', async () => {
    a.correo.cuenta.clear()
    const base = ahoraMs()
    sembrar('wh_viejo', URL_NUESTRA, isoDeMs(base - 9000), 'whsec_ZWwtbWFzLXZpZWpv')
    sembrar('wh_nuevo', URL_NUESTRA, isoDeMs(base - 1000), 'whsec_ZWwtbnVldm8=')
    const r = await conectarCasilla(deps())
    expect(r).toMatchObject({ webhookId: 'wh_viejo', borrados: 1, secretoActualizado: true })
    expect(await guardado()).toBe('whsec_ZWwtbWFzLXZpZWpv')
  })

  it('cuatro conexiones a la vez (los cuatro toques del 04/12) crean un solo webhook', async () => {
    a.correo.cuenta.clear()
    const antes = a.correo.creados()
    await Promise.all([1, 2, 3, 4].map(() => conectarCasilla(deps())))
    expect(a.correo.creados() - antes).toBe(1)
    expect(nuestros()).toHaveLength(1)
    expect(await guardado()).toBe(nuestros()[0]!.secreto)
  })
})

describe('guardar la API key de Resend', () => {
  const put = (clave: string, valor: string) => request(a.app).put(`/api/admin/integraciones/${clave}`).set('Cookie', cookies).send({ valor })

  it('una clave que Resend rechaza no se guarda', async () => {
    const r = await put('resend_api_key', 're_mala_123456789')
    expect(r.status).toBe(400)
    expect(await leerSecreto(a.db, a.ctx.cifrador, SECRETOS.resendApiKey)).toBeNull()
    const s = await put('resend_api_key', 're_solo-envio_123456789')
    expect(s.status).toBe(400)
    expect(s.body.error ?? s.body.mensaje ?? JSON.stringify(s.body)).toMatch(/acceso completo/)
  })

  it('una clave válida se guarda y conecta la casilla sola; guardarla dos veces no crea otro webhook', async () => {
    a.correo.cuenta.clear()
    const antes = a.correo.creados()
    const r1 = await put('resend_api_key', 're_buena_123456789')
    expect(r1.status).toBe(200)
    expect(r1.body.casilla).toMatchObject({ ok: true })
    await put('resend_api_key', 're_buena_123456789').expect(200)
    expect(a.correo.creados() - antes).toBe(1)
    expect(nuestros()).toHaveLength(1)
    expect(await guardado()).toBe(nuestros()[0]!.secreto)
    const bitacora = await a.db.query("SELECT count(*)::int AS n FROM bitacora WHERE accion IN ('integracion_cargada', 'casilla_conectada')")
    expect(bitacora.rows[0].n).toBeGreaterThanOrEqual(3)
  })

  it('el secreto del webhook no se carga a mano y no quedan las rutas de Probar ni Conectar', async () => {
    await put('resend_webhook_secret', 'whsec_YS1tYW5vLWEtbWFubw==').expect(400)
    await request(a.app).post('/api/admin/integraciones/casilla/conectar').set('Cookie', cookies).expect(404)
    await request(a.app).post('/api/admin/integraciones/resend/probar').set('Cookie', cookies).expect(404)
    await request(a.app).post('/api/admin/integraciones/altoqueads/probar').set('Cookie', cookies).expect(404)
  })

  it('Reintentar es la misma conexión idempotente', async () => {
    const antes = a.correo.creados()
    await request(a.app).post('/api/admin/integraciones/casilla/reintentar').set('Cookie', cookies).expect(200)
    expect(a.correo.creados()).toBe(antes)
    expect(nuestros()).toHaveLength(1)
  })
})

describe('sincronización de la casilla contra Resend', () => {
  it('trae lo que falta una sola vez, resalta el código y no avisa los códigos viejos', async () => {
    const hace3Horas = isoDeMs(ahoraMs() - 3 * 60 * 60_000)
    const hace5Minutos = isoDeMs(ahoraMs() - 5 * 60_000)
    const viejo = { email_id: 'rec-viejo', creado: hace3Horas, from: 'Instagram <security@mail.instagram.com>', to: ['martin@altoque.pro'], subject: 'Tu código', message_id: '<v@x>', attachments: [] }
    const nuevo = { email_id: 'rec-nuevo', creado: hace5Minutos, from: 'Instagram <security@mail.instagram.com>', to: ['Martin@Altoque.pro'], subject: 'Tu código', message_id: '<n@x>', attachments: [] }
    const ajeno = { email_id: 'rec-ajeno', creado: hace5Minutos, from: 'x@y.com', to: ['caro@altoque.pro'], subject: 'Hola', message_id: '<a@x>', attachments: [] }
    a.correo.listados.push(viejo, nuevo, ajeno)
    a.correo.recibidos.set('rec-viejo', { texto: 'Tu código es 111222', html: null, encabezados: {} })
    a.correo.recibidos.set('rec-nuevo', { texto: 'Tu código es 333444', html: null, encabezados: {} })
    const avisosAntes = a.correo.enviados.filter(m => m.asunto.startsWith('Código de')).length

    const r1 = await mantenerCasilla(a.ctx, { motivo: 'prueba' })
    const r2 = await mantenerCasilla(a.ctx, { motivo: 'prueba' })
    expect(r1?.nuevos).toBe(2)
    expect(r2?.nuevos).toBe(0)

    const filas = (await a.db.query("SELECT resend_id, codigo, creado_en FROM mensajes_casilla WHERE resend_id LIKE 'rec-%' ORDER BY resend_id")).rows
    expect(filas.map(f => [f.resend_id, f.codigo])).toEqual([['rec-nuevo', '333444'], ['rec-viejo', '111222']])
    // Queda con la hora en que llegó a Resend, no con la de la sincronización.
    expect(isoDeMs((filas[1].creado_en as Date).getTime())).toBe(hace3Horas)
    // Solo se avisa el reciente: el de hace 3 horas ya no sirve.
    const avisos = a.correo.enviados.filter(m => m.asunto.startsWith('Código de')).slice(avisosAntes)
    expect(avisos.map(m => m.asunto)).toEqual(['Código de Instagram para martin@altoque.pro: 333444'])
  })

  it('lo que Eric borra no vuelve con la sincronización', async () => {
    const fila = (await a.db.query("SELECT id FROM mensajes_casilla WHERE resend_id = 'rec-viejo'")).rows[0]
    await request(a.app).delete(`/api/admin/casilla/${fila.id}`).set('Cookie', cookies).expect(200)
    const r = await mantenerCasilla(a.ctx, { motivo: 'prueba' })
    expect(r?.nuevos).toBe(0)
    const quedan = await a.db.query("SELECT count(*)::int AS n FROM mensajes_casilla WHERE resend_id = 'rec-viejo'")
    expect(quedan.rows[0].n).toBe(0)
  })
})
