// Cuenta de demostración de Centinela (Web-redes/docs/centinela-correo-landing-demo.md, punto 3): datos 100 %
// simulados para las demostraciones y capturas de los videos. Nunca toca la API de Telemet ni datos de clientes: la
// app de demostración (/demo, la misma app compilada con VITE_DEMO) le habla a rutas/demoTelemet.ts, que responde con
// la misma forma que api.telemet.com.ar usando lo que se calcula acá.
//
// No guarda mediciones: cada lectura sale de una cuenta determinística sobre el minuto (la misma hora da siempre la
// misma temperatura), así el historial es coherente entre pantallas y no hay nada que limpiar. Los equipos, sus
// rangos y su escenario son un parámetro editable (Configuración → Cuenta de demostración), no una lista en el código.
//
// Escenarios:
//   normal:         oscila suave alrededor del punto de ajuste, siempre en rango.
//   fuera_de_rango: igual que normal hasta `minutosEscenario` antes de ahora; desde ahí sube por encima de la máxima
//                   (puerta abierta o compresor que no da abasto) y sigue fuera: estado crítico y su alerta.
//   sin_conexion:   mide normal hasta `minutosEscenario` antes de ahora y después no manda más datos (se cortó el WiFi
//                   o la luz): desconectado y su alerta de desconexión.

export type Escenario = 'normal' | 'fuera_de_rango' | 'sin_conexion'
export const ESCENARIOS: Escenario[] = ['normal', 'fuera_de_rango', 'sin_conexion']

export interface EquipoDemo {
  id: string
  nombre: string
  descripcion: string
  ubicacion: string
  modelo: string
  minima: number
  maxima: number
  setPoint: number
  retardo: number
  escenario: Escenario
  /** Minutos antes de ahora en que empezó la salida de rango o el corte. */
  minutosEscenario: number
}

export interface ConfigDemo {
  mail: string
  nombre: string
  apellido: string
  telefono: string
  equipos: EquipoDemo[]
}

const MINUTO = 60_000
/** Minutos sin datos para que la app lo muestre desconectado (src/lib/equipos.ts: MINUTOS_DESCONEXION). */
export const MINUTOS_PARA_DESCONEXION = 15
/** Grados por minuto que sube una cámara fuera de rango (hasta un techo de 6 °C sobre la máxima). */
const SUBIDA_POR_MINUTO = 0.12

