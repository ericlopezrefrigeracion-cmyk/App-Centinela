// Medición de los registros (ESTANDARES.md F2, F3 y la regla de medición de las redes): cada registro confirmado se le
// avisa a Web-redes (tipo "registro", con la atribución de primer contacto: utm_source = la red del personaje y
// utm_content = el ángulo de la publicación) y sale a GA4 por Measurement Protocol (sign_up), con la cola local y sus
// reintentos. Nunca frena el registro.
//
// Desde el 05/12/2026 (Web-redes/docs/una-landing-por-proyecto.md) Centinela no habla más con AltoqueAds: no tiene
// publicidad paga. El aviso reutiliza el módulo cliente-altoqueads (lib/altoqueads) apuntado a Web-redes: el cuerpo es
// el mismo contrato (POST /api/ingest/registros, `{ eventos: [...] }`, Bearer con el token del proyecto que se genera
// en el panel de Web-redes). En la cola, el destino "altoqueads" es ese envío (el nombre es del módulo común).
// URL y token van en el .env del servidor (REDES_REGISTROS_URL y REDES_REGISTROS_TOKEN); sin los dos, el aviso espera
// en la cola y GA4 sale igual. Las cuentas de prueba salen marcadas (subtipo "prueba"): Web-redes las muestra aparte y
// no las cuenta.
import type { Contexto } from '../contexto'
import { crearClienteAltoqueads, type Atribucion, type Cola } from './altoqueads/index'
import { crearColaPg, limpiarColaPg } from './altoqueads/colaPg'
import { ahoraMs, isoDeMs } from './fecha'
import { leerParametro, leerSecreto, SECRETOS } from './parametros'

interface ConfigMedicion { redes: { url: string; token: string } | null; ga4: { measurementId: string; apiSecret: string } | null }

/** La configuración en uso: Web-redes del .env; GA4 de Integraciones (manda) o del .env. */
export async function configMedicion(ctx: Contexto): Promise<ConfigMedicion> {
  const p = await leerParametro(ctx.db, 'medicion')
  const secretoGa4 = (await leerSecreto(ctx.db, ctx.cifrador, SECRETOS.ga4ApiSecret).catch(() => null)) ?? ctx.config.GA4_API_SECRET ?? null
  const medida = p.ga4MeasurementId || ctx.config.GA4_MEASUREMENT_ID || ''
  const url = ctx.config.REDES_REGISTROS_URL
  const token = ctx.config.REDES_REGISTROS_TOKEN
  return {
    redes: url && token ? { url, token } : null,
    ga4: medida && secretoGa4 ? { measurementId: medida, apiSecret: secretoGa4 } : null,
  }
}

/**
 * La cola de Postgres; sin Web-redes configurado, el envío a Web-redes no toma filas (esperan en la cola hasta que se
 * cargue el token) y GA4 sigue saliendo.
 */
export function colaSegunConfig(cola: Cola, conRedes: boolean): Cola {
  if (conRedes) return cola
  return { ...cola, pendientes: (destino, ahora, limite) => (destino === 'altoqueads' ? Promise.resolve([]) : cola.pendientes(destino, ahora, limite)) }
}

function cliente(ctx: Contexto, c: ConfigMedicion) {
  return crearClienteAltoqueads({
    url: c.redes?.url ?? '', token: c.redes?.token ?? '', ga4: c.ga4, cola: colaSegunConfig(crearColaPg(ctx.db, ahoraMs), !!c.redes), ahoraMs, isoDeMs, fetch: ctx.fetch,
    log: (mensaje, datos) => ctx.log.warn(datos ?? {}, mensaje),
  })
}

/** La vuelta de la cola en curso: una sola a la vez en todo el proceso (el aviso inmediato y la de cada minuto no se pisan). */
let vuelta: Promise<void> | null = null
async function procesarCola(ctx: Contexto, c: ConfigMedicion): Promise<void> {
  while (vuelta) await vuelta.catch(() => {})
  vuelta = cliente(ctx, c).procesar().finally(() => { vuelta = null })
  return vuelta
}

/**
 * Encola el registro confirmado (Web-redes y GA4) y lo manda enseguida, en segundo plano. Una cuenta de prueba va solo
 * a Web-redes, marcada como prueba (nunca a GA4).
 */
export async function medirRegistro(ctx: Contexto, r: { id: string; atribucion: Atribucion | null; confirmadoMs: number; prueba?: boolean }): Promise<void> {
  const c = await configMedicion(ctx)
  await cliente(ctx, r.prueba ? { ...c, ga4: null } : c)
    .registrar({ id: `registro:${r.id}`, tipo: 'registro', usuario: r.id, orderId: r.id, atribucion: r.atribucion, ocurridoMs: r.confirmadoMs, ...(r.prueba ? { subtipo: 'prueba' } : {}) })
  // Enseguida y sin esperar: si falla, la vuelta de cada minuto lo reintenta (el cliente nunca tira error).
  void procesarCola(ctx, c)
}

/** Una vuelta de la cola (cada minuto): Web-redes (si está configurado) y GA4. */
export async function procesarMedicion(ctx: Contexto): Promise<void> {
  await procesarCola(ctx, await configMedicion(ctx))
}

/** Latido (cada hora): prueba el token de Web-redes con un lote vacío. Anota el semáforo de Integraciones. */
export async function latidoMedicion(ctx: Contexto): Promise<boolean | null> {
  const c = await configMedicion(ctx)
  if (!c.redes) return null
  const ok = await cliente(ctx, c).latido()
  if (ok) ctx.integraciones.ok('redes')
  else ctx.integraciones.error('redes', 'Web-redes no aceptó el latido (¿token mal cargado en el .env?)')
  return ok
}

export async function limpiarMedicion(ctx: Contexto): Promise<void> {
  await limpiarColaPg(ctx.db, ahoraMs())
}
