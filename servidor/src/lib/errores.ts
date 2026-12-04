// Errores con mensaje para quien usa el panel o la landing (ESTANDARES.md E1). Express 5 pasa al manejador los
// rechazos de los handlers async; enSegundoPlano queda para lo que corre fuera de una ruta.
import type { ErrorRequestHandler, RequestHandler } from 'express'
import { ZodError } from 'zod'
import type { Logger } from 'pino'
import type { AlertaErrores } from './alertaErrores'

export class AppError extends Error {
  constructor(public estado: number, mensaje: string, public codigo?: string) {
    super(mensaje)
  }
}

export const noEncontrado: RequestHandler = (_req, res) => {
  res.status(404).json({ error: 'No encontrado' })
}

export function manejadorErrores(log: Logger, alerta?: AlertaErrores): ErrorRequestHandler {
  return (err, req, res, _next) => {
    if (err instanceof AppError) {
      res.status(err.estado).json({ error: err.message, ...(err.codigo ? { codigo: err.codigo } : {}) })
      return
    }
    if (err instanceof ZodError) {
      const primero = err.issues[0]
      res.status(400).json({ error: primero?.message ?? 'Datos inválidos', campo: primero?.path.join('.') })
      return
    }
    if (err?.type === 'entity.parse.failed') { res.status(400).json({ error: 'Datos inválidos' }); return }
    if (err?.type === 'entity.too.large') { res.status(413).json({ error: 'El envío es demasiado grande' }); return }
    log.error({ err, ruta: req.path, metodo: req.method }, 'Error no controlado')
    if (alerta) void alerta.avisar(err, req).catch(() => {})
    res.status(500).json({ error: 'Ocurrió un error inesperado. Probá de nuevo en unos minutos.' })
  }
}

/** Corre una tarea en segundo plano y deja el error en el log (nunca tira abajo el proceso). */
export function enSegundoPlano(log: Logger, nombre: string, tarea: () => Promise<unknown>): void {
  void tarea().catch(err => log.error({ err, tarea: nombre }, 'Falló una tarea en segundo plano'))
}
