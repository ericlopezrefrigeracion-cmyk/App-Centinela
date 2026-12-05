// Mensaje central, pilares y preguntas de Centinela (pedido de Eric del 05/12/2026, Web-redes/docs/mensaje-quirurgico.md,
// Parte 4): la landing los toma de Configuración → Mensaje y preguntas, se editan con bitácora, el bloque de preguntas y
// el FAQPage salen de la misma lista, y lo de entrada respeta "Palabras a evitar" y "Nunca prometer". Los esperados están
// escritos a mano.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
  it('pilares y objeciones con el texto del documento una-landing-por-proyecto y el aviso de conexión con las palabras de Eric (05/12/2026)', () => {
    expect(MENSAJE_INICIAL.pilares.map(p => p.prueba)).toEqual([
      'Mide minuto a minuto y, si sale del rango, te llega el aviso por WhatsApp y mail. Avisa que el equipo perdió conexión. Puede suceder por falta de energía o por falta de internet. Rango y demora configurables.',
      'Registro exportable: desde cuándo, cuánto tiempo y hasta qué temperatura.',
      'Cinco minutos, sin técnico. Necesita WiFi y un enchufe.',
    ])
    expect(MENSAJE_INICIAL.preguntas.slice(0, 5).map(p => p.respuesta)).toEqual([
      'Cierto, no funciona sin luz. Pero avisa que el equipo perdió conexión, así te enterás igual.',
      'Entre una pasada y la otra hay muchas horas; una heladera cerrada aguanta pocas.',
      'Te dice que pasó. No avisa mientras pasa ni dice a qué hora empezó.',
      'Se configura una demora: avisa solo si sigue fuera de rango pasado ese tiempo.',
      'Necesita WiFi. Si no hay, hoy no es para ese lugar.',
    ])
    // El historial se exporta en PDF: "registro exportable", nunca Excel.
    expect(texto).not.toMatch(/excel|xlsx|planilla/)
  })
  it('sin palabras a evitar', () => {
    for (const p of PALABRAS_A_EVITAR) expect(texto).not.toContain(p)
  })
  it('nunca promete: que funciona sin luz o sin WiFi, ANMAT, normas cumplidas, precio ni porcentajes', () => {
    // "no funciona sin luz" sí (lo dice el documento); lo que no va es prometer que funciona sin luz o sin WiFi.
    expect(texto).not.toMatch(/(?<!no )funciona sin (luz|wifi)|(?<!no )anda sin (luz|wifi)|anmat|cumple con|garantiz|precio|\$\s?\d|\d+\s?%/)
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

  it('migración 006: cambia pilares y objeciones de una base con los de entrada anteriores, con bitácora y una sola vez', async () => {
    // Lo que había en producción antes (escrito a mano, del commit f96805f): central + pilares viejos + 10 preguntas.
    const viejo = {
      central: 'Si la temperatura se va de rango o el equipo se queda sin luz, te enterás en el momento. No cuando abrís la puerta.',
      pilares: [
        { nombre: 'Aviso en el momento', prueba: 'Mide minuto a minuto y te avisa por WhatsApp y por mail cuando la temperatura sale del rango o cuando el equipo deja de reportar, por un corte de luz o de WiFi. El rango y la demora del aviso los elegís vos.' },
        { nombre: 'Historial para responder "¿qué pasó?"', prueba: 'Cada medición y cada aviso quedan registrados: desde cuándo, cuánto tiempo y hasta qué temperatura. Lo descargás en PDF, del día o de la semana.' },
        { nombre: 'Se instala solo', prueba: 'Lo dejás funcionando vos en unos 5 minutos, sin técnico. Necesita WiFi y un enchufe.' },
      ],
      preguntas: [
        { pregunta: 'Si se corta la luz, tampoco anda.', respuesta: 'Cierto: sin luz no mide. Por eso, cuando el equipo deja de reportar (por un corte de luz o de WiFi), el aviso te llega igual. Cuando vuelve, te avisa que se reconectó, y el corte queda en el historial.' },
        { pregunta: 'Ya paso a mirar todos los días.', respuesta: 'Entre una pasada y la otra hay muchas horas; una heladera cerrada aguanta pocas. Centinela mide minuto a minuto y te avisa en el momento, aunque no estés.' },
        { pregunta: 'Ya tengo un termómetro con máxima y mínima.', respuesta: 'Te dice que pasó. No avisa mientras pasa ni dice a qué hora empezó. Centinela te avisa en el momento y en el historial queda desde cuándo y hasta qué temperatura.' },
        { pregunta: '¿Y si me llena de alarmas por abrir la puerta?', respuesta: 'No. Configurás una demora, de 5 a 180 minutos: avisa solo si sigue fuera de rango pasado ese tiempo.' },
        { pregunta: 'No tengo WiFi ahí.', respuesta: 'Necesita WiFi (y un enchufe). Si no hay, hoy no es para ese lugar.' },
        { pregunta: '¿Sexta?', respuesta: 'Se queda.' },
      ],
    }
    await a.db.query("INSERT INTO parametros (clave, valor) VALUES ('mensaje', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor", [JSON.stringify(viejo)])
    const antes = Number((await a.db.query("SELECT count(*) AS n FROM bitacora WHERE accion = 'configuracion_editada'")).rows[0].n)
    const sql = readFileSync(join(import.meta.dirname, '..', 'migraciones', '006_mensaje_pilares_y_objeciones.sql'), 'utf8')
    await a.db.query(sql)
    await a.db.query(sql)
    const valor = (await a.db.query("SELECT valor FROM parametros WHERE clave = 'mensaje'")).rows[0].valor
    expect(valor.central).toBe(viejo.central)
    expect(valor.pilares.map((p: { prueba: string }) => p.prueba)).toEqual([
      'Mide minuto a minuto y avisa por WhatsApp y mail cuando sale del rango o cuando el dispositivo pierde conexión (corte de luz o de WiFi). Rango y demora configurables.',
      'Registro exportable: desde cuándo, cuánto tiempo y hasta qué temperatura.',
      'Cinco minutos, sin técnico. Necesita WiFi y un enchufe.',
    ])
    expect(valor.preguntas.map((p: { respuesta: string }) => p.respuesta)).toEqual([
      'Cierto, no funciona sin luz. Por eso, cuando deja de reportar, el aviso sale igual.',
      'Entre una pasada y la otra hay muchas horas; una heladera cerrada aguanta pocas.',
      'Te dice que pasó. No avisa mientras pasa ni dice a qué hora empezó.',
      'Se configura una demora: avisa solo si sigue fuera de rango pasado ese tiempo.',
      'Necesita WiFi. Si no hay, hoy no es para ese lugar.',
      'Se queda.',
    ])
    // Una sola entrada en la actividad (la segunda corrida no encuentra lo viejo y no cambia nada).
    const despues = Number((await a.db.query("SELECT count(*) AS n FROM bitacora WHERE accion = 'configuracion_editada'")).rows[0].n)
    expect(despues - antes).toBe(1)
    // Con la 008 encima queda lo mismo que trae una base nueva por el seed (las cinco objeciones y los pilares).
    await a.db.query(readFileSync(join(import.meta.dirname, '..', 'migraciones', '008_aviso_perdio_conexion.sql'), 'utf8'))
    const final = (await a.db.query("SELECT valor FROM parametros WHERE clave = 'mensaje'")).rows[0].valor
    expect(final.pilares).toEqual(MENSAJE_INICIAL.pilares)
    expect(final.preguntas.slice(0, 5)).toEqual(MENSAJE_INICIAL.preguntas.slice(0, 5))
  })

  it('migración 008: el aviso de que el equipo perdió conexión en el primer pilar y en la objeción de la luz, con bitácora y una sola vez', async () => {
    // Lo que dejó la migración 006 (escrito a mano), con una sexta pregunta que no se toca.
    const de006 = {
      central: 'Central.',
      pilares: [
        { nombre: 'Aviso en el momento', prueba: 'Mide minuto a minuto y avisa por WhatsApp y mail cuando sale del rango o cuando el dispositivo pierde conexión (corte de luz o de WiFi). Rango y demora configurables.' },
        { nombre: 'Otro', prueba: 'Igual.' },
      ],
      preguntas: [
        { pregunta: 'Si se corta la luz, tampoco anda.', respuesta: 'Cierto, no funciona sin luz. Por eso, cuando deja de reportar, el aviso sale igual.' },
        { pregunta: '¿Sexta?', respuesta: 'Se queda.' },
      ],
    }
    await a.db.query("INSERT INTO parametros (clave, valor) VALUES ('mensaje', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor", [JSON.stringify(de006)])
    const antes = Number((await a.db.query("SELECT count(*) AS n FROM bitacora WHERE accion = 'configuracion_editada'")).rows[0].n)
    const sql = readFileSync(join(import.meta.dirname, '..', 'migraciones', '008_aviso_perdio_conexion.sql'), 'utf8')
    await a.db.query(sql)
    await a.db.query(sql)
    const valor = (await a.db.query("SELECT valor FROM parametros WHERE clave = 'mensaje'")).rows[0].valor
    expect(valor).toEqual({
      central: 'Central.',
      pilares: [
        { nombre: 'Aviso en el momento', prueba: 'Mide minuto a minuto y, si sale del rango, te llega el aviso por WhatsApp y mail. Avisa que el equipo perdió conexión. Puede suceder por falta de energía o por falta de internet. Rango y demora configurables.' },
        { nombre: 'Otro', prueba: 'Igual.' },
      ],
      preguntas: [
        { pregunta: 'Si se corta la luz, tampoco anda.', respuesta: 'Cierto, no funciona sin luz. Pero avisa que el equipo perdió conexión, así te enterás igual.' },
        { pregunta: '¿Sexta?', respuesta: 'Se queda.' },
      ],
    })
    const despues = Number((await a.db.query("SELECT count(*) AS n FROM bitacora WHERE accion = 'configuracion_editada'")).rows[0].n)
    expect(despues - antes).toBe(1)
  })

  it('migración 008: respeta cada texto que Eric ya editó (cambia solo el que sigue siendo el de la 006)', async () => {
    const mezcla = {
      central: 'Central.',
      pilares: [{ nombre: 'Aviso en el momento', prueba: 'Mío.' }],
      preguntas: [{ pregunta: 'Si se corta la luz, tampoco anda.', respuesta: 'Cierto, no funciona sin luz. Por eso, cuando deja de reportar, el aviso sale igual.' }],
    }
    await a.db.query("INSERT INTO parametros (clave, valor) VALUES ('mensaje', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor", [JSON.stringify(mezcla)])
    await a.db.query(readFileSync(join(import.meta.dirname, '..', 'migraciones', '008_aviso_perdio_conexion.sql'), 'utf8'))
    const valor = (await a.db.query("SELECT valor FROM parametros WHERE clave = 'mensaje'")).rows[0].valor
    expect(valor.pilares).toEqual([{ nombre: 'Aviso en el momento', prueba: 'Mío.' }])
    expect(valor.preguntas[0].respuesta).toBe('Cierto, no funciona sin luz. Pero avisa que el equipo perdió conexión, así te enterás igual.')
    // Todo editado: no cambia nada.
    const editado = { central: 'Otro.', pilares: [{ nombre: 'Mío', prueba: 'Propio' }], preguntas: [{ pregunta: '¿A?', respuesta: 'B' }] }
    await a.db.query("INSERT INTO parametros (clave, valor) VALUES ('mensaje', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor", [JSON.stringify(editado)])
    await a.db.query(readFileSync(join(import.meta.dirname, '..', 'migraciones', '008_aviso_perdio_conexion.sql'), 'utf8'))
    expect((await a.db.query("SELECT valor FROM parametros WHERE clave = 'mensaje'")).rows[0].valor).toEqual(editado)
  })

  it('migración 006: no toca un mensaje que Eric ya editó', async () => {
    const editado = { central: 'Otro.', pilares: [{ nombre: 'Mío', prueba: 'Propio' }], preguntas: [{ pregunta: '¿A?', respuesta: 'B' }] }
    await a.db.query("INSERT INTO parametros (clave, valor) VALUES ('mensaje', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor", [JSON.stringify(editado)])
    await a.db.query(readFileSync(join(import.meta.dirname, '..', 'migraciones', '006_mensaje_pilares_y_objeciones.sql'), 'utf8'))
    expect((await a.db.query("SELECT valor FROM parametros WHERE clave = 'mensaje'")).rows[0].valor).toEqual(editado)
  })
})
