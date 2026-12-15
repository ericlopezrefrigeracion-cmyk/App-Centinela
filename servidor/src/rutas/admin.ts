// Superadmin de Centinela (solo Eric, con Google Authenticator): Registros (los que llegan de la landing, para
// seguirlos), Casilla (ESTANDARES.md D5), Integraciones (D4), Configuración (direcciones de la casilla, avisos y
// medición) y Actividad (D2). Toda mutación queda en la bitácora.
import { Router, type Request } from 'express'
import { z } from 'zod'
import type { Contexto } from '../contexto'
import { autenticar } from '../auth/autenticar'
import { verify } from '@node-rs/argon2'
import { restablecerAutenticador } from '../auth/autenticador'
import { leerBitacora, registrarBitacora, RETENCION_BITACORA } from '../lib/bitacora'
import {
  asuntoBase, asuntoRespuesta, claveHilo, completarContenido, contraparte, direccionDe, htmlDeTexto, type AdjuntoCasilla, type FilaMensaje,
} from '../lib/casilla'
import { filas, transaccion, una } from '../lib/db'
import { ESCENARIOS, type Escenario } from '../lib/demo'
import { TIPOS_AVISO, type TipoAviso } from '../lib/casos'
import { AppError } from '../lib/errores'
import { isoDeInstante } from '../lib/fecha'
import { cargarIntegraciones, estadoIntegraciones } from '../lib/integraciones'
import { mantenerCasilla } from '../lib/conexionCasilla'
import {
  CLAVES_SECRETOS, guardarParametro, guardarSecreto, leerParametro, leerSecreto, remitenteDe, SECRETOS, type ClaveSecreto,
} from '../lib/parametros'
import { redDe, type FilaRegistro } from '../lib/registros'
import { crearClienteMP } from '../comercial/mercadopago'
import { explicarErrorMP } from '../comercial/erroresMP'
import { esFechaValida, inicioDelDiaBsAs, sumarDiasFecha } from '../lib/fecha'

const ULTIMOS = 500
const uuid = z.string().uuid('Id inválido')
const iso = (d: Date | null) => (d ? isoDeInstante(d) : null)

