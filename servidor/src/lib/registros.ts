// Registros que llegan desde la landing (/martin) o desde /registro de la app. La cuenta la crea la API de Telemet
// (la app llama a /auth/registro como siempre); este servidor guarda la atribución de primer contacto (ESTANDARES.md
// F2) y, cuando la persona confirma el email e ingresa, comprueba con Telemet que la cuenta es suya y cuenta el
// registro como resultado (aviso a Web-redes y GA4) y le avisa al superadmin, que lo sigue en la sección Registros.
import { z } from 'zod'
import type { Contexto } from '../contexto'
import { atribucionDePedido, type Atribucion } from './altoqueads/index'
import { registrarBitacora } from './bitacora'
import { una } from './db'
import { AppError, enSegundoPlano } from './errores'
import { ahora, formatearFechaHora } from './fecha'
import { medirRegistro } from './medicion'
import { leerParametro, remitenteDe } from './parametros'
import { mailDeSesionTelemet } from './telemet'

export const registroSchema = z.object({
  mail: z.string().trim().toLowerCase().email('Email inválido').max(200),
  nombre: z.string().trim().min(1).max(80),
  apellido: z.string().trim().min(1).max(80),
  telefono: z.string().trim().max(40).optional().nullable(),
  atribucion: z.record(z.string(), z.unknown()).optional().nullable(),
})

export const confirmarSchema = z.object({ token: z.string().min(10).max(4000) })

export interface FilaRegistro {
  id: string; mail: string; nombre: string; apellido: string; telefono: string | null; atribucion: Atribucion | null
  estado: 'pendiente' | 'confirmado'; confirmado_en: Date | null; atendido_en: Date | null; notas: string | null; prueba: boolean; creado_en: Date
}

/** La red de origen para mostrar: utm_source de la atribución, o "directo". */
export function redDe(a: Atribucion | null | undefined): string {
  return a?.utm?.source?.toLowerCase() || (a?.gclid || a?.gbraid || a?.wbraid ? 'google' : 'directo')
}

/** Un registro de prueba: marcado en Registros o que llegó con una campaña "PRUEBA…" (las pruebas de punta a punta). */
export function esRegistroDePrueba(r: Pick<FilaRegistro, 'prueba' | 'atribucion'>): boolean {
  return r.prueba || /^prueba/i.test(r.atribucion?.utm?.campaign ?? '')
}

/**
 * Guarda el registro pendiente de un mail nuevo. Es un pedido público sin verificar (cualquiera puede mandar cualquier
 * mail), así que **nunca modifica un registro que ya existe**, ni pendiente ni confirmado: ni el nombre, ni el
 * teléfono, ni la atribución (ESTANDARES.md "Endpoints públicos"). La atribución es la del primer contacto en el
 * momento del alta (F2) y ahí queda; refrescarla con un pedido posterior dejaría que un tercero le cuelgue a otra
 * persona la campaña que quiera. Si la persona se equivocó de nombre, la cuenta real (la de Telemet) la corrige
 * ella al registrarse allá; lo de acá es solo para el aviso al superadmin.
 */
export async function guardarRegistro(ctx: Contexto, cuerpo: unknown, cookie: string | undefined): Promise<void> {
  const d = registroSchema.parse(cuerpo)
  const atribucion = atribucionDePedido(cookie, (d.atribucion ?? null) as Atribucion | null)
  // ON CONFLICT DO NOTHING: si el mail ya tiene registro (pendiente o confirmado), no se toca nada. La respuesta es la
  // misma en los dos casos, así no sirve para averiguar qué mails se registraron.
  await ctx.db.query(
    `INSERT INTO registros (mail, nombre, apellido, telefono, atribucion) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (mail) DO NOTHING`,
    [d.mail, d.nombre, d.apellido, d.telefono || null, atribucion ? JSON.stringify(atribucion) : null],
  )
}

/**
 * Con el token de acceso de Telemet de quien acaba de confirmar e ingresar: si esa cuenta tiene un registro pendiente,
 * queda confirmado (una sola vez) y sale como resultado. Cualquier otra cuenta (un cliente de antes) no cambia nada.
 */
export async function confirmarRegistro(ctx: Contexto, cuerpo: unknown): Promise<{ confirmado: boolean }> {
  const { token } = confirmarSchema.parse(cuerpo)
  let mail: string | null
  try {
    mail = await mailDeSesionTelemet(ctx.fetch, ctx.config.TELEMET_API_URL, token)
    ctx.integraciones.ok('telemet')
  } catch (e) {
    ctx.integraciones.error('telemet', e)
    throw e
  }
  if (!mail) throw new AppError(401, 'La sesión no es válida', 'sesion_invalida')
  const r = await una<FilaRegistro>(ctx.db,
    "UPDATE registros SET estado = 'confirmado', confirmado_en = now() WHERE mail = $1 AND estado = 'pendiente' RETURNING *", [mail])
  if (!r) return { confirmado: false }
  await registrarBitacora(ctx.db, { accion: 'registro_confirmado', entidad: 'registro', entidadId: r.id, detalle: { red: redDe(r.atribucion) } })
  // Una cuenta de prueba (marcada en Registros o con campaña "PRUEBA…") se le avisa a Web-redes marcada como prueba,
  // que la muestra aparte y no la cuenta; no sale a GA4 ni se le avisa al superadmin.
  const prueba = esRegistroDePrueba(r)
  await medirRegistro(ctx, { id: r.id, atribucion: r.atribucion, confirmadoMs: (r.confirmado_en ?? ahora()).getTime(), prueba })
  if (!prueba) enSegundoPlano(ctx.log, 'aviso de registro', () => avisarRegistro(ctx, r))
  return { confirmado: true }
}

const escapar = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Email al superadmin: quién se registró, por qué red y dónde seguirlo. */
async function avisarRegistro(ctx: Contexto, r: FilaRegistro): Promise<void> {
  const [casilla, avisos] = await Promise.all([leerParametro(ctx.db, 'casilla'), leerParametro(ctx.db, 'avisos')])
  const remitente = casilla[0] ? remitenteDe(casilla[0]) : undefined
  const datos: [string, string][] = [
    ['Nombre', `${r.nombre} ${r.apellido}`], ['Email', r.mail], ['Teléfono', r.telefono ?? '—'], ['Red', redDe(r.atribucion)],
    ['Campaña', r.atribucion?.utm?.campaign ?? '—'], ['Confirmó', r.confirmado_en ? formatearFechaHora(r.confirmado_en) : '—'],
  ]
  const url = `${ctx.config.APP_URL}/admin/registros`
  await ctx.correo.enviar({
    para: avisos.para, ...(remitente ? { de: remitente } : {}),
    asunto: `Registro nuevo en Centinela: ${r.nombre} ${r.apellido}`.slice(0, 200),
    html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;color:#111"><h2>Registro nuevo en Centinela</h2>
<table>${datos.map(([k, v]) => `<tr><td style="padding:4px 8px;color:#555">${k}</td><td style="padding:4px 8px">${escapar(v)}</td></tr>`).join('')}</table>
<p>La cuenta ya está creada y confirmada en la app de clientes. Seguilo desde el superadmin:</p>
<p><a href="${url}" style="display:inline-block;background:#111;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Ver registros</a></p></div>`,
  })
}
