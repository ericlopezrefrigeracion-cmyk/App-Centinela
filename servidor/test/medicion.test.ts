// El aviso de cada registro a Web-redes (desde el 05/12/2026, en lugar de AltoqueAds): sale con la URL y el token del
// .env, con el cuerpo del contrato de /api/ingest/registros (el de cliente-altoqueads), y sin los dos espera en la cola.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { medirRegistro, procesarMedicion } from '../src/lib/medicion'
import { crearArnes, type Arnes } from './arnes'

const URL_REDES = 'https://redes.invalid/api/ingest/registros'
const TOKEN = 'wr_reg_token-de-prueba-largo'

function fetchQueAnota() {
  const enviados: { url: string; auth: string | null; cuerpo: unknown }[] = []
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    enviados.push({ url: String(url), auth: new Headers(init?.headers).get('authorization'), cuerpo: JSON.parse(String(init?.body ?? 'null')) })
    return new Response('{"recibidos":1,"nuevos":1,"repetidos":0,"ignorados":0}', { status: 200 })
  }) as typeof fetch
  return { enviados, f }
}

// 2026-12-03 15:00 en Buenos Aires = 18:00 UTC.
const MS = Date.UTC(2026, 11, 3, 18, 0, 0)
const ATRIBUCION = { utm: { source: 'tiktok', medium: 'social', campaign: 'martin', content: 'angulo-central' }, landing: '/martin' }

describe('sin Web-redes en el .env', () => {
  const { enviados, f } = fetchQueAnota()
  let a: Arnes
  beforeAll(async () => { a = await crearArnes({ fetch: f }) })
  afterAll(async () => { await a.cerrar() })

  it('no manda nada y el registro espera pendiente en la cola', async () => {
    await medirRegistro(a.ctx, { id: 'r0', atribucion: ATRIBUCION, confirmadoMs: MS })
    await procesarMedicion(a.ctx)
    expect(enviados).toEqual([])
    const fila = (await a.db.query("SELECT estado, intentos FROM altoqueads_cola WHERE id = 'altoqueads:registro:r0'")).rows[0]
    expect(fila).toEqual({ estado: 'pendiente', intentos: 0 })
  })
})

describe('con Web-redes en el .env', () => {
  const { enviados, f } = fetchQueAnota()
  let a: Arnes
  beforeAll(async () => { a = await crearArnes({ fetch: f, env: { REDES_REGISTROS_URL: URL_REDES, REDES_REGISTROS_TOKEN: TOKEN } }) })
  afterAll(async () => { await a.cerrar() })

  it('manda el registro enseguida, con su ángulo en utm_content, y queda enviado', async () => {
    await medirRegistro(a.ctx, { id: 'r1', atribucion: ATRIBUCION, confirmadoMs: MS })
    await procesarMedicion(a.ctx)
    expect(enviados).toHaveLength(1)
    expect(enviados[0]!.url).toBe(URL_REDES)
    expect(enviados[0]!.auth).toBe(`Bearer ${TOKEN}`)
    expect(enviados[0]!.cuerpo).toEqual({ eventos: [{
      id: 'registro:r1', tipo: 'registro', usuario: 'r1', fecha: '2026-12-03T18:00:00.000Z', order_id: 'r1',
      utm: { source: 'tiktok', medium: 'social', campaign: 'martin', content: 'angulo-central' }, landing: '/martin',
    }] })
    const fila = (await a.db.query("SELECT estado FROM altoqueads_cola WHERE id = 'altoqueads:registro:r1'")).rows[0]
    expect(fila.estado).toBe('enviado')
  })

  it('una cuenta de prueba sale marcada con subtipo "prueba"', async () => {
    enviados.length = 0
    await medirRegistro(a.ctx, { id: 'r2', atribucion: null, confirmadoMs: MS, prueba: true })
    await procesarMedicion(a.ctx)
    expect(enviados.map(e => e.cuerpo)).toEqual([{ eventos: [{ id: 'registro:r2', tipo: 'registro', subtipo: 'prueba', usuario: 'r2', fecha: '2026-12-03T18:00:00.000Z', order_id: 'r2' }] }])
  })

  it('si Web-redes no responde, queda pendiente para reintentar (nunca falla el alta)', async () => {
    const caido = (async () => { throw new Error('sin conexión') }) as typeof fetch
    const b = await crearArnes({ fetch: caido, env: { REDES_REGISTROS_URL: URL_REDES, REDES_REGISTROS_TOKEN: TOKEN } })
    try {
      await expect(medirRegistro(b.ctx, { id: 'r3', atribucion: ATRIBUCION, confirmadoMs: MS })).resolves.toBeUndefined()
      await procesarMedicion(b.ctx)
      const fila = (await b.db.query("SELECT estado, intentos FROM altoqueads_cola WHERE id = 'altoqueads:registro:r3'")).rows[0]
      expect(fila.estado).toBe('pendiente')
      expect(fila.intentos).toBeGreaterThanOrEqual(1)
    } finally {
      await b.cerrar()
    }
  })
})
