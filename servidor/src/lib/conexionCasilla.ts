// Conexión de la casilla con Resend (ESTANDARES.md D4/D5): el webhook de email.received que apunta a nuestra URL y
// su secreto de firma, guardado cifrado. Es idempotente y se hace sola: al guardar la API key, al arrancar la API (o
// sea, en cada deploy) y cada hora. Nunca hay que tocar un botón. Después de conectar, la casilla se sincroniza contra
// la API de Resend (lo recibido que no entró por el webhook): el webhook es para la inmediatez, no la única vía.
//
// Por qué así: el 04/12/2026 cuatro toques seguidos de "Conectar" crearon cuatro webhooks iguales en Resend y solo
// quedó guardado el secreto del último (los otros tres fallaban la firma en cada correo). Ahora:
//   - Si ya hay un webhook con nuestra URL, se reutiliza (su secreto se lee con GET /webhooks/{id}); no se crea otro.
//   - Si hay más de uno, queda uno (el del secreto guardado, si está; si no, el más viejo) y se borran los sobrantes.
//   - Un candado de Postgres (pg_advisory_xact_lock) pone en fila a dos conexiones simultáneas: la segunda espera y
//     encuentra el webhook que dejó la primera.
// La cuenta de Resend es compartida con los otros proyectos: solo se miran y se tocan los webhooks cuya URL es
// exactamente la nuestra.
import type { Contexto } from '../contexto'
import { registrarBitacora } from './bitacora'
import { sincronizarCasilla } from './casilla'
import type { Cifrador } from './cifrado'
import type { Correo, WebhookResend } from './correo'
import { transaccion, type Db } from './db'
import { ahora, isoDeInstante } from './fecha'
import { leerParametro, leerSecreto, guardarSecreto, secretosCargados, SECRETOS } from './parametros'

/** Número fijo del candado (pg_advisory_xact_lock) de la conexión de la casilla. */
const CANDADO_CASILLA = 4_120_412

export interface ResultadoConexion {
  /** Id del webhook que quedó en Resend. */
  webhookId: string
  /** true si ya existía y se reutilizó; false si hubo que crearlo. */
  reutilizado: boolean
  /** Cuántos webhooks con nuestra URL había antes de conectar. */
  habia: number
  /** Cuántos sobrantes (duplicados) se borraron. */
  borrados: number
  /** true si cambió el secreto guardado. */
  secretoActualizado: boolean
}

/** La URL del webhook propio: siempre la misma, con o sin barra final en APP_URL. */
export function urlWebhookCasilla(appUrl: string): string {
  return `${appUrl.replace(/\/+$/, '')}/api/webhooks/resend`
}

const mismaUrl = (a: string, b: string) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '')

/**
 * Deja en Resend exactamente un webhook de email.received con nuestra URL, habilitado, y su secreto guardado.
 * Lo usan el guardado de la API key, el arranque de la API y cada hora (el deploy lo verifica con dist/verificarCasilla.js).
 */
export async function conectarCasilla(d: { db: Db; cifrador: Cifrador; correo: Correo; appUrl: string }): Promise<ResultadoConexion> {
  const api = d.correo.webhooks
  if (!api) throw new Error('El correo en uso no maneja webhooks')
  const url = urlWebhookCasilla(d.appUrl)
  return transaccion(d.db, async tx => {
    // La segunda conexión simultánea espera acá hasta que la primera termine (el candado se suelta con la transacción).
    await tx.query('SELECT pg_advisory_xact_lock($1)', [CANDADO_CASILLA])
    const propios = (await api.listar()).filter(w => mismaUrl(w.endpoint, url)).sort((x, y) => x.creado.localeCompare(y.creado))
    const guardado = await leerSecreto(tx, d.cifrador, SECRETOS.resendWebhook).catch(() => null)

    let elegido: WebhookResend | null = null
    let secreto: string | null = null
    // Preferir el que ya tiene el secreto guardado (así no cambia nada); si ninguno, el más viejo.
    for (const w of propios) {
      const s = await api.secreto(w.id)
      if (guardado && s === guardado) { elegido = w; secreto = s; break }
      if (!elegido) { elegido = w; secreto = s }
    }

    let reutilizado = true
    if (!elegido || !secreto) {
      const nuevo = await api.crear(url)
      elegido = { id: nuevo.id, endpoint: url, creado: isoDeInstante(ahora()), habilitado: true, eventos: ['email.received'] }
      secreto = nuevo.secreto
      reutilizado = false
    } else if (!elegido.habilitado || !elegido.eventos.includes('email.received')) {
      await api.habilitar(elegido.id)
    }

    let borrados = 0
    for (const w of propios) {
      if (w.id === elegido.id) continue
      await api.borrar(w.id)
      borrados++
    }

    const secretoActualizado = secreto !== guardado
    if (secretoActualizado) await guardarSecreto(tx, d.cifrador, SECRETOS.resendWebhook, secreto)
    return { webhookId: elegido.id, reutilizado, habia: propios.length, borrados, secretoActualizado }
  })
}

