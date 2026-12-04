// Cliente AltoqueAds: captura de la atribución (navegador y servidor), email cifrado, el cuerpo de cada envío, la cola
// con reintentos y el envío a GA4. Los esperados están armados a mano (los SHA-256, calculados aparte).
import { describe, expect, it } from 'vitest'
import {
  atribucionDePedido, atribucionDeUrl, codificarAtribucion, crearClienteAltoqueads, crearColaMemoria, cuerpoAltoqueads, cuerpoGa4, emailSha256, esperaMinutos,
  INTENTOS_MAXIMOS, primerContacto, type EventoProducto,
} from '../src/lib/altoqueads/index'
import { atribucionGuardada, capturarAtribucion } from '../src/lib/altoqueads/navegador'

const T0 = Date.UTC(2026, 10, 19, 17, 0, 0) // 2026-11-19 14:00 en Buenos Aires
const json = (datos: unknown, estado = 200) => new Response(JSON.stringify(datos), { status: estado, headers: { 'Content-Type': 'application/json' } })

describe('atribución', () => {
  it('de la URL de entrada: gclid, gbraid, wbraid, utm y el camino; sin nada, null', () => {
    expect(atribucionDeUrl('https://altoque.pro/vida?gclid=Cj0abc&utm_source=google&utm_medium=cpc&utm_campaign=219&x=1')).toEqual({
      gclid: 'Cj0abc', utm: { source: 'google', medium: 'cpc', campaign: '219' }, landing: '/vida',
    })
    expect(atribucionDeUrl('https://altoque.pro/vida?x=1')).toBeNull()
  })
  it('primer contacto: una con campaña nunca se pisa; una vacía sí', () => {
    expect(primerContacto({ gclid: 'viejo' }, { gclid: 'nuevo' })).toEqual({ gclid: 'viejo' })
    expect(primerContacto(null, { gclid: 'nuevo' })).toEqual({ gclid: 'nuevo' })
    expect(primerContacto({ gaClientId: '1.2' }, { wbraid: 'w' })).toEqual({ wbraid: 'w' })
  })
  it('navegador: guarda en la cookie (90 días) y en localStorage; un bot no guarda nada; la segunda visita no pisa', () => {
    let cookie = ''
    const almacen = new Map<string, string>()
    const entorno = (url: string, esBot = false) => ({
      url, esBot, leerCookie: () => cookie, escribirCookie: (v: string) => { cookie = v.split(';')[0]!; escrita = v },
      almacen: { getItem: (k: string) => almacen.get(k) ?? null, setItem: (k: string, v: string) => { almacen.set(k, v) } },
    })
    let escrita = ''
    expect(capturarAtribucion(entorno('https://a.com/?gclid=G1', true))).toBeNull()
    expect(cookie).toBe('')
    expect(capturarAtribucion(entorno('https://a.com/precios?gclid=G1'))).toEqual({ gclid: 'G1', landing: '/precios' })
    // 90 × 86.400 = 7.776.000 segundos.
    expect(escrita).toContain('Max-Age=7776000; Path=/; SameSite=Lax; Secure')
    expect(almacen.get('ak_atrib')).toBe(cookie.slice('ak_atrib='.length))
    expect(capturarAtribucion(entorno('https://a.com/otra?gclid=G2'))).toEqual({ gclid: 'G1', landing: '/precios' })
    expect(atribucionGuardada({ leerCookie: () => cookie, almacen: null })).toEqual({ gclid: 'G1', landing: '/precios' })
  })
  it('navegador: la cookie que puso el servidor (con anuncio) no se reescribe (Safari la recortaría a 24 h); si falta, se repone', () => {
    const delServidor = codificarAtribucion({ gclid: 'PRUEBA-servidor', landing: '/martin' })
    const escritas: string[] = []
    const almacen = new Map<string, string>()
    let cookie = `ak_atrib=${delServidor}`
    const entorno = (url: string) => ({
      url, leerCookie: () => cookie, escribirCookie: (v: string) => { escritas.push(v); cookie = v.split(';')[0]! },
      almacen: { getItem: (k: string) => almacen.get(k) ?? null, setItem: (k: string, v: string) => { almacen.set(k, v) } },
    })
    expect(capturarAtribucion(entorno('https://a.com/martin?gclid=PRUEBA-servidor'))).toEqual({ gclid: 'PRUEBA-servidor', landing: '/martin' })
    expect(capturarAtribucion(entorno('https://a.com/registro'))).toEqual({ gclid: 'PRUEBA-servidor', landing: '/martin' })
    expect(escritas).toEqual([])
    expect(almacen.get('ak_atrib')).toBe(delServidor)
    // Se borró la cookie: la copia local la repone (escrita por el navegador).
    cookie = ''
    expect(capturarAtribucion(entorno('https://a.com/registro'))).toEqual({ gclid: 'PRUEBA-servidor', landing: '/martin' })
    expect(escritas).toHaveLength(1)
  })
  it('servidor: la de la cookie (o la del cuerpo, que manda) con el client_id de _ga; una cookie rota no rompe', () => {
    const valor = codificarAtribucion({ gclid: 'G1', landing: '/precios' })
    expect(atribucionDePedido(`ak_atrib=${valor}; _ga=GA1.1.1234567890.1700000000`)).toEqual({ gclid: 'G1', landing: '/precios', gaClientId: '1234567890.1700000000' })
    expect(atribucionDePedido(`ak_atrib=${valor}`, { wbraid: 'W' })).toEqual({ wbraid: 'W' })
    expect(atribucionDePedido('ak_atrib=%%%roto')).toBeNull()
  })
})

