// Tests de redes-proyecto (se copian con el módulo). Los valores esperados se escriben a mano; el script del navegador
// se prueba tal cual sale de scriptClicRed, en un contexto aislado con un document, un navigator y un gtag falsos.
import { describe, expect, it } from 'vitest'
import vm from 'node:vm'
import {
  conSameAs, crearFuenteRedes, htmlBloqueRedes, insertarBloque, insertarSameAs, leerRedesProyecto, listaConY, MARCA_REDES, redDelClic, sameAsDe, scriptClicRed,
  type RedesProyecto,
} from '../src/lib/redesProyecto'

const DATOS: RedesProyecto = {
  proyecto: 'centinela', nombre: 'Centinela',
  personajes: [{ nombre: 'Martín', redes: [
    { red: 'instagram', nombre: 'Instagram', url: 'https://www.instagram.com/martin.centinela/' },
    { red: 'tiktok', nombre: 'TikTok', url: 'https://www.tiktok.com/@martin.centinela' },
    { red: 'youtube', nombre: 'YouTube', url: 'https://www.youtube.com/@martin.centinela' },
    { red: 'facebook', nombre: 'Facebook', url: 'https://www.facebook.com/profile.php?id=61597217850601' },
  ] }],
}
const ICONOS = { instagram: '<svg data-i="ig"></svg>', tiktok: '<svg data-i="tt"></svg>', youtube: '<svg data-i="yt"></svg>', facebook: '<svg data-i="fb"></svg>' }
const GENERICO = '<svg data-i="link"></svg>'

describe('lectura de lo que devuelve Web-redes', () => {
  it('acepta la forma esperada y descarta lo inválido (http, javascript:, código raro, repetidas, sin redes)', () => {
    expect(leerRedesProyecto(DATOS)).toEqual(DATOS)
    expect(leerRedesProyecto({ proyecto: 'p', nombre: 'P', personajes: [
      { nombre: 'Ana', redes: [
        { red: 'instagram', nombre: 'Instagram', url: 'http://www.instagram.com/ana/' },
        { red: 'x', nombre: 'X', url: 'javascript:alert(1)' },
        { red: 'Mala Red', nombre: 'M', url: 'https://m.test/ana' },
        { red: 'tiktok', nombre: 'TikTok', url: 'https://www.tiktok.com/@ana' },
        { red: 'tiktok', nombre: 'TikTok', url: 'https://www.tiktok.com/@otra' },
      ] },
      { nombre: 'Sin redes', redes: [] },
    ] })).toEqual({ proyecto: 'p', nombre: 'P', personajes: [{ nombre: 'Ana', redes: [{ red: 'tiktok', nombre: 'TikTok', url: 'https://www.tiktok.com/@ana' }] }] })
    expect(leerRedesProyecto({ error: 'No existe' })).toBeNull()
    expect(leerRedesProyecto(null)).toBeNull()
  })
})

describe('el bloque del pie', () => {
  it('"Seguí a Martín en Instagram, TikTok, YouTube y Facebook" con un enlace por red, sin UTM', () => {
    const html = htmlBloqueRedes(DATOS, { iconos: ICONOS, iconoGenerico: GENERICO })
    expect(html).toContain('<p class="redes-proyecto__texto">Seguí a Martín en Instagram, TikTok, YouTube y Facebook</p>')
    expect(html).toContain('<li><a class="redes-proyecto__enlace" href="https://www.facebook.com/profile.php?id=61597217850601" target="_blank" rel="noopener" data-red="facebook" data-personaje="Martín" aria-label="Martín en Facebook"><svg data-i="fb"></svg><span>Facebook</span></a></li>')
    expect(html.startsWith('<nav class="redes-proyecto" data-redes-proyecto aria-label="Redes de Centinela">')).toBe(true)
    expect(html).not.toContain('utm_')
    expect(html.match(/<a /g)).toHaveLength(4)
  })
  it('una red sin ícono usa el genérico; lo de Web-redes va escapado; sin redes, nada', () => {
    const html = htmlBloqueRedes({ proyecto: 'p', nombre: 'P', personajes: [{ nombre: 'A<b>', redes: [{ red: 'nueva', nombre: 'Nueva "red"', url: 'https://n.test/a?x=1&y=2' }] }] }, { iconos: ICONOS, iconoGenerico: GENERICO, clase: 'pie-redes' })
    expect(html).toContain('<p class="pie-redes__texto">Seguí a A&lt;b&gt; en Nueva &quot;red&quot;</p>')
    expect(html).toContain('href="https://n.test/a?x=1&amp;y=2"')
    expect(html).toContain('<svg data-i="link"></svg>')
    expect(htmlBloqueRedes(null, { iconos: ICONOS, iconoGenerico: GENERICO })).toBe('')
    expect(htmlBloqueRedes({ proyecto: 'p', nombre: 'P', personajes: [] }, { iconos: ICONOS, iconoGenerico: GENERICO })).toBe('')
  })
  it('lista con "y"', () => {
    expect(listaConY([])).toBe('')
    expect(listaConY(['Instagram'])).toBe('Instagram')
    expect(listaConY(['Instagram', 'TikTok'])).toBe('Instagram y TikTok')
    expect(listaConY(['Instagram', 'TikTok', 'YouTube'])).toBe('Instagram, TikTok y YouTube')
  })
  it('la marca del pie se reemplaza por el bloque, o se va si no hay', () => {
    expect(insertarBloque(`<footer>${MARCA_REDES}</footer>`, '<nav></nav>')).toBe('<footer><nav></nav></footer>')
    expect(insertarBloque(`<footer>${MARCA_REDES}</footer>`, '')).toBe('<footer></footer>')
  })
})