/** Con qué clave de Resend se trabaja: la del panel o la del .env. Sin ninguna, la casilla no se conecta. */
async function hayClaveResend(ctx: Contexto): Promise<boolean> {
  return (await secretosCargados(ctx.db)).has(SECRETOS.resendApiKey) || !!ctx.config.RESEND_API_KEY
}

/** Falla en curso (para avisar una sola vez por tanda de fallas, no cada hora). */
let fallaAvisada = false

export interface ResultadoMantenimiento { conexion: ResultadoConexion; nuevos: number }

/**
 * Conecta (idempotente) y sincroniza la casilla; anota el semáforo de Integraciones y la bitácora si algo cambió.
 * Si falla, avisa a Eric por email una vez por tanda y tira el error (quien la llama decide si lo muestra).
 * Sin clave de Resend no hace nada (devuelve null).
 */
export async function mantenerCasilla(ctx: Contexto, quien: { usuarioId?: string | null; ip?: string | null; motivo: string }): Promise<ResultadoMantenimiento | null> {
  if (!(await hayClaveResend(ctx))) return null
  try {
    const conexion = await conectarCasilla({ db: ctx.db, cifrador: ctx.cifrador, correo: ctx.correo, appUrl: ctx.config.APP_URL })
    const { nuevos } = await sincronizarCasilla(ctx)
    ctx.integraciones.ok('casilla')
    if (!conexion.reutilizado || conexion.borrados || conexion.secretoActualizado || nuevos) {
      await registrarBitacora(ctx.db, {
        usuarioId: quien.usuarioId ?? null, ip: quien.ip ?? null, accion: 'casilla_conectada', entidad: 'integracion', entidadId: SECRETOS.resendWebhook,
        detalle: { motivo: quien.motivo, url: urlWebhookCasilla(ctx.config.APP_URL), ...conexion, sincronizados: nuevos },
      })
    }
    if (conexion.borrados || !conexion.reutilizado || nuevos) ctx.log.info({ ...conexion, sincronizados: nuevos, motivo: quien.motivo }, 'Casilla conectada')
    fallaAvisada = false
    return { conexion, nuevos }
  } catch (err) {
    ctx.integraciones.error('casilla', err)
    ctx.log.warn({ err, motivo: quien.motivo }, 'No se pudo conectar la casilla con Resend')
    if (!fallaAvisada) {
      fallaAvisada = true
      await avisarFalla(ctx, err)
    }
    throw err
  }
}

async function avisarFalla(ctx: Contexto, err: unknown): Promise<void> {
  const motivo = (err instanceof Error ? err.message : String(err)).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').slice(0, 300)
  try {
    const { para } = await leerParametro(ctx.db, 'avisos')
    await ctx.correo.enviar({
      para, asunto: 'Centinela: la casilla no se pudo conectar con Resend',
      html: `<p>La casilla de Centinela no se pudo conectar con Resend: ${motivo}</p><p>Se reintenta sola cada hora. Si es la API key, cargá una nueva en Integraciones (con acceso completo).</p>`,
    })
  } catch (e) {
    ctx.log.warn({ err: e }, 'No se pudo avisar la falla de la casilla')
  }
}
