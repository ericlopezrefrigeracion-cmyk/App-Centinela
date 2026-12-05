// Mensaje central, pilares y preguntas de Centinela (pedido de Eric del 05/12/2026, Web-redes/docs/mensaje-quirurgico.md,
// Parte 4): la landing los toma de Configuración → Mensaje y preguntas, se editan con bitácora, el bloque de preguntas y
// el FAQPage salen de la misma lista, y lo de entrada respeta "Palabras a evitar" y "Nunca prometer". Los esperados están
// escritos a mano.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Secret, TOTP } from 'otpauth'
import { aplicarMensaje, htmlPilares, htmlPreguntas, jsonLdPreguntas, MENSAJE_INICIAL, mensajeEfectivo, PALABRAS_A_EVITAR } from '../src/lib/mensaje'
import { PARAMETROS_INICIALES } from '../src/lib/parametros'
import { crearArnes, EMAIL_ADMIN, type Arnes } from './arnes'

describe('armado del mensaje', () => {
  it('pilares: una tarjeta por pilar, escapada', () => {
    expect(htmlPilares([{ nombre: 'Aviso <ya>', prueba: 'Por "WhatsApp"' }])).toBe('<article class="tarjeta"><h3>Aviso &lt;ya&gt;</h3><p>Por &quot;WhatsApp&quot;</p></article>')
  })
  it('preguntas: un details por pregunta; las llaves de un texto no quedan como marcas', () => {
    expect(htmlPreguntas([{ pregunta: '¿Y {{casos}}?', respuesta: 'Sí & no' }])).toBe(
      '<details>\n          <summary>¿Y &#123;&#123;casos&#125;&#125;?</summary>\n          <p>Sí &amp; no</p>\n        </details>')
  })
  it('FAQPage: JSON válido con el mismo texto, sin nada que cierre el <script>', () => {
    const json = jsonLdPreguntas([{ pregunta: '¿</script>?', respuesta: 'A & {b}' }])
    expect(json).not.toContain('</script>')
    expect(json).not.toContain('{b}')
    expect(JSON.parse(json)).toEqual([{ '@type': 'Question', name: '¿</script>?', acceptedAnswer: { '@type': 'Answer', text: 'A & {b}' } }])
  })
  it('aplicarMensaje reemplaza las cuatro marcas y no deja ninguna', () => {
    const m = { central: 'Te enterás.', pilares: [{ nombre: 'P', prueba: 'Q' }], preguntas: [{ pregunta: '¿A?', respuesta: 'B' }] }
    const salida = aplicarMensaje('<meta content="{{mensaje}}"><h1>{{mensaje}}</h1>{{pilares}}{{preguntas}}<script>{"mainEntity": {{preguntas_jsonld}}}</script>', m)
    expect(salida).toBe('<meta content="Te enterás."><h1>Te enterás.</h1><article class="tarjeta"><h3>P</h3><p>Q</p></article><details>\n          <summary>¿A?</summary>\n          <p>B</p>\n        </details>'
      + '<script>{"mainEntity": [{"@type":"Question","name":"¿A?","acceptedAnswer":{"@type":"Answer","text":"B"}}]}</script>')
  })
  it('si faltan datos (vacíos o rotos), lo de entrada: la landing nunca queda sin título, pilares ni preguntas', () => {
    expect(mensajeEfectivo(null)).toEqual(MENSAJE_INICIAL)
    expect(mensajeEfectivo({ central: '  ', pilares: [], preguntas: [{ pregunta: '¿A?', respuesta: ' ' }] })).toEqual(MENSAJE_INICIAL)
    expect(mensajeEfectivo({ central: ' Hola   vos ' }).central).toBe('Hola vos')
  })
})

