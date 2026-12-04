// Casilla de correo del superadmin (ESTANDARES.md D5, copiada de Web-AltoqueAds/Ticketya): las direcciones de la
// casilla (Parámetros "casilla", hoy martin@altoque.pro) reciben y mandan. Lo que llega entra por el webhook de Resend
// (email.received, solo metadatos; firmado con el secreto propio de Centinela) y el contenido se lee con la API de
// Resend; lo que se manda desde el panel se guarda como 'saliente'. Las conversaciones se agrupan por la otra
// dirección y el asunto sin "Re:".
//
// Los webhooks de recepción de Resend son de toda la cuenta (Al toque, Ticketya, AltoqueAds, ClimaDesk y el
// Mayorista reciben los de todos): cada uno guarda solo los de sus direcciones y descarta el resto.
import { Resend } from 'resend'
import type { Contexto } from '../contexto'
import { textoPlano, type Recibido } from './correo'
import { una } from './db'
import { detectarCodigo } from './codigosVerificacion'
import { leerParametro } from './parametros'

const MAXIMO_TEXTO = 100_000

export interface AdjuntoCasilla { id: string; nombre: string | null; tipo: string; tamanio: number | null }

export interface EventoRecibido {
  type: string
  data: {
    email_id: string
    from: string
    to: string[]
    cc?: string[]
    subject?: string
    message_id?: string
    attachments?: { id: string; filename?: string | null; content_type: string; size?: number }[]
  }
}

export interface FilaMensaje {
  id: string; direccion: 'entrante' | 'saliente'; casilla: string; resend_id: string | null; de: string; para: string; cc: string | null
  asunto: string; texto: string | null; message_id: string | null; en_respuesta_a: string | null; referencias: string | null
  adjuntos: AdjuntoCasilla[]; leido_en: Date | null; archivado_en: Date | null; creado_en: Date
  codigo: string | null; codigo_servicio: string | null
}

/** La dirección de un "Nombre <email>" (o el email solo), en minúsculas. */
export function direccionDe(texto: string): string {
  const m = /<([^>]+)>/.exec(texto)
  return (m ? m[1]! : texto).trim().toLowerCase()
}

const escapar = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Asunto sin los "Re:" / "RV:" / "Fwd:" del principio (para agrupar la conversación). */
export function asuntoBase(asunto: string): string {
  return asunto.replace(/^(\s*(re|rv|fw|fwd|reenviar)\s*:\s*)+/i, '').trim()
}

export function asuntoRespuesta(asunto: string): string {
  return /^\s*re\s*:/i.test(asunto) ? asunto : `Re: ${asunto}`
}

/** Con quién es la conversación: el que escribió (entrante) o a quién se le escribió (saliente). */
export function contraparte(m: Pick<FilaMensaje, 'direccion' | 'de' | 'para'>): string {
  return direccionDe(m.direccion === 'entrante' ? m.de : m.para)
}

export function claveHilo(m: Pick<FilaMensaje, 'direccion' | 'de' | 'para' | 'asunto'>): string {
  return `${contraparte(m)}|${asuntoBase(m.asunto).toLowerCase()}`
}

/** Verifica la firma del webhook (Svix, secreto whsec_ de Resend) sobre el cuerpo crudo. null si no vale. */
export function verificarWebhookResend(cuerpo: string, h: { id?: string; timestamp?: string; signature?: string }, secreto: string): EventoRecibido | null {
  if (!h.id || !h.timestamp || !h.signature) return null
  try {
    return new Resend('re_solo_para_verificar').webhooks.verify({
      payload: cuerpo, headers: { id: h.id, timestamp: h.timestamp, signature: h.signature }, webhookSecret: secreto,
    }) as unknown as EventoRecibido
  } catch {
    return null
  }
}

/** HTML de un email escrito a mano en el panel (texto plano con saltos de línea). */
export function htmlDeTexto(texto: string): string {
  return `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#0A0A0A">${escapar(texto).replace(/\r?\n/g, '<br>')}</div>`
}

export function textoDeRecibido(r: Recibido): string {
  return (r.texto?.trim() || textoPlano(r.html ?? '')).slice(0, MAXIMO_TEXTO)
}

