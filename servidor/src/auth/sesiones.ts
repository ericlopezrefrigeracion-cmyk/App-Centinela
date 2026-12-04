// Sesión del superadmin (copia de Web-AltoqueAds, ESTANDARES.md C5):
// - Token de acceso (JWT, 15 minutos) en la cookie httpOnly "cat", solo para /api.
// - Refresh token rotativo (opaco, 30 días) en la cookie httpOnly "crt", solo para /api/auth. Cada renovación
//   entrega uno nuevo de la misma familia; si alguien usa uno ya rotado fuera del margen de gracia (señal de robo),
//   se revoca toda la familia.
// Las cookies tienen nombres propios: el mismo dominio sirve la app de clientes (que usa la API de Telemet).
import type { CookieOptions, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import { randomUUID } from 'node:crypto'
import type { Db } from '../lib/db'
import { una } from '../lib/db'
import { AppError } from '../lib/errores'
import { ahora, desdeAhora, sumarTiempo } from '../lib/fecha'
import { hashToken, tokenAlAzar } from '../lib/tokens'

export const COOKIE_ACCESO = 'cat'
export const COOKIE_REFRESH = 'crt'
const MINUTOS_ACCESO = 15
const DIAS_REFRESH = 30
const SEGUNDOS_GRACIA = 30

export interface UsuarioSesion { id: string; rol: 'superadmin' }

interface FilaSesion { id: string; usuario_id: string; familia: string; expira_en: Date; rotada_en: Date | null; revocada_en: Date | null; activo: boolean; rol: 'superadmin' }

export function crearSesiones(db: Db, o: { jwtSecret: string; produccion: boolean }) {
  const base: CookieOptions = { httpOnly: true, secure: o.produccion, sameSite: 'strict' }
  const cookieAcceso: CookieOptions = { ...base, path: '/api', maxAge: MINUTOS_ACCESO * 60_000 }
  const cookieRefresh: CookieOptions = { ...base, path: '/api/auth', maxAge: DIAS_REFRESH * 86_400_000 }

  const firmarAcceso = (u: UsuarioSesion) => jwt.sign({ sub: u.id, rol: u.rol }, o.jwtSecret, { expiresIn: MINUTOS_ACCESO * 60, algorithm: 'HS256' })

  async function crearRefresh(usuarioId: string, familia: string, req: Request): Promise<string> {
    const token = tokenAlAzar()
    await db.query('INSERT INTO sesiones (usuario_id, familia, token_hash, expira_en, ip, user_agent) VALUES ($1, $2, $3, $4, $5, $6)',
      [usuarioId, familia, hashToken(token), desdeAhora({ dias: DIAS_REFRESH }), req.ip ?? null, req.get('user-agent')?.slice(0, 300) ?? null])
    return token
  }

  function escribir(res: Response, acceso: string, refresh: string) {
    res.cookie(COOKIE_ACCESO, acceso, cookieAcceso)
    res.cookie(COOKIE_REFRESH, refresh, cookieRefresh)
  }

  const s = {
    async emitir(req: Request, res: Response, u: UsuarioSesion): Promise<void> {
      escribir(res, firmarAcceso(u), await crearRefresh(u.id, randomUUID(), req))
      await db.query('UPDATE usuarios SET ultimo_acceso = now() WHERE id = $1', [u.id])
    },

    async renovar(req: Request, res: Response): Promise<UsuarioSesion> {
      const token = req.cookies?.[COOKIE_REFRESH] as string | undefined
      if (!token) throw new AppError(401, 'Sesión vencida', 'sin_sesion')
      const f = await una<FilaSesion>(db, `SELECT s.*, u.activo, u.rol FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id WHERE s.token_hash = $1`, [hashToken(token)])
      if (!f || f.revocada_en || f.expira_en <= ahora() || !f.activo) {
        s.limpiar(res)
        throw new AppError(401, 'Sesión vencida', 'sin_sesion')
      }
      if (f.rotada_en && f.rotada_en < sumarTiempo(ahora(), { segundos: -SEGUNDOS_GRACIA })) {
        await db.query('UPDATE sesiones SET revocada_en = now() WHERE familia = $1 AND revocada_en IS NULL', [f.familia])
        s.limpiar(res)
        throw new AppError(401, 'Sesión vencida', 'sin_sesion')
      }
      if (!f.rotada_en) await db.query('UPDATE sesiones SET rotada_en = now() WHERE id = $1', [f.id])
      const u: UsuarioSesion = { id: f.usuario_id, rol: f.rol }
      escribir(res, firmarAcceso(u), await crearRefresh(u.id, f.familia, req))
      await db.query('UPDATE usuarios SET ultimo_acceso = now() WHERE id = $1', [u.id])
      return u
    },

    /** Cierra la sesión (toda la familia) y devuelve de quién era, para la bitácora. */
    async cerrar(req: Request, res: Response): Promise<string | null> {
      const token = req.cookies?.[COOKIE_REFRESH] as string | undefined
      let usuarioId: string | null = null
      if (token) {
        const f = await una<{ familia: string; usuario_id: string }>(db, 'SELECT familia, usuario_id FROM sesiones WHERE token_hash = $1', [hashToken(token)])
        if (f) {
          await db.query('UPDATE sesiones SET revocada_en = now() WHERE familia = $1 AND revocada_en IS NULL', [f.familia])
          usuarioId = f.usuario_id
        }
      }
      s.limpiar(res)
      return usuarioId
    },

    async revocarTodas(usuarioId: string): Promise<void> {
      await db.query('UPDATE sesiones SET revocada_en = now() WHERE usuario_id = $1 AND revocada_en IS NULL', [usuarioId])
    },

    limpiar(res: Response) {
      res.clearCookie(COOKIE_ACCESO, { ...cookieAcceso, maxAge: undefined })
      res.clearCookie(COOKIE_REFRESH, { ...cookieRefresh, maxAge: undefined })
    },

    verificarAcceso(token: string): UsuarioSesion | null {
      try {
        const c = jwt.verify(token, o.jwtSecret, { algorithms: ['HS256'] }) as { sub: string; rol: 'superadmin'; tipo?: string }
        if (c.tipo) return null
        return { id: c.sub, rol: c.rol }
      } catch {
        return null
      }
    },

    /** Token de un solo paso (doble factor), válido 5 minutos. */
    firmarDesafio(usuarioId: string): string {
      return jwt.sign({ sub: usuarioId, tipo: 'desafio2fa' }, o.jwtSecret, { expiresIn: '5m', algorithm: 'HS256' })
    },

    verificarDesafio(desafio: string): string {
      try {
        const c = jwt.verify(desafio, o.jwtSecret, { algorithms: ['HS256'] }) as { sub: string; tipo?: string }
        if (c.tipo !== 'desafio2fa') throw new Error()
        return c.sub
      } catch {
        throw new AppError(401, 'El código venció. Volvé a ingresar tu contraseña.', 'desafio_vencido')
      }
    },
  }
  return s
}

export type Sesiones = ReturnType<typeof crearSesiones>
