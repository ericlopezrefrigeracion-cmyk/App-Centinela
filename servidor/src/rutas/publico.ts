// Lo público: salud (ESTANDARES.md E2), el registro que arranca en la landing o en /registro (después de que la API
// de Telemet creó la cuenta) y la confirmación (después de verificar el email e ingresar). Con límite por IP. Y la
// landing (/martin), que Nginx pide acá para que el servidor ponga la cookie del primer contacto (ESTANDARES F15).
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import type { Contexto } from '../contexto'
import { confirmarRegistro, guardarRegistro } from '../lib/registros'
import { cookieAtribucionDeLlegada } from '../lib/llegadaAtribucion'
import { aplicarLema, lemaLimpio, MARCA_INICIAL } from '../lib/lema'
import { aplicarCasos } from '../lib/casos'
import { aplicarMensaje } from '../lib/mensaje'
import { leerParametro } from '../lib/parametros'
import { aplicarRedes } from '../lib/redesLanding'
import { llmsTxtSeguro, TIPO_LLMS_TXT } from '../lib/legibleIa'
import { datosLlms, leerPublicado, minimoLlms } from '../lib/legibleCentinela'
import { avisar } from '../lib/novedades'

export function rutasPublicas(ctx: Contexto): Router {
  const r = Router()
  const limite = rateLimit({
    windowMs: 15 * 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
    skip: () => ctx.config.NODE_ENV === 'test', message: { error: 'Demasiados intentos. Esperá unos minutos y probá de nuevo.' },
  })

  // Los clics a las redes del pie van solo a GA4, desde el navegador (gtag 'clic_red'): desde el 05/12/2026 Centinela no
  // le manda nada a AltoqueAds, así que /api/clic-red se retiró.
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

  // /llms.txt (ESTANDARES F18): Nginx lo pide acá. Con los mismos datos editables de la landing (Marca, Mensaje y
  // preguntas, Casos de uso), las páginas publicadas y las redes; sin precio. Si la base no responde en 3 s, el mínimo
  // (el nombre de entrada y lo publicado): siempre 200 con texto, nunca un 500 ni el HTML de la app.
  r.get('/llms.txt', async (_req, res) => {
    const publicado = await leerPublicado(ctx.config.SITIO_DIR, ctx.config.APP_URL)
    const txt = await llmsTxtSeguro(async () => {
      const [marca, mensaje, casos] = await Promise.all([leerParametro(ctx.db, 'marca'), leerParametro(ctx.db, 'mensaje'), leerParametro(ctx.db, 'casos')])
      return datosLlms({ marca, mensaje, casos, redes: ctx.redes.actual(), publicado })
    }, minimoLlms(MARCA_INICIAL.nombre, publicado), { alFallar: motivo => ctx.log.warn({ motivo: String(motivo) }, 'llms.txt: sale el mínimo') })
    res.status(200).set('Cache-Control', 'public, max-age=300').type(TIPO_LLMS_TXT).send(txt)
  })

  r.post('/registro', limite, async (req, res) => {
    await guardarRegistro(ctx, req.body, req.headers.cookie)
    avisar('registros')
    res.json({ ok: true })
  })

  r.post('/registro/confirmar', limite, async (req, res) => {
    const r = await confirmarRegistro(ctx, req.body)
    avisar('registros')
    res.json(r)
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
