// Ciclo de vida de las suscripciones de Mercado Pago creadas por Centinela (ESTANDARES E10, punto 6; copia de Ticketya,
// lib/pendientesMP.ts, adaptada a "un equipo = una suscripción" desde el 15/12/2026). La suscripción de un equipo se
// crea "pending" cuando el cliente toca Pagar y queda así si no termina el checkout (la referencia no dice que venza
// sola). Se cancelan desde acá:
//   1. al borrar la cuenta (eliminarCliente, comercial/bajas.ts), junto con cualquier otra que pueda cobrar;
//   2. al iniciar un pedido nuevo, las pendientes de los equipos sin pagar de pedidos anteriores (comercial/pedidos.ts);
//   3. una vez por día, un barrido de las pendientes de la cuenta de Mercado Pago que son de Centinela y quedaron
//      huérfanas (sin equipo vivo), reemplazadas (el equipo tiene otra) o con más de diasCancelarPendienteMP días. El
//      mismo barrido deja abandonados los pedidos cuyo checkout nunca se llegó a crear en ese plazo (Mercado Pago no
//      respondió al pedir: no tienen nada en Mercado Pago).
// Nunca se cancela una autorizada ni una pausada por estas reglas: antes se consulta el estado real y solo se sigue si
// es "pending". Todo lo cancelado queda en la bitácora (mp_pendiente_cancelada con el motivo).
import type { Contexto } from '../contexto'
import { registrarBitacora } from '../lib/bitacora'
import { filas } from '../lib/db'
import { ahora, instanteDeISO } from '../lib/fecha'
import { leerParametro } from '../lib/parametros'
import { clienteMP, exigirMP } from './cuentaMP'
import { ErrorMP, esCancelada, type ClienteMP, type PendienteMP } from './mercadopago'

/** Una pendiente más nueva que esto no se toca nunca (un checkout en curso, o recién creada y todavía sin anotar). */
export const MARGEN_PENDIENTE_MS = 60 * 60_000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function instanteOMs(iso: string | null): number {
  if (!iso) return NaN
  try { return instanteDeISO(iso).getTime() } catch { return NaN }
}

export const esPendiente = (status: string | null | undefined) => status?.trim().toLowerCase() === 'pending'

/** De Centinela: external_reference es el id de la suscripción de un equipo (UUID) y vuelve a /suscripcion de este dominio. */
export function esDeLaApp(p: Pick<PendienteMP, 'externalReference' | 'backUrl'>, appUrl: string): boolean {
  if (!p.externalReference || !UUID.test(p.externalReference) || !p.backUrl) return false
  return p.backUrl.startsWith(`${appUrl.replace(/\/+$/, '')}/suscripcion`)
}

export type MotivoPendiente = 'sin_cuenta' | 'reemplazada' | 'vencida'

/** El equipo (su suscripción) al que apunta una pendiente: si existe (con su cliente vivo) y qué preapproval tiene anotado. */
export interface EquipoDePendiente { existe: boolean; preapprovalId: string | null }

/**
 * El criterio del barrido: por qué se cancela una pendiente, o null si no se toca. Solo "pending", solo de Centinela,
 * nunca una de menos de MARGEN_PENDIENTE_MS (ni una sin fecha). dias <= 0 apaga solo la regla de vencida.
 */
export function motivoParaCancelar(p: PendienteMP, d: { appUrl: string; ahora: Date; dias: number; equipo: EquipoDePendiente | null }): MotivoPendiente | null {
  if (!esPendiente(p.status) || !esDeLaApp(p, d.appUrl)) return null
  const creada = instanteOMs(p.creada)
  if (!Number.isFinite(creada)) return null
  const edad = d.ahora.getTime() - creada
  if (edad < MARGEN_PENDIENTE_MS) return null
  if (!d.equipo?.existe) return 'sin_cuenta'
  if (d.equipo.preapprovalId !== p.id) return 'reemplazada'
  if (d.dias > 0 && edad > d.dias * 24 * 60 * 60_000) return 'vencida'
  return null
}

export type ResultadoCancelacionMP = 'cancelada' | 'ya_cancelada' | 'no_existe' | 'no_pendiente'

/**
 * Cancela una suscripción en Mercado Pago mirando antes su estado real. soloPendiente: solo si está "pending". Si la
 * cancelación falla pero Mercado Pago ya la tiene cancelada (un intento anterior que se cortó), se da por hecha.
 */
