// Tests de atribucion-anuncios (se copian con el módulo). El script del navegador se prueba tal cual sale de
// scriptAtribucion (el mismo texto que va en la página), corriéndolo en un contexto aislado con un document, un
// localStorage y un navigator falsos. Los valores esperados se escriben a mano.
import { describe, expect, it } from 'vitest'
import vm from 'node:vm'
import {
  CAMPOS_ATRIBUCION, campanaDelPedido, cookieDeLlegada, cookieDeLlegadaCon, esAtribucionDePrueba, leerAtribucion, scriptAtribucion, valorLimpio,
  type ApiAtribucion, type ConfigAtribucion, type FormatoPrimerContacto,
} from '../src/lib/atribucionAnuncios'

const CFG: ConfigAtribucion = { cookie: 'el_campana', dias: 90, campos: CAMPOS_ATRIBUCION, endpoint: '/api/sitio/clic', global: 'atribucionAnuncios' }
const DIA = 86_400_000
// 2026-12-04 12:00 UTC.
const AHORA = Date.UTC(2026, 11, 4, 12, 0, 0)

interface Navegador {
  cookies: Map<string, string>
  escrituras: string[]
  local: Map<string, string>
  beacons: { url: string; cuerpo: string }[]
  fetchs: { url: string; init: { keepalive?: boolean; body?: string } }[]
  api: ApiAtribucion
}

/** Corre el script en un navegador falso, en `url`, con lo que ya tenía guardado. */
async function navegar(url: string, previo: { cookies?: Record<string, string>; local?: Record<string, string> } = {}, opciones: { webdriver?: boolean; beacon?: boolean; ahora?: number } = {}): Promise<Navegador> {
  const cookies = new Map(Object.entries(previo.cookies ?? {}))
  const escrituras: string[] = []
  const local = new Map(Object.entries(previo.local ?? {}))
  const beacons: Navegador['beacons'] = []
  const fetchs: Navegador['fetchs'] = []
  const u = new URL(url)
  const ahora = opciones.ahora ?? AHORA
  const RealDate = Date
  class DateFalso extends RealDate {
    constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(ahora) }
    static override now() { return ahora }
  }
  const ventana: Record<string, unknown> = {}
  const contexto = vm.createContext({
    window: ventana,
    document: {
      get cookie() { return [...cookies].map(([k, v]) => `${k}=${v}`).join('; ') },
      set cookie(texto: string) {
        escrituras.push(texto)
        const [par] = texto.split(';')
        const i = par!.indexOf('=')
        cookies.set(par!.slice(0, i), par!.slice(i + 1))
      },
    },
    location: { search: u.search, pathname: u.pathname, protocol: u.protocol },
    navigator: {
      webdriver: opciones.webdriver ?? false,
      sendBeacon: opciones.beacon === false ? undefined : (url: string, b: Blob) => { beacons.push({ url, cuerpo: (b as unknown as { texto: string }).texto }); return true },
    },
    Blob: class { texto: string; constructor(partes: string[]) { this.texto = partes.join('') } },
    fetch: (url: string, init: Navegador['fetchs'][number]['init']) => { fetchs.push({ url, init }); return Promise.resolve({}) },
    URLSearchParams, JSON, Math, Object, String, isNaN, encodeURIComponent, decodeURIComponent,
    Date: DateFalso,
  })
  ventana.localStorage = { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => { local.set(k, v) } }
  vm.runInContext(scriptAtribucion(CFG), contexto)
  return { cookies, escrituras, local, beacons, fetchs, api: ventana.atribucionAnuncios as ApiAtribucion }
}

const guardado = (n: Navegador) => JSON.parse(decodeURIComponent(n.cookies.get('el_campana')!)) as Record<string, string>

