// Una suscripción anual de Mercado Pago por equipo (decisión de Eric del 15/12/2026): cada equipo se cobra, se pausa,
// se cancela y se da de baja solo, sin tocar los demás. El pedido (comercial/pedidos.ts) es la compra; acá vive el
// cobro de cada equipo:
//   - abrirCheckout: la suscripción del equipo en Mercado Pago ("pending" hasta que el cliente la autoriza en el
//     checkout). Se crea al tocar Pagar y se reusa si el cliente corta a la mitad y vuelve (init_point guardado).
//   - aplicarEventoMP: los avisos de Mercado Pago (siempre consultando el recurso, E10 5), idempotentes.
//   - registrarCobro / registrarRechazo: el período pago, la factura (una por cobro), la licencia y los avisos.
//   - Suspender o reactivar la cuenta entera (todas sus suscripciones) o un solo equipo; la baja está en bajas.ts.
//   - Tareas: recordatorio y corte por falta de pago (siempre se avisa antes), aviso de la renovación y fin de las
//     licencias de los equipos dados de baja cuyo año terminó.
// Cada año Mercado Pago cobra solo. Si un cobro se rechaza, se avisa con la fecha del corte; si no se regulariza en
// diasGracia días, se cortan los avisos y el acceso a ese equipo (decisión del 04/12), los demás siguen igual.
import type { Contexto } from '../contexto'
import { registrarBitacora } from '../lib/bitacora'
import { filas, transaccion, una } from '../lib/db'
import { AppError } from '../lib/errores'
import { ahora, desdeAhora, fechaBsAs, formatearFecha, formatearPesos, hoyBsAs, instanteDeISO, sumarDiasFecha, sumarMesesFecha } from '../lib/fecha'
import { leerParametro } from '../lib/parametros'
import type { FilaCliente } from './clientes'
import { exigirMP, clienteMP, volverA } from './cuentaMP'
import { avisarSuperadmin, enviarAlCliente } from './emails'
import { facturarCobro } from './facturas'
import { crearLicencia, esDeEquipo } from './licencias'
import { esCancelada } from './mercadopago'
import { esPendiente } from './pendientesMP'
import { claveSuspension, sincronizarMP } from './suspensionMP'
import type { FilaPedido } from './pedidos'
import { enviarAviso } from '../avisos/avisos'

export type EstadoSuscripcion = 'pendiente_pago' | 'activa' | 'pago_rechazado' | 'cortada' | 'suspendida' | 'cancelada' | 'abandonada'

export interface FilaSuscripcion {
  id: string; pedido_id: string; cliente_id: string; numero: number; equipo_existente: string | null; monto: string
  estado: EstadoSuscripcion; estado_antes_suspension: EstadoSuscripcion | null; suspendida_en: Date | null; suspendida_motivo: string | null
  preapproval_id: string | null; init_point: string | null
  proximo_cobro: Date | null; pagado_en: Date | null; gracia_hasta: Date | null; aviso_corte_en: Date | null; recordatorio_corte_en: Date | null
  aviso_renovacion_de: Date | null; cancelado_en: Date | null; cancelado_motivo: string | null
  mp_pendiente: 'pausar' | 'reanudar' | null; mp_pendiente_clave: string | null; mp_pendiente_error: string | null; mp_pendiente_intentos: number
  mp_pendiente_desde: Date | null; mp_pausada_en: Date | null; creado_en: Date
}

/** Los estados en que la suscripción puede estar cobrando (o cobrar) en Mercado Pago. */
export const ESTADOS_COBRANDO: EstadoSuscripcion[] = ['activa', 'pago_rechazado', 'cortada']
/** Los estados terminales: no cobra ni va a cobrar. */
export const ESTADOS_TERMINADA: EstadoSuscripcion[] = ['cancelada', 'abandonada']

/** El teléfono para WhatsApp: el de los datos de envío o el del perfil de Telemet. */
export const telefonoDe = (c: Pick<FilaCliente, 'telefono' | 'envio'>) => c.envio?.telefono ?? c.telefono

const suscripcion = (ctx: Contexto, id: string) => una<FilaSuscripcion>(ctx.db, 'SELECT * FROM suscripciones WHERE id = $1', [id])
const clienteDe = (ctx: Contexto, id: string) => una<FilaCliente>(ctx.db, 'SELECT * FROM clientes WHERE id = $1', [id])

/**
 * El equipo de una suscripción en palabras, para los avisos (el corte es por equipo): su nombre en la app y su serie
 * ("Cámara de carnes (CNT-001)"), o "tu equipo 2 de 3 (todavía sin despachar)".
 */
export async function nombreDeEquipo(ctx: Contexto, s: Pick<FilaSuscripcion, 'id' | 'numero' | 'pedido_id' | 'equipo_existente'>, c: Pick<FilaCliente, 'equipos_telemet'>): Promise<string> {
  const l = await una<{ serie: string | null }>(ctx.db, 'SELECT serie FROM licencias WHERE suscripcion_id = $1', [s.id])
  const serie = l?.serie ?? s.equipo_existente
  if (serie) {
    const nombre = c.equipos_telemet.find(e => esDeEquipo(serie, e))?.nombre
    return nombre ? `${nombre} (${serie})` : serie
  }
  const p = await una<{ cantidad: number }>(ctx.db, 'SELECT cantidad FROM pedidos WHERE id = $1', [s.pedido_id])
  return p && p.cantidad > 1 ? `tu equipo ${s.numero} de ${p.cantidad} (todavía sin despachar)` : 'tu equipo (todavía sin despachar)'
}

