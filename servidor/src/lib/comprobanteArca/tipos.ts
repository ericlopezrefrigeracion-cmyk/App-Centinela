// Tabla de tipos de comprobante y de documento de ARCA (Tablas del sistema de WSFE: FEParamGetTiposCbte y
// FEParamGetTiposDoc). Solo los que emiten los proyectos de Eric y sus parientes cercanos (nota de débito, M y FCE).

/** Clase del comprobante: define qué leyendas e importes van (A y M discriminan IVA, B lo informa como contenido, C no tiene IVA). */
export type ClaseComprobante = 'A' | 'B' | 'C' | 'M'

/** Qué es el comprobante: define el nombre impreso y si necesita un comprobante asociado. */
export type FamiliaComprobante = 'factura' | 'nota_credito' | 'nota_debito'

export interface TipoComprobante {
  codigo: number
  clase: ClaseComprobante
  familia: FamiliaComprobante
  /** Nombre impreso, en mayúsculas: "FACTURA", "NOTA DE CRÉDITO"… */
  nombre: string
  /** Factura de Crédito Electrónica MiPyMEs (régimen de la Ley 27.440). */
  fce: boolean
}

const t = (codigo: number, clase: ClaseComprobante, familia: FamiliaComprobante, fce = false): TipoComprobante => ({
  codigo, clase, familia, fce,
  nombre: (fce ? { factura: 'FACTURA DE CRÉDITO ELECTRÓNICA MiPyMEs (FCE)', nota_credito: 'NOTA DE CRÉDITO ELECTRÓNICA MiPyMEs (FCE)', nota_debito: 'NOTA DE DÉBITO ELECTRÓNICA MiPyMEs (FCE)' }
    : { factura: 'FACTURA', nota_credito: 'NOTA DE CRÉDITO', nota_debito: 'NOTA DE DÉBITO' })[familia],
})

export const TIPOS_COMPROBANTE: Record<number, TipoComprobante> = Object.fromEntries([
  t(1, 'A', 'factura'), t(2, 'A', 'nota_debito'), t(3, 'A', 'nota_credito'),
  t(6, 'B', 'factura'), t(7, 'B', 'nota_debito'), t(8, 'B', 'nota_credito'),
  t(11, 'C', 'factura'), t(12, 'C', 'nota_debito'), t(13, 'C', 'nota_credito'),
  t(51, 'M', 'factura'), t(52, 'M', 'nota_debito'), t(53, 'M', 'nota_credito'),
  t(201, 'A', 'factura', true), t(202, 'A', 'nota_debito', true), t(203, 'A', 'nota_credito', true),
  t(206, 'B', 'factura', true), t(207, 'B', 'nota_debito', true), t(208, 'B', 'nota_credito', true),
  t(211, 'C', 'factura', true), t(212, 'C', 'nota_debito', true), t(213, 'C', 'nota_credito', true),
].map((x) => [x.codigo, x]))

/** El tipo de comprobante por su código de ARCA; error si no está en la tabla (nunca se imprime algo a medias). */
export function tipoComprobante(codigo: number): TipoComprobante {
  const tipo = TIPOS_COMPROBANTE[codigo]
  if (!tipo) throw new Error(`Tipo de comprobante de ARCA desconocido: ${codigo}`)
  return tipo
}

/** Tipos de documento del receptor (FEParamGetTiposDoc), con el nombre que se imprime. */
export const TIPOS_DOCUMENTO: Record<number, string> = {
  80: 'CUIT', 86: 'CUIL', 87: 'CDI', 89: 'LE', 90: 'LC', 91: 'CI Extranjera', 94: 'Pasaporte', 96: 'DNI', 99: 'Sin identificar',
}

/** Condiciones frente al IVA (las de la tabla de ARCA para emisor y receptor), escritas como las imprime ARCA. */
export const CONDICIONES_IVA = [
  'IVA Responsable Inscripto',
  'Responsable Monotributo',
  'Monotributista Social',
  'Monotributo Trabajador Independiente Promovido',
  'IVA Sujeto Exento',
  'Consumidor Final',
  'Sujeto No Categorizado',
  'Proveedor del Exterior',
  'Cliente del Exterior',
  'IVA Liberado – Ley N° 19.640',
  'IVA No Alcanzado',
] as const

/** Monedas más usadas (FEParamGetTiposMonedas) con el símbolo que se imprime; las demás salen con su código. */
export const SIMBOLOS_MONEDA: Record<string, string> = { PES: '$', DOL: 'US$', '060': '€' }
