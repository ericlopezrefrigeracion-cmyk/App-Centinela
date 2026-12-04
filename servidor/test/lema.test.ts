// El lema de Centinela (pedido de Eric del 04/12/2026, Web-redes/docs/centinela-lema.md): la plantilla de la landing con
// y sin lema, la firma de cada email que sale, GET /api/marca y su edición en Configuración. Los esperados están
// escritos a mano.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Secret, TOTP } from 'otpauth'
import { aplicarLema, textoFirma } from '../src/lib/lema'
import { conFirma } from '../src/lib/firmaCorreo'
import { PARAMETROS_INICIALES } from '../src/lib/parametros'
import { crearArnes, EMAIL_ADMIN, type Arnes } from './arnes'

const PLANTILLA = '<title>{{#lema}}{{lema}} {{/lema}}Centinela</title><h1>{{#lema}}{{lema}}{{/lema}}{{^lema}}Sin lema{{/lema}}</h1>'

describe('aplicarLema', () => {
  it('con lema: las secciones {{#lema}} quedan, las {{^lema}} no, y el lema va escapado', () => {
    expect(aplicarLema(PLANTILLA, 'La tranquilidad de saber.')).toBe('<title>La tranquilidad de saber. Centinela</title><h1>La tranquilidad de saber.</h1>')
    expect(aplicarLema('{{lema}}', 'A <b>"y"</b>')).toBe('A &lt;b&gt;&quot;y&quot;&lt;/b&gt;')
  })
  it('sin lema (vacío o solo espacios): ninguna marca a la vista', () => {
    expect(aplicarLema(PLANTILLA, '')).toBe('<title>Centinela</title><h1>Sin lema</h1>')
    expect(aplicarLema(PLANTILLA, '   ')).toBe('<title>Centinela</title><h1>Sin lema</h1>')
  })
})

describe('la firma de los emails', () => {
  it('"Centinela. La tranquilidad de saber."; sin lema, solo el nombre', () => {
    expect(textoFirma({ nombre: 'Centinela', lema: 'La tranquilidad de saber.' })).toBe('Centinela. La tranquilidad de saber.')
    expect(textoFirma({ nombre: 'Centinela', lema: '' })).toBe('Centinela')
  })
  it('va antes de </body> en el HTML y al final del texto plano, con el separador de firma', () => {
    const m = conFirma({ para: 'x@y.com', asunto: 'A', html: '<html><body><p>Hola</p></body></html>', texto: 'Hola' }, { nombre: 'Centinela', lema: 'La tranquilidad de saber.' })
    expect(m.html).toBe('<html><body><p>Hola</p><p style="margin:24px 0 0;font-family:Arial,sans-serif;font-size:13px;color:#666">Centinela. La tranquilidad de saber.</p></body></html>')
    expect(m.texto).toBe('Hola\n\n-- \nCentinela. La tranquilidad de saber.')
  })
  it('sin marca, el mensaje sale igual', () => {
    const original = { para: 'x@y.com', asunto: 'A', html: '<p>Hola</p>' }
    expect(conFirma(original, null)).toBe(original)
    expect(conFirma(original, { nombre: '', lema: '' })).toBe(original)
  })
  it('el de entrada es el de Eric', () => {
    expect(PARAMETROS_INICIALES.marca).toEqual({ nombre: 'Centinela', lema: 'La tranquilidad de saber.' })
  })
})

describe('el lema en la API', () => {
  let a: Arnes
  let cookies: string[]
  beforeAll(async () => {
    a = await crearArnes()
    await request(a.app).post('/api/auth/recuperar').send({ email: EMAIL_ADMIN })
    const token = /token=([A-Za-z0-9_-]+)/.exec(a.correo.enviados.at(-1)!.html)![1]!
    await request(a.app).post('/api/auth/restablecer').send({ token, contrasena: 'contraseña-de-prueba-larga' })
    const r1 = await request(a.app).post('/api/auth/ingresar').send({ email: EMAIL_ADMIN, contrasena: 'contraseña-de-prueba-larga' })
    const codigo = new TOTP({ secret: Secret.fromBase32(r1.body.secreto) }).generate()
    cookies = (await request(a.app).post('/api/auth/2fa').send({ desafio: r1.body.desafio, codigo })).headers['set-cookie'] as unknown as string[]
    mkdirSync(join(a.ctx.config.SITIO_DIR, 'martin'), { recursive: true })
    writeFileSync(join(a.ctx.config.SITIO_DIR, 'martin', 'index.html'), '<title>Centinela</title><h1>Sin lema</h1>')
    writeFileSync(join(a.ctx.config.SITIO_DIR, 'martin', 'plantilla.html'), PLANTILLA)
  })
  afterAll(async () => { await a.cerrar() })

  it('los emails salen firmados (el de recuperar la contraseña, por ejemplo)', () => {
    const email = a.correo.enviados[0]!
    expect(email.html).toContain('Centinela. La tranquilidad de saber.</p>')
    expect(email.texto).toMatch(/\n\n-- \nCentinela\. La tranquilidad de saber\.$/)
  })

  it('/martin sale de la plantilla con el lema; GET /api/marca lo da para la app', async () => {
    expect((await request(a.app).get('/api/landing/martin').expect(200)).text).toBe('<title>La tranquilidad de saber. Centinela</title><h1>La tranquilidad de saber.</h1>')
    expect((await request(a.app).get('/api/marca').expect(200)).body).toEqual({ nombre: 'Centinela', lema: 'La tranquilidad de saber.' })
  })

  it('se edita en Configuración (queda en la actividad); vacío, la landing va sin lema y la app recibe null', async () => {
    const conf = await request(a.app).get('/api/admin/configuracion').set('Cookie', cookies).expect(200)
    expect(conf.body.marca).toEqual({ nombre: 'Centinela', lema: 'La tranquilidad de saber.' })
    await request(a.app).put('/api/admin/configuracion').set('Cookie', cookies).send({ marca: { nombre: 'Centinela', lema: '  ' } }).expect(200)
    expect((await request(a.app).get('/api/landing/martin').expect(200)).text).toBe('<title>Centinela</title><h1>Sin lema</h1>')
    expect((await request(a.app).get('/api/marca').expect(200)).body).toEqual({ nombre: 'Centinela', lema: null })
    await request(a.app).put('/api/admin/configuracion').set('Cookie', cookies).send({ marca: { nombre: 'Centinela', lema: 'x'.repeat(121) } }).expect(400)
    const act = await a.db.query("SELECT count(*)::int AS n FROM bitacora WHERE accion = 'configuracion_editada'")
    expect(act.rows[0].n).toBeGreaterThanOrEqual(1)
  })
})
