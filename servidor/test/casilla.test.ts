// Casilla (D5): el webhook de Resend falla cerrado, verifica la firma y guarda solo lo que llega a las direcciones de
// la casilla (la cuenta de Resend es compartida con los otros proyectos); responder sale desde la dirección a la que
// llegó y queda en el hilo.
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { direccionDe, asuntoBase } from '../src/lib/casilla'
import { guardarSecreto, SECRETOS } from '../src/lib/parametros'
import { crearArnes, EMAIL_ADMIN, type Arnes } from './arnes'
import { Secret, TOTP } from 'otpauth'

let a: Arnes
let cookies: string[]
const clave = randomBytes(24)

async function sesion(): Promise<string[]> {
  await request(a.app).post('/api/auth/recuperar').send({ email: EMAIL_ADMIN })
  const token = /token=([A-Za-z0-9_-]+)/.exec(a.correo.enviados.at(-1)!.html)![1]!
  await request(a.app).post('/api/auth/restablecer').send({ token, contrasena: 'contraseña-de-prueba-larga' })
  const r1 = await request(a.app).post('/api/auth/ingresar').send({ email: EMAIL_ADMIN, contrasena: 'contraseña-de-prueba-larga' })
  const codigo = new TOTP({ secret: Secret.fromBase32(r1.body.secreto) }).generate()
  return (await request(a.app).post('/api/auth/2fa').send({ desafio: r1.body.desafio, codigo })).headers['set-cookie'] as unknown as string[]
}

beforeAll(async () => { a = await crearArnes(); cookies = await sesion() })
afterAll(async () => { await a.cerrar() })

/** Firma como Svix (spec pública): HMAC-SHA256 de "id.timestamp.cuerpo", en base64. */
function firmar(cuerpo: string, k = clave) {
  const id = `msg_${randomUUID()}`
  const timestamp = String(Math.floor(Date.now() / 1000))
  return { 'svix-id': id, 'svix-timestamp': timestamp, 'svix-signature': `v1,${createHmac('sha256', k).update(`${id}.${timestamp}.${cuerpo}`).digest('base64')}` }
}
function evento(para: string, asunto = 'Tu código de Instagram') {
  const emailId = randomUUID()
  return { emailId, cuerpo: JSON.stringify({ type: 'email.received', data: { email_id: emailId, from: 'Instagram <security@mail.instagram.com>', to: [para], subject: asunto, message_id: `<${emailId}@x>`, attachments: [] } }) }
}
const webhook = (cuerpo: string, h: Record<string, string>) => request(a.app).post('/api/webhooks/resend').set('Content-Type', 'application/json').set(h).send(cuerpo)

describe('casilla', () => {
  it('direcciones y asuntos', () => {
    expect(direccionDe('Martín <Martin@Altoque.pro>')).toBe('martin@altoque.pro')
    expect(asuntoBase('Re: RV: Hola')).toBe('Hola')
  })

  it('sin secreto cargado rechaza todo; con firma mala, 401', async () => {
    const e = evento('martin@altoque.pro')
    await webhook(e.cuerpo, firmar(e.cuerpo)).expect(503)
    await guardarSecreto(a.db, a.ctx.cifrador, SECRETOS.resendWebhook, `whsec_${clave.toString('base64')}`)
    await webhook(e.cuerpo, firmar(e.cuerpo, randomBytes(24))).expect(401)
  })

  it('guarda lo de la casilla una sola vez, descarta lo ajeno y se responde desde la misma dirección', async () => {
    a.correo.recibidos.set('x', { texto: null, html: null, encabezados: {} })
    const e = evento('Martín <martin@altoque.pro>')
    a.correo.recibidos.set(e.emailId, { texto: 'Tu código es 123456', html: null, encabezados: {} })
    await webhook(e.cuerpo, firmar(e.cuerpo)).expect(200)
    await webhook(e.cuerpo, firmar(e.cuerpo)).expect(200)
    const ajeno = evento('caro@altoque.pro')
    await webhook(ajeno.cuerpo, firmar(ajeno.cuerpo)).expect(200)
    const bandeja = await request(a.app).get('/api/admin/casilla').set('Cookie', cookies).expect(200)
    expect(bandeja.body.hilos).toHaveLength(1)
    expect(bandeja.body.sinLeer).toBe(1)
    const hilo = await request(a.app).get(`/api/admin/casilla/${bandeja.body.hilos[0].id}`).set('Cookie', cookies).expect(200)
    expect(hilo.body.mensajes[0].texto).toBe('Tu código es 123456')
    await request(a.app).post('/api/admin/casilla/enviar').set('Cookie', cookies)
      .send({ desde: 'martin@altoque.pro', para: 'security@mail.instagram.com', texto: 'Gracias', respondeA: bandeja.body.hilos[0].id }).expect(201)
    const enviado = a.correo.enviados.at(-1)!
    expect(enviado.de).toBe('Martín de Centinela <martin@altoque.pro>')
    expect(enviado.asunto).toBe('Re: Tu código de Instagram')
    expect(enviado.encabezados?.['In-Reply-To']).toBe(`<${e.emailId}@x>`)
    const otra = await request(a.app).get('/api/admin/casilla').set('Cookie', cookies).expect(200)
    expect(otra.body.hilos[0].cantidad).toBe(2)
    expect(otra.body.sinLeer).toBe(0)
  })
})

describe('códigos de verificación', () => {
  it('el código queda arriba de la casilla y se le avisa a Eric por email', async () => {
    const e = evento('martin@altoque.pro', '271845 es tu código de Instagram')
    a.correo.recibidos.set(e.emailId, { texto: 'Alguien intentó crear una cuenta.', html: null, encabezados: {} })
    const antes = a.correo.enviados.length
    await webhook(e.cuerpo, firmar(e.cuerpo)).expect(200)
    // Resend reintenta: el aviso sale una sola vez.
    await webhook(e.cuerpo, firmar(e.cuerpo)).expect(200)
    const avisos = a.correo.enviados.slice(antes)
    expect(avisos).toHaveLength(1)
    expect(avisos[0]!.asunto).toBe('Código de Instagram para martin@altoque.pro: 271845')
    expect(avisos[0]!.para).toBe('ericlopezrefrigeracion@gmail.com')
    const bandeja = await request(a.app).get('/api/admin/casilla').set('Cookie', cookies).expect(200)
    expect(bandeja.body.codigos[0]).toMatchObject({ servicio: 'Instagram', codigo: '271845', casilla: 'martin@altoque.pro' })
  })

  it('con el aviso apagado en Configuración, el código se muestra pero no se manda email', async () => {
    const conf = await request(a.app).get('/api/admin/configuracion').set('Cookie', cookies).expect(200)
    await request(a.app).put('/api/admin/configuracion').set('Cookie', cookies).send({ codigos: { ...conf.body.codigos, avisar: false } }).expect(200)
    const e = evento('martin@altoque.pro', '993120 es tu código de Instagram')
    a.correo.recibidos.set(e.emailId, { texto: '', html: null, encabezados: {} })
    const antes = a.correo.enviados.length
    await webhook(e.cuerpo, firmar(e.cuerpo)).expect(200)
    expect(a.correo.enviados.length).toBe(antes)
    const bandeja = await request(a.app).get('/api/admin/casilla').set('Cookie', cookies).expect(200)
    expect(bandeja.body.codigos.map((c: { codigo: string }) => c.codigo)).toContain('993120')
  })
})