// ─── Checkout de cada equipo ──────────────────────────────────────────────────────────────────────────────────

/**
 * El enlace al checkout de Mercado Pago de un equipo sin pagar. La primera vez crea su suscripción ("pending", con el
 * monto fijado al comprar); si ya tiene una pendiente, devuelve el mismo enlace (el cliente cortó a la mitad y vuelve).
 * Idempotente: dos toques seguidos dan la misma suscripción (clave de idempotencia por equipo).
 */
export async function abrirCheckout(ctx: Contexto, suscripcionId: string, clienteId?: string): Promise<string> {
  const s = await suscripcion(ctx, suscripcionId)
  if (!s || (clienteId && s.cliente_id !== clienteId)) throw new AppError(404, 'No existe ese equipo en tus pedidos')
  if (s.estado !== 'pendiente_pago') throw new AppError(409, s.pagado_en || s.estado === 'activa' ? 'Ese equipo ya está pago.' : 'Ese equipo ya no está esperando el pago: si lo querés, hacé un pedido nuevo.', 'no_pendiente')
  const c = (await clienteDe(ctx, s.cliente_id))!
  if (c.suspendido_en) throw new AppError(409, 'Tu cuenta está suspendida: escribinos para resolverlo.', 'cliente_suspendido')
  const mp = await exigirMP(ctx)
  if (s.preapproval_id) {
    const actual = await mp.obtenerSuscripcion(s.preapproval_id)
    if (esPendiente(actual.status) && s.init_point) return s.init_point
    // Ya la autorizó (el aviso todavía no llegó): se aplica ahora.
    if (actual.status === 'authorized') {
      await aplicarEventoMP(ctx, 'preapproval', s.preapproval_id)
      throw new AppError(409, 'Ese equipo ya está pago: recargá la página.', 'no_pendiente')
    }
    throw new AppError(409, 'Ese pago ya no se puede retomar: hacé un pedido nuevo.', 'no_pendiente')
  }
  const p = (await una<FilaPedido>(ctx.db, 'SELECT * FROM pedidos WHERE id = $1', [s.pedido_id]))!
  const anual = p.meses === 12
  const r = await mp.crearSuscripcion({
    referencia: s.id, email: p.email_pago ?? c.mail, monto: Number(s.monto), moneda: 'ARS', frecuenciaMeses: p.meses,
    // reason: hasta 60 caracteres (referencia de POST /preapproval).
    motivo: `Centinela: equipo ${s.numero} de ${p.cantidad}${s.equipo_existente ? ' que ya tenés' : ''} (${anual ? 'anual' : `cada ${p.meses} meses`})`,
    volverA: volverA(ctx, p.id, s.id), intento: s.id,
  })
  const anotada = await ctx.db.query(
    "UPDATE suscripciones SET preapproval_id = $2, init_point = $3 WHERE id = $1 AND preapproval_id IS NULL AND estado = 'pendiente_pago'", [s.id, r.id, r.initPoint])
  if (!anotada.rowCount) {
    // Otro toque la anotó en el medio (con la misma clave de idempotencia, Mercado Pago devolvió la misma).
    const otra = await suscripcion(ctx, s.id)
    if (otra?.init_point && otra.estado === 'pendiente_pago') return otra.init_point
    throw new AppError(409, 'Ese equipo ya no está esperando el pago: recargá la página.', 'no_pendiente')
  }
  await registrarBitacora(ctx.db, { accion: 'checkout_abierto', entidad: 'suscripcion', entidadId: s.id, detalle: { pedido: p.id, numero: s.numero, monto: Number(s.monto), preapprovalId: r.id } })
  return r.initPoint
}

