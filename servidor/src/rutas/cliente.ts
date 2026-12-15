// Lo comercial para el cliente (08/12/2026), en la página /suscripcion (sitio/) y en la ventana de términos de la app:
// su estado, el pedido de equipos (cada equipo con su suscripción y su checkout de Mercado Pago, desde el 15/12/2026),
// los datos de envío, sus facturas y la baja de cada equipo. Se identifica
// con el token de la app de clientes (Authorization: Bearer <token de Telemet>), comprobado con Telemet.
// El botón de arrepentimiento público (sin sesión, Res. 424/2020) confirma por email.
import { Router, type Request } from 'express'
import rateLimit from 'express-rate-limit'
import { z } from 'zod'
import type { Contexto } from '../contexto'
import { filas, una } from '../lib/db'
import { AppError } from '../lib/errores'
import { fechaBsAs, isoDeInstante } from '../lib/fecha'
import { leerParametro } from '../lib/parametros'
import { aceptarTerminos, clienteDeSesion, terminosPendientes, type FilaCliente } from '../comercial/clientes'
import { clienteMP } from '../comercial/cuentaMP'
import { configFacturacion, facturaParaMostrar, type FilaFactura } from '../comercial/facturas'
import { codigoParaMostrar, esDeEquipo, type FilaLicencia } from '../comercial/licencias'
import { envioSchema, equiposParaSuscribir, facturaSchema, guardarEnvio, guardarFactura, iniciarPedido, type FilaPedido } from '../comercial/pedidos'
import { abrirCheckout, aplicarEventoMP, type FilaSuscripcion } from '../comercial/suscripciones'
import { plazoArrepentimiento, confirmarSolicitud, registrarSolicitud } from '../comercial/bajas'
import { totalPedido } from '../comercial/precio'
import { resumenAcceso } from '../comercial/acceso'

const iso = (d: Date | null) => (d ? isoDeInstante(d) : null)

