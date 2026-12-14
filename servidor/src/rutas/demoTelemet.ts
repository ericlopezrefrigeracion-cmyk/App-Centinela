// API simulada de Telemet para la cuenta de demostración (lib/demo.ts): mismas rutas y misma forma de respuesta que
// api.telemet.com.ar, para que la app de demostración (/demo, compilada con VITE_API_URL=/api/demo) funcione igual
// que la de los clientes. Solo existe la cuenta de demostración (mail del parámetro "demo", contraseña DEMO_CLAVE del
// .env del servidor): no hay registro ni recuperación de contraseña, y no se manda ningún email ni WhatsApp.
//
// Lo que se cambia desde la app (rangos, nombre, alertas leídas) queda solo en memoria de este proceso: la demostración
// vuelve sola a su estado de entrada al reiniciar la API. Para cambiarla de verdad: Configuración del superadmin.
import { Router, type Request } from 'express'
import rateLimit from 'express-rate-limit'
import jwt from 'jsonwebtoken'
import { z } from 'zod'
import type { Contexto } from '../contexto'
import { alertas, estadoTemp, historicoPorHora, lecturas, temperaturaEn, ultimaLecturaMs, type EquipoDemo } from '../lib/demo'
import { AppError } from '../lib/errores'
import { ahoraMs, instanteDeISO, isoDeMs } from '../lib/fecha'
import { leerParametro } from '../lib/parametros'
import { hashToken, mismoHash } from '../lib/tokens'

const HORAS_ACCESO = 12
const DIAS_REFRESCO = 30
/** Tope de lo guardado en memoria (cambios hechos desde la app de demostración). */
const TOPE_MEMORIA = 200

