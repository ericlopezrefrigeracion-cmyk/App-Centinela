// Lo público: salud (ESTANDARES.md E2), el registro que arranca en la landing o en /registro (después de que la API
// de Telemet creó la cuenta) y la confirmación (después de verificar el email e ingresar). Con límite por IP. Y la
// landing (/martin), que Nginx pide acá para que el servidor ponga la cookie del primer contacto (ESTANDARES F15).
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import type { Contexto } from '../contexto'
import { confirmarRegistro, guardarRegistro } from '../lib/registros'
import { cookieAtribucionDeLlegada } from '../lib/llegadaAtribucion'
import { aplicarLema, lemaLimpio } from '../lib/lema'
import { aplicarCasos } from '../lib/casos'
import { aplicarMensaje } from '../lib/mensaje'
import { leerParametro } from '../lib/parametros'
import { aplicarRedes } from '../lib/redesLanding'
import { redDelClic } from '../lib/redesProyecto'
import { atribucionDePedido } from '../lib/altoqueads/index'
import { medirClicRed } from '../lib/medicion'

/** El camino de la landing donde fue el clic ("/martin"), o null si no tiene la forma de un camino. */
export function landingDelClic(cuerpo: unknown): string | null {
  const p = cuerpo && typeof cuerpo === 'object' ? (cuerpo as Record<string, unknown>).pagina : null
  return typeof p === 'string' && /^\/[A-Za-z0-9/_-]{0,99}$/.test(p) ? p : null
}

export function rutasPublicas(ctx: Contexto): Router {
  const r = Router()
  const limite = rateLimit({
    windowMs: 15 * 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
    skip: () => ctx.config.NODE_ENV === 'test', message: { error: 'Demasiados intentos. Esperá unos minutos y probá de nuevo.' },
  })

  // Clics a las redes del pie de las landings (lo manda redesClic.js con sendBeacon): un cuerpo chico, con su propio límite
  // por IP (una persona puede tocar varias redes). Sale a AltoqueAds por la cola de medición.
  const limiteClics = rateLimit({
    windowMs: 15 * 60_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false,
    skip: () => ctx.config.NODE_ENV === 'test', message: { error: 'Demasiados clics.' },
  })
  r.post('/clic-red', limiteClics, async (req, res) => {
    if (Number(req.headers['content-length'] ?? 0) > 2048) { res.status(413).end(); return }
    const red = redDelClic(req.body)
    if (!red) { res.status(400).json({ error: 'Falta la red.' }); return }
    await medirClicRed(ctx, { id: randomUUID(), red, landing: landingDelClic(req.body), atribucion: atribucionDePedido(req.headers.cookie) })
    res.status(204).end()
  })

  r.get('/salud', async (_req, res) => {
    let db = false
    try { await ctx.db.query('SELECT 1'); db = true } catch { /* sin base */ }
    res.status(db ? 200 : 503).json({ ok: db, db })
  })

  // Pedido del 04/12/2026: el nombre y el lema de la marca, para la app de clientes (lo muestra en el ingreso y el
  // registro). Público y sin datos de nadie; cache corto.
  r.get('/marca', async (_req, res) => {
    const m = await leerParametro(ctx.db, 'marca')
    res.set('Cache-Control', 'public, max-age=300').json({ nombre: m.nombre, lema: lemaLimpio(m.lema) || null })
  })

  r.post('/registro', limite, async (req, res) => {
    await guardarRegistro(ctx, req.body, req.headers.cookie)
    res.json({ ok: true })
  })

  r.post('/registro/confirmar', limite, async (req, res) => {
    res.json(await confirmarRegistro(ctx, req.body))
  })

  // La landing tal cual se publicó (SITIO_DIR/<slug>/index.html, la misma dist/ que sirve Nginx). Si la dirección trae
  // un anuncio y no hay un primer contacto con anuncio, el servidor pone la cookie ak_atrib (Safari recorta a 24 h la
  // escrita por JavaScript); esa respuesta, privada. 404 si no existe: Nginx sirve el archivo estático.
  r.get('/landing/:slug', async (req, res) => {
    const slug = String(req.params.slug)
    if (!/^[a-z0-9-]{1,40}$/.test(slug)) { res.status(404).end(); return }
    // La plantilla (con las marcas del lema y los casos, la arma el build del sitio) con el lema de Configuración → Marca
    // y los casos de Configuración → Casos de uso (y el mensaje, los pilares y las preguntas de Configuración → Mensaje y preguntas); si no está (un build de antes), el index.html tal cual.
    let html: string
    try {
      const dir = path.join(ctx.config.SITIO_DIR, slug)
      const plantilla = await readFile(path.join(dir, 'plantilla.html'), 'utf8').catch(() => null)
      if (plantilla !== null) {
        const [marca, casos, mensaje] = await Promise.all([leerParametro(ctx.db, 'marca'), leerParametro(ctx.db, 'casos'), leerParametro(ctx.db, 'mensaje')])
        // El mensaje va último: sus textos son los que más cambian y llegan escapados (sin marcas que otro paso tome).
        html = aplicarMensaje(aplicarCasos(aplicarLema(plantilla, marca.lema), casos), mensaje)
      } else html = await readFile(path.join(dir, 'index.html'), 'utf8')
    } catch {
      res.status(404).end()
      return
    }
    // Las redes del proyecto (Web-redes, lo último que hay en memoria: nunca espera): bloque del pie y sameAs del JSON-LD.
    html = aplicarRedes(html, ctx.redes.actual())
    const cookie = cookieAtribucionDeLlegada(req.originalUrl.replace(/^\/api\/landing/, ''), req.headers.cookie, req.secure)
    if (cookie) res.append('Set-Cookie', cookie)
    res.set('Cache-Control', cookie ? 'private, no-cache' : 'no-cache').type('html').send(html)
  })

  return r
}
