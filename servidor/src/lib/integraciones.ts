// Integraciones (ESTANDARES.md D4): el estado de todas las claves y conexiones externas en un solo lugar (Resend,
// la casilla, el aviso de registros a Web-redes, GA4, la API de Telemet y la MASTER_KEY, esta solo como estado). Nunca se devuelve un
// valor. Semáforo: Funciona / Con error / Falta cargar / Cargada, sin uso todavía (como Ticketya).
import type { Contexto } from '../contexto'
import { filas, una } from './db'
import { ahora, isoDeInstante, isoDeMs, sumarTiempo } from './fecha'
import { leerParametro, leerSecreto, secretosCargados, SECRETOS, SECRETOS_ARCA } from './parametros'
import { DIAS_SECRETO_ANTERIOR } from '../avisos/telemet'
import { plantillaUsable, webhookEntranteActual } from '../avisos/twilio'
import { PLANTILLAS } from '../avisos/textos'

export type Semaforo = 'falta' | 'ok' | 'error' | 'sin_uso'

export interface UsoIntegracion { ultimoOk: string | null; ultimoError: string | null; error: string | null }

export function crearUsosIntegraciones() {
  const usos = new Map<string, UsoIntegracion>()
  const de = (n: string) => usos.get(n) ?? { ultimoOk: null, ultimoError: null, error: null }
  return {
    ok(nombre: string) { usos.set(nombre, { ...de(nombre), ultimoOk: isoDeInstante(ahora()) }) },
    error(nombre: string, err: unknown) {
      const mensaje = err instanceof Error ? err.message : typeof err === 'object' && err && 'message' in err ? String((err as { message: unknown }).message) : String(err)
      usos.set(nombre, { ...de(nombre), ultimoError: isoDeInstante(ahora()), error: mensaje.slice(0, 300) })
    },
    leer: de,
  }
}
export type UsosIntegraciones = ReturnType<typeof crearUsosIntegraciones>

/** Suma lo que quedó en la base a lo de la memoria: nunca "sin uso" si la base muestra que funcionó. */
export function conLoDeLaBase(u: UsoIntegracion, base: { ok?: string | null; error?: string | null; motivo?: string | null }): UsoIntegracion {
  const mayor = (a: string | null | undefined, b: string | null | undefined) => (!a ? b ?? null : !b ? a : a > b ? a : b)
  const errorBaseMasNuevo = !!base.error && (!u.ultimoError || base.error > u.ultimoError)
  return { ultimoOk: mayor(u.ultimoOk, base.ok), ultimoError: mayor(u.ultimoError, base.error), error: errorBaseMasNuevo ? (base.motivo ?? 'error') : u.error }
}

export function semaforo(u: UsoIntegracion, configurada: boolean): Semaforo {
  if (!configurada) return 'falta'
  if (u.ultimoError && (!u.ultimoOk || u.ultimoError > u.ultimoOk)) return 'error'
  return u.ultimoOk ? 'ok' : 'sin_uso'
}

const VACIO: UsoIntegracion = { ultimoOk: null, ultimoError: null, error: null }
const iso = (d: Date | null | undefined) => (d ? isoDeInstante(d) : null)

/** Al arrancar y al cargarla: la API key de Resend del panel manda sobre la del .env. */
export async function cargarIntegraciones(ctx: Contexto): Promise<void> {
  const k = await leerSecreto(ctx.db, ctx.cifrador, SECRETOS.resendApiKey)
  if (k) ctx.correo.configurar?.(k)
}