describe('sameAs del JSON-LD', () => {
  const urls = sameAsDe(DATOS)
  it('las direcciones, sin repetir', () => {
    expect(urls).toEqual([
      'https://www.instagram.com/martin.centinela/', 'https://www.tiktok.com/@martin.centinela',
      'https://www.youtube.com/@martin.centinela', 'https://www.facebook.com/profile.php?id=61597217850601',
    ])
    expect(sameAsDe(null)).toEqual([])
  })
  it('se suman a Organization y Person (también en @graph), sin tocar los demás nodos ni repetir lo que había', () => {
    const ld = { '@context': 'https://schema.org', '@graph': [
      { '@type': 'Organization', name: 'Centinela', sameAs: ['https://www.instagram.com/martin.centinela/', 'https://otra.test'] },
      { '@type': 'WebPage', name: 'Inicio' },
      { '@type': ['Person'], name: 'Martín' },
    ] }
    expect(conSameAs(ld, urls)).toEqual({ '@context': 'https://schema.org', '@graph': [
      { '@type': 'Organization', name: 'Centinela', sameAs: ['https://www.instagram.com/martin.centinela/', 'https://otra.test', 'https://www.tiktok.com/@martin.centinela', 'https://www.youtube.com/@martin.centinela', 'https://www.facebook.com/profile.php?id=61597217850601'] },
      { '@type': 'WebPage', name: 'Inicio' },
      { '@type': ['Person'], name: 'Martín', sameAs: urls },
    ] })
  })
  it('en un HTML: cada script ld+json; uno roto queda igual; "<" escapado', () => {
    const html = '<head><script type="application/ld+json">{"@type":"Organization","name":"A</b>"}</script><script type="application/ld+json">{roto</script></head>'
    expect(insertarSameAs(html, ['https://www.tiktok.com/@a'])).toBe('<head><script type="application/ld+json">{"@type":"Organization","name":"A\\u003c/b>","sameAs":["https://www.tiktok.com/@a"]}</script><script type="application/ld+json">{roto</script></head>')
    expect(insertarSameAs(html, [])).toBe(html)
  })
})

