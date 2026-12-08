// Representación impresa de un comprobante electrónico de ARCA (ESTANDARES G5). Arma, a partir de lo que se
// informó a ARCA y de los datos del emisor, todo lo que el PDF tiene que mostrar, ya formateado y en orden; cada
// proyecto solo lo dibuja (pdfkit, pdfmake o jsPDF: ver README). No calcula importes.
//
// Fuentes de los datos obligatorios:
// - RG 1415/2003, Anexo II, apartado A (requisitos de facturas y notas, aplicables a la representación impresa de
//   los electrónicos por la RG 4291/2018): emisor (razón social, domicilio comercial, condición frente al IVA, CUIT,
//   Ingresos Brutos, fecha de inicio de actividades); letra en un recuadro con el código del comprobante debajo;
//   denominación; punto de venta y número; fecha de emisión; receptor (nombre, domicilio, condición frente al IVA y
//   documento: en A, siempre CUIT); IVA discriminado en A y M; "ORIGINAL"; CAE y su fecha de vencimiento.
// - RG 4892/2020: código QR (qr.ts).
// - RG 5614/2024 (Régimen de Transparencia Fiscal al Consumidor, Ley 27.743): en B, abajo a la izquierda, la
//   leyenda del régimen, "IVA Contenido" y "Otros Impuestos Nacionales Indirectos" con sus montos.
// - RG 1575/2003 (Factura M): leyenda "OPERACIÓN SUJETA A RETENCIÓN".
// - Notas de crédito y débito: el comprobante asociado (CbtesAsoc).
// - Concepto 2 o 3 (servicios): período facturado y vencimiento del pago.
import {
  fechaArgentina, fechaCbte, formatearCotizacion, formatearCuit, formatearImporte, importeCanonico, numeroComprobante, soloDigitos, type Importe,
} from './formato'
import { datosQr, urlQr, type DatosQr } from './qr'
import { SIMBOLOS_MONEDA, TIPOS_DOCUMENTO, tipoComprobante, type ClaseComprobante, type TipoComprobante } from './tipos'

// ─── Entrada ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Los datos del emisor: salen de la configuración fiscal del proyecto (cargada desde el panel, nunca fija). */
export interface EmisorArca {
  razonSocial?: string | null
  /** Nombre comercial (opcional): se muestra además de la razón social. */
  nombreFantasia?: string | null
  domicilioComercial?: string | null
  /** Una de CONDICIONES_IVA ("IVA Responsable Inscripto", "Responsable Monotributo"…). */
  condicionIva?: string | null
  cuit: string | number
  /** Número de Ingresos Brutos, "Convenio Multilateral 9xx-…" o "Exento". */
  ingresosBrutos?: string | null
  /** "AAAA-MM-DD" o "AAAAMMDD". */
  inicioActividades?: string | null
}

export interface ReceptorArca {
  nombre?: string | null
  /** DocTipo informado (80 CUIT, 96 DNI, 99 consumidor final sin identificar…). */
  docTipo: number
  /** DocNro informado (0 para el 99). */
  docNro: string | number
  /** Condición frente al IVA del receptor. Si no viene y el documento es 99, se imprime "Consumidor Final". */
  condicionIva?: string | null
  domicilio?: string | null
}

export interface AlicuotaIva {
  /** "21", "10.5", "27", "5", "2.5", "0". */
  porcentaje: string | number
  importe: Importe
}

/** Importes ya calculados por el proyecto (los mismos que se informaron). El módulo solo los escribe. */
export interface ImportesArca {
  /** ImpTotal. */
  total: Importe
  /** ImpNeto (A y M: se imprime como "Importe neto gravado"). */
  neto?: Importe | null
  /** ImpTotConc. */
  noGravado?: Importe | null
  /** ImpOpEx. */
  exento?: Importe | null
  /** Una por alícuota informada en Iva (A y M). */
  alicuotas?: AlicuotaIva[] | null
  /** ImpTrib. */
  otrosTributos?: Importe | null
  /** B: el IVA contenido en el total (RG 5614). */
  ivaContenido?: Importe | null
  /** B: otros impuestos nacionales indirectos contenidos (0 si no hay). */
  otrosImpuestosNacionalesIndirectos?: Importe | null
}

