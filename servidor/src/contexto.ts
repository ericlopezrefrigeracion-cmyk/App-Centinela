// Lo que comparten las rutas y las tareas: configuración, log, base, correo, cifrador, sesiones y los usos de las
// integraciones (semáforo). Los tests arman uno con una base de prueba, un correo en memoria y un Telemet falso.
import type { Logger } from 'pino'
import type { Config } from './config'
import type { Db } from './lib/db'
import type { Correo } from './lib/correo'
import type { Cifrador } from './lib/cifrado'
import type { Sesiones } from './auth/sesiones'
import type { UsosIntegraciones } from './lib/integraciones'
import type { AlertaErrores } from './lib/alertaErrores'

export interface Deps {
  config: Config
  log: Logger
  db: Db
  correo: Correo
  cifrador: Cifrador
  /** fetch para hablar con Telemet, AltoqueAds y GA4 (los tests pasan uno falso). */
  fetch?: typeof fetch
  alertaErrores?: AlertaErrores
}

export interface Contexto extends Deps {
  fetch: typeof fetch
  sesiones: Sesiones
  integraciones: UsosIntegraciones
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      usuario?: { id: string; rol: 'superadmin' }
      cuerpoCrudo?: string
    }
  }
}
