// Verificación de la casilla para el deploy (solo lee): cuántos webhooks hay en la cuenta de Resend, cuántos con
// nuestra URL, si está habilitado y si el secreto guardado coincide con el de Resend. Imprime solo cantidades y
// true/false: nunca la API key ni el secreto. Sale con 1 si no quedó exactamente uno con el secreto bien.
import { crearCifrador } from './lib/cifrado'
import { crearCorreoResend } from './lib/correo'
import { urlWebhookCasilla } from './lib/conexionCasilla'
import { crearDb } from './lib/db'
import { leerSecreto, SECRETOS } from './lib/parametros'
import pino from 'pino'

const db = crearDb(process.env.DATABASE_URL ?? '', 1)
let ok = false
try {
  const cifrador = crearCifrador(process.env.MASTER_KEY ?? '')
  const clave = (await leerSecreto(db, cifrador, SECRETOS.resendApiKey).catch(() => null)) ?? process.env.RESEND_API_KEY ?? ''
  if (!clave) {
    console.log(JSON.stringify({ resend: false }))
  } else {
    const correo = crearCorreoResend(clave, 'Centinela <martin@altoque.pro>', pino({ level: 'silent' }))
    const url = urlWebhookCasilla(process.env.APP_URL ?? '')
    const todos = await correo.webhooks!.listar()
    const propios = todos.filter(w => w.endpoint.replace(/\/+$/, '') === url)
    const guardado = await leerSecreto(db, cifrador, SECRETOS.resendWebhook).catch(() => null)
    const unico = propios.length === 1 ? propios[0]! : null
    const coincide = !!unico && !!guardado && (await correo.webhooks!.secreto(unico.id)) === guardado
    const recibidos = await db.query("SELECT count(*)::int AS n FROM mensajes_casilla WHERE direccion = 'entrante'")
    ok = propios.length === 1 && coincide && !!unico?.habilitado
    console.log(JSON.stringify({ webhooksCuenta: todos.length, webhooksNuestros: propios.length, habilitado: !!unico?.habilitado, eventoRecibidos: !!unico?.eventos.includes('email.received'), secretoCoincide: coincide, recibidosEnCasilla: recibidos.rows[0].n }))
  }
} finally {
  await db.end()
}
process.exit(ok ? 0 : 1)
