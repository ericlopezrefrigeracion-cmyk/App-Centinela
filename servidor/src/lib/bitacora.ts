// Registro de actividad (ESTANDARES.md D2): toda mutación del superadmin, ingresos, salidas e intentos fallidos.
// Nunca se guardan secretos en el detalle: solo qué cambió.
import type { Consultor, Db } from './db'

export interface EventoBitacora {
  usuarioId?: string | null
  accion: string
  entidad?: string
  entidadId?: string | null
  detalle?: unknown
  ip?: string | null
}

export async function registrarBitacora(db: Consultor, e: EventoBitacora): Promise<void> {
  await db.query(
    'INSERT INTO bitacora (usuario_id, accion, entidad, entidad_id, detalle, ip) VALUES ($1, $2, $3, $4, $5, $6)',
    [e.usuarioId ?? null, e.accion, e.entidad ?? null, e.entidadId ?? null, e.detalle === undefined ? null : JSON.stringify(e.detalle), e.ip ?? null],
  )
}

/** Retención por defecto (2 años) y el piso y el techo que pone la base (migración 013). */
export const RETENCION_BITACORA = { porDefecto: 730, minimo: 365, maximo: 3650 } as const

/** Borra lo más viejo que la retención (Configuración → Actividad; la misma función de la base que usa el trigger). Una vez por día. */
export async function limpiarBitacora(db: Db): Promise<number> {
  const c = await db.connect()
  try {
    await c.query('BEGIN')
    await c.query("SELECT set_config('centinela.limpiando_bitacora', 'si', true)")
    const r = await c.query('DELETE FROM bitacora WHERE en < now() - make_interval(days => bitacora_retencion_dias())')
    await c.query('COMMIT')
    return r.rowCount ?? 0
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    c.release()
  }
}
