// Estado del servidor para la pestaña Servidor del superadmin (ESTANDARES.md D3; calcada de la de Ticketya, que viene de
// Al toque). La foto de ahora (API, host, base, backups, certificado, actualizaciones, colas y tareas) y una muestra por
// minuto guardada en la base para ver la evolución (de la última hora a los últimos 6 meses), con lo que tarda cada
// endpoint. Lo del host que el contenedor no ve (certificado, apt, swap, fail2ban, backups) lo deja deploy/monitor.sh
// cada 5 minutos en un JSON montado solo lectura. Sin worker: el VPS tiene 512 MB y las tareas corren en la API.
import os from 'node:os'
import { readFile, statfs } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import type { Logger } from 'pino'
import type { RequestHandler } from 'express'
import type { Consultor } from './db'
import { filas, una } from './db'
import { ahora, desdeAhora, fechaBsAs, hoyBsAs, instanteDeISO, isoDeInstante, isoDeMs, msEntre, sumarDiasFecha, type Duracion } from './fecha'
import { tramoBsAs, type Tramo } from './fechaSql'

const MB = 1_048_576
/** Las muestras se guardan 180 días; las de cada endpoint, 7. */
export const DIAS_MUESTRAS = 180
export const DIAS_MUESTRAS_RUTAS = 7
/** Cuántos endpoints lentos muestra el panel. */
export const RUTAS_LENTAS = 5
/** Una factura esperando a ARCA más que esto está atrasada (el reintento corre cada 10 minutos). */
export const MINUTOS_FACTURA_ATRASADA = 60
/** El monitor del host escribe cada 5 minutos: más de 15 sin novedades es que no está corriendo. */
export const MINUTOS_HOST_VIEJO = 15

const hace = (d: Duracion): Date => desdeAhora(Object.fromEntries(Object.entries(d).map(([k, v]) => [k, -v])) as Duracion)
/** Un decimal: las muestras pesan menos (y en el backup, comprimen mejor). */
const r1 = (v: number | null | undefined): number | null => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10) / 10)

// ─── CPU ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface TiemposCpu { ocioso: number; total: number }

/** Los tiempos de la línea "cpu" de /proc/stat (el del servidor, no el del contenedor). */
export function tiemposCpu(procStat: string): TiemposCpu | null {
  const linea = procStat.split('\n').find(l => l.startsWith('cpu '))
  if (!linea) return null
  const v = linea.trim().split(/\s+/).slice(1).map(Number)
  if (v.length < 4 || v.some(n => !Number.isFinite(n))) return null
  // user nice system idle iowait irq softirq steal (guest ya está dentro de user).
  const total = v.slice(0, 8).reduce((s, n) => s + n, 0)
  return { ocioso: v[3]! + (v[4] ?? 0), total }
}

/** Porcentaje de CPU ocupada entre dos lecturas (0 a 100); null si no hay datos o no pasó tiempo. */
export function porcentajeCpu(antes: TiemposCpu | null, despues: TiemposCpu | null): number | null {
  if (!antes || !despues) return null
  const total = despues.total - antes.total
  if (total <= 0) return null
  return Math.min(100, Math.max(0, (1 - (despues.ocioso - antes.ocioso) / total) * 100))
}

// ─── Pedidos a la API ─────────────────────────────────────────────────────────────────────────────────────────────

export interface MinutoPeticiones { peticiones: number; errores: number; latenciaP95Ms: number | null }
/** Lo de cada endpoint en el minuto ("GET /api/admin/servidor"). */
export interface MinutoRuta { ruta: string; pedidos: number; sumaMs: number; maxMs: number }

/**
 * Anota el endpoint con su patrón (los :id no abren una fila por pedido) en el momento en que Express lo elige: al
 * terminar el pedido ya no está si respondió con un error. Lo que no llegó a ninguna ruta queda como "(sin ruta)".
 */
function anotarRuta(req: Parameters<RequestHandler>[0]): () => string {
  let patron: string | null = null
  let valor: unknown
  Object.defineProperty(req, 'route', {
    configurable: true, enumerable: true,
    get: () => valor,
    set: (v: { path?: unknown } | undefined) => { valor = v; if (typeof v?.path === 'string') patron = `${req.baseUrl ?? ''}${v.path}` },
  })
  return () => `${req.method ?? '?'} ${patron ?? '(sin ruta)'}`
}

