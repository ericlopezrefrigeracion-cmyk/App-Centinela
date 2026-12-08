// Punto de entrada de la API en producción, con sus tareas: la cola de medición cada minuto, el latido a Web-redes
// cada hora, lo comercial cada 10 minutos (cortes, renovaciones, facturas, Mercado Pago y bajas) y la limpieza diaria
// (sesiones vencidas, cola enviada vieja, bitácora más vieja que la retención y el barrido de pendientes de Mercado Pago).
import pino from 'pino'
import { leerConfig } from './config'
import { crearApp } from './app'
import { limpiarBitacora } from './lib/bitacora'
import { crearCifrador } from './lib/cifrado'
import { crearCorreoResend } from './lib/correo'
import { crearDb } from './lib/db'
import { enSegundoPlano } from './lib/errores'
import { ahora, isoDeInstante, selloBsAs } from './lib/fecha'
import { cargarIntegraciones } from './lib/integraciones'
import { mantenerCasilla } from './lib/conexionCasilla'
import { latidoMedicion, limpiarMedicion, procesarMedicion } from './lib/medicion'
import { leerParametro, remitenteDe } from './lib/parametros'
import { barridoDiarioMP, tareasComerciales } from './comercial/tareas'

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
const ctx = app.contexto

// Las redes del proyecto (Web-redes) para el pie de las landings: la copia guardada y un primer pedido, sin esperar
// (la landing sale igual mientras tanto).
void ctx.redes.iniciar()

await cargarIntegraciones(ctx).catch(err => log.error({ err }, 'No se pudieron cargar las integraciones'))

// Casilla: se conecta sola (webhook único e idempotente) y se sincroniza contra Resend al arrancar (cada deploy) y
// cada hora; si falla, queda en el semáforo, se avisa a Eric una vez y se reintenta en la próxima vuelta.
const casillaAlDia = (motivo: string) => enSegundoPlano(log, 'casilla', () => mantenerCasilla(ctx, { motivo }))
casillaAlDia('arranque')
setInterval(() => casillaAlDia('cada_hora'), 60 * 60_000).unref()

setInterval(() => enSegundoPlano(log, 'cola de medición', () => procesarMedicion(ctx)), 60_000).unref()
setTimeout(() => enSegundoPlano(log, 'latido Web-redes', () => latidoMedicion(ctx)), 2 * 60_000).unref()
setInterval(() => enSegundoPlano(log, 'latido Web-redes', () => latidoMedicion(ctx)), 60 * 60_000).unref()
setInterval(() => enSegundoPlano(log, 'tareas comerciales', () => tareasComerciales(ctx)), 10 * 60_000).unref()
setTimeout(() => enSegundoPlano(log, 'tareas comerciales', () => tareasComerciales(ctx)), 3 * 60_000).unref()
setInterval(() => enSegundoPlano(log, 'limpieza diaria', async () => {
  await barridoDiarioMP(ctx).catch(err => log.error({ err }, 'Falló el barrido de pendientes de Mercado Pago'))
  await db.query('DELETE FROM sesiones WHERE expira_en < now()')
  await db.query('DELETE FROM tokens_email WHERE expira_en < now()')
  await limpiarMedicion(ctx)
  const borradas = await limpiarBitacora(db)
  if (borradas) log.info({ borradas }, 'Bitácora: filas más viejas que la retención borradas')
}), 24 * 60 * 60_000).unref()

async function apagar(senal: string) {
  log.info({ senal }, 'Apagando API')
  servidor.close()
  await db.end().catch(() => {})
  process.exit(0)
}
process.on('SIGTERM', () => void apagar('SIGTERM'))
process.on('SIGINT', () => void apagar('SIGINT'))