describe('email cifrado', () => {
  it('normaliza (espacios, mayúsculas, puntos de gmail) y aplica SHA-256', () => {
    // sha256("ericlopez@gmail.com"), calculado aparte.
    expect(emailSha256('  Eric.Lopez@GMail.com ')).toBe('a035d31899f5e9140e913c8145ea084a5168e56bcc54d7ce595d8ab66be9fb41')
    // Fuera de gmail los puntos quedan: sha256("juan.perez@hotmail.com").
    expect(emailSha256('Juan.Perez@hotmail.com')).toBe('cf30105deea68c5cf8d3c3d514e9064649b9df31c870db3782830397a7462e65')
  })
})

const evento: EventoProducto = {
  id: 'primer_pago:mp-9', tipo: 'primer_pago', usuario: 'org-1', orderId: 'mp-9', valor: 15000, ocurridoMs: T0,
  atribucion: { gclid: 'G1', utm: { campaign: '219' }, landing: '/precios', gaClientId: '1234567890.1700000000' }, emailSha256: 'a'.repeat(64),
}

describe('cuerpos', () => {
  it('a AltoqueAds: el contrato de /api/ingest/events', () => {
    expect(cuerpoAltoqueads(evento, T0 + 1000)).toEqual({
      id: 'primer_pago:mp-9', tipo: 'primer_pago', usuario: 'org-1', fecha: '2026-11-19T17:00:00.000Z', order_id: 'mp-9', valor: 15000, moneda: 'ARS',
      gclid: 'G1', utm: { campaign: '219' }, landing: '/precios', email_sha256: 'a'.repeat(64),
    })
  })
  it('a GA4: evento con su nombre, la campaña como parámetros, transacción y el usuario de la cookie _ga', () => {
    expect(cuerpoGa4(evento, T0)).toEqual({
      client_id: '1234567890.1700000000', timestamp_micros: T0 * 1000, consent: { ad_user_data: 'GRANTED', ad_personalization: 'GRANTED' },
      events: [{ name: 'primera_venta', params: { gclid: 'G1', utm_campaign: '219', landing: '/precios', value: 15000, currency: 'ARS', transaction_id: 'mp-9', engagement_time_msec: 1 } }],
    })
    // Sin cookie: sin consentimiento de publicidad.
    expect(cuerpoGa4({ id: 'consulta:1', tipo: 'consulta' }, T0).consent).toEqual({ ad_user_data: 'DENIED', ad_personalization: 'DENIED' })
    expect(cuerpoGa4({ id: 'solicitud:1', tipo: 'solicitud' }, T0).events[0]!.name).toBe('generate_lead')
  })
})

