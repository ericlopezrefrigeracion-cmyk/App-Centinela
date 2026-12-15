// Superadmin comercial (decisiones de Eric del 08/12/2026, igual que Al toque y Ticketya): Clientes (lista con
// métricas y la ficha: datos, pedidos con la suscripción de cada equipo, pagos, facturas, estado, actividad), Bajas
// (D10) y la facturación de ARCA en Integraciones. Desde el 15/12/2026 cada equipo es su propia suscripción: se
// suspende, se reactiva y se da de baja por separado. Toda mutación queda en la bitácora.
import { Router, type Request } from 'express'
import { z } from 'zod'
import type { Contexto } from '../contexto'
import { autenticar } from '../auth/autenticar'
import { registrarBitacora } from '../lib/bitacora'
import { filas, una } from '../lib/db'
import { AppError } from '../lib/errores'
import { esFechaValida, fechaBsAs, hoyBsAs, inicioDelDiaBsAs, isoDeInstante, msEntre, ahora } from '../lib/fecha'
import { guardarSecreto, SECRETOS_ARCA } from '../lib/parametros'
import { certificadoCorrespondeAClave, esCuitValida, FACTURA_A, FACTURA_C, generarClaveYCsr, leerCertificado, normalizarCuit } from '../lib/arca'
import { CONDICIONES_IVA } from '../lib/comprobanteArca'
import type { FilaCliente } from '../comercial/clientes'
import { clienteArcaDe, configFacturacion, facturaParaMostrar, faltantesDelEmisor, numeroFactura, procesarFactura, type FilaFactura } from '../comercial/facturas'
import { codigoParaMostrar, serieNormalizada, type FilaLicencia } from '../comercial/licencias'
import { avisarDespacho, despachar, despachoSchema, envioSchema, guardarEnvio, type FilaPedido } from '../comercial/pedidos'
import {
  reactivarCliente, reactivarSuscripcion, suspenderCliente, suspenderSuscripcion, type FilaSuscripcion,
} from '../comercial/suscripciones'
import { pendienteParaPanel, sincronizarMP } from '../comercial/suspensionMP'
import { darDeBajaEquipo, eliminarCliente, procesarSolicitud, solicitudParaPanel, type FilaSolicitud } from '../comercial/bajas'
import { barrerPendientesMP } from '../comercial/pendientesMP'
import { estadoCliente, metricasComerciales } from '../comercial/metricas'

const uuid = z.string().uuid('Id inválido')
/** El alias del certificado en ARCA (el "computador fiscal" que se asocia a Facturación Electrónica, wsfe). */
export const ALIAS_ARCA = 'centinela'
/** Días enteros desde hoy hasta una fecha de calendario (negativo si ya pasó), en hora de Buenos Aires. */
export const diasHasta = (fecha: string) => Math.floor(msEntre(ahora(), inicioDelDiaBsAs(fecha)) / 86_400_000)
const iso = (d: Date | null) => (d ? isoDeInstante(d) : null)