export function rutasAdmin(ctx: Contexto): Router {
  const r = Router()
  const { db, cifrador, correo } = ctx
  r.use(autenticar(ctx))
  const bitacora = (req: Request, accion: string, entidad?: string, entidadId?: string | null, detalle?: unknown) =>
    registrarBitacora(db, { usuarioId: req.usuario!.id, accion, entidad, entidadId, detalle, ip: req.ip })

  // ─── Contadores del menú ─────────────────────────────────────────────────────────────────
  r.get('/resumen', async (_req, res) => {
    const f = await una<{ registros: string; casilla: string; clientes: string; bajas: string }>(db, `SELECT
      (SELECT count(*) FROM registros WHERE NOT prueba AND atendido_en IS NULL) AS registros,
      (SELECT count(*) FROM mensajes_casilla WHERE direccion = 'entrante' AND leido_en IS NULL AND archivado_en IS NULL) AS casilla,
      (SELECT count(DISTINCT s.cliente_id) FROM suscripciones s JOIN clientes c ON c.id = s.cliente_id WHERE c.eliminado_en IS NULL AND NOT c.prueba
         AND (s.mp_pendiente IS NOT NULL OR s.estado = 'pago_rechazado' OR (s.estado NOT IN ('cancelada', 'abandonada')
           AND EXISTS (SELECT 1 FROM licencias l WHERE l.suscripcion_id = s.id AND l.estado = 'por_despachar')))) AS clientes,
      (SELECT count(*) FROM solicitudes_baja WHERE estado = 'error') AS bajas`)
    // Clientes: los que necesitan algo de Eric (despachar, Mercado Pago pendiente, cobro rechazado). Bajas: con error.
    res.json({ registrosSinAtender: Number(f?.registros ?? 0), casillaSinLeer: Number(f?.casilla ?? 0), clientesAtender: Number(f?.clientes ?? 0), bajasConError: Number(f?.bajas ?? 0) })
  })

  // ─── Registros ───────────────────────────────────────────────────────────────────────────
  const mostrarRegistro = (x: FilaRegistro) => ({
    id: x.id, mail: x.mail, nombre: x.nombre, apellido: x.apellido, telefono: x.telefono, estado: x.estado, red: redDe(x.atribucion),
    campana: x.atribucion?.utm?.campaign ?? null, medio: x.atribucion?.utm?.medium ?? null, landing: x.atribucion?.landing ?? null,
    creadoEn: iso(x.creado_en), confirmadoEn: iso(x.confirmado_en), atendidoEn: iso(x.atendido_en), notas: x.notas, prueba: x.prueba,
  })

  r.get('/registros', async (req, res) => {
    const filtro = z.enum(['todos', 'sin_atender', 'pendientes', 'confirmados', 'prueba']).catch('todos').parse(req.query.filtro)
    const donde = {
      todos: 'NOT prueba', sin_atender: 'NOT prueba AND atendido_en IS NULL', pendientes: "NOT prueba AND estado = 'pendiente'",
      confirmados: "NOT prueba AND estado = 'confirmado'", prueba: 'prueba',
    }[filtro]
    const lista = await filas<FilaRegistro>(db, `SELECT * FROM registros WHERE ${donde} ORDER BY creado_en DESC LIMIT ${ULTIMOS}`)
    res.json({ registros: lista.map(mostrarRegistro) })
  })

  const edicionRegistro = z.object({
    notas: z.string().trim().max(2000).nullable().optional(),
    atendido: z.boolean().optional(),
    prueba: z.boolean().optional(),
  })

  r.patch('/registros/:id', async (req, res) => {
    const id = uuid.parse(req.params.id)
    const d = edicionRegistro.parse(req.body)
    const antes = await una<FilaRegistro>(db, 'SELECT * FROM registros WHERE id = $1', [id])
    if (!antes) throw new AppError(404, 'No existe ese registro')
    const despues = await una<FilaRegistro>(db, `UPDATE registros SET
      notas = CASE WHEN $2 THEN $3 ELSE notas END,
      atendido_en = CASE WHEN $4::boolean IS NULL THEN atendido_en WHEN $4 THEN COALESCE(atendido_en, now()) ELSE NULL END,
      prueba = COALESCE($5, prueba)
      WHERE id = $1 RETURNING *`, [id, d.notas !== undefined, d.notas || null, d.atendido ?? null, d.prueba ?? null])
    await bitacora(req, 'registro_editado', 'registro', id, {
      ...(d.notas !== undefined ? { notas: 'cambiadas' } : {}), ...(d.atendido !== undefined ? { atendido: d.atendido } : {}), ...(d.prueba !== undefined ? { prueba: d.prueba } : {}),
    })
    res.json({ registro: mostrarRegistro(despues!) })
  })

  // Borrar (por ejemplo, una prueba). Lo que ya salió a AltoqueAds se borra allá (docs/PROGRESO.md).
  r.delete('/registros/:id', async (req, res) => {
    const id = uuid.parse(req.params.id)
    const x = await una<FilaRegistro>(db, 'DELETE FROM registros WHERE id = $1 RETURNING *', [id])
    if (!x) throw new AppError(404, 'No existe ese registro')
    await bitacora(req, 'registro_eliminado', 'registro', id, { red: redDe(x.atribucion), prueba: x.prueba, estado: x.estado })
    res.json({ ok: true })
  })

  // ─── Casilla ─────────────────────────────────────────────────────────────────────────────
  const mensajesDe = (casilla: string) =>
    filas<FilaMensaje>(db, 'SELECT * FROM mensajes_casilla WHERE casilla = $1 ORDER BY creado_en DESC LIMIT $2', [casilla, ULTIMOS])

  r.get('/casilla', async (req, res) => {
    const direcciones = await leerParametro(db, 'casilla')
    const conectada = !!(await una(db, 'SELECT 1 FROM secretos WHERE clave = $1', [SECRETOS.resendWebhook]))
    const sinLeerPorDireccion = await filas<{ casilla: string; n: string }>(db,
      "SELECT casilla, count(*) AS n FROM mensajes_casilla WHERE direccion = 'entrante' AND leido_en IS NULL AND archivado_en IS NULL GROUP BY casilla")
    const casilla = direccionDe(String(req.query.direccion ?? direcciones[0]?.direccion ?? ''))
    if (!direcciones.some(d => d.direccion === casilla)) throw new AppError(404, 'Esa dirección no es de la casilla')
    const verArchivados = req.query.archivados === '1'
    const hilos = new Map<string, { id: string; con: string; asunto: string; ultimo: string; extracto: string; cantidad: number; sinLeer: number; archivado: boolean }>()
    for (const m of await mensajesDe(casilla)) {
      const clave = claveHilo(m)
      const h = hilos.get(clave) ?? {
        id: m.id, con: contraparte(m), asunto: asuntoBase(m.asunto) || '(sin asunto)', ultimo: isoDeInstante(m.creado_en),
        extracto: (m.texto ?? '').replace(/\s+/g, ' ').slice(0, 140), cantidad: 0, sinLeer: 0, archivado: true,
      }
      h.cantidad++
      if (m.direccion === 'entrante' && !m.leido_en) h.sinLeer++
      if (!m.archivado_en) h.archivado = false
      hilos.set(clave, h)
    }
    const bandeja = [...hilos.values()].filter(h => !h.archivado)
    // Códigos de verificación de las últimas horas (de todas las direcciones), arriba de todo.
    const { horas } = await leerParametro(db, 'codigos')
    const codigos = await filas<FilaMensaje>(db,
      "SELECT * FROM mensajes_casilla WHERE codigo IS NOT NULL AND archivado_en IS NULL AND creado_en > now() - make_interval(hours => $1) ORDER BY creado_en DESC LIMIT 20",
      [horas])
    res.json({
      direccion: casilla, conectada,
      codigos: codigos.map(m => ({ id: m.id, servicio: m.codigo_servicio, codigo: m.codigo, casilla: m.casilla, asunto: m.asunto, llego: isoDeInstante(m.creado_en) })),
      direcciones: direcciones.map(d => ({ ...d, sinLeer: Number(sinLeerPorDireccion.find(x => x.casilla === d.direccion)?.n ?? 0) })),
      sinLeer: bandeja.reduce((s, h) => s + h.sinLeer, 0), archivados: hilos.size - bandeja.length,
      hilos: verArchivados ? [...hilos.values()].filter(h => h.archivado) : bandeja,
    })
  })

  async function delHilo(id: unknown) {
    const base = await una<FilaMensaje>(db, 'SELECT * FROM mensajes_casilla WHERE id = $1', [uuid.parse(id)])
    if (!base) throw new AppError(404, 'No existe ese email')
    const clave = claveHilo(base)
    const otro = `%${contraparte(base)}%`
    const candidatos = await filas<FilaMensaje>(db,
      'SELECT * FROM mensajes_casilla WHERE casilla = $1 AND (de ILIKE $2 OR para ILIKE $2) ORDER BY creado_en ASC LIMIT $3', [base.casilla, otro, ULTIMOS])
    return { base, mensajes: candidatos.filter(m => claveHilo(m) === clave) }
  }

  const paraMostrar = (m: FilaMensaje) => ({
    id: m.id, direccion: m.direccion, de: m.de, para: m.para, cc: m.cc, asunto: m.asunto, texto: m.texto ?? '', creadoEn: isoDeInstante(m.creado_en),
    leido: !!m.leido_en, adjuntos: m.adjuntos,
  })

  // Una conversación completa; al abrirla quedan leídos los recibidos.
  r.get('/casilla/:id', async (req, res) => {
    const hilo = await delHilo(req.params.id)
    const mensajes = await Promise.all(hilo.mensajes.map(m => completarContenido(ctx, m)))
    const sinLeer = mensajes.filter(m => m.direccion === 'entrante' && !m.leido_en).map(m => m.id)
    if (sinLeer.length) await db.query('UPDATE mensajes_casilla SET leido_en = now() WHERE id = ANY($1::uuid[])', [sinLeer])
    res.json({
      casilla: hilo.base.casilla, con: contraparte(hilo.base), asunto: asuntoBase(hilo.base.asunto) || '(sin asunto)',
      archivado: mensajes.every(m => !!m.archivado_en), mensajes: mensajes.map(paraMostrar),
    })
  })

  r.put('/casilla/:id/archivar', async (req, res) => {
    const { archivado } = z.object({ archivado: z.boolean() }).parse(req.body)
    const { base, mensajes } = await delHilo(req.params.id)
    await db.query(`UPDATE mensajes_casilla SET archivado_en = ${archivado ? 'now()' : 'NULL'} WHERE id = ANY($1::uuid[])`, [mensajes.map(m => m.id)])
    await bitacora(req, archivado ? 'email_archivado' : 'email_desarchivado', 'casilla', base.id, { con: contraparte(base), asunto: base.asunto, mensajes: mensajes.length })
    res.json({ ok: true })
  })

  r.delete('/casilla/:id', async (req, res) => {
    const { base, mensajes } = await delHilo(req.params.id)
    // Queda anotado por el id de Resend: la sincronización de la casilla no lo vuelve a traer.
    await transaccion(db, async tx => {
      await tx.query('INSERT INTO casilla_borrados (resend_id) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING', [mensajes.map(m => m.resend_id).filter((x): x is string => !!x)])
      await tx.query('DELETE FROM mensajes_casilla WHERE id = ANY($1::uuid[])', [mensajes.map(m => m.id)])
    })
    await bitacora(req, 'email_eliminado', 'casilla', base.id, { con: contraparte(base), asunto: base.asunto, mensajes: mensajes.length })
    res.json({ ok: true })
  })

  r.put('/casilla/:id/no-leido', async (req, res) => {
    const x = await db.query("UPDATE mensajes_casilla SET leido_en = NULL WHERE id = $1 AND direccion = 'entrante'", [uuid.parse(req.params.id)])
    if (!x.rowCount) throw new AppError(404, 'No existe ese email')
    await bitacora(req, 'email_marcado_no_leido', 'casilla', String(req.params.id))
    res.json({ ok: true })
  })

  // Enlace (temporal, de Resend) para descargar un adjunto de un email recibido.
  r.get('/casilla/:id/adjuntos/:adjunto', async (req, res) => {
    const m = await una<FilaMensaje>(db, 'SELECT * FROM mensajes_casilla WHERE id = $1', [uuid.parse(req.params.id)])
    const adjunto = (m?.adjuntos as AdjuntoCasilla[] | undefined)?.find(a => a.id === req.params.adjunto)
    if (!m?.resend_id || !adjunto) throw new AppError(404, 'No existe ese adjunto')
    if (!correo.adjunto) throw new AppError(503, 'No se pueden leer adjuntos en este momento')
    res.json(await correo.adjunto(m.resend_id, adjunto.id))
  })

  const envioSchema = z.object({
    desde: z.string().trim().toLowerCase().email(),
    para: z.string().trim().toLowerCase().email('Email inválido'),
    asunto: z.string().trim().max(200).default(''),
    texto: z.string().trim().min(1, 'Escribí el mensaje').max(20_000),
    respondeA: uuid.optional(),
  })

  // Escribir o responder, desde la dirección de la casilla elegida (al responder, la misma a la que llegó).
  r.post('/casilla/enviar', async (req, res) => {
    const d = envioSchema.parse(req.body)
    const direcciones = await leerParametro(db, 'casilla')
    const original = d.respondeA ? await una<FilaMensaje>(db, 'SELECT * FROM mensajes_casilla WHERE id = $1', [d.respondeA]) : null
    if (d.respondeA && !original) throw new AppError(404, 'No existe el email que querés responder')
    const desde = direcciones.find(x => x.direccion === (original?.casilla ?? d.desde))
    if (!desde) throw new AppError(400, 'Esa dirección no es de la casilla')
    if (!original && !d.asunto) throw new AppError(400, 'Escribí el asunto')
    const encabezados: Record<string, string> = {}
    if (original?.message_id) {
      encabezados['In-Reply-To'] = original.message_id
      encabezados['References'] = [original.referencias, original.message_id].filter(Boolean).join(' ')
    }
    const asunto = original ? asuntoRespuesta(original.asunto || d.asunto) : d.asunto
    const de = remitenteDe(desde)
    const resendId = await correo.enviar({ para: d.para, de, asunto, html: htmlDeTexto(d.texto), texto: d.texto, ...(Object.keys(encabezados).length ? { encabezados } : {}) })
    const m = await una<{ id: string }>(db,
      `INSERT INTO mensajes_casilla (direccion, casilla, resend_id, de, para, asunto, texto, en_respuesta_a, referencias, leido_en)
       VALUES ('saliente', $1, $2, $3, $4, $5, $6, $7, $8, now()) RETURNING id`,
      [desde.direccion, resendId, de, d.para, asunto, d.texto, encabezados['In-Reply-To'] ?? null, encabezados['References'] ?? null])
    await bitacora(req, 'email_enviado', 'casilla', m!.id, { para: d.para, asunto, desde: desde.direccion })
    res.status(201).json({ id: m!.id })
  })

  // ─── Integraciones ───────────────────────────────────────────────────────────────────────
  r.get('/integraciones', async (_req, res) => {
    res.json(await estadoIntegraciones(ctx))
  })

  const secretoSchema = z.object({ valor: z.string().trim().min(8, 'El valor es muy corto').max(2000) })
  // Cargar o reemplazar un secreto (cifrado). Nunca se devuelve. Cada clave se verifica ANTES de guardarla (si no
  // vale, no se guarda) y lo que se deriva de ella se configura solo: con la de Resend, la casilla se conecta y se
  // sincroniza en el mismo guardado (ESTANDARES.md D4). No hay botones de Probar ni Conectar.
  r.put('/integraciones/:clave', async (req, res) => {
    const clave = z.enum(CLAVES_SECRETOS as [ClaveSecreto, ...ClaveSecreto[]]).parse(req.params.clave)
    const { valor } = secretoSchema.parse(req.body)
    if (clave === SECRETOS.resendWebhook) throw new AppError(400, 'El secreto del webhook se configura solo al guardar la API key de Resend')
    // Twilio se carga junto y verificado (PUT /integraciones/twilio); el secreto anterior de Telemet lo guarda solo la rotación.
    if ([SECRETOS.twilioAccountSid, SECRETOS.twilioAuthToken, SECRETOS.twilioRemitente].includes(clave as never)) throw new AppError(400, 'Las credenciales de Twilio se cargan juntas en la tarjeta de WhatsApp')
    if (clave === SECRETOS.telemetWebhookAnterior) throw new AppError(400, 'El secreto anterior se guarda solo al reemplazar el de Telemet')
    // Secreto de los avisos de Telemet (no se puede verificar: lo prueba el primer aviso firmado). Al reemplazarlo, el
    // anterior sigue valiendo 7 días, así Telemet puede cambiarlo de su lado sin que se pierda ningún aviso.
    if (clave === SECRETOS.telemetWebhook) {
      const anterior = await leerSecreto(db, cifrador, SECRETOS.telemetWebhook).catch(() => null)
      if (anterior && anterior !== valor) await guardarSecreto(db, cifrador, SECRETOS.telemetWebhookAnterior, anterior)
    }
    if (clave === SECRETOS.resendApiKey) {
      if (!valor.startsWith('re_')) throw new AppError(400, 'La API key de Resend empieza con re_')
      if (!correo.verificarClave) throw new AppError(503, 'No se puede verificar la API key en este momento')
      await correo.verificarClave(valor)
    }
    // Mercado Pago: el access token se verifica antes de guardarlo (GET /users/me); el secreto del webhook no se puede
    // verificar (lo prueba el primer aviso firmado que llega).
    if (clave === SECRETOS.mercadoPagoToken) {
      try {
        await (ctx.mp ?? crearClienteMP(valor)).cuenta()
      } catch (e) {
        throw new AppError(400, `Mercado Pago no aceptó ese access token: ${explicarErrorMP(e)} No se guardó.`)
      }
    }
    await guardarSecreto(db, cifrador, clave, valor)
    await bitacora(req, 'integracion_cargada', 'integracion', clave, { verificada: clave !== SECRETOS.ga4ApiSecret && clave !== SECRETOS.mercadoPagoWebhook && clave !== SECRETOS.telemetWebhook })
    if (clave !== SECRETOS.resendApiKey) return void res.json({ ok: true })
    await cargarIntegraciones(ctx)
    ctx.integraciones.ok('resend')
    // La clave ya quedó guardada (es válida); si la casilla no conecta, se ve en el estado y se reintenta sola.
    try {
      const m = await mantenerCasilla(ctx, { usuarioId: req.usuario!.id, ip: req.ip ?? null, motivo: 'clave_guardada' })
      res.json({ ok: true, casilla: { ok: true, sincronizados: m?.nuevos ?? 0 } })
    } catch (e) {
      res.json({ ok: true, casilla: { ok: false, error: e instanceof Error ? e.message : 'No se pudo conectar' } })
    }
  })

  // Solo aparece en el panel cuando la casilla quedó con error: la conexión se reintenta sola cada hora; esto es para
  // no esperar después de arreglar algo en Resend. Es la misma conexión idempotente.
  r.post('/integraciones/casilla/reintentar', async (req, res) => {
    const m = await mantenerCasilla(ctx, { usuarioId: req.usuario!.id, ip: req.ip ?? null, motivo: 'reintento' })
    if (!m) throw new AppError(400, 'Falta cargar la API key de Resend')
    await bitacora(req, 'casilla_reintentada', 'integracion', SECRETOS.resendWebhook, { sincronizados: m.nuevos, borrados: m.conexion.borrados })
    res.json({ ok: true, sincronizados: m.nuevos })
  })

  // ─── Configuración (parámetros) ──────────────────────────────────────────────────────────
  r.get('/configuracion', async (_req, res) => {
    const [casilla, avisos, medicion, codigos] = await Promise.all([leerParametro(db, 'casilla'), leerParametro(db, 'avisos'), leerParametro(db, 'medicion'), leerParametro(db, 'codigos')])
    const [demo, marca, casos, mensaje] = await Promise.all([leerParametro(db, 'demo'), leerParametro(db, 'marca'), leerParametro(db, 'casos'), leerParametro(db, 'mensaje')])
    const [comercial, legales, bitacoraConf] = await Promise.all([leerParametro(db, 'comercial'), leerParametro(db, 'legales'), leerParametro(db, 'bitacora')])
    res.json({ casilla, avisos, medicion, codigos, marca, casos, mensaje, comercial, legales, bitacora: bitacoraConf, demo: { ...demo, claveCargada: !!ctx.config.DEMO_CLAVE } })
  })

  const configSchema = z.object({
    casilla: z.array(z.object({ direccion: z.string().trim().toLowerCase().email(), nombre: z.string().trim().min(1).max(80) })).min(1, 'La casilla necesita al menos una dirección').max(10).optional(),
    avisos: z.object({ para: z.string().trim().toLowerCase().email() }).optional(),
    // Retención de la bitácora (D2): entre 1 y 10 años; el piso de 365 días también lo pone la base.
    bitacora: z.object({ retencionDias: z.coerce.number().int().min(365, 'La actividad se guarda al menos 365 días').max(3650, 'Como máximo 3.650 días (10 años)') }).optional(),
    // Pedido del 04/12/2026: el nombre y el lema (landing, firma de los emails y app). Lema vacío: no se muestra.
    marca: z.object({
      nombre: z.string().trim().min(1, 'Escribí el nombre').max(60),
      lema: z.string().max(120, 'El lema: como máximo 120 caracteres').transform(v => v.replace(/\s+/g, ' ').trim()),
    }).optional(),
    // Pedido del 04/12/2026 (lib/casos.ts): los casos de uso que muestra la landing, con su riesgo y su aviso de ejemplo.
    casos: z.array(z.object({
      nombre: z.string().trim().min(1, 'Escribí el nombre del caso').max(60),
      riesgo: z.string().trim().min(1, 'Escribí el riesgo del caso').max(240, 'El riesgo: como máximo 240 caracteres'),
      portada: z.boolean(),
      aviso: z.object({
        tipo: z.enum(TIPOS_AVISO as [TipoAviso, ...TipoAviso[]]),
        titulo: z.string().trim().min(1, 'Escribí el título del aviso').max(60),
        valor: z.string().trim().max(12),
        detalle: z.string().trim().min(1, 'Escribí el detalle del aviso').max(80),
      }),
    })).min(1, 'Tiene que haber al menos un caso').max(12)
      .refine(l => l.filter(c => c.portada).length <= 3, 'En la portada van como máximo 3 avisos')
      .optional(),
    // Pedido del 05/12/2026 (lib/mensaje.ts): el mensaje central, los pilares y las preguntas de la landing.
    mensaje: z.object({
      central: z.string().trim().min(1, 'Escribí el mensaje central').max(240, 'El mensaje central: como máximo 240 caracteres'),
      pilares: z.array(z.object({
        nombre: z.string().trim().min(1, 'Escribí el nombre del pilar').max(60),
        prueba: z.string().trim().min(1, 'Escribí la prueba del pilar').max(300, 'La prueba: como máximo 300 caracteres'),
      })).min(1, 'Tiene que haber al menos un pilar').max(6),
      preguntas: z.array(z.object({
        pregunta: z.string().trim().min(1, 'Escribí la pregunta').max(140),
        respuesta: z.string().trim().min(1, 'Escribí la respuesta').max(500, 'La respuesta: como máximo 500 caracteres'),
      })).min(1, 'Tiene que haber al menos una pregunta').max(15),
    }).optional(),
    codigos: z.object({
      avisar: z.boolean(),
      horas: z.number().int().min(1).max(720),
      servicios: z.array(z.object({
        nombre: z.string().trim().min(1).max(60),
        dominios: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, 'Dominio inválido')).min(1).max(10),
      })).max(30),
    }).optional(),
    demo: z.object({
      mail: z.string().trim().toLowerCase().email(),
      nombre: z.string().trim().min(1).max(40),
      apellido: z.string().trim().max(40),
      telefono: z.string().trim().max(30),
      equipos: z.array(z.object({
        id: z.string().trim().regex(/^[A-Za-z0-9_-]{1,30}$/, 'El código del equipo lleva letras, números, - o _'),
        nombre: z.string().trim().min(1).max(30),
        descripcion: z.string().trim().max(50),
        ubicacion: z.string().trim().max(40),
        modelo: z.string().trim().max(40),
        minima: z.number().finite(),
        maxima: z.number().finite(),
        setPoint: z.number().finite(),
        retardo: z.number().int().min(0).max(240),
        escenario: z.enum(ESCENARIOS as [Escenario, ...Escenario[]]),
        minutosEscenario: z.number().int().min(0).max(7 * 24 * 60),
      }).refine(e => e.minima < e.setPoint && e.setPoint < e.maxima, 'El punto de ajuste tiene que quedar entre la mínima y la máxima'))
        .min(1).max(6)
        .refine(l => new Set(l.map(e => e.id)).size === l.length, 'Los códigos de los equipos no se pueden repetir'),
    }).optional(),
    medicion: z.object({ ga4MeasurementId: z.string().trim().regex(/^(G-[A-Z0-9]+)?$/, 'El ID de Analytics empieza con G-') }).optional(),
    // Pedido del 08/12/2026 (comercial/precio.ts): precio por equipo, descuento por cantidad, días y el año sin cargo.
    // Un precio nuevo rige para los pedidos nuevos; las suscripciones ya hechas siguen con el suyo.
    comercial: z.object({
      precioMensual: z.number().positive('El precio tiene que ser mayor que cero').max(10_000_000),
      meses: z.number().int().min(1).max(12),
      descuentos: z.array(z.object({ desde: z.number().int().min(2, 'El descuento arranca desde 2 equipos').max(1000), porcentaje: z.number().min(0).max(90) }))
        .max(10).refine(l => new Set(l.map(d => d.desde)).size === l.length, 'Hay dos descuentos desde la misma cantidad'),
      maxPorPedido: z.number().int().min(1).max(500),
      diasGracia: z.number().int().min(1).max(60),
      diasRecordatorioCorte: z.number().int().min(1).max(30),
      diasAvisoRenovacion: z.number().int().min(1).max(60),
      diasCancelarPendienteMP: z.number().int().min(0).max(90),
      diasArrepentimiento: z.number().int().min(10, 'La ley pide al menos 10 días').max(60),
      horasEsperaDatosFactura: z.number().int().min(1).max(240),
      avisosFinSinCargo: z.array(z.number().int().min(1).max(120)).min(1, 'Al menos un aviso antes del fin del año sin cargo').max(6),
      diasMinimosAviso: z.number().int().min(3, 'Al menos 3 días de aviso').max(60),
      gratisExistentes: z.object({ desde: z.string().refine(esFechaValida, 'Fecha AAAA-MM-DD'), hasta: z.string().refine(esFechaValida, 'Fecha AAAA-MM-DD') })
        .refine(g => g.desde < g.hasta, 'El año sin cargo termina después de empezar'),
    }).optional(),
    // D9: subir la versión hace que todos vuelvan a aceptar (ventana en la app y en la página de la suscripción).
    legales: z.object({ version: z.string().refine(esFechaValida, 'La versión es una fecha AAAA-MM-DD') }).optional(),
  })

  r.put('/configuracion', async (req, res) => {
    const d = configSchema.parse(req.body)
    if (d.casilla) await guardarParametro(db, 'casilla', d.casilla)
    if (d.avisos) await guardarParametro(db, 'avisos', d.avisos)
    if (d.bitacora) await guardarParametro(db, 'bitacora', d.bitacora)
    if (d.marca) await guardarParametro(db, 'marca', d.marca)
    if (d.casos) await guardarParametro(db, 'casos', d.casos)
    if (d.mensaje) await guardarParametro(db, 'mensaje', d.mensaje)
    if (d.medicion) await guardarParametro(db, 'medicion', d.medicion)
    if (d.codigos) await guardarParametro(db, 'codigos', d.codigos)
    if (d.demo) await guardarParametro(db, 'demo', d.demo)
    if (d.comercial) {
      const antes = await leerParametro(db, 'comercial')
      await guardarParametro(db, 'comercial', d.comercial)
      // Si cambia el fin del año sin cargo, se mueve el de los clientes de antes que tenían el de la configuración
      // (los corregidos a mano en su ficha no se tocan). Los avisos se vuelven a mandar con la fecha nueva.
      if (antes.gratisExistentes.hasta !== d.comercial.gratisExistentes.hasta) {
        const r = await db.query("UPDATE clientes SET gratis_hasta = $2, aviso_fin_gratis_dias = NULL WHERE origen = 'existente' AND gratis_hasta = $1",
          [antes.gratisExistentes.hasta, d.comercial.gratisExistentes.hasta])
        await bitacora(req, 'sin_cargo_movido', 'parametros', null, { antes: antes.gratisExistentes.hasta, despues: d.comercial.gratisExistentes.hasta, clientes: r.rowCount })
      }
    }
    if (d.legales) await guardarParametro(db, 'legales', d.legales)
    await bitacora(req, 'configuracion_editada', 'parametros', null, { ...d })
    res.json({ ok: true })
  })

  // ─── Bitácora (D2): filtros por fechas (Buenos Aires), qué y texto; de a 100 con "Ver más" ──────────────
  const fechaOpcional = z.string().trim().optional().transform(v => v || null).refine(v => v === null || esFechaValida(v), 'Fecha AAAA-MM-DD')
  const filtroBitacora = z.object({
    desde: fechaOpcional, hasta: fechaOpcional,
    accion: z.string().trim().regex(/^[a-z0-9_]{0,40}$/, 'Acción inválida').optional().transform(v => v || null),
    buscar: z.string().trim().max(100).optional().transform(v => v || null),
    antesDe: z.coerce.number().int().positive().optional(),
  })
  r.get('/bitacora', async (req, res) => {
    const f = filtroBitacora.parse(req.query)
    const [datos, conf] = await Promise.all([
      leerBitacora(db, {
        accion: f.accion, buscar: f.buscar, antesDe: f.antesDe ?? null,
        desde: f.desde ? inicioDelDiaBsAs(f.desde) : null, hasta: f.hasta ? inicioDelDiaBsAs(sumarDiasFecha(f.hasta, 1)) : null,
      }),
      leerParametro(db, 'bitacora'),
    ])
    res.json({ ...datos, retencionDias: Math.max(RETENCION_BITACORA.minimo, conf.retencionDias ?? RETENCION_BITACORA.porDefecto) })
  })

  // ─── Autenticador (D1) ───────────────────────────────────────────────────────────────────
  // Restablece el Google Authenticator de un superadmin (el propio, para cambiar de celular, u otro), con la contraseña
  // de quien lo pide. Borra la clave del autenticador y la contraseña y cierra sus sesiones: vuelve a entrar con
  // "Olvidé mi contraseña" (prueba que tiene el email) y escanea un QR nuevo. Queda en la bitácora.
  r.post('/autenticador/restablecer', async (req, res) => {
    const d = z.object({ email: z.string().trim().toLowerCase().email('Email inválido').max(200).optional().or(z.literal('').transform(() => undefined)), contrasena: z.string().min(1, 'Escribí tu contraseña').max(200) }).parse(req.body)
    const yo = await una<{ id: string; password_hash: string | null }>(db, 'SELECT id, password_hash FROM usuarios WHERE id = $1', [req.usuario!.id])
    if (!yo?.password_hash || !await verify(yo.password_hash, d.contrasena)) {
      await bitacora(req, 'autenticador_restablecer_fallido', 'usuario', req.usuario!.id, { motivo: 'contrasena' })
      throw new AppError(401, 'La contraseña no es correcta.', 'credenciales')
    }
    const objetivo = d.email ? await una<{ id: string; rol: string }>(db, 'SELECT id, rol FROM usuarios WHERE email = $1', [d.email]) : { id: yo.id, rol: 'superadmin' }
    if (!objetivo || objetivo.rol !== 'superadmin') throw new AppError(404, 'No hay un superadmin con ese email.')
    await restablecerAutenticador(db, { usuarioId: objetivo.id, porUsuarioId: yo.id, origen: 'panel', ip: req.ip })
    const propio = objetivo.id === yo.id
    if (propio) ctx.sesiones.limpiar(res)
    res.json({ ok: true, propio })
  })

  return r
}