export function rutasDemoTelemet(ctx: Contexto): Router {
  const r = Router()
  // Firma propia de la demostración: un token de la demo nunca sirve para el superadmin ni al revés.
  const secreto = hashToken(`${ctx.config.JWT_SECRET}:demo-telemet`)
  const firmar = (mail: string, tipo: 'acceso' | 'refresco') =>
    jwt.sign({ sub: mail, tipo, demo: true }, secreto, { algorithm: 'HS256', expiresIn: tipo === 'acceso' ? HORAS_ACCESO * 3600 : DIAS_REFRESCO * 86400 })
  const verificar = (token: string, tipo: 'acceso' | 'refresco'): string => {
    try {
      const c = jwt.verify(token, secreto, { algorithms: ['HS256'] }) as { sub: string; tipo: string }
      if (c.tipo !== tipo) throw new Error('tipo')
      return c.sub
    } catch {
      throw new AppError(401, 'Sesión vencida')
    }
  }

  const leidas = new Set<number>()
  const cambios = new Map<string, Partial<EquipoDemo> & { alertasCliente?: boolean; resumenSemanal?: boolean; calibracion?: number }>()
  const recordar = (id: string, c: Partial<EquipoDemo> & { alertasCliente?: boolean; resumenSemanal?: boolean; calibracion?: number }) => {
    if (!cambios.has(id) && cambios.size >= TOPE_MEMORIA) return
    cambios.set(id, { ...cambios.get(id), ...c })
  }

  const config = () => leerParametro(ctx.db, 'demo')
  const equipos = async () => (await config()).equipos.map(e => ({ ...e, ...cambios.get(e.id) }))
  const equipoDe = async (id: string) => {
    const e = (await equipos()).find(x => x.id === id)
    if (!e) throw new AppError(404, 'Equipo no encontrado')
    return e
  }
  const sesion = (req: Request) => verificar(String(req.get('authorization') ?? '').replace(/^Bearer\s+/i, ''), 'acceso')

  const limite = rateLimit({
    windowMs: 15 * 60_000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false,
    skip: () => ctx.config.NODE_ENV === 'test', message: { detail: 'Demasiados intentos. Esperá unos minutos y probá de nuevo.' },
  })

  // ─── Autenticación ────────────────────────────────────────────────────────────────────────
  r.post('/auth/login', limite, async (req, res) => {
    const d = z.object({ mail: z.string().trim().toLowerCase(), password: z.string() }).safeParse(req.body)
    const c = await config()
    const clave = ctx.config.DEMO_CLAVE ?? ''
    const ok = !!d.success && !!clave && d.data.mail === c.mail.toLowerCase() && mismoHash(hashToken(d.data.password), hashToken(clave))
    if (!ok) return void res.status(401).json({ detail: 'Email o contraseña incorrectos' })
    res.json({ token: { access_token: firmar(c.mail, 'acceso'), refresh_token: firmar(c.mail, 'refresco'), token_type: 'bearer' }, sub: c.mail, tipo: 'cliente', nombre: c.nombre })
  })

  r.post('/auth/refresh', (req, res) => {
    const mail = verificar(String(req.body?.refresh_token ?? ''), 'refresco')
    res.json({ token: { access_token: firmar(mail, 'acceso'), refresh_token: firmar(mail, 'refresco'), token_type: 'bearer' } })
  })

  r.post('/auth/logout', (_req, res) => { res.json({ ok: true }) })

  // Sin altas ni recuperación: la demostración es una sola cuenta.
  for (const ruta of ['/auth/registro', '/auth/verificar-email', '/auth/reenviar-verificacion', '/auth/recuperar', '/auth/restablecer']) {
    r.post(ruta, (_req, res) => { res.status(403).json({ detail: 'Esta es una cuenta de demostración: no se pueden crear cuentas ni cambiar la contraseña.' }) })
  }

  // ─── Perfil ───────────────────────────────────────────────────────────────────────────────
  r.get('/app/perfil', async (req, res) => {
    sesion(req)
    const c = await config()
    res.json({ mail: c.mail, nombre: c.nombre, apellido: c.apellido, telefono: c.telefono, cuit: null, tipo: 'cliente' })
  })
  r.patch('/app/perfil', (req, res) => { sesion(req); res.json({ ok: true }) })

  // ─── Equipos ──────────────────────────────────────────────────────────────────────────────
  r.get('/app/equipos', async (req, res) => {
    sesion(req)
    const ahora = ahoraMs()
    res.json((await equipos()).map(e => {
      const ultima = ultimaLecturaMs(e, ahora)
      const temp = temperaturaEn(e, ultima, ahora)
      return {
        equipo: {
          id: e.id, nombre: e.nombre, descripcion: e.descripcion, ubicacion: e.ubicacion, modelo: e.modelo,
          minima: e.minima, maxima: e.maxima, set_point: e.setPoint, calibracion: e.calibracion ?? 0, retardo: e.retardo,
          alertas_cliente: e.alertasCliente ?? true, resumen_semanal: e.resumenSemanal ?? false,
          ultima_conexion: isoDeMs(ultima), estado_temp: estadoTemp(temp, e),
        },
        rol: 'propietario',
        ultimo_dato: temp === null ? null : { temp, rssi: -58, fecha: isoDeMs(ultima) },
      }
    }))
  })

  r.patch('/app/equipos/:id/info', async (req, res) => {
    sesion(req)
    const e = await equipoDe(String(req.params.id))
    const d = z.object({ nombre: z.string().trim().min(1).max(30), descripcion: z.string().max(50).optional(), ubicacion: z.string().max(40).optional() }).parse(req.body)
    recordar(e.id, { nombre: d.nombre, descripcion: d.descripcion ?? e.descripcion, ubicacion: d.ubicacion ?? e.ubicacion })
    res.json({ ok: true })
  })

  r.patch('/app/equipos/:id/parametros', async (req, res) => {
    sesion(req)
    const e = await equipoDe(String(req.params.id))
    const n = z.coerce.number().finite()
    const d = z.object({
      minima: n.optional(), maxima: n.optional(), set_point: n.optional(), calibracion: n.optional(), retardo: n.int().min(0).max(240).optional(),
      alertas_cliente: z.boolean().optional(), resumen_semanal: z.boolean().optional(),
    }).parse(req.body)
    recordar(e.id, {
      ...(d.minima !== undefined ? { minima: d.minima } : {}), ...(d.maxima !== undefined ? { maxima: d.maxima } : {}),
      ...(d.set_point !== undefined ? { setPoint: d.set_point } : {}), ...(d.calibracion !== undefined ? { calibracion: d.calibracion } : {}),
      ...(d.retardo !== undefined ? { retardo: d.retardo } : {}), ...(d.alertas_cliente !== undefined ? { alertasCliente: d.alertas_cliente } : {}),
      ...(d.resumen_semanal !== undefined ? { resumenSemanal: d.resumen_semanal } : {}),
    })
    res.json({ ok: true })
  })

  // Agregar, desvincular y compartir equipos no se simulan: la demostración tiene siempre los mismos.
  const soloLectura = (_req: Request, res: import('express').Response) => { res.status(403).json({ detail: 'En la cuenta de demostración no se pueden agregar, quitar ni compartir equipos.' }) }
  r.post('/app/equipos/vincular', soloLectura)
  r.post('/app/equipos/registrar', soloLectura)
  r.post('/app/equipos/alta', soloLectura)
  r.delete('/app/equipos/:id', soloLectura)
  r.get('/app/equipos/:id/usuarios', async (req, res) => {
    sesion(req)
    await equipoDe(String(req.params.id))
    res.json([{ mail: (await config()).mail, rol: 'propietario' }])
  })
  r.post('/app/equipos/:id/usuarios', soloLectura)
  r.patch('/app/equipos/:id/usuarios/:mail', soloLectura)
  r.delete('/app/equipos/:id/usuarios/:mail', soloLectura)

  // ─── Datos ────────────────────────────────────────────────────────────────────────────────
  r.get('/app/datos/:id/recientes', async (req, res) => {
    sesion(req)
    const e = await equipoDe(String(req.params.id))
    const ahora = ahoraMs()
    res.json(lecturas(e, ahora - 24 * 3600_000, ahora, ahora, isoDeMs))
  })

  const rango = (req: Request) => {
    const q = z.object({ desde: z.string(), hasta: z.string() }).parse(req.query)
    const desde = instanteDeISO(q.desde).getTime(), hasta = instanteDeISO(q.hasta).getTime()
    if (hasta < desde || hasta - desde > 32 * 86400_000) throw new AppError(400, 'Rango de fechas inválido')
    return { desde, hasta }
  }

  r.get('/app/datos/:id/historico', async (req, res) => {
    sesion(req)
    const e = await equipoDe(String(req.params.id))
    const { desde, hasta } = rango(req)
    const agrupados = historicoPorHora(e, desde, hasta, ahoraMs(), isoDeMs)
    res.json({ agrupados, total_registros: agrupados.reduce((s, a) => s + a.cantidad, 0) })
  })

  r.get('/app/datos/:id/exportar', async (req, res) => {
    sesion(req)
    const e = await equipoDe(String(req.params.id))
    const { desde, hasta } = rango(req)
    const filas = lecturas(e, desde, hasta, ahoraMs(), isoDeMs).map(l => `${l.fecha},${String(l.temp)}`)
    res.type('text/csv').attachment(`demostracion-${e.id}.csv`).send(['fecha,temperatura', ...filas].join('\n'))
  })

  // ─── Alertas ──────────────────────────────────────────────────────────────────────────────
  r.get('/app/alertas', async (req, res) => {
    sesion(req)
    const q = z.object({ solo_no_leidas: z.string().optional(), offset: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(500).default(20) }).parse(req.query)
    const todas = alertas(await equipos(), ahoraMs(), isoDeMs).map(a => ({ ...a, leida: leidas.has(a.id) }))
    const lista = q.solo_no_leidas === 'true' ? todas.filter(a => !a.leida) : todas
    res.json({ items: lista.slice(q.offset, q.offset + q.limit), total: lista.length, offset: q.offset, limit: q.limit })
  })

  const marcar = (id: number) => { if (leidas.size < TOPE_MEMORIA * 10) leidas.add(id) }
  r.patch('/app/alertas/:id', async (req, res) => {
    sesion(req)
    marcar(Number(req.params.id))
    res.json({ ok: true })
  })
  r.post('/app/equipos/:id/alertas/marcar-leidas', async (req, res) => {
    sesion(req)
    const id = String(req.params.id)
    for (const a of alertas(await equipos(), ahoraMs(), isoDeMs)) if (a.equipo_id === id) marcar(a.id)
    res.json({ ok: true })
  })

  // Lo que no existe responde como Telemet ({ detail }).
  r.use((_req, res) => { res.status(404).json({ detail: 'No encontrado' }) })
  return r
}
