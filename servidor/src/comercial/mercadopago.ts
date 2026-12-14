// Mercado Pago (copia de Ticketya, lib/mercadopago.ts, 08/12/2026): Suscripciones (preapproval) para la suscripción
// anual de Centinela con débito automático cada `frecuenciaMeses` meses (12). La referencia vigente de POST /preapproval
// acepta frequency_type "days" o "months" y no pone tope a frequency: la anual es frequency 12, frequency_type months.
// Sin preferencias: cada pedido de equipos es su propia suscripción (Mercado Pago no prorratea las anuales).
// Los avisos llegan por webhook firmado; nunca se confía en el cuerpo: se consulta el recurso.
// Todo POST lleva X-Idempotency-Key estable derivada del objeto (ESTANDARES E10): un reintento nunca cobra, crea ni
// devuelve dos veces. Los rechazos se traducen para el panel en comercial/erroresMP.ts.
// Los cambios de estado (PUT: cancelar, pausar, reanudar) también la llevan y se reintentan solos ante un corte o un
// 5xx (nunca ante un 4xx definitivo).
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { setTimeout as esperar } from 'node:timers/promises'

/**
 * Cancelada: la referencia vigente de /preapproval escribe "canceled" (y así se manda), pero la API real devuelve
 * "cancelled" (GET de producción, 04/12/2026). Al leer se aceptan las dos grafías, siempre con esta función.
 */
export const ESTADOS_CANCELADA: readonly string[] = ['canceled', 'cancelled']
export function esCancelada(status: string | null | undefined): boolean {
  return !!status && ESTADOS_CANCELADA.includes(status.trim().toLowerCase())
}

export interface SuscripcionMP {
  id: string
  /** pending, authorized, paused, cancelled (la doc dice canceled: comparar siempre con esCancelada) */
  status: string
  externalReference: string | null
  proximoCobro: string | null
  monto: number | null
}

/** Una suscripción pendiente de la cuenta de Mercado Pago, como la devuelve la búsqueda (lib/pendientesMP.ts). */
export interface PendienteMP {
  id: string
  status: string
  externalReference: string | null
  backUrl: string | null
  /** El reason: lo que ve el pagador en el checkout. */
  motivo: string | null
  /** date_created (ISO). */
  creada: string | null
  monto: number | null
}

/** Tope de la búsqueda de pendientes (40 páginas de 50): de sobra para una cuenta; lo que quede sale al día siguiente. */
export const TOPE_BUSQUEDA_PENDIENTES = 2000

export interface PagoAutorizadoMP {
  id: string
  preapprovalId: string
  /** approved / rejected / otro (en proceso) */
  estadoPago: string | null
  pagoId: string | null
  monto: number | null
}

export interface PagoMP {
  id: string
  /** approved, rejected, pending, refunded… */
  status: string
  externalReference: string | null
  monto: number | null
  moneda: string | null
}

export interface ClienteMP {
  /**
   * intento: lo que distingue un intento de contratar de otro (ver claveSuscripcion); el mismo pedido repetido (doble
   * toque, reintento) devuelve la misma suscripción en vez de crear otra.
   */
  crearSuscripcion(d: { referencia: string; email: string; monto: number; moneda: string; motivo: string; volverA: string; intento: string; frecuenciaMeses: number }): Promise<{ id: string; initPoint: string }>
  obtenerSuscripcion(id: string): Promise<SuscripcionMP>
  /**
   * Las suscripciones pendientes de la cuenta (GET /preapproval/search con status=pending, por páginas). Son de toda
   * la cuenta de Mercado Pago, no solo de esta app: quien las usa filtra (lib/pendientesMP.ts).
   */
  buscarPendientes(): Promise<PendienteMP[]>
  obtenerPagoAutorizado(id: string): Promise<PagoAutorizadoMP>
  /** Cambia el monto desde el próximo cobro (quitar un equipo de un pedido de varios); clave: la de idempotencia. */
  actualizarMonto(id: string, monto: number, moneda: string, clave: string): Promise<void>
  cancelar(id: string): Promise<void>
  /** Pausa el cobro (suspensión del superadmin); clave: la X-Idempotency-Key (claveCambioEstadoMP). */
  pausar(id: string, clave: string): Promise<void>
  /** Reanuda un cobro pausado (al reactivar). */
  reanudar(id: string, clave: string): Promise<void>
  obtenerPago(id: string): Promise<PagoMP>
  reembolsar(pagoId: string): Promise<void>
  /** La cuenta dueña del access token (sirve para comprobar que el token es válido). */
  cuenta(): Promise<{ id: string; email: string | null }>
}

export class ErrorMP extends Error {
  /** estado: el HTTP de Mercado Pago (0 si no respondió). */
  constructor(mensaje: string, public estado?: number) { super(mensaje) }
}

/** El texto del rechazo: el message de Mercado Pago o, si no viene, la descripción de la primera causa. */
function textoDelRechazo(datos: unknown): string {
  const d = (datos ?? {}) as { message?: unknown; error?: unknown; cause?: { description?: unknown }[] | { description?: unknown } }
  const causa = Array.isArray(d.cause) ? d.cause[0]?.description : d.cause?.description
  for (const v of [d.message, causa, d.error]) if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 300)
  return 'error'
}