export async function estadoIntegraciones(ctx: Contexto) {
  const { db, cifrador, config } = ctx
  const cargados = await secretosCargados(db)
  const cuando = (c: string) => iso(cargados.get(c))
  const mem = (n: string) => ctx.integraciones.leer(n)
  const [ultimoRecibido, ultimoEnviado, colaOk, colaError, ultimoConfirmado, medicion, casilla] = await Promise.all([
    una<{ creado_en: Date }>(db, "SELECT creado_en FROM mensajes_casilla WHERE direccion = 'entrante' ORDER BY creado_en DESC LIMIT 1"),
    una<{ creado_en: Date }>(db, "SELECT creado_en FROM mensajes_casilla WHERE direccion = 'saliente' ORDER BY creado_en DESC LIMIT 1"),
    una<{ creado_ms: string }>(db, "SELECT creado_ms FROM altoqueads_cola WHERE destino = 'altoqueads' AND estado = 'enviado' ORDER BY creado_ms DESC LIMIT 1"),
    una<{ creado_ms: string; error: string | null }>(db, "SELECT creado_ms, error FROM altoqueads_cola WHERE destino = 'altoqueads' AND estado = 'fallido' ORDER BY creado_ms DESC LIMIT 1"),
    una<{ confirmado_en: Date }>(db, "SELECT confirmado_en FROM registros WHERE estado = 'confirmado' ORDER BY confirmado_en DESC LIMIT 1"),
    leerParametro(db, 'medicion'),
    leerParametro(db, 'casilla'),
  ])
  const msIso = (ms: string | undefined) => (ms ? isoDeMs(Number(ms)) : null)
  const [ultimoCobro, ultimaFactura] = await Promise.all([
    una<{ creado_en: Date }>(db, 'SELECT creado_en FROM cobros ORDER BY creado_en DESC LIMIT 1'),
    una<{ creado_en: Date }>(db, "SELECT creado_en FROM facturas WHERE estado = 'autorizada' ORDER BY creado_en DESC LIMIT 1"),
  ])
  const [pendientes, ga4Ok] = await Promise.all([
    una<{ n: string }>(db, "SELECT count(*) AS n FROM altoqueads_cola WHERE estado = 'pendiente'"),
    una<{ creado_ms: string }>(db, "SELECT creado_ms FROM altoqueads_cola WHERE destino = 'ga4' AND estado = 'enviado' ORDER BY creado_ms DESC LIMIT 1"),
  ])

  // MASTER_KEY: funciona si cifra y descifra, y si descifra todo lo guardado.
  let ilegibles = 0
  for (const c of cargados.keys()) { try { await leerSecreto(db, cifrador, c as never) } catch { ilegibles++ } }
  let idaYVuelta = false
  try { idaYVuelta = cifrador.descifrar(cifrador.cifrar('prueba')) === 'prueba' } catch { /* no funciona */ }

  const resendCargada = cargados.has(SECRETOS.resendApiKey) || !!config.RESEND_API_KEY
  // El aviso a Web-redes se configura en el .env (URL y token del proyecto, generado en el panel de Web-redes).
  const redesCargado = !!(config.REDES_REGISTROS_URL && config.REDES_REGISTROS_TOKEN)
  const ga4Cargado = (cargados.has(SECRETOS.ga4ApiSecret) || !!config.GA4_API_SECRET) && !!(medicion.ga4MeasurementId || config.GA4_MEASUREMENT_ID)
  const est = (u: UsoIntegracion, c: boolean) => ({ uso: u, estado: semaforo(u, c) })
  return {
    resend: {
      ...est(conLoDeLaBase(mem('resend'), { ok: iso(ultimoEnviado?.creado_en) }), resendCargada),
      origen: cargados.has(SECRETOS.resendApiKey) ? 'panel' : config.RESEND_API_KEY ? 'servidor' : null,
      actualizada: cuando(SECRETOS.resendApiKey),
    },
    casilla: {
      // Lo anota la conexión automática (al guardar la clave, al arrancar y cada hora) y lo confirma cada recibido.
      ...est(conLoDeLaBase(mem('casilla'), { ok: iso(ultimoRecibido?.creado_en) }), cargados.has(SECRETOS.resendWebhook) || resendCargada),
      direcciones: casilla.map(c => c.direccion), webhookActualizado: cuando(SECRETOS.resendWebhook),
      urlWebhook: `${config.APP_URL}/api/webhooks/resend`, ultimoRecibido: iso(ultimoRecibido?.creado_en),
    },
    // En la cola, el destino "altoqueads" es el aviso a Web-redes (el nombre es del módulo común cliente-altoqueads).
    redes: {
      ...est(conLoDeLaBase(mem('redes'), { ok: msIso(colaOk?.creado_ms), error: msIso(colaError?.creado_ms), motivo: colaError?.error }), redesCargado),
      url: config.REDES_REGISTROS_URL ?? null, pendientes: Number(pendientes?.n ?? 0),
      ultimoRegistro: iso(ultimoConfirmado?.confirmado_en),
    },
    ga4: {
      ...est(conLoDeLaBase(VACIO, { ok: msIso(ga4Ok?.creado_ms) }), ga4Cargado),
      measurementId: medicion.ga4MeasurementId || config.GA4_MEASUREMENT_ID || null, actualizado: cuando(SECRETOS.ga4ApiSecret),
    },
    telemet: { ...est(mem('telemet'), true), url: config.TELEMET_API_URL },
    // Cobro y factura de la suscripción anual (08/12/2026).
    mercadopago: {
      ...est(conLoDeLaBase(mem('mercadopago'), { ok: iso(ultimoCobro?.creado_en) }), cargados.has(SECRETOS.mercadoPagoToken) && cargados.has(SECRETOS.mercadoPagoWebhook)),
      token: cuando(SECRETOS.mercadoPagoToken), webhook: cuando(SECRETOS.mercadoPagoWebhook), urlWebhook: `${config.APP_URL}/api/webhooks/mercadopago`,
    },
    arca: {
      ...est(conLoDeLaBase(mem('arca'), { ok: iso(ultimaFactura?.creado_en) }), cargados.has(SECRETOS_ARCA.certificado) && cargados.has(SECRETOS_ARCA.datos)),
      certificado: cuando(SECRETOS_ARCA.certificado),
    },
    // Alertas de los equipos (15/12/2026): los avisos firmados de Telemet y el WhatsApp por Twilio.
    ...(await estadoAvisos(ctx, cargados, est)),
    claveMaestra: { ...est(conLoDeLaBase(VACIO, idaYVuelta && ilegibles === 0 ? { ok: isoDeInstante(ahora()) } : { error: isoDeInstante(ahora()), motivo: `no descifra ${ilegibles} secretos` }), true), secretos: cargados.size, ilegibles },
  }
}