// ─── Avisos de Mercado Pago ───────────────────────────────────────────────────────────────────────────────────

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
    const sMP = await mp.obtenerSuscripcion(id)
    const s = await una<FilaSuscripcion>(ctx.db,
      'SELECT * FROM suscripciones WHERE preapproval_id = $1 OR (preapproval_id IS NULL AND id::text = $2) LIMIT 1', [sMP.id, sMP.externalReference ?? ''])
    if (!s) return
    // Sin suscripción anotada (una pendiente cancelada se desvincula antes), solo cuenta una autorización.
    if (s.preapproval_id !== sMP.id && (s.preapproval_id || sMP.status !== 'authorized')) return
    const proximo = instanteDeMP(sMP.proximoCobro, s.proximo_cobro)
    const cliente = (await clienteDe(ctx, s.cliente_id))!
    const suspendidaEn = s.suspendida_en ?? cliente.suspendido_en
    // Un checkout que quedó abierto y se autoriza con la cuenta suspendida también queda suspendido.
    const abiertoConCuentaSuspendida = !!cliente.suspendido_en && s.estado === 'pendiente_pago' && sMP.status === 'authorized'
    if ((s.estado === 'suspendida' || abiertoConCuentaSuspendida) && suspendidaEn) {
      // Suspendido por el superadmin (la cuenta o este equipo): ningún aviso lo levanta. Si se autorizó un checkout que
      // quedó abierto, se pausa.
      if (sMP.status === 'authorized' && !s.mp_pausada_en && s.mp_pendiente !== 'pausar') {
        await ctx.db.query(
          "UPDATE suscripciones SET estado = 'suspendida', estado_antes_suspension = 'activa', preapproval_id = $2, proximo_cobro = $3, mp_pendiente = 'pausar', mp_pendiente_clave = $4, mp_pendiente_desde = now(), mp_pendiente_intentos = 0 WHERE id = $1",
          [s.id, sMP.id, proximo, claveSuspension('pausar', sMP.id, suspendidaEn)])
        await registrarBitacora(ctx.db, { accion: 'suscripcion_autorizada', entidad: 'suscripcion', entidadId: s.id, detalle: { preapprovalId: sMP.id, suspendida: true } })
        await sincronizarMP(ctx, s.id)
      } else if (esCancelada(sMP.status)) {
        await ctx.db.query("UPDATE suscripciones SET estado_antes_suspension = 'cancelada', cancelado_en = COALESCE(cancelado_en, now()), cancelado_motivo = COALESCE(cancelado_motivo, 'mercadopago') WHERE id = $1", [s.id])
      }
      return
    }
    if (sMP.status === 'authorized' && ['pendiente_pago', 'abandonada', 'suspendida'].includes(s.estado)) {
      await ctx.db.query("UPDATE suscripciones SET estado = 'activa', preapproval_id = $2, proximo_cobro = $3, estado_antes_suspension = NULL WHERE id = $1", [s.id, sMP.id, proximo])
      await registrarBitacora(ctx.db, { accion: 'suscripcion_autorizada', entidad: 'suscripcion', entidadId: s.id, detalle: { preapprovalId: sMP.id } })
    } else if (esCancelada(sMP.status) && !ESTADOS_TERMINADA.includes(s.estado)) {
      await ctx.db.query("UPDATE suscripciones SET estado = 'cancelada', cancelado_en = COALESCE(cancelado_en, now()), cancelado_motivo = COALESCE(cancelado_motivo, 'mercadopago'), proximo_cobro = $2 WHERE id = $1", [s.id, proximo])
      await registrarBitacora(ctx.db, { accion: 'suscripcion_cancelada_mp', entidad: 'suscripcion', entidadId: s.id })
    } else if (sMP.status === 'paused' && s.estado !== 'suspendida' && ESTADOS_COBRANDO.includes(s.estado)) {
      await ctx.db.query("UPDATE suscripciones SET estado = 'suspendida', estado_antes_suspension = estado, mp_pausada_en = COALESCE(mp_pausada_en, now()) WHERE id = $1", [s.id])
      await registrarBitacora(ctx.db, { accion: 'suscripcion_pausada_mp', entidad: 'suscripcion', entidadId: s.id })
    } else if (proximo && s.proximo_cobro?.getTime() !== proximo.getTime()) {
      await ctx.db.query('UPDATE suscripciones SET proximo_cobro = $2 WHERE id = $1', [s.id, proximo])
    }
    return
  }

  if (tipo === 'subscription_authorized_payment') {
    const pago = await mp.obtenerPagoAutorizado(id)
    const s = await una<FilaSuscripcion>(ctx.db, 'SELECT * FROM suscripciones WHERE preapproval_id = $1', [pago.preapprovalId])
    if (!s) return
    if (pago.estadoPago === 'approved') await registrarCobro(ctx, s, { pagoId: pago.pagoId ?? pago.id, monto: pago.monto })
    else if (pago.estadoPago === 'rejected') await registrarRechazo(ctx, s)
  }
  // Los "payment" sueltos (los de la suscripción llegan como subscription_authorized_payment) no se usan.
}