export interface ComprobanteAsociadoArca {
  tipo: number
  puntoVenta: number
  numero: number
  /** Fecha de emisión del asociado (si se tiene). */
  fechaEmision?: string | null
}

export interface ComprobanteArca {
  /** CbteTipo. */
  tipo: number
  puntoVenta: number
  numero: number
  /** CbteFch TAL COMO SE INFORMÓ ("AAAAMMDD"), guardado con el comprobante. Nunca la fecha del pedido ni la de hoy. */
  fechaEmision: string
  /** Concepto informado (1 productos, 2 servicios, 3 ambos). Por defecto 1. */
  concepto?: 1 | 2 | 3
  /** Concepto 2 o 3: FchServDesde, FchServHasta, FchVtoPago. */
  servicio?: { desde: string; hasta: string; vencimientoPago: string } | null
  emisor: EmisorArca
  receptor: ReceptorArca
  importes: ImportesArca
  /** MonId (por defecto "PES"). */
  moneda?: string
  /** MonCotiz (por defecto 1). */
  cotizacion?: number | string
  cae: string
  /** CAEFchVto ("AAAAMMDD"). */
  caeVencimiento: string
  tipoAutorizacion?: 'E' | 'A'
  /** Notas de crédito y débito: el comprobante que corrigen. */
  asociado?: ComprobanteAsociadoArca | null
  /** "Contado", "Cuenta corriente"… (opcional). */
  condicionVenta?: string | null
  copia?: 'ORIGINAL' | 'DUPLICADO' | 'TRIPLICADO'
  /** Leyendas propias del proyecto (motivo de la nota, etc.): van después de las obligatorias. */
  leyendasExtra?: string[]
}

export interface OpcionesRepresentacion {
  /** Signo menos para los importes negativos: "−" (por defecto) o "-" si el PDF usa fuentes estándar. */
  menos?: string
}

// ─── Salida ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Renglon { etiqueta: string; valor: string }
/** Un renglón como texto corrido: "Etiqueta: valor" (o solo el valor si no tiene etiqueta). */
export const textoRenglon = (r: Renglon): string => (r.etiqueta ? `${r.etiqueta}: ${r.valor}` : r.valor)

export interface Faltante {
  /** Ruta del dato en la entrada ("emisor.ingresosBrutos"). */
  campo: string
  /** Para mostrar: "Ingresos Brutos del emisor". */
  descripcion: string
}

export interface RepresentacionArca {
  tipo: TipoComprobante
  encabezado: {
    /** "A", "B", "C" o "M": va grande en el recuadro del centro. */
    letra: ClaseComprobante
    /** "COD. 01": va debajo de la letra. */
    codigo: string
    /** "FACTURA", "NOTA DE CRÉDITO"… */
    nombre: string
    /** "00006-00000012". */
    numero: string
    /** "ORIGINAL". */
    copia: string
    /** "20/11/2026": la fecha informada a ARCA (CbteFch). */
    fechaEmision: string
    /** Punto de venta, número y fecha de emisión como renglones, para el bloque de la derecha. */
    renglones: Renglon[]
  }
  emisor: { nombre: string; renglones: Renglon[] }
  receptor: { nombre: string; renglones: Renglon[] }
  /** Notas de crédito y débito: "Factura A N° 00006-00000012 del 18/11/2026". */
  asociado: string | null
  /** Concepto 2/3: período y vencimiento del pago. */
  servicio: Renglon[]
  /** Totales en orden (el último es el total, para resaltarlo). */
  importes: (Renglon & { total?: boolean })[]
  /** Leyendas obligatorias (M, transparencia fiscal en B) y las extra del proyecto, en el orden de impresión. */
  leyendas: string[]
  /** CAE y vencimiento, para el bloque del pie junto al QR. */
  autorizacion: { renglones: Renglon[]; leyenda: string }
  qr: { url: string; datos: DatosQr }
  /** Datos obligatorios que no se cargaron (la app los avisa; el PDF nunca los inventa: el renglón no sale). */
  faltantes: Faltante[]
}

// ─── Armado ─────────────────────────────────────────────────────────────────────────────────────────────────────

const lleno = (v: string | null | undefined): v is string => typeof v === 'string' && v.trim() !== ''

