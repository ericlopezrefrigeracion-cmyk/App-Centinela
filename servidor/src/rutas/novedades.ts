// Canal de novedades del superadmin (ESTANDARES D12; lib/novedades.ts), con la misma sesión del panel (la cookie de
// acceso, que el navegador manda sola a /api):
//   GET /api/novedades/sesion  200 si la sesión vale. El panel lo pide antes de cada conexión con su cliente de la
//                              API, que renueva la sesión si venció (EventSource no puede renovar ni reintentar un 401).
//   GET /api/novedades         el stream (Server-Sent Events). Sin sesión, 401.
import { Router } from 'express'
import jwt from 'jsonwebtoken'
import type { Contexto } from '../contexto'
import { autenticar } from '../auth/autenticar'
import { COOKIE_ACCESO } from '../auth/sesiones'
import { AppError } from '../lib/errores'
import { una } from '../lib/db'
import { ahora } from '../lib/fecha'
import { novedades } from '../lib/novedades'

export function rutasNovedades(ctx: Contexto): Router {
  const r = Router()
  r.use(autenticar(ctx))

  r.get('/sesion', (_req, res) => { res.set('Cache-Control', 'no-store').json({ ok: true }) })

  r.get('/', async (req, res) => {
    // autenticar ya verificó la cookie: acá se lee cuándo vence, para que el stream no viva más que esa sesión (si se
    // revoca, deja de escuchar a lo sumo en la próxima renovación), y que la cuenta siga activa.
    const exp = (jwt.decode(String(req.cookies?.[COOKIE_ACCESO] ?? '')) as { exp?: unknown } | null)?.exp
    const quedaMs = typeof exp === 'number' ? exp * 1000 - ahora().getTime() : 0
    const usuario = await una<{ activo: boolean }>(ctx.db, 'SELECT activo FROM usuarios WHERE id = $1', [req.usuario!.id])
    if (quedaMs <= 0 || !usuario?.activo) throw new AppError(401, 'Sesión vencida', 'sin_sesion')
    novedades.atender(req, res, { usuario: req.usuario!.id, grupos: [req.usuario!.rol], vidaMs: quedaMs })
  })
  return r
}
