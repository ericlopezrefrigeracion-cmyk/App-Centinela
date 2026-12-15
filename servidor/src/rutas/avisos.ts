// Alertas de los equipos por WhatsApp y email (15/12/2026):
//   - Superadmin: la sección Avisos (los avisos que llegaron de Telemet, lo que se mandó por WhatsApp y las respuestas
//     al número), los números de un cliente (para su ficha) y las credenciales de Twilio (Integraciones), que se
//     verifican contra Twilio antes de guardarse; al guardarlas se configura solo lo derivado (avisos/twilio.ts).
//   - App de clientes: el número de WhatsApp de un equipo, que solo carga el propietario (lo confirma Telemet con el token
//     de la sesión: GET /app/equipos, rol "propietario"). Al cargarlo sale la confirmación (opt-in).
import { Router, type Request } from 'express'
import { z } from 'zod'
import type { Contexto } from '../contexto'
import { autenticar } from '../auth/autenticar'
import { filas, una } from '../lib/db'
import { AppError } from '../lib/errores'
import { isoDeInstante } from '../lib/fecha'
import { registrarBitacora } from '../lib/bitacora'
import { guardarSecreto, SECRETOS } from '../lib/parametros'
import { equiposDeSesionTelemet } from '../lib/telemet'
import { clienteDeSesion } from '../comercial/clientes'
import { idEquipo } from '../comercial/vigencia'
import { PLANTILLAS } from '../avisos/textos'
import { crearClienteTwilio, enviarConfirmacion, ErrorTwilio, mantenerWhatsApp, normalizarTelefono, plantillaUsable } from '../avisos/twilio'

const iso = (d: Date | null) => (d ? isoDeInstante(d) : null)

