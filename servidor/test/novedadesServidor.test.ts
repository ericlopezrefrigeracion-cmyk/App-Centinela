// Canal de novedades, lado servidor (Proyectos/plantillas/novedades/servidor): con un servidor HTTP de verdad en un
// puerto libre y un lector que junta lo que llega por el stream. Los valores esperados se escriben a mano.
//
// La huella: novedadesServidor.ts tiene que ser igual en todos los proyectos que usan Server-Sent Events. Si se
// mejora, se mejora en la plantilla, se corre `node huellas.mjs` ahí, se pega la huella nueva acá y se copian el
// archivo y este test a todos el mismo día.
import { afterEach, describe, expect, it } from 'vitest'
import http from 'node:http'
import net from 'node:net'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { crearNovedades, type Novedades, type OpcionesNovedades, type Quien } from '../src/lib/novedadesServidor'

/** Dónde está el archivo de la plantilla, desde la carpeta donde corre Vitest (lo único que cambia en cada proyecto, con el import). */
const ARCHIVO = 'src/lib/novedadesServidor.ts'
const HUELLA = '27b4a351'

function huella(texto: string): string {
  let h = 0x811c9dc5
  const limpio = texto.replace(/\r/g, '')
  for (let i = 0; i < limpio.length; i++) {
    h ^= limpio.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

const esperar = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
/** Espera (hasta unos 3 s) a que se cumpla la condición. */
async function hasta(condicion: () => boolean): Promise<void> {
  for (let i = 0; i < 300 && !condicion(); i++) await esperar(10)
  expect(condicion()).toBe(true)
}

interface Lector { estado: number; cabeceras: http.IncomingHttpHeaders; texto: () => string; terminado: () => boolean; cortar: () => void }

let servidor: http.Server | null = null
let novedades: Novedades | null = null
const lectores: Lector[] = []

/** Levanta el servidor: quién es cada pedido sale del encabezado de prueba "x-quien" (usuario|grupo1,grupo2|vidaMs). */
async function levantar(opciones: OpcionesNovedades = {}): Promise<Novedades> {
  const n = crearNovedades(opciones)
  novedades = n
  servidor = http.createServer((req, res) => {
    const partes = String(req.headers['x-quien'] ?? 'u1').split('|')
    const quien: Quien = { usuario: partes[0] ?? 'u1', grupos: partes[1] ? partes[1].split(',') : [], vidaMs: partes[2] ? Number(partes[2]) : undefined }
    n.atender(req, res, quien)
  })
  await new Promise<void>(r => servidor!.listen(0, '127.0.0.1', r))
  return n
}

function conectar(quien = 'u1'): Promise<Lector> {
  const puerto = (servidor!.address() as AddressInfo).port
  return new Promise((resolver, rechazar) => {
    const pedido = http.get({ host: '127.0.0.1', port: puerto, path: '/api/novedades', headers: { 'x-quien': quien } }, (res) => {
      let texto = ''
      let terminado = false
      res.setEncoding('utf8')
      res.on('data', (d: string) => { texto += d })
      res.on('end', () => { terminado = true })
      res.on('close', () => { terminado = true })
      const lector: Lector = { estado: res.statusCode ?? 0, cabeceras: res.headers, texto: () => texto, terminado: () => terminado, cortar: () => pedido.destroy() }
      lectores.push(lector)
      resolver(lector)
    })
    pedido.on('error', rechazar)
  })
}

afterEach(async () => {
  for (const l of lectores.splice(0)) l.cortar()
  novedades?.cerrar()
  novedades = null
  if (servidor) { servidor.closeAllConnections(); await new Promise<void>(r => servidor!.close(() => r())); servidor = null }
})

describe('el stream', () => {
  it('abre con 200, text/event-stream, sin caché, sin buffer de nginx y con un primer comentario', async () => {
    const n = await levantar()
    const l = await conectar()
    expect(l.estado).toBe(200)
    expect(l.cabeceras['content-type']).toBe('text/event-stream; charset=utf-8')
    expect(l.cabeceras['cache-control']).toBe('no-cache, no-transform')
    expect(l.cabeceras['x-accel-buffering']).toBe('no')
    expect(l.cabeceras['content-encoding']).toBeUndefined()
    await hasta(() => l.texto() === ': conectado\n\n')
    expect(n.conexiones()).toBe(1)
  })

  it('un tema emitido llega como evento "novedad" con solo el nombre', async () => {
    const n = await levantar()
    const l = await conectar()
    await hasta(() => n.conexiones() === 1)
    expect(n.emitir('pedidos')).toBe(1)
    await hasta(() => l.texto().endsWith('event: novedad\ndata: pedidos\n\n'))
    expect(l.texto()).toBe(': conectado\n\nevent: novedad\ndata: pedidos\n\n')
  })

  it('lo que no tiene forma de tema no se emite (nunca viajan datos)', async () => {
    const n = await levantar()
    const l = await conectar()
    await hasta(() => n.conexiones() === 1)
    for (const malo of ['', 'Pedidos', 'con espacio', '{"id":1}', 'dos\nlineas', 'a'.repeat(41)]) expect(n.emitir(malo)).toBe(0)
    n.emitir('ok')
    await hasta(() => l.texto().includes('data: ok'))
    expect(l.texto()).toBe(': conectado\n\nevent: novedad\ndata: ok\n\n')
  })

  it('manda un latido como comentario cada latidoMs', async () => {
    const n = await levantar({ latidoMs: 30 })
    const l = await conectar()
    await hasta(() => n.conexiones() === 1)
    await hasta(() => l.texto().split(': latido\n\n').length - 1 >= 2)
    expect(l.texto().replace(/: latido\n\n/g, '')).toBe(': conectado\n\n')
  })
})

describe('para quién es cada aviso', () => {
  it('sin destino va a todos; con usuario, solo a ese; con grupo, a quien lo tenga', async () => {
    const n = await levantar()
    const ana = await conectar('ana|equipo,MANAGE_CHAT')
    const beto = await conectar('beto|equipo')
    const cliente = await conectar('cliente-1')
    await hasta(() => n.conexiones() === 3)
    expect(n.emitir('general')).toBe(3)
    expect(n.emitir('chat', { grupo: 'MANAGE_CHAT' }, { usuario: 'cliente-1' })).toBe(2)
    expect(n.emitir('pedidos', { grupo: 'equipo' })).toBe(2)
    expect(n.emitir('nadie', { usuario: 'no-existe' })).toBe(0)
    n.emitir('fin')
    await hasta(() => [ana, beto, cliente].every(l => l.texto().includes('data: fin')))
    const temas = (l: Lector) => [...l.texto().matchAll(/data: (.+)\n/g)].map(m => m[1])
    expect(temas(ana)).toEqual(['general', 'chat', 'pedidos', 'fin'])
    expect(temas(beto)).toEqual(['general', 'pedidos', 'fin'])
    expect(temas(cliente)).toEqual(['general', 'chat', 'fin'])
  })
})

describe('límites y cierre', () => {
  it('la conexión que pasa el tope por usuario recibe 429; otro usuario entra', async () => {
    const n = await levantar({ maxPorUsuario: 2 })
    await conectar('ana'); await conectar('ana')
    await hasta(() => n.conexiones() === 2)
    const tercera = await conectar('ana')
    expect(tercera.estado).toBe(429)
    expect((await conectar('beto')).estado).toBe(200)
    await hasta(() => n.conexiones() === 3)
  })

  it('con el tope total lleno responde 429', async () => {
    const n = await levantar({ maxTotal: 1 })
    await conectar('ana')
    await hasta(() => n.conexiones() === 1)
    expect((await conectar('beto')).estado).toBe(429)
  })

  it('cuando el panel corta, la conexión deja de contarse (sin fugas)', async () => {
    const n = await levantar()
    const l = await conectar()
    await hasta(() => n.conexiones() === 1)
    l.cortar()
    await hasta(() => n.conexiones() === 0)
    // Y emitir después no rompe.
    expect(n.emitir('pedidos')).toBe(0)
  })

  it('corta sola cada conexión a la vida máxima', async () => {
    const n = await levantar({ vidaMaxMs: 1_050 })
    const l = await conectar()
    await hasta(() => n.conexiones() === 1)
    await hasta(() => l.terminado())
    expect(n.conexiones()).toBe(0)
  })

  it('si a la sesión le queda menos que la vida máxima, corta cuando vence la sesión', async () => {
    const n = await levantar({ vidaMaxMs: 60_000 })
    const l = await conectar('ana||1000')
    await hasta(() => n.conexiones() === 1)
    await hasta(() => l.terminado())
    expect(n.conexiones()).toBe(0)
  })

  it('cerrar() corta todas y deja de aceptar (503)', async () => {
    const n = await levantar()
    const a = await conectar('ana'); const b = await conectar('beto')
    await hasta(() => n.conexiones() === 2)
    n.cerrar()
    await hasta(() => a.terminado() && b.terminado())
    expect(n.conexiones()).toBe(0)
    expect((await conectar('ana')).estado).toBe(503)
  })

  it('un lector que no lee se corta en vez de acumular memoria', async () => {
    const n = await levantar({ maxPendienteBytes: 4 * 1024 })
    // Un cliente que pide el stream y no lee nunca (pestaña congelada): un socket crudo en pausa.
    const puerto = (servidor!.address() as AddressInfo).port
    const socket = net.connect(puerto, '127.0.0.1')
    socket.on('error', () => {})
    socket.pause()
    socket.write('GET /api/novedades HTTP/1.1\r\nHost: 127.0.0.1\r\nx-quien: ana\r\n\r\n')
    try {
      await hasta(() => n.conexiones() === 1)
      // Se emite hasta que los buffers del sistema se llenan y lo pendiente pasa el tope: ahí la conexión se corta.
      // De a tandas chicas (menos que el tope por vuelta) y dejando correr la red entre una y otra.
      for (let tanda = 0; tanda < 20_000 && n.conexiones() > 0; tanda++) {
        for (let i = 0; i < 50; i++) n.emitir('pedidos')
        await new Promise<void>(r => setImmediate(r))
      }
      expect(n.conexiones()).toBe(0)
    } finally { socket.destroy() }
  }, 30_000)

  it('una ráfaga normal a un lector sano no lo corta', async () => {
    const n = await levantar()
    const l = await conectar()
    await hasta(() => n.conexiones() === 1)
    for (let i = 0; i < 200; i++) n.emitir('pedidos')
    await hasta(() => l.texto().split('data: pedidos').length - 1 === 200)
    expect(n.conexiones()).toBe(1)
  })
})

describe('la copia de la plantilla', () => {
  it('novedadesServidor.ts es igual a la plantilla', () => {
    const texto = readFileSync(path.resolve(process.cwd(), ARCHIVO), 'utf8')
    expect(huella(texto), 'novedadesServidor.ts no es igual a Proyectos/plantillas/novedades/servidor/: lo propio del proyecto va afuera').toBe(HUELLA)
  })
})
