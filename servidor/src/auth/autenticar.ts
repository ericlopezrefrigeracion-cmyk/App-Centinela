// Usuario de la sesión (cookie de acceso). El único rol es superadmin.
import type { RequestHandler } from 'express'
import type { Contexto } from '../contexto'
import { AppError } from '../lib/errores'
import { COOKIE_ACCESO } from './sesiones'

export function autenticar(ctx: Contexto): RequestHandler {
  return (req, _res, next) => {
    const token = req.cookies?.[COOKIE_ACCESO] as string | undefined
    const u = token ? ctx.sesiones.verificarAcceso(token) : null
    if (!u || u.rol !== 'superadmin') throw new AppError(401, 'Sesión vencida', 'sin_sesion')
    req.usuario = u
    next()
  }
}