/** La dirección de la casilla a la que llegó (la primera propia entre los destinatarios), o null si es ajeno. */
export function casillaDestino(d: EventoRecibido['data'], propias: string[]): string | null {
  const set = new Set(propias.map(p => p.toLowerCase()))
  return [...d.to, ...(d.cc ?? [])].map(direccionDe).find(x => set.has(x)) ?? null
}

/** Lee de Resend el contenido de un recibido que todavía no lo tiene (y lo guarda). */
export async function completarContenido(ctx: Contexto, m: FilaMensaje): Promise<FilaMensaje> {
  if (m.texto !== null || !m.resend_id || !ctx.correo.leerRecibido) return m
  try {
    const r = await ctx.correo.leerRecibido(m.resend_id)
    return (await una<FilaMensaje>(ctx.db, 'UPDATE mensajes_casilla SET texto = $2, en_respuesta_a = $3, referencias = $4 WHERE id = $1 RETURNING *',
      [m.id, textoDeRecibido(r), r.encabezados['in-reply-to'] ?? null, r.encabezados['references'] ?? null]))!
  } catch (e) {
    ctx.log.warn({ err: e, id: m.id }, 'No se pudo leer el contenido de un email recibido')
    return m
  }
}

/** Guarda un email recibido (una sola vez aunque Resend reintente). Los de otras direcciones se descartan. */
export async function guardarRecibido(ctx: Contexto, e: EventoRecibido): Promise<{ nuevo: boolean; ajeno?: boolean }> {
  const d = e.data
  const propias = (await leerParametro(ctx.db, 'casilla')).map(c => c.direccion)
  const casilla = casillaDestino(d, propias)
  if (!casilla) return { nuevo: false, ajeno: true }
  let recibido: Recibido | null = null
  try {
    recibido = ctx.correo.leerRecibido ? await ctx.correo.leerRecibido(d.email_id) : null
  } catch (err) {
    ctx.log.warn({ err }, 'No se pudo leer el contenido de un email recibido (¿la API key no tiene acceso completo?)')
  }
  const adjuntos: AdjuntoCasilla[] = (d.attachments ?? []).map(a => ({ id: a.id, nombre: a.filename ?? null, tipo: a.content_type, tamanio: a.size ?? null }))
  const texto = recibido ? textoDeRecibido(recibido) : null
  const config = await leerParametro(ctx.db, 'codigos')
  const hallado = detectarCodigo({ de: d.from, asunto: d.subject ?? '', texto }, config.servicios)
  const r = await ctx.db.query(
    `INSERT INTO mensajes_casilla (direccion, casilla, resend_id, de, para, cc, asunto, texto, message_id, en_respuesta_a, referencias, adjuntos, codigo, codigo_servicio)
     VALUES ('entrante', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT (resend_id) DO NOTHING`,
    [casilla, d.email_id, d.from, d.to.join(', '), d.cc?.length ? d.cc.join(', ') : null, d.subject ?? '', texto,
      d.message_id ?? null, recibido?.encabezados['in-reply-to'] ?? null, recibido?.encabezados['references'] ?? null, JSON.stringify(adjuntos),
      hallado?.codigo ?? null, hallado?.servicio ?? null],
  )
  const nuevo = (r.rowCount ?? 0) > 0
  if (nuevo && hallado && config.avisar) await avisarCodigo(ctx, casilla, hallado.servicio, hallado.codigo)
  return { nuevo }
}

/** Aviso a Eric (la dirección de avisos de Configuración) con el código, para copiarlo. Nunca frena el webhook. */
async function avisarCodigo(ctx: Contexto, casilla: string, servicio: string, codigo: string): Promise<void> {
  try {
    const { para } = await leerParametro(ctx.db, 'avisos')
    await ctx.correo.enviar({
      para,
      asunto: `Código de ${servicio} para ${casilla}: ${codigo}`,
      html: `<p>Llegó un código de verificación de <strong>${escapar(servicio)}</strong> a ${escapar(casilla)}:</p>`
        + `<p style="font-size:28px;font-weight:700;letter-spacing:4px">${escapar(codigo)}</p>`
        + '<p>También está arriba de todo en la Casilla del superadmin de Centinela: https://clientes.telemet.com.ar/admin</p>',
    })
  } catch (err) {
    ctx.log.warn({ err, servicio }, 'No se pudo avisar el código de verificación')
  }
}
