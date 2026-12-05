// Cuenta de demostración: datos simulados coherentes con cada escenario y una API con la forma de la de Telemet.
// Los valores esperados salen de los parámetros de entrada (rangos y minutos de cada escenario), no del código.
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { alertas, estadoTemp, idAlerta, historicoPorHora, lecturas, temperaturaEn, ultimaLecturaMs, type EquipoDemo } from '../src/lib/demo'
import { PARAMETROS_INICIALES } from '../src/lib/parametros'
import { crearArnes, type Arnes } from './arnes'

const iso = (ms: number) => new Date(ms).toISOString()
const AHORA = Date.UTC(2026, 11, 4, 15, 30, 0) // 04/12/2026 12:30 en Buenos Aires
const MIN = 60_000
const [normal, fuera, corte] = PARAMETROS_INICIALES.demo.equipos as [EquipoDemo, EquipoDemo, EquipoDemo]

describe('datos simulados', () => {
  it('la cámara normal pasa todo el día adentro del rango, con una lectura por minuto', () => {
    const ls = lecturas(normal, AHORA - 24 * 60 * MIN, AHORA, AHORA, iso)
    expect(ls).toHaveLength(24 * 60 + 1)
    for (const l of ls) { expect(l.temp).toBeGreaterThan(normal.minima); expect(l.temp).toBeLessThan(normal.maxima) }
    expect(estadoTemp(temperaturaEn(normal, AHORA, AHORA), normal)).not.toBe('critico')
  })

  it('la misma hora da siempre la misma temperatura', () => {
    expect(temperaturaEn(normal, AHORA - 90 * MIN, AHORA)).toBe(temperaturaEn(normal, AHORA - 90 * MIN, AHORA + 5 * MIN))
  })

  it('la salida de rango: adentro antes de empezar, arriba de la máxima ahora, y una alerta pasado el retardo', () => {
    const inicio = AHORA - fuera.minutosEscenario * MIN
    expect(temperaturaEn(fuera, inicio - 10 * MIN, AHORA)!).toBeLessThan(fuera.maxima)
    expect(temperaturaEn(fuera, AHORA, AHORA)!).toBeGreaterThan(fuera.maxima)
    expect(estadoTemp(temperaturaEn(fuera, AHORA, AHORA), fuera)).toBe('critico')
    const [alerta] = alertas([fuera], AHORA, iso)
    expect(alerta!.tipo).toBe('temperatura')
    const ms = Date.parse(alerta!.fecha)
    // Pasado el retardo desde el primer minuto arriba de la máxima: después del inicio más el retardo y antes de ahora.
    expect(ms).toBeGreaterThanOrEqual(inicio + fuera.retardo * MIN)
    expect(ms).toBeLessThanOrEqual(AHORA)
    expect(temperaturaEn(fuera, ms - fuera.retardo * MIN, AHORA)!).toBeGreaterThan(fuera.maxima)
  })

  it('el corte: sin lecturas desde que empezó, última lectura un minuto antes y alerta de desconexión a los 15 minutos', () => {
    const inicio = AHORA - corte.minutosEscenario * MIN
    expect(lecturas(corte, inicio, AHORA, AHORA, iso)).toEqual([])
    expect(ultimaLecturaMs(corte, AHORA)).toBe(inicio - MIN)
    expect(alertas([corte], AHORA, iso)).toEqual([expect.objectContaining({ tipo: 'desconexion', fecha: iso(inicio + 15 * MIN) })])
  })

  it('el id de cada alerta es el mismo aunque pase el minuto (marcarla como leída no se pierde), y distinto entre alertas', () => {
    const equipos = PARAMETROS_INICIALES.demo.equipos as EquipoDemo[]
    const ids = (ms: number) => alertas(equipos, ms, iso).map(x => `${x.equipo_id}:${x.tipo}:${x.id}`).sort()
    const ahora = ids(AHORA)
    // Cuatro alertas de entrada (dos fuera de rango y dos cortes), cada una con su id propio.
    expect(ahora).toHaveLength(4)
    expect(new Set(alertas(equipos, AHORA, iso).map(x => x.id)).size).toBe(4)
    // Un minuto, y una hora, después: las mismas alertas con los mismos ids (aunque su hora se corra con el escenario).
    expect(ids(AHORA + MIN)).toEqual(ahora)
    expect(ids(AHORA + 60 * MIN + 17_000)).toEqual(ahora)
    // El mismo equipo con los dos tipos: ids distintos.
    expect(idAlerta('DEMO-01', 'temperatura')).not.toBe(idAlerta('DEMO-01', 'desconexion'))
  })

  it('el histórico por hora no tiene horas después del corte', () => {
    const horas = historicoPorHora(corte, AHORA - 6 * 60 * MIN, AHORA, AHORA, iso)
    const ultima = Date.parse(horas.at(-1)!.periodo)
    expect(ultima).toBeLessThanOrEqual(AHORA - corte.minutosEscenario * MIN)
    for (const h of horas) expect(h.temp_min).toBeLessThanOrEqual(h.temp_promedio)
  })
})

