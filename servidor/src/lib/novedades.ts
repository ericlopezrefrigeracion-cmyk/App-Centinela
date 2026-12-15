// Canal de novedades del superadmin (ESTANDARES D12): la API avisa al panel abierto QUÉ TEMA cambió y cada pantalla
// vuelve a pedir lo suyo por los endpoints de siempre. Por el canal viajan solo nombres de temas, nunca datos.
// El bus y el stream son el módulo común (novedadesServidor.ts, copia de Proyectos/plantillas/novedades). Acá va lo
// propio de Centinela: los temas y el punto central de emisión.
//   - avisarMutaciones (antes de las rutas de /api): toda mutación del panel (/api/admin) o del cliente
//     (/api/cliente) que salió bien avisa su tema según la ruta.
//   - registrarBitacora avisa "bitacora".
//   - A mano, lo que no entra por una mutación: el email recibido, el registro de la landing y los avisos de
//     Mercado Pago.
// El único usuario del panel es el superadmin, así que los avisos van a todas las conexiones (todas son de él).
import type { RequestHandler } from 'express'
import { crearNovedades } from './novedadesServidor'

export const novedades = crearNovedades()

/** Avisa un tema sin romper nunca a quien lo llama. */
export function avisar(...temas: string[]): void {
  for (const tema of temas) { try { novedades.emitir(tema) } catch { /* un aviso nunca frena una operación */ } }
}

/** Temas del panel por el primer tramo de la ruta de /api/admin. Lo que no está acá avisa su propio nombre. */
const TEMAS_ADMIN: Record<string, string[]> = {
  registros: ['registros'],
  casilla: ['correo'],
  clientes: ['clientes'],
  pedidos: ['clientes'],
  // La suscripción de cada equipo (desde el 15/12/2026): suspender, reactivar, baja y reintentar con Mercado Pago.
  suscripciones: ['clientes'],
  licencias: ['clientes'],
  facturas: ['clientes'],
  comercial: ['clientes'],
  bajas: ['bajas', 'clientes'],
  integraciones: ['integraciones'],
  facturacion: ['integraciones'],
  configuracion: ['parametros'],
  autenticador: [],
}

/** Los temas de una mutación que salió bien, según su ruta. Es la tabla central: una sección nueva avisa sola su nombre. */
export function temasDeRuta(ruta: string): string[] {
  const admin = /^\/api\/admin\/([a-z0-9-]+)/.exec(ruta)
  if (admin) return TEMAS_ADMIN[admin[1] ?? ''] ?? [admin[1] ?? '']
  // Lo que hace el cliente desde /suscripcion (pedidos, datos de factura, baja, arrepentimiento) se ve en Clientes y Bajas.
  if (/^\/api\/cliente\/(baja|arrepentimiento)/.test(ruta)) return ['bajas', 'clientes']
  if (/^\/api\/cliente\//.test(ruta)) return ['clientes']
  return []
}

const MUTACIONES = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** Punto central: toda mutación que salió bien avisa su tema. Nunca frena ni rompe la respuesta. */
export const avisarMutaciones: RequestHandler = (req, res, next) => {
  if (MUTACIONES.has(req.method)) {
    res.on('finish', () => { if (res.statusCode < 400) avisar(...temasDeRuta(req.originalUrl.split('?')[0] ?? '')) })
  }
  next()
}
