// La cola de medición sale a AltoqueAds con el token cargado en Integraciones (nunca sin token) y con el cuerpo del
// contrato de docs/EVENTOS.md de AltoqueAds.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { medirRegistro, procesarMedicion } from '../src/lib/medicion'
import { guardarSecreto, SECRETOS } from '../src/lib/parametros'
import { crearArnes, type Arnes } from './arnes'

const enviados: { url: string; auth: string | null; cuerpo: unknown }[] = []
const fetchFalso = (async (url: string | URL | Request, init?: RequestInit) => {
  enviados.push({ url: String(url), auth: new Headers(init?.headers).get('authorization'), cuerpo: JSON.parse(String(init?.body ?? 'null')) })
  return new Response('{"ok":true}', { status: 200 })
}) as typeof fetch

let a: Arnes
beforeAll(async () => { a = await crearArnes({ fetch: fetchFalso }) })
afterAll(async () => { await a.cerrar() })

describe('cola de medición', () => {
  it('sin token no manda nada; con token manda el registro con su red y queda enviado', async () => {
    // 2026-12-03 15:00 en Buenos Aires = 18:00 UTC.
    const ms = Date.UTC(2026, 11, 3, 18, 0, 0)
    await medirRegistro(a.ctx, { id: 'r1', atribucion: { utm: { source: 'tiktok', medium: 'social', campaign: 'martin' }, landing: '/martin' }, confirmadoMs: ms })
    await procesarMedicion(a.ctx)
    expect(enviados).toEqual([])
    await guardarSecreto(a.db, a.ctx.cifrador, SECRETOS.altoqueadsToken, 'ak_ev_token-de-prueba')
    await procesarMedicion(a.ctx)
    expect(enviados).toHaveLength(1)
    expect(enviados[0]!.url).toBe('https://ads.altoque.pro/api/ingest/events')
    expect(enviados[0]!.auth).toBe('Bearer ak_ev_token-de-prueba')
    expect(enviados[0]!.cuerpo).toEqual({ eventos: [{
      id: 'registro:r1', tipo: 'registro', usuario: 'r1', fecha: '2026-12-03T18:00:00.000Z', order_id: 'r1',
      utm: { source: 'tiktok', medium: 'social', campaign: 'martin' }, landing: '/martin',
    }] })
    const fila = (await a.db.query("SELECT estado FROM altoqueads_cola WHERE id = 'altoqueads:registro:r1'")).rows[0]
    expect(fila.estado).toBe('enviado')
  })
})