/** Cuenta los pedidos a la API (sin el chequeo de salud), sus errores 5xx y lo que tarda cada endpoint, de a un minuto. */
export function crearContadorPeticiones() {
  let peticiones = 0
  let errores = 0
  let duraciones: number[] = []
  let rutas = new Map<string, MinutoRuta>()
  let ultimoMinuto: MinutoPeticiones = { peticiones: 0, errores: 0, latenciaP95Ms: null }
  const contar: RequestHandler = (req, res, next) => {
    // Sin el chequeo de salud ni el stream de novedades (un pedido que dura minutos por diseño: falsearía la latencia).
    if (req.path === '/api/salud' || (req.method === 'GET' && req.path === '/api/novedades')) { next(); return }
    const inicio = performance.now()
    const rutaDe = anotarRuta(req)
    res.on('finish', () => {
      const ms = performance.now() - inicio
      peticiones++
      if (res.statusCode >= 500) errores++
      // Topes por minuto: sobran para el percentil y la memoria no crece sin límite.
      if (duraciones.length < 10_000) duraciones.push(ms)
      const ruta = rutaDe()
      const r = rutas.get(ruta)
      if (r) { r.pedidos++; r.sumaMs += ms; r.maxMs = Math.max(r.maxMs, ms) }
      else if (rutas.size < 300) rutas.set(ruta, { ruta, pedidos: 1, sumaMs: ms, maxMs: ms })
    })
    next()
  }
  return {
    contar,
    /** Cierra el minuto: devuelve lo contado y vuelve a cero. */
    tomarMinuto(): MinutoPeticiones {
      const ordenadas = duraciones.sort((a, b) => a - b)
      ultimoMinuto = {
        peticiones, errores,
        latenciaP95Ms: ordenadas.length ? ordenadas[Math.min(ordenadas.length - 1, Math.floor(ordenadas.length * 0.95))]! : null,
      }
      peticiones = 0; errores = 0; duraciones = []
      return ultimoMinuto
    },
    /** Cierra el minuto de cada endpoint: lo devuelve y vuelve a cero. */
    tomarRutas(): MinutoRuta[] {
      const r = [...rutas.values()]
      rutas = new Map()
      return r
    },
    /** El último minuto cerrado. */
    ultimoMinuto: () => ultimoMinuto,
  }
}
export type ContadorPeticiones = ReturnType<typeof crearContadorPeticiones>

// ─── Tareas en segundo plano ──────────────────────────────────────────────────────────────────────────────────────

export interface EstadoTarea {
  nombre: string
  /** Cada cuántos minutos corre (para saber si está atrasada). */
  cadaMin: number
  corriendo: boolean
  ultimoInicio: string | null
  ultimoOk: string | null
  ultimoError: string | null
  error: string | null
  duracionMs: number | null
}

/**
 * Las tareas de index.ts (cola de medición, comerciales, casilla, limpieza, muestras) pasan por acá: corren en segundo
 * plano sin tirar abajo el proceso (el error queda en el log) y la pestaña Servidor ve cuándo corrió bien cada una por
 * última vez y su último error. Una tarea que todavía está corriendo no se vuelve a largar encima.
 */
export function crearRegistroTareas(log: Logger) {
  const tareas = new Map<string, EstadoTarea>()
  return {
    /** Anota una tarea (aparece en la pestaña aunque todavía no haya corrido). */
    definir(nombre: string, cadaMin: number): void {
      if (!tareas.has(nombre)) tareas.set(nombre, { nombre, cadaMin, corriendo: false, ultimoInicio: null, ultimoOk: null, ultimoError: null, error: null, duracionMs: null })
    },
    correr(nombre: string, tarea: () => Promise<unknown>): void {
      const t = tareas.get(nombre) ?? { nombre, cadaMin: 0, corriendo: false, ultimoInicio: null, ultimoOk: null, ultimoError: null, error: null, duracionMs: null }
      tareas.set(nombre, t)
      if (t.corriendo) return
      t.corriendo = true
      t.ultimoInicio = isoDeInstante(ahora())
      const inicio = performance.now()
      void tarea().then(
        () => { t.ultimoOk = isoDeInstante(ahora()) },
        (err: unknown) => {
          t.ultimoError = isoDeInstante(ahora())
          t.error = (err instanceof Error ? err.message : String(err)).slice(0, 200)
          log.error({ err, tarea: nombre }, 'Falló una tarea en segundo plano')
        },
      ).finally(() => { t.corriendo = false; t.duracionMs = Math.round(performance.now() - inicio) })
    },
    lista: (): EstadoTarea[] => [...tareas.values()].map(t => ({ ...t })),
  }
}
export type RegistroTareas = ReturnType<typeof crearRegistroTareas>

