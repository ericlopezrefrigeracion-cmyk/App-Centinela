// Pestaña Servidor (ESTANDARES D3): CPU de /proc/stat, la foto del host que deja deploy/monitor.sh, backups al día,
// tareas atrasadas o con error, cortes por día en hora de Buenos Aires y el endpoint del superadmin (solo con sesión).
// Los valores esperados salen de cuentas hechas a mano en cada caso, no de lo que calcula el código.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pino from 'pino'
import request from 'supertest'
import { Secret, TOTP } from 'otpauth'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  backupAlDia, spacesAlDia, crearRegistroTareas, guardarMuestra, leerEstadoHost, nivelTarea, porcentajeCpu, pruebaAlDia, serieServidor, tiemposCpu,
  type EstadoTarea,
} from '../src/lib/monitor'
import { tramoBsAs } from '../src/lib/fechaSql'
import { fuenteMonitor } from '../src/rutas/adminServidor'
import { limpiarBitacora } from '../src/lib/bitacora'
import { crearArnes, EMAIL_ADMIN, type Arnes } from './arnes'

describe('CPU', () => {
  it('lee la línea cpu de /proc/stat y calcula el uso entre dos lecturas', () => {
    // user nice system idle iowait irq softirq steal
    const antes = tiemposCpu('cpu  100 0 50 800 50 0 0 0 0 0\ncpu0 1 2 3 4\n')
    const despues = tiemposCpu('cpu  160 0 70 880 70 0 0 0 0 0\n')
    expect(antes).toEqual({ ocioso: 850, total: 1000 })
    expect(despues).toEqual({ ocioso: 950, total: 1180 })
    // Pasaron 180 unidades; 100 ociosas → 80 ocupadas de 180 = 44,44 %.
    expect(porcentajeCpu(antes, despues)).toBeCloseTo((80 / 180) * 100, 6)
    expect(porcentajeCpu(antes, antes)).toBeNull()
    expect(tiemposCpu('nada')).toBeNull()
  })
})

describe('foto del host (deploy/monitor.sh)', () => {
  it('lee todo lo que escribe el monitor', () => {
    const h = leerEstadoHost(JSON.stringify({
      instante: '2026-12-08T10:00:00-03:00', sslDias: 61, actualizaciones: 4, actualizacionesSeguridad: 1, reinicioPendiente: true,
      ipsBloqueadas: 3, swapUsadaMb: 300, swapTotalMb: 2047, backupUltimo: '2026-12-08T03:30:05-03:00', spacesUltimo: '2026-12-08T03:30:05-03:00', backupCopias: 14, backupMb: 3,
      pruebaUltima: '2026-12-01T05:00:40-03:00', pruebaOk: true, pruebaOrigen: 'spaces',
    }))
    expect(h.sslDias).toBe(61)
    expect(h.actualizaciones).toEqual({ pendientes: 4, seguridad: 1, reinicio: true })
    expect(h.swap).toEqual({ usadaMb: 300, totalMb: 2047 })
    expect(h.backup).toEqual({ ultimo: '2026-12-08T06:30:05.000Z', spaces: '2026-12-08T06:30:05.000Z', copias: 14, mb: 3, prueba: '2026-12-01T08:00:40.000Z', pruebaOk: true, pruebaOrigen: 'spaces' })
    expect(h.generado).toBe('2026-12-08T13:00:00.000Z')
  })
  it('sin archivo, roto o con nulls: null en cada parte, nunca un error', () => {
    for (const t of [null, '', '{roto', '[]']) expect(leerEstadoHost(t).sslDias).toBeNull()
    const h = leerEstadoHost('{"instante":"2026-12-08T10:00:00-03:00","sslDias":null,"actualizaciones":null,"backupUltimo":null,"backupCopias":0,"pruebaOk":null}')
    expect(h.sslDias).toBeNull()
    expect(h.actualizaciones).toBeNull()
    expect(h.backup).toEqual({ ultimo: null, spaces: null, copias: 0, mb: null, prueba: null, pruebaOk: null, pruebaOrigen: null })
  })
})

