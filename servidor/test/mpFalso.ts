// Mercado Pago falso para los tests (copia adaptada de Ticketya, test/mpFalso.ts): guarda suscripciones y pagos en
// memoria. Nunca se cobra de verdad: ningún test habla con Mercado Pago.
import { randomUUID } from 'node:crypto'
import { ErrorMP, type ClienteMP, type PagoAutorizadoMP, type PagoMP, type SuscripcionMP } from '../src/comercial/mercadopago'

type Operacion = 'obtenerSuscripcion' | 'pausar' | 'reanudar' | 'cancelar' | 'reembolsar'

export function crearMPFalso() {
  const suscripciones = new Map<string, SuscripcionMP & { monto: number; email: string; backUrl: string | null; motivo: string | null; creada: string | null; frecuenciaMeses: number }>()
  const autorizados = new Map<string, PagoAutorizadoMP>()
  const pagos = new Map<string, PagoMP>()
  const reembolsos: string[] = []
  const cambios: { id: string; status: string; clave: string }[] = []
  const fallas = new Map<Operacion, ErrorMP[]>()
  const fallar = (op: Operacion) => { const e = fallas.get(op)?.shift(); if (e) throw e }
  const cliente: ClienteMP = {
    async crearSuscripcion(d) {
      const id = `pre-${randomUUID()}`
      suscripciones.set(id, {
        id, status: 'pending', externalReference: d.referencia, proximoCobro: null, monto: d.monto, email: d.email,
        backUrl: d.volverA, motivo: d.motivo, creada: new Date().toISOString(), frecuenciaMeses: d.frecuenciaMeses,
      })
      return { id, initPoint: `https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=${id}` }
    },
    async obtenerSuscripcion(id) { fallar('obtenerSuscripcion'); const s = suscripciones.get(id); if (!s) throw new ErrorMP('Mercado Pago 404', 404); return { ...s } },
    async buscarPendientes() {
      return [...suscripciones.values()].filter(s => s.status === 'pending')
        .map(s => ({ id: s.id, status: s.status, externalReference: s.externalReference, backUrl: s.backUrl, motivo: s.motivo, creada: s.creada, monto: s.monto }))
    },
    async obtenerPagoAutorizado(id) { const p = autorizados.get(id); if (!p) throw new ErrorMP('Mercado Pago 404', 404); return p },
    async actualizarMonto(id, monto) { suscripciones.get(id)!.monto = monto },
    // La API real devuelve "cancelled" (GET de producción, 04/12/2026), aunque se le mande "canceled".
    async cancelar(id) { fallar('cancelar'); suscripciones.get(id)!.status = 'cancelled'; cambios.push({ id, status: 'cancelled', clave: `cancelar-${id}` }) },
    async pausar(id, clave) { fallar('pausar'); suscripciones.get(id)!.status = 'paused'; cambios.push({ id, status: 'paused', clave }) },
    async reanudar(id, clave) { fallar('reanudar'); suscripciones.get(id)!.status = 'authorized'; cambios.push({ id, status: 'authorized', clave }) },
    async obtenerPago(id) { const p = pagos.get(id); if (!p) throw new ErrorMP('Mercado Pago 404', 404); return p },
    async reembolsar(pagoId) { fallar('reembolsar'); reembolsos.push(pagoId); const p = pagos.get(pagoId); if (p) p.status = 'refunded' },
    async cuenta() { return { id: '123', email: 'vendedor@prueba.com' } },
  }
  return {
    cliente, suscripciones, autorizados, pagos, reembolsos, cambios,
    fallarProximas(op: Operacion, n = 1, error = new ErrorMP('Mercado Pago 500: Internal server error', 500)) {
      fallas.set(op, [...(fallas.get(op) ?? []), ...Array.from({ length: n }, () => error)])
    },
    agregar(s: { id: string; status: string; externalReference: string | null; backUrl: string | null; creada: string | null; monto?: number }) {
      suscripciones.set(s.id, { proximoCobro: null, email: 'otro@prueba.com', motivo: null, monto: 0, frecuenciaMeses: 1, ...s })
    },
    /** Lo que pasa cuando el cliente autoriza el débito en el checkout. */
    autorizar(id: string, proximoCobro = '2027-12-10T10:00:00.000-03:00') { Object.assign(suscripciones.get(id)!, { status: 'authorized', proximoCobro }) },
    /** Un cobro de la suscripción (aprobado o rechazado). Devuelve el id del aviso. */
    cobro(preapprovalId: string, estado: 'approved' | 'rejected') {
      const id = `ap-${randomUUID()}`
      const pagoId = `pay-${id}`
      const monto = suscripciones.get(preapprovalId)?.monto ?? null
      autorizados.set(id, { id, preapprovalId, estadoPago: estado, pagoId, monto })
      pagos.set(pagoId, { id: pagoId, status: estado, externalReference: null, monto, moneda: 'ARS' })
      return id
    },
  }
}
export type MPFalso = ReturnType<typeof crearMPFalso>

/** ARCA falso: numera de a uno por punto de venta y tipo y autoriza todo. */
export function crearArcaFalso() {
  const ultimos = new Map<string, number>()
  const pedidos: { tipo: number; numero: number; total: number; docTipo: number; servDesde?: string; servHasta?: string }[] = []
  const cliente = {
    async ultimoAutorizado(pv: number, tipo: number) { return ultimos.get(`${pv}-${tipo}`) ?? 0 },
    async consultar() { return null },
    async solicitarCae(d: { tipo: number; puntoVenta: number; numero: number; total: number; receptor: { tipoDoc: string | null }; periodo?: { desde: string; hasta: string } }) {
      ultimos.set(`${d.puntoVenta}-${d.tipo}`, d.numero)
      pedidos.push({ tipo: d.tipo, numero: d.numero, total: d.total, docTipo: d.receptor.tipoDoc === 'CUIT' ? 80 : d.receptor.tipoDoc === 'DNI' ? 96 : 99, servDesde: d.periodo?.desde, servHasta: d.periodo?.hasta })
      return { resultado: 'autorizada' as const, cae: '76123456789012', caeVto: '2027-01-10', observaciones: [] }
    },
    async padron() { return null },
  }
  return { cliente, pedidos }
}
