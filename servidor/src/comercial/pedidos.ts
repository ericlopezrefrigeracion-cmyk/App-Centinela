// Pedidos de equipos con su suscripción anual (decisiones de Eric del 08/12/2026). El recorrido:
//   1. El cliente toca "Agregar equipo" en la app → /suscripcion: elige la cantidad, ve el total anual, acepta los
//      términos y va a Mercado Pago (una suscripción anual por pedido, iniciarPedido).
//   2. Mercado Pago avisa (webhook) que autorizó y cobró: el pedido queda activo, se registra el cobro, sale la factura
//      y se crean las licencias, una por equipo (aplicarEventoMP).
//   3. El cliente carga los datos de envío y de factura (guardarEnvio).
//   4. Eric despacha: carga la empresa, el número de seguimiento y la serie de cada equipo; el cliente recibe un mail con
//      el seguimiento (despachar).
//   5. Cada año Mercado Pago cobra solo; antes se avisa por mail. Si un cobro se rechaza, se avisa con la fecha del
//      corte; si no se regulariza en diasGracia días, se cortan los avisos y el acceso (decisión del 04/12): queda como
//      estado del lado de Eric y en cambios_telemet hasta tener el endpoint de Telemet.
import { z } from 'zod'
import type { Contexto } from '../contexto'
import { registrarBitacora } from '../lib/bitacora'
import { filas, transaccion, una } from '../lib/db'
import { AppError } from '../lib/errores'
import { ahora, desdeAhora, fechaBsAs, formatearFecha, formatearPesos, hoyBsAs, inicioDelDiaBsAs, instanteDeISO, sumarDiasFecha, sumarMesesFecha } from '../lib/fecha'
import { leerParametro } from '../lib/parametros'
import { esCuitValida, normalizarCuit } from '../lib/arca'
import type { DatosEnvio, DatosFiscales, FilaCliente } from './clientes'
import { exigirMP, clienteMP, volverA } from './cuentaMP'
import { avisarSuperadmin, enviarAlCliente } from './emails'
import { completarDatosFactura, facturarCobro } from './facturas'
import { crearLicencias, esDeEquipo, serieNormalizada } from './licencias'
import { esCancelada } from './mercadopago'
import { cancelarSuscripcionMP } from './pendientesMP'
import { claveSuspension, sincronizarMP } from './suspensionMP'
import { avisoFinSinCargo, descuentoPara, totalPedido } from './precio'
import { enviarAviso } from '../avisos/avisos'

export type EstadoPedido = 'pendiente_pago' | 'activa' | 'pago_rechazado' | 'cortada' | 'suspendida' | 'cancelada' | 'abandonado'

export interface FilaPedido {
  id: string; cliente_id: string; cantidad: number; precio_mensual: string; meses: number; descuento_pct: string; total: string
  estado: EstadoPedido; estado_antes_suspension: EstadoPedido | null; preapproval_id: string | null; email_pago: string | null; terminos_version: string | null
  proximo_cobro: Date | null; pagado_en: Date | null; gracia_hasta: Date | null; aviso_corte_en: Date | null; aviso_renovacion_de: Date | null
  cancelado_en: Date | null; cancelado_motivo: string | null
  mp_pendiente: 'pausar' | 'reanudar' | null; mp_pendiente_clave: string | null; mp_pendiente_error: string | null; mp_pendiente_intentos: number
  mp_pendiente_desde: Date | null; mp_pausada_en: Date | null
  envio: DatosEnvio | null; envio_cargado_en: Date | null; empresa_envio: string | null; seguimiento: string | null
  despachado_en: Date | null; aviso_despacho_en: Date | null; entregado_en: Date | null; recordatorio_corte_en: Date | null
  sin_envio: boolean; equipos_existentes: string[] | null; creado_en: Date
}

/**
 * Los equipos de un pedido con su nombre en la app y su serie ("Cámara de carnes (CNT-001) y CNT-002"), para que los
 * avisos del corte digan de qué equipo se trata (el corte es por equipo).
 */
export async function nombresDeEquipos(ctx: Contexto, p: Pick<FilaPedido, 'id' | 'cantidad'>, c: Pick<FilaCliente, 'equipos_telemet'>): Promise<string> {
  const series = (await filas<{ serie: string | null }>(ctx.db, "SELECT serie FROM licencias WHERE pedido_id = $1 AND estado <> 'baja' ORDER BY creado_en", [p.id])).map(l => l.serie)
  const conSerie = series.filter((x): x is string => !!x).map(serie => {
    const nombre = c.equipos_telemet.find(e => esDeEquipo(serie, e))?.nombre
    return nombre ? `${nombre} (${serie})` : serie
  })
  const sinSerie = (series.length || p.cantidad) - conSerie.length
  const partes = [...conSerie, ...(sinSerie > 0 ? [sinSerie === 1 ? '1 equipo todavía sin despachar' : `${sinSerie} equipos todavía sin despachar`] : [])]
  return partes.length <= 1 ? (partes[0] ?? '') : `${partes.slice(0, -1).join(', ')} y ${partes.at(-1)}`
}

/** El teléfono para WhatsApp: el de los datos de envío o el del perfil de Telemet. */
const telefonoDe = (c: Pick<FilaCliente, 'telefono' | 'envio'>) => c.envio?.telefono ?? c.telefono

/** Los estados en que el pedido puede estar cobrando (o cobrar) en Mercado Pago. */
export const ESTADOS_COBRANDO: EstadoPedido[] = ['activa', 'pago_rechazado', 'cortada']

// ─── Datos de envío y de factura (después de pagar) ───────────────────────────────────────────────────────────

const textoCorto = (campo: string, max: number) => z.string({ error: `Completá ${campo}` }).trim().min(1, `Completá ${campo}`).max(max)

export const envioSchema = z.object({
  nombre: textoCorto('el nombre o la razón social', 120),
  docTipo: z.enum(['DNI', 'CUIT'], { error: 'Elegí DNI o CUIT' }),
  docNro: z.string({ error: 'Completá el DNI o CUIT' }).trim().transform(normalizarCuit),
  condicionIva: z.enum(['RESPONSABLE_INSCRIPTO', 'MONOTRIBUTO', 'EXENTO', 'CONSUMIDOR_FINAL']).default('CONSUMIDOR_FINAL'),
  telefono: textoCorto('el teléfono', 40).refine(v => /\d{6,}/.test(v.replace(/\D/g, '')), 'Revisá el teléfono'),
  direccion: textoCorto('la dirección', 160),
  localidad: textoCorto('la localidad', 80),
  provincia: textoCorto('la provincia', 60),
  codigoPostal: textoCorto('el código postal', 10).refine(v => /^[A-Za-z]?\d{4}[A-Za-z]{0,3}$/.test(v.replace(/\s+/g, '')), 'Revisá el código postal'),
  aclaracion: z.string().trim().max(300).nullish().transform(v => v || null),
}).superRefine((d, c) => {
  if (d.docTipo === 'DNI' && !/^\d{7,8}$/.test(d.docNro)) c.addIssue({ code: 'custom', path: ['docNro'], message: 'El DNI tiene 7 u 8 números' })
  if (d.docTipo === 'CUIT' && !esCuitValida(d.docNro)) c.addIssue({ code: 'custom', path: ['docNro'], message: 'Revisá la CUIT: no es válida' })
  if (d.docTipo === 'CUIT' && d.condicionIva === 'CONSUMIDOR_FINAL') c.addIssue({ code: 'custom', path: ['condicionIva'], message: 'Con CUIT, elegí la condición frente al IVA' })
})
export type DatosEnvioForm = z.infer<typeof envioSchema>

