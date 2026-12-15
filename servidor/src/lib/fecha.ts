// Única utilidad de fecha y hora del servidor (ESTANDARES.md E7). Todo se muestra en hora de Buenos Aires; los
// instantes se guardan en UTC (timestamptz). Ningún otro archivo usa `new Date(`, `Date.now(`, `toLocale*` ni
// `Intl.` por su cuenta: lo vigila test/guardian.test.ts.

export const ZONA_HORARIA = 'America/Argentina/Buenos_Aires'

/** El instante actual. Único punto de entrada al reloj (los tests lo controlan con vi.setSystemTime). */
export function ahora(): Date {
  return new Date(Date.now())
}

/** Milisegundos del instante actual (para la cola de AltoqueAds, que trabaja en ms). */
export function ahoraMs(): number {
  return Date.now()
}

export interface Duracion { dias?: number; horas?: number; minutos?: number; segundos?: number }

export function sumarTiempo(desde: Date, d: Duracion): Date {
  const ms = ((((d.dias ?? 0) * 24 + (d.horas ?? 0)) * 60 + (d.minutos ?? 0)) * 60 + (d.segundos ?? 0)) * 1000
  return new Date(desde.getTime() + ms)
}

export function desdeAhora(d: Duracion): Date {
  return sumarTiempo(ahora(), d)
}

export function msEntre(desde: Date, hasta: Date): number {
  return hasta.getTime() - desde.getTime()
}

/** ISO 8601 en UTC (para guardar o mandar por la red). */
export function isoDeInstante(instante: Date): string {
  return instante.toISOString()
}

/** ms → ISO 8601 en UTC (lo usa el cliente AltoqueAds en vez de armar fechas por su cuenta). */
export function isoDeMs(ms: number): string {
  return new Date(ms).toISOString()
}

/** Instante a partir de un ISO 8601 con zona. */
export function instanteDeISO(iso: string): Date {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) throw new Error(`Instante inválido: ${iso}`)
  return d
}

const formato = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA_HORARIA, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

/** "03/12/2026 14:05" en hora de Buenos Aires (24 h). */
export function formatearFechaHora(instante: Date): string {
  const p = Object.fromEntries(formato.formatToParts(instante).map(x => [x.type, x.value]))
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`
}

/** Sello para los logs: "2026-12-03 14:05" en Buenos Aires. */
export function selloBsAs(instante: Date = ahora()): string {
  const p = Object.fromEntries(formato.formatToParts(instante).map(x => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`
}

// ─── Fechas de calendario ("AAAA-MM-DD", en Buenos Aires) y montos, para lo comercial (08/12/2026) ─────────────
// Las fechas de calendario (próximo cobro, año sin cargo, fecha de una factura) se guardan como texto "AAAA-MM-DD":
// la base no tiene otro tipo de columna de fecha que timestamptz (E7).

const FECHA = /^(\d{4})-(\d{2})-(\d{2})$/

/** La fecha de calendario de un instante en Buenos Aires ("2026-12-08"). */
export function fechaBsAs(instante: Date = ahora()): string {
  const p = Object.fromEntries(formato.formatToParts(instante).map(x => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}`
}

/** Hoy en Buenos Aires. */
export function hoyBsAs(): string {
  return fechaBsAs(ahora())
}

/** Verifica una fecha de calendario (existe de verdad: nada de 31 de febrero). */
export function esFechaValida(fecha: string): boolean {
  const m = FECHA.exec(fecha)
  if (!m) return false
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3])
}

/** Suma días a una fecha de calendario (negativo resta). */
export function sumarDiasFecha(fecha: string, dias: number): string {
  const m = FECHA.exec(fecha)
  if (!m) throw new Error(`Fecha inválida: ${fecha}`)
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + dias))
  return d.toISOString().slice(0, 10)
}

/**
 * Suma meses a una fecha de calendario; si el día no existe en el mes de llegada, queda el último del mes
 * (31/01 + 1 mes = 28/02 o 29/02).
 */
export function sumarMesesFecha(fecha: string, meses: number): string {
  const m = FECHA.exec(fecha)
  if (!m) throw new Error(`Fecha inválida: ${fecha}`)
  const anio = Number(m[1])
  const mes = Number(m[2]) - 1 + meses
  const ultimo = new Date(Date.UTC(anio, mes + 1, 0)).getUTCDate()
  const d = new Date(Date.UTC(anio, mes, Math.min(Number(m[3]), ultimo)))
  return d.toISOString().slice(0, 10)
}

/** El instante en que empieza una fecha de calendario en Buenos Aires (UTC-3 todo el año, sin horario de verano). */
export function inicioDelDiaBsAs(fecha: string): Date {
  if (!FECHA.test(fecha)) throw new Error(`Fecha inválida: ${fecha}`)
  return new Date(`${fecha}T00:00:00-03:00`)
}

/** "08/12/2026" de "2026-12-08" (o "—"). */
export function formatearFecha(fecha: string | null | undefined): string {
  const m = fecha ? FECHA.exec(fecha) : null
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '—'
}

/** "$ 252.000" o "$ 1.234,50" (pesos, punto de miles, coma decimal y signo menos; decimales solo si hay centavos). */
export function formatearPesos(monto: number): string {
  const centavos = Math.round(Math.abs(monto) * 100)
  const enteros = String(Math.floor(centavos / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  const resto = centavos % 100
  return `${monto < 0 ? '−' : ''}$ ${enteros}${resto ? `,${String(resto).padStart(2, '0')}` : ''}`
}

// ─── Para los avisos de las alertas (15/12/2026): temperatura, momento y duración en palabras ────────────────────

/** "9,4" o "−18" (un decimal como mucho, coma decimal y signo menos; sin ",0"). */
export function formatearDecimal(n: number): string {
  const r = Math.round(Math.abs(n) * 10) / 10
  const t = (Number.isInteger(r) ? String(r) : r.toFixed(1)).replace('.', ',')
  return `${n < 0 && r !== 0 ? '−' : ''}${t}`
}

/** "15/12/2026 a las 14:05" en hora de Buenos Aires. */
export function formatearMomento(instante: Date): string {
  const [dia, hora] = formatearFechaHora(instante).split(' ')
  return `${dia} a las ${hora}`
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

/** Una duración en palabras: "menos de un minuto", "45 minutos", "2 horas y 5 minutos", "3 días y 1 hora". */
export function formatearDuracion(ms: number): string {
  const minutos = Math.round(Math.max(0, ms) / 60_000)
  if (minutos < 1) return 'menos de un minuto'
  if (minutos < 60) return plural(minutos, 'minuto', 'minutos')
  const horas = Math.floor(minutos / 60)
  if (horas < 24) {
    const resto = minutos % 60
    return plural(horas, 'hora', 'horas') + (resto ? ` y ${plural(resto, 'minuto', 'minutos')}` : '')
  }
  const dias = Math.floor(horas / 24)
  const restoHoras = horas % 24
  return plural(dias, 'día', 'días') + (restoHoras ? ` y ${plural(restoHoras, 'hora', 'horas')}` : '')
}