describe('navegador: primer contacto', () => {
  it('al llegar con gclid y utm guarda cookie (90 días) y localStorage con la página de entrada y la fecha', async () => {
    const n = await navegar('https://www.ejemplo.com/contacto?gclid=Cj0abc&utm_source=google&utm_campaign=Aires&otro=1')
    expect(guardado(n)).toEqual({ gclid: 'Cj0abc', utm_source: 'google', utm_campaign: 'Aires', landing: '/contacto', fecha: '2026-12-04T12:00:00.000Z' })
    // 90 días = 7.776.000 segundos.
    expect(n.escrituras[0]).toMatch(/; Max-Age=7776000; Path=\/; SameSite=Lax; Secure$/)
    expect(JSON.parse(n.local.get('el_campana')!)).toEqual(guardado(n))
  })

  it('un contacto posterior no pisa el primero, y navegar a otra página tampoco lo pierde', async () => {
    const primera = await navegar('https://www.ejemplo.com/?gbraid=0AAA')
    const valor = primera.cookies.get('el_campana')!
    const otra = await navegar('https://www.ejemplo.com/productos/x?gclid=OTRO&utm_campaign=Nueva', { cookies: { el_campana: valor }, local: { el_campana: primera.local.get('el_campana')! } }, { ahora: AHORA + 3 * DIA })
    expect(otra.escrituras).toEqual([])
    expect(otra.api.atribucion()).toEqual({ gbraid: '0AAA', landing: '/', fecha: '2026-12-04T12:00:00.000Z' })
  })

  it('nunca reescribe la cookie que ya está (la del servidor); si falta una de las dos, la repone', async () => {
    const valor = encodeURIComponent(JSON.stringify({ wbraid: 'W1', landing: '/', fecha: '2026-12-01T00:00:00.000Z' }))
    const soloCookie = await navegar('https://www.ejemplo.com/', { cookies: { el_campana: valor } })
    expect(soloCookie.escrituras).toEqual([])
    expect(JSON.parse(soloCookie.local.get('el_campana')!).wbraid).toBe('W1')
    const soloLocal = await navegar('https://www.ejemplo.com/', { local: { el_campana: decodeURIComponent(valor) } })
    expect(guardado(soloLocal).wbraid).toBe('W1')
    // Quedan 90 días menos 3,5 (del 1/12 00:00 al 4/12 12:00): 86,5 días = 7.473.600 segundos.
    expect(soloLocal.escrituras[0]).toContain('Max-Age=7473600;')
  })

  it('a los 90 días vence: una visita nueva con anuncio vuelve a ser primer contacto', async () => {
    const viejo = encodeURIComponent(JSON.stringify({ gclid: 'VIEJO', landing: '/', fecha: '2026-09-05T12:00:00.000Z' }))
    const n = await navegar('https://www.ejemplo.com/?gclid=NUEVO', { cookies: { el_campana: viejo } })
    expect(guardado(n).gclid).toBe('NUEVO')
  })

  it('lo guardado sin ningún parámetro de anuncio (formato viejo) no cuenta: la visita con gclid lo reemplaza', async () => {
    const sinCampos = encodeURIComponent(JSON.stringify({ landing: '/', fecha: '2026-12-03T00:00:00.000Z' }))
    const n = await navegar('https://www.ejemplo.com/?gclid=G2', { cookies: { el_campana: sinCampos } })
    expect(guardado(n).gclid).toBe('G2')
  })

  it('sin parámetros de anuncio no guarda nada; un navegador automatizado tampoco', async () => {
    expect((await navegar('https://www.ejemplo.com/?q=split')).escrituras).toEqual([])
    const bot = await navegar('https://www.ejemplo.com/?gclid=BOT', {}, { webdriver: true })
    expect(bot.escrituras).toEqual([])
    expect(bot.api.atribucion()).toBeNull()
  })
})

