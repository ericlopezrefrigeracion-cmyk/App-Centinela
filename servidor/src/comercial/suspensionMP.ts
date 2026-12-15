// Suspensión del superadmin y Mercado Pago (ESTANDARES E10, copia de Ticketya lib/suspensionMP.ts; desde el 15/12/2026
// por equipo): suspender a un cliente pausa la suscripción de cada equipo suyo que puede cobrar ("paused": cobro
// discontinuado temporalmente), suspender un equipo pausa solo la suya, y reactivar la reanuda ("authorized"). La baja
// cancela (comercial/bajas.ts).
//
// Primero se guarda lo local y después se habla con Mercado Pago: si falla, la suscripción queda con el cambio pendiente
// (mp_pendiente), a la vista en la ficha con el error explicado y un botón Reintentar, y se reintenta solo cada 10
// minutos (INTENTOS_AUTOMATICOS veces; al agotarlos, email al superadmin). Nunca un estado distinto en silencio.
// Antes de cambiar nada se consulta el estado real: solo se pausa una autorizada y solo se reanuda una pausada.
import type { Contexto } from '../contexto'
import { registrarBitacora } from '../lib/bitacora'
import { filas, una } from '../lib/db'
import { ahora, formatearFechaHora, isoDeInstante } from '../lib/fecha'
import { exigirMP } from './cuentaMP'
import { avisarSuperadmin } from './emails'
import { explicarErrorMP } from './erroresMP'
import { claveCambioEstadoMP, esCancelada } from './mercadopago'

export type AccionMP = 'pausar' | 'reanudar'

/** Reintentos solos (cada 10 minutos) de un cambio pendiente; después solo a mano, con aviso al superadmin. */
export const INTENTOS_AUTOMATICOS = 6

/** Clave de idempotencia de pausar o reanudar por una suspensión: estable ante reintentos, distinta en cada suspensión. */
export function claveSuspension(accion: AccionMP, preapprovalId: string, suspendidaEn: Date): string {
  return claveCambioEstadoMP(accion, preapprovalId, String(suspendidaEn.getTime()))
}

interface FilaSuscripcionMP {
  id: string; cliente_id: string; preapproval_id: string | null; estado: string
  mp_pendiente: AccionMP | null; mp_pendiente_clave: string | null; mp_pendiente_error: string | null; mp_pendiente_intentos: number
  mp_pendiente_desde: Date | null; mp_pausada_en: Date | null
}

export interface ResultadoSincronizacion {
  resultado: 'hecho' | 'sin_cambio' | 'error' | 'nada_pendiente'
  accion?: AccionMP
  estadoMP?: string
  error?: string
}

/**
 * Hace en Mercado Pago el cambio pendiente de la suscripción de un equipo. Nunca tira: si falla, lo deja anotado con el error y suma un
 * intento. superadminId: el que suspendió, reactivó o tocó Reintentar (null: automático).
 */