export function rutasAdminAvisos(ctx: Contexto): Router {
  const r = Router()
  const { db } = ctx
  const bitacora = (req: Request, accion: string, entidad?: string, entidadId?: string | null, detalle?: unknown) =>
    registrarBitacora(db, { usuarioId: req.usuario!.id, accion, entidad, entidadId, detalle, ip: req.ip })

  // La sección Avisos: lo último que llegó de Telemet, lo que salió por WhatsApp y lo que respondieron. Con "equipo",
  // solo lo de ese equipo (id de Telemet o nombre).
  r.get('/avisos', autenticar(ctx), async (req, res) => {
    const equipo = z.string().trim().max(100).catch('').parse(req.query.equipo ?? '')
    const id = equipo ? idEquipo(equipo) : ''
    const [eventos, envios, recibidos, numeros, plantillas] = await Promise.all([
      filas<{ id: string; tipo: string; tipo_alerta: string | null; equipo_id: string | null; nombre_equipo: string | null; ocurrido_en: Date; recibido_en: Date; estado: string; resultado: unknown }>(db,
        `SELECT id, tipo, tipo_alerta, equipo_id, nombre_equipo, ocurrido_en, recibido_en, estado, resultado FROM eventos_telemet
         WHERE $1 = '' OR equipo_id = $1 OR nombre_equipo ILIKE '%' || $2 || '%' ORDER BY recibido_en DESC LIMIT 200`, [id, equipo]),
      filas<{ id: string; equipo_id: string | null; telefono: string; plantilla: string; estado: string; error: string | null; creado_en: Date }>(db,
        `SELECT id, equipo_id, telefono, plantilla, estado, error, creado_en FROM whatsapp_envios
         WHERE $1 = '' OR equipo_id = $1 ORDER BY creado_en DESC LIMIT 200`, [id]),
      filas<{ id: string; de: string; perfil: string | null; texto: string | null; adjuntos: number; creado_en: Date }>(db,
        'SELECT id, de, perfil, texto, adjuntos, creado_en FROM whatsapp_recibidos ORDER BY creado_en DESC LIMIT 100'),
      una<{ n: number }>(db, 'SELECT count(*)::int AS n FROM whatsapp_equipos'),
      filas<{ clave: string; nombre: string; estado: string; categoria: string | null; motivo: string | null }>(db, 'SELECT clave, nombre, estado, categoria, motivo FROM plantillas_whatsapp'),
    ])
    res.json({
      eventos: eventos.map(e => ({ id: e.id, tipo: e.tipo, tipoAlerta: e.tipo_alerta, equipoId: e.equipo_id, nombreEquipo: e.nombre_equipo, ocurrido: iso(e.ocurrido_en), recibido: iso(e.recibido_en), estado: e.estado, resultado: e.resultado })),
      envios: envios.map(e => ({ id: e.id, equipoId: e.equipo_id, telefono: e.telefono, plantilla: e.plantilla, estado: e.estado, error: e.error, fecha: iso(e.creado_en) })),
      recibidos: recibidos.map(x => ({ id: x.id, de: x.de, perfil: x.perfil, texto: x.texto, adjuntos: x.adjuntos, fecha: iso(x.creado_en) })),
      numeros: numeros?.n ?? 0,
      plantillasAprobadas: plantillas.filter(plantillaUsable).length, plantillasTotal: PLANTILLAS.length,
    })
  })

  // Los números de WhatsApp de los equipos de un cliente y sus últimos envíos (ficha del cliente).
  r.get('/avisos/cliente/:id', autenticar(ctx), async (req, res) => {
    const id = z.uuid().parse(req.params.id)
    const numeros = await filas<{ equipo_id: string; telefono: string; nombre_equipo: string | null; confirmacion: string; confirmacion_en: Date | null; actualizado_en: Date }>(db,
      'SELECT equipo_id, telefono, nombre_equipo, confirmacion, confirmacion_en, actualizado_en FROM whatsapp_equipos WHERE cliente_id = $1 ORDER BY nombre_equipo, equipo_id', [id])
    const envios = numeros.length ? await filas<{ equipo_id: string | null; plantilla: string; estado: string; creado_en: Date }>(db,
      'SELECT equipo_id, plantilla, estado, creado_en FROM whatsapp_envios WHERE equipo_id = ANY($1::text[]) ORDER BY creado_en DESC LIMIT 20', [numeros.map(n => n.equipo_id)]) : []
    res.json({
      numeros: numeros.map(n => ({ equipoId: n.equipo_id, nombre: n.nombre_equipo, telefono: n.telefono, confirmacion: n.confirmacion, confirmacionEn: iso(n.confirmacion_en), actualizado: iso(n.actualizado_en) })),
      envios: envios.map(e => ({ equipoId: e.equipo_id, plantilla: e.plantilla, estado: e.estado, fecha: iso(e.creado_en) })),
    })
  })

  // Credenciales de Twilio (D4): se verifican antes de guardarlas (la cuenta responde y el número es un remitente de
  // WhatsApp de esa cuenta); si no valen, no se guarda nada. Después se configura solo lo derivado.
  const twilioSchema = z.object({
    accountSid: z.string().trim().regex(/^AC[0-9a-fA-F]{32}$/, 'El Account SID empieza con AC y tiene 34 caracteres'),
    authToken: z.string().trim().min(16, 'El Auth Token es muy corto').max(200),
    remitente: z.string().trim().max(40),
  })
  r.put('/integraciones/twilio', autenticar(ctx), async (req, res) => {
    const d = twilioSchema.parse(req.body)
    const remitente = normalizarTelefono(d.remitente)
    if (!remitente) throw new AppError(400, 'El número remitente va con el código de país, por ejemplo +54 9 11 5555 6666.')
    const cliente = crearClienteTwilio(ctx.fetch, d.accountSid, d.authToken)
    try {
      const cuenta = await cliente.cuenta()
      if (cuenta.status && cuenta.status !== 'active') throw new AppError(400, `La cuenta de Twilio no está activa (${cuenta.status}). No se guardó.`)
      const remitentes = await cliente.remitentes()
      if (!remitentes.some(s => s.sender_id === `whatsapp:${remitente}`)) {
        throw new AppError(400, `El número ${remitente} no está dado de alta como remitente de WhatsApp en esa cuenta de Twilio (Messaging → Senders → WhatsApp senders). No se guardó.`)
      }
    } catch (e) {
      if (e instanceof AppError) throw e
      const motivo = e instanceof ErrorTwilio && (e.estado === 401 || e.estado === 403) ? 'el Account SID o el Auth Token no son válidos' : e instanceof Error ? e.message : 'error'
      throw new AppError(400, `Twilio no aceptó las credenciales: ${motivo}. No se guardó.`)
    }
    await guardarSecreto(db, ctx.cifrador, SECRETOS.twilioAccountSid, d.accountSid)
    await guardarSecreto(db, ctx.cifrador, SECRETOS.twilioAuthToken, d.authToken)
    await guardarSecreto(db, ctx.cifrador, SECRETOS.twilioRemitente, remitente)
    await bitacora(req, 'integracion_cargada', 'integracion', 'twilio', { verificada: true, remitente })
    ctx.integraciones.ok('whatsapp')
    try {
      const m = await mantenerWhatsApp(ctx, 'credenciales_guardadas')
      res.json({ ok: true, whatsapp: { ok: true, aprobadas: m?.plantillas.filter(p => p.estado === 'approved').length ?? 0, total: PLANTILLAS.length, webhook: m?.webhook.estado ?? null } })
    } catch (e) {
      res.json({ ok: true, whatsapp: { ok: false, error: e instanceof Error ? e.message : 'No se pudo configurar' } })
    }
  })

  // Solo aparece con error: vuelve a correr la configuración sin esperar la vuelta de cada hora.
  r.post('/integraciones/twilio/reintentar', autenticar(ctx), async (req, res) => {
    const m = await mantenerWhatsApp(ctx, 'reintento')
    if (!m) throw new AppError(400, 'Falta cargar las credenciales de Twilio')
    await bitacora(req, 'whatsapp_reintentado', 'integracion', 'twilio', { webhook: m.webhook.estado })
    res.json({ ok: true })
  })
  return r
}

