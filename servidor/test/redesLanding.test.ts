// Las redes del proyecto en la landing servida por la API (ESTANDARES F16): el bloque del pie en la marca, el sameAs en
// el JSON-LD de Organization (no en Product), la copia en la base para arrancar con Web-redes caído, el pie limpio sin
// redes y el clic que sale a AltoqueAds por la cola. Los valores esperados están escritos a mano.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { codificarAtribucion } from '../src/lib/altoqueads/index'
import { CLAVE_COPIA_REDES, crearRedesCentinela } from '../src/lib/redesLanding'
import { crearArnes, type Arnes } from './arnes'

const URL_REDES = 'https://redes.invalid/api/publico/redes/centinela'
const DATOS = {
  proyecto: 'centinela', nombre: 'Centinela',
  personajes: [{ nombre: 'Lola', redes: [
    { red: 'instagram', nombre: 'Instagram', url: 'https://www.instagram.com/lola.prueba/' },
    { red: 'tiktok', nombre: 'TikTok', url: 'https://www.tiktok.com/@lola.prueba' },
    { red: 'youtube', nombre: 'YouTube', url: 'https://www.youtube.com/@lola.prueba' },
    { red: 'facebook', nombre: 'Facebook', url: 'https://www.facebook.com/profile.php?id=123' },
  ] }],
}
const PLANTILLA = '<!doctype html><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Product","name":"Centinela"},{"@type":"Organization","name":"Centinela"}]}</script><footer><p>Pie</p><!--redes-proyecto--></footer>'

// Lo que contesta Web-redes en cada test (estado: 200 con DATOS, 404 o caído).
let respuesta: 'datos' | '404' | 'caido' = 'datos'
const fetchFalso = (async (url: string | URL | Request) => {
  if (String(url) === URL_REDES) {
    if (respuesta === 'caido') throw new Error('sin conexión')
    return respuesta === '404' ? new Response('{"error":"no"}', { status: 404 }) : new Response(JSON.stringify(DATOS), { status: 200 })
  }
  return new Response('{}', { status: 200 })
}) as typeof fetch

let a: Arnes
beforeAll(async () => {
  a = await crearArnes({ fetch: fetchFalso })
  mkdirSync(join(a.ctx.config.SITIO_DIR, 'martin'), { recursive: true })
  writeFileSync(join(a.ctx.config.SITIO_DIR, 'martin', 'index.html'), PLANTILLA)
})
afterAll(async () => { await a.cerrar() })
beforeEach(() => { respuesta = 'datos' })

const jsonLd = (html: string) => JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]!) as { '@graph': Record<string, unknown>[] }

describe('redes en la landing', () => {
  it('con datos de Web-redes: el bloque en el pie con los 4 enlaces y el sameAs solo en Organization', async () => {
    await a.ctx.redes.refrescar()
    const html = (await request(a.app).get('/api/landing/martin').expect(200)).text
    expect(html).toContain('Seguí a Lola en Instagram, TikTok, YouTube y Facebook')
    expect(html).not.toContain('<!--redes-proyecto-->')
    const hrefs = [...html.matchAll(/class="redes-proyecto__enlace" href="([^"]+)"/g)].map(m => m[1])
    expect(hrefs).toEqual([
      'https://www.instagram.com/lola.prueba/', 'https://www.tiktok.com/@lola.prueba', 'https://www.youtube.com/@lola.prueba',
      'https://www.facebook.com/profile.php?id=123',
    ])
    // Sin UTM en los enlaces salientes y con su ícono SVG.
    expect(html).not.toContain('utm_')
    expect((html.match(/<svg class="redes-proyecto__icono"/g) ?? []).length).toBe(4)
    const grafo = jsonLd(html)['@graph']
    expect(grafo[0]).toEqual({ '@type': 'Product', name: 'Centinela' })
    expect(grafo[1]).toEqual({
      '@type': 'Organization', name: 'Centinela',
      sameAs: ['https://www.instagram.com/lola.prueba/', 'https://www.tiktok.com/@lola.prueba', 'https://www.youtube.com/@lola.prueba', 'https://www.facebook.com/profile.php?id=123'],
    })
  })

  it('guarda la copia en la base: arrancando con Web-redes caído, la landing sale con lo último', async () => {
    await a.ctx.redes.refrescar()
    const fila = (await a.db.query('SELECT valor FROM parametros WHERE clave = $1', [CLAVE_COPIA_REDES])).rows[0] as { valor: unknown }
    expect(fila.valor).toEqual(DATOS)
    respuesta = 'caido'
    const otra = crearRedesCentinela({ url: URL_REDES, db: a.db, fetch: fetchFalso, avisar: () => {} })
    await otra.iniciar()
    expect(otra.actual()?.personajes[0]?.nombre).toBe('Lola')
    expect(otra.actual()?.personajes[0]?.redes.length).toBe(4)
  })

  it('sin redes (404 en Web-redes): el pie queda como estaba, sin la marca ni sameAs', async () => {
    respuesta = '404'
    await a.ctx.redes.refrescar()
    const html = (await request(a.app).get('/api/landing/martin').expect(200)).text
    expect(html).toBe('<!doctype html><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Product","name":"Centinela"},{"@type":"Organization","name":"Centinela"}]}</script><footer><p>Pie</p></footer>')
  })
})

describe('clic a una red', () => {
  it('encola el evento clic_red para AltoqueAds con la red, la landing y el primer contacto de la cookie', async () => {
    const cookie = `ak_atrib=${codificarAtribucion({ utm: { source: 'instagram', campaign: 'martin' }, landing: '/martin' })}`
    await request(a.app).post('/api/clic-red').set('Cookie', cookie)
      .send({ tipo: 'clic_red', subtipo: 'youtube', red: 'youtube', personaje: 'Lola', pagina: '/martin' }).expect(204)
    const filas = (await a.db.query("SELECT id, destino, datos FROM altoqueads_cola WHERE id LIKE 'altoqueads:clic_red:%'")).rows as { id: string; destino: string; datos: Record<string, unknown> }[]
    expect(filas.length).toBe(1)
    expect(filas[0]!.id).toMatch(/^altoqueads:clic_red:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(filas[0]!.destino).toBe('altoqueads')
    expect(filas[0]!.datos).toMatchObject({ tipo: 'clic_red', subtipo: 'youtube', atribucion: { utm: { source: 'instagram', campaign: 'martin' }, landing: '/martin' } })
    // Nunca por Measurement Protocol (GA4 lo recibe del navegador).
    expect((await a.db.query("SELECT 1 FROM altoqueads_cola WHERE id LIKE 'ga4:clic_red:%'")).rowCount).toBe(0)
  })

  it('sin red válida, 400; una página con forma rara no va como landing', async () => {
    await request(a.app).post('/api/clic-red').send({ subtipo: 'Mal Red' }).expect(400)
    await request(a.app).post('/api/clic-red').send({ subtipo: 'tiktok', pagina: '/<script>' }).expect(204)
    const f = (await a.db.query("SELECT datos FROM altoqueads_cola WHERE datos->>'subtipo' = 'tiktok'")).rows[0] as { datos: Record<string, unknown> }
    expect(f.datos.atribucion ?? null).toBeNull()
  })
})
