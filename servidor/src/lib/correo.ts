// Emails con Resend (copia de Web-AltoqueAds, ESTANDARES.md E5): la casilla del personaje (manda y recibe), el aviso
// de cada registro y las alertas. Resend no tira excepción cuando rechaza un envío: devuelve { error }. Se revisa
// siempre, con reintentos. La API key sale de Integraciones (cifrada en la base) o, si no, del .env.
import { randomUUID } from 'node:crypto'
import { Resend } from 'resend'
import type { Logger } from 'pino'
import { AppError } from './errores'
import { ahoraMs, isoDeMs } from './fecha'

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
  /**
   * Verifica una API key nueva ANTES de guardarla: lista un webhook (sin efectos). Exige acceso completo, el mismo que
   * necesitan la casilla (leer recibidos) y su webhook. Si no vale, tira AppError 400 con el motivo.
   */
  verificarClave?(apiKey: string): Promise<void>
  /** Emails recibidos de la cuenta (solo metadatos) desde un instante, para sincronizar la casilla sin webhook. */
  listarRecibidos?(desde: Date): Promise<RecibidoListado[]>
  /** Webhooks de la cuenta de Resend (compartida con los otros proyectos: solo se tocan los de nuestra URL). */
  webhooks?: WebhooksCorreo
}

/** Un email recibido tal como lo lista Resend (GET /emails/receiving): los mismos datos que trae el webhook. */
export interface RecibidoListado {
  email_id: string
  creado: string
  from: string
  to: string[]
  cc?: string[]
  subject?: string
  message_id?: string
  attachments?: { id: string; filename?: string | null; content_type: string; size?: number }[]
}

/** Tope de páginas (de a 100) al listar recibidos: la cuenta es compartida y se corta antes por fecha. */
const PAGINAS_RECIBIDOS = 20

export interface WebhookResend { id: string; endpoint: string; creado: string; habilitado: boolean; eventos: string[] }

/** Lo mínimo de la API de webhooks de Resend (list, get, create, update, remove) que usa la conexión automática de la casilla. */
export interface WebhooksCorreo {
  /** Todos los webhooks de la cuenta (pagina de a 100). Sin secretos: la lista no los trae. */
  listar(): Promise<WebhookResend[]>
  /** Secreto de firma de un webhook (GET /webhooks/{id}). */
  secreto(id: string): Promise<string>
  /** Crea el webhook de email.received y devuelve su id y su secreto. */
  crear(url: string): Promise<{ id: string; secreto: string }>
  /** Lo deja habilitado y con email.received. */
  habilitar(id: string): Promise<void>
  borrar(id: string): Promise<void>
}

const INTENTOS = 3

/** Resend devuelve fechas como "2026-12-04 19:39:25.811231+00" (no ISO): se pasan a ISO para ordenar y comparar. */
export function isoDeResend(t: string): string {
  const ms = Date.parse(t)
  return Number.isNaN(ms) ? t : isoDeMs(ms)
}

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
    async verificarClave(nueva) {
      let error: { message: string; name?: string } | null = null
      try {
        error = (await new Resend(nueva).webhooks.list({ limit: 1 })).error
      } catch (e) {
        error = { message: e instanceof Error ? e.message : String(e) }
      }
      if (!error) return
      const restringida = /restricted|full access|permission/i.test(`${error.name ?? ''} ${error.message}`)
      throw new AppError(400, restringida
        ? 'Esa API key de Resend es de solo envío: la casilla necesita una con acceso completo (Full access). No se guardó.'
        : `Resend no aceptó esa API key (${error.message}). No se guardó.`)
    },
    async listarRecibidos(desde) {
      const lista: RecibidoListado[] = []
      const limite = desde.getTime()
      let after: string | undefined
      for (let pagina = 0; pagina < PAGINAS_RECIBIDOS; pagina++) {
        const { data, error } = await conCliente().emails.receiving.list({ limit: 100, ...(after ? { after } : {}) })
        if (error || !data) throw new AppError(502, `Resend no devolvió los emails recibidos: ${error?.message ?? 'sin datos'}`)
        for (const e of data.data) {
          lista.push({
            email_id: e.id, creado: isoDeResend(e.created_at), from: e.from, to: e.to, ...(e.cc?.length ? { cc: e.cc } : {}), subject: e.subject,
            message_id: e.message_id, attachments: (e.attachments ?? []).map(a => ({ id: a.id, filename: a.filename, content_type: a.content_type, size: a.size })),
          })
        }
        const ultimo = data.data.at(-1)
        if (!data.has_more || !ultimo) break
        // La lista viene de lo más nuevo a lo más viejo: cuando la página ya pasó el límite, no hace falta seguir.
        if (Date.parse(isoDeResend(ultimo.created_at)) < limite) break
        after = ultimo.id
      }
      return lista.filter(e => Date.parse(e.creado) >= limite)
    },
    webhooks: {
      async listar() {
        const todos: WebhookResend[] = []
        let after: string | undefined
        // Tope de páginas por las dudas (100 por página): la cuenta tiene unos pocos.
        for (let pagina = 0; pagina < 50; pagina++) {
          const { data, error } = await conCliente().webhooks.list({ limit: 100, ...(after ? { after } : {}) })
          if (error || !data) throw new AppError(502, `Resend no devolvió los webhooks: ${error?.message ?? 'sin datos'}`)
          todos.push(...data.data.map(w => ({ id: w.id, endpoint: w.endpoint, creado: isoDeResend(w.created_at), habilitado: w.status === 'enabled', eventos: w.events ?? [] })))
          if (!data.has_more || !data.data.length) return todos
          after = data.data.at(-1)!.id
        }
        throw new AppError(502, 'Resend devolvió demasiadas páginas de webhooks')
      },
      async secreto(id) {
        const { data, error } = await conCliente().webhooks.get(id)
        if (error || !data) throw new AppError(502, `Resend no devolvió el webhook: ${error?.message ?? 'sin datos'}`)
        return data.signing_secret
      },
      async crear(url) {
        const { data, error } = await conCliente().webhooks.create({ endpoint: url, events: ['email.received'] })
        if (error || !data) throw new AppError(502, `Resend no creó el webhook: ${error?.message ?? 'sin datos'}`)
        return { id: data.id, secreto: data.signing_secret }
      },
      async habilitar(id) {
        const { error } = await conCliente().webhooks.update(id, { events: ['email.received'], status: 'enabled' })
        if (error) throw new AppError(502, `Resend no actualizó el webhook: ${error.message}`)
      },
      async borrar(id) {
        const { error } = await conCliente().webhooks.remove(id)
        if (error) throw new AppError(502, `Resend no borró el webhook: ${error.message}`)
      },
    },
  }
}

