// Lo público: salud (ESTANDARES.md E2), el registro que arranca en la landing o en /registro (después de que la API
// de Telemet creó la cuenta) y la confirmación (después de verificar el email e ingresar). Con límite por IP.
import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import type { Contexto } from '../contexto'
import { confirmarRegistro, guardarRegistro } from '../lib/registros'

export function rutasPublicas(ctx: Contexto): Router {
  const r = Router()
  const limite = rateLimit({
    windowMs: 15 * 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
    skip: () => ctx.config.NODE_ENV === 'test', message: { error: 'Demasiados intentos. Esperá unos minutos y probá de nuevo.' },
  })

  r.get('/salud', async (_req, res) => {
    let db = false
    try { await ctx.db.query('SELECT 1'); db = true } catch { /* sin base */ }
    res.status(db ? 200 : 503).json({ ok: db, db })
  })

  r.post('/registro', limite, async (req, res) => {
    await guardarRegistro(ctx, req.body, req.headers.cookie)
    res.json({ ok: true })
  })

  r.post('/registro/confirmar', limite, async (req, res) => {
    res.json(await confirmarRegistro(ctx, req.body))
  })

  return r
}
