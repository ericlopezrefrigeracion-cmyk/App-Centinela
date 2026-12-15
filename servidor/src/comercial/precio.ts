// Precio de Centinela (decisión de Eric del 08/12/2026): $21.000 por mes por equipo, cobrado por año adelantado
// ($252.000 por año por equipo), con descuento por cantidad configurable (sin descuento de entrada). Todo se edita en
// el superadmin (Configuración → Precio y cobro); acá solo están los valores de entrada y las cuentas, puras.

export interface DescuentoCantidad {
  /** Desde cuántos equipos comprados juntos (en el mismo pedido). */
  desde: number
  /** Porcentaje de descuento sobre el precio de cada equipo del pedido (0 a 90). */
  porcentaje: number
}

export interface ConfigComercial {
  /** Precio por mes por equipo, en pesos (con IVA incluido: es el precio final). */
  precioMensual: number
  /** Meses que se cobran por adelantado y cada cuánto se renueva la suscripción (12: anual). */
  meses: number
  descuentos: DescuentoCantidad[]
  /** Tope de equipos en un solo pedido (más, se habla con Eric). Cada equipo se paga en su propio checkout. */
  maxPorPedido: number
  /** Días entre un cobro rechazado y el corte de avisos y acceso (se avisa el mismo día del rechazo). */
  diasGracia: number
  /** Días antes del corte en que se manda el recordatorio (además del aviso del día del rechazo). */
  diasRecordatorioCorte: number
  /** Días antes de la renovación anual en que se avisa por email. */
  diasAvisoRenovacion: number
  /**
   * Días que se espera a que alguien termine el checkout antes de cancelar su suscripción pendiente (E10, 6). También
   * los equipos de un pedido que nunca se empezaron a pagar: pasado ese plazo, quedan abandonados.
   */
  diasCancelarPendienteMP: number
  /** Plazo legal del arrepentimiento (Ley 24.240, art. 34): días corridos desde el pago o la entrega, lo último. */
  diasArrepentimiento: number
  /** Horas que la factura espera los datos del cliente (DNI o CUIT) antes de salir a consumidor final. */
  horasEsperaDatosFactura: number
  /** Días antes del fin del año sin cargo en que se avisa (por email y WhatsApp), de mayor a menor. */
  avisosFinSinCargo: number[]
  /**
   * Días de aviso mínimos antes de cortar un equipo sin licencia al terminar el año sin cargo: si el primer aviso sale
   * más tarde (o el cliente aparece después del fin), el año sin cargo se estira hasta cumplirlos. Nunca se corta sin avisar.
   */
  diasMinimosAviso: number
  /** Año sin cargo de los clientes que Telemet ya tenía (decisión 8 del 08/12/2026). Fechas "AAAA-MM-DD". */
  gratisExistentes: { desde: string; hasta: string }
}

export interface ConfigLegales {
  /** Versión vigente de los términos y la privacidad ("AAAA-MM-DD"). Al subirla, todos vuelven a aceptar. */
  version: string
}

export const COMERCIAL_INICIAL: ConfigComercial = {
  precioMensual: 21000,
  meses: 12,
  descuentos: [],
  maxPorPedido: 20,
  diasGracia: 10,
  diasRecordatorioCorte: 3,
  diasAvisoRenovacion: 15,
  diasCancelarPendienteMP: 7,
  diasArrepentimiento: 10,
  horasEsperaDatosFactura: 48,
  avisosFinSinCargo: [30, 7, 1],
  diasMinimosAviso: 7,
  gratisExistentes: { desde: '2026-12-08', hasta: '2027-12-08' },
}

// 15/12/2026: una suscripción por equipo (migración 015 sube la versión guardada: todos vuelven a aceptar).
export const LEGALES_INICIAL: ConfigLegales = { version: '2026-12-15' }

const centavos = (n: number) => Math.round(n * 100) / 100

/** El descuento que corresponde a una cantidad: el del escalón más alto alcanzado (0 si ninguno). */
export function descuentoPara(cantidad: number, descuentos: DescuentoCantidad[]): number {
  let pct = 0
  let escalon = 0
  for (const d of descuentos) if (cantidad >= d.desde && d.desde >= escalon) { escalon = d.desde; pct = d.porcentaje }
  return pct
}

export interface TotalPedido {
  cantidad: number
  /** Precio por equipo por todo el período (precioMensual × meses). */
  precioPeriodo: number
  subtotal: number
  descuentoPct: number
  descuento: number
  /**
   * Lo que se cobra por cada equipo, hoy y en cada renovación: cada equipo es su propia suscripción (decisión del
   * 15/12/2026) y lleva el descuento que corresponde a la cantidad del pedido, fijado al comprar.
   */
  porEquipo: number
  /** La suma de las suscripciones del pedido (cantidad × porEquipo). */
  total: number
}

/**
 * El total de un pedido: el precio del período de cada equipo, menos el descuento por cantidad, redondeado al centavo
 * por equipo (así la suma de las suscripciones es justo el total que se muestra).
 */
export function totalPedido(cantidad: number, c: Pick<ConfigComercial, 'precioMensual' | 'meses' | 'descuentos'>): TotalPedido {
  if (!Number.isInteger(cantidad) || cantidad < 1) throw new Error('La cantidad tiene que ser un entero positivo')
  const precioPeriodo = centavos(c.precioMensual * c.meses)
  const subtotal = centavos(precioPeriodo * cantidad)
  const descuentoPct = descuentoPara(cantidad, c.descuentos)
  const porEquipo = centavos(precioPeriodo - centavos(precioPeriodo * descuentoPct / 100))
  const total = centavos(porEquipo * cantidad)
  return { cantidad, precioPeriodo, subtotal, descuentoPct, descuento: centavos(subtotal - total), porEquipo, total }
}

/**
 * Qué aviso del fin del año sin cargo corresponde mandar hoy: el escalón más chico alcanzado (faltan `diasRestantes`
 * días) que todavía no salió. null si no toca ninguno. `yaEnviado`: el escalón más chico que ya salió.
 */
export function avisoFinSinCargo(diasRestantes: number, escalones: number[], yaEnviado: number | null): number | null {
  const alcanzados = escalones.filter(e => diasRestantes <= e)
  if (!alcanzados.length) return null
  const toca = Math.min(...alcanzados)
  return yaEnviado === null || toca < yaEnviado ? toca : null
}
