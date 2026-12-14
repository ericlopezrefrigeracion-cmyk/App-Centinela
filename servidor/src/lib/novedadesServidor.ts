// Canal de novedades, lado servidor (ESTANDARES D12): un bus en memoria del proceso de la API y el stream de
// Server-Sent Events que lo lleva a cada panel abierto. Fuente única: Proyectos/plantillas/novedades/servidor/.
// Solo usa node:http, así que sirve igual con Express o con cualquier otro servidor de Node.
//
// Lo que viaja son NOMBRES de temas ("pedidos", "chat"): nunca datos. Cada conexión dice quién es (usuario y grupos:
// rol, permisos, organización) y cada emisión dice para quién es; si no dice nada, es para todas las conexiones.
//
// Del proyecto queda afuera: autenticar el pedido antes de llamar a `atender` (la misma sesión del panel), decidir
// los grupos y llamar a `emitir` en un punto central de las mutaciones, en los webhooks y en las tareas.
//
// Stream (estándar HTML, "Server-sent events"; proxy según la doc de nginx, ngx_http_proxy_module):
//   - 200 con Content-Type text/event-stream; `Cache-Control: no-cache, no-transform` y `X-Accel-Buffering: no`
//     (nginx no lo junta en su buffer ni lo comprime).
//   - Un comentario (": latido") cada `latidoMs`, más corto que el proxy_read_timeout del proxy.
//   - Cada conexión se corta sola a los `vidaMaxMs` (o antes, con `vidaMs`: cuando vence la sesión que la abrió): el
//     panel vuelve a conectar pasando otra vez por la autenticación, así una sesión revocada no sigue escuchando.
//   - Tope de conexiones por usuario y en total (429); un lector que no lee se corta; `cerrar()` en el apagado.
import type { IncomingMessage, ServerResponse } from 'node:http'

export const TEMA_VALIDO = /^[a-z0-9][a-z0-9-]{0,39}$/
export const EVENTO = 'novedad'

export interface OpcionesNovedades {
  /** Cada cuánto va el comentario que mantiene viva la conexión (20 s). */
  latidoMs?: number
  /** Vida máxima de una conexión (30 min). */
  vidaMaxMs?: number
  /** Conexiones a la vez por usuario: pestañas y dispositivos (5). */
  maxPorUsuario?: number
  /** Conexiones a la vez en total (200). */
  maxTotal?: number
  /** Lo que puede quedar sin leer en una conexión antes de cortarla (64 KB). */
  maxPendienteBytes?: number
}

export interface Quien {
  /** Id del usuario de la sesión. */
  usuario: string
  /** Rol, permisos u organización: lo que el proyecto use para dirigir los avisos. */
  grupos?: readonly string[]
  /** Lo que le queda a la sesión que abrió el stream: la conexión se corta ahí si es antes de la vida máxima. */
  vidaMs?: number
}

/** A quién va un aviso: a un usuario o a un grupo. */
export interface Destino { usuario?: string; grupo?: string }

export interface Novedades {
  /** Avisa que cambió un tema. Sin destinos, a todas las conexiones; con destinos, a las que coincidan con alguno. Devuelve a cuántas llegó. */
  emitir: (tema: string, ...destinos: Destino[]) => number
  /** Deja abierto el stream de un pedido YA autenticado. false si no lo abrió (respondió 429 o 503). */
  atender: (req: IncomingMessage, res: ServerResponse, quien: Quien) => boolean
  /** Apagado: corta todas las conexiones y no acepta más. */
  cerrar: () => void
  conexiones: () => number
}

interface Conexion { res: ServerResponse; usuario: string; grupos: ReadonlySet<string>; vida: ReturnType<typeof setTimeout> }

export function crearNovedades(o: OpcionesNovedades = {}): Novedades {
  const latidoMs = o.latidoMs ?? 20_000
  const vidaMaxMs = o.vidaMaxMs ?? 30 * 60_000
  const maxPorUsuario = o.maxPorUsuario ?? 5
  const maxTotal = o.maxTotal ?? 200
  const maxPendienteBytes = o.maxPendienteBytes ?? 64 * 1024
  const abiertas = new Set<Conexion>()
  let cerrado = false
  let latido: ReturnType<typeof setInterval> | null = null

  const soltar = (c: Conexion) => {
    if (!abiertas.delete(c)) return
    clearTimeout(c.vida)
    if (!abiertas.size && latido) { clearInterval(latido); latido = null }
  }
  const cortar = (c: Conexion) => {
    soltar(c)
    try { c.res.end() } catch { /* ya estaba cerrada */ }
  }
  const escribir = (c: Conexion, texto: string) => {
    try {
      c.res.write(texto)
      // Un lector que no lee (pestaña congelada, red colgada) no acumula memoria: se corta y el panel reconecta.
      if (c.res.writableLength > maxPendienteBytes) { soltar(c); c.res.destroy() }
    } catch { soltar(c) }
  }
  const rechazar = (res: ServerResponse, estado: number, error: string) => {
    res.writeHead(estado, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify({ error }))
    return false
  }

  return {
    conexiones: () => abiertas.size,
    emitir(tema, ...destinos) {
      if (!TEMA_VALIDO.test(tema)) return 0
      let llegaron = 0
      for (const c of [...abiertas]) {
        if (destinos.length && !destinos.some(d => (d.usuario !== undefined && d.usuario === c.usuario) || (d.grupo !== undefined && c.grupos.has(d.grupo)))) continue
        escribir(c, `event: ${EVENTO}\ndata: ${tema}\n\n`)
        llegaron++
      }
      return llegaron
    },
    atender(req, res, quien) {
      if (cerrado) return rechazar(res, 503, 'El servidor se está reiniciando')
      if (abiertas.size >= maxTotal) return rechazar(res, 429, 'Demasiadas conexiones abiertas')
      let delUsuario = 0
      for (const c of abiertas) if (c.usuario === quien.usuario) delUsuario++
      if (delUsuario >= maxPorUsuario) return rechazar(res, 429, 'Demasiadas pestañas abiertas con este usuario')

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
      })
      const vidaMs = Math.max(1_000, Math.min(vidaMaxMs, quien.vidaMs ?? vidaMaxMs))
      const c: Conexion = { res, usuario: quien.usuario, grupos: new Set(quien.grupos ?? []), vida: setTimeout(() => cortar(c), vidaMs) }
      c.vida.unref?.()
      abiertas.add(c)
      const alCerrar = () => soltar(c)
      // 'close' de la respuesta: se cortó la conexión o terminó. (El 'close' del pedido no sirve: en Node salta apenas
      // se termina de leer el pedido, con la respuesta todavía abierta.)
      res.on('close', alCerrar)
      res.on('error', alCerrar)
      req.socket?.setKeepAlive?.(true)
      if (!latido) {
        latido = setInterval(() => { for (const x of [...abiertas]) escribir(x, ': latido\n\n') }, latidoMs)
        latido.unref?.()
      }
      // Primer byte ya: el panel ve "abierto" sin esperar al primer latido.
      escribir(c, ': conectado\n\n')
      return true
    },
    cerrar() {
      cerrado = true
      for (const c of [...abiertas]) cortar(c)
    },
  }
}
