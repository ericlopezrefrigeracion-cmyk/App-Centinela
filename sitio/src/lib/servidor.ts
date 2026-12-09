// Pestaña Servidor (ESTANDARES.md D3): la forma de lo que manda GET /api/admin/servidor (servidor/src/lib/monitor.ts) y
// el semáforo de cada parte. Umbrales iguales a los de Ticketya y a los del monitor del host: memoria, disco o CPU por
// encima del 85 % es atención y del 95 %, problema; la base que tarda más de 200 ms, atención; certificado con menos de
// 20 días, atención (se renueva solo a los 30) y menos de 7, problema; swap por encima de 1.500 MB, problema (el
// monitor avisa ahí).
import { fechaHora, numero, porcentaje } from './fecha'

export type RangoServidor = '1h' | '24h' | '7d' | '30d' | '6m'
export const RANGOS: [RangoServidor, string][] = [['1h', 'Última hora'], ['24h', 'Últimas 24 horas'], ['7d', 'Últimos 7 días'], ['30d', 'Últimos 30 días'], ['6m', 'Últimos 6 meses']]

export interface Tarea {
  nombre: string; cadaMin: number; corriendo: boolean; ultimoInicio: string | null; ultimoOk: string | null; ultimoError: string | null
  error: string | null; duracionMs: number | null; nivel: 'ok' | 'error' | 'atrasada' | 'esperando'
}

export interface EstadoServidor {
  instante: string
  api: { uptimeSeg: number; rssMb: number; heapMb: number; node: string }
  host: { carga: number[]; cpus: number; cpuUsoPct: number | null; memTotalMb: number; memUsadaPct: number; discoTotalGb: number | null; discoUsadoPct: number | null }
  db: { ok: boolean; latenciaMs: number | null; tamanoMb: number | null; conexiones: number | null; version: string | null }
  sistema: {
    sslDias: number | null
    actualizaciones: { pendientes: number; seguridad: number; reinicio: boolean } | null
    ipsBloqueadas: number | null
    swap: { usadaMb: number; totalMb: number | null } | null
    backup: { ultimo: string | null; spaces: string | null; copias: number | null; mb: number | null; prueba: string | null; pruebaOk: boolean | null; pruebaOrigen: 'spaces' | 'local' | null } | null
    generado: string | null
    leido: boolean
    viejo: boolean
  }
  backup: { alDia: boolean; spacesAlDia: boolean; pruebaAlDia: boolean }
  colas: {
    medicion: { pendientes: number; reintentando: number; masVieja: string | null }
    facturas: { pendientes: number; atrasadas: number; rechazadas: number }
    bajas: { pendientes: number; conError: number }
  } | null
  tareas: Tarea[]
  peticiones: { peticiones: number; errores: number; latenciaP95Ms: number | null }
}

export interface PuntoServidor {
  t: string; cpuUsoPct: number | null; carga1: number; carga1Max: number; memUsadaPct: number; swapUsadaMb: number | null; discoUsadoPct: number | null
  apiRssMb: number; dbLatenciaMs: number | null; dbConexiones: number | null; dbTamanoMb: number | null; peticiones: number; errores: number
  latenciaP95Ms: number | null; latenciaP95PromMs: number | null; colaPendientes: number | null
}
export interface RutaLenta { ruta: string; pedidos: number; promedioMs: number; maxMs: number }
export interface DatosServidor { ahora: EstadoServidor; serie: PuntoServidor[]; lentas: RutaLenta[] }

export type Nivel = 'ok' | 'atencion' | 'problema'
export interface Semaforo { parte: string; nivel: Nivel; detalle: string }

const nivelPct = (v: number | null): Nivel => (v === null ? 'atencion' : v >= 95 ? 'problema' : v >= 85 ? 'atencion' : 'ok')
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

