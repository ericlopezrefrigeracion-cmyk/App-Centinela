// Casos de uso de Centinela (pedido de Eric del 04/12/2026, Web-redes/docs/centinela-todo-lo-que-depende-de-temperatura.md):
// la landing los toma de Configuración → Casos de uso, la portada muestra los avisos de los marcados, se editan con
// bitácora, y la migración 005 suma a la demo la sala de servidores y la heladera de vacunas. Los esperados están escritos
// a mano.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Secret, TOTP } from 'otpauth'
import { aplicarCasos, casosDePortada, CASOS_INICIALES, htmlAvisos, htmlCasos, type CasoUso } from '../src/lib/casos'
import { PARAMETROS_INICIALES } from '../src/lib/parametros'
import { crearArnes, EMAIL_ADMIN, type Arnes } from './arnes'

const sala: CasoUso = { nombre: 'Sala <A>', riesgo: 'Se corta el aire', portada: true, aviso: { tipo: 'fuera_de_rango', titulo: 'Sala fuera de rango', valor: '31 °C', detalle: 'Rango: 18 a 27 °C' } }
const vacunas: CasoUso = { nombre: 'Vacunas', riesgo: 'Corte de luz', portada: true, aviso: { tipo: 'sin_conexion', titulo: 'Heladera: dejó de reportar', valor: '9 °C', detalle: 'Corte · 03:40' } }
const freezer: CasoUso = { nombre: 'Freezer', riesgo: 'Puerta abierta', portada: false, aviso: { tipo: 'fuera_de_rango', titulo: 'Freezer', valor: '-5 °C', detalle: 'x' } }

describe('armado de los casos', () => {
  it('cada caso es una tarjeta con su nombre y su riesgo, escapados', () => {
    expect(htmlCasos([sala, freezer])).toBe('<li class="caso"><h3>Sala &lt;A&gt;</h3><p>Se corta el aire</p></li>\n          <li class="caso"><h3>Freezer</h3><p>Puerta abierta</p></li>')
  })
  it('la portada: solo los marcados, punto rojo con temperatura o gris sin ella (aunque tenga una cargada)', () => {
    expect(htmlAvisos([sala, freezer, vacunas])).toBe(
      '<div class="aviso-cabecera"><span class="punto punto-rojo" aria-hidden="true"></span> Centinela · WhatsApp</div>\n'
      + '          <p class="aviso-titulo">Sala fuera de rango</p>\n'
      + '          <p class="aviso-temp">31 °C</p>\n'
      + '          <p class="aviso-detalle">Rango: 18 a 27 °C</p>\n'
      + '          <div class="aviso-separador"></div>\n'
      + '          <div class="aviso-cabecera"><span class="punto punto-gris" aria-hidden="true"></span> Centinela · WhatsApp</div>\n'
      + '          <p class="aviso-titulo">Heladera: dejó de reportar</p>\n'
      + '          <p class="aviso-detalle">Corte · 03:40</p>')
  })
  it('sin ninguno marcado, la portada lleva los dos primeros (nunca queda vacía)', () => {
    const sinMarcar = [sala, vacunas, freezer].map(c => ({ ...c, portada: false }))
    expect(casosDePortada(sinMarcar).map(c => c.nombre)).toEqual(['Sala <A>', 'Vacunas'])
  })
  it('aplicarCasos no deja marcas', () => {
    expect(aplicarCasos('<ul>{{casos}}</ul><figure>{{avisos}}</figure>', [freezer])).not.toContain('{{')
  })
})

