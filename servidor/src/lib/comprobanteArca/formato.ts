// Formatos del comprobante. Sin Date ni Intl a propósito: las fechas de ARCA son días de calendario ("AAAAMMDD",
// ya en Buenos Aires: son lo que se informó en CbteFch) y no se convierten de zona; los importes llegan calculados
// por cada proyecto y acá solo se escriben con coma decimal, punto de miles y signo menos. Así el módulo pasa los
// guardianes de fechas de los cuatro proyectos sin excepciones.

/** Un importe tal como lo calculó el proyecto: número, texto con punto decimal ("1234.5") o un Decimal (toString). */
export type Importe = number | string | { toString(): string }

/** "AAAAMMDD" o "AAAA-MM-DD" → { a, m, d } validado (mes 1-12, día que exista en ese mes). Error si no es una fecha. */
export function partesFecha(fecha: string): { a: string; m: string; d: string } {
  const r = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(String(fecha ?? '').trim())
  if (!r) throw new Error(`Fecha inválida (se espera AAAAMMDD o AAAA-MM-DD): "${fecha}"`)
  const [, a, m, d] = r as unknown as [string, string, string, string]
  const anio = Number(a), mes = Number(m), dia = Number(d)
  const bisiesto = (anio % 4 === 0 && anio % 100 !== 0) || anio % 400 === 0
  const dias = [31, bisiesto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (mes < 1 || mes > 12 || dia < 1 || dia > dias[mes - 1]!) throw new Error(`Fecha inválida: "${fecha}"`)
  return { a, m, d }
}

/** "20261120" → "20/11/2026" (día de calendario de Buenos Aires, sin conversión de zona). */
export function fechaArgentina(fecha: string): string {
  const { a, m, d } = partesFecha(fecha)
  return `${d}/${m}/${a}`
}

/** "20261120" → "2026-11-20" (full-date de RFC 3339, el formato del campo "fecha" del QR). */
export function fechaIso(fecha: string): string {
  const { a, m, d } = partesFecha(fecha)
  return `${a}-${m}-${d}`
}

/** "20261120" → "20261120" (normaliza también "2026-11-20"): el formato de CbteFch. */
export function fechaCbte(fecha: string): string {
  const { a, m, d } = partesFecha(fecha)
  return `${a}${m}${d}`
}

/** Solo los dígitos de un CUIT/documento. */
export const soloDigitos = (v: string | number): string => String(v ?? '').replace(/\D/g, '')

/** "20322925124" → "20-32292512-4"; si no tiene 11 dígitos, los dígitos tal cual. */
export function formatearCuit(cuit: string | number): string {
  const d = soloDigitos(cuit)
  return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : d
}

/** Punto de venta (5 dígitos, como lo imprime ARCA) y número (8): "00006-00000012". */
export function numeroComprobante(puntoVenta: number, numero: number): string {
  return `${String(puntoVenta).padStart(5, '0')}-${String(numero).padStart(8, '0')}`
}

/**
 * Texto canónico de un importe con punto decimal y como mucho 2 decimales ("-1234.5" → "-1234.50"). No redondea:
 * si llega con más de 2 decimales es un error del proyecto (el importe tiene que ser el mismo que se informó).
 */
export function importeCanonico(valor: Importe): string {
  const texto = typeof valor === 'number' ? (Number.isFinite(valor) ? String(valor) : '') : String(valor ?? '').trim()
  // Un number chico puede venir en notación exponencial ("1e-7"): eso tampoco es un importe de 2 decimales.
  const r = /^(-)?(\d+)(?:\.(\d+))?$/.exec(texto)
  if (!r) throw new Error(`Importe inválido: "${texto}"`)
  const [, menos, enteros, decimales = ''] = r as unknown as [string, string | undefined, string, string | undefined]
  const dec = (decimales ?? '').replace(/0+$/, '')
  if (dec.length > 2) throw new Error(`El importe "${texto}" tiene más de 2 decimales: tiene que llegar redondeado como se informó a ARCA`)
  const ent = enteros.replace(/^0+(?=\d)/, '')
  const cero = /^0+$/.test(ent) && dec === ''
  return `${menos && !cero ? '-' : ''}${ent}.${dec.padEnd(2, '0')}`
}

/** El importe como número para el JSON del QR (12100.00 → 12100; 1210.50 → 1210.5). */
export function importeNumero(valor: Importe): number {
  return Number(importeCanonico(valor))
}

/**
 * "$ 1.234,50"; negativo "−$ 1.234,50" (signo menos U+2212 por defecto, ESTANDARES G3/E7). Con fuentes estándar de
 * PDF (Helvetica de pdfkit/jsPDF) el − no existe: pasar `menos: '-'` o limpiar el texto con el textoPdf del proyecto.
 */
export function formatearImporte(valor: Importe, opciones: { simbolo?: string; menos?: string } = {}): string {
  const simbolo = opciones.simbolo ?? '$'
  const canonico = importeCanonico(valor)
  const negativo = canonico.startsWith('-')
  const [ent, dec] = canonico.replace('-', '').split('.') as [string, string]
  const miles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `${negativo ? (opciones.menos ?? '−') : ''}${simbolo ? `${simbolo} ` : ''}${miles},${dec}`
}

/** Cotización con coma decimal y sin ceros de más ("1234.500000" → "1.234,5"); hasta 6 decimales. */
export function formatearCotizacion(valor: number | string): string {
  const texto = String(valor).trim()
  const r = /^(\d+)(?:\.(\d{1,6}))?$/.exec(texto)
  if (!r) throw new Error(`Cotización inválida: "${texto}"`)
  const ent = r[1]!.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  const dec = (r[2] ?? '').replace(/0+$/, '')
  return dec ? `${ent},${dec}` : ent
}
