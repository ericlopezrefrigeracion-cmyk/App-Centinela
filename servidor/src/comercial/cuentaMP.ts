// La cuenta de Mercado Pago de Eric: el access token cargado (cifrado) en Integraciones. Los tests pasan uno falso.
import type { Contexto } from '../contexto'
import { AppError } from '../lib/errores'
import { leerSecreto, SECRETOS } from '../lib/parametros'
import { crearClienteMP, type ClienteMP } from './mercadopago'

/** El cliente de Mercado Pago, o null si todavía no se cargó el access token. */
export async function clienteMP(ctx: Contexto): Promise<ClienteMP | null> {
  if (ctx.mp) return ctx.mp
  const token = await leerSecreto(ctx.db, ctx.cifrador, SECRETOS.mercadoPagoToken).catch(() => null)
  return token ? crearClienteMP(token) : null
}

export async function exigirMP(ctx: Contexto): Promise<ClienteMP> {
  const mp = await clienteMP(ctx)
  if (!mp) throw new AppError(503, 'Todavía no se puede pagar desde acá: estamos terminando de configurar el cobro. Probá más tarde.', 'mp_sin_configurar')
  return mp
}

/** La dirección a la que vuelve el checkout: la página de la suscripción, con el pedido y el equipo que se pagó. */
export function volverA(ctx: Contexto, pedidoId: string, suscripcionId: string): string {
  return `${ctx.config.APP_URL}/suscripcion?pedido=${pedidoId}&equipo=${suscripcionId}`
}