describe('API simulada (/api/demo)', () => {
  let a: Arnes
  const CLAVE = 'clave-de-demo-de-prueba'
  beforeAll(async () => { a = await crearArnes({ env: { DEMO_CLAVE: CLAVE } }) })
  afterAll(async () => { await a.cerrar() })

  it('sin la contraseña no entra; con ella, la app ve los 5 equipos, sus alertas y el perfil de demostración', async () => {
    const mail = PARAMETROS_INICIALES.demo.mail
    await request(a.app).post('/api/demo/auth/login').send({ mail, password: 'otra' }).expect(401)
    await request(a.app).get('/api/demo/app/equipos').expect(401)
    const login = await request(a.app).post('/api/demo/auth/login').send({ mail, password: CLAVE }).expect(200)
    const token = login.body.token.access_token as string
    const auth = { Authorization: `Bearer ${token}` }
    const eqs = await request(a.app).get('/api/demo/app/equipos').set(auth).expect(200)
    expect(eqs.body.map((x: { equipo: { id: string } }) => x.equipo.id)).toEqual(['DEMO-01', 'DEMO-02', 'DEMO-03', 'DEMO-04', 'DEMO-05'])
    expect(eqs.body[1].equipo.estado_temp).toBe('critico')
    // El del corte conserva su última lectura, de hace más de 15 minutos: la app lo muestra desconectado.
    expect(Date.now() - Date.parse(eqs.body[2].equipo.ultima_conexion)).toBeGreaterThan(15 * 60_000)
    // Pedido del 04/12/2026: la sala de servidores fuera de rango y la heladera de vacunas que dejó de reportar.
    expect(eqs.body[3].equipo.nombre).toBe('Sala de servidores')
    expect(eqs.body[3].equipo.estado_temp).toBe('critico')
    expect(eqs.body[4].equipo.nombre).toBe('Heladera de vacunas')
    expect(Date.now() - Date.parse(eqs.body[4].equipo.ultima_conexion)).toBeGreaterThan(15 * 60_000)
    const al = await request(a.app).get('/api/demo/app/alertas').query({ limit: 100 }).set(auth).expect(200)
    expect(al.body.items.map((x: { tipo: string }) => x.tipo).sort()).toEqual(['desconexion', 'desconexion', 'temperatura', 'temperatura'])
    // Marcar como leída queda en memoria
    await request(a.app).patch(`/api/demo/app/alertas/${al.body.items[0].id}`).set(auth).expect(200)
    const sinLeer = await request(a.app).get('/api/demo/app/alertas').query({ solo_no_leidas: 'true' }).set(auth).expect(200)
    expect(sinLeer.body.total).toBe(3)
    const perfil = await request(a.app).get('/api/demo/app/perfil').set(auth).expect(200)
    expect(perfil.body.mail).toBe(mail)
    // El refresh token no sirve como token de acceso
    await request(a.app).get('/api/demo/app/perfil').set({ Authorization: `Bearer ${login.body.token.refresh_token}` }).expect(401)
  })

  it('no se pueden crear cuentas ni equipos, y no manda ningún email', async () => {
    const antes = a.correo.enviados.length
    await request(a.app).post('/api/demo/auth/registro').send({ mail: 'x@x.com' }).expect(403)
    await request(a.app).post('/api/demo/auth/recuperar').send({ mail: 'x@x.com' }).expect(403)
    expect(a.correo.enviados.length).toBe(antes)
  })

  it('sin DEMO_CLAVE en el servidor nadie entra', async () => {
    const b = await crearArnes()
    try {
      await request(b.app).post('/api/demo/auth/login').send({ mail: PARAMETROS_INICIALES.demo.mail, password: '' }).expect(401)
    } finally { await b.cerrar() }
  })
})
