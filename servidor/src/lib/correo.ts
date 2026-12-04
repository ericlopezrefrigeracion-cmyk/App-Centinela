// Emails con Resend (copia de Web-AltoqueAds, ESTANDARES.md E5): la casilla del personaje (manda y recibe), el aviso
// de cada registro y las alertas. Resend no tira excepción cuando rechaza un envío: devuelve { error }. Se revisa
// siempre, con reintentos. La API key sale de Integraciones (cifrada en la base) o, si no, del .env.
import { randomUUID } from 'node:crypto'
import { Resend } from 'resend'
import type { Logger } from 'pino'
import { AppError } from './errores'

export interface Mensaje {
  para: string
  /** Remitente ("Nombre <direccion>"): la dirección de la casilla desde la que sale. Si no viene, el por defecto. */
  de?: string
  asunto: string
  html: string
  /** Texto plano (si no viene, se arma desde el HTML). */
  texto?: string
  /** Encabezados extra (In-Reply-To y References de una respuesta). */
  encabezados?: Record<string, string>
  /** Archivos adjuntos. */
  adjuntos?: { nombre: string; contenido: Uint8Array; tipo: string }[]
}

/** Email recibido en la casilla, leído de Resend (el webhook solo trae los metadatos). */
export interface Recibido {
  texto: string | null
  html: string | null
  encabezados: Record<string, string>
}

export interface Adjunto { url: string; nombre: string | null; tipo: string }

export interface Correo {
  /** Devuelve el id del email en Resend (null si no lo informa). */
  enviar(m: Mensaje): Promise<string | null>
  /** Cambia la API key en uso (cargada desde el superadmin), sin reiniciar. */
  configurar?(apiKey: string): void
  /** Contenido de un email recibido (la API key tiene que tener acceso completo). */
  leerRecibido?(id: string): Promise<Recibido>
  /** Enlace de descarga (temporal) de un adjunto de un email recibido. */
  adjunto?(emailId: string, id: string): Promise<Adjunto>
  /** Crea en Resend el webhook de los emails recibidos y devuelve su secreto de firma. */
  crearWebhook?(url: string): Promise<string>
}

const INTENTOS = 3

/** Versión en texto plano de un email HTML (los filtros de spam desconfían de los que solo traen HTML). */
export function textoPlano(html: string): string {
  return html
    .replace(/<(style|script|head)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, url: string, texto: string) => `${texto.replace(/<[^>]+>/g, '').trim()}: ${url}`)
    .replace(/<\/(p|div|h[1-6]|li|tr)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*/g, '\n\n')
    .trim()
}

export function crearCorreoResend(apiKey: string | undefined, remitente: string, log: Logger): Correo {
  let cliente = apiKey ? new Resend(apiKey) : null
  const conCliente = () => {
    if (!cliente) throw new AppError(503, 'El envío de emails todavía no está configurado. Probá más tarde.', 'email_no_configurado')
    return cliente
  }
  return {
    configurar(nueva) { cliente = new Resend(nueva) },
    async enviar(m) {
      if (!cliente) log.warn({ asunto: m.asunto }, 'Falta la API key de Resend: email no enviado')
      const c = conCliente()
      let ultimo: unknown
      for (let i = 1; i <= INTENTOS; i++) {
        try {
          const { data, error } = await c.emails.send({
            from: m.de ?? remitente, to: m.para, subject: m.asunto, html: m.html, text: m.texto ?? textoPlano(m.html),
            ...(m.encabezados ? { headers: m.encabezados } : {}),
            ...(m.adjuntos?.length ? { attachments: m.adjuntos.map(a => ({ filename: a.nombre, content: Buffer.from(a.contenido), contentType: a.tipo })) } : {}),
          })
          if (!error) return data?.id ?? null
          ultimo = error
        } catch (e) {
          ultimo = e
        }
        log.warn({ intento: i, asunto: m.asunto, err: ultimo }, 'Falló el envío de email')
        if (i < INTENTOS) await new Promise(r => setTimeout(r, 500 * i))
      }
      throw new AppError(502, 'No pudimos enviar el email. Probá de nuevo en unos minutos.', 'email_fallido')
    },
    async leerRecibido(id) {
      const { data, error } = await conCliente().emails.receiving.get(id)
      if (error || !data) throw new Error(`Resend no devolvió el email recibido: ${error?.message ?? 'sin datos'}`)
      const encabezados = Object.fromEntries(Object.entries(data.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]))
      return { texto: data.text, html: data.html, encabezados }
    },
    async adjunto(emailId, id) {
      const { data, error } = await conCliente().emails.receiving.attachments.get({ emailId, id })
      if (error || !data) throw new AppError(502, 'No pudimos traer el adjunto de Resend. Probá de nuevo.')
      return { url: data.download_url, nombre: data.filename ?? null, tipo: data.content_type }
    },
    async crearWebhook(url) {
      const { data, error } = await conCliente().webhooks.create({ endpoint: url, events: ['email.received'] })
      if (error || !data) throw new AppError(502, `Resend no creó el webhook: ${error?.message ?? 'sin datos'}`)
      return data.signing_secret
    },
  }
}

/** Correo de prueba: guarda los mensajes en memoria (tests) y simula los recibidos y el webhook. */
export function crearCorreoMemoria() {
  const enviados: Mensaje[] = []
  const recibidos = new Map<string, Recibido>()
  const correo = {
    enviados, recibidos, apiKey: null as string | null, webhooks: [] as string[], secretoWebhook: 'whsec_c2VjcmV0by1kZS1wcnVlYmEtZGUtMjQtYnl0ZXM=',
    async enviar(m: Mensaje) { enviados.push(m); return `enviado-${randomUUID()}` },
    configurar(k: string) { correo.apiKey = k },
    async leerRecibido(id: string) {
      const r = recibidos.get(id)
      if (!r) throw new Error('No existe ese email recibido')
      return r
    },
    async adjunto(emailId: string, id: string) { return { url: `https://descarga.prueba/${emailId}/${id}`, nombre: 'foto.png', tipo: 'image/png' } },
    async crearWebhook(url: string) { correo.webhooks.push(url); return correo.secretoWebhook },
  }
  return correo satisfies Correo
}

const escapar = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Email simple: título, texto y un botón. */
export function plantillaEmail(marca: string, titulo: string, texto: string, boton: { texto: string; url: string }): { html: string; texto: string } {
  const html = `<!doctype html><html lang="es"><body style="margin:0;background:#f5f5f4;font-family:Arial,sans-serif;color:#111">
<div style="max-width:480px;margin:0 auto;padding:32px 20px">
<p style="font-size:13px;color:#666;margin:0 0 24px">${escapar(marca)}</p>
<h1 style="font-size:22px;margin:0 0 12px">${escapar(titulo)}</h1>
<p style="font-size:15px;line-height:1.5;margin:0 0 24px">${escapar(texto)}</p>
<a href="${escapar(boton.url)}" style="display:inline-block;background:#111;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-size:15px">${escapar(boton.texto)}</a>
</div></body></html>`
  return { html, texto: `${titulo}\n\n${texto}\n\n${boton.texto}: ${boton.url}` }
}
