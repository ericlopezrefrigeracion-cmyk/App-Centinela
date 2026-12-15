// Pedidos de equipos (decisiones de Eric del 08/12/2026; desde el 15/12/2026, una suscripción anual por equipo). Un
// pedido es lo que el cliente compra de una vez: la cantidad, el precio con el descuento por cantidad (calculado al
// comprar y fijado en cada suscripción), el envío y el despacho. El cobro va por equipo (comercial/suscripciones.ts).
// El recorrido:
//   1. El cliente toca "Agregar equipo" en la app → /suscripcion: elige la cantidad, ve el precio por equipo y el total,
//      acepta los términos y paga el primer equipo en Mercado Pago (iniciarPedido). Cada equipo es su propia
//      suscripción anual: después paga los demás, uno por uno, desde la misma página ("Equipo 2 de 3"). Si corta a la
//      mitad, lo retoma desde ahí; lo que nunca se paga queda abandonado por el ciclo E10 (comercial/pendientesMP.ts).
//   2. Mercado Pago avisa (webhook) cada autorización y cada cobro: esa suscripción queda activa, se registra el cobro,
//      sale su factura y se crea la licencia de ese equipo (comercial/suscripciones.ts).
//   3. El cliente carga los datos de envío y de factura (guardarEnvio), una vez por pedido.
//   4. Eric despacha: la empresa, el número de seguimiento y la serie de cada equipo pagado; el cliente recibe un mail
//      con el seguimiento (despachar).
import { z } from 'zod'
import type { Contexto } from '../contexto'
import { registrarBitacora } from '../lib/bitacora'
import { filas, transaccion, una } from '../lib/db'
import { AppError } from '../lib/errores'
import { formatearFecha, hoyBsAs, inicioDelDiaBsAs, sumarDiasFecha } from '../lib/fecha'
import { leerParametro } from '../lib/parametros'
import { esCuitValida, normalizarCuit } from '../lib/arca'
import type { DatosEnvio, DatosFiscales, FilaCliente } from './clientes'
import { exigirMP } from './cuentaMP'
import { avisarSuperadmin, enviarAlCliente } from './emails'
import { completarDatosFactura } from './facturas'
import { serieNormalizada } from './licencias'
import { cancelarSuscripcionMP } from './pendientesMP'
import { abrirCheckout, telefonoDe, type FilaSuscripcion } from './suscripciones'
import { avisoFinSinCargo, totalPedido } from './precio'
import { enviarAviso } from '../avisos/avisos'

export interface FilaPedido {
  id: string; cliente_id: string; cantidad: number; precio_mensual: string; meses: number; descuento_pct: string; total: string
  email_pago: string | null; terminos_version: string | null; sin_envio: boolean
  envio: DatosEnvio | null; envio_cargado_en: Date | null; empresa_envio: string | null; seguimiento: string | null
  despachado_en: Date | null; aviso_despacho_en: Date | null; entregado_en: Date | null; creado_en: Date
}

/** Si el pedido tiene al menos un equipo pagado (envío, factura y despacho tienen sentido desde ahí). */
export async function pedidoConPago(ctx: Contexto, pedidoId: string): Promise<boolean> {
  return !!(await una(ctx.db, 'SELECT 1 FROM suscripciones WHERE pedido_id = $1 AND pagado_en IS NOT NULL LIMIT 1', [pedidoId]))
}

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
 * Un pedido nuevo: una suscripción por equipo, todas con el monto del precio anual menos el descuento que corresponde a
 * la cantidad (fijado ahora). Abre el checkout del primer equipo; los demás se pagan después desde /suscripcion. Los
 * equipos sin pagar de un pedido anterior del mismo cliente se cancelan (E10, 6: al reintentar).
 */
