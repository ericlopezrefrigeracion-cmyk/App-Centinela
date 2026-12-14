// Los rechazos de Mercado Pago en palabras, para el panel (ESTANDARES E10): qué pasó y qué hacer, nunca el JSON
// crudo. Se aplica al mostrar, así que también traduce los errores viejos guardados tal cual en la base ("Mercado
// Pago 400: Collector hasn't enough available money"). Lo que no es de Mercado Pago queda como estaba.
// El mismo archivo en Al toque, Ticketya y Centinela (solo cambia dónde se cargan las credenciales).
import { ErrorMP } from './mercadopago'

/** Dónde se cargan las credenciales de Mercado Pago en el panel. */
const LUGAR_CREDENCIALES = 'Superadmin → Integraciones'

export interface ContextoErrorMP {
  /** El monto que se quería devolver, ya formateado ("$ 21.000,00"). */
  monto?: string | null
  /** El botón que lo vuelve a intentar en esa pantalla (por defecto, "Reintentar"). */
  boton?: string
}

/** Es un error de Mercado Pago (la excepción o el texto que quedó guardado). */
export function esErrorMP(error: unknown): boolean {
  if (error instanceof ErrorMP) return true
  return /^Mercado Pago( \d{3}\b| sin respuesta)/.test(textoDe(error))
}

function textoDe(error: unknown): string {
  if (error instanceof Error) return error.message
  return typeof error === 'string' ? error : String(error ?? '')
}

/** El código HTTP de Mercado Pago (0 si no respondió; null si no se sabe). */
function estadoDe(error: unknown, texto: string): number | null {
  if (error instanceof ErrorMP && typeof error.estado === 'number') return error.estado
  if (/^Mercado Pago sin respuesta/.test(texto)) return 0
  const m = texto.match(/^Mercado Pago (\d{3})\b/)
  return m ? Number(m[1]) : null
}

/** Lo que dijo Mercado Pago, sin el prefijo; vacío si parece JSON o no dijo nada útil. */
function detalleDe(texto: string): string {
  const d = texto.replace(/^Mercado Pago (\d{3}|sin respuesta):?\s*/, '').trim()
  if (!d || d === 'error' || /^[[{]/.test(d)) return ''
  return d.slice(0, 160)
}

/**
 * El mensaje para el panel. Si no es un error de Mercado Pago, devuelve el texto tal cual (por ejemplo, "La baja está
 * hecha, pero no salió el email…").
 */
export function explicarErrorMP(error: unknown, c: ContextoErrorMP = {}): string {
  const texto = textoDe(error)
  if (!esErrorMP(error)) return texto
  const boton = c.boton ?? 'Reintentar'
  const t = texto.toLowerCase()
  const estado = estadoDe(error, texto)

  if (/x-idempotency-key/.test(t)) {
    return `Mercado Pago pidió la clave de idempotencia que el sistema no mandaba (ya está corregido): tocá ${boton}.`
  }
  if (/enough (available )?(money|balance|funds)|insufficient[ _](funds|money|balance|amount)|saldo insuficiente/.test(t)) {
    return c.monto
      ? `La cuenta de Mercado Pago no tiene saldo para devolver ${c.monto}: cargá saldo y tocá ${boton}.`
      : `La cuenta de Mercado Pago no tiene saldo para hacer la devolución: cargá saldo y tocá ${boton}.`
  }
  if (/already (been )?refunded|(is|was|has been) (already |totally |fully )?refunded|ya (fue|está|estaba) devuelt/.test(t)) {
    return `Mercado Pago dice que ese pago ya estaba devuelto: no se devuelve de nuevo. Tocá ${boton} para que quede anotado.`
  }
  if (estado === 401 || estado === 403 || /invalid (access )?token|unauthorized|forbidden|invalid credentials/.test(t)) {
    return `Mercado Pago no acepta las credenciales (el access token venció, se cambió o no tiene permiso): cargalas de nuevo en ${LUGAR_CREDENCIALES} y tocá ${boton}.`
  }
  if (/too old|refund period|(days?|time) (limit|exceeded)|(period|deadline) (has )?(expired|exceeded)|plazo/.test(t)) {
    return `Venció el plazo de Mercado Pago para devolver ese pago${c.monto ? ` (${c.monto})` : ''}: ya no se puede devolver desde Mercado Pago. Devolvé el dinero por transferencia; tocar ${boton} no lo va a resolver.`
  }
  if (/charge ?back|mediation|dispute|not allowed.*status|status.*not allowed|invalid (payment )?status|can(no|')t be refunded|not refundable/.test(t)) {
    return `Mercado Pago no deja devolver ese pago en el estado en que está (por ejemplo, con un reclamo o contracargo abierto o todavía sin acreditar): revisalo en Mercado Pago y, cuando se resuelva, tocá ${boton}.`
  }
  if (/amount/.test(t)) {
    return `Mercado Pago no acepta ese monto para la devolución (puede tener una devolución parcial ya hecha): revisá el pago en Mercado Pago.`
  }
  if (/payer and collector|same user|pay (to )?yourself/.test(t)) {
    return 'El email del que paga es el de la misma cuenta de Mercado Pago que cobra: hay que pagar con otra cuenta.'
  }
  if (estado === 404 || /not found/.test(t)) {
    return 'Mercado Pago no encuentra ese pago o esa suscripción (puede ser de otra cuenta de Mercado Pago): revisalo en Mercado Pago.'
  }
  if (estado === 429 || /too many requests/.test(t)) {
    return `Mercado Pago está frenando los pedidos por exceso: esperá unos minutos y tocá ${boton}.`
  }
  if (estado === 0 || (estado !== null && estado >= 500)) {
    return `Mercado Pago no respondió (falla de ellos o de la conexión): tocá ${boton} en unos minutos.`
  }
  const detalle = detalleDe(texto)
  return `Mercado Pago rechazó la operación (código ${estado ?? 'desconocido'}${detalle ? `: "${detalle}"` : ''}). Revisalo en Mercado Pago y tocá ${boton}; si sigue igual, consultalo con el soporte de Mercado Pago.`
}
