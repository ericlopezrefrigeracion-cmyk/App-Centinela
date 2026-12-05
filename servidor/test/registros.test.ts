// Registros de la landing: atribución de primer contacto (cuerpo o cookie), confirmación comprobada con Telemet (un
// token que Telemet no acepta no confirma nada; una cuenta sin registro pendiente tampoco), un solo resultado por
// registro hacia Web-redes y GA4, y las cuentas de prueba que van a Web-redes marcadas (nunca a GA4).
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { codificarAtribucion } from '../src/lib/altoqueads/index'
import { guardarParametro, guardarSecreto, SECRETOS } from '../src/lib/parametros'
import { esRegistroDePrueba } from '../src/lib/registros'
import { crearArnes, telemetFalso, type Arnes } from './arnes'

const tokens = new Map<string, string>([['tok-ana-de-prueba', 'ana@prueba.com'], ['tok-cliente-viejo', 'viejo@prueba.com'], ['tok-beto-de-prueba', 'beto@prueba.com']])
let a: Arnes
beforeAll(async () => { a = await crearArnes({ fetch: telemetFalso(tokens) }) })
afterAll(async () => { await a.cerrar() })

const cola = async () => (await a.db.query<{ id: string; destino: string; datos: { tipo: string; atribucion: { utm?: Record<string, string> } } }>('SELECT id, destino, datos FROM altoqueads_cola ORDER BY id')).rows
const registro = async (mail: string) => (await a.db.query('SELECT * FROM registros WHERE mail = $1', [mail])).rows[0]

describe('registro desde la landing', () => {
  it('guarda la atribución del cuerpo y una segunda vez no la pisa (primer contacto)', async () => {
    const instagram = { utm: { source: 'instagram', medium: 'social', campaign: 'martin' }, landing: '/martin' }
    await request(a.app).post('/api/registro').send({ mail: 'Ana@Prueba.com', nombre: 'Ana', apellido: 'Paz', atribucion: instagram }).expect(200)
    await request(a.app).post('/api/registro').send({ mail: 'ana@prueba.com', nombre: 'Ana María', apellido: 'Paz', atribucion: { utm: { source: 'tiktok', campaign: 'martin' } } }).expect(200)
    const r = await registro('ana@prueba.com')
    expect(r.estado).toBe('pendiente')
    expect(r.atribucion).toEqual(instagram)
  })

  it('un pedido público con el mail de un registro pendiente ajeno no le cambia nada (ni nombre, ni teléfono, ni atribución)', async () => {
    // Valores del registro original, escritos a mano (no leídos de lo que guarda el código).
    await request(a.app).post('/api/registro').send({ mail: 'carla@prueba.com', nombre: 'Carla', apellido: 'Ruiz', telefono: '1155550000' }).expect(200)
    const antes = await registro('carla@prueba.com')
    // Un tercero manda el mismo mail con otros datos y una campaña de anuncios: responde igual (no revela nada)…
    await request(a.app).post('/api/registro')
      .send({ mail: 'CARLA@prueba.com', nombre: 'Intruso', apellido: 'X', telefono: '1199999999', atribucion: { gclid: 'PRUEBA-ajeno', utm: { source: 'google', campaign: 'ajena' } } })
      .expect(200)
    // …y el registro queda exactamente como estaba.
    const despues = await registro('carla@prueba.com')
    expect(despues.nombre).toBe('Carla')
    expect(despues.apellido).toBe('Ruiz')
    expect(despues.telefono).toBe('1155550000')
    expect(despues.atribucion).toBeNull()
    expect(despues).toEqual(antes)
  })

  it('sin atribución en el cuerpo, la toma de la cookie ak_atrib (y el client_id de _ga)', async () => {
    const cookie = `ak_atrib=${codificarAtribucion({ utm: { source: 'youtube', medium: 'social', campaign: 'martin' }, landing: '/martin' })}; _ga=GA1.1.111.222`
    await request(a.app).post('/api/registro').set('Cookie', cookie).send({ mail: 'beto@prueba.com', nombre: 'Beto', apellido: 'Gil' }).expect(200)
    expect((await registro('beto@prueba.com')).atribucion).toEqual({ utm: { source: 'youtube', medium: 'social', campaign: 'martin' }, landing: '/martin', gaClientId: '111.222' })
  })

  it('valida los datos', async () => {
    await request(a.app).post('/api/registro').send({ mail: 'no-es-mail', nombre: 'X', apellido: 'Y' }).expect(400)
  })
})