/** Un cobro aprobado de un equipo: el período que paga, su factura, su licencia (el primero) y los avisos. Idempotente por pago. */
export async function registrarCobro(ctx: Contexto, s: FilaSuscripcion, pago: { pagoId: string; monto: number | null }): Promise<void> {
  const comercial = await leerParametro(ctx.db, 'comercial')
  const primero = !s.pagado_en
  const p = (await una<FilaPedido>(ctx.db, 'SELECT * FROM pedidos WHERE id = $1', [s.pedido_id]))!
  const sMP = s.preapproval_id ? await (await clienteMP(ctx))?.obtenerSuscripcion(s.preapproval_id).catch(() => null) : null
  const proximo = instanteDeMP(sMP?.proximoCobro ?? null, s.proximo_cobro)
  const cobro = await transaccion(ctx.db, async tx => {
    // El período sigue al anterior (un cobro reintentado después de un rechazo paga el mismo año); el primero, desde hoy.
    // Si el equipo llegó a cortarse, el período nuevo empieza hoy: los días sin pago quedan ocultos (decisión del 04/12).
    const ultimo = await una<{ periodo_hasta: string }>(tx, 'SELECT periodo_hasta FROM cobros WHERE suscripcion_id = $1 ORDER BY periodo_hasta DESC LIMIT 1', [s.id])
    const actual = await una<{ estado: EstadoSuscripcion }>(tx, 'SELECT estado FROM suscripciones WHERE id = $1', [s.id])
    let desde = ultimo && actual?.estado !== 'cortada' ? sumarDiasFecha(ultimo.periodo_hasta, 1) : hoyBsAs()
    // Equipo de antes, suscripto sin envío antes de que termine su año sin cargo: el año pago empieza al terminar.
    if (!ultimo && s.equipo_existente) {
      const g = await una<{ gratis_hasta: string | null }>(tx, 'SELECT gratis_hasta FROM clientes WHERE id = $1', [s.cliente_id])
      if (g?.gratis_hasta && g.gratis_hasta > desde) desde = g.gratis_hasta
    }
    const hasta = sumarDiasFecha(sumarMesesFecha(desde, p.meses), -1)
    const c = await una<{ id: string }>(tx,
      `INSERT INTO cobros (suscripcion_id, cliente_id, mp_pago_id, monto, periodo_desde, periodo_hasta)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (mp_pago_id) DO NOTHING RETURNING id`,
      [s.id, s.cliente_id, pago.pagoId, pago.monto ?? Number(s.monto), desde, hasta])
    if (!c) return null // aviso repetido
    // Suspendido por el superadmin: el cobro se registra y se factura, pero sigue suspendido.
    await tx.query(
      `UPDATE suscripciones SET estado = CASE WHEN estado = 'suspendida' THEN estado ELSE 'activa' END,
         estado_antes_suspension = CASE WHEN estado = 'suspendida' THEN 'activa' ELSE estado_antes_suspension END,
         gracia_hasta = NULL, aviso_corte_en = NULL, pagado_en = COALESCE(pagado_en, now()), proximo_cobro = COALESCE($2, proximo_cobro)
       WHERE id = $1`, [s.id, proximo])
    if (primero) await crearLicencia(tx, s)
    return { id: c.id, desde, hasta }
  })
  if (!cobro) return
  const cliente = (await clienteDe(ctx, s.cliente_id))!
  await registrarBitacora(ctx.db, { accion: 'pago_aprobado', entidad: 'suscripcion', entidadId: s.id, detalle: { cobro: cobro.id, pedido: p.id, numero: s.numero, monto: pago.monto, primero, periodo: `${cobro.desde} a ${cobro.hasta}` } })
  await facturarCobro(ctx, cobro.id, { horasEspera: comercial.horasEsperaDatosFactura })
  if (s.estado === 'cortada') await registrarBitacora(ctx.db, { accion: 'suscripcion_reactivada_por_pago', entidad: 'suscripcion', entidadId: s.id })
  if (cliente.prueba || !primero) return
  const cuenta = (await una<{ pagados: number; pendientes: number }>(ctx.db,
    "SELECT count(*) FILTER (WHERE pagado_en IS NOT NULL)::int AS pagados, count(*) FILTER (WHERE estado = 'pendiente_pago')::int AS pendientes FROM suscripciones WHERE pedido_id = $1", [p.id]))!
  const equipo = await nombreDeEquipo(ctx, s, cliente)
  const deCuantos = p.cantidad > 1 ? ` (equipo ${s.numero} de ${p.cantidad})` : ''
  const faltan = cuenta.pendientes > 0
    ? `\n\nCada equipo tiene su propia suscripción: ${cuenta.pendientes === 1 ? 'te falta pagar 1 equipo' : `te faltan pagar ${cuenta.pendientes} equipos`} de este pedido. Seguí desde Mi suscripción.`
    : ''
  const anual = p.meses === 12
  if (p.sin_envio) {
    await enviarAlCliente(ctx, cliente.mail, {
      asunto: 'Centinela: tu equipo sigue andando', titulo: 'Tu equipo quedó suscripto',
      texto: `Recibimos el pago de ${equipo}${deCuantos}: ${formatearPesos(Number(s.monto))} ${anual ? 'por año' : `cada ${p.meses} meses`}. Sigue funcionando sin cortes: el período pago va del ${formatearFecha(cobro.desde)} al ${formatearFecha(cobro.hasta)}. No hay nada que enviar ni que instalar.${faltan}`,
      boton: { texto: cuenta.pendientes ? 'Pagar el que sigue' : 'Ver mi suscripción', ruta: `/suscripcion?pedido=${p.id}` },
    }).catch(err => ctx.log.warn({ err }, 'No se pudo avisar el pago al cliente'))
  } else {
    await enviarAlCliente(ctx, cliente.mail, {
      asunto: 'Centinela: recibimos tu pago', titulo: 'Recibimos tu pago',
      texto: `La suscripción de tu equipo${deCuantos} está activa: ${formatearPesos(Number(s.monto))} ${anual ? 'por año' : `cada ${p.meses} meses`}, hasta el ${formatearFecha(cobro.hasta)}. Se renueva sola y te avisamos antes.${faltan}${!faltan && !p.envio ? '\n\nFalta un paso: cargá los datos de envío y de factura para que te mandemos el equipo.' : ''}`,
      boton: { texto: cuenta.pendientes ? 'Pagar el que sigue' : p.envio ? 'Ver mi suscripción' : 'Cargar los datos de envío', ruta: `/suscripcion?pedido=${p.id}` },
    }).catch(err => ctx.log.warn({ err }, 'No se pudo avisar el pago al cliente'))
  }
  // A Eric: con el primer pago del pedido y con cada pago que llega después de despachar (hay que mandar otro equipo).
  if (cuenta.pagados === 1 || (p.despachado_en && !p.sin_envio)) {
    const quien = [cliente.nombre, cliente.apellido].filter(Boolean).join(' ') || cliente.mail
    await avisarSuperadmin(ctx, {
      asunto: p.despachado_en && !p.sin_envio ? 'Centinela: un equipo más para despachar' : `Centinela: pedido con su primer pago (${p.cantidad} ${p.cantidad === 1 ? 'equipo' : 'equipos'})`,
      titulo: p.despachado_en && !p.sin_envio ? 'Un equipo más para despachar' : 'Pedido con su primer pago',
      texto: `${quien} pagó ${equipo}${deCuantos}, ${formatearPesos(Number(s.monto))}. Lleva ${cuenta.pagados} de ${p.cantidad} pagados.${p.sin_envio ? ' Sin envío.' : p.envio ? ' Ya cargó los datos de envío.' : ' Todavía no cargó los datos de envío.'}`,
      boton: { texto: 'Abrir la ficha', ruta: `/admin/clientes/${s.cliente_id}` },
    })
  }
}

