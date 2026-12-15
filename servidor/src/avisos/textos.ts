// Los textos de cada alerta de Telemet (tabla 4.3 del informe de Telemet, docs/pedido-telemet.md) y las plantillas de
// WhatsApp que salen de ellos. Reglas de Meta para que una plantilla quede como UTILITY (memoria de plantillas,
// 03/12/2026): una por evento con datos concretos (equipo, temperatura, hora), nunca empezar ni terminar con una
// variable, variables nunca pegadas y al menos 2x+1 palabras fijas por x variables, sin promociones. Las horas van en
// hora de Buenos Aires y los números con coma decimal (lib/fecha.ts). El email lleva el mismo texto.
import { formatearDecimal, formatearDuracion, formatearMomento, instanteDeISO, msEntre } from '../lib/fecha'

export const TIPOS_ALERTA = [
  'temperatura_alta', 'temperatura_baja', 'temperatura_critica', 'normalizada',
  'sin_conexion', 'reconectado', 'sensor_sin_lectura', 'sensor_normalizado',
] as const
export type TipoAlerta = (typeof TIPOS_ALERTA)[number]
export const esTipoAlerta = (t: string): t is TipoAlerta => (TIPOS_ALERTA as readonly string[]).includes(t)

/** La apertura de cada episodio y el aviso que lo cierra (el mismo `inicio` en los dos, informe de Telemet). */
export const CIERRE_DE: Partial<Record<TipoAlerta, TipoAlerta>> = {
  temperatura_alta: 'normalizada', temperatura_baja: 'normalizada', temperatura_critica: 'normalizada',
  sin_conexion: 'reconectado', sensor_sin_lectura: 'sensor_normalizado',
}

export interface Plantilla {
  /** El tipo de alerta, o "confirmacion" (el opt-in al cargar el número). */
  clave: TipoAlerta | 'confirmacion'
  /** Nombre en Meta (minúsculas y _); la versión va en el nombre: una plantilla enviada no se edita, se hace otra. */
  nombre: string
  cuerpo: string
  /** Ejemplos de cada variable (los pide la Content API y los ve Meta al revisarla). */
  ejemplos: Record<string, string>
}

export const PLANTILLAS: Plantilla[] = [
  {
    clave: 'temperatura_alta', nombre: 'centinela_temperatura_alta_v1',
    cuerpo: '⚠️ Alerta de temperatura alta en {{1}}: marca {{2}}, por encima del máximo de {{3}}, desde el {{4}}. Revisá el equipo cuanto antes.',
    ejemplos: { 1: 'Cámara de frío 1', 2: '9,4 °C', 3: '8 °C', 4: '13/12/2026 a las 15:00' },
  },
  {
    clave: 'temperatura_baja', nombre: 'centinela_temperatura_baja_v1',
    cuerpo: '⚠️ Alerta de temperatura baja en {{1}}: marca {{2}}, por debajo del mínimo de {{3}}, desde el {{4}}. Revisá el equipo cuanto antes.',
    ejemplos: { 1: 'Cámara de frío 1', 2: '0,5 °C', 3: '2 °C', 4: '13/12/2026 a las 15:00' },
  },
  {
    clave: 'temperatura_critica', nombre: 'centinela_temperatura_critica_v1',
    cuerpo: '🚨 Temperatura crítica en {{1}}: marca {{2}} y sigue fuera de rango desde el {{3}}. Revisalo ya.',
    ejemplos: { 1: 'Cámara de frío 1', 2: '11,2 °C', 3: '13/12/2026 a las 15:00' },
  },
  {
    clave: 'normalizada', nombre: 'centinela_temperatura_normalizada_v1',
    cuerpo: '✅ La temperatura de {{1}} volvió al rango: marca {{2}}. Estuvo fuera de rango {{3}}, desde el {{4}}. No hace falta que hagas nada.',
    ejemplos: { 1: 'Cámara de frío 1', 2: '6,8 °C', 3: '45 minutos', 4: '13/12/2026 a las 15:00' },
  },
  {
    clave: 'sin_conexion', nombre: 'centinela_sin_conexion_v1',
    cuerpo: '📡 Sin conexión con {{1}} desde el {{2}}: no está mandando lecturas. Revisá la luz y el wifi del equipo.',
    ejemplos: { 1: 'Cámara de frío 1', 2: '13/12/2026 a las 15:00' },
  },
  {
    clave: 'reconectado', nombre: 'centinela_reconectado_v1',
    cuerpo: '✅ Se recuperó la conexión con {{1}}: estuvo sin conexión {{2}}, desde el {{3}}. Ya está mandando lecturas otra vez.',
    ejemplos: { 1: 'Cámara de frío 1', 2: '2 horas y 5 minutos', 3: '13/12/2026 a las 15:00' },
  },
  {
    clave: 'sensor_sin_lectura', nombre: 'centinela_sensor_sin_lectura_v1',
    cuerpo: '⚠️ El sensor de {{1}} no está midiendo desde el {{2}}. Revisá el cable del sensor.',
    ejemplos: { 1: 'Cámara de frío 1', 2: '13/12/2026 a las 15:00' },
  },
  {
    clave: 'sensor_normalizado', nombre: 'centinela_sensor_normalizado_v1',
    cuerpo: '✅ El sensor de {{1}} volvió a medir: estuvo sin lecturas {{2}}, desde el {{3}}. No hace falta que hagas nada.',
    ejemplos: { 1: 'Cámara de frío 1', 2: '20 minutos', 3: '13/12/2026 a las 15:00' },
  },
  {
    clave: 'confirmacion', nombre: 'centinela_confirmacion_numero_v1',
    cuerpo: 'Centinela: este número va a recibir por WhatsApp las alertas del equipo {{1}} (temperatura, conexión y sensor). Si no lo pediste, respondé BAJA y no te escribimos más.',
    ejemplos: { 1: 'Cámara de frío 1' },
  },
]