/** El equipo, si la cuenta de la sesión es su propietaria (lo dice Telemet, con el token de la sesión). */
async function equipoPropio(ctx: Contexto, token: string, equipoId: string): Promise<{ id: string; nombre: string | null }> {
  const equipos = await equiposDeSesionTelemet(ctx.fetch, ctx.config.TELEMET_API_URL, token)
  if (equipos === null) throw new AppError(401, 'Tu sesión venció: abrí la app e ingresá de nuevo.', 'sesion_invalida')
  const e = equipos.find(x => idEquipo(x.id) === idEquipo(equipoId))
  if (!e || e.rol !== 'propietario') throw new AppError(403, 'Solo el propietario del equipo puede cargar el número de WhatsApp.', 'no_propietario')
  return { id: idEquipo(e.id), nombre: e.nombre }
}

export function rutasClienteWhatsApp(ctx: Contexto): Router {
  const r = Router()
  const token = (req: Request) => req.get('authorization')?.replace(/^Bearer\s+/i, '') ?? ''
  const equipoParam = z.string().trim().min(1).max(100)

  r.get('/whatsapp/:equipoId', async (req, res) => {
    await clienteDeSesion(ctx, token(req))
    const e = await equipoPropio(ctx, token(req), equipoParam.parse(req.params.equipoId))
    const f = await una<{ telefono: string; confirmacion: string; confirmacion_en: Date | null }>(ctx.db,
      'SELECT telefono, confirmacion, confirmacion_en FROM whatsapp_equipos WHERE equipo_id = $1', [e.id])
    res.json({ telefono: f?.telefono ?? null, confirmacion: f?.confirmacion ?? null, confirmacionEn: iso(f?.confirmacion_en ?? null) })
  })

  r.put('/whatsapp/:equipoId', async (req, res) => {
    const c = await clienteDeSesion(ctx, token(req))
    const e = await equipoPropio(ctx, token(req), equipoParam.parse(req.params.equipoId))
    const { telefono: escrito } = z.object({ telefono: z.string().max(40) }).parse(req.body)
    const telefono = normalizarTelefono(escrito)
    if (!telefono) throw new AppError(400, 'Escribí el número con el código de país, por ejemplo +54 9 11 5555 6666.')
    const antes = await una<{ telefono: string }>(ctx.db, 'SELECT telefono FROM whatsapp_equipos WHERE equipo_id = $1', [e.id])
    if (antes?.telefono === telefono) return void res.json({ ok: true, telefono, confirmacion: null })
    await ctx.db.query(
      `INSERT INTO whatsapp_equipos (equipo_id, telefono, cliente_id, nombre_equipo, cargado_por) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (equipo_id) DO UPDATE SET telefono = EXCLUDED.telefono, cliente_id = EXCLUDED.cliente_id, nombre_equipo = EXCLUDED.nombre_equipo,
         cargado_por = EXCLUDED.cargado_por, confirmacion = 'pendiente', confirmacion_en = NULL, confirmacion_error = NULL, actualizado_en = now()`,
      [e.id, telefono, c.id, e.nombre, c.mail])
    await registrarBitacora(ctx.db, { accion: 'whatsapp_equipo_cargado', entidad: 'equipo', entidadId: e.id, detalle: { cliente: c.id, cambio: !!antes } })
    const confirmacion = await enviarConfirmacion(ctx, e.id).catch(err => { ctx.log.warn({ err }, 'No salió la confirmación del número'); return 'error' as const })
    res.json({ ok: true, telefono, confirmacion })
  })

  r.delete('/whatsapp/:equipoId', async (req, res) => {
    const c = await clienteDeSesion(ctx, token(req))
    const e = await equipoPropio(ctx, token(req), equipoParam.parse(req.params.equipoId))
    const borrado = await ctx.db.query('DELETE FROM whatsapp_equipos WHERE equipo_id = $1', [e.id])
    if (borrado.rowCount) await registrarBitacora(ctx.db, { accion: 'whatsapp_equipo_quitado', entidad: 'equipo', entidadId: e.id, detalle: { cliente: c.id } })
    res.json({ ok: true })
  })
  return r
}
