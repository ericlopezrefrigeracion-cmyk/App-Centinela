// Avisos firmados de Telemet (15/12/2026, contrato del informe de Telemet en docs/pedido-telemet.md 3.3): cada alerta de
// un equipo llega por POST /api/webhooks/telemet. El receptor (rutas/webhooks.ts) verifica la firma sobre el cuerpo
// crudo, guarda el aviso (el id es el dedupe: Telemet reintenta con el mismo id y cuerpo) y responde 2xx enseguida; el
// aviso al cliente sale en segundo plano, acá:
//   - Un tipo de aviso o de alerta que no conocemos: queda guardado, en la bitácora, y no se manda nada.
//   - Política de avisos viejos (decisión de Eric del 15/12/2026): si ocurrió hace más de 30 minutos (un reintento
//     tardío), se guarda y sale por email pero no por WhatsApp; y una apertura (temperatura alta, sin conexión…) no se
//     manda si ya llegó el cierre de ese mismo episodio (el orden no está garantizado).
//   - Un solo enviarAviso por aviso: email a todos los destinatarios que manda Telemet y WhatsApp al número del equipo.
//     enviarAviso bloquea los equipos no vigentes.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import type { Contexto } from '../contexto'
import { una } from '../lib/db'
import { registrarBitacora } from '../lib/bitacora'
import { ahora, msEntre, sumarTiempo } from '../lib/fecha'
import { leerSecreto, SECRETOS } from '../lib/parametros'
import { avisar } from '../lib/novedades'
import { clientePorMail, idEquipo } from '../comercial/vigencia'
import { enviarAviso, type Canal, type CanalWhatsApp } from './avisos'
import { CIERRE_DE, esTipoAlerta, mensajeAlerta } from './textos'
import { canalWhatsApp } from './twilio'

/** Diferencia máxima entre la hora del aviso (X-Telemet-Hora) y la nuestra. */
export const VENTANA_FIRMA_S = 300
/** Un aviso que ocurrió hace más que esto sale solo por email. */
export const MINUTOS_AVISO_VIEJO = 30
/** El secreto anterior sigue valiendo estos días después de cargar uno nuevo (rotación sin cortes). */
export const DIAS_SECRETO_ANTERIOR = 7
/** Margen para reconocer el mismo episodio por su `inicio` (los dos avisos lo traen igual; por las dudas). */
const MARGEN_EPISODIO_S = 60

/** La firma de Telemet: "sha256=" + HMAC-SHA256 hex de "<hora>.<cuerpo>" con alguno de los secretos (actual o anterior). */
export function firmaValida(cuerpo: string, hora: string, firma: string, secretos: string[]): boolean {
  const recibida = Buffer.from(firma)
  return secretos.some(s => {
    const esperada = Buffer.from(`sha256=${createHmac('sha256', s).update(`${hora}.${cuerpo}`, 'utf8').digest('hex')}`)
    return esperada.length === recibida.length && timingSafeEqual(esperada, recibida)
  })
}