/**
 * Cómo está una tarea: atrasada si no terminó bien en el doble de su período (más 5 minutos de margen al arrancar la
 * API); con error si lo último que pasó fue un error.
 */
export function nivelTarea(t: EstadoTarea, arranqueIso: string, instante: Date = ahora()): 'ok' | 'error' | 'atrasada' | 'esperando' {
  const ultimoOk = t.ultimoOk ? instanteDeISO(t.ultimoOk) : null
  const ultimoError = t.ultimoError ? instanteDeISO(t.ultimoError) : null
  if (ultimoError && (!ultimoOk || ultimoError > ultimoOk)) return 'error'
  const limiteMs = (t.cadaMin * 2 + 5) * 60_000
  const desde = ultimoOk ?? instanteDeISO(arranqueIso)
  if (msEntre(desde, instante) > limiteMs) return 'atrasada'
  return ultimoOk ? 'ok' : 'esperando'
}

// ─── Lo del host (deploy/monitor.sh) ──────────────────────────────────────────────────────────────────────────────

export interface EstadoHost {
  /** Días que le quedan al certificado SSL del dominio. */
  sslDias: number | null
  actualizaciones: { pendientes: number; seguridad: number; reinicio: boolean } | null
  ipsBloqueadas: number | null
  swap: { usadaMb: number; totalMb: number | null } | null
  /** spaces: el último backup subido a DigitalOcean Spaces (E6). */
  backup: { ultimo: string | null; spaces: string | null; copias: number | null; mb: number | null; prueba: string | null; pruebaOk: boolean | null; pruebaOrigen: 'spaces' | 'local' | null } | null
  /** Cuándo lo armó el monitor; si es viejo, el monitor no está corriendo. */
  generado: string | null
}

const VACIO: EstadoHost = { sslDias: null, actualizaciones: null, ipsBloqueadas: null, swap: null, backup: null, generado: null }
const numero = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const isoONull = (v: unknown): string | null => {
  if (typeof v !== 'string' || !v) return null
  try { return isoDeInstante(instanteDeISO(v)) } catch { return null }
}

/** Lee el servidor.json del monitor; con lo que falte o esté roto, null en esa parte (nunca tira error). */
export function leerEstadoHost(texto: string | null): EstadoHost {
  if (!texto) return VACIO
  let j: Record<string, unknown>
  try { j = JSON.parse(texto) as Record<string, unknown> } catch { return VACIO }
  if (!j || typeof j !== 'object') return VACIO
  const pendientes = numero(j.actualizaciones)
  const swapUsada = numero(j.swapUsadaMb)
  const hayBackup = 'backupUltimo' in j || 'backupCopias' in j
  return {
    sslDias: numero(j.sslDias),
    actualizaciones: pendientes === null ? null : { pendientes, seguridad: numero(j.actualizacionesSeguridad) ?? 0, reinicio: j.reinicioPendiente === true },
    ipsBloqueadas: numero(j.ipsBloqueadas),
    swap: swapUsada === null ? null : { usadaMb: swapUsada, totalMb: numero(j.swapTotalMb) },
    backup: hayBackup ? {
      ultimo: isoONull(j.backupUltimo), spaces: isoONull(j.spacesUltimo), copias: numero(j.backupCopias), mb: numero(j.backupMb),
      prueba: isoONull(j.pruebaUltima), pruebaOk: typeof j.pruebaOk === 'boolean' ? j.pruebaOk : null,
      pruebaOrigen: j.pruebaOrigen === 'spaces' || j.pruebaOrigen === 'local' ? j.pruebaOrigen : null,
    } : null,
    generado: isoONull(j.instante),
  }
}

