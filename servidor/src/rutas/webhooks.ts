// Webhook de Resend (emails recibidos, ESTANDARES.md C4): la firma se verifica sobre el cuerpo crudo y falla cerrada
// (sin secreto cargado = rechazo). Y el de Mercado Pago (08/12/2026, E10): firma x-signature con la clave secreta
// del webhook; nunca se confía en el cuerpo: se vuelve a consultar el recurso.
import { Router } from 'express'
import type { Contexto } from '../contexto'
import { guardarRecibido, verificarWebhookResend } from '../lib/casilla'
import { leerSecreto, SECRETOS } from '../lib/parametros'
import { ErrorMP, firmaWebhookValida } from '../comercial/mercadopago'
import { aplicarEventoMP } from '../comercial/suscripciones'
import { avisar } from '../lib/novedades'

export function rutasWebhooks(ctx: Contexto): Router {
  const r = Router()
  r.post('/resend', async (req, res) => {
    const secreto = await leerSecreto(ctx.db, ctx.cifrador, SECRETOS.resendWebhook).catch(() => null)
    if (!secreto) return void res.status(503).json({ error: 'Casilla sin conectar' })
    const evento = verificarWebhookResend(req.cuerpoCrudo ?? '', {
      id: req.get('svix-id'), timestamp: req.get('svix-timestamp'), signature: req.get('svix-signature'),
    }, secreto)
    if (!evento) return void res.status(401).json({ error: 'Firma inválida' })
    if (evento.type === 'email.received') await guardarRecibido(ctx, evento)
    res.json({ ok: true })
  })

  // Mercado Pago (suscripciones). En la aplicación de Mercado Pago, Webhooks → esta URL con los eventos "Planes y
  // suscripciones" (subscription_preapproval y subscription_authorized_payment).
  r.post('/mercadopago', async (req, res) => {
    const secreto = await leerSecreto(ctx.db, ctx.cifrador, SECRETOS.mercadoPagoWebhook).catch(() => null)
    if (!secreto) return void res.status(503).json({ error: 'Mercado Pago sin configurar' })
    const dataId = String(req.query['data.id'] ?? req.body?.data?.id ?? '')
    if (!firmaWebhookValida({ firma: req.get('x-signature'), requestId: req.get('x-request-id'), dataId, secreto })) {
      ctx.integraciones.error('mercadopago', 'Llegó un aviso con la firma inválida (¿la clave secreta del webhook es la de esta aplicación?)')
      return void res.status(401).end()
    }
    const tipo = String(req.body?.type ?? req.query.type ?? req.query.topic ?? '')
    try {
      await aplicarEventoMP(ctx, tipo, dataId)
    } catch (err) {
      // Aviso de algo que no existe (la simulación del panel de Mercado Pago): 200 para que no lo reintente.
      if (err instanceof ErrorMP && err.estado === 404) return void res.status(200).json({ ok: true, ignorado: true })
      ctx.log.error({ err, tipo }, 'Error procesando un aviso de Mercado Pago')
      ctx.integraciones.error('mercadopago', err)
      return void res.status(500).end() // Mercado Pago lo reintenta
    }
    ctx.integraciones.ok('mercadopago')
    // Un pago, una renovación o una cancelación cambian lo que se ve en Clientes y en Bajas.
    avisar('clientes', 'bajas')
    res.status(200).json({ ok: true })
  })
  return r
}
