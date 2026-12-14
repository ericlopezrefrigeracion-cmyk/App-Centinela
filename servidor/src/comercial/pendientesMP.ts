// Ciclo de vida de las suscripciones de Mercado Pago creadas por Centinela (ESTANDARES E10, punto 6; copia de Ticketya,
// lib/pendientesMP.ts, adaptada a "un pedido = una suscripción"). Una suscripción se crea "pending" al iniciar un pedido
// y queda así si el cliente no termina el checkout (la referencia no dice que venza sola). Se cancelan desde acá:
//   1. al borrar la cuenta (eliminarCliente, comercial/bajas.ts), junto con cualquier otra que pueda cobrar;
//   2. al iniciar un pedido nuevo, la pendiente del pedido anterior sin pagar del mismo cliente (comercial/pedidos.ts);
//   3. una vez por día, un barrido de las pendientes de la cuenta de Mercado Pago que son de Centinela y quedaron
//      huérfanas (sin pedido vivo), reemplazadas (el pedido tiene otra) o con más de diasCancelarPendienteMP días.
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

/** De Centinela: external_reference es el id de un pedido (UUID) y vuelve a /suscripcion de este dominio. */
export function esDeLaApp(p: Pick<PendienteMP, 'externalReference' | 'backUrl'>, appUrl: string): boolean {
  if (!p.externalReference || !UUID.test(p.externalReference) || !p.backUrl) return false
  return p.backUrl.startsWith(`${appUrl.replace(/\/+$/, '')}/suscripcion`)
}

export type MotivoPendiente = 'sin_cuenta' | 'reemplazada' | 'vencida'

/** El pedido al que apunta una pendiente: si existe (con su cliente vivo) y qué suscripción tiene anotada. */
export interface PedidoDePendiente { existe: boolean; preapprovalId: string | null }

/**
 * El criterio del barrido: por qué se cancela una pendiente, o null si no se toca. Solo "pending", solo de Centinela,
 * nunca una de menos de MARGEN_PENDIENTE_MS (ni una sin fecha). dias <= 0 apaga solo la regla de vencida.
 */
export function motivoParaCancelar(p: PendienteMP, d: { appUrl: string; ahora: Date; dias: number; pedido: PedidoDePendiente | null }): MotivoPendiente | null {
  if (!esPendiente(p.status) || !esDeLaApp(p, d.appUrl)) return null
  const creada = instanteOMs(p.creada)
  if (!Number.isFinite(creada)) return null
  const edad = d.ahora.getTime() - creada
  if (edad < MARGEN_PENDIENTE_MS) return null
  if (!d.pedido?.existe) return 'sin_cuenta'
  if (d.pedido.preapprovalId !== p.id) return 'reemplazada'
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
 * pendiente anotada en un pedido, la desvincula (el pedido queda "abandonado"). Tira si Mercado Pago falla.
 */
export async function cancelarSuscripcionMP(ctx: Contexto, d: {
  preapprovalId: string; pedidoId: string | null; motivo: MotivoCancelacion; soloPendiente: boolean; usuarioId?: string | null; ip?: string | null
}): Promise<ResultadoCancelacionMP> {
  const mp = await exigirMP(ctx)
  // Una pendiente se desvincula de su pedido ANTES de cancelarla: así el aviso de Mercado Pago de la cancelación no la
  // encuentra como la suscripción del pedido. Si la cancelación falla, se vuelve a vincular.
  let desvinculados: string[] = []
  const r = await cancelarPreapprovalMP(mp, d.preapprovalId, {
    soloPendiente: d.soloPendiente,
    antesDeCancelar: async estado => {
      if (!esPendiente(estado)) return
      desvinculados = (await filas<{ id: string }>(ctx.db,
        "UPDATE pedidos SET preapproval_id = NULL, estado = CASE WHEN estado = 'pendiente_pago' THEN 'abandonado' ELSE estado END WHERE preapproval_id = $1 RETURNING id",
        [d.preapprovalId])).map(f => f.id)
    },
  }).catch(async (err: unknown) => {
    if (desvinculados.length) {
      await ctx.db.query("UPDATE pedidos SET preapproval_id = $2, estado = CASE WHEN estado = 'abandonado' THEN 'pendiente_pago' ELSE estado END WHERE id = ANY($1::uuid[]) AND preapproval_id IS NULL",
        [desvinculados, d.preapprovalId]).catch(() => undefined)
    }
    throw err
  })
  if (r.resultado !== 'cancelada') return r.resultado
  const pendiente = esPendiente(r.estadoMP)
  await registrarBitacora(ctx.db, {
    usuarioId: d.usuarioId ?? null, accion: pendiente ? 'mp_pendiente_cancelada' : 'mp_suscripcion_cancelada', entidad: 'pedido',
    entidadId: d.pedidoId && UUID.test(d.pedidoId) ? d.pedidoId : null, ip: d.ip ?? null,
    detalle: { preapprovalId: d.preapprovalId, motivo: d.motivo, estadoMP: r.estadoMP },
  })
  return 'cancelada'
}

export interface CandidataPendiente { id: string; motivo: MotivoPendiente; pedidoId: string | null; creada: string | null; razon: string | null; monto: number | null }

export interface ResultadoBarrido {
  revisadas: number
  candidatas: CandidataPendiente[]
  canceladas: number
  sinCambio: number
  errores: { id: string; error: string }[]
}

/**
 * El barrido diario (y el comando de consola cancelarPendientesMP.js). aplicar=false solo lista. Una que falla no
 * frena al resto: queda para el día siguiente.
 */
export async function barrerPendientesMP(ctx: Contexto, o: { aplicar: boolean }): Promise<ResultadoBarrido> {
  const r: ResultadoBarrido = { revisadas: 0, candidatas: [], canceladas: 0, sinCambio: 0, errores: [] }
  const mp = await clienteMP(ctx)
  if (!mp) return r
  const { diasCancelarPendienteMP } = await leerParametro(ctx.db, 'comercial')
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
  const pedidos = new Map<string, PedidoDePendiente>()
  if (ids.length) {
    const vivos = await filas<{ id: string; preapproval_id: string | null }>(ctx.db,
      'SELECT p.id, p.preapproval_id FROM pedidos p JOIN clientes c ON c.id = p.cliente_id WHERE p.id = ANY($1::uuid[]) AND c.eliminado_en IS NULL', [ids])
    for (const p of vivos) pedidos.set(p.id, { existe: true, preapprovalId: p.preapproval_id })
  }
  const instante = ahora()
  for (const p of deLaApp) {
    const motivo = motivoParaCancelar(p, { appUrl: ctx.config.APP_URL, ahora: instante, dias: diasCancelarPendienteMP, pedido: pedidos.get(p.externalReference!) ?? null })
    if (motivo) r.candidatas.push({ id: p.id, motivo, pedidoId: p.externalReference, creada: p.creada, razon: p.motivo, monto: p.monto })
  }
  if (!o.aplicar) return r
  for (const c of r.candidatas) {
    try {
      const hecho = await cancelarSuscripcionMP(ctx, { preapprovalId: c.id, pedidoId: c.pedidoId, motivo: c.motivo, soloPendiente: true })
      if (hecho === 'cancelada') r.canceladas++
      else r.sinCambio++
    } catch (err) {
      r.errores.push({ id: c.id, error: (err instanceof Error ? err.message : String(err)).slice(0, 300) })
      ctx.log.warn({ err, preapprovalId: c.id }, 'No se pudo cancelar una suscripción pendiente de Mercado Pago')
    }
  }
  return r
}