describe('navegador: envío de la consulta', () => {
  it('sale por sendBeacon al backend propio con el primer contacto en `campana`', async () => {
    const n = await navegar('https://www.ejemplo.com/?gclid=G1')
    expect(n.api.enviar({ tipo: 'whatsapp', pagina: '/' })).toBe(true)
    expect(n.beacons).toHaveLength(1)
    expect(n.beacons[0]!.url).toBe('/api/sitio/clic')
    expect(JSON.parse(n.beacons[0]!.cuerpo)).toEqual({ tipo: 'whatsapp', pagina: '/', campana: { gclid: 'G1', landing: '/', fecha: '2026-12-04T12:00:00.000Z' } })
    expect(n.fetchs).toEqual([])
  })

  it('sin sendBeacon, fetch con keepalive (también sobrevive a que se abra WhatsApp)', async () => {
    const n = await navegar('https://www.ejemplo.com/', {}, { beacon: false })
    n.api.enviar({ tipo: 'telefono' })
    expect(n.fetchs).toHaveLength(1)
    expect(n.fetchs[0]!.init.keepalive).toBe(true)
    // Sin primer contacto no se inventa uno.
    expect(JSON.parse(n.fetchs[0]!.init.body!)).toEqual({ tipo: 'telefono' })
  })
})

