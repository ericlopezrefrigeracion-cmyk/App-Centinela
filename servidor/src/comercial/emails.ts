// Emails de lo comercial (Resend, la casilla y la plantilla de siempre): al cliente (pago, factura, despacho, cobro
// rechazado, corte, renovación, baja) y al superadmin. Salen desde la primera dirección de la casilla, con la firma de
// la marca (app.ts). Si Resend rechaza, tira (quien llama decide si reintenta).
import type { Contexto } from '../contexto'
import { plantillaEmail } from '../lib/correo'
import { leerParametro, remitenteDe } from '../lib/parametros'

export interface EmailCliente {
  asunto: string
  titulo: string
  /** Texto plano (se escapa); los párrafos van separados por una línea en blanco. */
  texto: string
  /** El botón: una ruta del dominio (/suscripcion, /admin/clientes/…). */
  boton: { texto: string; ruta: string }
}

async function remitente(ctx: Contexto): Promise<string | undefined> {
  const casilla = await leerParametro(ctx.db, 'casilla').catch(() => [])
  return casilla[0] ? remitenteDe(casilla[0]) : undefined
}

export async function enviarAlCliente(ctx: Contexto, para: string, e: EmailCliente): Promise<void> {
  const marca = (await leerParametro(ctx.db, 'marca')).nombre
  const { html, texto } = plantillaEmail(marca, e.titulo, e.texto, { texto: e.boton.texto, url: `${ctx.config.APP_URL}${e.boton.ruta}` })
  const de = await remitente(ctx)
  await ctx.correo.enviar({ para, ...(de ? { de } : {}), asunto: e.asunto.slice(0, 200), html, texto })
}

/** Al superadmin (la dirección de Configuración → Avisos). Nunca tira: si falla, queda en el log. */
export async function avisarSuperadmin(ctx: Contexto, e: EmailCliente): Promise<void> {
  try {
    const { para } = await leerParametro(ctx.db, 'avisos')
    await enviarAlCliente(ctx, para, e)
  } catch (err) {
    ctx.log.warn({ err }, 'No se pudo avisar al superadmin')
  }
}
