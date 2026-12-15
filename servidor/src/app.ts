// Arma la aplicación Express con sus dependencias (los tests pasan una base de prueba, un correo en memoria y un
// fetch falso). Nginx sirve la app de clientes en /, la landing en /martin, el superadmin en /admin y esta API en
// /api, en el mismo dominio. Las cabeceras de seguridad y X-Robots-Tag las pone solo Nginx (ESTANDARES.md C2).
import express from 'express'
import cookieParser from 'cookie-parser'
import { pinoHttp } from 'pino-http'
import type { Contexto, Deps } from './contexto'
import { crearSesiones } from './auth/sesiones'
import { rutasAuth } from './auth/rutas'
import { rutasPublicas } from './rutas/publico'
import { rutasWebhooks } from './rutas/webhooks'
import { rutasAdmin } from './rutas/admin'
import { rutasDemoTelemet } from './rutas/demoTelemet'
import { rutasCliente } from './rutas/cliente'
import { rutasAdminComercial } from './rutas/adminComercial'
import { rutasProxyTelemet } from './rutas/proxyTelemet'
import { manejadorErrores, noEncontrado } from './lib/errores'
import { crearAlertaErrores } from './lib/alertaErrores'
import { crearUsosIntegraciones } from './lib/integraciones'
import { leerParametro } from './lib/parametros'
import { conFirma } from './lib/firmaCorreo'
import { crearRedesCentinela } from './lib/redesLanding'
import { crearContadorPeticiones, crearRegistroTareas } from './lib/monitor'
import { rutasAdminServidor } from './rutas/adminServidor'
import { ahora, isoDeInstante } from './lib/fecha'
import { avisarMutaciones } from './lib/novedades'
import { rutasNovedades } from './rutas/novedades'
import { rutasAdminAvisos, rutasClienteWhatsApp } from './rutas/avisos'

export function crearApp(deps: Deps) {
  const integraciones = crearUsosIntegraciones()
  // Cada email que sale (o falla) queda en el semáforo de Resend. Y sale con la firma de la marca (nombre y lema de
  // Configuración → Marca, pedido del 04/12/2026); si no se puede leer, sale igual, sin firma.
  const enviar = deps.correo.enviar
  const correo = {
    ...deps.correo,
    async enviar(m: Parameters<typeof enviar>[0]) {
      const marca = await leerParametro(deps.db, 'marca').catch(() => null)
      try { const id = await enviar(conFirma(m, marca)); integraciones.ok('resend'); return id } catch (e) { integraciones.error('resend', e); throw e }
    },
  }
  const ctx: Contexto = {
    ...deps, correo, integraciones, fetch: deps.fetch ?? fetch,
    // Las redes del pie de las landings: se refrescan solas en segundo plano (index.ts las inicia al arrancar).
    redes: deps.redes ?? crearRedesCentinela({
      url: deps.config.REDES_URL, db: deps.db, fetch: deps.fetch ?? fetch, avisar: motivo => deps.log.warn({ redes: deps.config.REDES_URL }, motivo),
    }),
    sesionesClientes: new Map(),
    peticiones: crearContadorPeticiones(),
    tareas: crearRegistroTareas(deps.log),
    arranque: isoDeInstante(ahora()),
    sesiones: crearSesiones(deps.db, { jwtSecret: deps.config.JWT_SECRET, produccion: deps.config.NODE_ENV === 'production' }),
  }

  const app = express()
  app.set('trust proxy', 1) // detrás de Nginx: req.ip es la IP real
  app.disable('x-powered-by')
  if (deps.config.NODE_ENV !== 'test') {
    app.use(pinoHttp({
      logger: deps.log,
      // Nunca loguear cookies, tokens ni cuerpos (ESTANDARES.md C7).
      // Ni las firmas de los webhooks de Telemet y Twilio (contrato de Telemet: no se loguea la firma).
      redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]', 'req.headers["x-telemet-firma"]', 'req.headers["x-twilio-signature"]'],
      autoLogging: { ignore: req => req.url === '/api/salud' },
    }))
  }
  // Los webhooks de Resend y de Telemet se verifican sobre el cuerpo tal cual llegó (nunca re-serializado).
  const CON_CUERPO_CRUDO = ['/api/webhooks/resend', '/api/webhooks/telemet']
  app.use(express.json({ limit: '256kb', verify: (req, _res, buf) => { if (CON_CUERPO_CRUDO.some(p => (req as express.Request).url?.startsWith(p))) (req as express.Request).cuerpoCrudo = buf.toString('utf8') } }))
  app.use(cookieParser())
  // Pedidos y tiempos de cada endpoint para la pestaña Servidor (sin el chequeo de salud).
  app.use(ctx.peticiones.contar)

  // Canal de novedades (ESTANDARES D12): toda mutación que sale bien avisa su tema al panel abierto.
  app.use('/api', avisarMutaciones)

  const api = express.Router()
  api.use('/novedades', rutasNovedades(ctx))
  api.use('/', rutasPublicas(ctx))
  api.use('/webhooks', rutasWebhooks(ctx))
  api.use('/auth', rutasAuth(ctx))
  // Alertas de Telemet por WhatsApp y email (15/12/2026): antes que rutasAdmin, que tiene PUT /integraciones/:clave.
  api.use('/admin', rutasAdminAvisos(ctx))
  api.use('/admin', rutasAdmin(ctx))
  // Lo comercial (08/12/2026): el superadmin de clientes y la página /suscripcion del cliente.
  api.use('/admin', rutasAdminComercial(ctx))
  // Pestaña Servidor (ESTANDARES D3): foto del momento, muestras por minuto y endpoints lentos.
  api.use('/admin', rutasAdminServidor(ctx))
  api.use('/cliente', rutasCliente(ctx))
  // El número de WhatsApp de cada equipo (lo carga el propietario desde el detalle del equipo en la app).
  api.use('/cliente', rutasClienteWhatsApp(ctx))
  // La app de clientes le habla a Telemet por acá (proxy con la vigencia de cada equipo, 08/12/2026).
  api.use('/telemet', rutasProxyTelemet(ctx))
  // API simulada de Telemet para la app de demostración (/demo): datos 100 % simulados, nunca la API real.
  api.use('/demo', rutasDemoTelemet(ctx))
  api.use(noEncontrado)
  app.use('/api', api)
  app.use(noEncontrado)

  const alerta = deps.alertaErrores ?? crearAlertaErrores({
    correo: ctx.correo, log: deps.log, activa: deps.config.NODE_ENV === 'production',
    para: async () => (await leerParametro(deps.db, 'avisos')).para,
  })
  app.use(manejadorErrores(deps.log, alerta))
  return Object.assign(app, { contexto: ctx })
}
