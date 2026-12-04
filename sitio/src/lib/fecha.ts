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