describe('backups al día', () => {
  it('el backup es de hoy o de ayer en días de Buenos Aires', () => {
    // 08/12 00:30 en Buenos Aires es 08/12 03:30 UTC: "hoy" si hoy es 08/12; anteayer no.
    expect(backupAlDia('2026-12-08T03:30:00Z', '2026-12-08')).toBe(true)
    expect(backupAlDia('2026-12-07T06:30:00Z', '2026-12-08')).toBe(true)
    // 07/12 02:00 UTC es el 06/12 a las 23:00 en Buenos Aires: dos días antes del 08.
    expect(backupAlDia('2026-12-07T02:00:00Z', '2026-12-08')).toBe(false)
    expect(backupAlDia(null, '2026-12-08')).toBe(false)
  })
  it('Spaces al día: el último backup también se subió (y es de hoy o de ayer)', () => {
    expect(spacesAlDia('2026-12-08T06:30:05Z', '2026-12-08T06:30:05Z', '2026-12-08')).toBe(true)
    // El de hoy quedó solo en el servidor; el último subido es el de ayer.
    expect(spacesAlDia('2026-12-08T06:30:05Z', '2026-12-07T06:30:05Z', '2026-12-08')).toBe(false)
    expect(spacesAlDia('2026-12-08T06:30:05Z', null, '2026-12-08')).toBe(false)
    // Los dos son de hace tres días: el backup mismo está atrasado.
    expect(spacesAlDia('2026-12-05T06:30:05Z', '2026-12-05T06:30:05Z', '2026-12-08')).toBe(false)
  })
  it('la prueba de restauración: bien y en los últimos 35 días', () => {
    expect(pruebaAlDia('2026-11-01T08:00:00Z', true, '2026-12-06')).toBe(true) // 35 días justos
    expect(pruebaAlDia('2026-11-01T08:00:00Z', true, '2026-12-07')).toBe(false)
    expect(pruebaAlDia('2026-12-01T08:00:00Z', false, '2026-12-08')).toBe(false)
  })
})

describe('tareas', () => {
  const base: EstadoTarea = { nombre: 'x', cadaMin: 10, corriendo: false, ultimoInicio: null, ultimoOk: null, ultimoError: null, error: null, duracionMs: null }
  const ahora = new Date('2026-12-08T12:00:00Z')
  it('atrasada si no terminó bien en el doble del período más 5 minutos', () => {
    // Cada 10 min → límite 25 min.
    expect(nivelTarea({ ...base, ultimoOk: '2026-12-08T11:40:00Z' }, '2026-12-08T09:00:00Z', ahora)).toBe('ok')
    expect(nivelTarea({ ...base, ultimoOk: '2026-12-08T11:30:00Z' }, '2026-12-08T09:00:00Z', ahora)).toBe('atrasada')
    expect(nivelTarea(base, '2026-12-08T11:50:00Z', ahora)).toBe('esperando')
    expect(nivelTarea(base, '2026-12-08T11:00:00Z', ahora)).toBe('atrasada')
  })
  it('con error si lo último fue un error', () => {
    expect(nivelTarea({ ...base, ultimoOk: '2026-12-08T11:50:00Z', ultimoError: '2026-12-08T11:55:00Z' }, '2026-12-08T09:00:00Z', ahora)).toBe('error')
    expect(nivelTarea({ ...base, ultimoOk: '2026-12-08T11:58:00Z', ultimoError: '2026-12-08T11:55:00Z' }, '2026-12-08T09:00:00Z', ahora)).toBe('ok')
  })
  it('el registro anota el error y no larga una tarea encima de la que corre', async () => {
    const t = crearRegistroTareas(pino({ level: 'silent' }))
    t.definir('falla', 1)
    t.correr('falla', async () => { throw new Error('se cayó') })
    let vueltas = 0
    let soltar!: () => void
    const lenta = new Promise<void>(r => { soltar = r })
    t.correr('lenta', async () => { vueltas++; await lenta })
    t.correr('lenta', async () => { vueltas++ })
    await vi.waitFor(() => expect(t.lista().find(x => x.nombre === 'falla')?.error).toBe('se cayó'))
    expect(vueltas).toBe(1)
    soltar()
    await vi.waitFor(() => expect(t.lista().find(x => x.nombre === 'lenta')?.ultimoOk).not.toBeNull())
  })
})

describe('corte por tramo en SQL', () => {
  it('solo tramos y columnas de la lista', () => {
    expect(tramoBsAs('instante', '1 day')).toContain("AT TIME ZONE 'America/Argentina/Buenos_Aires'")
    expect(() => tramoBsAs('instante', '1 week' as never)).toThrow()
    expect(() => tramoBsAs('instante; DROP TABLE x', '1 day')).toThrow()
  })
})