/** Al día: el backup es de hoy o de ayer (corre a las 03:30), en días de Buenos Aires. */
export function backupAlDia(ultimo: string | null, hoy: string = hoyBsAs()): boolean {
  return !!ultimo && fechaBsAs(instanteDeISO(ultimo)) >= sumarDiasFecha(hoy, -1)
}

/** La copia en Spaces está al día si el último backup (de hoy o de ayer) también se subió. */
export function spacesAlDia(ultimo: string | null, spaces: string | null, hoy: string = hoyBsAs()): boolean {
  return !!ultimo && !!spaces && instanteDeISO(spaces) >= instanteDeISO(ultimo) && backupAlDia(spaces, hoy)
}

/** La prueba de restauración es el 1.° de cada mes: al día si fue en los últimos 35 días y salió bien. */
export function pruebaAlDia(prueba: string | null, ok: boolean | null, hoy: string = hoyBsAs()): boolean {
  return !!prueba && ok === true && fechaBsAs(instanteDeISO(prueba)) >= sumarDiasFecha(hoy, -35)
}

// ─── La foto de ahora ─────────────────────────────────────────────────────────────────────────────────────────────

/** Lo que necesita el monitor: la base, dónde está la foto del host, el contador y las tareas. */
export interface FuenteMonitor {
  db: Consultor
  estadoHost: string
  peticiones: ContadorPeticiones
  tareas: RegistroTareas
  /** Cuándo arrancó la API (las tareas que todavía no corrieron no están atrasadas enseguida). */
  arranque: string
}

/** Memoria disponible de verdad (MemAvailable cuenta la caché que se puede liberar); si no, la libre. */
async function memoriaDisponibleMb(): Promise<number> {
  const info = await readFile('/proc/meminfo', 'utf8').catch(() => '')
  const m = /MemAvailable:\s+(\d+) kB/.exec(info)
  return m ? Number(m[1]) / 1024 : os.freemem() / MB
}

let cpuAnterior: TiemposCpu | null = null
let ultimoUsoCpu: number | null = null

/** Uso de la CPU desde la lectura anterior (la hace la muestra de cada minuto). */
async function medirUsoCpu(): Promise<number | null> {
  const ahoraCpu = tiemposCpu(await readFile('/proc/stat', 'utf8').catch(() => ''))
  const uso = porcentajeCpu(cpuAnterior, ahoraCpu)
  cpuAnterior = ahoraCpu ?? cpuAnterior
  if (uso !== null) ultimoUsoCpu = uso
  return uso
}

