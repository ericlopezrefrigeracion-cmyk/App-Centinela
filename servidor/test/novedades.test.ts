// Canal de novedades del superadmin (ESTANDARES D12): el stream solo abre con la sesión del panel (la cookie de
// acceso) de una cuenta activa, vive como mucho lo que le queda a esa sesión, y cada mutación avisa su tema.
// Valores esperados escritos a mano.
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { crearArnes, EMAIL_ADMIN, type Arnes } from './arnes'
import { registrarBitacora } from '../src/lib/bitacora'
import { avisarMutaciones, novedades, temasDeRuta } from '../src/lib/novedades'

const SECRETO = 'x'.repeat(40) // el JWT_SECRET del arnés
let a: Arnes
let servidor: http.Server
let puerto = 0
let usuarioId = ''
const abiertos: http.ClientRequest[] = []

beforeAll(async () => {
  a = await crearArnes()
  usuarioId = (await a.db.query('SELECT id FROM usuarios WHERE email = $1', [EMAIL_ADMIN])).rows[0].id
  servidor = a.app.listen(0, '127.0.0.1')
  await new Promise<void>(r => servidor.once('listening', () => r()))
  puerto = (servidor.address() as AddressInfo).port
})
afterEach(() => { for (const p of abiertos.splice(0)) p.destroy() })
afterAll(async () => {
  novedades.cerrar()
  servidor.closeAllConnections()
  await new Promise<void>(r => servidor.close(() => r()))
  await a.cerrar()
})

/** La cookie de acceso de una sesión del superadmin, como la firma auth/sesiones.ts. */
const cookie = (carga: object = { sub: usuarioId, rol: 'superadmin' }, opciones: jwt.SignOptions = { expiresIn: 900 }, secreto = SECRETO) =>
  `cat=${jwt.sign(carga, secreto, { algorithm: 'HS256', ...opciones })}`

interface Respuesta { estado: number; cabeceras: http.IncomingHttpHeaders; texto: () => string; terminado: () => boolean }
/** Un pedido que resuelve apenas llegan los encabezados (el stream no termina nunca) y sigue juntando el cuerpo. */
function abrir(cookies?: string): Promise<Respuesta> {
  return new Promise((resolver, rechazar) => {
    const p = http.get({ host: '127.0.0.1', port: puerto, path: '/api/novedades', headers: cookies ? { cookie: cookies } : {} }, (res) => {
      let texto = ''
      let terminado = false
      res.setEncoding('utf8')
      res.on('data', (d: string) => { texto += d })
      res.on('close', () => { terminado = true })
      resolver({ estado: res.statusCode ?? 0, cabeceras: res.headers, texto: () => texto, terminado: () => terminado })
    })
    p.on('error', rechazar)
    abiertos.push(p)
  })
}
const esperar = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
async function hasta(condicion: () => boolean): Promise<void> {
  for (let i = 0; i < 300 && !condicion(); i++) await esperar(10)
  expect(condicion()).toBe(true)
}
const temas = (r: Respuesta) => [...r.texto().matchAll(/data: (.+)\n/g)].map(m => m[1])