/** Un cobro rechazado: aviso con la fecha del corte (siempre se avisa antes) y días de gracia. */
async function registrarRechazo(ctx: Contexto, s: FilaSuscripcion): Promise<void> {
  if (!['activa', 'pendiente_pago'].includes(s.estado)) return
  const { diasGracia } = await leerParametro(ctx.db, 'comercial')
  const hasta = desdeAhora({ dias: diasGracia })
  const r = await ctx.db.query("UPDATE suscripciones SET estado = 'pago_rechazado', gracia_hasta = $2, aviso_corte_en = now() WHERE id = $1 AND estado IN ('activa', 'pendiente_pago')", [s.id, hasta])
  if (!r.rowCount) return
  await registrarBitacora(ctx.db, { accion: 'pago_rechazado', entidad: 'suscripcion', entidadId: s.id, detalle: { graciaHasta: fechaBsAs(hasta) } })
  const c = await clienteDe(ctx, s.cliente_id)
  if (!c || c.prueba) return
  // Siempre se avisa antes del corte, por email y WhatsApp, con la fecha y el nombre del equipo (08/12/2026).
  const equipo = await nombreDeEquipo(ctx, s, c)
  await enviarAviso(ctx, {
    tipo: 'cuenta', mail: c.mail, telefono: telefonoDe(c), canales: ['email', 'whatsapp'], entidad: { tipo: 'suscripcion', id: s.id },
    asunto: 'Centinela: no pudimos cobrar tu suscripción', titulo: 'No pudimos cobrar tu suscripción',
    texto: `Mercado Pago no pudo cobrar la suscripción de ${equipo} (${formatearPesos(Number(s.monto))}). Revisá el medio de pago en Mercado Pago: lo vuelve a intentar solo.\n\nSi no se regulariza antes del ${formatearFecha(fechaBsAs(hasta))}, se cortan los avisos y el acceso a los datos de ese equipo hasta que se pague (los demás siguen igual). Los datos de los días sin pago no se van a ver.`,
    boton: { texto: 'Ver mi suscripción', ruta: '/suscripcion' },
  })
}

// ─── Acceso y suspensión ──────────────────────────────────────────────────────────────────────────────────────

/**
 * El acceso de la cuenta: cortado solo si está suspendida por el superadmin (el corte por falta de pago es por equipo:
 * comercial/vigencia.ts). Si cambia, queda registrado (los períodos de cuenta suspendida se ocultan) y anotado en
 * cambios_telemet para aplicarlo también en Telemet cuando exista PUT /integracion/clientes/{id}/estado.
 */
export async function recalcularAcceso(ctx: Contexto, clienteId: string, motivo: string, usuarioId: string | null = null): Promise<'activo' | 'cortado'> {
  const c = await clienteDe(ctx, clienteId)
  if (!c) return 'activo'
  const debe: 'activo' | 'cortado' = c.suspendido_en ? 'cortado' : 'activo'
  if (debe === c.acceso) return debe
  await ctx.db.query('UPDATE clientes SET acceso = $2, acceso_motivo = $3, acceso_cambiado_en = now() WHERE id = $1', [clienteId, debe, motivo])
  await ctx.db.query('INSERT INTO cambios_telemet (cliente_id, estado, motivo) VALUES ($1, $2, $3)', [clienteId, debe === 'cortado' ? 'suspendido' : 'activo', motivo])
  await registrarBitacora(ctx.db, { usuarioId, accion: debe === 'cortado' ? 'acceso_cortado' : 'acceso_devuelto', entidad: 'cliente', entidadId: clienteId, detalle: { motivo, telemet: 'pendiente: falta el endpoint de Telemet' } })
  return debe
}

const SQL_SUSPENDER = `UPDATE suscripciones SET estado_antes_suspension = estado, estado = 'suspendida',
    mp_pendiente = CASE WHEN preapproval_id IS NULL THEN NULL ELSE 'pausar' END, mp_pendiente_clave = CASE WHEN preapproval_id IS NULL THEN NULL ELSE $2 END,
    mp_pendiente_desde = now(), mp_pendiente_error = NULL, mp_pendiente_intentos = 0`

/** Lo que se reanuda al reactivar: solo si se llegó a pausar (o había que pausarla). */
const SQL_REACTIVAR = `UPDATE suscripciones SET estado = COALESCE(estado_antes_suspension, 'activa'), estado_antes_suspension = NULL,
    mp_pendiente = $2, mp_pendiente_clave = $3, mp_pendiente_desde = CASE WHEN $2::text IS NULL THEN NULL ELSE now() END, mp_pendiente_error = NULL, mp_pendiente_intentos = 0`