describe('cola y envíos', () => {
  function armar(responder: (url: string, cuerpo: string) => Response) {
    let ahora = T0
    const pedidos: { url: string; cuerpo: string; auth: string | null }[] = []
    const cola = crearColaMemoria()
    const ak = crearClienteAltoqueads({
      url: 'https://ads.altoque.pro/api/ingest/events', token: 'ak_ev_x', ga4: { measurementId: 'G-ABC', apiSecret: 's' }, cola, ahoraMs: () => ahora,
      fetch: (async (u: string, init: RequestInit) => {
        pedidos.push({ url: u, cuerpo: String(init.body), auth: new Headers(init.headers).get('authorization') })
        return responder(u, String(init.body))
      }) as typeof fetch,
    })
    return { ak, cola, pedidos, avanzar: (ms: number) => { ahora += ms } }
  }

  it('encola para AltoqueAds y GA4 sin esperar; procesar manda el lote con el token y marca enviados', async () => {
    const { ak, cola, pedidos } = armar(() => json({ ok: true }))
    await ak.registrar(evento)
    await ak.registrar(evento) // el mismo id no se encola dos veces
    expect(cola.filas.size).toBe(2)
    expect(pedidos).toHaveLength(0)
    await ak.procesar()
    expect(pedidos.map(p => p.url)).toEqual(['https://ads.altoque.pro/api/ingest/events', 'https://www.google-analytics.com/mp/collect?measurement_id=G-ABC&api_secret=s'])
    expect(pedidos[0]!.auth).toBe('Bearer ak_ev_x')
    expect(JSON.parse(pedidos[0]!.cuerpo).eventos).toHaveLength(1)
    expect([...cola.filas.values()].map(f => f.estado)).toEqual(['enviado', 'enviado'])
  })

  it('si AltoqueAds no responde (503), reintenta con espera creciente; después de 10 intentos, fallido', async () => {
    const { ak, cola, avanzar } = armar(u => (u.includes('ads.altoque.pro') ? json({ error: 'caído' }, 503) : json({})))
    await ak.registrar({ id: 'registro:1', tipo: 'registro' })
    await ak.procesar()
    const fila = cola.filas.get('altoqueads:registro:1')!
    // Primer reintento al minuto.
    expect(fila).toMatchObject({ estado: 'pendiente', intentos: 1, proximoMs: T0 + 60_000 })
    for (let i = 1; i < INTENTOS_MAXIMOS; i++) { avanzar(esperaMinutos(i) * 60_000); await ak.procesar() }
    expect(cola.filas.get('altoqueads:registro:1')).toMatchObject({ estado: 'fallido', intentos: 10 })
  })

  it('si AltoqueAds rechaza el lote (400), manda de a uno: el malo queda fallido y los demás salen', async () => {
    const { ak, cola, pedidos } = armar((u, c) => (u.includes('ads.altoque.pro') && c.includes('"malo"') ? json({ error: 'tipo' }, 400) : json({ ok: true })))
    await ak.registrar({ id: 'a', tipo: 'registro' })
    await ak.registrar({ id: 'b', tipo: 'malo' })
    await ak.procesar()
    expect(cola.filas.get('altoqueads:a')!.estado).toBe('enviado')
    expect(cola.filas.get('altoqueads:b')).toMatchObject({ estado: 'fallido', intentos: 1 })
    // 1 lote + 2 de a uno a AltoqueAds.
    expect(pedidos.filter(p => p.url.includes('ads.altoque.pro'))).toHaveLength(3)
  })

  it('GA4 no acepta eventos de más de 72 horas: si quedaron tanto en la cola, no salen', async () => {
    const { ak, cola, pedidos, avanzar } = armar(() => json({}))
    await ak.registrar({ id: 'consulta:1', tipo: 'consulta' })
    // 73 horas después (la fila de AltoqueAds sale igual: AltoqueAds acepta hasta 90 días).
    avanzar(73 * 3_600_000)
    await ak.procesar()
    expect(cola.filas.get('ga4:consulta:1')).toMatchObject({ estado: 'fallido' })
    expect(pedidos.some(p => p.url.includes('google-analytics'))).toBe(false)
  })

  it('el latido manda un lote vacío', async () => {
    const { ak, pedidos } = armar(() => json({ ok: true, recibidos: 0 }))
    expect(await ak.latido()).toBe(true)
    expect(pedidos[0]!.cuerpo).toBe('{"eventos":[]}')
  })
})
