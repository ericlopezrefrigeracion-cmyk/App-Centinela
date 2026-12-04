// La landing (/martin) servida por la API: con un anuncio en la dirección y sin primer contacto con anuncio, el
// servidor pone la cookie ak_atrib (ESTANDARES F15: Safari recorta a 24 h la escrita por JavaScript). Los esperados
// están escritos a mano.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { codificarAtribucion, decodificarAtribucion } from '../src/lib/altoqueads/index'
import { crearArnes, type Arnes } from './arnes'

let a: Arnes
beforeAll(async () => {
  a = await crearArnes()
  mkdirSync(join(a.ctx.config.SITIO_DIR, 'martin'), { recursive: true })
  writeFileSync(join(a.ctx.config.SITIO_DIR, 'martin', 'index.html'), '<!doctype html><title>Martín</title>')
})
afterAll(async () => { await a.cerrar() })

const cookieDe = (r: request.Response) => ([] as string[]).concat(r.headers['set-cookie'] ?? []).find(c => c.startsWith('ak_atrib='))

describe('landing servida por la API', () => {
  it('llegada desde un anuncio: Set-Cookie ak_atrib de 90 días (Lax, Secure), privada, con el formato que lee el registro', async () => {
    const r = await request(a.app).get('/api/landing/martin?gclid=PRUEBA-llegada&utm_source=google&utm_campaign=martin').set('X-Forwarded-Proto', 'https').expect(200)
    expect(r.text).toBe('<!doctype html><title>Martín</title>')
    const puesta = cookieDe(r)
    // 90 días en segundos: 90 × 86.400 = 7.776.000.
    expect(puesta).toMatch(/^ak_atrib=[A-Za-z0-9_-]+; Max-Age=7776000; Path=\/; SameSite=Lax; Secure$/)
    expect(r.headers['cache-control']).toBe('private, no-cache')
    expect(decodificarAtribucion(puesta!.split(';')[0]!.slice('ak_atrib='.length)))
      .toEqual({ gclid: 'PRUEBA-llegada', utm: { source: 'google', campaign: 'martin' }, landing: '/martin' })
  })

  it('con un primer contacto con anuncio ya guardado no la pisa; sin anuncio no pone nada', async () => {
    const previa = `ak_atrib=${codificarAtribucion({ utm: { source: 'instagram', campaign: 'martin' }, landing: '/martin' })}`
    const r = await request(a.app).get('/api/landing/martin?gclid=OTRO').set('Cookie', previa).expect(200)
    expect(cookieDe(r)).toBeUndefined()
    expect(r.headers['cache-control']).toBe('no-cache')
    expect(cookieDe(await request(a.app).get('/api/landing/martin').expect(200))).toBeUndefined()
  })

  it('valores con caracteres de control se descartan; una landing que no existe o un nombre raro, 404', async () => {
    expect(cookieDe(await request(a.app).get('/api/landing/martin?gclid=ma%07lo').expect(200))).toBeUndefined()
    await request(a.app).get('/api/landing/no-existe').expect(404)
    await request(a.app).get('/api/landing/..%2Fetc').expect(404)
  })
})