/** Esperas entre reintentos (ms) ante un corte de red, un 429 o un 5xx de Mercado Pago. */
export const ESPERAS_REINTENTO_MP = [1_000, 3_000]

/** Si vale la pena reintentar: sin respuesta (estado 0), demasiados pedidos (429) o un error de Mercado Pago (5xx). */
export function errorTransitorioMP(err: unknown): boolean {
  if (!(err instanceof ErrorMP)) return false
  const e = err.estado ?? 0
  return e === 0 || e === 429 || e >= 500
}

export function crearClienteMP(accessToken: string, opciones: { esperasMs?: number[] } = {}): ClienteMP {
  const esperas = opciones.esperasMs ?? ESPERAS_REINTENTO_MP
  /** El mismo pedido otra vez tras cada espera, solo ante un error transitorio (con la misma clave de idempotencia). */
  async function conReintentos<T>(hacer: () => Promise<T>): Promise<T> {
    for (let i = 0; ; i++) {
      try {
        return await hacer()
      } catch (err) {
        if (i >= esperas.length || !errorTransitorioMP(err)) throw err
        await esperar(esperas[i]!)
      }
    }
  }
  /** PUT de cambio de estado de la suscripción, con reintentos y su clave de idempotencia. */
  async function cambiarEstado(id: string, status: string, clave: string): Promise<void> {
    await conReintentos(() => pedir('PUT', `/preapproval/${encodeURIComponent(id)}`, { status }, clave))
  }
  async function pedir<T>(metodo: string, ruta: string, cuerpo?: unknown, claveIdempotencia?: string): Promise<T> {
    let r: Response
    try {
      r = await fetch(`https://api.mercadopago.com${ruta}`, {
        method: metodo,
        headers: {
          Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json',
          // Todo POST la lleva (E10); en los reintegros Mercado Pago la exige (sin ella responde 400 "can't be null").
          ...(claveIdempotencia ? { 'X-Idempotency-Key': claveIdempotencia } : {}),
        },
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(15_000),
      })
    } catch (err) {
      // Sin respuesta (corte de red o más de 15 s): queda como un error de Mercado Pago, que el panel explica.
      throw new ErrorMP(`Mercado Pago sin respuesta: ${err instanceof Error ? err.message : String(err)}`, 0)
    }
    const datos = await r.json().catch(() => ({}))
    if (!r.ok) throw new ErrorMP(`Mercado Pago ${r.status}: ${textoDelRechazo(datos)}`, r.status)
    return datos as T
  }
  return {
    async crearSuscripcion(d) {
      // Sin start_date: Mercado Pago cobra el primer período al autorizar; el siguiente, frecuenciaMeses después.
      const cuerpo = {
        reason: d.motivo, external_reference: d.referencia, payer_email: d.email, back_url: d.volverA, status: 'pending',
        auto_recurring: { frequency: d.frecuenciaMeses, frequency_type: 'months', transaction_amount: d.monto, currency_id: d.moneda },
      }
      const r = await pedir<{ id: string; init_point: string }>('POST', '/preapproval', cuerpo, claveSuscripcion(d.referencia, d.intento, cuerpo))
      return { id: r.id, initPoint: r.init_point }
    },
    async obtenerSuscripcion(id) {
      const r = await pedir<{ id: string; status: string; external_reference?: string; next_payment_date?: string; auto_recurring?: { transaction_amount?: number } }>('GET', `/preapproval/${encodeURIComponent(id)}`)
      return { id: r.id, status: r.status, externalReference: r.external_reference ?? null, proximoCobro: r.next_payment_date ?? null, monto: r.auto_recurring?.transaction_amount ?? null }
    },
    async buscarPendientes() {
      type Resultado = { id: string; status: string; external_reference?: string | number | null; back_url?: string | null; reason?: string | null; date_created?: string | null; auto_recurring?: { transaction_amount?: number } }
      const todas: PendienteMP[] = []
      const limite = 50
      // Se juntan todas antes de devolver: si se cancelara mientras se pagina, el offset saltearía algunas.
      for (let offset = 0; offset < TOPE_BUSQUEDA_PENDIENTES; offset += limite) {
        const r = await conReintentos(() => pedir<{ paging?: { total?: number }; results?: Resultado[] }>('GET', `/preapproval/search?status=pending&offset=${offset}&limit=${limite}`))
        const pagina = r.results ?? []
        for (const p of pagina) {
          todas.push({
            id: p.id, status: p.status, externalReference: p.external_reference == null ? null : String(p.external_reference),
            backUrl: p.back_url ?? null, motivo: p.reason ?? null, creada: p.date_created ?? null, monto: p.auto_recurring?.transaction_amount ?? null,
          })
        }
        if (pagina.length < limite || offset + limite >= (r.paging?.total ?? 0)) break
      }
      return todas
    },
    async obtenerPagoAutorizado(id) {
      const r = await pedir<{ id: string | number; preapproval_id: string; transaction_amount?: number; payment?: { id?: string | number; status?: string } }>('GET', `/authorized_payments/${encodeURIComponent(id)}`)
      return {
        id: String(r.id), preapprovalId: r.preapproval_id, estadoPago: r.payment?.status ?? null, pagoId: r.payment?.id ? String(r.payment.id) : null,
        monto: typeof r.transaction_amount === 'number' ? r.transaction_amount : null,
      }
    },
    async actualizarMonto(id, monto, moneda, clave) {
      await conReintentos(() => pedir('PUT', `/preapproval/${encodeURIComponent(id)}`, { auto_recurring: { transaction_amount: monto, currency_id: moneda } }, clave))
    },
    async cancelar(id) {
      // Se manda la grafía documentada ("canceled"). Si Mercado Pago la rechazara (400), va la que devuelve su API
      // ("cancelled"), con la que se canceló en producción hasta el 04/12/2026. Cancelar es definitivo: clave fija.
      try {
        await cambiarEstado(id, 'canceled', claveCambioEstadoMP('cancelar', id))
      } catch (err) {
        if (!(err instanceof ErrorMP) || err.estado !== 400) throw err
        await cambiarEstado(id, 'cancelled', claveCambioEstadoMP('cancelar', id, 'cancelled'))
      }
    },
    async pausar(id, clave) {
      await cambiarEstado(id, 'paused', clave)
    },
    async reanudar(id, clave) {
      await cambiarEstado(id, 'authorized', clave)
    },
    async obtenerPago(id) {
      const r = await pedir<{ id: string | number; status: string; external_reference?: string; transaction_amount?: number; currency_id?: string }>('GET', `/v1/payments/${encodeURIComponent(id)}`)
      return { id: String(r.id), status: r.status, externalReference: r.external_reference ?? null, monto: r.transaction_amount ?? null, moneda: r.currency_id ?? null }
    },
    async reembolsar(pagoId) {
      // Clave fija por pago: si se reintenta (la baja automática reintenta sola), Mercado Pago no devuelve dos veces.
      await pedir('POST', `/v1/payments/${encodeURIComponent(pagoId)}/refunds`, {}, claveReembolso(pagoId))
    },
    async cuenta() {
      const r = await pedir<{ id: string | number; email?: string }>('GET', '/users/me')
      return { id: String(r.id), email: r.email ?? null }
    },
  }
}

