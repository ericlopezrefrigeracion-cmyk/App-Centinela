// Registro de actividad (ESTANDARES.md D2): toda mutación del superadmin, ingresos, salidas e intentos fallidos.
// Nunca se guardan secretos en el detalle: solo qué cambió.
import type { Consultor, Db } from './db'
import { isoDeInstante } from './fecha'
import { avisar } from './novedades'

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
  // La Bitácora abierta se entera al instante (ESTANDARES D12).
  avisar('bitacora')
}

/** Retención por defecto (2 años) y el piso y el techo que pone la base (migración 013). */
export const RETENCION_BITACORA = { porDefecto: 730, minimo: 365, maximo: 3650 } as const

/** Borra lo más viejo que la retención (Parámetros → Bitácora; la misma función de la base que usa el trigger). Una vez por día. */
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

/** Filtros de la pantalla Bitácora (D2). */
export interface FiltroBitacora {
  /** Instantes ya calculados (inicio del día "desde" y del día siguiente a "hasta", en hora de Buenos Aires). */
  desde?: Date | null
  hasta?: Date | null
  /** 'accesos' = ingresos, salidas e intentos fallidos; un nombre de acción = solo esa; vacío = todo. */
  accion?: string | null
  /** Texto que aparece en el detalle, la entidad, la IP o el email (sin distinguir mayúsculas). */
  buscar?: string | null
  /** Para "Ver más": las filas con id menor que este. */
  antesDe?: number | null
  limite?: number
}

/** Las acciones de acceso: lo que muestra el filtro "Ingresos, salidas e intentos fallidos". */
export const ACCIONES_ACCESO = [
  'ingreso', 'ingreso_fallido', '2fa_fallido', 'alta_2fa', 'salida', 'cambio_contrasena', 'recuperacion_pedida', 'autenticador_restablecido',
] as const

export interface FilaBitacoraPanel {
  id: string; en: string; accion: string; usuario: string | null; entidad: string | null; entidadId: string | null; detalle: unknown; ip: string | null
}

/** Escapa los comodines de LIKE para buscar el texto tal cual. */
export function patronLike(texto: string): string {
  return `%${texto.replace(/[\\%_]/g, m => `\\${m}`)}%`
}

/**
 * La bitácora filtrada, de la más nueva a la más vieja, de a `limite` (100 por defecto, máximo 200), con el id para
 * pedir las siguientes ("Ver más") y la cantidad de cada acción (para el filtro). Solo lee: la tabla es inmutable.
 */
export async function leerBitacora(db: Consultor, f: FiltroBitacora) {
  const limite = Math.min(Math.max(f.limite ?? 100, 1), 200)
  const condiciones: string[] = []
  const valores: unknown[] = []
  const valor = (v: unknown) => { valores.push(v); return `$${valores.length}` }
  if (f.accion === 'accesos') condiciones.push(`b.accion = ANY(${valor([...ACCIONES_ACCESO])})`)
  else if (f.accion) condiciones.push(`b.accion = ${valor(f.accion)}`)
  if (f.desde) condiciones.push(`b.en >= ${valor(f.desde)}`)
  if (f.hasta) condiciones.push(`b.en < ${valor(f.hasta)}`)
  if (f.buscar) {
    const p = valor(patronLike(f.buscar))
    condiciones.push(`(b.detalle::text ILIKE ${p} OR b.entidad ILIKE ${p} OR b.entidad_id ILIKE ${p} OR b.ip ILIKE ${p} OR u.email ILIKE ${p})`)
  }
  if (f.antesDe) condiciones.push(`b.id < ${valor(f.antesDe)}`)
  const donde = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : ''
  const [r, acciones] = await Promise.all([
    db.query<{ id: string; en: Date; accion: string; email: string | null; entidad: string | null; entidad_id: string | null; detalle: unknown; ip: string | null }>(
      `SELECT b.id, b.en, b.accion, u.email, b.entidad, b.entidad_id, b.detalle, b.ip
         FROM bitacora b LEFT JOIN usuarios u ON u.id = b.usuario_id
         ${donde} ORDER BY b.id DESC LIMIT ${limite + 1}`, valores),
    db.query<{ accion: string; cantidad: string }>('SELECT accion, count(*) AS cantidad FROM bitacora GROUP BY accion ORDER BY accion'),
  ])
  const pagina = r.rows.slice(0, limite)
  return {
    filas: pagina.map((b): FilaBitacoraPanel => ({
      id: String(b.id), en: isoDeInstante(b.en), accion: b.accion, usuario: b.email, entidad: b.entidad, entidadId: b.entidad_id, detalle: b.detalle, ip: b.ip,
    })),
    siguiente: r.rows.length > limite ? Number(pagina.at(-1)!.id) : null,
    acciones: acciones.rows.map(a => ({ accion: a.accion, cantidad: Number(a.cantidad) })),
  }
}