export async function sincronizarMP(ctx: Contexto, suscripcionId: string, o: { superadminId?: string | null; ip?: string | null } = {}): Promise<ResultadoSincronizacion> {
  const p = await una<FilaSuscripcionMP>(ctx.db, 'SELECT * FROM suscripciones WHERE id = $1', [suscripcionId])
  if (!p?.mp_pendiente || !p.preapproval_id) return { resultado: 'nada_pendiente' }
  const accion = p.mp_pendiente
  const clave = p.mp_pendiente_clave ?? claveSuspension(accion, p.preapproval_id, p.mp_pendiente_desde ?? ahora())
  const base = { usuarioId: o.superadminId ?? null, entidad: 'suscripcion', entidadId: p.id, ip: o.ip ?? null }
  try {
    const mp = await exigirMP(ctx)
    const s = await mp.obtenerSuscripcion(p.preapproval_id)
    let hecho = false
    if (accion === 'pausar' && s.status === 'authorized') { await mp.pausar(p.preapproval_id, clave); hecho = true }
    else if (accion === 'reanudar' && s.status === 'paused') { await mp.reanudar(p.preapproval_id, clave); hecho = true }
    const pausada = accion === 'pausar' && (hecho || s.status === 'paused')
    // Solo si el pendiente sigue siendo este (una reactivación en el medio lo cambia: no se pisa).
    const r = await ctx.db.query(
      `UPDATE suscripciones SET mp_pendiente = NULL, mp_pendiente_clave = NULL, mp_pendiente_error = NULL, mp_pendiente_intentos = 0, mp_pendiente_desde = NULL,
         mp_pausada_en = CASE WHEN $3 THEN COALESCE(mp_pausada_en, now()) ELSE NULL END
       WHERE id = $1 AND mp_pendiente = $2 AND mp_pendiente_clave IS NOT DISTINCT FROM $4`,
      [p.id, accion, pausada, p.mp_pendiente_clave])
    if (r.rowCount) {
      await registrarBitacora(ctx.db, {
        ...base, accion: hecho ? (accion === 'pausar' ? 'mp_suscripcion_pausada' : 'mp_suscripcion_reanudada') : 'mp_suscripcion_sin_cambio',
        detalle: { accion, preapprovalId: p.preapproval_id, estadoMP: esCancelada(s.status) ? 'cancelada' : s.status, clave },
      })
    }
    return { resultado: hecho ? 'hecho' : 'sin_cambio', accion, estadoMP: s.status }
  } catch (err) {
    const mensaje = (err instanceof Error ? err.message : String(err)).slice(0, 500)
    ctx.log.warn({ err, suscripcionId: p.id, accion }, 'No se pudo sincronizar la suspensión con Mercado Pago')
    const intentos = p.mp_pendiente_intentos + 1
    await ctx.db.query('UPDATE suscripciones SET mp_pendiente_error = $3, mp_pendiente_intentos = $4 WHERE id = $1 AND mp_pendiente = $2',
      [p.id, accion, mensaje, intentos])
    await registrarBitacora(ctx.db, { ...base, accion: 'mp_sincronizacion_fallida', detalle: { accion, preapprovalId: p.preapproval_id, error: mensaje, intentos } })
    if (!o.superadminId && intentos === INTENTOS_AUTOMATICOS) {
      await avisarSuperadmin(ctx, {
        asunto: `Centinela: Mercado Pago no se pudo ${accion === 'pausar' ? 'pausar' : 'reanudar'}`,
        titulo: `Mercado Pago sin ${accion === 'pausar' ? 'pausar' : 'reanudar'}`,
        texto: `La suscripción de un equipo ${accion === 'pausar' ? `suspendido el ${formatearFechaHora(p.mp_pendiente_desde ?? ahora())} puede seguir cobrándose` : 'reactivado sigue con la suscripción pausada'}: se intentó ${intentos} veces y falla. ${explicarErrorMP(mensaje)}\n\nRevisalo y tocá "Reintentar con Mercado Pago" en la ficha del cliente.`,
        boton: { texto: 'Abrir la ficha', ruta: `/admin/clientes/${p.cliente_id}` },
      })
    }
    return { resultado: 'error', accion, error: explicarErrorMP(mensaje) }
  }
}

/** Reintento automático (cada 10 minutos) de los cambios pendientes que fallaron menos de INTENTOS_AUTOMATICOS veces. */
export async function reintentarSincronizacionesMP(ctx: Contexto): Promise<number> {
  const pendientes = await filas<{ id: string }>(ctx.db,
    'SELECT id FROM suscripciones WHERE mp_pendiente IS NOT NULL AND mp_pendiente_intentos < $1 ORDER BY mp_pendiente_desde LIMIT 50', [INTENTOS_AUTOMATICOS])
  let hechos = 0
  for (const p of pendientes) if (['hecho', 'sin_cambio'].includes((await sincronizarMP(ctx, p.id)).resultado)) hechos++
  return hechos
}

/** Para el panel: el cambio pendiente con el error en palabras (null si está todo sincronizado). */
export function pendienteParaPanel(p: Pick<FilaSuscripcionMP, 'mp_pendiente' | 'mp_pendiente_error' | 'mp_pendiente_intentos' | 'mp_pendiente_desde'>) {
  if (!p.mp_pendiente) return null
  return {
    accion: p.mp_pendiente, error: p.mp_pendiente_error ? explicarErrorMP(p.mp_pendiente_error) : null,
    intentos: p.mp_pendiente_intentos, desde: p.mp_pendiente_desde ? isoDeInstante(p.mp_pendiente_desde) : null,
  }
}