/** Lo que falta del emisor: sirve también para avisar en la configuración antes de facturar. */
export function faltantesEmisor(e: Partial<EmisorArca>): Faltante[] {
  const f: Faltante[] = []
  if (!lleno(e.razonSocial)) f.push({ campo: 'emisor.razonSocial', descripcion: 'Razón social (o apellido y nombre) del emisor' })
  if (!lleno(e.domicilioComercial)) f.push({ campo: 'emisor.domicilioComercial', descripcion: 'Domicilio comercial del emisor' })
  if (!lleno(e.condicionIva)) f.push({ campo: 'emisor.condicionIva', descripcion: 'Condición frente al IVA del emisor' })
  if (soloDigitos(e.cuit ?? '').length !== 11) f.push({ campo: 'emisor.cuit', descripcion: 'CUIT del emisor' })
  if (!lleno(e.ingresosBrutos)) f.push({ campo: 'emisor.ingresosBrutos', descripcion: 'Número de Ingresos Brutos del emisor' })
  if (!lleno(e.inicioActividades)) f.push({ campo: 'emisor.inicioActividades', descripcion: 'Fecha de inicio de actividades del emisor' })
  return f
}

const codigoImpreso = (codigo: number) => `COD. ${String(codigo).padStart(2, '0')}`

const nombreCorto = (t: TipoComprobante) => {
  const n = t.nombre.toLowerCase().replace(/^\w/, (c) => c.toUpperCase()).replace('mipymes (fce)', 'MiPyMEs (FCE)')
  return `${n} ${t.clase}`
}

/** "21" → "21%"; "10.5" → "10,5%". */
const porcentaje = (p: string | number) => `${String(p).replace('.', ',')}%`