const reanudarTras = (s: FilaSuscripcion) => !!s.preapproval_id && (!!s.mp_pausada_en || s.mp_pendiente === 'pausar')

async function sincronizarVarias(ctx: Contexto, ids: string[], o: { usuarioId: string; ip: string | null }): Promise<string[]> {
  const errores: string[] = []
  for (const id of ids) { const r = await sincronizarMP(ctx, id, { superadminId: o.usuarioId, ip: o.ip }); if (r.error) errores.push(r.error) }
  return errores
}

/** Suspender la cuenta (superadmin): pausa cada suscripción que puede cobrar y corta el acceso. Se le avisa al cliente. */
export async function suspenderCliente(ctx: Contexto, clienteId: string, d: { motivo: string; usuarioId: string; ip: string | null }): Promise<{ errores: string[] }> {
  const instante = ahora()
  const c = await una<FilaCliente>(ctx.db, 'UPDATE clientes SET suspendido_en = $2, suspendido_motivo = $3 WHERE id = $1 AND suspendido_en IS NULL RETURNING *', [clienteId, instante, d.motivo])
  if (!c) throw new AppError(409, 'Ya está suspendido.')
  const lista = await filas<FilaSuscripcion>(ctx.db, 'SELECT * FROM suscripciones WHERE cliente_id = $1 AND estado = ANY($2::text[])', [clienteId, ESTADOS_COBRANDO])
  for (const s of lista) await ctx.db.query(`${SQL_SUSPENDER} WHERE id = $1`, [s.id, s.preapproval_id ? claveSuspension('pausar', s.preapproval_id, instante) : null])
  await registrarBitacora(ctx.db, { usuarioId: d.usuarioId, accion: 'cliente_suspendido', entidad: 'cliente', entidadId: clienteId, detalle: { motivo: d.motivo, suscripciones: lista.length }, ip: d.ip })
  await recalcularAcceso(ctx, clienteId, `Suspendido por el superadmin: ${d.motivo}`, d.usuarioId)
  const errores = await sincronizarVarias(ctx, lista.map(s => s.id), d)
  if (!c.prueba) {
    await enviarAlCliente(ctx, c.mail, {
      asunto: 'Centinela: tu cuenta quedó suspendida', titulo: 'Tu cuenta quedó suspendida',
      texto: `Suspendimos tu cuenta: no se cobra mientras esté suspendida y se cortan los avisos y el acceso a los datos de todos tus equipos. Motivo: ${d.motivo}.\n\nSi tenés dudas, respondé este mail.`,
      boton: { texto: 'Ver mi suscripción', ruta: '/suscripcion' },
    }).catch(err => ctx.log.warn({ err }, 'No se pudo avisar la suspensión'))
  }
  return { errores }
}

/** Reactivar la cuenta: reanuda lo que se pausó por la suspensión y devuelve el acceso. Un equipo suspendido aparte sigue suspendido. */
export async function reactivarCliente(ctx: Contexto, clienteId: string, d: { usuarioId: string; ip: string | null }): Promise<{ errores: string[] }> {
  const c = await clienteDe(ctx, clienteId)
  if (!c?.suspendido_en) throw new AppError(409, 'No está suspendido.')
  const suspendidoEn = c.suspendido_en
  const lista = await filas<FilaSuscripcion>(ctx.db, "SELECT * FROM suscripciones WHERE cliente_id = $1 AND estado = 'suspendida' AND suspendida_en IS NULL", [clienteId])
  await ctx.db.query('UPDATE clientes SET suspendido_en = NULL, suspendido_motivo = NULL WHERE id = $1', [clienteId])
  for (const s of lista) {
    const reanudar = reanudarTras(s)
    await ctx.db.query(`${SQL_REACTIVAR} WHERE id = $1`, [s.id, reanudar ? 'reanudar' : null, reanudar ? claveSuspension('reanudar', s.preapproval_id!, suspendidoEn) : null])
  }
  await registrarBitacora(ctx.db, { usuarioId: d.usuarioId, accion: 'cliente_reactivado', entidad: 'cliente', entidadId: clienteId, detalle: { suscripciones: lista.length }, ip: d.ip })
  await recalcularAcceso(ctx, clienteId, 'Reactivado por el superadmin', d.usuarioId)
  return { errores: await sincronizarVarias(ctx, lista.map(s => s.id), d) }
}

/**
 * Suspender un solo equipo (superadmin): pausa su suscripción en Mercado Pago y corta sus avisos y el acceso a sus datos;
 * los demás equipos siguen igual. Con la cuenta ya suspendida, queda anotado para que siga suspendido al reactivarla.
 */