export function rutasAdminComercial(ctx: Contexto): Router {
  const r = Router()
  const { db } = ctx
  r.use(autenticar(ctx))
  const bitacora = (req: Request, accion: string, entidad?: string, entidadId?: string | null, detalle?: unknown) =>
    registrarBitacora(db, { usuarioId: req.usuario!.id, accion, entidad, entidadId, detalle, ip: req.ip })
  const clienteVivo = async (id: unknown) => {
    const c = await una<FilaCliente>(db, 'SELECT * FROM clientes WHERE id = $1', [uuid.parse(id)])
    if (!c) throw new AppError(404, 'No existe ese cliente')
    return c
  }
  const pedidoDe = async (id: unknown) => {
    const p = await una<FilaPedido>(db, 'SELECT * FROM pedidos WHERE id = $1', [uuid.parse(id)])
    if (!p) throw new AppError(404, 'No existe ese pedido')
    return p
  }
  const suscripcionDe = async (id: unknown) => {
    const s = await una<FilaSuscripcion>(db, 'SELECT * FROM suscripciones WHERE id = $1', [uuid.parse(id)])
    if (!s) throw new AppError(404, 'No existe esa suscripción')
    return s
  }

  // ─── Métricas (arriba de Clientes) ──────────────────────────────────────────────────────────────────────
  r.get('/comercial/metricas', async (_req, res) => {
    res.json(await metricasComerciales(ctx))
  })

  // ─── Clientes ───────────────────────────────────────────────────────────────────────────────────────────
  r.get('/clientes', async (req, res) => {
    const filtro = z.enum(['todos', 'con_pedidos', 'por_despachar', 'problemas', 'existentes', 'prueba', 'eliminados']).catch('todos').parse(req.query.filtro)
    const lista = await filas<FilaCliente & {
      pedidos_vivos: string; equipos: string; activas: string; por_despachar: string; cobrado: string; proximo: Date | null
      rechazados: string; cortados: string; mp_pendientes: string; facturas_mal: string; estados: string[] | null
    }>(db, `
      SELECT c.*,
        (SELECT count(*) FROM suscripciones s WHERE s.cliente_id = c.id AND s.estado NOT IN ('abandonada', 'cancelada')) AS pedidos_vivos,
        (SELECT count(*) FROM licencias l WHERE l.cliente_id = c.id AND l.estado <> 'baja') AS equipos,
        (SELECT count(*) FROM licencias l WHERE l.cliente_id = c.id AND l.estado = 'activa') AS activas,
        (SELECT count(*) FROM licencias l JOIN suscripciones s ON s.id = l.suscripcion_id WHERE l.cliente_id = c.id AND l.estado = 'por_despachar' AND s.estado NOT IN ('cancelada', 'abandonada')) AS por_despachar,
        (SELECT COALESCE(sum(monto), 0) FROM cobros co WHERE co.cliente_id = c.id AND co.devuelto_en IS NULL) AS cobrado,
        (SELECT min(proximo_cobro) FROM suscripciones s WHERE s.cliente_id = c.id AND s.estado = 'activa') AS proximo,
        (SELECT count(*) FROM suscripciones s WHERE s.cliente_id = c.id AND s.estado = 'pago_rechazado') AS rechazados,
        (SELECT count(*) FROM suscripciones s WHERE s.cliente_id = c.id AND s.estado = 'cortada') AS cortados,
        (SELECT count(*) FROM suscripciones s WHERE s.cliente_id = c.id AND s.mp_pendiente IS NOT NULL) AS mp_pendientes,
        (SELECT count(*) FROM facturas f WHERE f.cliente_id = c.id AND f.estado IN ('pendiente', 'rechazada')) AS facturas_mal,
        (SELECT array_agg(s.estado) FROM suscripciones s WHERE s.cliente_id = c.id) AS estados
      FROM clientes c
      WHERE ${filtro === 'eliminados' ? 'c.eliminado_en IS NOT NULL' : filtro === 'prueba' ? 'c.eliminado_en IS NULL AND c.prueba' : 'c.eliminado_en IS NULL AND NOT c.prueba'}
      ORDER BY c.creado_en DESC LIMIT 1000`)
    const filas2 = lista.map(c => {
      const n = (v: string) => Number(v)
      const problemas = n(c.rechazados) + n(c.cortados) + n(c.mp_pendientes) + n(c.facturas_mal) + (c.suspendido_en ? 1 : 0)
      return {
        id: c.id, mail: c.mail, nombre: [c.nombre, c.apellido].filter(Boolean).join(' ') || null, telefono: c.telefono, origen: c.origen,
        gratisHasta: c.gratis_hasta, estado: estadoCliente({ eliminado: !!c.eliminado_en, suspendido: !!c.suspendido_en, acceso: c.acceso, gratisHasta: c.gratis_hasta, hoy: hoyBsAs(), estadosSuscripciones: c.estados ?? [] }),
        acceso: c.acceso, equipos: n(c.equipos), activas: n(c.activas), porDespachar: n(c.por_despachar), cobrado: Number(c.cobrado),
        proximoCobro: c.proximo ? fechaBsAs(c.proximo) : null, problemas, prueba: c.prueba, ultimaVisita: iso(c.ultima_visita), creadoEn: iso(c.creado_en),
        pedidosVivos: n(c.pedidos_vivos),
      }
    })
    const filtradas = filas2.filter(c => filtro === 'con_pedidos' ? c.pedidosVivos > 0 : filtro === 'por_despachar' ? c.porDespachar > 0
      : filtro === 'problemas' ? c.problemas > 0 : filtro === 'existentes' ? c.origen === 'existente' : true)
    res.json({ clientes: filtradas })
  })

  r.get('/clientes/:id', async (req, res) => {
    const c = await clienteVivo(req.params.id)
    const [pedidos, suscripciones, licencias, cobros, facturas, solicitudes, cambios, config] = await Promise.all([
      filas<FilaPedido>(db, 'SELECT * FROM pedidos WHERE cliente_id = $1 ORDER BY creado_en DESC', [c.id]),
      filas<FilaSuscripcion>(db, 'SELECT * FROM suscripciones WHERE cliente_id = $1 ORDER BY numero', [c.id]),
      filas<FilaLicencia>(db, 'SELECT * FROM licencias WHERE cliente_id = $1 ORDER BY creado_en', [c.id]),
      filas<{ id: string; suscripcion_id: string; mp_pago_id: string; monto: string; periodo_desde: string; periodo_hasta: string; devuelto_en: Date | null; creado_en: Date }>(db,
        'SELECT * FROM cobros WHERE cliente_id = $1 ORDER BY creado_en DESC', [c.id]),
      filas<FilaFactura>(db, 'SELECT * FROM facturas WHERE cliente_id = $1 ORDER BY creado_en DESC', [c.id]),
      filas<FilaSolicitud>(db, 'SELECT * FROM solicitudes_baja WHERE cliente_id = $1 ORDER BY creado_en DESC', [c.id]),
      filas<{ id: string; estado: string; motivo: string; aplicado_en: Date | null; error: string | null; creado_en: Date }>(db,
        'SELECT * FROM cambios_telemet WHERE cliente_id = $1 ORDER BY creado_en DESC LIMIT 20', [c.id]),
      configFacturacion(ctx),
    ])
    const ids = [c.id, ...pedidos.map(p => p.id), ...suscripciones.map(s => s.id), ...licencias.map(l => l.id), ...facturas.map(f => f.id), ...solicitudes.map(s => s.id)]
    const actividad = await filas<{ id: string; en: Date; usuario_id: string | null; accion: string; entidad: string | null; entidad_id: string | null; detalle: unknown }>(db,
      'SELECT * FROM bitacora WHERE entidad_id = ANY($1::text[]) ORDER BY en DESC LIMIT 200', [ids])
    const cobrado = cobros.filter(x => !x.devuelto_en).reduce((s, x) => s + Number(x.monto), 0)
    res.json({
      cliente: {
        id: c.id, mail: c.mail, telemetUsuarioId: c.telemet_usuario_id, nombre: c.nombre, apellido: c.apellido, telefono: c.telefono,
        origen: c.origen, origenMotivo: c.origen_motivo, gratisHasta: c.gratis_hasta, avisoGratis: iso(c.aviso_gratis_en),
        equiposTelemet: c.equipos_telemet, equiposVistos: iso(c.equipos_vistos_en), ultimaVisita: iso(c.ultima_visita),
        terminos: c.terminos_version ? { version: c.terminos_version, en: iso(c.terminos_aceptados_en) } : null,
        fiscal: c.fiscal, envio: c.envio, suspendido: c.suspendido_en ? { en: iso(c.suspendido_en), motivo: c.suspendido_motivo } : null,
        acceso: c.acceso, accesoMotivo: c.acceso_motivo, accesoCambiado: iso(c.acceso_cambiado_en), notas: c.notas, prueba: c.prueba,
        eliminado: iso(c.eliminado_en), creadoEn: iso(c.creado_en),
        estado: estadoCliente({ eliminado: !!c.eliminado_en, suspendido: !!c.suspendido_en, acceso: c.acceso, gratisHasta: c.gratis_hasta, hoy: hoyBsAs(), estadosSuscripciones: suscripciones.map(s => s.estado) }),
      },
      metricas: {
        cobrado, cobros: cobros.filter(x => !x.devuelto_en).length,
        devuelto: cobros.filter(x => x.devuelto_en).reduce((s, x) => s + Number(x.monto), 0),
        equipos: licencias.filter(l => l.estado !== 'baja').length, activas: licencias.filter(l => l.estado === 'activa').length,
        anual: suscripciones.filter(s => ['activa', 'pago_rechazado'].includes(s.estado)).reduce((t, s) => t + Number(s.monto), 0),
      },
      pedidos: pedidos.map(p => ({
        id: p.id, cantidad: p.cantidad, precioMensual: Number(p.precio_mensual), meses: p.meses, descuentoPct: Number(p.descuento_pct), total: Number(p.total),
        emailPago: p.email_pago, sinEnvio: p.sin_envio, creadoEn: iso(p.creado_en), envio: p.envio, envioCargado: iso(p.envio_cargado_en),
        despacho: { empresa: p.empresa_envio, seguimiento: p.seguimiento, en: iso(p.despachado_en), avisado: iso(p.aviso_despacho_en) },
        entregadoEn: iso(p.entregado_en),
        // Cada equipo del pedido con su suscripción de Mercado Pago, sus pagos y su licencia.
        equipos: suscripciones.filter(s => s.pedido_id === p.id).map(s => {
          const l = licencias.find(x => x.suscripcion_id === s.id)
          const pagos = cobros.filter(x => x.suscripcion_id === s.id && !x.devuelto_en)
          return {
            id: s.id, numero: s.numero, monto: Number(s.monto), estado: s.estado, estadoAntesSuspension: s.estado_antes_suspension,
            suspendida: s.suspendida_en ? { en: iso(s.suspendida_en), motivo: s.suspendida_motivo } : null, equipoExistente: s.equipo_existente,
            preapprovalId: s.preapproval_id, pagadoEn: iso(s.pagado_en), proximoCobro: s.proximo_cobro ? fechaBsAs(s.proximo_cobro) : null,
            graciaHasta: iso(s.gracia_hasta), canceladoEn: iso(s.cancelado_en), canceladoMotivo: s.cancelado_motivo, mpPendiente: pendienteParaPanel(s),
            cobrado: pagos.reduce((t, x) => t + Number(x.monto), 0), cobros: pagos.length,
            licencia: l ? { id: l.id, codigo: codigoParaMostrar(l.codigo), serie: l.serie, estado: l.estado, activadaEn: iso(l.activada_en), activadaPor: l.activada_por } : null,
          }
        }),
      })),
      cobros: cobros.map(x => {
        const s = suscripciones.find(y => y.id === x.suscripcion_id)
        const p = s ? pedidos.find(y => y.id === s.pedido_id) : null
        const serie = licencias.find(l => l.suscripcion_id === x.suscripcion_id)?.serie ?? s?.equipo_existente ?? null
        return {
          id: x.id, suscripcionId: x.suscripcion_id, equipo: serie ?? (s && p ? `Equipo ${s.numero} de ${p.cantidad}` : null),
          pagoId: x.mp_pago_id, monto: Number(x.monto), desde: x.periodo_desde, hasta: x.periodo_hasta, devuelto: iso(x.devuelto_en), fecha: iso(x.creado_en),
        }
      }),
      facturas: await Promise.all(facturas.map(f => facturaParaMostrar(ctx, f, config.datos))),
      solicitudes: solicitudes.map(solicitudParaPanel),
      telemet: cambios.map(x => ({ id: x.id, estado: x.estado, motivo: x.motivo, aplicado: iso(x.aplicado_en), error: x.error, fecha: iso(x.creado_en) })),
      actividad: actividad.map(a => ({ id: a.id, en: iso(a.en), usuario: a.usuario_id, accion: a.accion, entidad: a.entidad, entidadId: a.entidad_id, detalle: a.detalle })),
    })
  })

  const edicionCliente = z.object({
    nombre: z.string().trim().max(80).nullable().optional(),
    apellido: z.string().trim().max(80).nullable().optional(),
    telefono: z.string().trim().max(40).nullable().optional(),
    notas: z.string().trim().max(4000).nullable().optional(),
    prueba: z.boolean().optional(),
    origen: z.enum(['existente', 'nuevo']).optional(),
    gratisHasta: z.string().refine(esFechaValida, 'Fecha AAAA-MM-DD').nullable().optional(),
  })

  r.patch('/clientes/:id', async (req, res) => {
    const c = await clienteVivo(req.params.id)
    const d = edicionCliente.parse(req.body)
    const cambios: Record<string, unknown> = {}
    const set: string[] = []
    const valores: unknown[] = [c.id]
    const poner = (col: string, v: unknown, antes: unknown, clave: string) => {
      if (v === undefined || v === antes) return
      valores.push(v === '' ? null : v); set.push(`${col} = $${valores.length}`); cambios[clave] = clave === 'notas' ? 'cambiadas' : { antes, despues: v }
    }
    poner('nombre', d.nombre, c.nombre, 'nombre'); poner('apellido', d.apellido, c.apellido, 'apellido'); poner('telefono', d.telefono, c.telefono, 'telefono')
    poner('notas', d.notas, c.notas, 'notas'); poner('prueba', d.prueba, c.prueba, 'prueba'); poner('gratis_hasta', d.gratisHasta, c.gratis_hasta, 'gratisHasta')
    if (d.origen && d.origen !== c.origen) {
      poner('origen', d.origen, c.origen, 'origen')
      valores.push('Corregido a mano por el superadmin.'); set.push(`origen_motivo = $${valores.length}`)
    }
    if (set.length) {
      await db.query(`UPDATE clientes SET ${set.join(', ')} WHERE id = $1`, valores)
      await bitacora(req, 'cliente_editado', 'cliente', c.id, cambios)
    }
    res.json({ ok: true })
  })

  r.post('/clientes/:id/suspender', async (req, res) => {
    const { motivo } = z.object({ motivo: z.string().trim().min(3, 'Escribí el motivo (le llega al cliente)').max(300) }).parse(req.body)
    const c = await clienteVivo(req.params.id)
    res.json(await suspenderCliente(ctx, c.id, { motivo, usuarioId: req.usuario!.id, ip: req.ip ?? null }))
  })

  r.post('/clientes/:id/reactivar', async (req, res) => {
    const c = await clienteVivo(req.params.id)
    res.json(await reactivarCliente(ctx, c.id, { usuarioId: req.usuario!.id, ip: req.ip ?? null }))
  })

  r.delete('/clientes/:id', async (req, res) => {
    const c = await clienteVivo(req.params.id)
    if (c.eliminado_en) throw new AppError(409, 'Ya está eliminado.')
    await eliminarCliente(ctx, c.id, { usuarioId: req.usuario!.id, ip: req.ip ?? null })
    res.json({ ok: true })
  })

  // ─── La suscripción de cada equipo ──────────────────────────────────────────────────────────────────────
  r.post('/suscripciones/:id/reintentar-mp', async (req, res) => {
    const s = await suscripcionDe(req.params.id)
    res.json(await sincronizarMP(ctx, s.id, { superadminId: req.usuario!.id, ip: req.ip ?? null }))
  })

  // Suspender un solo equipo: pausa su cobro y corta sus avisos y datos; los demás equipos siguen igual.
  r.post('/suscripciones/:id/suspender', async (req, res) => {
    const { motivo } = z.object({ motivo: z.string().trim().min(3, 'Escribí el motivo (le llega al cliente)').max(300) }).parse(req.body)
    const s = await suscripcionDe(req.params.id)
    res.json(await suspenderSuscripcion(ctx, s.id, { motivo, usuarioId: req.usuario!.id, ip: req.ip ?? null }))
  })

  r.post('/suscripciones/:id/reactivar', async (req, res) => {
    const s = await suscripcionDe(req.params.id)
    res.json(await reactivarSuscripcion(ctx, s.id, { usuarioId: req.usuario!.id, ip: req.ip ?? null }))
  })

  // Dar de baja un equipo: cancela su suscripción en Mercado Pago; sigue hasta el fin del año pago.
  r.post('/suscripciones/:id/baja', async (req, res) => {
    const s = await suscripcionDe(req.params.id)
    res.json(await darDeBajaEquipo(ctx, s.id, { usuarioId: req.usuario!.id, ip: req.ip ?? null }))
  })

  // ─── Pedidos, envío y licencias ─────────────────────────────────────────────────────────────────────────

  // Eric corrige los datos de envío (o los carga por el cliente).
  r.put('/pedidos/:id/envio', async (req, res) => {
    const p = await pedidoDe(req.params.id)
    await guardarEnvio(ctx, p.id, p.cliente_id, envioSchema.parse(req.body), { usuarioId: req.usuario!.id, ip: req.ip ?? null })
    res.json({ ok: true })
  })

  r.put('/pedidos/:id/despacho', async (req, res) => {
    const p = await pedidoDe(req.params.id)
    await despachar(ctx, p.id, despachoSchema.parse(req.body), { usuarioId: req.usuario!.id, ip: req.ip ?? null })
    res.json({ ok: true })
  })

  r.post('/pedidos/:id/avisar-despacho', async (req, res) => {
    const p = await pedidoDe(req.params.id)
    if (!p.seguimiento) throw new AppError(409, 'Primero cargá el seguimiento.')
    await avisarDespacho(ctx, p.id)
    await bitacora(req, 'despacho_reavisado', 'pedido', p.id)
    res.json({ ok: true })
  })

  r.put('/pedidos/:id/entregado', async (req, res) => {
    const { entregado } = z.object({ entregado: z.boolean() }).parse(req.body)
    const p = await pedidoDe(req.params.id)
    await db.query(`UPDATE pedidos SET entregado_en = ${entregado ? 'COALESCE(entregado_en, now())' : 'NULL'} WHERE id = $1`, [p.id])
    await bitacora(req, entregado ? 'pedido_entregado' : 'pedido_entrega_deshecha', 'pedido', p.id)
    res.json({ ok: true })
  })

  const licenciaDe = async (id: unknown) => {
    const l = await una<FilaLicencia>(db, 'SELECT * FROM licencias WHERE id = $1', [uuid.parse(id)])
    if (!l) throw new AppError(404, 'No existe esa licencia')
    return l
  }

  r.put('/licencias/:id', async (req, res) => {
    const l = await licenciaDe(req.params.id)
    const { serie } = z.object({ serie: z.string().trim().max(60).nullable() }).parse(req.body)
    const nueva = serie ? serieNormalizada(serie) : null
    if (l.estado === 'baja') throw new AppError(409, 'La licencia está dada de baja.')
    if (nueva && await una(db, "SELECT 1 FROM licencias WHERE serie = $1 AND id <> $2 AND estado <> 'baja'", [nueva, l.id])) throw new AppError(409, `La serie ${nueva} ya está en otra licencia.`)
    // Otra serie: el id de Telemet anotado era del equipo anterior (se vuelve a anotar al verse el nuevo).
    await db.query('UPDATE licencias SET serie = $2, telemet_equipo_id = CASE WHEN serie IS DISTINCT FROM $2 THEN NULL ELSE telemet_equipo_id END WHERE id = $1', [l.id, nueva])
    await bitacora(req, 'licencia_editada', 'licencia', l.id, { antes: l.serie, despues: nueva })
    res.json({ ok: true })
  })

  // Hasta tener los endpoints de Telemet: Eric la marca activa cuando ve el equipo en la cuenta del cliente.
  r.post('/licencias/:id/activar', async (req, res) => {
    const l = await licenciaDe(req.params.id)
    if (!l.serie) throw new AppError(409, 'Primero cargá la serie del equipo.')
    if (l.estado === 'baja' || l.estado === 'activa') throw new AppError(409, l.estado === 'activa' ? 'Ya está activa.' : 'La licencia está dada de baja.')
    await db.query("UPDATE licencias SET estado = 'activa', activada_en = now(), activada_por = 'manual' WHERE id = $1", [l.id])
    await bitacora(req, 'licencia_activada', 'licencia', l.id, { serie: l.serie, por: 'manual' })
    res.json({ ok: true })
  })

  r.post('/licencias/:id/desactivar', async (req, res) => {
    const l = await licenciaDe(req.params.id)
    if (l.estado !== 'activa') throw new AppError(409, 'No está activa.')
    await db.query("UPDATE licencias SET estado = 'despachada', activada_en = NULL, activada_por = NULL WHERE id = $1", [l.id])
    await bitacora(req, 'licencia_desactivada', 'licencia', l.id, { serie: l.serie })
    res.json({ ok: true })
  })

  r.post('/facturas/:id/reintentar', async (req, res) => {
    const f = await una<FilaFactura>(db, 'SELECT * FROM facturas WHERE id = $1', [uuid.parse(req.params.id)])
    if (!f) throw new AppError(404, 'No existe esa factura')
    if (f.estado === 'rechazada') await db.query("UPDATE facturas SET estado = 'pendiente', motivo = NULL WHERE id = $1", [f.id])
    const estado = await procesarFactura(ctx, f.id)
    await bitacora(req, 'factura_reintentada', 'factura', f.id, { antes: f.estado, despues: estado, comprobante: numeroFactura(f) })
    res.json({ estado })
  })

  // ─── Bajas (D10) ────────────────────────────────────────────────────────────────────────────────────────
  r.get('/bajas', async (_req, res) => {
    const lista = await filas<FilaSolicitud & { prueba: boolean | null }>(db,
      'SELECT s.*, c.prueba FROM solicitudes_baja s LEFT JOIN clientes c ON c.id = s.cliente_id WHERE c.prueba IS NOT TRUE ORDER BY s.creado_en DESC LIMIT 300')
    res.json({ bajas: lista.map(solicitudParaPanel) })
  })

  r.post('/bajas/:id/reintentar', async (req, res) => {
    const id = uuid.parse(req.params.id)
    const r2 = await procesarSolicitud(ctx, id, req.usuario!.id)
    await bitacora(req, 'baja_reintentada', 'solicitud_baja', id, { estado: r2.estado })
    res.json({ estado: r2.estado })
  })

  // ─── Suscripciones pendientes de Mercado Pago (E10, 6) ──────────────────────────────────────────────────
  r.get('/comercial/pendientes-mp', async (_req, res) => {
    res.json(await barrerPendientesMP(ctx, { aplicar: false }))
  })

  r.post('/comercial/pendientes-mp/cancelar', async (req, res) => {
    const resultado = await barrerPendientesMP(ctx, { aplicar: true })
    await bitacora(req, 'mp_pendientes_barridas', 'preapproval', null, { canceladas: resultado.canceladas, errores: resultado.errores.length })
    res.json(resultado)
  })

  // ─── Facturación de ARCA (Integraciones) ────────────────────────────────────────────────────────────────
  r.get('/facturacion', async (_req, res) => {
    const c = await configFacturacion(ctx)
    const pendientes = await filas<FilaFactura>(db, "SELECT * FROM facturas WHERE estado IN ('pendiente', 'rechazada', 'enviando') ORDER BY creado_en DESC LIMIT 50")
    res.json({
      csrGenerado: !!c.csrPem, certificadoCargado: !!c.certificadoPem, vencimiento: c.vencimiento, diasParaVencer: c.vencimiento ? diasHasta(c.vencimiento) : null, datos: c.datos, alias: ALIAS_ARCA,
      lista: !!(c.clavePrivadaPem && c.certificadoPem && c.datos), faltantes: faltantesDelEmisor(c.datos), condiciones: CONDICIONES_IVA,
      pendientes: pendientes.map(f => ({ id: f.id, nombre: numeroFactura(f), receptor: f.receptor_nombre, total: Number(f.total), estado: f.estado, motivo: f.motivo, clienteId: f.cliente_id })),
    })
  })

  // Pedido de certificado (CSR) para cargar en ARCA con el alias "centinela". Genera una clave privada nueva que nunca
  // sale del servidor. Usa el CUIT de Eric (el que se escriba acá) y queda en los datos del emisor.
  r.post('/facturacion/csr', async (req, res) => {
    const d = z.object({
      cuit: z.string().trim().transform(normalizarCuit).refine(esCuitValida, 'Revisá la CUIT'),
      razonSocial: z.string().trim().min(1, 'Escribí la razón social').max(200),
    }).parse(req.body)
    const { clavePrivadaPem, csrPem } = generarClaveYCsr({ cuit: d.cuit, razonSocial: d.razonSocial, alias: ALIAS_ARCA })
    await guardarSecreto(db, ctx.cifrador, SECRETOS_ARCA.clavePrivada, clavePrivadaPem)
    await guardarSecreto(db, ctx.cifrador, SECRETOS_ARCA.csr, csrPem)
    const c = await configFacturacion(ctx)
    if (!c.datos || c.datos.cuit !== d.cuit) {
      await guardarSecreto(db, ctx.cifrador, SECRETOS_ARCA.datos, JSON.stringify({ ...(c.datos ?? {}), cuit: d.cuit, razonSocial: c.datos?.razonSocial ?? d.razonSocial }))
    }
    await bitacora(req, 'facturacion_csr_generado', 'integracion', 'arca', { cuit: d.cuit })
    res.json({ csr: csrPem })
  })

  r.get('/facturacion/csr', async (_req, res) => {
    const c = await configFacturacion(ctx)
    if (!c.csrPem) throw new AppError(404, 'Todavía no se generó el pedido de certificado')
    res.type('application/pkcs10').attachment('centinela-facturacion.csr').send(c.csrPem)
  })

  r.put('/facturacion/certificado', async (req, res) => {
    const { certificado } = z.object({ certificado: z.string().trim().min(1, 'Pegá el certificado').max(20_000) }).parse(req.body)
    const c = await configFacturacion(ctx)
    if (!c.clavePrivadaPem) throw new AppError(409, 'Primero generá el pedido de certificado (CSR) acá y cargalo en ARCA.')
    let datos
    try { datos = leerCertificado(certificado) } catch { throw new AppError(400, 'Eso no parece un certificado. Pegá el contenido completo del archivo .crt que te da ARCA.') }
    if (!certificadoCorrespondeAClave(certificado, c.clavePrivadaPem)) throw new AppError(400, 'Ese certificado no corresponde al último pedido (CSR) generado acá.')
    await guardarSecreto(db, ctx.cifrador, SECRETOS_ARCA.certificado, certificado)
    // Certificado nuevo: el punto de venta se vuelve a verificar con él en el próximo guardado de los datos del emisor.
    if (c.datos?.puntoVentaVerificado) await guardarSecreto(db, ctx.cifrador, SECRETOS_ARCA.datos, JSON.stringify({ ...c.datos, puntoVentaVerificado: false }))
    await bitacora(req, 'facturacion_certificado_cargado', 'integracion', 'arca', { vencimiento: datos.vencimiento.toISOString().slice(0, 10) })
    res.json({ ok: true, vencimiento: datos.vencimiento.toISOString().slice(0, 10) })
  })

  const datosEmisorSchema = z.object({
    puntoVenta: z.coerce.number().int().min(1, 'Punto de venta inválido').max(99999),
    razonSocial: z.string().trim().min(1, 'Escribí la razón social').max(200),
    nombreFantasia: z.string().trim().max(200).nullish().transform(v => v || null),
    domicilio: z.string().trim().min(1, 'Escribí el domicilio comercial').max(300),
    condicionIva: z.enum(CONDICIONES_IVA, { message: 'Elegí la condición frente al IVA' }),
    iibb: z.string().trim().min(1, 'Escribí el número de Ingresos Brutos (o «Exento»)').max(50),
    inicioActividades: z.string().refine(esFechaValida, 'Fecha AAAA-MM-DD'),
  })

  // Datos del emisor. Con el certificado cargado, el punto de venta se verifica contra ARCA en el mismo guardado si
  // cambió o si todavía no se verificó con este certificado (último número autorizado; no emite nada): si ARCA no lo
  // acepta, no se guarda (D4: sin botón Probar). Así un punto de venta guardado antes del certificado también se verifica.
  r.put('/facturacion/datos', async (req, res) => {
    const d = datosEmisorSchema.parse(req.body)
    const c = await configFacturacion(ctx)
    if (!c.datos?.cuit) throw new AppError(409, 'Primero generá el pedido de certificado con tu CUIT.')
    const verificar = !!(c.clavePrivadaPem && c.certificadoPem) && (c.datos.puntoVenta !== d.puntoVenta || !c.datos.puntoVentaVerificado)
    if (verificar && c.clavePrivadaPem && c.certificadoPem) {
      try {
        const tipo = /monotribut/i.test(d.condicionIva) ? FACTURA_C : FACTURA_A
        await clienteArcaDe(ctx, { cuit: c.datos.cuit, certificadoPem: c.certificadoPem, clavePrivadaPem: c.clavePrivadaPem }).ultimoAutorizado(d.puntoVenta, tipo)
        ctx.integraciones.ok('arca')
      } catch (e) {
        ctx.integraciones.error('arca', e)
        throw new AppError(400, `No se guardó: ARCA no aceptó el punto de venta ${d.puntoVenta} (${e instanceof Error ? e.message : String(e)}).`)
      }
    }
    await guardarSecreto(db, ctx.cifrador, SECRETOS_ARCA.datos, JSON.stringify({ ...d, cuit: c.datos.cuit, puntoVentaVerificado: verificar || (c.datos.puntoVenta === d.puntoVenta && !!c.datos.puntoVentaVerificado) }))
    await bitacora(req, 'facturacion_datos', 'integracion', 'arca', { puntoVenta: d.puntoVenta, condicionIva: d.condicionIva })
    res.json({ ok: true })
  })

  return r
}
