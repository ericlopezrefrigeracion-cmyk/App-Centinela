// El proxy hacia Telemet (08/12/2026): el corte es por equipo y los datos se filtran por fecha a los períodos pagos.
// Un cliente con tres equipos: A-1 pago (se ve, solo desde que lo pagó), B-2 vencido (sin datos, sin escrituras) y
// C-3 compartido por otro sin licencia (se ve). D-4 recién despachado: Eric cargó en la licencia el código de la
// etiqueta (00B20198), y Telemet lo identifica por otro id y trae el código aparte. El token del cliente pasa a Telemet y nunca queda en los logs. Si falla
// algo nuestro, nunca salen datos sin filtrar.
import { Writable } from 'node:stream'
import pino from 'pino'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { crearArnes, type Arnes } from './arnes'
import { despachar, equiposParaSuscribir } from '../src/comercial/pedidos'
import { nombreDeEquipo } from '../src/comercial/suscripciones'

const TOKEN = 'token-del-cliente-NO-DEBE-QUEDAR-EN-LOGS-123'
const DIA = 24 * 3600_000
const hace = (ms: number) => new Date(Date.now() - ms).toISOString()
const fecha = (msDesdeHoy: number) => new Date(Date.now() + msDesdeHoy).toISOString().slice(0, 10)