export async function suspenderSuscripcion(ctx: Contexto, suscripcionId: string, d: { motivo: string; usuarioId: string; ip: string | null }): Promise<{ errores: string[] }> {
  const s = await suscripcion(ctx, suscripcionId)
  if (!s) throw new AppError(404, 'No existe esa suscripción')
  if (s.suspendida_en) throw new AppError(409, 'Ese equipo ya está suspendido.')
  const c = (await clienteDe(ctx, s.cliente_id))!
  const instante = ahora()
  let pausar = false
  if (ESTADOS_COBRANDO.includes(s.estado)) {
    await ctx.db.query(`${SQL_SUSPENDER}, suspendida_en = $3, suspendida_motivo = $4 WHERE id = $1`,
      [s.id, s.preapproval_id ? claveSuspension('pausar', s.preapproval_id, instante) : null, instante, d.motivo])
    pausar = true
  } else if (s.estado === 'suspendida' && c.suspendido_en) {
    await ctx.db.query('UPDATE suscripciones SET suspendida_en = $2, suspendida_motivo = $3 WHERE id = $1', [s.id, instante, d.motivo])
  } else {
    throw new AppError(409, 'Solo se puede suspender un equipo con la suscripción activa, con un cobro rechazado o cortada.')
  }
  await registrarBitacora(ctx.db, { usuarioId: d.usuarioId, accion: 'suscripcion_suspendida', entidad: 'suscripcion', entidadId: s.id, detalle: { motivo: d.motivo, cliente: s.cliente_id }, ip: d.ip })
  const errores = pausar ? await sincronizarVarias(ctx, [s.id], d) : []
  if (!c.prueba) {
    const equipo = await nombreDeEquipo(ctx, s, c)
    await enviarAlCliente(ctx, c.mail, {
      asunto: 'Centinela: suspendimos la suscripción de un equipo', titulo: 'Suspendimos la suscripción de un equipo',
      texto: `Suspendimos la suscripción de ${equipo}: no se cobra mientras esté suspendida y se cortan sus avisos y el acceso a sus datos. Tus otros equipos siguen igual. Motivo: ${d.motivo}.\n\nSi tenés dudas, respondé este mail.`,
      boton: { texto: 'Ver mi suscripción', ruta: '/suscripcion' },
    }).catch(err => ctx.log.warn({ err }, 'No se pudo avisar la suspensión del equipo'))
  }
  return { errores }
}

/** Reactivar un equipo suspendido aparte: reanuda su suscripción. Con la cuenta suspendida, sigue con la cuenta. */
export async function reactivarSuscripcion(ctx: Contexto, suscripcionId: string, d: { usuarioId: string; ip: string | null }): Promise<{ errores: string[] }> {
  const s = await suscripcion(ctx, suscripcionId)
  if (!s) throw new AppError(404, 'No existe esa suscripción')
  if (!s.suspendida_en) throw new AppError(409, 'Ese equipo no está suspendido aparte.')
  const c = (await clienteDe(ctx, s.cliente_id))!
  let errores: string[] = []
  if (c.suspendido_en) {
    // Sigue suspendido con la cuenta: al reactivarla, vuelve con los demás.
    await ctx.db.query('UPDATE suscripciones SET suspendida_en = NULL, suspendida_motivo = NULL WHERE id = $1', [s.id])
  } else {
    const reanudar = reanudarTras(s)
    await ctx.db.query(`${SQL_REACTIVAR}, suspendida_en = NULL, suspendida_motivo = NULL WHERE id = $1`,
      [s.id, reanudar ? 'reanudar' : null, reanudar ? claveSuspension('reanudar', s.preapproval_id!, s.suspendida_en) : null])
    errores = await sincronizarVarias(ctx, [s.id], d)
  }
  await registrarBitacora(ctx.db, { usuarioId: d.usuarioId, accion: 'suscripcion_reactivada', entidad: 'suscripcion', entidadId: s.id, detalle: { conLaCuenta: !!c.suspendido_en }, ip: d.ip })
  return { errores }
}

// ─── Tareas (cada 10 minutos, index.ts) ───────────────────────────────────────────────────────────────────────

/** Recordatorio unos días antes del corte (además del aviso del día del rechazo), una vez por rechazo. */
export async function recordarCortes(ctx: Contexto): Promise<number> {
  const { diasRecordatorioCorte } = await leerParametro(ctx.db, 'comercial')
  const proximos = await filas<FilaSuscripcion>(ctx.db,
    `UPDATE suscripciones SET recordatorio_corte_en = now() WHERE estado = 'pago_rechazado' AND gracia_hasta > now()
       AND gracia_hasta < now() + make_interval(days => $1) AND (recordatorio_corte_en IS NULL OR recordatorio_corte_en < aviso_corte_en) RETURNING *`, [diasRecordatorioCorte])
  for (const s of proximos) {
    await registrarBitacora(ctx.db, { accion: 'corte_recordado', entidad: 'suscripcion', entidadId: s.id, detalle: { corte: fechaBsAs(s.gracia_hasta!) } })
    const c = await clienteDe(ctx, s.cliente_id)
    if (!c || c.prueba) continue
    const equipo = await nombreDeEquipo(ctx, s, c)
    await enviarAviso(ctx, {
      tipo: 'cuenta', mail: c.mail, telefono: telefonoDe(c), canales: ['email', 'whatsapp'], entidad: { tipo: 'suscripcion', id: s.id },
      asunto: 'Centinela: tu suscripción sigue sin pagarse', titulo: 'Tu suscripción sigue sin pagarse',
      texto: `Mercado Pago todavía no pudo cobrar la suscripción de ${equipo} (${formatearPesos(Number(s.monto))}). El ${formatearFecha(fechaBsAs(s.gracia_hasta!))} se cortan los avisos y el acceso a los datos de ese equipo. Revisá el medio de pago en Mercado Pago.`,
      boton: { texto: 'Ver mi suscripción', ruta: '/suscripcion' },
    })
  }
  return proximos.length
}