/** Los secretos que valen hoy: el actual y el anterior si se reemplazó hace menos de DIAS_SECRETO_ANTERIOR. */
export async function secretosTelemet(ctx: Contexto): Promise<string[]> {
  const actual = await leerSecreto(ctx.db, ctx.cifrador, SECRETOS.telemetWebhook)
  const f = await una<{ actualizado_en: Date }>(ctx.db, 'SELECT actualizado_en FROM secretos WHERE clave = $1', [SECRETOS.telemetWebhookAnterior])
  const anterior = f && msEntre(sumarTiempo(f.actualizado_en, { dias: DIAS_SECRETO_ANTERIOR }), ahora()) < 0
    ? await leerSecreto(ctx.db, ctx.cifrador, SECRETOS.telemetWebhookAnterior) : null
  return [actual, anterior].filter((s): s is string => !!s)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const instante = z.iso.datetime({ offset: true })

export const sobreSchema = z.object({
  id: z.string().regex(UUID, 'id inválido'),
  tipo: z.string().min(1).max(60),
  ocurrido_en: instante,
  datos: z.record(z.string(), z.unknown()),
})

export const datosAlertaSchema = z.object({
  alerta_id: z.number().int().nullable().optional(),
  equipo_id: z.string().min(1).max(100),
  serie: z.string().max(40).nullable().optional(),
  nombre_equipo: z.string().max(200).nullable().optional(),
  usuario_id: z.string().max(320).nullable().optional(),
  destinatarios: z.array(z.object({ usuario_id: z.string().max(320).nullable().optional(), mail: z.string().max(320).nullable().optional() })).max(100).default([]),
  tipo: z.string().min(1).max(60),
  valor: z.number().nullable().optional(),
  minimo: z.number().nullable().optional(),
  maximo: z.number().nullable().optional(),
  unidad: z.string().max(10).nullable().optional(),
  inicio: instante.nullable().optional(),
  fin: instante.nullable().optional(),
})
export type DatosAlertaTelemet = z.infer<typeof datosAlertaSchema>

export type ResultadoGuardar = { ok: true; nuevo: boolean; id: string } | { ok: false; error: string }

/** Valida y guarda un aviso. nuevo=false si ese id ya estaba (un reintento o un duplicado). */
export async function guardarEventoTelemet(ctx: Contexto, cuerpo: unknown, idCabecera: string): Promise<ResultadoGuardar> {
  const s = sobreSchema.safeParse(cuerpo)
  if (!s.success) return { ok: false, error: 'El aviso no tiene el formato del contrato' }
  if (s.data.id.toLowerCase() !== idCabecera.trim().toLowerCase()) return { ok: false, error: 'X-Telemet-Evento no coincide con el id del aviso' }
  let alerta: DatosAlertaTelemet | null = null
  if (s.data.tipo === 'alerta') {
    const d = datosAlertaSchema.safeParse(s.data.datos)
    if (!d.success) return { ok: false, error: 'Los datos de la alerta no tienen el formato del contrato' }
    alerta = d.data
  }
  const r = await ctx.db.query(
    `INSERT INTO eventos_telemet (id, tipo, tipo_alerta, equipo_id, nombre_equipo, ocurrido_en, inicio, fin, cuerpo)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (id) DO NOTHING`,
    [s.data.id, s.data.tipo, alerta?.tipo ?? null, alerta ? idEquipo(alerta.equipo_id) : null, alerta?.nombre_equipo ?? null,
      s.data.ocurrido_en, alerta?.inicio ?? null, alerta?.fin ?? null, JSON.stringify(cuerpo)])
  return { ok: true, nuevo: (r.rowCount ?? 0) > 0, id: s.data.id }
}

interface FilaEvento { id: string; tipo: string; ocurrido_en: Date; cuerpo: { datos: Record<string, unknown> } }

async function marcar(ctx: Contexto, id: string, estado: 'procesado' | 'ignorado' | 'error', resultado: Record<string, unknown>) {
  await ctx.db.query('UPDATE eventos_telemet SET estado = $2, resultado = $3, procesado_en = now() WHERE id = $1', [id, estado, JSON.stringify(resultado)])
  avisar('avisos')
}

const mailValido = (m: string | null | undefined): m is string => !!m && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m)

/**
 * Procesa un aviso guardado (una sola vez: solo si sigue "recibido"). `canal` es para los tests; si no viene, el de
 * Twilio con las credenciales de Integraciones.
 */
