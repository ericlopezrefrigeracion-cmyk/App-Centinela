// Cortes por tiempo en SQL (ESTANDARES.md E7, punto 3): toda agrupación por minuto, hora o día de Buenos Aires pasa por
// acá. La base está en UTC; el tramo se arma en hora de Buenos Aires y vuelve a ser un instante (timestamptz), así un
// día arranca a las 00:00 de Buenos Aires y no a las 21:00.
import { ZONA_HORARIA } from './fecha'

/** Tramos permitidos (lista cerrada: el texto va dentro del SQL). */
export const TRAMOS = ['1 minute', '5 minutes', '1 hour', '6 hours', '1 day'] as const
export type Tramo = (typeof TRAMOS)[number]

/** Expresión SQL con el comienzo del tramo de `columna` (timestamptz), en hora de Buenos Aires. */
export function tramoBsAs(columna: string, tramo: Tramo): string {
  if (!(TRAMOS as readonly string[]).includes(tramo)) throw new Error(`Tramo inválido: ${tramo}`)
  if (!/^[a-z_][a-z0-9_.]*$/.test(columna)) throw new Error(`Columna inválida: ${columna}`)
  return `(date_bin('${tramo}'::interval, ${columna} AT TIME ZONE '${ZONA_HORARIA}', timestamp '2000-01-01') AT TIME ZONE '${ZONA_HORARIA}')`
}