/** Los cobros rechazados que pasaron los días de gracia: se cortan avisos y acceso de ese equipo (ya se avisó con la fecha). */
export async function cortarVencidos(ctx: Contexto): Promise<number> {
  const vencidos = await filas<FilaSuscripcion>(ctx.db, "UPDATE suscripciones SET estado = 'cortada' WHERE estado = 'pago_rechazado' AND gracia_hasta < now() RETURNING *")
  for (const s of vencidos) {
    await registrarBitacora(ctx.db, { accion: 'suscripcion_cortada', entidad: 'suscripcion', entidadId: s.id, detalle: { motivo: 'falta_de_pago' } })
    const c = await clienteDe(ctx, s.cliente_id)
    if (c && !c.prueba) {
      const equipo = await nombreDeEquipo(ctx, s, c)
      await enviarAviso(ctx, {
        tipo: 'cuenta', mail: c.mail, telefono: telefonoDe(c), canales: ['email', 'whatsapp'], entidad: { tipo: 'suscripcion', id: s.id },
        asunto: 'Centinela: cortamos los avisos por falta de pago', titulo: 'Cortamos los avisos y el acceso',
        texto: `Como te avisamos, la suscripción de ${equipo} sigue sin pagarse: se cortaron los avisos y el acceso a los datos de ese equipo (los demás siguen igual). Cuando Mercado Pago logre cobrarla, vuelven solos (los datos de los días sin pago no se van a ver).`,
        boton: { texto: 'Pagar mi suscripción', ruta: '/suscripcion' },
      })
    }
  }
  return vencidos.length
}

/**
 * Aviso de la renovación anual, diasAvisoRenovacion días antes (una vez por cobro de cada equipo). Un solo mail por
 * cliente con todos los equipos que se renuevan en esos días, cada uno con su fecha y su monto.
 */
export async function avisarRenovaciones(ctx: Contexto): Promise<number> {
  const { diasAvisoRenovacion } = await leerParametro(ctx.db, 'comercial')
  const proximos = await filas<FilaSuscripcion>(ctx.db,
    `SELECT s.* FROM suscripciones s JOIN clientes c ON c.id = s.cliente_id
     WHERE s.estado = 'activa' AND s.pagado_en IS NOT NULL AND s.proximo_cobro IS NOT NULL
       AND s.proximo_cobro < now() + make_interval(days => $1) AND s.proximo_cobro > now()
       AND s.aviso_renovacion_de IS DISTINCT FROM s.proximo_cobro AND c.eliminado_en IS NULL
     ORDER BY s.cliente_id, s.proximo_cobro, s.numero`, [diasAvisoRenovacion])
  const porCliente = new Map<string, FilaSuscripcion[]>()
  for (const s of proximos) porCliente.set(s.cliente_id, [...(porCliente.get(s.cliente_id) ?? []), s])
  for (const [clienteId, lista] of porCliente) {
    const c = (await clienteDe(ctx, clienteId))!
    if (!c.prueba) {
      const renglones = await Promise.all(lista.map(async s => `${await nombreDeEquipo(ctx, s, c)}: el ${formatearFecha(fechaBsAs(s.proximo_cobro!))}, ${formatearPesos(Number(s.monto))}`))
      await enviarAlCliente(ctx, c.mail, {
        asunto: lista.length === 1 ? 'Centinela: se renueva tu suscripción' : 'Centinela: se renuevan tus suscripciones',
        titulo: lista.length === 1 ? 'Se renueva tu suscripción' : 'Se renuevan tus suscripciones',
        texto: `Mercado Pago cobra la renovación anual de cada equipo por separado:\n\n${renglones.join('\n')}\n\nNo tenés que hacer nada. Si no querés renovar alguno, dalo de baja antes desde tu suscripción.`,
        boton: { texto: 'Ver mi suscripción', ruta: '/suscripcion' },
      }).catch(err => ctx.log.warn({ err }, 'No se pudo avisar la renovación'))
    }
    for (const s of lista) {
      await ctx.db.query('UPDATE suscripciones SET aviso_renovacion_de = proximo_cobro WHERE id = $1', [s.id])
      await registrarBitacora(ctx.db, { accion: 'renovacion_avisada', entidad: 'suscripcion', entidadId: s.id, detalle: { fecha: fechaBsAs(s.proximo_cobro!) } })
    }
  }
  return proximos.length
}

/** Equipos dados de baja cuyo año pago ya terminó: su licencia pasa a baja (el equipo vuelve, es comodato). */
export async function cerrarLicenciasVencidas(ctx: Contexto): Promise<number> {
  const r = await filas<{ id: string }>(ctx.db,
    `UPDATE licencias l SET estado = 'baja', baja_en = now() FROM suscripciones s
     WHERE l.suscripcion_id = s.id AND l.estado <> 'baja' AND s.estado IN ('cancelada', 'abandonada')
       AND NOT EXISTS (SELECT 1 FROM cobros c WHERE c.suscripcion_id = s.id AND c.devuelto_en IS NULL AND c.periodo_hasta >= $1)
     RETURNING l.id`, [hoyBsAs()])
  for (const l of r) await registrarBitacora(ctx.db, { accion: 'licencia_baja', entidad: 'licencia', entidadId: l.id, detalle: { motivo: 'fin_del_periodo' } })
  return r.length
}
