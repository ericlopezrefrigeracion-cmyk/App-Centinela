// CUIT / CUIL (copia de Ticketya, packages/shared/src/cuit.ts): 11 dígitos, el último es dígito verificador (módulo 11
// con pesos 5,4,3,2,7,6,5,4,3,2).

const PESOS = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]

/** Solo los dígitos ("20-32292512-4" → "20322925124"). */
export function normalizarCuit(valor: string): string {
  return valor.replace(/\D/g, '')
}

/** Dígito verificador que corresponde a los primeros 10 dígitos. */
export function digitoVerificadorCuit(primeros10: string): number {
  const suma = PESOS.reduce((t, peso, i) => t + peso * Number(primeros10[i]), 0)
  const resto = 11 - (suma % 11)
  if (resto === 11) return 0
  if (resto === 10) return 9
  return resto
}

/** CUIT válida: 11 dígitos, prefijo conocido y dígito verificador correcto. */
export function esCuitValida(valor: string): boolean {
  const cuit = normalizarCuit(valor)
  if (!/^\d{11}$/.test(cuit)) return false
  if (!['20', '23', '24', '25', '26', '27', '30', '33', '34'].includes(cuit.slice(0, 2))) return false
  return digitoVerificadorCuit(cuit.slice(0, 10)) === Number(cuit[10])
}

/** Condición frente al IVA del receptor (lo que elige el cliente en los datos de envío). */
export const CONDICIONES_RECEPTOR = ['RESPONSABLE_INSCRIPTO', 'MONOTRIBUTO', 'EXENTO', 'CONSUMIDOR_FINAL'] as const
export type CondicionIva = (typeof CONDICIONES_RECEPTOR)[number]