export function representacionArca(c: ComprobanteArca, opciones: OpcionesRepresentacion = {}): RepresentacionArca {
  const tipo = tipoComprobante(c.tipo)
  const moneda = (c.moneda ?? 'PES').trim()
  const cotizacion = c.cotizacion ?? 1
  const simbolo = SIMBOLOS_MONEDA[moneda] ?? moneda
  const $ = (v: Importe) => formatearImporte(v, { simbolo, menos: opciones.menos })
  const fechaEmision = fechaArgentina(c.fechaEmision)
  const faltantes = faltantesEmisor(c.emisor)

  // Encabezado: letra y código al centro; a la derecha, punto de venta, número y fecha de emisión.
  const numero = numeroComprobante(c.puntoVenta, c.numero)
  const encabezado = {
    letra: tipo.clase,
    codigo: codigoImpreso(tipo.codigo),
    nombre: tipo.nombre,
    numero,
    copia: c.copia ?? 'ORIGINAL',
    fechaEmision,
    renglones: [
      { etiqueta: 'Punto de Venta', valor: String(c.puntoVenta).padStart(5, '0') },
      { etiqueta: 'Comp. Nro', valor: String(c.numero).padStart(8, '0') },
      { etiqueta: 'Fecha de Emisión', valor: fechaEmision },
    ],
  }

  // Emisor: lo que no está cargado no sale (y queda en faltantes).
  const e = c.emisor
  const emisorRenglones: Renglon[] = []
  if (lleno(e.nombreFantasia) && lleno(e.razonSocial) && e.nombreFantasia.trim() !== e.razonSocial.trim()) emisorRenglones.push({ etiqueta: 'Razón Social', valor: e.razonSocial.trim() })
  if (lleno(e.domicilioComercial)) emisorRenglones.push({ etiqueta: 'Domicilio Comercial', valor: e.domicilioComercial.trim() })
  if (lleno(e.condicionIva)) emisorRenglones.push({ etiqueta: 'Condición frente al IVA', valor: e.condicionIva.trim() })
  emisorRenglones.push({ etiqueta: 'CUIT', valor: formatearCuit(e.cuit) })
  if (lleno(e.ingresosBrutos)) emisorRenglones.push({ etiqueta: 'Ingresos Brutos', valor: e.ingresosBrutos.trim() })
  if (lleno(e.inicioActividades)) {
    try {
      emisorRenglones.push({ etiqueta: 'Fecha de Inicio de Actividades', valor: fechaArgentina(e.inicioActividades) })
    } catch {
      faltantes.push({ campo: 'emisor.inicioActividades', descripcion: 'Fecha de inicio de actividades del emisor (la cargada no es una fecha válida)' })
    }
  }
  const emisorNombre = (lleno(e.nombreFantasia) ? e.nombreFantasia : lleno(e.razonSocial) ? e.razonSocial : '').trim()

  // Receptor.
  const r = c.receptor
  const tipoDoc = TIPOS_DOCUMENTO[r.docTipo] ?? `Doc. ${r.docTipo}`
  const sinIdentificar = r.docTipo === 99
  const receptorRenglones: Renglon[] = []
  if (!sinIdentificar) receptorRenglones.push({ etiqueta: tipoDoc, valor: r.docTipo === 80 || r.docTipo === 86 ? formatearCuit(r.docNro) : soloDigitos(r.docNro) })
  const condicionReceptor = lleno(r.condicionIva) ? r.condicionIva.trim() : sinIdentificar ? 'Consumidor Final' : null
  if (condicionReceptor) receptorRenglones.push({ etiqueta: 'Condición frente al IVA', valor: condicionReceptor })
  else faltantes.push({ campo: 'receptor.condicionIva', descripcion: 'Condición frente al IVA del receptor' })
  if (lleno(r.domicilio)) receptorRenglones.push({ etiqueta: 'Domicilio', valor: r.domicilio.trim() })
  if (lleno(c.condicionVenta)) receptorRenglones.push({ etiqueta: 'Condición de venta', valor: c.condicionVenta.trim() })
  const discrimina = tipo.clase === 'A' || tipo.clase === 'M'
  if (discrimina && r.docTipo !== 80) faltantes.push({ campo: 'receptor.docTipo', descripcion: 'CUIT del receptor (obligatorio en comprobantes A y M)' })
  if (!lleno(r.nombre) && !sinIdentificar) faltantes.push({ campo: 'receptor.nombre', descripcion: 'Nombre o razón social del receptor' })
  if (discrimina && !lleno(r.domicilio)) faltantes.push({ campo: 'receptor.domicilio', descripcion: 'Domicilio del receptor (obligatorio en comprobantes A y M)' })
  const receptorNombre = lleno(r.nombre) ? r.nombre.trim() : 'Consumidor Final'

  // Comprobante asociado (notas).
  let asociado: string | null = null
  if (c.asociado) {
    const ta = tipoComprobante(c.asociado.tipo)
    asociado = `${nombreCorto(ta)} N° ${numeroComprobante(c.asociado.puntoVenta, c.asociado.numero)}${lleno(c.asociado.fechaEmision) ? ` del ${fechaArgentina(c.asociado.fechaEmision)}` : ''}`
  } else if (tipo.familia !== 'factura') {
    faltantes.push({ campo: 'asociado', descripcion: 'Comprobante asociado (la factura que corrige la nota)' })
  }

  // Servicios: período facturado.
  const servicio: Renglon[] = []
  if ((c.concepto ?? 1) !== 1) {
    if (c.servicio) {
      servicio.push(
        { etiqueta: 'Período Facturado Desde', valor: fechaArgentina(c.servicio.desde) },
        { etiqueta: 'Hasta', valor: fechaArgentina(c.servicio.hasta) },
        { etiqueta: 'Fecha de Vto. para el pago', valor: fechaArgentina(c.servicio.vencimientoPago) },
      )
    } else {
      faltantes.push({ campo: 'servicio', descripcion: 'Período facturado y vencimiento del pago (concepto servicios)' })
    }
  }

  // Importes (solo formato: vienen calculados).
  const im = c.importes
  const importes: (Renglon & { total?: boolean })[] = []
  if (discrimina) {
    if (im.neto !== undefined && im.neto !== null) importes.push({ etiqueta: 'Importe Neto Gravado', valor: $(im.neto) })
    else faltantes.push({ campo: 'importes.neto', descripcion: 'Importe neto gravado (obligatorio en A y M)' })
    if (im.noGravado !== undefined && im.noGravado !== null && importeCanonico(im.noGravado) !== '0.00') importes.push({ etiqueta: 'Importe No Gravado', valor: $(im.noGravado) })
    if (im.exento !== undefined && im.exento !== null && importeCanonico(im.exento) !== '0.00') importes.push({ etiqueta: 'Importe Exento', valor: $(im.exento) })
    if (im.alicuotas?.length) for (const a of im.alicuotas) importes.push({ etiqueta: `IVA ${porcentaje(a.porcentaje)}`, valor: $(a.importe) })
    else faltantes.push({ campo: 'importes.alicuotas', descripcion: 'IVA discriminado por alícuota (obligatorio en A y M)' })
  } else {
    if (im.exento !== undefined && im.exento !== null && importeCanonico(im.exento) !== '0.00') importes.push({ etiqueta: 'Importe Exento', valor: $(im.exento) })
    if (im.noGravado !== undefined && im.noGravado !== null && importeCanonico(im.noGravado) !== '0.00') importes.push({ etiqueta: 'Importe No Gravado', valor: $(im.noGravado) })
  }
  if (im.otrosTributos !== undefined && im.otrosTributos !== null && importeCanonico(im.otrosTributos) !== '0.00') importes.push({ etiqueta: 'Importe Otros Tributos', valor: $(im.otrosTributos) })
  importes.push({ etiqueta: 'Importe Total', valor: $(im.total), total: true })

  // Leyendas obligatorias, después las del proyecto.
  const leyendas: string[] = []
  if (tipo.clase === 'M') leyendas.push('OPERACIÓN SUJETA A RETENCIÓN')
  if (moneda !== 'PES') leyendas.push(`Moneda: ${moneda} — Tipo de cambio: ${formatearCotizacion(cotizacion)}`)
  if (tipo.clase === 'B') {
    leyendas.push('Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)')
    if (im.ivaContenido !== undefined && im.ivaContenido !== null) leyendas.push(`IVA Contenido: ${$(im.ivaContenido)}`)
    else faltantes.push({ campo: 'importes.ivaContenido', descripcion: 'IVA contenido (Régimen de Transparencia Fiscal al Consumidor, obligatorio en B)' })
    leyendas.push(`Otros Impuestos Nacionales Indirectos: ${$(im.otrosImpuestosNacionalesIndirectos ?? 0)}`)
  }
  for (const l of c.leyendasExtra ?? []) if (lleno(l)) leyendas.push(l.trim())

  // CAE y QR (los dos con lo informado: si algo no cierra, error: un comprobante sin CAE válido no se imprime).
  const autorizacionNombre = (c.tipoAutorizacion ?? 'E') === 'A' ? 'CAEA' : 'CAE'
  const autorizacion = {
    renglones: [
      { etiqueta: `${autorizacionNombre} N°`, valor: soloDigitos(c.cae) },
      { etiqueta: `Fecha de Vto. de ${autorizacionNombre}`, valor: fechaArgentina(c.caeVencimiento) },
    ],
    leyenda: 'Comprobante Autorizado',
  }
  const entradaQr = {
    fechaEmision: fechaCbte(c.fechaEmision), cuitEmisor: e.cuit, puntoVenta: c.puntoVenta, tipo: c.tipo, numero: c.numero,
    importeTotal: im.total, moneda, cotizacion, docTipo: r.docTipo, docNro: r.docNro, tipoAutorizacion: c.tipoAutorizacion, codigoAutorizacion: c.cae,
  }

  return {
    tipo,
    encabezado,
    emisor: { nombre: emisorNombre, renglones: emisorRenglones },
    receptor: { nombre: receptorNombre, renglones: receptorRenglones },
    asociado,
    servicio,
    importes,
    leyendas,
    autorizacion,
    qr: { url: urlQr(entradaQr), datos: datosQr(entradaQr) },
    faltantes,
  }
}

/** Nombre de archivo sugerido: "factura-A-00006-00000012.pdf". */
export function nombreArchivoComprobante(tipo: number, puntoVenta: number, numero: number): string {
  const t = tipoComprobante(tipo)
  const base = { factura: 'factura', nota_credito: 'nota-credito', nota_debito: 'nota-debito' }[t.familia]
  return `${t.fce ? 'fce-' : ''}${base}-${t.clase}-${numeroComprobante(puntoVenta, numero)}.pdf`
}
