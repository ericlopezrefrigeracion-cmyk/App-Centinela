// Proxy hacia la API de Telemet (decisión de Eric del 08/12/2026: "hacé el proxy ya"). La app de clientes le habla a
// /api/telemet en vez de a api.telemet.com.ar (solo cambia la URL base, VITE_API_URL en .env.production) y acá se
// aplica, antes de que llegue nada a la pantalla, la vigencia de cada equipo (comercial/vigencia.ts):
//   - equipo no vigente (vencido, de baja, sin suscripción o cuenta suspendida): sin datos (403 con el motivo en
//     `detail`, que la app ya muestra) y sin su último dato en la lista de equipos;
//   - equipo vigente: lecturas, historial y alertas filtrados por fecha a sus períodos pagos;
//   - las escrituras sobre un equipo (configurar rangos, usuarios) pasan solo si el equipo está vigente.
// El token del cliente se reenvía tal cual y nunca se guarda ni se loguea (pino-http lo tacha; los errores no lo
// llevan). Lo de las cuentas (/auth/*, perfil, registrar, vincular o dar de alta un equipo, marcar alertas leídas, desvincular) pasa
// sin control. Lo que no está en la lista no pasa (404): un endpoint nuevo de Telemet no puede saltear el control.
// Si algo falla de nuestro lado, nunca salen datos sin filtrar: 503 con un error claro.
// Recursos (VPS de 512 MB): sin caché de datos (cada pedido va a Telemet, como antes), tiempo máximo de 15 s (30 s
// la exportación) y en memoria solo los roles (y el código de la etiqueta) de los equipos de cada cliente, 10 minutos.
import { Router, type Request, type Response } from 'express'
import type { Contexto } from '../contexto'
import { AppError } from '../lib/errores'
import { ahoraMs } from '../lib/fecha'
import { clienteDeSesion, type FilaCliente } from '../comercial/clientes'
import { fechaVisible, idEquipo, rangoVisible, vigencias, type VigenciaEquipo } from '../comercial/vigencia'

const MS_TELEMET = 15_000
const MS_EXPORTAR = 30_000
const MINUTOS_ROLES = 10
/** Lo que se recuerda de cada equipo de la cuenta: el rol y el código de la etiqueta (para emparejar la licencia). */
interface DeEquipo { rol: string | null; codigo: string | null }

/** El mensaje que ve el cliente en el equipo no vigente (la app muestra `detail`). */
export function motivoEnPalabras(v: VigenciaEquipo): string {
  switch (v.motivo) {
    case 'suspendida': return 'Tu cuenta está suspendida: escribinos para resolverlo.'
    case 'vencido': return 'La suscripción de este equipo está vencida: pagala desde el aviso de arriba (Mi suscripción) para volver a ver sus datos.'
    case 'baja': return 'Este equipo está dado de baja.'
    default: return 'Este equipo no tiene una suscripción vigente: contratala desde el botón Agregar.'
  }
}

const ERROR_NUESTRO = 'No pudimos comprobar la suscripción de tus equipos. Probá de nuevo en unos minutos.'

interface RespuestaTelemet { estado: number; tipo: string | null; disposicion: string | null; cuerpo: Buffer }