const llamadas: { url: string; metodo: string; auth: string | null; cuerpo: string | null }[] = []
const telemet = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = new URL(String(url))
  const auth = new Headers(init?.headers).get('authorization')
  llamadas.push({ url: u.pathname + u.search, metodo: init?.method ?? 'GET', auth, cuerpo: typeof init?.body === 'string' ? init.body : null })
  const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
  const p = u.pathname
  if (p === '/auth/login') return json({ token: { access_token: 'x', refresh_token: 'y' } })
  if (auth !== `Bearer ${TOKEN}`) return new Response('{"detail":"Token inválido"}', { status: 401 })
  if (p === '/app/perfil') return json({ mail: 'pro@prueba.com', nombre: 'Pro' })
  if (p === '/app/equipos') {
    return json([
      { equipo: { id: 'A-1', nombre: 'Cámara' }, rol: 'dueño', ultimo_dato: { temp: 3, fecha: hace(60_000) } },
      { equipo: { id: 'B-2', nombre: 'Freezer' }, rol: 'dueño', ultimo_dato: { temp: -18, fecha: hace(60_000) } },
      { equipo: { id: 'C-3', nombre: 'Heladera del vecino' }, rol: 'compartido', ultimo_dato: { temp: 5, fecha: hace(60_000) } },
      { equipo: { id: 'D-4', codigo: '00b20198', nombre: 'Cámara nueva' }, rol: 'propietario', ultimo_dato: { temp: 2, fecha: hace(60_000) } },
    ])
  }
  const m = /^\/app\/datos\/([^/]+)\/(recientes|historico|exportar)$/.exec(p)
  if (m?.[2] === 'recientes') return json([{ id: 1, equipo_id: m[1], temp: 4, fecha: hace(40 * DIA) }, { id: 2, equipo_id: m[1], temp: 5, fecha: hace(3600_000) }])
  if (m?.[2] === 'historico') return json({ agrupados: [{ periodo: hace(40 * DIA), temp_promedio: 4, cantidad: 60 }, { periodo: hace(2 * DIA), temp_promedio: 5, cantidad: 60 }], total_registros: 120 })
  if (m?.[2] === 'exportar') return new Response('fecha,temperatura\n', { status: 200, headers: { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="a.csv"' } })
  if (p === '/app/alertas') {
    return json({ items: [
      { id: 1, equipo_id: 'A-1', fecha: hace(DIA), tipo: 'temperatura' }, { id: 2, equipo_id: 'A-1', fecha: hace(40 * DIA), tipo: 'temperatura' },
      { id: 3, equipo_id: 'B-2', fecha: hace(DIA), tipo: 'temperatura' }, { id: 4, equipo_id: 'C-3', fecha: hace(DIA), tipo: 'temperatura' },
    ], total: 4, offset: 0, limit: 20 })
  }
  if (p === '/auth/login') return json({ token: { access_token: 'x', refresh_token: 'y' } })
  return json({ ok: true })
}) as typeof fetch

let a: Arnes
let logs = ''
const app = () => a.app
const como = (metodo: 'get' | 'patch' | 'post', ruta: string) => request(app())[metodo](`/api/telemet${ruta}`).set('Authorization', `Bearer ${TOKEN}`)

beforeAll(async () => {
  // NODE_ENV development: el log de cada pedido (pino-http) está prendido, como en producción.
  const destino = new Writable({ write(trozo, _c, listo) { logs += String(trozo); listo() } })
  a = await crearArnes({ fetch: telemet, env: { NODE_ENV: 'development' }, deps: { log: pino({ level: 'debug' }, destino) } })
  const c = (await a.db.query("INSERT INTO clientes (mail, origen, origen_motivo) VALUES ('pro@prueba.com', 'nuevo', 'prueba') RETURNING id")).rows[0].id
  // A-1: pagado desde hace 30 días (lo de antes no se ve). B-2: su año terminó hace 36 días y se cortó por falta de pago.
  // Un pedido por equipo y una suscripción por equipo (desde el 15/12/2026).
  const equipo = async (estado: string) => {
    const p = (await a.db.query('INSERT INTO pedidos (cliente_id, cantidad, precio_mensual, meses, total) VALUES ($1, 1, 21000, 12, 252000) RETURNING id', [c])).rows[0].id
    return (await a.db.query('INSERT INTO suscripciones (pedido_id, cliente_id, numero, monto, estado, pagado_en) VALUES ($1, $2, 1, 252000, $3, now()) RETURNING id', [p, c, estado])).rows[0].id as string
  }
  for (const [serie, estado, desde, hasta] of [['A-1', 'activa', fecha(-30 * DIA), fecha(330 * DIA)], ['B-2', 'cortada', fecha(-400 * DIA), fecha(-36 * DIA)]] as const) {
    const s = await equipo(estado)
    await a.db.query('INSERT INTO cobros (suscripcion_id, cliente_id, mp_pago_id, monto, periodo_desde, periodo_hasta) VALUES ($1, $2, $3, 252000, $4, $5)', [s, c, `pago-${serie}`, desde, hasta])
    await a.db.query("INSERT INTO licencias (suscripcion_id, cliente_id, codigo, serie, estado) VALUES ($1, $2, $3, $4, 'activa')", [s, c, `COD${serie}`, serie])
  }
  // D-4: pagado hace 5 días y despachado con el código de la etiqueta como serie (todavía sin el id de Telemet).
  const s = await equipo('activa')
  await a.db.query("INSERT INTO cobros (suscripcion_id, cliente_id, mp_pago_id, monto, periodo_desde, periodo_hasta) VALUES ($1, $2, 'pago-D-4', 252000, $3, $4)", [s, c, fecha(-5 * DIA), fecha(360 * DIA)])
  await a.db.query("INSERT INTO licencias (suscripcion_id, cliente_id, codigo, serie, estado) VALUES ($1, $2, 'CODD4', '00B20198', 'despachada')", [s, c])
})
afterAll(async () => { await a.cerrar() })

describe('proxy de Telemet: corte por equipo y filtro por fechas', () => {
  it('la lista: el vencido sin su último dato y con su estado; los otros, igual', async () => {
    const r = await como('get', '/app/equipos').expect(200)
    const por = Object.fromEntries(r.body.map((x: { equipo: { id: string }; ultimo_dato: unknown; suscripcion: { vigente: boolean; motivo: string } }) => [x.equipo.id, x]))
    expect(por['A-1'].ultimo_dato).not.toBeNull()
    expect(por['A-1'].suscripcion).toEqual({ vigente: true, motivo: 'pagado' })
    expect(por['B-2'].ultimo_dato).toBeNull()
    expect(por['B-2'].suscripcion).toEqual({ vigente: false, motivo: 'vencido' })
    expect(por['C-3'].suscripcion).toEqual({ vigente: true, motivo: 'compartido' })
  })

  it('el despachado: la licencia lo reconoce por el código de la etiqueta y se anota su id de Telemet', async () => {
    const r = await como('get', '/app/equipos').expect(200)
    const d4 = r.body.find((x: { equipo: { id: string } }) => x.equipo.id === 'D-4')
    expect(d4.suscripcion).toEqual({ vigente: true, motivo: 'pagado' })
    expect(d4.ultimo_dato).not.toBeNull()
    expect((await a.db.query("SELECT telemet_equipo_id FROM licencias WHERE serie = '00B20198'")).rows[0].telemet_equipo_id).toBe('D-4')
    // El detalle (solo trae el id) también lo ve: sus lecturas de desde que lo pagó, no las de antes.
    const rec = await como('get', '/app/datos/D-4/recientes').expect(200)
    expect(rec.body.map((x: { id: number }) => x.id)).toEqual([2])
  })

  it('del equipo pago solo se ve lo de sus períodos pagos (lecturas e historial)', async () => {
    const rec = await como('get', '/app/datos/A-1/recientes').expect(200)
    expect(rec.body.map((x: { id: number }) => x.id)).toEqual([2])
    const his = await como('get', '/app/datos/A-1/historico?desde=2026-01-01T00:00:00Z&hasta=2027-01-01T00:00:00Z').expect(200)
    expect(his.body.agrupados).toHaveLength(1)
    expect(his.body.total_registros).toBe(60)
    // La consulta llegó a Telemet tal cual, con el token del cliente.
    expect(llamadas.some(l => l.url.startsWith('/app/datos/A-1/historico?desde=') && l.auth === `Bearer ${TOKEN}`)).toBe(true)
  })

  it('del vencido: sin datos ni escrituras (403 con el motivo que la app muestra) y sin pedirle nada a Telemet', async () => {
    const antes = llamadas.length
    const r = await como('get', '/app/datos/B-2/recientes').expect(403)
    expect(r.body.detail).toMatch(/vencida/)
    await como('patch', '/app/equipos/B-2/parametros').send({ minima: 1 }).expect(403)
    expect(llamadas.slice(antes).some(l => l.url.includes('B-2'))).toBe(false)
  })

  it('la escritura sobre un equipo vigente pasa con su cuerpo', async () => {
    await como('patch', '/app/equipos/A-1/parametros').send({ minima: 1, maxima: 5 }).expect(200)
    expect(llamadas.at(-1)).toMatchObject({ url: '/app/equipos/A-1/parametros', metodo: 'PATCH', cuerpo: '{"minima":1,"maxima":5}' })
  })

  it('alertas: solo de equipos vigentes y de sus períodos pagos', async () => {
    const r = await como('get', '/app/alertas').expect(200)
    expect(r.body.items.map((x: { id: number }) => x.id)).toEqual([1, 4])
    expect(r.body.total).toBe(2)
  })

  it('exportar: solo un rango que entra entero en lo pago', async () => {
    await como('get', `/app/datos/A-1/exportar?desde=${hace(40 * DIA)}&hasta=${hace(DIA)}`).expect(403)
    const r = await como('get', `/app/datos/A-1/exportar?desde=${hace(10 * DIA)}&hasta=${hace(DIA)}`).expect(200)
    expect(r.headers['content-disposition']).toContain('a.csv')
  })

  it('lo de la cuenta pasa sin control; lo que no está en la lista no pasa', async () => {
    await request(app()).post('/api/telemet/auth/login').send({ mail: 'pro@prueba.com', password: 'clave-secreta-de-prueba' }).expect(200)
    await como('get', '/app/cualquier-cosa-nueva').expect(404)
    // El alta con el código de la tarjeta (firmware 2) pasa a Telemet con su cuerpo.
    await como('post', '/app/equipos/alta').send({ codigo: '9C8B-K7XQ-M2PD', nombre: 'Cámara nueva' }).expect(200)
    const alta = llamadas.find(l => l.url === '/app/equipos/alta')
    expect(alta?.metodo).toBe('POST')
    expect(JSON.parse(alta?.cuerpo ?? '{}')).toEqual({ codigo: '9C8B-K7XQ-M2PD', nombre: 'Cámara nueva' })
    // Sin token: lo mismo que respondería Telemet (401), y la app renueva la sesión.
    await request(app()).get('/api/telemet/app/equipos').expect(401)
  })

  it('si falla algo nuestro, nunca salen datos sin filtrar: error claro', async () => {
    await a.db.query('ALTER TABLE cobros RENAME TO cobros_fuera')
    try {
      const r = await como('get', '/app/datos/A-1/recientes').expect(503)
      expect(r.body).toEqual({ detail: expect.stringMatching(/No pudimos comprobar/) })
    } finally {
      await a.db.query('ALTER TABLE cobros_fuera RENAME TO cobros')
    }
  })

  it('el token del cliente y la contraseña nunca quedan en los logs', async () => {
    expect(logs.length).toBeGreaterThan(0)
    expect(logs).toContain('/api/telemet/app/equipos')
    expect(logs).not.toContain(TOKEN)
    expect(logs).not.toContain('clave-secreta-de-prueba')
  })
})

describe('lo comercial también reconoce al despachado por el código de la etiqueta', () => {
  it('no se ofrece suscribirlo otra vez sin envío y los avisos lo nombran', async () => {
    const c = (await a.db.query("SELECT id FROM clientes WHERE mail = 'pro@prueba.com'")).rows[0].id
    // Lo último visto de la cuenta: el D-4 con su código y otro equipo propio sin licencia (ese sí se puede suscribir).
    const vistos = [{ id: 'D-4', nombre: 'Cámara nueva', rol: 'propietario', codigo: '00b20198' }, { id: 'E-5', nombre: 'Freezer chico', rol: 'propietario', codigo: '00c30111' }]
    await a.db.query("UPDATE licencias SET telemet_equipo_id = NULL WHERE serie = '00B20198'")
    expect(await equiposParaSuscribir(a.ctx, { id: c, equipos_telemet: vistos })).toEqual([{ id: 'E-5', nombre: 'Freezer chico' }])
    const s = (await a.db.query("SELECT s.id, s.numero, s.pedido_id, s.equipo_existente FROM licencias l JOIN suscripciones s ON s.id = l.suscripcion_id WHERE l.serie = '00B20198'")).rows[0]
    expect(await nombreDeEquipo(a.ctx, s, { equipos_telemet: vistos })).toBe('Cámara nueva (00B20198)')
  })
})

describe('el id de Telemet anotado en la licencia nunca queda pegado a un equipo equivocado', () => {
  const licenciaD4 = async () => (await a.db.query("SELECT l.id, s.pedido_id, l.cliente_id, l.telemet_equipo_id FROM licencias l JOIN suscripciones s ON s.id = l.suscripcion_id WHERE l.codigo = 'CODD4'")).rows[0]
  const verD4 = async () => (await como('get', '/app/equipos').expect(200)).body.find((x: { equipo: { id: string } }) => x.equipo.id === 'D-4').suscripcion

  it('con la licencia de otro cliente (cajas cruzadas) se ve como siempre, pero no se anota el id', async () => {
    const l = await licenciaD4()
    const otro = (await a.db.query("INSERT INTO clientes (mail, origen, origen_motivo) VALUES ('otro@prueba.com', 'nuevo', 'prueba') RETURNING id")).rows[0].id
    await a.db.query('UPDATE licencias SET cliente_id = $2, telemet_equipo_id = NULL WHERE id = $1', [l.id, otro])
    expect(await verD4()).toEqual({ vigente: true, motivo: 'pagado' })
    expect((await licenciaD4()).telemet_equipo_id).toBeNull()
    await a.db.query('UPDATE licencias SET cliente_id = $2 WHERE id = $1', [l.id, l.cliente_id])
  })

  it('si Eric corrige la serie, el id anotado se borra y el equipo deja de emparejar con esa licencia', async () => {
    expect(await verD4()).toEqual({ vigente: true, motivo: 'pagado' })
    const l = await licenciaD4()
    expect(l.telemet_equipo_id).toBe('D-4')
    const eric = (await a.db.query('SELECT id FROM usuarios LIMIT 1')).rows[0].id
    const corregir = (serie: string) => despachar(a.ctx, l.pedido_id, { empresa: 'Andreani', seguimiento: 'SEG-123', series: [{ licenciaId: l.id, serie }] }, { usuarioId: eric, ip: null })
    await corregir('00B20199')
    expect((await licenciaD4()).telemet_equipo_id).toBeNull()
    expect(await verD4()).toEqual({ vigente: false, motivo: 'sin_suscripcion' })
    // Vuelta a la serie buena: empareja otra vez y se vuelve a anotar.
    await corregir('00B20198')
    expect(await verD4()).toEqual({ vigente: true, motivo: 'pagado' })
    expect((await licenciaD4()).telemet_equipo_id).toBe('D-4')
  })
})
