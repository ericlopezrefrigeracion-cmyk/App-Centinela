// Medición de los registros (ESTANDARES.md F2, F3, F7, F11): cada registro confirmado sale a AltoqueAds (tipo
// "registro", con la atribución de primer contacto: utm_source = la red del personaje) y a GA4 por Measurement
// Protocol (sign_up), con la cola local y sus reintentos. Nunca frena el registro. Las cuentas de prueba no salen.
import type { Contexto } from '../contexto'
import { crearClienteAltoqueads, type Atribucion } from './altoqueads/index'
import { crearColaPg, limpiarColaPg } from './altoqueads/colaPg'
import { ahoraMs, isoDeMs } from './fecha'
import { leerParametro, leerSecreto, SECRETOS } from './parametros'

interface ConfigMedicion { url: string; token: string | null; ga4: { measurementId: string; apiSecret: string } | null }

/** La configuración en uso: lo cargado en Integraciones manda sobre el .env. */
export async function configMedicion(ctx: Contexto): Promise<ConfigMedicion> {
  const p = await leerParametro(ctx.db, 'medicion')
  const token = (await leerSecreto(ctx.db, ctx.cifrador, SECRETOS.altoqueadsToken).catch(() => null)) ?? ctx.config.PANEL_ANUNCIOS_TOKEN ?? null
  const secretoGa4 = (await leerSecreto(ctx.db, ctx.cifrador, SECRETOS.ga4ApiSecret).catch(() => null)) ?? ctx.config.GA4_API_SECRET ?? null
  const medida = p.ga4MeasurementId || ctx.config.GA4_MEASUREMENT_ID || ''
  return {
    url: p.altoqueadsUrl || ctx.config.PANEL_ANUNCIOS_URL || 'https://ads.altoque.pro/api/ingest/events',
    token,
    ga4: medida && secretoGa4 ? { measurementId: medida, apiSecret: secretoGa4 } : null,
  }
}

function cliente(ctx: Contexto, c: ConfigMedicion) {
  return crearClienteAltoqueads({
    url: c.url, token: c.token ?? '', ga4: c.ga4, cola: crearColaPg(ctx.db, ahoraMs), ahoraMs, isoDeMs, fetch: ctx.fetch,
    log: (mensaje, datos) => ctx.log.warn(datos ?? {}, mensaje),
    // El clic a una red ya lo manda a GA4 el navegador (gtag 'clic_red'): por Measurement Protocol saldría doble.
    sinGa4: ['clic_red'],
  })
}

/** Encola el registro confirmado (AltoqueAds y GA4). */
export async function medirRegistro(ctx: Contexto, r: { id: string; atribucion: Atribucion | null; confirmadoMs: number }): Promise<void> {
  const c = await configMedicion(ctx)
  await cliente(ctx, c).registrar({ id: `registro:${r.id}`, tipo: 'registro', usuario: r.id, orderId: r.id, atribucion: r.atribucion, ocurridoMs: r.confirmadoMs })
}

/**
 * Encola el clic a una red del pie de una landing (ESTANDARES F16): tipo "clic_red" con la red como subtipo, la landing
 * donde fue el clic y el primer contacto de la cookie ak_atrib. AltoqueAds no lo sube a Google Ads (no es conversión).
 */
export async function medirClicRed(ctx: Contexto, c: { id: string; red: string; landing: string | null; atribucion: Atribucion | null }): Promise<void> {
  const cfg = await configMedicion(ctx)
  const atribucion: Atribucion | null = c.landing ? { ...(c.atribucion ?? {}), landing: c.landing } : c.atribucion
  await cliente(ctx, cfg).registrar({ id: `clic_red:${c.id}`, tipo: 'clic_red', subtipo: c.red, atribucion })
}

/** Una vuelta de la cola (cada minuto). Sin token de AltoqueAds, lo pendiente espera en la cola. */
export async function procesarMedicion(ctx: Contexto): Promise<void> {
  const c = await configMedicion(ctx)
  if (!c.token) return
  await cliente(ctx, c).procesar()
}

/** Latido (cada hora): AltoqueAds avisa si el sitio deja de mandar. Anota el semáforo de Integraciones. */
export async function latidoMedicion(ctx: Contexto): Promise<boolean | null> {
  const c = await configMedicion(ctx)
  if (!c.token) return null
  const ok = await cliente(ctx, c).latido()
  if (ok) ctx.integraciones.ok('altoqueads')
  else ctx.integraciones.error('altoqueads', 'AltoqueAds no aceptó el latido (¿token mal cargado?)')
  return ok
}

/** Verifica un token de AltoqueAds ANTES de guardarlo: un latido (lote vacío) con la URL en uso y ese token. */
export async function verificarTokenAltoqueads(ctx: Contexto, token: string): Promise<boolean> {
  const c = await configMedicion(ctx)
  return cliente(ctx, { ...c, token }).latido()
}

export async function limpiarMedicion(ctx: Contexto): Promise<void> {
  await limpiarColaPg(ctx.db, ahoraMs())
}