describe('sin una sesión válida del panel, 401', () => {
  it('sin cookie', async () => {
    expect((await abrir()).estado).toBe(401)
    await request(a.app).get('/api/novedades/sesion').expect(401)
  })

  it('sesión vencida', async () => {
    expect((await abrir(cookie(undefined, { expiresIn: -5 }))).estado).toBe(401)
  })

  it('un token de otro propósito (el desafío del doble factor) no abre el stream', async () => {
    expect((await abrir(cookie({ sub: usuarioId, tipo: 'desafio2fa' }))).estado).toBe(401)
  })

  it('firma inválida: otra clave o sin firmar', async () => {
    expect((await abrir(cookie(undefined, undefined, 'otra-clave-distinta-de-la-del-servidor'))).estado).toBe(401)
    const cuerpo = Buffer.from(JSON.stringify({ sub: usuarioId, rol: 'superadmin', exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url')
    expect((await abrir(`cat=${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${cuerpo}.`)).estado).toBe(401)
  })

  it('una cuenta desactivada no abre el stream aunque su cookie todavía valga', async () => {
    await a.db.query('UPDATE usuarios SET activo = false WHERE id = $1', [usuarioId])
    try {
      expect((await abrir(cookie())).estado).toBe(401)
    } finally {
      await a.db.query('UPDATE usuarios SET activo = true WHERE id = $1', [usuarioId])
    }
  })

  it('ninguno de los rechazos dejó una conexión abierta', () => {
    expect(novedades.conexiones()).toBe(0)
  })
})

describe('con la sesión del panel', () => {
  it('GET /api/novedades/sesion responde 200 (el panel lo pide antes de conectar, y ahí renueva si venció)', async () => {
    const r = await request(a.app).get('/api/novedades/sesion').set('Cookie', cookie()).expect(200)
    expect(r.body).toEqual({ ok: true })
  })

  it('abre el stream y le llega el tema de lo que cambia: la bitácora y lo que se avise', async () => {
    const r = await abrir(cookie())
    expect(r.estado).toBe(200)
    expect(r.cabeceras['content-type']).toBe('text/event-stream; charset=utf-8')
    expect(r.cabeceras['x-accel-buffering']).toBe('no')
    await hasta(() => novedades.conexiones() === 1)
    await registrarBitacora(a.db, { accion: 'prueba_novedades' })
    novedades.emitir('correo')
    await hasta(() => r.texto().includes('data: correo'))
    expect(temas(r)).toEqual(['bitacora', 'correo'])
  })

  it('el stream no vive más que la sesión que lo abrió', async () => {
    const r = await abrir(cookie(undefined, { expiresIn: 2 }))
    expect(r.estado).toBe(200)
    await hasta(() => r.terminado())
  })
})

describe('qué tema avisa cada mutación', () => {
  it('por la ruta: lo del panel y lo que hace el cliente desde /suscripcion', () => {
    expect(temasDeRuta('/api/admin/registros/abc')).toEqual(['registros'])
    expect(temasDeRuta('/api/admin/casilla/enviar')).toEqual(['correo'])
    expect(temasDeRuta('/api/admin/clientes/1/suspender')).toEqual(['clientes'])
    expect(temasDeRuta('/api/admin/pedidos/1/despacho')).toEqual(['clientes'])
    expect(temasDeRuta('/api/admin/suscripciones/1/suspender')).toEqual(['clientes'])
    expect(temasDeRuta('/api/admin/licencias/1/activar')).toEqual(['clientes'])
    expect(temasDeRuta('/api/admin/bajas/1/reintentar')).toEqual(['bajas', 'clientes'])
    expect(temasDeRuta('/api/admin/integraciones/resend')).toEqual(['integraciones'])
    expect(temasDeRuta('/api/admin/facturacion/certificado')).toEqual(['integraciones'])
    expect(temasDeRuta('/api/admin/configuracion')).toEqual(['parametros'])
    expect(temasDeRuta('/api/cliente/pedidos')).toEqual(['clientes'])
    expect(temasDeRuta('/api/cliente/baja')).toEqual(['bajas', 'clientes'])
    // Una sección nueva avisa sola su nombre; lo que no es del panel, nada.
    expect(temasDeRuta('/api/admin/seccion-nueva/1')).toEqual(['seccion-nueva'])
    expect(temasDeRuta('/api/admin/autenticador/restablecer')).toEqual([])
    expect(temasDeRuta('/api/auth/ingresar')).toEqual([])
    expect(temasDeRuta('/api/telemet/app/equipos')).toEqual([])
  })

  it('punto central: avisa la mutación que sale bien; la que falla y la lectura, no', async () => {
    const app = express()
    app.use('/api', avisarMutaciones)
    app.put('/api/admin/casilla/:id/archivar', (_req, res) => { res.json({ ok: true }) })
    app.put('/api/admin/casilla/:id/falla', (_req, res) => { res.status(400).json({ error: 'no' }) })
    app.get('/api/admin/casilla', (_req, res) => { res.json([]) })
    const r = await abrir(cookie())
    await hasta(() => novedades.conexiones() === 1)
    await request(app).put('/api/admin/casilla/1/falla').expect(400)
    await request(app).get('/api/admin/casilla').expect(200)
    await request(app).put('/api/admin/casilla/1/archivar?x=1').expect(200)
    await hasta(() => r.texto().includes('data: correo'))
    novedades.emitir('fin')
    await hasta(() => r.texto().includes('data: fin'))
    expect(temas(r)).toEqual(['correo', 'fin'])
  })
})
