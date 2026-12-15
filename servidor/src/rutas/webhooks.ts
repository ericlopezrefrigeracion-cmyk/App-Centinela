// Webhook de Resend (emails recibidos, ESTANDARES.md C4): la firma se verifica sobre el cuerpo crudo y falla cerrada
// (sin secreto cargado = rechazo). Y el de Mercado Pago (08/12/2026, E10): firma x-signature con la clave secreta
// del webhook; nunca se confía en el cuerpo: se vuelve a consultar el recurso. Y desde el 15/12/2026, los avisos firmados
// de Telemet (alertas de los equipos, avisos/telemet.ts) y los de Twilio (respuestas al número de WhatsApp y estado de
// cada mensaje, avisos/twilio.ts).
import express, { Router } from 'express'
import type { Contexto } from '../contexto'
import { guardarRecibido, verificarWebhookResend } from '../lib/casilla'
import { leerSecreto, SECRETOS } from '../lib/parametros'
import { ErrorMP, firmaWebhookValida } from '../comercial/mercadopago'
import { aplicarEventoMP } from '../comercial/suscripciones'
import { avisar } from '../lib/novedades'
import { ahoraMs } from '../lib/fecha'
import { enSegundoPlano } from '../lib/errores'
import { firmaValida, guardarEventoTelemet, procesarEventoTelemet, secretosTelemet, VENTANA_FIRMA_S } from '../avisos/telemet'
import { aplicarEstadoWhatsApp, credencialesTwilio, firmaTwilioValida, guardarWhatsAppRecibido, urlEntrante, urlEstado } from '../avisos/twilio'

const escaparXml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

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

  // Telemet (contrato en docs/pedido-telemet.md 3.3): faltan cabeceras → 400; hora fuera de ±5 min → 401; firma que no
  // coincide con el secreto actual ni con el anterior → 401 (nunca se loguea el secreto ni la firma); formato → 400.
  // Guardado (o repetido) → 200 enseguida, y el aviso al cliente sale en segundo plano. Telemet reintenta todo lo demás.
  r.post('/telemet', async (req, res) => {
    const id = req.get('x-telemet-evento')
    const hora = req.get('x-telemet-hora')
    const firma = req.get('x-telemet-firma')
    if (!id || !hora || !firma || req.cuerpoCrudo === undefined) return void res.status(400).json({ error: 'Faltan cabeceras o el cuerpo JSON' })
    const secretos = await secretosTelemet(ctx)
    if (!secretos.length) return void res.status(503).json({ error: 'Falta cargar el secreto de Telemet' })
    if (!/^\d{1,12}$/.test(hora) || Math.abs(ahoraMs() / 1000 - Number(hora)) > VENTANA_FIRMA_S) return void res.status(401).json({ error: 'Hora fuera de la ventana' })
    if (!firmaValida(req.cuerpoCrudo, hora, firma, secretos)) {
      ctx.integraciones.error('telemet_avisos', 'Llegó un aviso con la firma inválida (¿el secreto cargado es el mismo que tiene Telemet?)')
      return void res.status(401).json({ error: 'Firma inválida' })
    }
    const g = await guardarEventoTelemet(ctx, req.body, id)
    if (!g.ok) return void res.status(400).json({ error: g.error })
    ctx.integraciones.ok('telemet_avisos')
    if (g.nuevo) {
      avisar('avisos')
      enSegundoPlano(ctx.log, 'Aviso de Telemet', () => procesarEventoTelemet(ctx, g.id))
    }
    res.status(200).json({ ok: true, ...(g.nuevo ? {} : { repetido: true }) })
  })

  // Twilio: las respuestas de los clientes al número de WhatsApp de Centinela (sin bot: quedan para leer en Avisos; "BAJA"
  // borra el número) y el estado de cada mensaje. Firma X-Twilio-Signature con el Auth Token, sobre la URL exacta.
  const form = express.urlencoded({ extended: false, limit: '64kb' })
  r.post('/twilio/entrante', form, async (req, res) => {
    const cred = await credencialesTwilio(ctx)
    if (!cred) return void res.status(503).end()
    if (!firmaTwilioValida(urlEntrante(ctx), req.body ?? {}, req.get('x-twilio-signature'), cred.authToken)) return void res.status(403).end()
    const { respuesta } = await guardarWhatsAppRecibido(ctx, req.body ?? {})
    avisar('avisos')
    res.type('text/xml').send(`<?xml version="1.0" encoding="UTF-8"?><Response>${respuesta ? `<Message>${escaparXml(respuesta)}</Message>` : ''}</Response>`)
  })
  r.post('/twilio/estado', form, async (req, res) => {
    const cred = await credencialesTwilio(ctx)
    if (!cred) return void res.status(503).end()
    if (!firmaTwilioValida(urlEstado(ctx), req.body ?? {}, req.get('x-twilio-signature'), cred.authToken)) return void res.status(403).end()
    await aplicarEstadoWhatsApp(ctx, req.body ?? {})
    avisar('avisos')
    res.status(200).end()
  })
  return r
}
