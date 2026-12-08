// Reglas fiscales puras de la Factura A y B (IVA 21% discriminado) y C (emisor monotributista), y sus notas de
// crédito: armado del pedido de CAE, receptor, fechas y mensajes de rechazo en lenguaje claro. Sin red: se testean
// solas. Copia de Ticketya (packages/arca/src/fiscal.ts, a su vez de Al toque); en Centinela se agregó la C y el
// período del servicio (la suscripción anual: FchServDesde y FchServHasta del año que se cobra).
import type { CondicionIva } from './cuit'

/** Concepto de ARCA: 1 productos, 2 servicios, 3 productos y servicios. */
export type ConceptoArca = 1 | 2 | 3

/** Código de condición frente al IVA del receptor (obligatorio desde la RG 5616). */
export const CONDICION_IVA_RECEPTOR: Record<CondicionIva, number> = {
  RESPONSABLE_INSCRIPTO: 1,
  EXENTO: 4,
  CONSUMIDOR_FINAL: 5,
  MONOTRIBUTO: 6,
}

/** Tipos de documento del receptor en ARCA. */
export const DOC_TIPO = { CUIT: 80, CUIL: 86, DNI: 96, SIN_IDENTIFICAR: 99 } as const

export interface Receptor {
  tipoDoc: 'CUIT' | 'CUIL' | 'DNI' | null
  nroDoc: string | null
  condicionIva: CondicionIva
}

/** DocTipo y DocNro: sin documento, consumidor final no identificado (99 / 0). */
export function documentoReceptor(r: Receptor): { DocTipo: number; DocNro: number } {
  const nro = r.nroDoc?.replace(/\D/g, '')
  if (!r.tipoDoc || !nro) return { DocTipo: DOC_TIPO.SIN_IDENTIFICAR, DocNro: 0 }
  return { DocTipo: DOC_TIPO[r.tipoDoc], DocNro: Number(nro) }
}

/** "2026-10-23" → "20261023". */
export function fechaArca(iso: string): string {
  return iso.replace(/-/g, '')
}

/** "20261102" → "2026-11-02". */
export function fechaDeArca(aaaammdd: string): string {
  return `${aaaammdd.slice(0, 4)}-${aaaammdd.slice(4, 6)}-${aaaammdd.slice(6, 8)}`
}

/** Códigos de comprobante: A y B (Al toque, responsable inscripto) y C (los técnicos, monotributistas). */
export type TipoCae = 1 | 3 | 6 | 8 | 11 | 13
export const FACTURA_A = 1
export const NOTA_CREDITO_A = 3
export const FACTURA_B = 6
export const NOTA_CREDITO_B = 8
export const FACTURA_C = 11
export const NOTA_CREDITO_C = 13

/** Los comprobantes con IVA 21% (A y B): el pedido lleva el neto y el IVA aparte, aunque la B lo muestre incluido. */
export const conIva = (tipo: number) => tipo === FACTURA_A || tipo === NOTA_CREDITO_A || tipo === FACTURA_B || tipo === NOTA_CREDITO_B

/**
 * IVA 21% de un precio final: neto = total / 1,21 y el IVA es la diferencia (así neto + IVA da
 * exactamente el total). $21.000 → neto $17.355,37 + IVA $3.644,63.
 */
export function ivaIncluido(total: number): { neto: number; iva: number } {
  const neto = Math.round((total / 1.21) * 100) / 100
  return { neto, iva: Math.round((total - neto) * 100) / 100 }
}

export interface DatosCae {
  tipo: TipoCae
  puntoVenta: number
  numero: number
  fecha: string
  concepto: ConceptoArca
  receptor: Receptor
  total: number
  /** Nota de crédito: la factura que corrige. */
  asociado?: { tipo: 1 | 6 | 11; puntoVenta: number; numero: number; fecha: string; cuitEmisor: string }
  /** Servicios: el período que se factura ("AAAA-MM-DD"). Sin él, desde y hasta son la fecha del comprobante. */
  periodo?: { desde: string; hasta: string }
}

/**
 * Detalle de FECAESolicitar para un comprobante C (monotributo: sin IVA discriminado). Los
 * campos van en el orden del WSDL. Para servicios, fecha desde, hasta y vencimiento de pago son
 * la fecha del día (el técnico no ve esos campos).
 */
export function detalleCae(d: DatosCae) {
  const total = Math.round(d.total * 100) / 100
  const conServicios = d.concepto !== 1
  // A y B: IVA 21% (el total es precio final). C: todo es neto, sin IVA.
  const claseA = conIva(d.tipo)
  const { neto, iva } = claseA ? ivaIncluido(total) : { neto: total, iva: 0 }
  return {
    Concepto: d.concepto,
    ...documentoReceptor(d.receptor),
    CbteDesde: d.numero,
    CbteHasta: d.numero,
    CbteFch: fechaArca(d.fecha),
    ImpTotal: total,
    ImpTotConc: 0,
    ImpNeto: neto,
    ImpOpEx: 0,
    ImpTrib: 0,
    ImpIVA: iva,
    ...(conServicios ? { FchServDesde: fechaArca(d.periodo?.desde ?? d.fecha), FchServHasta: fechaArca(d.periodo?.hasta ?? d.fecha), FchVtoPago: fechaArca(d.fecha) } : {}),
    MonId: 'PES' as const,
    MonCotiz: 1,
    CondicionIVAReceptorId: CONDICION_IVA_RECEPTOR[d.receptor.condicionIva],
    ...(d.asociado ? {
      CbtesAsoc: {
        CbteAsoc: [{
          Tipo: d.asociado.tipo, PtoVta: d.asociado.puntoVenta, Nro: d.asociado.numero,
          Cuit: d.asociado.cuitEmisor, CbteFch: fechaArca(d.asociado.fecha),
        }],
      },
    } : {}),
    // Alícuota 5 = 21% (después de CbtesAsoc, en el orden del WSDL).
    ...(claseA ? { Iva: { AlicIva: [{ Id: 5, BaseImp: neto, Importe: iva }] } } : {}),
  }
}

export function pedidoCae(d: DatosCae) {
  return {
    FeCAEReq: {
      FeCabReq: { CantReg: 1, PtoVta: d.puntoVenta, CbteTipo: d.tipo },
      FeDetReq: { FECAEDetRequest: detalleCae(d) },
    },
  }
}

/** Explicación clara de un rechazo de ARCA (código y mensaje originales al final). */
export function mensajeRechazo(errores: { codigo?: number | string; mensaje: string }[]): string {
  const conocidos: Record<string, string> = {
    '10015': 'El documento del cliente no es válido. Revisá su CUIT, CUIL o DNI.',
    '10013': 'Por el monto, hay que identificar al cliente con CUIT, CUIL o DNI.',
    '10016': 'El número de comprobante no coincide con el que espera ARCA. Reintentá.',
    '10242': 'La condición frente al IVA del cliente no es válida para este comprobante. Revisala en la ficha del cliente.',
    '10243': 'La condición frente al IVA del cliente no es válida para este comprobante. Revisala en la ficha del cliente.',
    '10040': 'La nota de crédito tiene que hacer referencia a una factura válida.',
  }
  const partes = errores.map(e => conocidos[String(e.codigo)] ?? null)
  const claro = partes.find(Boolean)
  const detalle = errores.map(e => `${e.codigo ?? ''} ${e.mensaje}`.trim()).join(' · ')
  return claro ? `${claro} (ARCA: ${detalle})` : `ARCA rechazó el comprobante: ${detalle}`
}