describe('endpoint y muestras (con Postgres)', () => {
  let a: Arnes
  let cookies: string[]
  const dir = mkdtempSync(join(tmpdir(), 'monitor-'))
  const archivoHost = join(dir, 'servidor.json')

  beforeAll(async () => {
    a = await crearArnes({ env: { ESTADO_HOST: archivoHost } })
    await request(a.app).post('/api/auth/recuperar').send({ email: EMAIL_ADMIN })
    const token = /token=([A-Za-z0-9_-]+)/.exec(a.correo.enviados.at(-1)!.html)![1]!
    await request(a.app).post('/api/auth/restablecer').send({ token, contrasena: 'contraseña-de-prueba-larga' })
    const r1 = await request(a.app).post('/api/auth/ingresar').send({ email: EMAIL_ADMIN, contrasena: 'contraseña-de-prueba-larga' })
    const codigo = new TOTP({ secret: Secret.fromBase32(r1.body.secreto) }).generate()
    cookies = (await request(a.app).post('/api/auth/2fa').send({ desafio: r1.body.desafio, codigo })).headers['set-cookie'] as unknown as string[]
  })
  afterAll(async () => { await a.cerrar() })

  it('sin sesión, 401', async () => {
    await request(a.app).get('/api/admin/servidor').expect(401)
  })

  it('con sesión: la foto de ahora con la base, el host y las colas', async () => {
    writeFileSync(archivoHost, JSON.stringify({ instante: '2026-12-08T10:00:00-03:00', sslDias: 45, actualizaciones: 0, actualizacionesSeguridad: 0, reinicioPendiente: false }))
    const r = await request(a.app).get('/api/admin/servidor?rango=1h').set('Cookie', cookies).expect(200)
    expect(r.body.ahora.db.ok).toBe(true)
    expect(r.body.ahora.sistema.sslDias).toBe(45)
    expect(r.body.ahora.sistema.leido).toBe(true)
    expect(r.body.ahora.colas).toEqual({ medicion: { pendientes: 0, reintentando: 0, masVieja: null }, facturas: { pendientes: 0, atrasadas: 0, rechazadas: 0 }, bajas: { pendientes: 0, conError: 0 } })
    expect(Array.isArray(r.body.serie)).toBe(true)
  })

  it('la muestra del minuto se guarda con lo de cada endpoint y aparece en la serie', async () => {
    await request(a.app).get('/api/admin/servidor').set('Cookie', cookies).expect(200)
    await guardarMuestra(fuenteMonitor(a.ctx))
    const { rows } = await a.db.query<{ peticiones: number }>('SELECT peticiones FROM muestras_servidor')
    expect(rows).toHaveLength(1)
    // Los dos pedidos del test anterior y este (más los del ingreso): al menos 3.
    expect(rows[0]!.peticiones).toBeGreaterThanOrEqual(3)
    const rutas = await a.db.query<{ ruta: string }>('SELECT ruta FROM muestras_rutas')
    expect(rutas.rows.map(x => x.ruta)).toContain('GET /api/admin/servidor')
    const r = await request(a.app).get('/api/admin/servidor?rango=1h').set('Cookie', cookies).expect(200)
    expect(r.body.serie).toHaveLength(1)
    expect(r.body.lentas.length).toBeGreaterThan(0)
  })

  it('los días de la serie de 6 meses arrancan a las 00:00 de Buenos Aires', async () => {
    await a.db.query('DELETE FROM muestras_servidor')
    // 23:30 del 07/12 y 00:30 del 08/12 en Buenos Aires (02:30 y 03:30 UTC): días distintos.
    for (const instante of ['2026-12-08T02:30:00Z', '2026-12-08T03:30:00Z']) {
      await a.db.query('INSERT INTO muestras_servidor (instante, carga1, mem_usada_pct, api_rss_mb, peticiones, errores) VALUES ($1, 0, 50, 40, 1, 0)', [instante])
    }
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-09T12:00:00Z'))
    try {
      const serie = await serieServidor(a.db, '6m')
      // 00:00 de Buenos Aires = 03:00 UTC.
      expect(serie.map(p => p.t)).toEqual(['2026-12-07T03:00:00.000Z', '2026-12-08T03:00:00.000Z'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('retención de la actividad (D2): configurable, con piso de 365 días puesto por la base', async () => {
    const dias = async () => (await a.db.query<{ d: number }>('SELECT bitacora_retencion_dias() AS d')).rows[0]!.d
    expect(await dias()).toBe(730)
    await request(a.app).put('/api/admin/configuracion').set('Cookie', cookies).send({ bitacora: { retencionDias: 100 } }).expect(400)
    // Aunque alguien lo escriba directo en la base, el piso es 365.
    await a.db.query(`UPDATE parametros SET valor = '{"retencionDias": 1}' WHERE clave = 'bitacora'`)
    await a.db.query(`INSERT INTO parametros (clave, valor) VALUES ('bitacora', '{"retencionDias": 1}') ON CONFLICT (clave) DO NOTHING`)
    expect(await dias()).toBe(365)
    await request(a.app).put('/api/admin/configuracion').set('Cookie', cookies).send({ bitacora: { retencionDias: 1000 } }).expect(200)
    expect(await dias()).toBe(1000)
    // Una entrada de hace 800 días: con 1.000 de retención queda; con 730, se borra.
    await a.db.query("INSERT INTO bitacora (en, accion) VALUES (now() - interval '800 days', 'vieja')")
    expect(await limpiarBitacora(a.db)).toBe(0)
    await request(a.app).put('/api/admin/configuracion').set('Cookie', cookies).send({ bitacora: { retencionDias: 730 } }).expect(200)
    expect(await limpiarBitacora(a.db)).toBe(1)
    // Fuera de la limpieza, ni lo viejo se puede borrar.
    await a.db.query("INSERT INTO bitacora (en, accion) VALUES (now() - interval '800 days', 'vieja')")
    await expect(a.db.query("DELETE FROM bitacora WHERE accion = 'vieja'")).rejects.toThrow()
  })
})