export async function iniciarPedido(ctx: Contexto, c: FilaCliente, d: { cantidad: number; terminos: string; email: string | null; ip: string | null; equipos?: string[] }):
  Promise<{ pedidoId: string; suscripcionId: string; initPoint: string }> {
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
  await exigirMP(ctx)
  const t = totalPedido(d.cantidad, comercial)
  if (c.terminos_version !== legales.version) {
    await ctx.db.query('UPDATE clientes SET terminos_version = $2, terminos_aceptados_en = now(), terminos_ip = $3 WHERE id = $1', [c.id, legales.version, d.ip])
    await registrarBitacora(ctx.db, { accion: 'terminos_aceptados', entidad: 'cliente', entidadId: c.id, detalle: { version: legales.version, alPagar: true }, ip: d.ip })
  }
  const anteriores = await filas<FilaSuscripcion>(ctx.db, "SELECT * FROM suscripciones WHERE cliente_id = $1 AND estado = 'pendiente_pago'", [c.id])
  const { pedido, primera } = await transaccion(ctx.db, async tx => {
    const pedido = (await una<FilaPedido>(tx,
      `INSERT INTO pedidos (cliente_id, cantidad, precio_mensual, meses, descuento_pct, total, email_pago, terminos_version, sin_envio)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [c.id, d.cantidad, comercial.precioMensual, comercial.meses, t.descuentoPct, t.total, d.email ?? c.mail, legales.version, !!equipos]))!
    let primera: FilaSuscripcion | null = null
    for (let i = 1; i <= d.cantidad; i++) {
      const s = (await una<FilaSuscripcion>(tx,
        'INSERT INTO suscripciones (pedido_id, cliente_id, numero, equipo_existente, monto) VALUES ($1, $2, $3, $4, $5) RETURNING *',
        [pedido.id, c.id, i, equipos?.[i - 1] ?? null, t.porEquipo]))!
      primera ??= s
    }
    return { pedido, primera: primera! }
  })
  await registrarBitacora(ctx.db, {
    accion: 'pedido_iniciado', entidad: 'pedido', entidadId: pedido.id, ip: d.ip,
    detalle: { cliente: c.id, cantidad: d.cantidad, porEquipo: t.porEquipo, total: t.total, descuentoPct: t.descuentoPct, ...(equipos ? { sinEnvio: equipos } : {}) },
  })
  for (const a of anteriores) {
    if (!a.preapproval_id) {
      const r = await ctx.db.query("UPDATE suscripciones SET estado = 'abandonada', cancelado_en = now(), cancelado_motivo = 'reemplazada' WHERE id = $1 AND estado = 'pendiente_pago' AND preapproval_id IS NULL", [a.id])
      if (r.rowCount) await registrarBitacora(ctx.db, { accion: 'suscripcion_abandonada', entidad: 'suscripcion', entidadId: a.id, detalle: { motivo: 'reemplazada' } })
      continue
    }
    await cancelarSuscripcionMP(ctx, { preapprovalId: a.preapproval_id, suscripcionId: a.id, motivo: 'reemplazada', soloPendiente: true, ip: d.ip })
      .catch(err => ctx.log.warn({ err, suscripcionId: a.id }, 'No se pudo cancelar la suscripción pendiente anterior (la levanta el barrido)'))
  }
  const initPoint = await abrirCheckout(ctx, primera.id)
  return { pedidoId: pedido.id, suscripcionId: primera.id, initPoint }
}

// ─── 3. Envío ─────────────────────────────────────────────────────────────────────────────────────────────────

/** El cliente (o Eric desde la ficha) carga los datos de envío y de factura de un pedido con algún equipo pagado. */
export async function guardarEnvio(ctx: Contexto, pedidoId: string, clienteId: string, d: DatosEnvioForm, quien: { usuarioId?: string | null; ip: string | null }): Promise<void> {
  const p = await una<FilaPedido>(ctx.db, 'SELECT * FROM pedidos WHERE id = $1 AND cliente_id = $2', [pedidoId, clienteId])
  if (!p) throw new AppError(404, 'No existe ese pedido')
  if (!(await pedidoConPago(ctx, p.id))) throw new AppError(409, 'El pedido todavía no tiene ningún equipo pagado.')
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
    const pagos = await una<{ pagados: number }>(ctx.db, 'SELECT count(*) FILTER (WHERE pagado_en IS NOT NULL)::int AS pagados FROM suscripciones WHERE pedido_id = $1', [p.id])
    await avisarSuperadmin(ctx, {
      asunto: 'Centinela: pedido listo para despachar', titulo: 'Pedido listo para despachar',
      texto: `${envio.nombre} cargó los datos de envío (${envio.localidad}, ${envio.provincia}). Pagó ${pagos?.pagados ?? 0} de ${p.cantidad === 1 ? '1 equipo' : `${p.cantidad} equipos`}.`,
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
 * Eric despacha: empresa, seguimiento y la serie de cada equipo pagado (emparejamiento, decisión 7). El cliente recibe
 * el mail con el seguimiento (una vez; si Eric corrige el número, otra vez con el número nuevo). Un equipo del pedido
 * que se paga después del despacho aparece "por despachar" y se suma editando el despacho.
 */
export async function despachar(ctx: Contexto, pedidoId: string, d: z.infer<typeof despachoSchema>, quien: { usuarioId: string; ip: string | null }): Promise<void> {
  const p = await una<FilaPedido>(ctx.db, 'SELECT * FROM pedidos WHERE id = $1', [pedidoId])
  if (!p) throw new AppError(404, 'No existe ese pedido')
  if (!(await pedidoConPago(ctx, p.id))) throw new AppError(409, 'El pedido todavía no tiene ningún equipo pagado.')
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
         WHERE id = $1 AND estado <> 'baja' AND suscripcion_id IN (SELECT id FROM suscripciones WHERE pedido_id = $2)`,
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
  const enCamino = await una<{ n: number }>(ctx.db,
    "SELECT count(*)::int AS n FROM licencias l JOIN suscripciones s ON s.id = l.suscripcion_id WHERE s.pedido_id = $1 AND l.estado <> 'baja' AND l.serie IS NOT NULL", [p.id])
  const varios = (enCamino?.n ?? 1) > 1
  await ctx.db.query('UPDATE pedidos SET aviso_despacho_en = NULL WHERE id = $1', [p.id])
  await enviarAlCliente(ctx, c.mail, {
    asunto: varios ? 'Centinela: tus equipos ya salieron' : 'Centinela: tu equipo ya salió', titulo: varios ? 'Tus equipos ya salieron' : 'Tu equipo ya salió',
    texto: `Lo despachamos por ${p.empresa_envio}. Número de seguimiento: ${p.seguimiento}.${p.envio ? `\n\nVa a: ${p.envio.direccion}, ${p.envio.localidad}, ${p.envio.provincia} (${p.envio.codigoPostal}).` : ''}\n\nCuando llegue, enchufalo y vinculalo desde la app con el botón "Agregar equipo".`,
    boton: { texto: 'Ver mi pedido', ruta: `/suscripcion?pedido=${p.id}` },
  })
  await ctx.db.query('UPDATE pedidos SET aviso_despacho_en = now() WHERE id = $1', [p.id])
  await registrarBitacora(ctx.db, { accion: 'despacho_avisado', entidad: 'pedido', entidadId: p.id, detalle: { seguimiento: p.seguimiento } })
}

// ─── Equipos que el cliente ya tenía (fin del año sin cargo) ──────────────────────────────────────────────────

/** Los equipos propios del cliente (lo último que se vio en Telemet) sin licencia ni pago en curso: se pueden suscribir sin envío. */
export async function equiposParaSuscribir(ctx: Contexto, c: Pick<FilaCliente, 'id' | 'equipos_telemet'>): Promise<{ id: string; nombre: string | null }[]> {
  const ocupados = new Set((await filas<{ id: string }>(ctx.db,
    `SELECT upper(serie) AS id FROM licencias WHERE estado <> 'baja' AND serie IS NOT NULL
     UNION SELECT upper(telemet_equipo_id) FROM licencias WHERE estado <> 'baja' AND telemet_equipo_id IS NOT NULL
     UNION SELECT upper(equipo_existente) FROM suscripciones WHERE cliente_id = $1 AND estado = 'pendiente_pago' AND equipo_existente IS NOT NULL`,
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
      texto: `El ${formatearFecha(fin)} termina el año sin cargo de ${lista}. Desde ese día, si no están suscriptos, se cortan sus avisos y el acceso a sus datos.\n\nPara que sigan andando, suscribilos desde Mi suscripción: es sin envío (son los que ya tenés), cada uno con su suscripción anual, y el año pago empieza cuando termina el sin cargo.`,
      boton: { texto: 'Suscribir mis equipos', ruta: '/suscripcion' },
    })
  }
  return enviados
}