describe('confirmación', () => {
  it('un token que Telemet no acepta no confirma nada', async () => {
    await request(a.app).post('/api/registro/confirmar').send({ token: 'token-trucho-123' }).expect(401)
    expect((await registro('ana@prueba.com')).estado).toBe('pendiente')
  })

  it('la cuenta de un cliente de antes (sin registro pendiente) no crea ni cuenta nada', async () => {
    const r = await request(a.app).post('/api/registro/confirmar').send({ token: 'tok-cliente-viejo' }).expect(200)
    expect(r.body).toEqual({ confirmado: false })
    expect(await registro('viejo@prueba.com')).toBeUndefined()
    expect(await cola()).toEqual([])
  })

  it('confirma una sola vez y encola un registro para Web-redes con la red de origen', async () => {
    expect((await request(a.app).post('/api/registro/confirmar').send({ token: 'tok-ana-de-prueba' }).expect(200)).body).toEqual({ confirmado: true })
    expect((await request(a.app).post('/api/registro/confirmar').send({ token: 'tok-ana-de-prueba' }).expect(200)).body).toEqual({ confirmado: false })
    const r = await registro('ana@prueba.com')
    expect(r.estado).toBe('confirmado')
    const filas = await cola()
    // Sin GA4 configurado: solo la fila del aviso a Web-redes (destino "altoqueads" del módulo común).
    expect(filas.map(f => f.id)).toEqual([`altoqueads:registro:${r.id}`])
    expect(filas[0]!.datos.tipo).toBe('registro')
    expect(filas[0]!.datos.atribucion.utm).toEqual({ source: 'instagram', medium: 'social', campaign: 'martin' })
  })

  it('con GA4 cargado, una cuenta de prueba va solo a Web-redes, marcada como prueba, y no se le avisa al superadmin', async () => {
    await guardarParametro(a.db, 'medicion', { ga4MeasurementId: 'G-PRUEBA1' })
    await guardarSecreto(a.db, a.ctx.cifrador, SECRETOS.ga4ApiSecret, 'secreto-ga4-de-prueba')
    await a.db.query("UPDATE registros SET prueba = true WHERE mail = 'beto@prueba.com'")
    const antes = await cola()
    expect((await request(a.app).post('/api/registro/confirmar').send({ token: 'tok-beto-de-prueba' }).expect(200)).body).toEqual({ confirmado: true })
    const r = await registro('beto@prueba.com')
    const nuevas = (await cola()).filter(f => !antes.some(x => x.id === f.id))
    expect(nuevas.map(f => f.id)).toEqual([`altoqueads:registro:${r.id}`])
    expect((nuevas[0]!.datos as unknown as { subtipo?: string }).subtipo).toBe('prueba')
    // El aviso al superadmin sale en segundo plano: se le da tiempo y no tiene que haber ninguno de Beto (el de Ana, de la
    // prueba anterior, puede llegar en cualquier momento).
    await new Promise(r => setTimeout(r, 200))
    expect(a.correo.enviados.filter(m => m.asunto.includes('Beto'))).toEqual([])
  })
})

describe('esRegistroDePrueba', () => {
  it('marcado en Registros o con campaña que empieza con "prueba", sin importar mayúsculas', () => {
    expect(esRegistroDePrueba({ prueba: true, atribucion: null })).toBe(true)
    expect(esRegistroDePrueba({ prueba: false, atribucion: { utm: { campaign: 'PRUEBA-redes' } } })).toBe(true)
    expect(esRegistroDePrueba({ prueba: false, atribucion: { utm: { campaign: 'martin' } } })).toBe(false)
    expect(esRegistroDePrueba({ prueba: false, atribucion: { utm: { campaign: 'martin-prueba' } } })).toBe(false)
    expect(esRegistroDePrueba({ prueba: false, atribucion: null })).toBe(false)
  })
})