export async function cancelarPreapprovalMP(mp: ClienteMP, id: string, o: {
  soloPendiente: boolean
  antesDeCancelar?: (estadoMP: string) => Promise<void>
}): Promise<{ resultado: ResultadoCancelacionMP; estadoMP: string | null }> {
  let estado: string
  try {
    estado = (await mp.obtenerSuscripcion(id)).status
  } catch (err) {
    if (err instanceof ErrorMP && err.estado === 404) return { resultado: 'no_existe', estadoMP: null }
    throw err
  }
  if (esCancelada(estado)) return { resultado: 'ya_cancelada', estadoMP: estado }
  if (o.soloPendiente && !esPendiente(estado)) return { resultado: 'no_pendiente', estadoMP: estado }
  await o.antesDeCancelar?.(estado)
  try {
    await mp.cancelar(id)
  } catch (err) {
    const despues = await mp.obtenerSuscripcion(id).catch(() => null)
    if (!esCancelada(despues?.status)) throw err
  }
  return { resultado: 'cancelada', estadoMP: estado }
}

export type MotivoCancelacion = MotivoPendiente | 'cuenta_eliminada' | 'baja' | 'arrepentimiento'

/**
 * La función compartida: cancela una suscripción de Centinela en Mercado Pago, la deja en la bitácora y, si era una
 * pendiente anotada en un equipo, la desvincula (el equipo queda "abandonada"). Tira si Mercado Pago falla.
 */
export async function cancelarSuscripcionMP(ctx: Contexto, d: {
  preapprovalId: string; suscripcionId: string | null; motivo: MotivoCancelacion; soloPendiente: boolean; usuarioId?: string | null; ip?: string | null
}): Promise<ResultadoCancelacionMP> {
  const mp = await exigirMP(ctx)
  // Una pendiente se desvincula de su equipo ANTES de cancelarla: así el aviso de Mercado Pago de la cancelación no la
  // encuentra como la suscripción del equipo. Si la cancelación falla, se vuelve a vincular.
  let desvinculados: string[] = []
  const r = await cancelarPreapprovalMP(mp, d.preapprovalId, {
    soloPendiente: d.soloPendiente,
    antesDeCancelar: async estado => {
      if (!esPendiente(estado)) return
      desvinculados = (await filas<{ id: string }>(ctx.db,
        `UPDATE suscripciones SET preapproval_id = NULL, init_point = NULL,
           estado = CASE WHEN estado = 'pendiente_pago' THEN 'abandonada' ELSE estado END,
           cancelado_en = CASE WHEN estado = 'pendiente_pago' THEN now() ELSE cancelado_en END,
           cancelado_motivo = CASE WHEN estado = 'pendiente_pago' THEN $2 ELSE cancelado_motivo END
         WHERE preapproval_id = $1 RETURNING id`,
        [d.preapprovalId, d.motivo])).map(f => f.id)
    },
  }).catch(async (err: unknown) => {
    if (desvinculados.length) {
      await ctx.db.query(
        `UPDATE suscripciones SET preapproval_id = $2, estado = CASE WHEN estado = 'abandonada' THEN 'pendiente_pago' ELSE estado END,
           cancelado_en = CASE WHEN estado = 'abandonada' THEN NULL ELSE cancelado_en END, cancelado_motivo = CASE WHEN estado = 'abandonada' THEN NULL ELSE cancelado_motivo END
         WHERE id = ANY($1::uuid[]) AND preapproval_id IS NULL`,
        [desvinculados, d.preapprovalId]).catch(() => undefined)
    }
    throw err
  })
  if (r.resultado !== 'cancelada') return r.resultado
  const pendiente = esPendiente(r.estadoMP)
  await registrarBitacora(ctx.db, {
    usuarioId: d.usuarioId ?? null, accion: pendiente ? 'mp_pendiente_cancelada' : 'mp_suscripcion_cancelada', entidad: 'suscripcion',
    entidadId: d.suscripcionId && UUID.test(d.suscripcionId) ? d.suscripcionId : null, ip: d.ip ?? null,
    detalle: { preapprovalId: d.preapprovalId, motivo: d.motivo, estadoMP: r.estadoMP },
  })
  return 'cancelada'
}