/** Ruido determinístico en [-1, 1] para un minuto y un equipo (siempre el mismo para la misma entrada). */
export function ruido(minuto: number, semilla: number): number {
  let h = (Math.imul(minuto ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(semilla + 1, 0xc2b2ae35)) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0
  h = (h ^ (h >>> 16)) >>> 0
  return (h / 0xffffffff) * 2 - 1
}

function semillaDe(id: string): number {
  let s = 0
  for (const c of id) s = (s * 31 + c.charCodeAt(0)) >>> 0
  return s
}

/** Redondeo a una décima (lo que muestra la app). */
const decima = (n: number) => Math.round(n * 10) / 10

/** Minuto (en ms, redondeado) en que arrancó el escenario. */
export function inicioEscenario(e: EquipoDemo, ahoraMs: number): number {
  return Math.floor(ahoraMs / MINUTO) * MINUTO - e.minutosEscenario * MINUTO
}

/**
 * Temperatura simulada en un minuto, o null si el equipo no midió (corte de conexión). Normal: punto de ajuste más un
 * ciclo de compresor de 40 minutos de ±25 % del margen al borde más cercano, más ruido chico; nunca toca el borde.
 */
export function temperaturaEn(e: EquipoDemo, ms: number, ahoraMs: number): number | null {
  const inicio = inicioEscenario(e, ahoraMs)
  if (e.escenario === 'sin_conexion' && ms >= inicio) return null
  const minuto = Math.floor(ms / MINUTO)
  const margen = Math.max(0.2, Math.min(e.setPoint - e.minima, e.maxima - e.setPoint))
  const ciclo = Math.sin((2 * Math.PI * minuto) / 40) * margen * 0.25
  const normal = e.setPoint + ciclo + ruido(minuto, semillaDe(e.id)) * margen * 0.1
  if (e.escenario === 'fuera_de_rango' && ms >= inicio) {
    const subida = ((ms - inicio) / MINUTO) * SUBIDA_POR_MINUTO
    return decima(Math.min(normal + subida, e.maxima + 6))
  }
  return decima(normal)
}

/** RSSI simulado (dBm): buena señal estable con un poco de ruido. */
export function rssiEn(e: EquipoDemo, ms: number): number {
  return Math.round(-58 + ruido(Math.floor(ms / MINUTO), semillaDe(e.id) + 7) * 6)
}

export interface Lectura { id: number; equipo_id: string; temp: number; rssi: number; fecha: string }

/** Lecturas minuto a minuto entre dos instantes (sin las que no hubo por el corte). */
export function lecturas(e: EquipoDemo, desdeMs: number, hastaMs: number, ahoraMs: number, iso: (ms: number) => string): Lectura[] {
  const out: Lectura[] = []
  const tope = Math.min(hastaMs, ahoraMs)
  for (let t = Math.ceil(desdeMs / MINUTO) * MINUTO; t <= tope; t += MINUTO) {
    const temp = temperaturaEn(e, t, ahoraMs)
    if (temp !== null) out.push({ id: t / MINUTO, equipo_id: e.id, temp, rssi: rssiEn(e, t), fecha: iso(t) })
  }
  return out
}

/** Momento de la última lectura (para "Act. hace…" y el estado desconectado). */
export function ultimaLecturaMs(e: EquipoDemo, ahoraMs: number): number {
  const minutoActual = Math.floor(ahoraMs / MINUTO) * MINUTO
  return e.escenario === 'sin_conexion' ? inicioEscenario(e, ahoraMs) - MINUTO : minutoActual
}

/** Estado de temperatura como lo manda la API de Telemet: normal, atencion o critico. */
export function estadoTemp(temp: number | null, e: EquipoDemo): 'normal' | 'atencion' | 'critico' {
  if (temp === null) return 'normal'
  if (temp > e.maxima || temp < e.minima) return 'critico'
  const margen = (e.maxima - e.minima) * 0.1
  return temp > e.maxima - margen || temp < e.minima + margen ? 'atencion' : 'normal'
}

export interface AlertaDemo { id: number; equipo_id: string; fecha: string; tipo: 'temperatura' | 'desconexion'; valor: number | null; mensaje: string }

/**
 * Id estable de una alerta simulada: sale del equipo y del tipo, no de la hora. El escenario se cuenta desde ahora (la
 * alerta se corre un minuto por minuto), así que un id hecho con su minuto cambiaba cada minuto y la alerta marcada como
 * leída volvía a aparecer sin leer. Cada equipo tiene a lo sumo una alerta de cada tipo, así que equipo + tipo la
 * identifica. Entero positivo (como los de Telemet), menor que 2^33.
 */
export function idAlerta(equipoId: string, tipo: AlertaDemo['tipo']): number {
  return semillaDe(equipoId) * 2 + (tipo === 'desconexion' ? 2 : 1)
}

/** Las alertas de cada escenario: la salida de rango (pasado el retardo) y la desconexión (a los 15 minutos). */
export function alertas(equipos: EquipoDemo[], ahoraMs: number, iso: (ms: number) => string): AlertaDemo[] {
  const out: AlertaDemo[] = []
  for (const e of equipos) {
    const inicio = inicioEscenario(e, ahoraMs)
    if (e.escenario === 'fuera_de_rango') {
      // Primer minuto por encima de la máxima, más el retardo configurado.
      let cruce = inicio
      while (cruce <= ahoraMs && (temperaturaEn(e, cruce, ahoraMs) ?? -Infinity) <= e.maxima) cruce += MINUTO
      const enAlerta = cruce + e.retardo * MINUTO
      if (enAlerta <= ahoraMs) {
        const valor = temperaturaEn(e, enAlerta, ahoraMs)
        out.push({ id: idAlerta(e.id, 'temperatura'), equipo_id: e.id, fecha: iso(enAlerta), tipo: 'temperatura', valor,
          mensaje: `Temperatura fuera de rango: ${String(valor).replace('.', ',')} °C (máxima ${String(e.maxima).replace('.', ',')} °C)` })
      }
    }
    if (e.escenario === 'sin_conexion') {
      const enAlerta = inicio + MINUTOS_PARA_DESCONEXION * MINUTO
      if (enAlerta <= ahoraMs) out.push({ id: idAlerta(e.id, 'desconexion'), equipo_id: e.id, fecha: iso(enAlerta), tipo: 'desconexion', valor: null, mensaje: 'El equipo dejó de mandar datos' })
    }
  }
  return out.sort((a, b) => b.fecha.localeCompare(a.fecha))
}

export interface Agrupado { periodo: string; temp_promedio: number; temp_min: number; temp_max: number; cantidad: number }

/** Promedio, mínima y máxima por hora (como GET /app/datos/:id/historico?agrupacion=hora). */
export function historicoPorHora(e: EquipoDemo, desdeMs: number, hastaMs: number, ahoraMs: number, iso: (ms: number) => string): Agrupado[] {
  const HORA = 60 * MINUTO
  const out: Agrupado[] = []
  for (let h = Math.floor(desdeMs / HORA) * HORA; h <= Math.min(hastaMs, ahoraMs); h += HORA) {
    const ls = lecturas(e, Math.max(h, desdeMs), Math.min(h + HORA - MINUTO, hastaMs), ahoraMs, iso)
    if (!ls.length) continue
    const temps = ls.map(l => l.temp)
    out.push({ periodo: iso(h), temp_promedio: decima(temps.reduce((s, t) => s + t, 0) / temps.length), temp_min: Math.min(...temps), temp_max: Math.max(...temps), cantidad: ls.length })
  }
  return out
}