export async function estadoServidor(f: FuenteMonitor) {
  let db: { ok: boolean; latenciaMs: number | null; tamanoMb: number | null; conexiones: number | null; version: string | null }
  try {
    const inicio = performance.now()
    await f.db.query('SELECT 1')
    const latenciaMs = performance.now() - inicio
    const d = await una<{ tamano: string; conexiones: string; version: string }>(f.db, `SELECT pg_database_size(current_database()) AS tamano,
      (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()) AS conexiones, current_setting('server_version') AS version`)
    db = { ok: true, latenciaMs, tamanoMb: Number(d?.tamano ?? 0) / MB, conexiones: Number(d?.conexiones ?? 0), version: d?.version ?? null }
  } catch {
    db = { ok: false, latenciaMs: null, tamanoMb: null, conexiones: null, version: null }
  }

  const [disco, memDisponible, hostJson, colas] = await Promise.all([
    statfs('/').then(s => ({ totalGb: (s.blocks * s.bsize) / 1024 ** 3, usadoPct: (1 - s.bavail / s.blocks) * 100 })).catch(() => null),
    memoriaDisponibleMb(),
    readFile(f.estadoHost, 'utf8').catch(() => null),
    db.ok ? una<{
      medicion: string; medicion_reintentando: string; medicion_mas_vieja: string | null
      facturas: string; facturas_atrasadas: string; facturas_rechazadas: string; bajas: string; bajas_error: string
    }>(f.db, `SELECT
        (SELECT count(*) FROM altoqueads_cola WHERE estado = 'pendiente') AS medicion,
        (SELECT count(*) FROM altoqueads_cola WHERE estado = 'pendiente' AND intentos > 0) AS medicion_reintentando,
        (SELECT min(creado_ms) FROM altoqueads_cola WHERE estado = 'pendiente') AS medicion_mas_vieja,
        (SELECT count(*) FROM facturas WHERE estado IN ('pendiente', 'enviando')) AS facturas,
        (SELECT count(*) FROM facturas WHERE estado IN ('pendiente', 'enviando') AND creado_en < $1) AS facturas_atrasadas,
        (SELECT count(*) FROM facturas WHERE estado = 'rechazada') AS facturas_rechazadas,
        (SELECT count(*) FROM solicitudes_baja WHERE estado IN ('pendiente', 'procesando')) AS bajas,
        (SELECT count(*) FROM solicitudes_baja WHERE estado = 'error') AS bajas_error`,
    [hace({ minutos: MINUTOS_FACTURA_ATRASADA })]).catch(() => null) : Promise.resolve(null),
  ])
  const memTotal = os.totalmem() / MB
  const host = leerEstadoHost(hostJson)
  const mem = process.memoryUsage()
  return {
    instante: isoDeInstante(ahora()),
    api: { uptimeSeg: Math.round(process.uptime()), rssMb: mem.rss / MB, heapMb: mem.heapUsed / MB, node: process.version },
    host: {
      carga: os.loadavg(), cpus: os.cpus().length, cpuUsoPct: ultimoUsoCpu, memTotalMb: memTotal, memUsadaPct: (1 - memDisponible / memTotal) * 100,
      discoTotalGb: disco?.totalGb ?? null, discoUsadoPct: disco?.usadoPct ?? null,
    },
    db,
    sistema: { ...host, leido: hostJson !== null, viejo: !host.generado || msEntre(instanteDeISO(host.generado), ahora()) > MINUTOS_HOST_VIEJO * 60_000 },
    backup: {
      alDia: backupAlDia(host.backup?.ultimo ?? null),
      spacesAlDia: spacesAlDia(host.backup?.ultimo ?? null, host.backup?.spaces ?? null),
      pruebaAlDia: pruebaAlDia(host.backup?.prueba ?? null, host.backup?.pruebaOk ?? null),
    },
    colas: colas ? {
      medicion: { pendientes: Number(colas.medicion), reintentando: Number(colas.medicion_reintentando), masVieja: colas.medicion_mas_vieja === null ? null : isoDeMs(Number(colas.medicion_mas_vieja)) },
      facturas: { pendientes: Number(colas.facturas), atrasadas: Number(colas.facturas_atrasadas), rechazadas: Number(colas.facturas_rechazadas) },
      bajas: { pendientes: Number(colas.bajas), conError: Number(colas.bajas_error) },
    } : null,
    tareas: f.tareas.lista().map(t => ({ ...t, nivel: nivelTarea(t, f.arranque) })),
    peticiones: f.peticiones.ultimoMinuto(),
  }
}
export type EstadoServidor = Awaited<ReturnType<typeof estadoServidor>>

