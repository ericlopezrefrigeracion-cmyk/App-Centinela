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