describe('los casos de entrada', () => {
  it('cubren lo que pidió Eric: servidores, cámara de frío, medicamentos y vacunas, freezer y "lo que tengas que cuidar"', () => {
    const nombres = CASOS_INICIALES.map(c => c.nombre.toLowerCase())
    for (const n of ['sala de servidores', 'cámara de frío', 'heladera de medicamentos y vacunas', 'freezer']) expect(nombres).toContain(n)
    expect(nombres.some(n => n.includes('laboratorio') && n.includes('depósito'))).toBe(true)
  })
  it('la portada varía entre casos: la sala de servidores fuera de rango y la heladera de vacunas que dejó de reportar', () => {
    expect(casosDePortada(CASOS_INICIALES).map(c => [c.nombre, c.aviso.tipo])).toEqual([
      ['Sala de servidores', 'fuera_de_rango'],
      ['Heladera de medicamentos y vacunas', 'sin_conexion'],
    ])
  })
  it('nunca prometen normas, certificaciones ni que evitan la falla', () => {
    const texto = JSON.stringify(CASOS_INICIALES).toLowerCase()
    expect(texto).not.toMatch(/anmat|certific|cumpl|garantiz|norma|evita|asegura|precio|\$\s?\d/)
  })
})

describe('los casos en la API', () => {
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
    writeFileSync(join(a.ctx.config.SITIO_DIR, 'martin', 'plantilla.html'), '<ul>{{casos}}</ul>')
  })
  afterAll(async () => { await a.cerrar() })

  it('/martin lleva los casos de Configuración; se editan con bitácora y se validan', async () => {
    // Sin guardar nada todavía: los de entrada.
    expect((await request(a.app).get('/api/landing/martin').expect(200)).text).toContain('<h3>Sala de servidores</h3>')
    const conf = await request(a.app).get('/api/admin/configuracion').set('Cookie', cookies).expect(200)
    expect(conf.body.casos).toHaveLength(5)
    await request(a.app).put('/api/admin/configuracion').set('Cookie', cookies).send({ casos: [freezer] }).expect(200)
    expect((await request(a.app).get('/api/landing/martin').expect(200)).text).toBe('<ul><li class="caso"><h3>Freezer</h3><p>Puerta abierta</p></li></ul>')
    const act = await a.db.query("SELECT detalle FROM bitacora WHERE accion = 'configuracion_editada' ORDER BY en DESC LIMIT 1")
    expect(act.rows[0].detalle.casos[0].nombre).toBe('Freezer')
    // Sin casos, sin nombre, o con 4 en la portada: rechazado.
    await request(a.app).put('/api/admin/configuracion').set('Cookie', cookies).send({ casos: [] }).expect(400)
    await request(a.app).put('/api/admin/configuracion').set('Cookie', cookies).send({ casos: [{ ...freezer, nombre: ' ' }] }).expect(400)
    await request(a.app).put('/api/admin/configuracion').set('Cookie', cookies).send({ casos: [sala, sala, sala, sala] }).expect(400)
  })

  it('migración 005: suma la sala de servidores y la heladera de vacunas a una demo que ya existía, una sola vez', async () => {
    const tres = PARAMETROS_INICIALES.demo.equipos.slice(0, 3)
    await a.db.query("INSERT INTO parametros (clave, valor) VALUES ('demo', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor",
      [JSON.stringify({ ...PARAMETROS_INICIALES.demo, equipos: tres })])
    const sql = readFileSync(join(import.meta.dirname, '..', 'migraciones', '005_demo_servidores_y_vacunas.sql'), 'utf8')
    await a.db.query(sql)
    await a.db.query(sql)
    const r = await a.db.query("SELECT valor FROM parametros WHERE clave = 'demo'")
    const equipos = r.rows[0].valor.equipos as { id: string; nombre: string; escenario: string }[]
    expect(equipos.map(e => e.id)).toEqual(['DEMO-01', 'DEMO-02', 'DEMO-03', 'DEMO-04', 'DEMO-05'])
    expect(equipos.slice(3).map(e => [e.nombre, e.escenario])).toEqual([['Sala de servidores', 'fuera_de_rango'], ['Heladera de vacunas', 'sin_conexion']])
    // Lo que suma la migración es lo mismo que trae una base nueva por el seed.
    expect(equipos).toEqual(PARAMETROS_INICIALES.demo.equipos)
  })
})