describe('el mensaje de entrada', () => {
  const texto = JSON.stringify(MENSAJE_INICIAL).toLowerCase()
  it('es el del documento: mensaje central, tres pilares y las cinco objeciones primero', () => {
    expect(MENSAJE_INICIAL.central).toBe('Si la temperatura se va de rango o el equipo se queda sin luz, te enterás en el momento. No cuando abrís la puerta.')
    expect(MENSAJE_INICIAL.pilares.map(p => p.nombre)).toEqual(['Aviso en el momento', 'Historial para responder "¿qué pasó?"', 'Se instala solo'])
    expect(MENSAJE_INICIAL.preguntas.slice(0, 5).map(p => p.pregunta)).toEqual([
      'Si se corta la luz, tampoco anda.',
      'Ya paso a mirar todos los días.',
      'Ya tengo un termómetro con máxima y mínima.',
      '¿Y si me llena de alarmas por abrir la puerta?',
      'No tengo WiFi ahí.',
    ])
  })
  it('respuestas como hace la app: sin luz no mide pero avisa, WiFi obligatorio, demora de 5 a 180 minutos, PDF', () => {
    const r = MENSAJE_INICIAL.preguntas.map(p => p.respuesta.toLowerCase())
    expect(r[0]).toContain('sin luz no mide')
    expect(r[0]).toContain('el aviso te llega igual')
    expect(r[3]).toContain('de 5 a 180 minutos')
    expect(r[4]).toContain('necesita wifi')
    expect(MENSAJE_INICIAL.pilares[1]!.prueba).toContain('PDF')
  })
  it('sin palabras a evitar', () => {
    for (const p of PALABRAS_A_EVITAR) expect(texto).not.toContain(p)
  })
  it('nunca promete: que funciona sin luz o sin WiFi, ANMAT, normas cumplidas, precio ni porcentajes', () => {
    expect(texto).not.toMatch(/funciona sin (luz|wifi)|anda sin (luz|wifi)|anmat|cumple con|garantiz|precio|\$\s?\d|\d+\s?%/)
    expect(texto).toContain('no lo evita')
  })
  it('es el parámetro que carga el seed', () => {
    expect(PARAMETROS_INICIALES.mensaje).toBe(MENSAJE_INICIAL)
  })
})

describe('el mensaje en la API', () => {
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
    writeFileSync(join(a.ctx.config.SITIO_DIR, 'martin', 'index.html'), 'estatica')
    writeFileSync(join(a.ctx.config.SITIO_DIR, 'martin', 'plantilla.html'), '<h1>{{mensaje}}</h1>{{pilares}}')
  })
  afterAll(async () => { await a.cerrar() })

  it('/martin lleva el mensaje de Configuración; se edita con bitácora y se valida', async () => {
    expect((await request(a.app).get('/api/landing/martin').expect(200)).text).toContain(`<h1>${MENSAJE_INICIAL.central}</h1>`)
    const conf = await request(a.app).get('/api/admin/configuracion').set('Cookie', cookies).expect(200)
    expect(conf.body.mensaje.preguntas).toHaveLength(10)
    const nuevo = { central: 'Te enterás a tiempo.', pilares: [{ nombre: 'Uno', prueba: 'Dos' }], preguntas: [{ pregunta: '¿Tres?', respuesta: 'Cuatro' }] }
    await request(a.app).put('/api/admin/configuracion').set('Cookie', cookies).send({ mensaje: nuevo }).expect(200)
    expect((await request(a.app).get('/api/landing/martin').expect(200)).text).toBe('<h1>Te enterás a tiempo.</h1><article class="tarjeta"><h3>Uno</h3><p>Dos</p></article>')
    const act = await a.db.query("SELECT detalle FROM bitacora WHERE accion = 'configuracion_editada' ORDER BY en DESC LIMIT 1")
    expect(act.rows[0].detalle.mensaje.central).toBe('Te enterás a tiempo.')
    // Sin mensaje, sin pilares o sin preguntas: rechazado.
    await request(a.app).put('/api/admin/configuracion').set('Cookie', cookies).send({ mensaje: { ...nuevo, central: ' ' } }).expect(400)
    await request(a.app).put('/api/admin/configuracion').set('Cookie', cookies).send({ mensaje: { ...nuevo, pilares: [] } }).expect(400)
    await request(a.app).put('/api/admin/configuracion').set('Cookie', cookies).send({ mensaje: { ...nuevo, preguntas: [] } }).expect(400)
  })
})