export function rutasCliente(ctx: Contexto): Router {
  const r = Router()
  const limite = rateLimit({
    windowMs: 15 * 60_000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false,
    skip: () => ctx.config.NODE_ENV === 'test', message: { error: 'Demasiados pedidos. Esperá unos minutos y probá de nuevo.' },
  })
  const limitePublico = rateLimit({
    windowMs: 60 * 60_000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false,
    skip: () => ctx.config.NODE_ENV === 'test', message: { error: 'Demasiados pedidos. Esperá un rato y probá de nuevo.' },
  })
  r.use(limite)
  // La respuesta tiene datos de la persona: nunca en caché.
  r.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next() })

  const cliente = (req: Request) => clienteDeSesion(ctx, req.get('authorization')?.replace(/^Bearer\s+/i, ''))

  async function estado(c: FilaCliente) {
    const [comercial, pendiente, pedidos, suscripciones, facturas, licencias, mp, config] = await Promise.all([
      leerParametro(ctx.db, 'comercial'), terminosPendientes(ctx, c),
      // Los pedidos con algún equipo que no quedó abandonado (un pedido abandonado entero no se muestra).
      filas<FilaPedido>(ctx.db,
        `SELECT * FROM pedidos p WHERE cliente_id = $1 AND EXISTS (SELECT 1 FROM suscripciones s WHERE s.pedido_id = p.id AND s.estado <> 'abandonada')
         ORDER BY creado_en DESC LIMIT 50`, [c.id]),
      filas<FilaSuscripcion>(ctx.db, 'SELECT * FROM suscripciones WHERE cliente_id = $1 ORDER BY numero', [c.id]),
      filas<FilaFactura>(ctx.db, "SELECT * FROM facturas WHERE cliente_id = $1 AND estado = 'autorizada' ORDER BY creado_en DESC LIMIT 60", [c.id]),
      filas<FilaLicencia>(ctx.db, 'SELECT * FROM licencias WHERE cliente_id = $1 ORDER BY creado_en', [c.id]),
      clienteMP(ctx), configFacturacion(ctx),
    ])
    const legales = await leerParametro(ctx.db, 'legales')
    return {
      cliente: {
        nombre: [c.nombre, c.apellido].filter(Boolean).join(' ') || null, mail: c.mail, origen: c.origen, gratisHasta: c.gratis_hasta,
        acceso: c.acceso, suspendido: !!c.suspendido_en, fiscal: c.fiscal, envio: c.envio,
      },
      terminos: { version: legales.version, pendiente: pendiente !== null },
      acceso: await resumenAcceso(ctx, c),
      precio: {
        precioMensual: comercial.precioMensual, meses: comercial.meses, precioPeriodo: totalPedido(1, comercial).precioPeriodo,
        descuentos: comercial.descuentos, maxPorPedido: comercial.maxPorPedido, diasArrepentimiento: comercial.diasArrepentimiento,
      },
      pagoDisponible: !!mp,
      // Los equipos que ya tiene sin suscripción (los de antes): se suscriben sin envío.
      equiposParaSuscribir: await equiposParaSuscribir(ctx, c),
      pedidos: pedidos.map(p => {
        const equipos = suscripciones.filter(s => s.pedido_id === p.id).map(s => {
          const l = licencias.find(x => x.suscripcion_id === s.id)
          const serie = l?.serie ?? s.equipo_existente
          const plazo = plazoArrepentimiento({ pagado_en: s.pagado_en, entregado_en: p.entregado_en }, comercial.diasArrepentimiento)
          const vivo = !['cancelada', 'abandonada'].includes(s.estado)
          return {
            id: s.id, numero: s.numero, monto: Number(s.monto), estado: s.estado, suspendida: !!s.suspendida_en,
            nombre: serie ? (c.equipos_telemet.find(e => esDeEquipo(serie, e))?.nombre ?? null) : null, serie,
            pagadoEn: iso(s.pagado_en), proximoCobro: s.proximo_cobro ? fechaBsAs(s.proximo_cobro) : null, graciaHasta: s.gracia_hasta ? fechaBsAs(s.gracia_hasta) : null,
            licencia: l ? { codigo: codigoParaMostrar(l.codigo), serie: l.serie, estado: l.estado } : null,
            // Pagar (o retomar el pago): solo un equipo esperando el pago, con la cuenta sin suspender.
            puedePagar: s.estado === 'pendiente_pago' && !c.suspendido_en,
            arrepentimiento: plazo && vivo ? plazo : null,
            puedeBaja: vivo,
          }
        })
        return {
          id: p.id, cantidad: p.cantidad, total: Number(p.total), descuentoPct: Number(p.descuento_pct), creadoEn: iso(p.creado_en), sinEnvio: p.sin_envio, meses: p.meses,
          pagados: equipos.filter(e => e.pagadoEn).length, porPagar: equipos.filter(e => e.estado === 'pendiente_pago').length,
          envio: p.envio, despacho: p.despachado_en ? { empresa: p.empresa_envio, seguimiento: p.seguimiento, en: iso(p.despachado_en) } : null, entregadoEn: iso(p.entregado_en),
          equipos,
        }
      }),
      facturas: await Promise.all(facturas.map(f => facturaParaMostrar(ctx, f, config.datos))),
    }
  }

  // Lo que consulta la app al abrir y cada pocos minutos (08/12/2026) para el aviso de arriba: cuenta suspendida,
  // equipos vencidos y cobros por cortar, y si tiene que aceptar los términos nuevos. El corte en sí lo aplica el proxy
  // (rutas/proxyTelemet.ts). También es la "visita" que identifica al cliente que Telemet ya tenía.
  r.get('/acceso', async (req, res) => {
    const c = await cliente(req)
    const [resumen, pendiente] = await Promise.all([resumenAcceso(ctx, c), terminosPendientes(ctx, c)])
    res.json({ ...resumen, terminos: pendiente })
  })

  // El estado de su suscripción (la página /suscripcion).
  r.get('/estado', async (req, res) => {
    res.json(await estado(await cliente(req)))
  })

  r.post('/terminos', async (req, res) => {
    const { version } = z.object({ version: z.string().min(1).max(20) }).parse(req.body)
    await aceptarTerminos(ctx, await cliente(req), version, req.ip ?? null)
    res.json({ ok: true })
  })

  // Pedir equipos: crea una suscripción por equipo y devuelve el enlace al checkout de Mercado Pago del primero.
  r.post('/pedidos', async (req, res) => {
    const c = await cliente(req)
    const { maxPorPedido } = await leerParametro(ctx.db, 'comercial')
    const d = z.object({
      cantidad: z.number({ error: 'Elegí la cantidad' }).int().min(1, 'Al menos 1 equipo').max(maxPorPedido, `Por pedido, hasta ${maxPorPedido} equipos`),
      // Suscribir equipos que ya tiene, sin envío (sus ids de Telemet). La cantidad sale de la lista.
      equipos: z.array(z.string().trim().min(1).max(60)).min(1).max(maxPorPedido).optional(),
      terminos: z.string({ error: 'Aceptá los términos para seguir' }).min(1).max(20),
      emailMercadoPago: z.string().trim().toLowerCase().email('Revisá el email de Mercado Pago').max(200).nullish(),
    }).parse(req.body)
    res.json(await iniciarPedido(ctx, c, { cantidad: d.equipos?.length ?? d.cantidad, terminos: d.terminos, email: d.emailMercadoPago ?? null, ip: req.ip ?? null, ...(d.equipos ? { equipos: d.equipos } : {}) }))
  })

  // Pagar (o retomar el pago de) un equipo de un pedido: el enlace a su checkout de Mercado Pago.
  r.post('/suscripciones/:id/pagar', async (req, res) => {
    const c = await cliente(req)
    res.json({ initPoint: await abrirCheckout(ctx, z.string().uuid().parse(req.params.id), c.id) })
  })

  // Volviendo de Mercado Pago: se consultan en el momento los equipos del pedido que esperaban el pago (sin esperar el
  // aviso) y devuelve el estado.
  r.post('/pedidos/:id/consultar', async (req, res) => {
    const c = await cliente(req)
    const p = await una<FilaPedido>(ctx.db, 'SELECT * FROM pedidos WHERE id = $1 AND cliente_id = $2', [z.string().uuid().parse(req.params.id), c.id])
    if (!p) throw new AppError(404, 'No existe ese pedido')
    const esperando = await filas<{ preapproval_id: string }>(ctx.db, "SELECT preapproval_id FROM suscripciones WHERE pedido_id = $1 AND estado = 'pendiente_pago' AND preapproval_id IS NOT NULL", [p.id])
    for (const s of esperando) {
      await aplicarEventoMP(ctx, 'preapproval', s.preapproval_id).catch(err => ctx.log.warn({ err }, 'No se pudo consultar la suscripción al volver'))
    }
    res.json(await estado((await una<FilaCliente>(ctx.db, 'SELECT * FROM clientes WHERE id = $1', [c.id]))!))
  })

  r.put('/pedidos/:id/envio', async (req, res) => {
    const c = await cliente(req)
    await guardarEnvio(ctx, z.string().uuid().parse(req.params.id), c.id, envioSchema.parse(req.body), { ip: req.ip ?? null })
    res.json({ ok: true })
  })

  // Los datos de factura sin envío (equipos que ya tenía).
  r.put('/factura', async (req, res) => {
    const c = await cliente(req)
    await guardarFactura(ctx, c.id, facturaSchema.parse(req.body), req.ip ?? null)
    res.json({ ok: true })
  })

  // Una factura autorizada suya, con la representación para imprimirla.
  r.get('/facturas/:id', async (req, res) => {
    const c = await cliente(req)
    const f = await una<FilaFactura>(ctx.db, "SELECT * FROM facturas WHERE id = $1 AND cliente_id = $2 AND estado = 'autorizada'", [z.string().uuid().parse(req.params.id), c.id])
    if (!f) throw new AppError(404, 'No existe esa factura')
    res.json(await facturaParaMostrar(ctx, f))
  })

  const bajaSchema = z.object({
    tipo: z.enum(['arrepentimiento', 'baja']),
    // Un equipo (su suscripción); sin él, todos.
    suscripcionId: z.string().uuid().nullish(),
    motivo: z.string().trim().max(120).nullish(),
    comentario: z.string().trim().max(1000).nullish(),
  })

  // Baja o arrepentimiento desde la página de la suscripción (con sesión): se procesa en el momento.
  r.post('/baja', async (req, res) => {
    const c = await cliente(req)
    const d = bajaSchema.parse(req.body)
    res.json(await registrarSolicitud(ctx, { tipo: d.tipo, mail: c.mail, suscripcionId: d.suscripcionId ?? null, motivo: d.motivo ?? null, comentario: d.comentario ?? null, ip: req.ip ?? null, cliente: c }))
  })

  // Botón de arrepentimiento público (sin sesión): se confirma con un enlace al email de la cuenta. La respuesta es la
  // misma haya o no una cuenta con ese email (no sirve para averiguar quién es cliente).
  r.post('/arrepentimiento', limitePublico, async (req, res) => {
    const d = z.object({ mail: z.string().trim().toLowerCase().email('Revisá el email').max(200), comentario: z.string().trim().max(1000).nullish() }).parse(req.body)
    await registrarSolicitud(ctx, { tipo: 'arrepentimiento', mail: d.mail, suscripcionId: null, motivo: null, comentario: d.comentario ?? null, ip: req.ip ?? null, cliente: null })
    res.json({ ok: true })
  })

  r.post('/arrepentimiento/confirmar', limitePublico, async (req, res) => {
    const { token } = z.object({ token: z.string().min(20).max(200) }).parse(req.body)
    const r2 = await confirmarSolicitud(ctx, token)
    res.json({ estado: r2.estado })
  })

  return r
}