/** Las dos tarjetas de las alertas: los avisos de Telemet (secreto actual y anterior) y WhatsApp (Twilio y plantillas). */
async function estadoAvisos(ctx: Contexto, cargados: Map<string, Date>, est: (u: UsoIntegracion, c: boolean) => { uso: UsoIntegracion; estado: Semaforo }) {
  const { db, config } = ctx
  const isoD = (d: Date | null | undefined) => (d ? isoDeInstante(d) : null)
  const [ultimoAviso, ultimoWa, ultimoWaError, plantillas, numeros] = await Promise.all([
    una<{ recibido_en: Date }>(db, 'SELECT recibido_en FROM eventos_telemet ORDER BY recibido_en DESC LIMIT 1'),
    una<{ creado_en: Date }>(db, "SELECT creado_en FROM whatsapp_envios WHERE twilio_sid IS NOT NULL AND estado NOT IN ('failed', 'undelivered') ORDER BY creado_en DESC LIMIT 1"),
    una<{ creado_en: Date; error: string | null; estado: string }>(db, "SELECT creado_en, error, estado FROM whatsapp_envios WHERE estado IN ('error', 'failed', 'undelivered') ORDER BY creado_en DESC LIMIT 1"),
    filas<{ clave: string; nombre: string; estado: string; categoria: string | null; motivo: string | null; account_sid: string }>(db, 'SELECT clave, nombre, estado, categoria, motivo, account_sid FROM plantillas_whatsapp'),
    una<{ n: number }>(db, 'SELECT count(*)::int AS n FROM whatsapp_equipos'),
  ])
  const anterior = cargados.get(SECRETOS.telemetWebhookAnterior)
  const anteriorHasta = anterior ? sumarTiempo(anterior, { dias: DIAS_SECRETO_ANTERIOR }) : null
  const twilioCargado = cargados.has(SECRETOS.twilioAccountSid) && cargados.has(SECRETOS.twilioAuthToken) && cargados.has(SECRETOS.twilioRemitente)
  const remitente = twilioCargado ? await leerSecreto(db, ctx.cifrador, SECRETOS.twilioRemitente).catch(() => null) : null
  const plantillasMem = ctx.integraciones.leer('whatsapp_plantillas')
  const envio = conLoDeLaBase(ctx.integraciones.leer('whatsapp'), { ok: isoD(ultimoWa?.creado_en), error: isoD(ultimoWaError?.creado_en), motivo: ultimoWaError ? (ultimoWaError.error ?? ultimoWaError.estado) : null })
  // El semáforo de WhatsApp junta los envíos y la configuración (plantillas y webhook): el error más nuevo manda.
  const whatsapp = plantillasMem.ultimoError && (!envio.ultimoError || plantillasMem.ultimoError > envio.ultimoError)
    ? { ...envio, ultimoError: plantillasMem.ultimoError, error: plantillasMem.error } : envio
  return {
    telemetAvisos: {
      ...est(conLoDeLaBase(ctx.integraciones.leer('telemet_avisos'), { ok: isoD(ultimoAviso?.recibido_en) }), cargados.has(SECRETOS.telemetWebhook)),
      secreto: isoD(cargados.get(SECRETOS.telemetWebhook)),
      anteriorHasta: anteriorHasta && anteriorHasta > ahora() ? isoDeInstante(anteriorHasta) : null,
      urlWebhook: `${config.APP_URL}/api/webhooks/telemet`, ultimoAviso: isoD(ultimoAviso?.recibido_en),
    },
    whatsapp: {
      ...est(whatsapp, twilioCargado),
      remitente, actualizado: isoD(cargados.get(SECRETOS.twilioAccountSid)), numeros: numeros?.n ?? 0,
      webhookEntrante: webhookEntranteActual(),
      plantillas: PLANTILLAS.map(p => {
        const f = plantillas.find(x => x.clave === p.clave && x.nombre === p.nombre)
        return { clave: p.clave, nombre: p.nombre, estado: f?.estado ?? 'sin_crear', categoria: f?.categoria ?? null, motivo: f?.motivo ?? null, usable: !!f && plantillaUsable(f) }
      }),
    },
  }
}