export const plantillaDe = (clave: string) => PLANTILLAS.find(p => p.clave === clave) ?? null

/** El texto de una plantilla con sus variables puestas. */
export function completar(cuerpo: string, variables: Record<string, string>): string {
  return cuerpo.replace(/\{\{(\d+)\}\}/g, (_, n: string) => variables[n] ?? '')
}

/** Un valor de variable: una línea, sin espacios de más y sin las llaves de las variables (Meta no acepta saltos). */
export function valorVariable(v: string, max = 60): string {
  const limpio = v.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim()
  return limpio.length > max ? `${limpio.slice(0, max - 1)}…` : limpio
}

export interface DatosAlerta {
  tipo: string
  nombre_equipo: string | null
  serie?: string | null
  valor: number | null
  minimo: number | null
  maximo: number | null
  inicio: string | null
  fin: string | null
}

export interface MensajeAlerta { asunto: string; texto: string; variables: Record<string, string> }

/** El nombre que se muestra: el del equipo o, si no tiene, su serie. */
export function nombreDeEquipo(d: { nombre_equipo: string | null; serie?: string | null }): string {
  return valorVariable(d.nombre_equipo || (d.serie ? `el equipo ${d.serie}` : 'tu equipo'))
}

const grados = (n: number | null, sinDato: string) => (n === null ? sinDato : `${formatearDecimal(n)} °C`)

/**
 * El aviso de una alerta: asunto del email, texto (el mismo del WhatsApp) y las variables de la plantilla. null si el
 * tipo no se conoce (el receptor lo deja en la bitácora). `ocurrido` es el respaldo de inicio y fin.
 */
export function mensajeAlerta(d: DatosAlerta, ocurrido: Date): MensajeAlerta | null {
  if (!esTipoAlerta(d.tipo)) return null
  const nombre = nombreDeEquipo(d)
  const inicio = d.inicio ? instanteDeISO(d.inicio) : ocurrido
  const fin = d.fin ? instanteDeISO(d.fin) : ocurrido
  const desde = formatearMomento(inicio)
  // Duración = fin − inicio (informe de Telemet); sin inicio no se sabe.
  const duracion = d.inicio ? formatearDuracion(msEntre(inicio, fin)) : 'un rato'
  const valor = grados(d.valor, 'sin dato')
  let variables: Record<string, string>
  let asunto: string
  switch (d.tipo) {
    case 'temperatura_alta':
      variables = { 1: nombre, 2: valor, 3: grados(d.maximo, 'lo configurado'), 4: desde }
      asunto = `Temperatura alta en ${nombre}`
      break
    case 'temperatura_baja':
      variables = { 1: nombre, 2: valor, 3: grados(d.minimo, 'lo configurado'), 4: desde }
      asunto = `Temperatura baja en ${nombre}`
      break
    case 'temperatura_critica':
      variables = { 1: nombre, 2: valor, 3: desde }
      asunto = `Temperatura crítica en ${nombre}`
      break
    case 'normalizada':
      variables = { 1: nombre, 2: valor, 3: duracion, 4: desde }
      asunto = `${nombre}: la temperatura volvió al rango`
      break
    case 'sin_conexion':
      variables = { 1: nombre, 2: desde }
      asunto = `Sin conexión con ${nombre}`
      break
    case 'reconectado':
      variables = { 1: nombre, 2: duracion, 3: desde }
      asunto = `${nombre} volvió a conectarse`
      break
    case 'sensor_sin_lectura':
      variables = { 1: nombre, 2: desde }
      asunto = `El sensor de ${nombre} no está midiendo`
      break
    case 'sensor_normalizado':
      variables = { 1: nombre, 2: duracion, 3: desde }
      asunto = `El sensor de ${nombre} volvió a medir`
      break
  }
  return { asunto, texto: completar(plantillaDe(d.tipo)!.cuerpo, variables), variables }
}