export function semaforos(e: EstadoServidor): Semaforo[] {
  const carga = e.host.carga[0] ?? 0
  const s = e.sistema
  const sinMonitor = !s.leido ? 'Sin datos del monitor del servidor' : null
  const swap = s.swap
  const c = e.colas
  const tareasMal = e.tareas.filter(t => t.nivel === 'error' || t.nivel === 'atrasada')
  const memNivel = nivelPct(e.host.memUsadaPct)
  return [
    { parte: 'Base de datos', nivel: !e.db.ok ? 'problema' : (e.db.latenciaMs ?? 0) > 200 ? 'atencion' : 'ok', detalle: e.db.ok ? `Responde en ${numero(e.db.latenciaMs)} ms` : 'No responde' },
    { parte: 'API', nivel: e.peticiones.errores > 0 ? 'atencion' : 'ok', detalle: `${plural(e.peticiones.peticiones, 'pedido', 'pedidos')} y ${plural(e.peticiones.errores, 'error', 'errores')} en el último minuto` },
    {
      parte: 'Memoria',
      nivel: swap && swap.usadaMb >= 1500 ? 'problema' : memNivel,
      detalle: `${porcentaje(e.host.memUsadaPct)} usada de ${numero(e.host.memTotalMb, 0)} MB${swap ? ` · swap ${numero(swap.usadaMb, 0)} MB${swap.totalMb ? ` de ${numero(swap.totalMb, 0)}` : ''}` : ''}`,
    },
    {
      parte: 'CPU',
      nivel: e.host.cpuUsoPct !== null ? nivelPct(e.host.cpuUsoPct) : carga > e.host.cpus * 2 ? 'problema' : carga > e.host.cpus ? 'atencion' : 'ok',
      detalle: `${e.host.cpuUsoPct !== null ? `${porcentaje(e.host.cpuUsoPct)} ocupada · ` : ''}carga ${numero(carga, 2)} con ${plural(e.host.cpus, 'núcleo', 'núcleos')}`,
    },
    { parte: 'Disco', nivel: nivelPct(e.host.discoUsadoPct), detalle: `${porcentaje(e.host.discoUsadoPct)} usado de ${numero(e.host.discoTotalGb, 0)} GB` },
    {
      parte: 'Backup diario',
      nivel: !s.backup ? 'atencion' : e.backup.alDia ? 'ok' : 'problema',
      detalle: sinMonitor ?? (!s.backup ? 'Sin datos del backup' : s.backup.ultimo
        ? `Último: ${fechaHora(s.backup.ultimo)} · ${plural(s.backup.copias ?? 0, 'copia', 'copias')}${s.backup.mb !== null ? `, ${numero(s.backup.mb, 0)} MB` : ''}`
        : 'Nunca se hizo'),
    },
    {
      parte: 'Copia en Spaces',
      nivel: !s.backup ? 'atencion' : e.backup.spacesAlDia ? 'ok' : 'problema',
      detalle: sinMonitor ?? (!s.backup ? 'Sin datos del backup' : s.backup.spaces
        ? `Última subida: ${fechaHora(s.backup.spaces)}${e.backup.spacesAlDia ? '' : ' (el último backup no se subió)'}`
        : 'Nunca se subió'),
    },
    {
      parte: 'Prueba de restauración',
      nivel: !s.backup ? 'atencion' : e.backup.pruebaAlDia ? 'ok' : s.backup.pruebaOk === false ? 'problema' : 'atencion',
      detalle: sinMonitor ?? (!s.backup?.prueba ? 'Todavía no se hizo (corre el 1.° de cada mes)'
        : `${s.backup.pruebaOk ? 'Bien' : 'Falló'} el ${fechaHora(s.backup.prueba)}, ${s.backup.pruebaOrigen === 'spaces' ? 'con la copia bajada de Spaces' : s.backup.pruebaOrigen === 'local' ? 'con la copia del servidor' : 'origen sin datos'} (se hace el 1.° de cada mes)`),
    },
    {
      parte: 'Certificado SSL',
      nivel: s.sslDias === null ? 'atencion' : s.sslDias < 7 ? 'problema' : s.sslDias < 20 ? 'atencion' : 'ok',
      detalle: sinMonitor ?? (s.sslDias === null ? 'No se pudo leer' : `Le ${s.sslDias === 1 ? 'queda 1 día' : `quedan ${s.sslDias} días`} (se renueva solo a los 30)`),
    },
    {
      parte: 'Actualizaciones',
      nivel: !s.actualizaciones ? 'atencion' : s.actualizaciones.seguridad > 0 || s.actualizaciones.reinicio ? 'atencion' : 'ok',
      detalle: sinMonitor ?? (!s.actualizaciones ? 'No se pudieron contar'
        : `${plural(s.actualizaciones.pendientes, 'pendiente', 'pendientes')} (${s.actualizaciones.seguridad} de seguridad)${s.actualizaciones.reinicio ? ' · reinicio pendiente (se hace solo a las 04:30)' : ''}`),
    },
    {
      parte: 'Monitor del servidor',
      nivel: !s.leido || s.viejo ? 'atencion' : 'ok',
      detalle: !s.leido ? 'No se puede leer su foto' : s.viejo ? `Sin novedades desde ${fechaHora(s.generado)} (corre cada 5 minutos)` : `Al día (${fechaHora(s.generado)})${s.ipsBloqueadas !== null ? ` · ${plural(s.ipsBloqueadas, 'IP bloqueada', 'IP bloqueadas')} por fail2ban` : ''}`,
    },
    {
      parte: 'Colas',
      nivel: !c ? 'atencion' : c.facturas.atrasadas > 0 || c.facturas.rechazadas > 0 || c.bajas.conError > 0 || c.medicion.reintentando > 0 ? 'atencion' : 'ok',
      detalle: !c ? 'Sin datos' : `Medición ${c.medicion.pendientes} · facturas ${c.facturas.pendientes} · bajas ${c.bajas.pendientes}`
        + `${c.medicion.reintentando ? ` · ${c.medicion.reintentando} de medición reintentando` : ''}${c.facturas.atrasadas ? ` · ${c.facturas.atrasadas} facturas atrasadas` : ''}`
        + `${c.facturas.rechazadas ? ` · ${c.facturas.rechazadas} rechazadas por ARCA` : ''}${c.bajas.conError ? ` · ${c.bajas.conError} bajas con error` : ''}`,
    },
    {
      parte: 'Tareas',
      nivel: tareasMal.some(t => t.nivel === 'error') ? 'problema' : tareasMal.length ? 'atencion' : 'ok',
      detalle: tareasMal.length ? tareasMal.map(t => `${t.nombre}: ${t.nivel === 'error' ? 'con error' : 'atrasada'}`).join(' · ') : `${plural(e.tareas.length, 'tarea', 'tareas')} al día`,
    },
  ]
}

export const TEXTO_TAREA: Record<Tarea['nivel'], string> = { ok: 'Al día', error: 'Con error', atrasada: 'Atrasada', esperando: 'Todavía no corrió' }