describe('la fuente con memoria', () => {
  function respuesta(estado: number, cuerpo: unknown): Response {
    return new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'content-type': 'application/json' } })
  }
  it('arranca con la copia, se actualiza con un 200, sigue igual ante un error y se vacía con un 404', async () => {
    let t = 0
    const pedidos: string[] = []
    let siguiente: () => Promise<Response> = async () => respuesta(200, DATOS)
    const guardados: string[] = []
    const viejo = { proyecto: 'centinela', nombre: 'Centinela', personajes: [{ nombre: 'Martín', redes: [{ red: 'instagram', nombre: 'Instagram', url: 'https://www.instagram.com/martin.centinela/' }] }] }
    const fuente = crearFuenteRedes({
      url: 'https://redes.test/api/publico/redes/centinela', refrescoMs: 1000, ahora: () => t,
      fetch: (async (u: string) => { pedidos.push(u); return siguiente() }) as unknown as typeof fetch,
      copia: { leer: async () => JSON.stringify(viejo), guardar: async x => { guardados.push(x) } },
    })
    // Web-redes caído al arrancar: queda la copia.
    siguiente = async () => { throw new Error('ECONNREFUSED') }
    await fuente.iniciar()
    expect(fuente.actual()).toEqual(viejo)
    // A los 1000 ms pide en segundo plano; el pedido en curso devuelve lo anterior al instante.
    siguiente = async () => respuesta(200, DATOS)
    t = 1000
    expect(fuente.actual()).toEqual(viejo)
    await fuente.refrescar()
    expect(fuente.actual()).toEqual(DATOS)
    expect(guardados).toEqual([JSON.stringify(DATOS)])
    // Un 503 no borra nada.
    siguiente = async () => respuesta(503, {})
    t = 2000
    await fuente.refrescar()
    expect(fuente.actual()).toEqual(DATOS)
    // Un 404: el proyecto ya no tiene redes.
    siguiente = async () => respuesta(404, { error: 'No existe ese proyecto' })
    await fuente.refrescar()
    expect(fuente.actual()).toBeNull()
    expect(guardados).toEqual([JSON.stringify(DATOS), 'null'])
    expect(pedidos.every(u => u === 'https://redes.test/api/publico/redes/centinela')).toBe(true)
  })
  it('la espera vence a los esperaMs y no rompe', async () => {
    const avisos: string[] = []
    const fuente = crearFuenteRedes({
      url: 'https://redes.test/x', esperaMs: 20, alFallar: m => avisos.push(m),
      fetch: ((_u: string, init: { signal: AbortSignal }) => new Promise((_r, rechazar) => init.signal.addEventListener('abort', () => rechazar(new Error('abortado'))))) as unknown as typeof fetch,
    })
    await fuente.iniciar()
    expect(fuente.actual()).toBeNull()
    expect(avisos).toEqual(['No se pudo leer Web-redes: abortado'])
  })
})

describe('el clic en el navegador', () => {
  function navegador(opciones: { global?: boolean }) {
    const escuchas: ((ev: unknown) => void)[] = []
    const gtag: unknown[][] = []
    const beacons: { url: string; cuerpo: string }[] = []
    const enviados: Record<string, unknown>[] = []
    const enlace = { getAttribute: (n: string) => ({ 'data-red': 'tiktok', 'data-personaje': 'Martín' } as Record<string, string>)[n] ?? null }
    const otro = { closest: () => null }
    const window: Record<string, unknown> = { gtag: (...x: unknown[]) => gtag.push(x) }
    if (opciones.global) window.atribucionAnuncios = { enviar: (c: Record<string, unknown>) => { enviados.push(c); return true } }
    const contexto = vm.createContext({
      window, location: { pathname: '/martin' },
      document: { addEventListener: (_t: string, f: (ev: unknown) => void) => escuchas.push(f) },
      navigator: { sendBeacon: (url: string, b: { texto: string }) => { beacons.push({ url, cuerpo: b.texto }); return true } },
      Blob: class { texto: string; constructor(p: string[]) { this.texto = p.join('') } },
      fetch: () => Promise.resolve(),
    })
    return { contexto, escuchas, gtag, beacons, enviados, clic: (enRed: boolean) => escuchas.forEach(f => f({ target: enRed ? { closest: (s: string) => (s === '[data-redes-proyecto] a[data-red]' ? enlace : null) } : otro })) }
  }
  it('GA4 y el backend propio, con la red; un clic fuera del bloque no manda nada', () => {
    const n = navegador({})
    vm.runInContext(scriptClicRed({ endpoint: '/api/publico/clic-red' }), n.contexto)
    n.clic(false)
    expect(n.gtag).toEqual([])
    n.clic(true)
    expect(n.gtag).toEqual([['event', 'clic_red', { red: 'tiktok', personaje: 'Martín', transport_type: 'beacon' }]])
    expect(n.beacons).toEqual([{ url: '/api/publico/clic-red', cuerpo: '{"tipo":"clic_red","subtipo":"tiktok","red":"tiktok","personaje":"Martín","pagina":"/martin"}' }])
  })
  it('con atribucion-anuncios en window, va por su enviar', () => {
    const n = navegador({ global: true })
    vm.runInContext(scriptClicRed({ endpoint: '/no-se-usa', global: 'atribucionAnuncios' }), n.contexto)
    n.clic(true)
    expect(n.enviados).toEqual([{ tipo: 'clic_red', subtipo: 'tiktok', red: 'tiktok', personaje: 'Martín', pagina: '/martin' }])
    expect(n.beacons).toEqual([])
  })
  it('el backend lee la red del cuerpo', () => {
    expect(redDelClic({ tipo: 'clic_red', subtipo: 'youtube' })).toBe('youtube')
    expect(redDelClic({ red: 'facebook' })).toBe('facebook')
    expect(redDelClic({ subtipo: 'Mala red' })).toBeNull()
    expect(redDelClic(null)).toBeNull()
  })
})