describe('servidor', () => {
  const valor = (o: object) => encodeURIComponent(JSON.stringify(o))

  it('campanaDelPedido: primero la cookie; si no llegó, el cuerpo; limpia lo que no es del anuncio', () => {
    const cookie = `_ga=GA1.1.1.2; el_campana=${valor({ gclid: 'DE-COOKIE', landing: '/x?y=1', fecha: '2026-12-01T00:00:00.000Z', otro: 'z' })}`
    expect(campanaDelPedido(cookie, { gclid: 'DEL-CUERPO', fecha: '2026-12-02T00:00:00.000Z' }, CFG, AHORA))
      .toEqual({ gclid: 'DE-COOKIE', landing: '/x', fecha: '2026-12-01T00:00:00.000Z' })
    expect(campanaDelPedido('', { gclid: 'DEL-CUERPO', fecha: '2026-12-02T00:00:00.000Z' }, CFG, AHORA))
      .toEqual({ gclid: 'DEL-CUERPO', fecha: '2026-12-02T00:00:00.000Z' })
    expect(campanaDelPedido(undefined, null, CFG, AHORA)).toBeNull()
  })

  it('leerAtribucion: vencida, sin fecha, del futuro lejano o sin parámetros de anuncio, null; la hora de Buenos Aires con zona vale', () => {
    expect(leerAtribucion({ gclid: 'G', fecha: '2026-09-05T11:59:59.000Z' }, CFG, AHORA)).toBeNull()
    expect(leerAtribucion({ gclid: 'G' }, CFG, AHORA)).toBeNull()
    expect(leerAtribucion({ gclid: 'G', fecha: '2026-12-06T12:00:00.000Z' }, CFG, AHORA)).toBeNull()
    expect(leerAtribucion({ landing: '/', fecha: '2026-12-01T00:00:00.000Z' }, CFG, AHORA)).toBeNull()
    expect(leerAtribucion('{"gclid":"G","fecha":"2026-12-04T08:00:00-03:00"}', CFG, AHORA)).toEqual({ gclid: 'G', fecha: '2026-12-04T08:00:00-03:00' })
  })

  it('cookieDeLlegada: con gclid y sin primer contacto, la cookie desde el servidor; si ya hay uno, nada', () => {
    const c = cookieDeLlegada('/contacto?gclid=Cj0&utm_campaign=Aires&gad_source=1', undefined, CFG, '2026-12-04T12:00:00.000Z')
    expect(c).toBe(`el_campana=${valor({ gclid: 'Cj0', utm_campaign: 'Aires', landing: '/contacto', fecha: '2026-12-04T12:00:00.000Z' })}; Max-Age=7776000; Path=/; SameSite=Lax; Secure`)
    expect(cookieDeLlegada('/?gclid=OTRO', `el_campana=${valor({ gclid: 'Cj0', fecha: '2026-12-01T00:00:00.000Z' })}`, CFG, '2026-12-04T12:00:00.000Z')).toBeNull()
    expect(cookieDeLlegada('/productos', undefined, CFG, '2026-12-04T12:00:00.000Z')).toBeNull()
  })

  it('cookieDeLlegada: valores con caracteres de control se descartan; los largos se cortan a 300', () => {
    expect(cookieDeLlegada('/?gclid=%0Aotro', undefined, CFG, '2026-12-04T12:00:00.000Z')).toBeNull()
    const c = cookieDeLlegada(`/?gclid=${'a'.repeat(400)}`, undefined, CFG, '2026-12-04T12:00:00.000Z')!
    const v = JSON.parse(decodeURIComponent(c.split(';')[0]!.slice('el_campana='.length))) as Record<string, string>
    expect(v.gclid).toBe('a'.repeat(300))
    expect(valorLimpio('  x  ')).toBe('x')
    expect(valorLimpio('a\u0007b')).toBeUndefined()
    expect(valorLimpio(5)).toBeUndefined()
  })

  it('cookieDeLlegadaCon: el formato propio del proyecto (utm anidados), con las mismas reglas y el dominio', () => {
    // Un formato como el de Al toque o Ticketya: { gclid, utm: { campaign }, landing, fecha }.
    type Propio = { gclid?: string; utm?: { campaign?: string }; landing: string; fecha: string }
    const formato: FormatoPrimerContacto<Propio> = {
      guardado: v => { try { const o = JSON.parse(v ?? '') as Propio; return o.gclid || o.utm ? o : null } catch { return null } },
      deLlegada: (u, ahoraIso) => {
        const gclid = valorLimpio(u.searchParams.get('gclid')), campaign = valorLimpio(u.searchParams.get('utm_campaign'))
        if (!gclid && !campaign) return null
        return { ...(gclid ? { gclid } : {}), ...(campaign ? { utm: { campaign } } : {}), landing: u.pathname, fecha: ahoraIso }
      },
      texto: c => JSON.stringify(c),
    }
    const cfg = { cookie: 'propia', dias: 90, dominio: '.ejemplo.com' }
    const c = cookieDeLlegadaCon('/salud?gclid=PRUEBA-1&utm_campaign=Vida', undefined, cfg, formato, '2026-12-04T12:00:00.000Z', false)
    const esperado = encodeURIComponent('{"gclid":"PRUEBA-1","utm":{"campaign":"Vida"},"landing":"/salud","fecha":"2026-12-04T12:00:00.000Z"}')
    expect(c).toBe(`propia=${esperado}; Max-Age=7776000; Path=/; SameSite=Lax; Domain=.ejemplo.com`)
    // Ya tiene un primer contacto con anuncio: no se pisa. Uno sin anuncio (visita directa) sí se reemplaza.
    expect(cookieDeLlegadaCon('/?gclid=OTRO', `propia=${esperado}`, cfg, formato, '2026-12-05T12:00:00.000Z')).toBeNull()
    const directa = encodeURIComponent('{"landing":"/","fecha":"2026-12-01T00:00:00.000Z"}')
    expect(cookieDeLlegadaCon('/?gclid=NUEVO', `propia=${directa}`, cfg, formato, '2026-12-05T12:00:00.000Z')).toContain('NUEVO')
    expect(cookieDeLlegadaCon('/sin-anuncio', undefined, cfg, formato, '2026-12-05T12:00:00.000Z')).toBeNull()
  })

  it('scriptAtribucion: la configuración no puede cerrar el <script> y el texto corre solo', () => {
    const texto = scriptAtribucion({ ...CFG, endpoint: '/x</script><b>' })
    expect(texto).not.toContain('</script>')
    expect(texto).toContain('"endpoint":"/x')
  })

  it('esAtribucionDePrueba: gclid PRUEBA… o campaña con "prueba"', () => {
    expect(esAtribucionDePrueba({ gclid: 'PRUEBA-e2e-1' })).toBe(true)
    expect(esAtribucionDePrueba({ gbraid: 'x', utm_campaign: 'PRUEBA-medicion' })).toBe(true)
    expect(esAtribucionDePrueba({ gclid: 'Cj0KCQiA' })).toBe(false)
    expect(esAtribucionDePrueba(null)).toBe(false)
  })
})