export async function procesarEventoTelemet(ctx: Contexto, id: string, o: { canal?: CanalWhatsApp | null } = {}): Promise<void> {
  // Se toma el aviso de una vez: dos procesos nunca mandan el mismo.
  const ev = await una<FilaEvento>(ctx.db,
    `UPDATE eventos_telemet SET estado = 'procesando', procesado_en = now()
     WHERE id = $1 AND (estado = 'recibido' OR (estado = 'procesando' AND procesado_en < now() - interval '10 minutes'))
     RETURNING id, tipo, ocurrido_en, cuerpo`, [id])
  if (!ev) return
  try {
    if (ev.tipo !== 'alerta') {
      await registrarBitacora(ctx.db, { accion: 'telemet_aviso_desconocido', entidad: 'evento_telemet', entidadId: ev.id, detalle: { tipo: ev.tipo } })
      return void await marcar(ctx, ev.id, 'ignorado', { motivo: 'tipo_desconocido' })
    }
    const d = datosAlertaSchema.parse(ev.cuerpo.datos)
    const m = mensajeAlerta({
      tipo: d.tipo, nombre_equipo: d.nombre_equipo ?? null, serie: d.serie ?? null, valor: d.valor ?? null, minimo: d.minimo ?? null,
      maximo: d.maximo ?? null, inicio: d.inicio ?? null, fin: d.fin ?? null,
    }, ev.ocurrido_en)
    const equipoId = idEquipo(d.equipo_id)
    if (!m || !esTipoAlerta(d.tipo)) {
      await registrarBitacora(ctx.db, { accion: 'telemet_alerta_desconocida', entidad: 'equipo', entidadId: equipoId, detalle: { evento: ev.id, tipo: d.tipo } })
      return void await marcar(ctx, ev.id, 'ignorado', { motivo: 'tipo_alerta_desconocido' })
    }
    // Una apertura cuyo cierre (mismo equipo, mismo inicio) ya llegó: el episodio terminó, no se avisa.
    const cierre = CIERRE_DE[d.tipo]
    if (cierre && d.inicio) {
      const cerrado = await una(ctx.db,
        `SELECT 1 FROM eventos_telemet WHERE equipo_id = $1 AND tipo = 'alerta' AND tipo_alerta = $2
           AND inicio BETWEEN $3::timestamptz - make_interval(secs => $4) AND $3::timestamptz + make_interval(secs => $4) LIMIT 1`,
        [equipoId, cierre, d.inicio, MARGEN_EPISODIO_S])
      if (cerrado) return void await marcar(ctx, ev.id, 'ignorado', { motivo: 'episodio_cerrado' })
    }
    const viejo = msEntre(ev.ocurrido_en, ahora()) > MINUTOS_AVISO_VIEJO * 60_000
    const numero = await una<{ telefono: string }>(ctx.db, 'SELECT telefono FROM whatsapp_equipos WHERE equipo_id = $1', [equipoId])
    const principal = [d.usuario_id, ...d.destinatarios.map(x => x.mail)].find(mailValido) ?? null
    const copias = [...new Set(d.destinatarios.map(x => x.mail).filter(mailValido).map(x => x.toLowerCase()))].filter(x => x !== principal?.toLowerCase())
    const cliente = await clientePorMail(ctx, { mail: principal, telemetUsuarioId: d.usuario_id ?? null })
    if (!cliente) {
      // Cuenta que todavía no conocemos: enviarAviso no la bloquea (avisos.ts); queda anotado.
      await registrarBitacora(ctx.db, { accion: 'telemet_cuenta_desconocida', entidad: 'equipo', entidadId: equipoId, detalle: { evento: ev.id } })
    }
    const canales: Canal[] = ['email']
    if (numero && !viejo) canales.push('whatsapp')
    const canal = o.canal !== undefined ? o.canal : await canalWhatsApp(ctx)
    const r = await enviarAviso(ctx, {
      tipo: 'alerta_equipo', mail: principal, copias, telemetUsuarioId: d.usuario_id ?? null, equipoId: d.equipo_id,
      telefono: numero?.telefono ?? null, canales, asunto: m.asunto, titulo: m.asunto, texto: m.texto,
      boton: { texto: 'Abrir Centinela', ruta: '/' },
      entidad: { tipo: 'alerta_telemet', id: String(d.alerta_id ?? ev.id) },
      whatsapp: { plantilla: d.tipo, variables: m.variables, eventoId: ev.id },
    }, canal)
    const whatsapp = !numero ? 'sin_numero' : viejo ? 'aviso_viejo' : r.whatsapp
    if (whatsapp === 'sin_canal' && !canal) {
      await registrarBitacora(ctx.db, { accion: 'whatsapp_sin_canal', entidad: 'equipo', entidadId: equipoId, detalle: { plantilla: d.tipo, estado: 'twilio_sin_cargar' } })
    }
    await marcar(ctx, ev.id, 'procesado', { email: r.email, whatsapp, destinatarios: (principal ? 1 : 0) + copias.length, cuentaConocida: !!cliente })
  } catch (err) {
    ctx.log.error({ err, evento: ev.id }, 'No se pudo procesar un aviso de Telemet')
    await marcar(ctx, ev.id, 'error', { motivo: err instanceof Error ? err.message.slice(0, 300) : 'error' }).catch(() => {})
  }
}

/**
 * Los que quedaron sin terminar (la API se reinició entre el guardado y el aviso): "recibido" de hace más de un minuto o
 * "procesando" de hace más de 10. Los retoma la tarea periódica.
 */
export async function procesarPendientesTelemet(ctx: Contexto): Promise<number> {
  const r = await ctx.db.query<{ id: string }>(
    `SELECT id FROM eventos_telemet WHERE (estado = 'recibido' AND recibido_en < now() - interval '1 minute')
       OR (estado = 'procesando' AND procesado_en < now() - interval '10 minutes') ORDER BY recibido_en LIMIT 50`)
  for (const f of r.rows) await procesarEventoTelemet(ctx, f.id)
  return r.rows.length
}

