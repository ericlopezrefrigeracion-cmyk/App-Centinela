// Única utilidad de fechas del panel (ESTANDARES.md E7): todo en hora de Buenos Aires, 24 h. Lo vigila el guardián.
const formato = new Intl.DateTimeFormat('es-AR', {
  timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
const hora = new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** "03/12/2026 14:05" de un instante ISO (o "—"). */
export function fechaHora(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : formato.format(d)
}

/** "14:05" de ahora (para "Act. HH:MM"). */
export function horaActual(): string {
  return hora.format(new Date())
}

/** "08/12/2026" de una fecha de calendario "2026-12-08" (o "—"); sin pasar por la zona horaria. */
export function fechaCalendario(fecha: string | null | undefined): string {
  const m = fecha ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha) : null
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '—'
}

const pesosFormato = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })

/** "$ 252.000" o "$ 1.234,5" (pesos, punto de miles y coma decimal). Única utilidad de montos del panel y de la suscripción. */
export function pesos(monto: number | null | undefined): string {
  if (monto === null || monto === undefined || !Number.isFinite(monto)) return '—'
  const t = pesosFormato.format(Math.abs(monto))
  return `${monto < 0 ? '−' : ''}$ ${t}`
}

/** "08/12/2026 14:05" de ahora (pie de los PDF). */
export function fechaHoraAhora(): string {
  return formato.format(new Date())
}
