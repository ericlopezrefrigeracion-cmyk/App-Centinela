// Webhook de Resend (emails recibidos, ESTANDARES.md C4): la firma se verifica sobre el cuerpo crudo y falla cerrada
// (sin secreto cargado = rechazo).
import { Router } from 'express'
import type { Contexto } from '../contexto'
import { guardarRecibido, verificarWebhookResend } from '../lib/casilla'
import { leerSecreto, SECRETOS } from '../lib/parametros'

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
  return r
}
