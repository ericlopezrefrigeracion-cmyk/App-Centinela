// Punto de entrada de la API en producción, con sus tareas: la cola de medición cada minuto, el latido a Web-redes
// cada hora, lo comercial cada 10 minutos (cortes, renovaciones, facturas, Mercado Pago y bajas) y la limpieza diaria
// (sesiones vencidas, cola enviada vieja, bitácora más vieja que la retención y el barrido de pendientes de Mercado Pago),
// y la muestra del servidor cada minuto (pestaña Servidor, D3).
import pino from 'pino'
import { leerConfig } from './config'
import { crearApp } from './app'
import { limpiarBitacora } from './lib/bitacora'
import { crearCifrador } from './lib/cifrado'
import { crearCorreoResend } from './lib/correo'
import { crearDb } from './lib/db'
import { guardarMuestra } from './lib/monitor'
import { fuenteMonitor } from './rutas/adminServidor'
import { ahora, isoDeInstante, selloBsAs } from './lib/fecha'
import { cargarIntegraciones } from './lib/integraciones'
import { mantenerCasilla } from './lib/conexionCasilla'
import { latidoMedicion, limpiarMedicion, procesarMedicion } from './lib/medicion'
import { leerParametro, remitenteDe } from './lib/parametros'
import { barridoDiarioMP, tareasComerciales } from './comercial/tareas'
import { novedades } from './lib/novedades'
import { mantenerWhatsApp } from './avisos/twilio'
import { procesarPendientesTelemet } from './avisos/telemet'

const config = leerConfig()
const log = pino({
  level: config.NODE_ENV === 'production' ? 'info' : 'debug',
  base: { servicio: 'centinela-api' },
  timestamp: () => `,"time":"${isoDeInstante(ahora())}","hora_bsas":"${selloBsAs()}"`,
})

const db = crearDb(config.DATABASE_URL)
// Remitente por defecto: la primera dirección de la casilla (Configuración); se lee al arrancar.
const casilla = await leerParametro(db, 'casilla').catch(() => [])
const remitente = casilla[0] ? remitenteDe(casilla[0]) : 'Centinela <martin@altoque.pro>'
const app = crearApp({ config, log, db, correo: crearCorreoResend(config.RESEND_API_KEY, remitente, log), cifrador: crearCifrador(config.MASTER_KEY) })
const servidor = app.listen(config.PORT, () => log.info({ puerto: config.PORT }, 'API escuchando'))
// Timeout por pedido (ESTANDARES E1): ningún pedido queda colgado más de 2 minutos (Telemet y Mercado Pago ya cortan
// solos a los 8 a 15 s; ARCA factura en las tareas y, a mano, solo con "Reintentar"); las cabeceras tienen que llegar en 20 s.
servidor.requestTimeout = 120_000
servidor.headersTimeout = 20_000
const ctx = app.contexto

// Las redes del proyecto (Web-redes) para el pie de las landings: la copia guardada y un primer pedido, sin esperar
// (la landing sale igual mientras tanto).
void ctx.redes.iniciar()

await cargarIntegraciones(ctx).catch(err => log.error({ err }, 'No se pudieron cargar las integraciones'))

// Toda tarea en segundo plano pasa por ctx.tareas: nunca tira abajo el proceso (el error queda en el log) y la pestaña
// Servidor del superadmin muestra cuándo corrió bien cada una por última vez y su último error.
const tareas = ctx.tareas
const cada = (nombre: string, minutos: number, tarea: () => Promise<unknown>, primeraEnMin?: number) => {
  tareas.definir(nombre, minutos)
  if (primeraEnMin !== undefined) {
    if (primeraEnMin === 0) tareas.correr(nombre, tarea)
    else setTimeout(() => tareas.correr(nombre, tarea), primeraEnMin * 60_000).unref()
  }
  setInterval(() => tareas.correr(nombre, tarea), minutos * 60_000).unref()
}

// Casilla: se conecta sola (webhook único e idempotente) y se sincroniza contra Resend al arrancar (cada deploy) y
// cada hora; si falla, queda en el semáforo, se avisa a Eric una vez y se reintenta en la próxima vuelta.
tareas.definir('Casilla (Resend)', 60)
tareas.correr('Casilla (Resend)', () => mantenerCasilla(ctx, { motivo: 'arranque' }))
setInterval(() => tareas.correr('Casilla (Resend)', () => mantenerCasilla(ctx, { motivo: 'cada_hora' })), 60 * 60_000).unref()

// WhatsApp (15/12/2026, D4): plantillas, su aprobación, el webhook entrante del número y las confirmaciones pendientes,
// al arrancar y cada hora (sin credenciales de Twilio no hace nada). Y los avisos de Telemet que quedaron sin procesar
// si la API se reinició justo después de guardarlos.
cada('WhatsApp (Twilio)', 60, () => mantenerWhatsApp(ctx, 'cada_hora'), 0)
cada('Avisos de Telemet pendientes', 5, () => procesarPendientesTelemet(ctx), 1)
cada('Cola de medición (Web-redes y GA4)', 1, () => procesarMedicion(ctx))
cada('Latido a Web-redes', 60, () => latidoMedicion(ctx), 2)
cada('Tareas comerciales', 10, () => tareasComerciales(ctx), 3)
// Una muestra por minuto para la pestaña Servidor (ESTANDARES D3): 180 días, las viejas se borran en la misma vuelta.
cada('Muestra del servidor', 1, () => guardarMuestra(fuenteMonitor(ctx)))
cada('Limpieza diaria', 24 * 60, async () => {
  await barridoDiarioMP(ctx).catch(err => log.error({ err }, 'Falló el barrido de pendientes de Mercado Pago'))
  await db.query('DELETE FROM sesiones WHERE expira_en < now()')
  await db.query('DELETE FROM tokens_email WHERE expira_en < now()')
  await limpiarMedicion(ctx)
  const borradas = await limpiarBitacora(db)
  if (borradas) log.info({ borradas }, 'Bitácora: filas más viejas que la retención borradas')
})

async function apagar(senal: string) {
  log.info({ senal }, 'Apagando API')
  // Los streams de novedades no terminan solos: se cortan acá (el panel reconecta a la API nueva).
  novedades.cerrar()
  servidor.close()
  await db.end().catch(() => {})
  process.exit(0)
}
process.on('SIGTERM', () => void apagar('SIGTERM'))
process.on('SIGINT', () => void apagar('SIGINT'))