// ─── Muestras ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Guarda la muestra del minuto (con lo de cada endpoint) y borra las de más de 180 días (las de endpoints, de más de 7). */
export async function guardarMuestra(f: FuenteMonitor): Promise<void> {
  const p = f.peticiones.tomarMinuto()
  const rutas = f.peticiones.tomarRutas()
  const cpuUsoPct = await medirUsoCpu()
  const e = await estadoServidor(f)
  await f.db.query(
    `INSERT INTO muestras_servidor (instante, cpu_uso_pct, carga1, mem_usada_pct, swap_usada_mb, disco_usado_pct, api_rss_mb,
       db_latencia_ms, db_conexiones, db_tamano_mb, peticiones, errores, latencia_p95_ms, cola_pendientes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [e.instante, r1(cpuUsoPct), r1(e.host.carga[0] ?? 0), r1(e.host.memUsadaPct), r1(e.sistema.swap?.usadaMb), r1(e.host.discoUsadoPct), r1(e.api.rssMb),
      r1(e.db.latenciaMs), e.db.conexiones, r1(e.db.tamanoMb), p.peticiones, p.errores, r1(p.latenciaP95Ms),
      e.colas ? e.colas.medicion.pendientes + e.colas.facturas.pendientes + e.colas.bajas.pendientes : null],
  )
  for (const r of rutas) {
    await f.db.query('INSERT INTO muestras_rutas (instante, ruta, pedidos, suma_ms, max_ms) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING',
      [e.instante, r.ruta.slice(0, 200), r.pedidos, r1(r.sumaMs), r1(r.maxMs)])
  }
  await f.db.query('DELETE FROM muestras_servidor WHERE instante < $1', [hace({ dias: DIAS_MUESTRAS })])
  await f.db.query('DELETE FROM muestras_rutas WHERE instante < $1', [hace({ dias: DIAS_MUESTRAS_RUTAS })])
}

/** Rangos de los gráficos y el tamaño de cada punto. */
export const RANGOS_SERVIDOR = {
  '1h': { atras: { horas: 1 }, punto: '1 minute' },
  '24h': { atras: { horas: 24 }, punto: '5 minutes' },
  '7d': { atras: { dias: 7 }, punto: '1 hour' },
  '30d': { atras: { dias: 30 }, punto: '6 hours' },
  '6m': { atras: { dias: DIAS_MUESTRAS }, punto: '1 day' },
} as const satisfies Record<string, { atras: Duracion; punto: Tramo }>
export type RangoServidor = keyof typeof RANGOS_SERVIDOR

export interface PuntoServidor {
  t: string; cpuUsoPct: number | null; carga1: number; carga1Max: number; memUsadaPct: number; swapUsadaMb: number | null; discoUsadoPct: number | null
  apiRssMb: number; dbLatenciaMs: number | null; dbConexiones: number | null; dbTamanoMb: number | null; peticiones: number; errores: number
  /** latenciaP95Ms es el peor minuto del punto; esta, el promedio (en rangos largos el peor exagera). */
  latenciaP95Ms: number | null; latenciaP95PromMs: number | null; colaPendientes: number | null
}

/** La evolución agrupada en puntos (promedio, o máximo donde importa el pico). Los días arrancan a las 00:00 de BsAs. */
export async function serieServidor(db: Consultor, rango: RangoServidor): Promise<PuntoServidor[]> {
  const { atras, punto } = RANGOS_SERVIDOR[rango]
  const lista = await filas<Omit<PuntoServidor, 't'> & { t: Date }>(db, `
    SELECT ${tramoBsAs('instante', punto)} AS t,
      avg(cpu_uso_pct)::float AS "cpuUsoPct", avg(carga1)::float AS "carga1", max(carga1)::float AS "carga1Max",
      avg(mem_usada_pct)::float AS "memUsadaPct", max(swap_usada_mb)::float AS "swapUsadaMb", max(disco_usado_pct)::float AS "discoUsadoPct",
      avg(api_rss_mb)::float AS "apiRssMb", avg(db_latencia_ms)::float AS "dbLatenciaMs", max(db_conexiones)::int AS "dbConexiones",
      max(db_tamano_mb)::float AS "dbTamanoMb", sum(peticiones)::int AS "peticiones", sum(errores)::int AS "errores",
      max(latencia_p95_ms)::float AS "latenciaP95Ms", avg(latencia_p95_ms)::float AS "latenciaP95PromMs", max(cola_pendientes)::int AS "colaPendientes"
    FROM muestras_servidor WHERE instante >= $1
    GROUP BY 1 ORDER BY 1`, [hace(atras)])
  return lista.map(x => ({ ...x, t: isoDeInstante(x.t) }))
}

export interface RutaLenta { ruta: string; pedidos: number; promedioMs: number; maxMs: number }

/** Los endpoints que más tardan en promedio en el rango (se guardan 7 días: en los rangos más largos, esos). */
export async function rutasLentas(db: Consultor, rango: RangoServidor = '24h', limite = RUTAS_LENTAS): Promise<RutaLenta[]> {
  const atras = rango === '1h' || rango === '24h' || rango === '7d' ? RANGOS_SERVIDOR[rango].atras : { dias: DIAS_MUESTRAS_RUTAS }
  return filas<RutaLenta>(db, `
    SELECT ruta, sum(pedidos)::int AS pedidos, (sum(suma_ms) / sum(pedidos))::float AS "promedioMs", max(max_ms)::float AS "maxMs"
    FROM muestras_rutas WHERE instante >= $1
    GROUP BY ruta ORDER BY 3 DESC LIMIT $2`, [hace(atras), limite])
}
