// Código QR de la RG 4892/2020 (especificación de ARCA, versión 1: https://www.afip.gob.ar/fe/qr/documentos/QRespecificaciones.pdf).
// El QR codifica el texto {URL}?p={JSON en base64}. El JSON lleva, en este orden y con estos tipos:
//   ver (1) · fecha ("AAAA-MM-DD") · cuit (11 dígitos) · ptoVta · tipoCmp · nroCmp · importe (total, en la moneda
//   del comprobante) · moneda ("PES", "DOL"…) · ctz (1 en pesos) · tipoDocRec y nroDocRec (de corresponder) ·
//   tipoCodAut ("E" = CAE, "A" = CAEA) · codAut (el CAE, 14 dígitos).
// Todos los números van como números JSON (sin comillas), como en el ejemplo oficial. La URL es la del ejemplo
// oficial (www.afip.gob.ar/fe/qr/); la especificación nueva nombra www.arca.gob.ar/fe/qr/ y las dos llevan al
// mismo verificador, pero se usa una sola en los cuatro proyectos.
import { fechaIso, importeNumero, soloDigitos, type Importe } from './formato'

export const URL_QR_ARCA = 'https://www.afip.gob.ar/fe/qr/'

/** Lo que se informó a ARCA y entra en el QR. */
export interface DatosQrEntrada {
  /** CbteFch informado ("AAAAMMDD" o "AAAA-MM-DD"). */
  fechaEmision: string
  cuitEmisor: string | number
  puntoVenta: number
  tipo: number
  numero: number
  /** ImpTotal informado. */
  importeTotal: Importe
  /** MonId ("PES" para pesos). */
  moneda: string
  /** MonCotiz (1 en pesos). */
  cotizacion: number | string
  /** DocTipo y DocNro informados; se omiten del QR si no hay (de corresponder). Consumidor final: 99 y 0, tal cual. */
  docTipo?: number | null
  docNro?: string | number | null
  /** "E" si se autorizó con CAE (lo normal), "A" con CAEA. */
  tipoAutorizacion?: 'E' | 'A'
  /** El CAE o CAEA. */
  codigoAutorizacion: string
}

/** El JSON del QR, con las claves en el orden de la especificación. */
export interface DatosQr {
  ver: 1
  fecha: string
  cuit: number
  ptoVta: number
  tipoCmp: number
  nroCmp: number
  importe: number
  moneda: string
  ctz: number
  tipoDocRec?: number
  nroDocRec?: number
  tipoCodAut: 'E' | 'A'
  codAut: number
}

const entero = (v: unknown, nombre: string, max: number): number => {
  const n = Number(v)
  if (!Number.isSafeInteger(n) || n < 0 || String(n).length > max) throw new Error(`QR de ARCA: ${nombre} inválido ("${String(v)}")`)
  return n
}

/** Arma el objeto del QR (valida formatos; error si falta algo obligatorio). */
export function datosQr(e: DatosQrEntrada): DatosQr {
  const cuit = soloDigitos(e.cuitEmisor)
  if (cuit.length !== 11) throw new Error('QR de ARCA: el CUIT del emisor tiene que tener 11 dígitos')
  const cae = soloDigitos(e.codigoAutorizacion)
  if (cae.length !== 14) throw new Error('QR de ARCA: el CAE tiene que tener 14 dígitos')
  const moneda = String(e.moneda ?? '').trim()
  if (moneda.length !== 3) throw new Error(`QR de ARCA: moneda inválida ("${moneda}")`)
  const ctz = Number(e.cotizacion)
  if (!Number.isFinite(ctz) || ctz <= 0) throw new Error(`QR de ARCA: cotización inválida ("${String(e.cotizacion)}")`)

  const d: DatosQr = {
    ver: 1,
    fecha: fechaIso(e.fechaEmision),
    cuit: Number(cuit),
    ptoVta: entero(e.puntoVenta, 'punto de venta', 5),
    tipoCmp: entero(e.tipo, 'tipo de comprobante', 3),
    nroCmp: entero(e.numero, 'número de comprobante', 8),
    importe: importeNumero(e.importeTotal),
    moneda,
    ctz,
    tipoCodAut: e.tipoAutorizacion ?? 'E',
    codAut: Number(cae),
  }
  // Se arma de nuevo para que las claves queden en el orden de la especificación aunque falte el receptor.
  const conReceptor = e.docTipo !== undefined && e.docTipo !== null && e.docNro !== undefined && e.docNro !== null
  return {
    ver: d.ver, fecha: d.fecha, cuit: d.cuit, ptoVta: d.ptoVta, tipoCmp: d.tipoCmp, nroCmp: d.nroCmp, importe: d.importe, moneda: d.moneda, ctz: d.ctz,
    ...(conReceptor ? { tipoDocRec: entero(e.docTipo, 'tipo de documento del receptor', 2), nroDocRec: entero(soloDigitos(e.docNro!) || '0', 'documento del receptor', 20) } : {}),
    tipoCodAut: d.tipoCodAut, codAut: d.codAut,
  }
}

// ─── Base64 sin dependencias (sirve igual en Node y en el navegador) ───────────────────────────────────────────

const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Base64 estándar (con relleno "=") de un texto en UTF-8. */
export function base64(texto: string): string {
  const b = new TextEncoder().encode(texto)
  let s = ''
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i]! << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0)
    s += ALFABETO[(n >> 18) & 63]! + ALFABETO[(n >> 12) & 63]!
    s += i + 1 < b.length ? ALFABETO[(n >> 6) & 63]! : '='
    s += i + 2 < b.length ? ALFABETO[n & 63]! : '='
  }
  return s
}

/** Lo inverso de base64() (para las pruebas y para leer un QR). */
export function desdeBase64(b64: string): string {
  const limpio = b64.replace(/[^A-Za-z0-9+/]/g, '')
  const bytes: number[] = []
  for (let i = 0; i < limpio.length; i += 4) {
    const v = [0, 1, 2, 3].map((k) => (i + k < limpio.length ? ALFABETO.indexOf(limpio[i + k]!) : -1))
    const n = ((v[0]! & 63) << 18) | ((v[1]! & 63) << 12) | ((Math.max(v[2]!, 0) & 63) << 6) | (Math.max(v[3]!, 0) & 63)
    bytes.push((n >> 16) & 255)
    if (v[2]! >= 0) bytes.push((n >> 8) & 255)
    if (v[3]! >= 0) bytes.push(n & 255)
  }
  return new TextDecoder().decode(new Uint8Array(bytes))
}

/** El texto que va en el QR: https://www.afip.gob.ar/fe/qr/?p=<JSON en base64>. */
export function urlQr(e: DatosQrEntrada): string {
  return `${URL_QR_ARCA}?p=${base64(JSON.stringify(datosQr(e)))}`
}

/** Lee la URL de un QR y devuelve su JSON (para verificar lo que se imprimió). null si no es un QR de ARCA. */
export function leerUrlQr(url: string): DatosQr | null {
  const r = /^https:\/\/www\.(?:afip|arca)\.gob\.ar\/fe\/qr\/\?p=([A-Za-z0-9+/=]+)$/.exec(url.trim())
  if (!r) return null
  try {
    return JSON.parse(desdeBase64(r[1]!)) as DatosQr
  } catch {
    return null
  }
}