export function rutasProxyTelemet(ctx: Contexto): Router {
  const r = Router()
  const base = ctx.config.TELEMET_API_URL.replace(/\/$/, '')
  const roles = new Map<string, { roles: Map<string, DeEquipo>; hasta: number }>()

  /** Reenvía el pedido a Telemet (o, con soloGet, un GET limpio de esa ruta con el mismo token). */
  async function pedir(req: Request, ruta: string, o: { ms?: number; soloGet?: boolean } = {}): Promise<RespuestaTelemet> {
    const metodo = o.soloGet ? 'GET' : req.method
    const cuerpo = ['GET', 'HEAD', 'DELETE'].includes(metodo) || req.body === undefined ? undefined : JSON.stringify(req.body)
    const consulta = !o.soloGet && req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : ''
    const auth = req.get('authorization')
    let x: globalThis.Response
    try {
      x = await ctx.fetch(`${base}${ruta}${consulta}`, {
        method: metodo,
        headers: { Accept: 'application/json', ...(auth ? { Authorization: auth } : {}), ...(cuerpo !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: cuerpo, signal: AbortSignal.timeout(o.ms ?? MS_TELEMET),
      })
    } catch {
      ctx.integraciones.error('telemet', 'Sin respuesta de la API de Telemet (proxy)')
      throw new AppError(502, 'No pudimos conectar con el servidor de los equipos. Probá de nuevo en unos minutos.', 'telemet_sin_respuesta')
    }
    if (x.status < 500) ctx.integraciones.ok('telemet')
    return { estado: x.status, tipo: x.headers.get('content-type'), disposicion: x.headers.get('content-disposition'), cuerpo: Buffer.from(await x.arrayBuffer()) }
  }

  function responder(res: Response, t: RespuestaTelemet, json?: unknown) {
    res.status(t.estado).set('Cache-Control', 'no-store')
    if (json !== undefined) { res.json(json); return }
    if (t.tipo) res.type(t.tipo)
    if (t.disposicion) res.set('Content-Disposition', t.disposicion)
    res.send(t.cuerpo)
  }

  const jsonDe = (t: RespuestaTelemet): unknown => { try { return JSON.parse(t.cuerpo.toString('utf8')) } catch { return null } }

  /** El cliente del token (comprobado con Telemet) o 401 como lo diría Telemet. */
  async function cliente(req: Request): Promise<FilaCliente> {
    return clienteDeSesion(ctx, req.get('authorization')?.replace(/^Bearer\s+/i, ''))
  }

  /** Los roles de los equipos del cliente (dueño o compartido) y sus códigos, de lo último que respondió Telemet. */
  async function rolesDe(req: Request, c: FilaCliente): Promise<Map<string, DeEquipo>> {
    const enMemoria = roles.get(c.id)
    if (enMemoria && enMemoria.hasta > ahoraMs()) return enMemoria.roles
    const t = await pedir(req, '/app/equipos', { soloGet: true })
    const lista = t.estado === 200 ? jsonDe(t) : null
    return guardarRoles(c.id, Array.isArray(lista) ? lista : [])
  }

  function guardarRoles(clienteId: string, lista: unknown[]): Map<string, DeEquipo> {
    const m = new Map<string, DeEquipo>()
    for (const x of lista) {
      const o = x as { equipo?: { id?: unknown; codigo?: unknown }; rol?: unknown; id?: unknown }
      const id = o?.equipo?.id ?? o?.id
      if (id !== undefined && id !== null) m.set(idEquipo(id), { rol: typeof o.rol === 'string' ? o.rol : null, codigo: typeof o?.equipo?.codigo === 'string' ? o.equipo.codigo : null })
    }
    roles.set(clienteId, { roles: m, hasta: ahoraMs() + MINUTOS_ROLES * 60_000 })
    if (roles.size > 2000) for (const [k, v] of roles) if (v.hasta <= ahoraMs()) roles.delete(k)
    return m
  }

  async function vigenciaDeEquipo(req: Request, c: FilaCliente, equipoId: string): Promise<VigenciaEquipo> {
    const d = (await rolesDe(req, c)).get(idEquipo(equipoId))
    return (await vigencias(ctx, c, [{ id: equipoId, rol: d?.rol ?? null, codigo: d?.codigo ?? null }])).get(idEquipo(equipoId))!
  }

  /** Corre lo nuestro: un error nuestro nunca deja pasar datos sin filtrar (503 claro); los de la sesión, como son. */
  const controlado = (fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
    try {
      await fn(req, res)
    } catch (e) {
      if (e instanceof AppError) { res.status(e.estado).set('Cache-Control', 'no-store').json({ detail: e.message }); return }
      ctx.log.error({ err: e, ruta: req.path }, 'Proxy de Telemet: falló el control de vigencia')
      res.status(503).set('Cache-Control', 'no-store').json({ detail: ERROR_NUESTRO })
    }
  }

  const negar = (res: Response, v: VigenciaEquipo) => { res.status(403).set('Cache-Control', 'no-store').json({ detail: motivoEnPalabras(v), suscripcion: v.motivo }) }

  // ─── Sin control: la cuenta ────────────────────────────────────────────────────────────────────────────
  const paso = controlado(async (req, res) => { responder(res, await pedir(req, req.path)) })
  r.all(/^\/auth\/.+/, paso)
  r.get('/app/perfil', paso)
  r.patch('/app/perfil', paso)
  r.post('/app/equipos/registrar', paso)
  r.post('/app/equipos/vincular', paso)
  r.post('/app/equipos/alta', paso) // alta con el código de la tarjeta (equipos con firmware 2, 10/12/2026)
  r.patch('/app/alertas/:alerta', paso)
  r.post('/app/equipos/:id/alertas/marcar-leidas', paso)
  r.delete('/app/equipos/:id', paso)

  // ─── La lista de equipos: los no vigentes, sin su último dato ──────────────────────────────────────────
  r.get('/app/equipos', controlado(async (req, res) => {
    const c = await cliente(req)
    const t = await pedir(req, '/app/equipos')
    const lista = jsonDe(t)
    if (t.estado !== 200 || !Array.isArray(lista)) { responder(res, t); return }
    guardarRoles(c.id, lista)
    const v = await vigencias(ctx, c, lista.map(x => {
      const o = x as { equipo?: { id?: unknown; codigo?: unknown }; rol?: string }
      return { id: String(o?.equipo?.id ?? ''), rol: o?.rol ?? null, codigo: typeof o?.equipo?.codigo === 'string' ? o.equipo.codigo : null }
    }))
    responder(res, t, lista.map(x => {
      const o = x as { equipo?: { id?: unknown }; ultimo_dato?: { fecha?: unknown } | null }
      const vi = v.get(idEquipo(o?.equipo?.id))
      if (!vi) return x
      const ultimo = vi.vigente && o.ultimo_dato && fechaVisible(o.ultimo_dato.fecha, vi.periodos) ? o.ultimo_dato : null
      return { ...o, ultimo_dato: ultimo, suscripcion: { vigente: vi.vigente, motivo: vi.motivo } }
    }))
  }))

  // ─── Un equipo: solo vigente ───────────────────────────────────────────────────────────────────────────
  const conEquipoVigente = controlado(async (req, res) => {
    const c = await cliente(req)
    const v = await vigenciaDeEquipo(req, c, String(req.params.id))
    if (!v.vigente) { negar(res, v); return }
    responder(res, await pedir(req, req.path))
  })
  r.get('/app/equipos/:id/usuarios', conEquipoVigente)
  r.post('/app/equipos/:id/usuarios', conEquipoVigente)
  r.patch('/app/equipos/:id/usuarios/:mail', conEquipoVigente)
  r.delete('/app/equipos/:id/usuarios/:mail', conEquipoVigente)
  r.patch('/app/equipos/:id/info', conEquipoVigente)
  r.patch('/app/equipos/:id/parametros', conEquipoVigente)

  // ─── Datos: vigente y filtrados por fecha a sus períodos pagos ─────────────────────────────────────────
  r.get('/app/datos/:id/recientes', controlado(async (req, res) => {
    const c = await cliente(req)
    const v = await vigenciaDeEquipo(req, c, String(req.params.id))
    if (!v.vigente) { negar(res, v); return }
    const t = await pedir(req, req.path)
    const d = jsonDe(t)
    if (t.estado !== 200 || !Array.isArray(d)) { responder(res, t, t.estado === 200 ? [] : undefined); return }
    responder(res, t, d.filter(x => fechaVisible((x as { fecha?: unknown })?.fecha, v.periodos)))
  }))

  r.get('/app/datos/:id/historico', controlado(async (req, res) => {
    const c = await cliente(req)
    const v = await vigenciaDeEquipo(req, c, String(req.params.id))
    if (!v.vigente) { negar(res, v); return }
    const t = await pedir(req, req.path)
    const d = jsonDe(t) as { agrupados?: unknown[]; total_registros?: number } | null
    if (t.estado !== 200 || !d || !Array.isArray(d.agrupados)) { responder(res, t, t.estado === 200 ? { agrupados: [], total_registros: 0 } : undefined); return }
    const agrupados = d.agrupados.filter(x => fechaVisible((x as { periodo?: unknown; fecha?: unknown })?.periodo ?? (x as { fecha?: unknown })?.fecha, v.periodos))
    const total = agrupados.reduce<number>((s, x) => s + (Number((x as { cantidad?: unknown }).cantidad) || 0), 0)
    responder(res, t, { ...d, agrupados, total_registros: total })
  }))

  r.get('/app/datos/:id/exportar', controlado(async (req, res) => {
    const c = await cliente(req)
    const v = await vigenciaDeEquipo(req, c, String(req.params.id))
    if (!v.vigente) { negar(res, v); return }
    const desde = String(req.query.desde ?? ''), hasta = String(req.query.hasta ?? '')
    if (!rangoVisible(desde, hasta, v.periodos)) {
      res.status(403).set('Cache-Control', 'no-store').json({ detail: 'Ese rango incluye días sin suscripción, que no se muestran: elegí fechas de cuando estaba paga.' })
      return
    }
    responder(res, await pedir(req, req.path, { ms: MS_EXPORTAR }))
  }))

  // ─── Alertas: solo de equipos vigentes y de sus períodos pagos ─────────────────────────────────────────
  r.get('/app/alertas', controlado(async (req, res) => {
    const c = await cliente(req)
    const t = await pedir(req, '/app/alertas')
    const d = jsonDe(t) as { items?: unknown[]; total?: number } | null
    if (t.estado !== 200 || !d || !Array.isArray(d.items)) { responder(res, t, t.estado === 200 ? { ...d, items: [], total: 0 } : undefined); return }
    const r2 = await rolesDe(req, c)
    const ids = [...new Set(d.items.map(x => String((x as { equipo_id?: unknown })?.equipo_id ?? '')))]
    const v = await vigencias(ctx, c, ids.map(id => ({ id, rol: r2.get(idEquipo(id))?.rol ?? null, codigo: r2.get(idEquipo(id))?.codigo ?? null })))
    const items = d.items.filter(x => {
      const o = x as { equipo_id?: unknown; fecha?: unknown; inicio?: unknown }
      const vi = v.get(idEquipo(o.equipo_id))
      return !!vi?.vigente && fechaVisible(o.fecha ?? o.inicio, vi.periodos)
    })
    // El total es aproximado si hubo que sacar alertas (Telemet pagina antes del filtro).
    responder(res, t, { ...d, items, total: typeof d.total === 'number' ? d.total - (d.items.length - items.length) : items.length })
  }))

  // Lo que no está en la lista no pasa.
  r.use((_req, res) => { res.status(404).set('Cache-Control', 'no-store').json({ detail: 'No encontrado' }) })
  return r
}