/**
 * Firma de los webhooks de Mercado Pago: header x-signature "ts=…,v1=…" = HMAC-SHA256 (con la clave
 * secreta del webhook) de "id:<data.id>;request-id:<x-request-id>;ts:<ts>;".
 */
export function firmaWebhookValida(d: { firma: string | undefined; requestId: string | undefined; dataId: string | undefined; secreto: string }): boolean {
  if (!d.firma || !d.dataId) return false
  const partes = Object.fromEntries(d.firma.split(',').map(p => p.trim().split('=') as [string, string]))
  const ts = partes.ts
  const v1 = partes.v1
  if (!ts || !v1) return false
  const id = /^[a-z0-9]+$/i.test(d.dataId) ? d.dataId.toLowerCase() : d.dataId
  let manifiesto = `id:${id};`
  if (d.requestId) manifiesto += `request-id:${d.requestId};`
  manifiesto += `ts:${ts};`
  const esperado = createHmac('sha256', d.secreto).update(manifiesto).digest('hex')
  const a = Buffer.from(esperado)
  const b = Buffer.from(v1)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Clave de idempotencia de un cambio de estado de una suscripción (PUT /preapproval): la acción, la suscripción y lo
 * que distingue esta vez de otra (para pausar y reanudar, el instante de la suspensión en milisegundos). Un reintento
 * de la misma suspensión da la misma clave; otra suspensión de la misma organización, otra.
 */
export function claveCambioEstadoMP(accion: 'cancelar' | 'pausar' | 'reanudar', preapprovalId: string, vez?: string): string {
  return vez ? `${accion}-${preapprovalId}-${vez}` : `${accion}-${preapprovalId}`
}

/** Clave de idempotencia del reintegro de un pago: siempre la misma para el mismo pago (nunca dos devoluciones). */
export function claveReembolso(pagoId: string): string {
  return `reembolso-total-${pagoId}`
}

/**
 * Clave de idempotencia de una suscripción nueva: la referencia (el pedido) y una huella del intento y de lo que
 * se pide (monto, moneda, email, motivo). El mismo pedido repetido (doble toque, reintento) da la misma clave y Mercado
 * Pago devuelve la misma suscripción; otra cantidad de equipos, otro email o un intento nuevo (otro día, después de una
 * baja) dan otra. Hasta 61 caracteres con una referencia UUID.
 */
export function claveSuscripcion(referencia: string, intento: string, cuerpo: unknown): string {
  const huella = createHash('sha256').update(`${intento}
${JSON.stringify(cuerpo)}`).digest('hex').slice(0, 12)
  return `suscripcion-${referencia}-${huella}`
}