/** Correo de prueba: guarda los mensajes en memoria (tests) y simula los recibidos y los webhooks de la cuenta. */
export function crearCorreoMemoria() {
  const enviados: Mensaje[] = []
  const recibidos = new Map<string, Recibido>()
  // Webhooks de la "cuenta" con su secreto; cada operación espera un poco para que las carreras se noten.
  const cuenta = new Map<string, WebhookResend & { secreto: string }>()
  // Emails recibidos que "lista" Resend (para la sincronización de la casilla).
  const listados: RecibidoListado[] = []
  let creados = 0
  const pausa = () => new Promise(r => setTimeout(r, 5))
  const webhooks: WebhooksCorreo = {
    async listar() { await pausa(); return [...cuenta.values()].map(({ secreto: _s, ...w }) => ({ ...w })) },
    async secreto(id) { await pausa(); const w = cuenta.get(id); if (!w) throw new AppError(502, 'No existe ese webhook'); return w.secreto },
    async crear(url) {
      await pausa()
      creados++
      const id = `wh_${randomUUID()}`
      const secreto = `whsec_${Buffer.from(randomUUID()).toString('base64')}`
      cuenta.set(id, { id, endpoint: url, creado: isoDeMs(ahoraMs() + creados), habilitado: true, eventos: ['email.received'], secreto })
      return { id, secreto }
    },
    async habilitar(id) { await pausa(); const w = cuenta.get(id); if (w) { w.habilitado = true; w.eventos = ['email.received'] } },
    async borrar(id) { await pausa(); cuenta.delete(id) },
  }
  const correo = {
    enviados, recibidos, apiKey: null as string | null, cuenta, webhooks, creados: () => creados, listados,
    /** Las claves que contienen "mala" o "solo-envio" se rechazan, como haría Resend. */
    async verificarClave(k: string) {
      if (k.includes('solo-envio')) throw new AppError(400, 'Esa API key de Resend es de solo envío: la casilla necesita una con acceso completo (Full access). No se guardó.')
      if (k.includes('mala')) throw new AppError(400, 'Resend no aceptó esa API key (API key is invalid). No se guardó.')
    },
    async listarRecibidos(desde: Date) { return listados.filter(e => Date.parse(e.creado) >= desde.getTime()) },
    async enviar(m: Mensaje) { enviados.push(m); return `enviado-${randomUUID()}` },
    configurar(k: string) { correo.apiKey = k },
    async leerRecibido(id: string) {
      const r = recibidos.get(id)
      if (!r) throw new Error('No existe ese email recibido')
      return r
    },
    async adjunto(emailId: string, id: string) { return { url: `https://descarga.prueba/${emailId}/${id}`, nombre: 'foto.png', tipo: 'image/png' } },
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
<p style="font-size:15px;line-height:1.5;margin:0 0 24px">${escapar(texto).replace(/\n/g, '<br>')}</p>
<a href="${escapar(boton.url)}" style="display:inline-block;background:#111;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-size:15px">${escapar(boton.texto)}</a>
</div></body></html>`
  return { html, texto: `${titulo}\n\n${texto}\n\n${boton.texto}: ${boton.url}` }
}
