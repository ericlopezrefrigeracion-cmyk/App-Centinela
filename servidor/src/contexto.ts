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
import type { FuenteRedes } from './lib/redesProyecto'
import type { ClienteMP } from './comercial/mercadopago'
import type { crearClienteArca } from './lib/arca'
import type { ContadorPeticiones, RegistroTareas } from './lib/monitor'

export interface Deps {
  config: Config
  log: Logger
  db: Db
  correo: Correo
  cifrador: Cifrador
  /** fetch para hablar con Telemet, AltoqueAds y GA4 (los tests pasan uno falso). */
  fetch?: typeof fetch
  alertaErrores?: AlertaErrores
  /** Las redes del proyecto (Web-redes) para el pie de las landings; si no viene, la arma crearApp con REDES_URL. */
  redes?: FuenteRedes
  /** Mercado Pago (los tests pasan uno falso). Sin él, se arma con el access token cargado en Integraciones. */
  mp?: ClienteMP
  /** ARCA (los tests pasan uno falso). Sin él, el cliente real con el certificado cargado en Integraciones. */
  clienteArca?: typeof crearClienteArca
}

export interface Contexto extends Deps {
  fetch: typeof fetch
  sesiones: Sesiones
  integraciones: UsosIntegraciones
  redes: FuenteRedes
  /** Sesiones de la app de clientes ya comprobadas con Telemet (hash del token → cliente), por unos minutos. */
  sesionesClientes: Map<string, { clienteId: string; mail: string; hasta: number }>
  /** Pedidos, errores y tiempos de cada endpoint del minuto (pestaña Servidor, D3). */
  peticiones: ContadorPeticiones
  /** Las tareas en segundo plano con su último resultado (pestaña Servidor). */
  tareas: RegistroTareas
  /** Cuándo arrancó la API (ISO). */
  arranque: string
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