export function separarEnvio(d: DatosEnvioForm): { fiscal: DatosFiscales; envio: DatosEnvio } {
  return {
    fiscal: { nombre: d.nombre, docTipo: d.docTipo, docNro: d.docNro, condicionIva: d.docTipo === 'DNI' ? 'CONSUMIDOR_FINAL' : d.condicionIva },
    envio: { nombre: d.nombre, telefono: d.telefono, direccion: d.direccion, localidad: d.localidad, provincia: d.provincia, codigoPostal: d.codigoPostal.replace(/\s+/g, '').toUpperCase(), aclaracion: d.aclaracion },
  }
}

// ─── 1. Iniciar el pedido ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Un pedido nuevo: su suscripción anual en Mercado Pago (pendiente hasta que el cliente la autorice en el checkout).
 * La pendiente de un pedido anterior sin pagar del mismo cliente se cancela (E10, 6).
 */
export async function iniciarPedido(ctx: Contexto, c: FilaCliente, d: { cantidad: number; terminos: string; email: string | null; ip: string | null; equipos?: string[] }): Promise<{ pedidoId: string; initPoint: string }> {
  const [comercial, legales] = await Promise.all([leerParametro(ctx.db, 'comercial'), leerParametro(ctx.db, 'legales')])
  if (d.terminos !== legales.version) throw new AppError(409, 'Hay una versión más nueva de los términos: recargá la página.', 'terminos_viejos')
  // Suscribir equipos que ya tiene (sin envío): tienen que ser suyos, sin licencia y no estar en otro pedido.
  const equipos = d.equipos?.length ? [...new Set(d.equipos.map(serieNormalizada))] : null
  if (equipos) {
    const libres = new Set((await equiposParaSuscribir(ctx, c)).map(e => serieNormalizada(e.id)))
    if (!equipos.every(e => libres.has(e))) throw new AppError(409, 'Alguno de esos equipos ya tiene suscripción o no es tuyo. Recargá la página.')
    d = { ...d, cantidad: equipos.length }
  }
  if (d.cantidad > comercial.maxPorPedido) throw new AppError(400, `Por pedido, hasta ${comercial.maxPorPedido} equipos. Para más, escribinos.`)
  if (c.suspendido_en) throw new AppError(409, 'Tu cuenta está suspendida: escribinos para resolverlo.', 'cliente_suspendido')
  const mp = await exigirMP(ctx)
  const t = totalPedido(d.cantidad, comercial)
  if (c.terminos_version !== legales.version) {
    await ctx.db.query('UPDATE clientes SET terminos_version = $2, terminos_aceptados_en = now(), terminos_ip = $3 WHERE id = $1', [c.id, legales.version, d.ip])
    await registrarBitacora(ctx.db, { accion: 'terminos_aceptados', entidad: 'cliente', entidadId: c.id, detalle: { version: legales.version, alPagar: true }, ip: d.ip })
  }
  const anteriores = await filas<FilaPedido>(ctx.db, "SELECT * FROM pedidos WHERE cliente_id = $1 AND estado = 'pendiente_pago'", [c.id])
  const pedido = (await una<FilaPedido>(ctx.db,
    `INSERT INTO pedidos (cliente_id, cantidad, precio_mensual, meses, descuento_pct, total, email_pago, terminos_version, sin_envio, equipos_existentes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
    [c.id, d.cantidad, comercial.precioMensual, comercial.meses, t.descuentoPct, t.total, d.email ?? c.mail, legales.version, !!equipos, equipos ? JSON.stringify(equipos) : null]))!
  const anual = comercial.meses === 12
  const r = await mp.crearSuscripcion({
    referencia: pedido.id, email: d.email ?? c.mail, monto: t.total, moneda: 'ARS', frecuenciaMeses: comercial.meses,
    motivo: `Centinela: ${d.cantidad === 1 ? '1 equipo' : `${d.cantidad} equipos`}${equipos ? ' que ya tenés' : ''} (suscripción ${anual ? 'anual' : `cada ${comercial.meses} meses`})`,
    volverA: volverA(ctx, pedido.id), intento: pedido.id,
  })
  await ctx.db.query('UPDATE pedidos SET preapproval_id = $2 WHERE id = $1', [pedido.id, r.id])
  await registrarBitacora(ctx.db, { accion: 'pedido_iniciado', entidad: 'pedido', entidadId: pedido.id, detalle: { cliente: c.id, cantidad: d.cantidad, total: t.total, descuentoPct: t.descuentoPct, preapprovalId: r.id, ...(equipos ? { sinEnvio: equipos } : {}) }, ip: d.ip })
  for (const a of anteriores) {
    if (!a.preapproval_id) { await ctx.db.query("UPDATE pedidos SET estado = 'abandonado' WHERE id = $1 AND estado = 'pendiente_pago'", [a.id]); continue }
    await cancelarSuscripcionMP(ctx, { preapprovalId: a.preapproval_id, pedidoId: a.id, motivo: 'reemplazada', soloPendiente: true, ip: d.ip })
      .catch(err => ctx.log.warn({ err, pedidoId: a.id }, 'No se pudo cancelar la suscripción pendiente anterior (la levanta el barrido)'))
  }
  return { pedidoId: pedido.id, initPoint: r.initPoint }
}

// ─── 2. Avisos de Mercado Pago ────────────────────────────────────────────────────────────────────────────────

const instanteDeMP = (iso: string | null, porDefecto: Date | null) => {
  if (!iso) return porDefecto
  try { return instanteDeISO(iso) } catch { return porDefecto }
}

/**
 * Aplica un aviso de Mercado Pago consultando el recurso (nunca el cuerpo del aviso, E10 5). Idempotente: un aviso
 * repetido no duplica nada (un cobro por pago).
 */
export async function aplicarEventoMP(ctx: Contexto, tipo: string, id: string): Promise<void> {
  const mp = await clienteMP(ctx)
  if (!mp) return

  if (tipo === 'subscription_preapproval' || tipo === 'preapproval') {
    const s = await mp.obtenerSuscripcion(id)
    const p = await una<FilaPedido>(ctx.db,
      'SELECT * FROM pedidos WHERE preapproval_id = $1 OR (preapproval_id IS NULL AND id::text = $2) LIMIT 1', [s.id, s.externalReference ?? ''])
    if (!p) return
    // Sin suscripción anotada (una pendiente cancelada se desvincula antes), solo cuenta una autorización.
    if (p.preapproval_id !== s.id && (p.preapproval_id || s.status !== 'authorized')) return
    const proximo = instanteDeMP(s.proximoCobro, p.proximo_cobro)
    const cliente = (await una<FilaCliente>(ctx.db, 'SELECT * FROM clientes WHERE id = $1', [p.cliente_id]))!
    if (cliente.suspendido_en && p.estado === 'suspendida') {
      // Suspendido por el superadmin: ningún aviso lo levanta. Si se autorizó un checkout que quedó abierto, se pausa.
      if (s.status === 'authorized' && !p.mp_pausada_en && p.mp_pendiente !== 'pausar') {
        await ctx.db.query(
          "UPDATE pedidos SET estado_antes_suspension = 'activa', preapproval_id = $2, proximo_cobro = $3, mp_pendiente = 'pausar', mp_pendiente_clave = $4, mp_pendiente_desde = now(), mp_pendiente_intentos = 0 WHERE id = $1",
          [p.id, s.id, proximo, claveSuspension('pausar', s.id, cliente.suspendido_en)])
        await sincronizarMP(ctx, p.id)
      } else if (esCancelada(s.status)) {
        await ctx.db.query("UPDATE pedidos SET estado_antes_suspension = 'cancelada', cancelado_en = COALESCE(cancelado_en, now()), cancelado_motivo = COALESCE(cancelado_motivo, 'mercadopago') WHERE id = $1", [p.id])
      }
      return
    }
    if (s.status === 'authorized' && ['pendiente_pago', 'abandonado', 'suspendida'].includes(p.estado)) {
      await ctx.db.query("UPDATE pedidos SET estado = 'activa', preapproval_id = $2, proximo_cobro = $3, estado_antes_suspension = NULL WHERE id = $1", [p.id, s.id, proximo])
      await registrarBitacora(ctx.db, { accion: 'pedido_autorizado', entidad: 'pedido', entidadId: p.id, detalle: { preapprovalId: s.id } })
    } else if (esCancelada(s.status) && p.estado !== 'cancelada' && p.estado !== 'abandonado') {
      await ctx.db.query("UPDATE pedidos SET estado = 'cancelada', cancelado_en = COALESCE(cancelado_en, now()), cancelado_motivo = COALESCE(cancelado_motivo, 'mercadopago'), proximo_cobro = $2 WHERE id = $1", [p.id, proximo])
      await registrarBitacora(ctx.db, { accion: 'pedido_cancelado_mp', entidad: 'pedido', entidadId: p.id })
    } else if (s.status === 'paused' && p.estado !== 'suspendida' && ESTADOS_COBRANDO.includes(p.estado)) {
      await ctx.db.query("UPDATE pedidos SET estado = 'suspendida', estado_antes_suspension = estado, mp_pausada_en = COALESCE(mp_pausada_en, now()) WHERE id = $1", [p.id])
      await registrarBitacora(ctx.db, { accion: 'pedido_pausado_mp', entidad: 'pedido', entidadId: p.id })
    } else if (proximo && p.proximo_cobro?.getTime() !== proximo.getTime()) {
      await ctx.db.query('UPDATE pedidos SET proximo_cobro = $2 WHERE id = $1', [p.id, proximo])
    }
    return
  }

  if (tipo === 'subscription_authorized_payment') {
    const pago = await mp.obtenerPagoAutorizado(id)
    const p = await una<FilaPedido>(ctx.db, 'SELECT * FROM pedidos WHERE preapproval_id = $1', [pago.preapprovalId])
    if (!p) return
    if (pago.estadoPago === 'approved') await registrarCobro(ctx, p, { pagoId: pago.pagoId ?? pago.id, monto: pago.monto })
    else if (pago.estadoPago === 'rejected') await registrarRechazo(ctx, p)
  }
  // Los "payment" sueltos (los de la suscripción llegan como subscription_authorized_payment) no se usan.
}

/** Un cobro aprobado: el período que paga, la factura, las licencias (el primero) y los avisos. Idempotente por pago. */
export async function registrarCobro(ctx: Contexto, p: FilaPedido, pago: { pagoId: string; monto: number | null }): Promise<void> {
  const comercial = await leerParametro(ctx.db, 'comercial')
  const primero = !p.pagado_en
  const s = p.preapproval_id ? await (await clienteMP(ctx))?.obtenerSuscripcion(p.preapproval_id).catch(() => null) : null
  const proximo = instanteDeMP(s?.proximoCobro ?? null, p.proximo_cobro)
  const cobro = await transaccion(ctx.db, async tx => {
    // El período sigue al anterior (un cobro reintentado después de un rechazo paga el mismo año); el primero, desde hoy.
    // Si el pedido llegó a cortarse, el período nuevo empieza hoy: los días sin pago quedan ocultos (decisión del 04/12).
    const ultimo = await una<{ periodo_hasta: string }>(tx, 'SELECT periodo_hasta FROM cobros WHERE pedido_id = $1 ORDER BY periodo_hasta DESC LIMIT 1', [p.id])
    const actual = await una<{ estado: EstadoPedido }>(tx, 'SELECT estado FROM pedidos WHERE id = $1', [p.id])
    let desde = ultimo && actual?.estado !== 'cortada' ? sumarDiasFecha(ultimo.periodo_hasta, 1) : hoyBsAs()
    // Equipos de antes, suscriptos sin envío antes de que termine su año sin cargo: el año pago empieza al terminar.
    if (!ultimo && p.sin_envio) {
      const g = await una<{ gratis_hasta: string | null }>(tx, 'SELECT gratis_hasta FROM clientes WHERE id = $1', [p.cliente_id])
      if (g?.gratis_hasta && g.gratis_hasta > desde) desde = g.gratis_hasta
    }
    const hasta = sumarDiasFecha(sumarMesesFecha(desde, p.meses), -1)
    const c = await una<{ id: string }>(tx,
      `INSERT INTO cobros (pedido_id, cliente_id, mp_pago_id, monto, cantidad, periodo_desde, periodo_hasta)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (mp_pago_id) DO NOTHING RETURNING id`,
      [p.id, p.cliente_id, pago.pagoId, pago.monto ?? Number(p.total), p.cantidad, desde, hasta])
    if (!c) return null // aviso repetido
    // Suspendido por el superadmin: el cobro se registra y se factura, pero sigue suspendido.
    await tx.query(
      `UPDATE pedidos SET estado = CASE WHEN estado = 'suspendida' THEN estado ELSE 'activa' END,
         estado_antes_suspension = CASE WHEN estado = 'suspendida' THEN 'activa' ELSE estado_antes_suspension END,
         gracia_hasta = NULL, aviso_corte_en = NULL, pagado_en = COALESCE(pagado_en, now()), proximo_cobro = COALESCE($2, proximo_cobro)
       WHERE id = $1`, [p.id, proximo])
    if (primero) await crearLicencias(tx, p)
    else {
      // Renovación: los equipos marcados para quitar dejan de estar (el monto ya había bajado en Mercado Pago).
      const quitadas = await filas<{ id: string }>(tx, "UPDATE licencias SET estado = 'baja', baja_en = now() WHERE pedido_id = $1 AND quitar_al_renovar AND estado <> 'baja' RETURNING id", [p.id])
      if (quitadas.length) {
        const vivas = await una<{ n: number }>(tx, "SELECT count(*)::int AS n FROM licencias WHERE pedido_id = $1 AND estado <> 'baja'", [p.id])
        await tx.query('UPDATE pedidos SET cantidad = $2 WHERE id = $1', [p.id, vivas?.n ?? p.cantidad])
        await tx.query('UPDATE cobros SET cantidad = $2 WHERE id = $1', [c.id, vivas?.n ?? p.cantidad])
      }
    }
    return { id: c.id, desde, hasta }
  })
  if (!cobro) return
  const cliente = (await una<FilaCliente>(ctx.db, 'SELECT * FROM clientes WHERE id = $1', [p.cliente_id]))!
  await registrarBitacora(ctx.db, { accion: 'pago_aprobado', entidad: 'pedido', entidadId: p.id, detalle: { cobro: cobro.id, monto: pago.monto, cantidad: p.cantidad, primero, periodo: `${cobro.desde} a ${cobro.hasta}` } })
  await facturarCobro(ctx, cobro.id, { horasEspera: comercial.horasEsperaDatosFactura })
  if (p.estado === 'cortada') await registrarBitacora(ctx.db, { accion: 'pedido_reactivado_por_pago', entidad: 'pedido', entidadId: p.id })
  if (cliente.prueba) return
  if (primero && p.sin_envio) {
    await enviarAlCliente(ctx, cliente.mail, {
      asunto: 'Centinela: tus equipos siguen andando', titulo: 'Tus equipos quedaron suscriptos',
      texto: `Recibimos el pago de ${p.cantidad === 1 ? '1 equipo que ya tenías' : `${p.cantidad} equipos que ya tenías`} (${formatearPesos(Number(p.total))} por año). Siguen funcionando sin cortes: el año pago va del ${formatearFecha(cobro.desde)} al ${formatearFecha(cobro.hasta)}. No hay nada que enviar ni que instalar.`,
      boton: { texto: 'Ver mi suscripción', ruta: '/suscripcion' },
    }).catch(err => ctx.log.warn({ err }, 'No se pudo avisar el pago al cliente'))
    await avisarSuperadmin(ctx, {
      asunto: `Centinela: suscribió ${p.cantidad === 1 ? '1 equipo que ya tenía' : `${p.cantidad} equipos que ya tenía`}`, titulo: 'Suscripción de equipos existentes',
      texto: `${[cliente.nombre, cliente.apellido].filter(Boolean).join(' ') || cliente.mail} pagó ${formatearPesos(Number(p.total))}. Sin envío.`,
      boton: { texto: 'Abrir la ficha', ruta: `/admin/clientes/${p.cliente_id}` },
    })
  } else if (primero) {
    await enviarAlCliente(ctx, cliente.mail, {
      asunto: 'Centinela: recibimos tu pago', titulo: 'Recibimos tu pago',
      texto: `Tu suscripción por ${p.cantidad === 1 ? '1 equipo' : `${p.cantidad} equipos`} está activa (${formatearPesos(Number(p.total))} por año, hasta el ${formatearFecha(cobro.hasta)}; se renueva sola y te avisamos antes).${p.envio ? '' : '\n\nFalta un paso: cargá los datos de envío y de factura para que te mandemos el equipo.'}`,
      boton: { texto: p.envio ? 'Ver mi suscripción' : 'Cargar los datos de envío', ruta: `/suscripcion?pedido=${p.id}` },
    }).catch(err => ctx.log.warn({ err }, 'No se pudo avisar el pago al cliente'))
    await avisarSuperadmin(ctx, {
      asunto: `Centinela: pedido pagado (${p.cantidad} ${p.cantidad === 1 ? 'equipo' : 'equipos'})`, titulo: 'Pedido pagado',
      texto: `${[cliente.nombre, cliente.apellido].filter(Boolean).join(' ') || cliente.mail} pagó ${formatearPesos(Number(p.total))} por ${p.cantidad === 1 ? '1 equipo' : `${p.cantidad} equipos`}. ${p.envio ? 'Ya cargó los datos de envío: está para despachar.' : 'Todavía no cargó los datos de envío.'}`,
      boton: { texto: 'Abrir la ficha', ruta: `/admin/clientes/${p.cliente_id}` },
    })
  }
}

/** Un cobro rechazado: aviso con la fecha del corte (siempre se avisa antes) y días de gracia. */
async function registrarRechazo(ctx: Contexto, p: FilaPedido): Promise<void> {
  if (!['activa', 'pendiente_pago'].includes(p.estado)) return
  const { diasGracia } = await leerParametro(ctx.db, 'comercial')
  const hasta = desdeAhora({ dias: diasGracia })
  const r = await ctx.db.query("UPDATE pedidos SET estado = 'pago_rechazado', gracia_hasta = $2, aviso_corte_en = now() WHERE id = $1 AND estado IN ('activa', 'pendiente_pago')", [p.id, hasta])
  if (!r.rowCount) return
  await registrarBitacora(ctx.db, { accion: 'pago_rechazado', entidad: 'pedido', entidadId: p.id, detalle: { graciaHasta: fechaBsAs(hasta) } })
  const c = await una<FilaCliente>(ctx.db, 'SELECT * FROM clientes WHERE id = $1', [p.cliente_id])
  if (!c || c.prueba) return
  // Siempre se avisa antes del corte, por email y WhatsApp, con la fecha y el nombre de cada equipo (08/12/2026).
  const equipos = await nombresDeEquipos(ctx, p, c)
  await enviarAviso(ctx, {
    tipo: 'cuenta', mail: c.mail, telefono: telefonoDe(c), canales: ['email', 'whatsapp'], entidad: { tipo: 'pedido', id: p.id },
    asunto: 'Centinela: no pudimos cobrar tu suscripción', titulo: 'No pudimos cobrar tu suscripción',
    texto: `Mercado Pago no pudo cobrar la suscripción de ${equipos} (${formatearPesos(Number(p.total))}). Revisá el medio de pago en Mercado Pago: lo vuelve a intentar solo.\n\nSi no se regulariza antes del ${formatearFecha(fechaBsAs(hasta))}, se cortan los avisos y el acceso a los datos de esos equipos hasta que se pague (los demás siguen igual). Los datos de los días sin pago no se van a ver.`,
    boton: { texto: 'Ver mi suscripción', ruta: '/suscripcion' },
  })
}

// ─── 3. Envío ─────────────────────────────────────────────────────────────────────────────────────────────────

/** El cliente (o Eric desde la ficha) carga los datos de envío y de factura de un pedido pagado. */
export async function guardarEnvio(ctx: Contexto, pedidoId: string, clienteId: string, d: DatosEnvioForm, quien: { usuarioId?: string | null; ip: string | null }): Promise<void> {
  const p = await una<FilaPedido>(ctx.db, 'SELECT * FROM pedidos WHERE id = $1 AND cliente_id = $2', [pedidoId, clienteId])
  if (!p) throw new AppError(404, 'No existe ese pedido')
  if (!p.pagado_en && p.estado !== 'activa') throw new AppError(409, 'El pedido todavía no está pagado.')
  if (p.despachado_en && !quien.usuarioId) throw new AppError(409, 'El pedido ya salió: si hay que cambiar algo del envío, escribinos.')
  const { fiscal, envio } = separarEnvio(d)
  await ctx.db.query('UPDATE pedidos SET envio = $2, envio_cargado_en = COALESCE(envio_cargado_en, now()) WHERE id = $1', [p.id, JSON.stringify(envio)])
  await ctx.db.query('UPDATE clientes SET fiscal = $2, envio = $3 WHERE id = $1', [clienteId, JSON.stringify(fiscal), JSON.stringify(envio)])
  await registrarBitacora(ctx.db, {
    usuarioId: quien.usuarioId ?? null, accion: p.envio ? 'envio_editado' : 'envio_cargado', entidad: 'pedido', entidadId: p.id, ip: quien.ip,
    detalle: { docTipo: fiscal.docTipo, condicionIva: fiscal.condicionIva, localidad: envio.localidad, provincia: envio.provincia },
  })
  await completarDatosFactura(ctx, { clienteId })
  if (!p.envio && !quien.usuarioId) {
    await avisarSuperadmin(ctx, {
      asunto: 'Centinela: pedido listo para despachar', titulo: 'Pedido listo para despachar',
      texto: `${envio.nombre} cargó los datos de envío (${envio.localidad}, ${envio.provincia}) de ${p.cantidad === 1 ? '1 equipo' : `${p.cantidad} equipos`}.`,
      boton: { texto: 'Abrir la ficha', ruta: `/admin/clientes/${clienteId}` },
    })
  }
}

/** Pedidos sin envío (equipos que ya tenía): solo los datos de factura. */
export const facturaSchema = z.object({
  nombre: textoCorto('el nombre o la razón social', 120),
  docTipo: z.enum(['DNI', 'CUIT'], { error: 'Elegí DNI o CUIT' }),
  docNro: z.string({ error: 'Completá el DNI o CUIT' }).trim().transform(normalizarCuit),
  condicionIva: z.enum(['RESPONSABLE_INSCRIPTO', 'MONOTRIBUTO', 'EXENTO', 'CONSUMIDOR_FINAL']).default('CONSUMIDOR_FINAL'),
}).superRefine((d, c) => {
  if (d.docTipo === 'DNI' && !/^\d{7,8}$/.test(d.docNro)) c.addIssue({ code: 'custom', path: ['docNro'], message: 'El DNI tiene 7 u 8 números' })
  if (d.docTipo === 'CUIT' && !esCuitValida(d.docNro)) c.addIssue({ code: 'custom', path: ['docNro'], message: 'Revisá la CUIT: no es válida' })
  if (d.docTipo === 'CUIT' && d.condicionIva === 'CONSUMIDOR_FINAL') c.addIssue({ code: 'custom', path: ['condicionIva'], message: 'Con CUIT, elegí la condición frente al IVA' })
})

export async function guardarFactura(ctx: Contexto, clienteId: string, d: z.infer<typeof facturaSchema>, ip: string | null): Promise<void> {
  const fiscal: DatosFiscales = { nombre: d.nombre, docTipo: d.docTipo, docNro: d.docNro, condicionIva: d.docTipo === 'DNI' ? 'CONSUMIDOR_FINAL' : d.condicionIva }
  await ctx.db.query('UPDATE clientes SET fiscal = $2 WHERE id = $1', [clienteId, JSON.stringify(fiscal)])
  await registrarBitacora(ctx.db, { accion: 'datos_factura_cargados', entidad: 'cliente', entidadId: clienteId, ip, detalle: { docTipo: fiscal.docTipo, condicionIva: fiscal.condicionIva } })
  await completarDatosFactura(ctx, { clienteId })
}

// ─── 4. Despacho (Eric) ───────────────────────────────────────────────────────────────────────────────────────

export const despachoSchema = z.object({
  empresa: z.string().trim().min(1, 'Escribí la empresa de envío').max(60),
  seguimiento: z.string().trim().min(3, 'Escribí el número de seguimiento').max(80),
  series: z.array(z.object({ licenciaId: z.string().uuid(), serie: z.string().trim().min(1, 'Escribí la serie de cada equipo').max(60) })).default([]),
})

/**
 * Eric despacha: empresa, seguimiento y la serie de cada equipo (emparejamiento, decisión 7). El cliente recibe el
 * mail con el seguimiento (una vez; si Eric corrige el número, otra vez con el número nuevo).
 */
export async function despachar(ctx: Contexto, pedidoId: string, d: z.infer<typeof despachoSchema>, quien: { usuarioId: string; ip: string | null }): Promise<void> {
  const p = await una<FilaPedido>(ctx.db, 'SELECT * FROM pedidos WHERE id = $1', [pedidoId])
  if (!p) throw new AppError(404, 'No existe ese pedido')
  if (!p.pagado_en) throw new AppError(409, 'El pedido todavía no está pagado.')
  const series = d.series.map(s => ({ ...s, serie: serieNormalizada(s.serie) }))
  if (new Set(series.map(s => s.serie)).size !== series.length) throw new AppError(400, 'Hay dos equipos con la misma serie.')
  await transaccion(ctx.db, async tx => {
    for (const s of series) {
      const otra = await una<{ id: string }>(tx, "SELECT id FROM licencias WHERE serie = $1 AND id <> $2 AND estado <> 'baja'", [s.serie, s.licenciaId])
      if (otra) throw new AppError(409, `La serie ${s.serie} ya está en otra licencia.`)
      const r = await tx.query(
        // Otra serie: el id de Telemet anotado era del equipo anterior (se vuelve a anotar al verse el nuevo).
        `UPDATE licencias SET serie = $3, estado = CASE WHEN estado = 'por_despachar' THEN 'despachada' ELSE estado END,
           telemet_equipo_id = CASE WHEN serie IS DISTINCT FROM $3 THEN NULL ELSE telemet_equipo_id END
         WHERE id = $1 AND pedido_id = $2 AND estado <> 'baja'`,
        [s.licenciaId, p.id, s.serie])
      if (!r.rowCount) throw new AppError(404, 'Esa licencia no es de este pedido.')
    }
    await tx.query('UPDATE pedidos SET empresa_envio = $2, seguimiento = $3, despachado_en = COALESCE(despachado_en, now()) WHERE id = $1', [p.id, d.empresa, d.seguimiento])
  })
  const cambio = p.seguimiento !== d.seguimiento || p.empresa_envio !== d.empresa
  await registrarBitacora(ctx.db, {
    usuarioId: quien.usuarioId, accion: p.despachado_en ? 'despacho_editado' : 'pedido_despachado', entidad: 'pedido', entidadId: p.id, ip: quien.ip,
    detalle: { empresa: d.empresa, seguimiento: d.seguimiento, series: series.map(s => s.serie) },
  })
  if (cambio) await avisarDespacho(ctx, p.id)
}

/** Mail al cliente con la empresa y el número de seguimiento. Si falla, queda para reintentar desde la ficha. */
export async function avisarDespacho(ctx: Contexto, pedidoId: string): Promise<void> {
  const p = (await una<FilaPedido>(ctx.db, 'SELECT * FROM pedidos WHERE id = $1', [pedidoId]))!
  const c = (await una<FilaCliente>(ctx.db, 'SELECT * FROM clientes WHERE id = $1', [p.cliente_id]))!
  if (c.prueba || !p.seguimiento) return
  await ctx.db.query('UPDATE pedidos SET aviso_despacho_en = NULL WHERE id = $1', [p.id])
  await enviarAlCliente(ctx, c.mail, {
    asunto: 'Centinela: tu equipo ya salió', titulo: p.cantidad === 1 ? 'Tu equipo ya salió' : 'Tus equipos ya salieron',
    texto: `Lo despachamos por ${p.empresa_envio}. Número de seguimiento: ${p.seguimiento}.${p.envio ? `\n\nVa a: ${p.envio.direccion}, ${p.envio.localidad}, ${p.envio.provincia} (${p.envio.codigoPostal}).` : ''}\n\nCuando llegue, enchufalo y vinculalo desde la app con el botón "Agregar equipo".`,
    boton: { texto: 'Ver mi pedido', ruta: `/suscripcion?pedido=${p.id}` },
  })
  await ctx.db.query('UPDATE pedidos SET aviso_despacho_en = now() WHERE id = $1', [p.id])
  await registrarBitacora(ctx.db, { accion: 'despacho_avisado', entidad: 'pedido', entidadId: p.id, detalle: { seguimiento: p.seguimiento } })
}

// ─── Equipos que el cliente ya tenía (fin del año sin cargo) ──────────────────────────────────────────────────

/** Los equipos propios del cliente (lo último que se vio en Telemet) sin licencia ni pedido en curso: se pueden suscribir sin envío. */
export async function equiposParaSuscribir(ctx: Contexto, c: Pick<FilaCliente, 'id' | 'equipos_telemet'>): Promise<{ id: string; nombre: string | null }[]> {
  const ocupados = new Set((await filas<{ id: string }>(ctx.db,
    `SELECT upper(serie) AS id FROM licencias WHERE estado <> 'baja' AND serie IS NOT NULL
     UNION SELECT upper(telemet_equipo_id) FROM licencias WHERE estado <> 'baja' AND telemet_equipo_id IS NOT NULL
     UNION SELECT upper(jsonb_array_elements_text(equipos_existentes)) FROM pedidos WHERE cliente_id = $1 AND estado = 'pendiente_pago' AND equipos_existentes IS NOT NULL`,
    [c.id])).map(x => x.id))
  // Ocupado si ya tiene licencia por su id o por el código de la etiqueta (uno despachado no se ofrece pagar otra vez).
  const ocupado = (e: { id: string; codigo?: string | null }) => ocupados.has(serieNormalizada(e.id)) || (!!e.codigo && ocupados.has(serieNormalizada(e.codigo)))
  return c.equipos_telemet.filter(e => e.rol !== 'compartido' && !ocupado(e)).map(e => ({ id: e.id, nombre: e.nombre }))
}

/**
 * Avisos del fin del año sin cargo (30, 7 y 1 días antes, configurable), por email y WhatsApp, nombrando los equipos que
 * se cortarían y con el camino para suscribirlos sin envío. Nunca se corta sin avisar: si el primer aviso sale con
 * menos de diasMinimosAviso días (el cliente se identificó tarde, o se cambió la fecha), el año sin cargo se estira
 * hasta cumplirlos, con bitácora.
 */
export async function avisarFinSinCargo(ctx: Contexto): Promise<number> {
  const { avisosFinSinCargo, diasMinimosAviso } = await leerParametro(ctx.db, 'comercial')
  const maximo = Math.max(...avisosFinSinCargo, diasMinimosAviso)
  const hoy = hoyBsAs()
  const candidatos = await filas<FilaCliente & { aviso_fin_gratis_dias: number | null }>(ctx.db,
    `SELECT * FROM clientes WHERE eliminado_en IS NULL AND gratis_hasta IS NOT NULL AND gratis_hasta > $1 AND gratis_hasta <= $2`,
    [hoy, sumarDiasFecha(hoy, maximo)])
  let enviados = 0
  for (const c of candidatos) {
    const equipos = await equiposParaSuscribir(ctx, c)
    if (!equipos.length) continue
    let fin = c.gratis_hasta!
    // Primer aviso con poco margen: se estira el año sin cargo para que haya al menos diasMinimosAviso días.
    if (c.aviso_fin_gratis_dias === null && fin < sumarDiasFecha(hoy, diasMinimosAviso)) {
      const nuevo = sumarDiasFecha(hoy, diasMinimosAviso)
      await ctx.db.query('UPDATE clientes SET gratis_hasta = $2 WHERE id = $1', [c.id, nuevo])
      await registrarBitacora(ctx.db, { accion: 'sin_cargo_estirado', entidad: 'cliente', entidadId: c.id, detalle: { antes: fin, despues: nuevo, motivo: 'aviso_minimo' } })
      fin = nuevo
    }
    const dias = Math.round((inicioDelDiaBsAs(fin).getTime() - inicioDelDiaBsAs(hoy).getTime()) / 86_400_000)
    const toca = avisoFinSinCargo(dias, avisosFinSinCargo, c.aviso_fin_gratis_dias)
    if (toca === null) continue
    await ctx.db.query('UPDATE clientes SET aviso_fin_gratis_dias = $2 WHERE id = $1', [c.id, toca])
    await registrarBitacora(ctx.db, { accion: 'fin_sin_cargo_avisado', entidad: 'cliente', entidadId: c.id, detalle: { fin, dias, equipos: equipos.map(e => e.id) } })
    enviados++
    if (c.prueba) continue
    const lista = equipos.map(e => (e.nombre ? `${e.nombre} (${e.id})` : e.id)).join(', ')
    await enviarAviso(ctx, {
      tipo: 'cuenta', mail: c.mail, telefono: telefonoDe(c), canales: ['email', 'whatsapp'], entidad: { tipo: 'cliente', id: c.id },
      asunto: `Centinela: el ${formatearFecha(fin)} termina el año sin cargo`, titulo: 'Termina tu año sin cargo',
      texto: `El ${formatearFecha(fin)} termina el año sin cargo de ${lista}. Desde ese día, si no están suscriptos, se cortan sus avisos y el acceso a sus datos.\n\nPara que sigan andando, suscribilos desde Mi suscripción: es sin envío (son los que ya tenés) y el año pago empieza cuando termina el sin cargo.`,
      boton: { texto: 'Suscribir mis equipos', ruta: '/suscripcion' },
    })
  }
  return enviados
}

// ─── Quitar un equipo de un pedido de varios ──────────────────────────────────────────────────────────────────

/**
 * Una suscripción cubre los equipos de su pedido. Quitar uno (decisión del 08/12/2026, documentada en
 * docs/superadmin-decisiones.md) rige desde la renovación: el equipo sigue vigente hasta el fin del año pago, el monto
 * de la suscripción baja desde el próximo cobro (Mercado Pago no prorratea ni devuelve la parte del año) y, al cobrarse
 * la renovación, su licencia pasa a baja y el equipo se devuelve (comodato). Quitar todos es dar de baja el pedido.
 * Agregar equipos es siempre un pedido nuevo, con su propia suscripción anual.
 */
export async function quitarAlRenovar(ctx: Contexto, licenciaId: string, quitar: boolean, quien: { usuarioId: string | null; ip: string | null }): Promise<{ montoNuevo: number }> {
  const l = await una<{ id: string; pedido_id: string; estado: string; quitar_al_renovar: boolean }>(ctx.db, 'SELECT * FROM licencias WHERE id = $1', [licenciaId])
  if (!l || l.estado === 'baja') throw new AppError(404, 'No existe esa licencia o ya está de baja.')
  const p = (await una<FilaPedido>(ctx.db, 'SELECT * FROM pedidos WHERE id = $1', [l.pedido_id]))!
  if (!['activa', 'pago_rechazado'].includes(p.estado) || !p.preapproval_id) throw new AppError(409, 'Solo se puede quitar un equipo de una suscripción activa.')
  const vivas = await filas<{ id: string; quitar_al_renovar: boolean }>(ctx.db, "SELECT id, quitar_al_renovar FROM licencias WHERE pedido_id = $1 AND estado <> 'baja'", [p.id])
  const quedan = vivas.filter(x => (x.id === l.id ? !quitar : !x.quitar_al_renovar)).length
  if (quedan < 1) throw new AppError(409, 'Es el único equipo de esa suscripción: para dejarlo, dale de baja al pedido.')
  const { descuentos } = await leerParametro(ctx.db, 'comercial')
  const montoNuevo = totalPedido(quedan, { precioMensual: Number(p.precio_mensual), meses: p.meses, descuentos }).total
  const mp = await exigirMP(ctx)
  await mp.actualizarMonto(p.preapproval_id, montoNuevo, 'ARS', `monto-${p.preapproval_id}-${quedan}-${montoNuevo}`)
  await ctx.db.query('UPDATE licencias SET quitar_al_renovar = $2 WHERE id = $1', [l.id, quitar])
  await ctx.db.query('UPDATE pedidos SET total = $2, descuento_pct = $3 WHERE id = $1', [p.id, montoNuevo, descuentoPara(quedan, descuentos)])
  await registrarBitacora(ctx.db, { usuarioId: quien.usuarioId, accion: quitar ? 'equipo_quitado_al_renovar' : 'equipo_quitar_deshecho', entidad: 'licencia', entidadId: l.id, ip: quien.ip, detalle: { pedido: p.id, quedan, montoNuevo } })
  return { montoNuevo }
}

// ─── Acceso (corte por falta de pago o suspensión) ────────────────────────────────────────────────────────────

/**
 * El acceso de la cuenta: cortado solo si está suspendida por el superadmin (el corte por falta de pago es por equipo:
 * comercial/vigencia.ts). Si cambia, queda registrado (los períodos de cuenta suspendida se ocultan) y anotado en
 * cambios_telemet para aplicarlo también en Telemet cuando exista PUT /integracion/clientes/{id}/estado.
 */
export async function recalcularAcceso(ctx: Contexto, clienteId: string, motivo: string, usuarioId: string | null = null): Promise<'activo' | 'cortado'> {
  const c = await una<FilaCliente>(ctx.db, 'SELECT * FROM clientes WHERE id = $1', [clienteId])
  if (!c) return 'activo'
  const debe: 'activo' | 'cortado' = c.suspendido_en ? 'cortado' : 'activo'
  if (debe === c.acceso) return debe
  await ctx.db.query('UPDATE clientes SET acceso = $2, acceso_motivo = $3, acceso_cambiado_en = now() WHERE id = $1', [clienteId, debe, motivo])
  await ctx.db.query('INSERT INTO cambios_telemet (cliente_id, estado, motivo) VALUES ($1, $2, $3)', [clienteId, debe === 'cortado' ? 'suspendido' : 'activo', motivo])
  await registrarBitacora(ctx.db, { usuarioId, accion: debe === 'cortado' ? 'acceso_cortado' : 'acceso_devuelto', entidad: 'cliente', entidadId: clienteId, detalle: { motivo, telemet: 'pendiente: falta el endpoint de Telemet' } })
  return debe
}

/** Suspender (superadmin): pausa cada suscripción que puede cobrar y corta el acceso. Se le avisa al cliente. */
export async function suspenderCliente(ctx: Contexto, clienteId: string, d: { motivo: string; usuarioId: string; ip: string | null }): Promise<{ errores: string[] }> {
  const instante = ahora()
  const c = await una<FilaCliente>(ctx.db, 'UPDATE clientes SET suspendido_en = $2, suspendido_motivo = $3 WHERE id = $1 AND suspendido_en IS NULL RETURNING *', [clienteId, instante, d.motivo])
  if (!c) throw new AppError(409, 'Ya está suspendido.')
  const pedidos = await filas<FilaPedido>(ctx.db, "SELECT * FROM pedidos WHERE cliente_id = $1 AND estado IN ('activa', 'pago_rechazado', 'cortada')", [clienteId])
  for (const p of pedidos) {
    await ctx.db.query(
      `UPDATE pedidos SET estado_antes_suspension = estado, estado = 'suspendida',
         mp_pendiente = CASE WHEN preapproval_id IS NULL THEN NULL ELSE 'pausar' END, mp_pendiente_clave = CASE WHEN preapproval_id IS NULL THEN NULL ELSE $2 END,
         mp_pendiente_desde = now(), mp_pendiente_error = NULL, mp_pendiente_intentos = 0
       WHERE id = $1`, [p.id, p.preapproval_id ? claveSuspension('pausar', p.preapproval_id, instante) : null])
  }
  await registrarBitacora(ctx.db, { usuarioId: d.usuarioId, accion: 'cliente_suspendido', entidad: 'cliente', entidadId: clienteId, detalle: { motivo: d.motivo, pedidos: pedidos.length }, ip: d.ip })
  await recalcularAcceso(ctx, clienteId, `Suspendido por el superadmin: ${d.motivo}`, d.usuarioId)
  const errores: string[] = []
  for (const p of pedidos) { const r = await sincronizarMP(ctx, p.id, { superadminId: d.usuarioId, ip: d.ip }); if (r.error) errores.push(r.error) }
  if (!c.prueba) {
    await enviarAlCliente(ctx, c.mail, {
      asunto: 'Centinela: tu cuenta quedó suspendida', titulo: 'Tu cuenta quedó suspendida',
      texto: `Suspendimos tu suscripción: no se cobra mientras esté suspendida y se cortan los avisos y el acceso a los datos. Motivo: ${d.motivo}.\n\nSi tenés dudas, respondé este mail.`,
      boton: { texto: 'Ver mi suscripción', ruta: '/suscripcion' },
    }).catch(err => ctx.log.warn({ err }, 'No se pudo avisar la suspensión'))
  }
  return { errores }
}

/** Reactivar: reanuda lo que se pausó por la suspensión y devuelve el acceso. */
export async function reactivarCliente(ctx: Contexto, clienteId: string, d: { usuarioId: string; ip: string | null }): Promise<{ errores: string[] }> {
  const c = await una<FilaCliente>(ctx.db, 'SELECT * FROM clientes WHERE id = $1', [clienteId])
  if (!c?.suspendido_en) throw new AppError(409, 'No está suspendido.')
  const suspendidoEn = c.suspendido_en
  const pedidos = await filas<FilaPedido>(ctx.db, "SELECT * FROM pedidos WHERE cliente_id = $1 AND estado = 'suspendida'", [clienteId])
  await ctx.db.query('UPDATE clientes SET suspendido_en = NULL, suspendido_motivo = NULL WHERE id = $1', [clienteId])
  for (const p of pedidos) {
    const reanudar = !!p.preapproval_id && (!!p.mp_pausada_en || p.mp_pendiente === 'pausar')
    await ctx.db.query(
      `UPDATE pedidos SET estado = COALESCE(estado_antes_suspension, 'activa'), estado_antes_suspension = NULL,
         mp_pendiente = $2, mp_pendiente_clave = $3, mp_pendiente_desde = CASE WHEN $2::text IS NULL THEN NULL ELSE now() END, mp_pendiente_error = NULL, mp_pendiente_intentos = 0
       WHERE id = $1`, [p.id, reanudar ? 'reanudar' : null, reanudar ? claveSuspension('reanudar', p.preapproval_id!, suspendidoEn) : null])
  }
  await registrarBitacora(ctx.db, { usuarioId: d.usuarioId, accion: 'cliente_reactivado', entidad: 'cliente', entidadId: clienteId, detalle: { pedidos: pedidos.length }, ip: d.ip })
  await recalcularAcceso(ctx, clienteId, 'Reactivado por el superadmin', d.usuarioId)
  const errores: string[] = []
  for (const p of pedidos) { const r = await sincronizarMP(ctx, p.id, { superadminId: d.usuarioId, ip: d.ip }); if (r.error) errores.push(r.error) }
  return { errores }
}

// ─── 5. Tareas (cada 10 minutos, index.ts) ────────────────────────────────────────────────────────────────────

/** Recordatorio unos días antes del corte (además del aviso del día del rechazo), una vez por rechazo. */
export async function recordarCortes(ctx: Contexto): Promise<number> {
  const { diasRecordatorioCorte } = await leerParametro(ctx.db, 'comercial')
  const proximos = await filas<FilaPedido>(ctx.db,
    `UPDATE pedidos SET recordatorio_corte_en = now() WHERE estado = 'pago_rechazado' AND gracia_hasta > now()
       AND gracia_hasta < now() + make_interval(days => $1) AND (recordatorio_corte_en IS NULL OR recordatorio_corte_en < aviso_corte_en) RETURNING *`, [diasRecordatorioCorte])
  for (const p of proximos) {
    await registrarBitacora(ctx.db, { accion: 'corte_recordado', entidad: 'pedido', entidadId: p.id, detalle: { corte: fechaBsAs(p.gracia_hasta!) } })
    const c = await una<FilaCliente>(ctx.db, 'SELECT * FROM clientes WHERE id = $1', [p.cliente_id])
    if (!c || c.prueba) continue
    const equipos = await nombresDeEquipos(ctx, p, c)
    await enviarAviso(ctx, {
      tipo: 'cuenta', mail: c.mail, telefono: telefonoDe(c), canales: ['email', 'whatsapp'], entidad: { tipo: 'pedido', id: p.id },
      asunto: 'Centinela: tu suscripción sigue sin pagarse', titulo: 'Tu suscripción sigue sin pagarse',
      texto: `Mercado Pago todavía no pudo cobrar la suscripción de ${equipos} (${formatearPesos(Number(p.total))}). El ${formatearFecha(fechaBsAs(p.gracia_hasta!))} se cortan los avisos y el acceso a los datos de esos equipos. Revisá el medio de pago en Mercado Pago.`,
      boton: { texto: 'Ver mi suscripción', ruta: '/suscripcion' },
    })
  }
  return proximos.length
}

/** Los cobros rechazados que pasaron los días de gracia: se cortan avisos y acceso (ya se avisó con la fecha). */
export async function cortarVencidos(ctx: Contexto): Promise<number> {
  const vencidos = await filas<FilaPedido>(ctx.db, "UPDATE pedidos SET estado = 'cortada' WHERE estado = 'pago_rechazado' AND gracia_hasta < now() RETURNING *")
  for (const p of vencidos) {
    await registrarBitacora(ctx.db, { accion: 'pedido_cortado', entidad: 'pedido', entidadId: p.id, detalle: { motivo: 'falta_de_pago' } })
    const c = await una<FilaCliente>(ctx.db, 'SELECT * FROM clientes WHERE id = $1', [p.cliente_id])
    if (c && !c.prueba) {
      const equipos = await nombresDeEquipos(ctx, p, c)
      await enviarAviso(ctx, {
        tipo: 'cuenta', mail: c.mail, telefono: telefonoDe(c), canales: ['email', 'whatsapp'], entidad: { tipo: 'pedido', id: p.id },
        asunto: 'Centinela: cortamos los avisos por falta de pago', titulo: 'Cortamos los avisos y el acceso',
        texto: `Como te avisamos, la suscripción de ${equipos} sigue sin pagarse: se cortaron los avisos y el acceso a los datos de esos equipos (los demás siguen igual). Cuando Mercado Pago logre cobrarla, vuelven solos (los datos de los días sin pago no se van a ver).`,
        boton: { texto: 'Pagar mi suscripción', ruta: '/suscripcion' },
      })
    }
  }
  return vencidos.length
}

/** Aviso de la renovación anual, diasAvisoRenovacion días antes (una vez por cobro). */
export async function avisarRenovaciones(ctx: Contexto): Promise<number> {
  const { diasAvisoRenovacion } = await leerParametro(ctx.db, 'comercial')
  const proximos = await filas<FilaPedido & { mail: string; prueba: boolean }>(ctx.db,
    `SELECT p.*, c.mail, c.prueba FROM pedidos p JOIN clientes c ON c.id = p.cliente_id
     WHERE p.estado = 'activa' AND p.pagado_en IS NOT NULL AND p.proximo_cobro IS NOT NULL
       AND p.proximo_cobro < now() + make_interval(days => $1) AND p.proximo_cobro > now()
       AND p.aviso_renovacion_de IS DISTINCT FROM p.proximo_cobro AND c.eliminado_en IS NULL`, [diasAvisoRenovacion])
  for (const p of proximos) {
    if (!p.prueba) {
      await enviarAlCliente(ctx, p.mail, {
        asunto: 'Centinela: se renueva tu suscripción', titulo: 'Se renueva tu suscripción',
        texto: `El ${formatearFecha(fechaBsAs(p.proximo_cobro!))} Mercado Pago cobra la renovación anual de ${p.cantidad === 1 ? '1 equipo' : `${p.cantidad} equipos`}: ${formatearPesos(Number(p.total))}. No tenés que hacer nada. Si no querés renovar, podés darte de baja antes desde tu suscripción.`,
        boton: { texto: 'Ver mi suscripción', ruta: '/suscripcion' },
      }).catch(err => ctx.log.warn({ err }, 'No se pudo avisar la renovación'))
    }
    await ctx.db.query('UPDATE pedidos SET aviso_renovacion_de = proximo_cobro WHERE id = $1', [p.id])
    await registrarBitacora(ctx.db, { accion: 'renovacion_avisada', entidad: 'pedido', entidadId: p.id, detalle: { fecha: fechaBsAs(p.proximo_cobro!) } })
  }
  return proximos.length
}

/** Pedidos dados de baja cuyo año pago ya terminó: sus licencias pasan a baja (el equipo vuelve, es comodato). */
export async function cerrarLicenciasVencidas(ctx: Contexto): Promise<number> {
  const r = await filas<{ id: string }>(ctx.db,
    `UPDATE licencias l SET estado = 'baja', baja_en = now() FROM pedidos p
     WHERE l.pedido_id = p.id AND l.estado <> 'baja' AND p.estado IN ('cancelada', 'abandonado')
       AND NOT EXISTS (SELECT 1 FROM cobros c WHERE c.pedido_id = p.id AND c.devuelto_en IS NULL AND c.periodo_hasta >= $1)
     RETURNING l.id`, [hoyBsAs()])
  for (const l of r) await registrarBitacora(ctx.db, { accion: 'licencia_baja', entidad: 'licencia', entidadId: l.id, detalle: { motivo: 'fin_del_periodo' } })
  return r.length
}