export interface CandidataPendiente { id: string; motivo: MotivoPendiente; suscripcionId: string | null; creada: string | null; razon: string | null; monto: number | null }

export interface ResultadoBarrido {
  revisadas: number
  candidatas: CandidataPendiente[]
  canceladas: number
  sinCambio: number
  /** Pedidos cuyo checkout nunca se llegó a crear (sin nada en Mercado Pago) y pasaron el plazo. */
  abandonadosSinCheckout: number
  errores: { id: string; error: string }[]
}

/**
 * El barrido diario (y el comando de consola cancelarPendientesMP.js). aplicar=false solo lista. Una que falla no
 * frena al resto: queda para el día siguiente.
 */
export async function barrerPendientesMP(ctx: Contexto, o: { aplicar: boolean }): Promise<ResultadoBarrido> {
  const r: ResultadoBarrido = { revisadas: 0, candidatas: [], canceladas: 0, sinCambio: 0, abandonadosSinCheckout: 0, errores: [] }
  const { diasCancelarPendienteMP } = await leerParametro(ctx.db, 'comercial')
  if (o.aplicar) r.abandonadosSinCheckout = await abandonarSinCheckout(ctx, diasCancelarPendienteMP)
  const mp = await clienteMP(ctx)
  if (!mp) return r
  let pendientes: PendienteMP[]
  try {
    pendientes = await mp.buscarPendientes()
  } catch (err) {
    r.errores.push({ id: 'busqueda', error: (err instanceof Error ? err.message : String(err)).slice(0, 300) })
    return r
  }
  r.revisadas = pendientes.length
  const deLaApp = pendientes.filter(p => esPendiente(p.status) && esDeLaApp(p, ctx.config.APP_URL))
  const ids = [...new Set(deLaApp.map(p => p.externalReference!))]
  const equipos = new Map<string, EquipoDePendiente>()
  if (ids.length) {
    const vivos = await filas<{ id: string; preapproval_id: string | null }>(ctx.db,
      'SELECT s.id, s.preapproval_id FROM suscripciones s JOIN clientes c ON c.id = s.cliente_id WHERE s.id = ANY($1::uuid[]) AND c.eliminado_en IS NULL', [ids])
    for (const s of vivos) equipos.set(s.id, { existe: true, preapprovalId: s.preapproval_id })
  }
  const instante = ahora()
  for (const p of deLaApp) {
    const motivo = motivoParaCancelar(p, { appUrl: ctx.config.APP_URL, ahora: instante, dias: diasCancelarPendienteMP, equipo: equipos.get(p.externalReference!) ?? null })
    if (motivo) r.candidatas.push({ id: p.id, motivo, suscripcionId: p.externalReference, creada: p.creada, razon: p.motivo, monto: p.monto })
  }
  if (!o.aplicar) return r
  for (const c of r.candidatas) {
    try {
      const hecho = await cancelarSuscripcionMP(ctx, { preapprovalId: c.id, suscripcionId: c.suscripcionId, motivo: c.motivo, soloPendiente: true })
      if (hecho === 'cancelada') r.canceladas++
      else r.sinCambio++
    } catch (err) {
      r.errores.push({ id: c.id, error: (err instanceof Error ? err.message : String(err)).slice(0, 300) })
      ctx.log.warn({ err, preapprovalId: c.id }, 'No se pudo cancelar una suscripción pendiente de Mercado Pago')
    }
  }
  return r
}

/**
 * Los pedidos cuyo checkout nunca se llegó a crear (Mercado Pago no respondió: no hay nada en Mercado Pago) y
 * pasaron diasCancelarPendienteMP días: quedan abandonados, con bitácora. dias <= 0 apaga la regla.
 */
export async function abandonarSinCheckout(ctx: Contexto, dias: number): Promise<number> {
  if (dias <= 0) return 0
  const r = await filas<{ id: string }>(ctx.db,
    `UPDATE suscripciones SET estado = 'abandonada', cancelado_en = now(), cancelado_motivo = 'vencida'
     WHERE estado = 'pendiente_pago' AND preapproval_id IS NULL AND creado_en < now() - make_interval(days => $1) RETURNING id`, [dias])
  for (const s of r) await registrarBitacora(ctx.db, { accion: 'suscripcion_abandonada', entidad: 'suscripcion', entidadId: s.id, detalle: { motivo: 'vencida', sinCheckout: true } })
  return r.length
}
