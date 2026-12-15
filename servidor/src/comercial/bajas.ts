// Bajas y arrepentimiento (ESTANDARES D10 y Ley 24.240, art. 34; copia adaptada de Ticketya lib/arrepentimiento.ts y
// lib/bajaOrganizacion.ts). Se procesan solos, sin que Eric intervenga, y el cliente recibe un email con lo que se hizo.
//
//   - Arrepentimiento (dentro del plazo legal: diasArrepentimiento días corridos desde el pago o la entrega del equipo,
//     lo último): se cancela la suscripción de cada equipo, se devuelve todo lo pagado (con su nota de crédito), las
//     licencias pasan a baja y, si el equipo ya salió, se coordina la devolución sin cargo.
//   - Baja: se cancela la suscripción (no se cobra más), sin reintegro; el servicio sigue hasta el fin del año pagado y
//     después el equipo se devuelve (comodato).
// Desde el 15/12/2026 cada equipo es su propia suscripción: se da de baja un equipo (los demás siguen igual) o todos.
//
// Quién lo pide: con la sesión de la app se procesa en el momento. Sin sesión (el botón de arrepentimiento público, que
// no puede pedir registrarse), le mandamos al email un enlace para confirmar (48 horas). Si Mercado Pago, la devolución
// o el email fallan, queda "error", se reintenta solo cada 10 minutos y, agotados los intentos, queda para Reintentar
// en el panel con aviso a Eric. El email nunca dice "te devolvimos" antes de que sea cierto (sale al final). Eric
// también puede dar de baja un equipo desde la ficha (darDeBajaEquipo).
import type { Contexto } from '../contexto'
import { registrarBitacora } from '../lib/bitacora'
import { filas, una } from '../lib/db'
import { AppError } from '../lib/errores'
import { ahora, desdeAhora, fechaBsAs, formatearFecha, formatearFechaHora, formatearPesos, sumarDiasFecha } from '../lib/fecha'
import { leerParametro } from '../lib/parametros'
import { hashToken, tokenAlAzar } from '../lib/tokens'
import type { FilaCliente } from './clientes'
import { exigirMP } from './cuentaMP'
import { avisarSuperadmin, enviarAlCliente } from './emails'
import { explicarErrorMP } from './erroresMP'
import { notaDeCredito } from './facturas'
import { cancelarPreapprovalMP } from './pendientesMP'
import { nombreDeEquipo, recalcularAcceso, type FilaSuscripcion } from './suscripciones'

export type TipoSolicitud = 'arrepentimiento' | 'baja'
export type EstadoSolicitud = 'por_confirmar' | 'pendiente' | 'procesando' | 'procesada' | 'error' | 'sin_cuenta' | 'descartada'

export const INTENTOS_AUTOMATICOS = 6
const MINUTOS_COLGADO = 10
const HORAS_CONFIRMACION = 48

export interface FilaSolicitud {
  id: string; cliente_id: string | null; mail: string; tipo: TipoSolicitud; suscripcion_id: string | null; motivo: string | null; comentario: string | null
  estado: EstadoSolicitud; resultado: ResultadoBaja | null; intentos: number; ultimo_error: string | null; email_enviado_en: Date | null
  ip: string | null; procesada_en: Date | null; actualizado_en: Date; creado_en: Date
}

export interface ResultadoEquipoBaja {
  suscripcionId: string
  /** El equipo en palabras ("Cámara (CNT-001)" o "tu equipo 2 de 3 (todavía sin despachar)"). */
  equipo: string
  /** arrepentimiento: cancelada y devuelta; baja: cancelada, sigue hasta `hasta`. */
  accion: 'arrepentimiento' | 'baja'
  devuelto: number
  hasta: string | null
  despachado: boolean
}

export interface ResultadoBaja { equipos: ResultadoEquipoBaja[] }

type SuscripcionConPedido = FilaSuscripcion & { entregado_en: Date | null; despachado_en: Date | null }

/**
 * Hasta cuándo corre el arrepentimiento de un equipo (Ley 24.240: días corridos desde el contrato o la entrega, lo
 * último). Mientras el equipo no se entregó, el plazo no empezó: sigue abierto. null si nunca se pagó.
 */
export function plazoArrepentimiento(p: { pagado_en: Date | null; entregado_en: Date | null }, dias: number): { abierto: boolean; hasta: string | null } | null {
  if (!p.pagado_en) return null
  if (!p.entregado_en) return { abierto: true, hasta: null }
  const desde = p.entregado_en > p.pagado_en ? p.entregado_en : p.pagado_en
  const hasta = sumarDiasFecha(fechaBsAs(desde), dias)
  return { abierto: fechaBsAs(ahora()) <= hasta, hasta }
}

/** Cancela la suscripción de un equipo en Mercado Pago (cualquier estado que pueda cobrar). Idempotente. */
async function cancelarEquipoMP(ctx: Contexto, s: FilaSuscripcion, motivo: 'baja' | 'arrepentimiento' | 'cuenta_eliminada', usuarioId: string | null): Promise<void> {
  if (s.preapproval_id) {
    const mp = await exigirMP(ctx)
    const r = await cancelarPreapprovalMP(mp, s.preapproval_id, { soloPendiente: false })
    if (r.resultado === 'cancelada') {
      await registrarBitacora(ctx.db, { usuarioId, accion: 'mp_suscripcion_cancelada', entidad: 'suscripcion', entidadId: s.id, detalle: { preapprovalId: s.preapproval_id, motivo, estadoMP: r.estadoMP } })
    }
  }
  await ctx.db.query(
    `UPDATE suscripciones SET estado = CASE WHEN estado = 'pendiente_pago' THEN 'abandonada' ELSE 'cancelada' END, cancelado_en = COALESCE(cancelado_en, now()),
       cancelado_motivo = COALESCE(cancelado_motivo, $2), mp_pendiente = NULL, mp_pendiente_clave = NULL, mp_pendiente_error = NULL
     WHERE id = $1`, [s.id, motivo])
}

/** Devuelve los cobros sin devolver de un equipo (con su nota de crédito). Idempotente: nunca devuelve dos veces. */
async function devolverEquipo(ctx: Contexto, s: FilaSuscripcion, usuarioId: string | null): Promise<number> {
  const cobros = await filas<{ id: string; mp_pago_id: string; monto: string }>(ctx.db, 'SELECT * FROM cobros WHERE suscripcion_id = $1 AND devuelto_en IS NULL', [s.id])
  let total = 0
  for (const c of cobros) {
    const mp = await exigirMP(ctx)
    try {
      await mp.reembolsar(c.mp_pago_id)
    } catch (err) {
      const pago = await mp.obtenerPago(c.mp_pago_id).catch(() => null)
      if (pago?.status !== 'refunded') throw err
    }
    const marcado = await ctx.db.query('UPDATE cobros SET devuelto_en = now() WHERE id = $1 AND devuelto_en IS NULL', [c.id])
    if (marcado.rowCount) await registrarBitacora(ctx.db, { usuarioId, accion: 'cobro_devuelto', entidad: 'suscripcion', entidadId: s.id, detalle: { cobro: c.id, monto: Number(c.monto) } })
    await notaDeCredito(ctx, c.id)
    total += Number(c.monto)
  }
  const ya = await una<{ s: string | null }>(ctx.db, 'SELECT sum(monto) AS s FROM cobros WHERE suscripcion_id = $1 AND devuelto_en IS NOT NULL', [s.id])
  return Math.max(total, Number(ya?.s ?? 0))
}

/** Ejecuta la baja o el arrepentimiento de los equipos de un cliente (todos los vivos, o uno). */
export async function ejecutarBaja(ctx: Contexto, d: { clienteId: string; suscripcionId: string | null; tipo: TipoSolicitud; usuarioId: string | null }): Promise<ResultadoBaja> {
  const { diasArrepentimiento } = await leerParametro(ctx.db, 'comercial')
  const cliente = (await una<FilaCliente>(ctx.db, 'SELECT * FROM clientes WHERE id = $1', [d.clienteId]))!
  const lista = await filas<SuscripcionConPedido>(ctx.db,
    `SELECT s.*, p.entregado_en, p.despachado_en FROM suscripciones s JOIN pedidos p ON p.id = s.pedido_id
     WHERE s.cliente_id = $1 AND ($2::uuid IS NULL OR s.id = $2)
       AND (s.estado NOT IN ('cancelada', 'abandonada') OR (s.cancelado_motivo = 'arrepentimiento' AND EXISTS (SELECT 1 FROM cobros c WHERE c.suscripcion_id = s.id AND c.devuelto_en IS NULL)))
     ORDER BY s.creado_en, s.numero`,
    [d.clienteId, d.suscripcionId])
  const resultado: ResultadoBaja = { equipos: [] }
  for (const s of lista) {
    const plazo = plazoArrepentimiento(s, diasArrepentimiento)
    const arrepentimiento = d.tipo === 'arrepentimiento' && (s.cancelado_motivo === 'arrepentimiento' || !!plazo?.abierto)
    const equipo = await nombreDeEquipo(ctx, s, cliente)
    const despachado = !!s.despachado_en && !!(await una(ctx.db, 'SELECT 1 FROM licencias WHERE suscripcion_id = $1 AND serie IS NOT NULL AND activada_por IS DISTINCT FROM $2', [s.id, 'existente']))
    await cancelarEquipoMP(ctx, s, arrepentimiento ? 'arrepentimiento' : 'baja', d.usuarioId)
    if (arrepentimiento) {
      await ctx.db.query("UPDATE suscripciones SET cancelado_motivo = 'arrepentimiento' WHERE id = $1", [s.id])
      const devuelto = await devolverEquipo(ctx, s, d.usuarioId)
      await ctx.db.query("UPDATE licencias SET estado = 'baja', baja_en = COALESCE(baja_en, now()) WHERE suscripcion_id = $1", [s.id])
      resultado.equipos.push({ suscripcionId: s.id, equipo, accion: 'arrepentimiento', devuelto, hasta: null, despachado })
    } else {
      const ultimo = await una<{ periodo_hasta: string }>(ctx.db, 'SELECT periodo_hasta FROM cobros WHERE suscripcion_id = $1 AND devuelto_en IS NULL ORDER BY periodo_hasta DESC LIMIT 1', [s.id])
      resultado.equipos.push({ suscripcionId: s.id, equipo, accion: 'baja', devuelto: 0, hasta: ultimo?.periodo_hasta ?? null, despachado })
    }
  }
  await recalcularAcceso(ctx, d.clienteId, d.tipo === 'arrepentimiento' ? 'Arrepentimiento' : 'Baja', d.usuarioId)
  return resultado
}

/** El texto del email de la baja: lo que se hizo con cada equipo, el reintegro y la devolución del equipo. */
export function textoEmailBaja(r: ResultadoBaja, tipo: TipoSolicitud): string {
  const equipos = r.equipos ?? []
  if (!equipos.length) return 'No encontramos suscripciones activas a tu nombre: no hay nada que cancelar ni cobros por devolver.'
  const partes = equipos.map(e => {
    if (e.accion === 'arrepentimiento') {
      return `Suscripción de ${e.equipo}: cancelada. ${e.devuelto > 0 ? `Te devolvimos ${formatearPesos(e.devuelto)} en Mercado Pago (puede tardar unos días en verse en tu medio de pago) y emitimos la nota de crédito.` : 'No había cobros para devolver.'}${e.despachado ? ' Como el equipo ya salió, te escribimos para coordinar la devolución sin cargo.' : ' El equipo no llegó a salir: no tenés que devolver nada.'}`
    }
    return `Suscripción de ${e.equipo}: cancelada, no se cobra más. ${e.hasta ? `El servicio sigue hasta el ${formatearFecha(e.hasta)}.` : ''} ${e.despachado ? 'Al terminar, el equipo se devuelve (está en comodato): te escribimos para coordinarlo sin cargo.' : ''}`.trim()
  })
  const fueraDePlazo = tipo === 'arrepentimiento' && equipos.some(e => e.accion === 'baja')
  return [
    ...partes,
    ...(fueraDePlazo ? ['Algún equipo ya estaba fuera del plazo de arrepentimiento (10 días corridos desde el pago o la entrega): para ese hicimos la baja, sin reintegro.'] : []),
    ...(equipos.length === 1 ? ['Tus otros equipos, si tenés, siguen igual: cada uno tiene su propia suscripción.'] : []),
    'Conservamos solo lo que la ley nos obliga a guardar (las facturas y sus datos, 10 años). Tu cuenta de la app sigue siendo tuya.',
  ].join('\n\n')
}

/**
 * Baja de un equipo desde la ficha (superadmin): se cancela su suscripción en Mercado Pago, sigue hasta el fin del año
 * pago y al cliente le llega el mail. Si Mercado Pago no deja cancelar, no se toca nada y el error vuelve al panel.
 */
export async function darDeBajaEquipo(ctx: Contexto, suscripcionId: string, d: { usuarioId: string; ip: string | null }): Promise<ResultadoBaja> {
  const s = await una<FilaSuscripcion>(ctx.db, 'SELECT * FROM suscripciones WHERE id = $1', [suscripcionId])
  if (!s) throw new AppError(404, 'No existe esa suscripción')
  if (['cancelada', 'abandonada'].includes(s.estado)) throw new AppError(409, 'Ya está dada de baja.')
  let r: ResultadoBaja
  try {
    r = await ejecutarBaja(ctx, { clienteId: s.cliente_id, suscripcionId: s.id, tipo: 'baja', usuarioId: d.usuarioId })
  } catch (err) {
    throw new AppError(502, `No se dio de baja: Mercado Pago no dejó cancelar la suscripción (${explicarErrorMP(err)}).`)
  }
  await registrarBitacora(ctx.db, { usuarioId: d.usuarioId, accion: 'suscripcion_baja_superadmin', entidad: 'suscripcion', entidadId: s.id, detalle: { hasta: r.equipos[0]?.hasta ?? null }, ip: d.ip })
  const c = (await una<FilaCliente>(ctx.db, 'SELECT * FROM clientes WHERE id = $1', [s.cliente_id]))!
  if (!c.prueba) {
    await enviarAlCliente(ctx, c.mail, {
      asunto: 'Centinela: dimos de baja la suscripción de un equipo', titulo: 'Dimos de baja la suscripción de un equipo',
      texto: textoEmailBaja(r, 'baja'), boton: { texto: 'Ver mi suscripción', ruta: '/suscripcion' },
    }).catch(err => ctx.log.warn({ err }, 'No se pudo avisar la baja del equipo'))
  }
  return r
}

// ─── Pedidos de baja o arrepentimiento (con o sin sesión) ───────────────────────────────────────────────────────────────────────────────

type Respuesta = { estado: EstadoSolicitud; resultado: ResultadoBaja | null }

/** Registra un pedido. Con la sesión de la app, lo procesa en el momento; sin sesión, pide confirmarlo por email. */
export async function registrarSolicitud(ctx: Contexto, d: {
  tipo: TipoSolicitud; mail: string; suscripcionId: string | null; motivo: string | null; comentario: string | null; ip: string | null
  cliente: FilaCliente | null
}): Promise<Respuesta> {
  const cliente = d.cliente ?? await una<FilaCliente>(ctx.db, 'SELECT * FROM clientes WHERE mail = $1 AND eliminado_en IS NULL', [d.mail.trim().toLowerCase()])
  if (d.suscripcionId && (!cliente || !(await una(ctx.db, 'SELECT 1 FROM suscripciones WHERE id = $1 AND cliente_id = $2', [d.suscripcionId, cliente.id])))) throw new AppError(404, 'No existe ese equipo en tus pedidos')
  const estado: EstadoSolicitud = !cliente ? 'sin_cuenta' : d.cliente ? 'pendiente' : 'por_confirmar'
  const token = estado === 'por_confirmar' ? tokenAlAzar() : null
  const s = (await una<FilaSolicitud>(ctx.db,
    `INSERT INTO solicitudes_baja (cliente_id, mail, tipo, suscripcion_id, motivo, comentario, estado, confirmacion_hash, confirmacion_expira, ip)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
    [cliente?.id ?? null, cliente?.mail ?? d.mail.trim().toLowerCase(), d.tipo, d.suscripcionId, d.motivo, d.comentario, estado,
      token ? hashToken(token) : null, token ? desdeAhora({ horas: HORAS_CONFIRMACION }) : null, d.ip]))!
  await registrarBitacora(ctx.db, { accion: `${d.tipo}_solicitado`, entidad: 'solicitud_baja', entidadId: s.id, detalle: { conSesion: !!d.cliente, estado }, ip: d.ip })
  await avisarSuperadmin(ctx, {
    asunto: `Centinela: pedido de ${d.tipo === 'arrepentimiento' ? 'arrepentimiento' : 'baja'}`, titulo: `Pedido de ${d.tipo}`,
    texto: `${s.mail}, ${formatearFechaHora(ahora())}. ${estado === 'pendiente' ? 'Lo pidió desde la app: se procesa solo, ahora.' : estado === 'por_confirmar' ? 'Sin sesión: le mandamos un enlace al email; se procesa al confirmarlo.' : 'No hay ningún cliente con ese email.'} El resultado se ve en Bajas.`,
    boton: { texto: 'Ver Bajas', ruta: '/admin/bajas' },
  })
  if (token && cliente) {
    await enviarAlCliente(ctx, cliente.mail, {
      asunto: `Centinela: confirmá tu pedido de ${d.tipo}`, titulo: `Confirmá tu pedido de ${d.tipo}`,
      texto: `Recibimos un pedido de ${d.tipo} para tu suscripción de Centinela. Para que nadie lo haga por vos, confirmalo con el botón (vale 48 horas). Si no fuiste vos, ignorá este mail.`,
      boton: { texto: 'Confirmar', ruta: `/suscripcion/arrepentimiento?token=${token}` },
    }).catch(async err => {
      ctx.log.warn({ err }, 'No se pudo mandar la confirmación de la baja')
      await ctx.db.query("UPDATE solicitudes_baja SET ultimo_error = 'No salió el email de confirmación.' WHERE id = $1", [s.id])
    })
    return { estado, resultado: null }
  }
  if (estado === 'pendiente') return procesarSolicitud(ctx, s.id)
  return { estado, resultado: null }
}

export async function confirmarSolicitud(ctx: Contexto, token: string): Promise<Respuesta> {
  const s = await una<FilaSolicitud & { confirmacion_expira: Date | null }>(ctx.db, 'SELECT * FROM solicitudes_baja WHERE confirmacion_hash = $1', [hashToken(token)])
  if (!s) throw new AppError(404, 'El enlace no es válido.')
  if (s.estado === 'por_confirmar') {
    if (s.confirmacion_expira && s.confirmacion_expira < ahora()) throw new AppError(410, 'El enlace venció: pedilo de nuevo.')
    await ctx.db.query("UPDATE solicitudes_baja SET estado = 'pendiente', actualizado_en = now() WHERE id = $1 AND estado = 'por_confirmar'", [s.id])
    await registrarBitacora(ctx.db, { accion: `${s.tipo}_confirmado`, entidad: 'solicitud_baja', entidadId: s.id })
  }
  return procesarSolicitud(ctx, s.id)
}

/** Procesa un pedido pendiente o con error (tomarlo es atómico). superadminId: el Reintentar del panel. */
export async function procesarSolicitud(ctx: Contexto, id: string, superadminId: string | null = null): Promise<Respuesta> {
  const tomado = await ctx.db.query(
    `UPDATE solicitudes_baja SET estado = 'procesando', intentos = intentos + 1, actualizado_en = now()
     WHERE id = $1 AND (estado IN ('pendiente', 'error') OR (estado = 'procesando' AND actualizado_en < now() - make_interval(mins => $2)))`, [id, MINUTOS_COLGADO])
  const s = (await una<FilaSolicitud>(ctx.db, 'SELECT * FROM solicitudes_baja WHERE id = $1', [id]))!
  if (!tomado.rowCount) return { estado: s.estado, resultado: s.resultado }
  try {
    let resultado = s.resultado
    if (!resultado) {
      resultado = await ejecutarBaja(ctx, { clienteId: s.cliente_id!, suscripcionId: s.suscripcion_id, tipo: s.tipo, usuarioId: superadminId })
      await ctx.db.query('UPDATE solicitudes_baja SET resultado = $2 WHERE id = $1', [id, JSON.stringify(resultado)])
    }
    if (!s.email_enviado_en) {
      try {
        await enviarAlCliente(ctx, s.mail, {
          asunto: s.tipo === 'arrepentimiento' ? 'Centinela: tu arrepentimiento está hecho' : 'Centinela: tu baja está hecha',
          titulo: s.tipo === 'arrepentimiento' ? 'Tu arrepentimiento está hecho' : 'Tu baja está hecha',
          texto: textoEmailBaja(resultado, s.tipo), boton: { texto: 'Ver mi suscripción', ruta: '/suscripcion' },
        })
      } catch (err) {
        throw new Error(`La baja está hecha, pero no salió el email al cliente: ${err instanceof Error ? err.message : String(err)}`)
      }
      await ctx.db.query('UPDATE solicitudes_baja SET email_enviado_en = now() WHERE id = $1', [id])
    }
    await ctx.db.query("UPDATE solicitudes_baja SET estado = 'procesada', procesada_en = now(), ultimo_error = NULL, actualizado_en = now() WHERE id = $1", [id])
    await registrarBitacora(ctx.db, { usuarioId: superadminId, accion: `${s.tipo}_procesado`, entidad: 'solicitud_baja', entidadId: id, detalle: { automatico: !superadminId, equipos: (resultado.equipos ?? []).length } })
    return { estado: 'procesada', resultado }
  } catch (err) {
    // Sin la ejecución completa (por ejemplo, la devolución falló), el resultado no queda guardado: el reintento la
    // repite entera y cada paso es idempotente (cancelar, devolver, nota de crédito).
    const mensaje = (err instanceof Error ? err.message : String(err)).slice(0, 500)
    ctx.log.warn({ err, solicitudId: id }, 'No se pudo procesar un pedido de baja o arrepentimiento')
    await ctx.db.query("UPDATE solicitudes_baja SET estado = 'error', ultimo_error = $2, actualizado_en = now() WHERE id = $1", [id, mensaje])
    if (!superadminId && s.intentos === INTENTOS_AUTOMATICOS) {
      await avisarSuperadmin(ctx, {
        asunto: 'Centinela: una baja quedó con error', titulo: 'Una baja quedó con error',
        texto: `Se intentó ${s.intentos} veces y sigue fallando: ${explicarErrorMP(mensaje)}\n\nLa suscripción ya no cobra si se llegó a cancelar. Revisalo y tocá Reintentar en Bajas.`,
        boton: { texto: 'Ver Bajas', ruta: '/admin/bajas' },
      })
    }
    return { estado: 'error', resultado: null }
  }
}

export async function reintentarSolicitudes(ctx: Contexto): Promise<number> {
  const pendientes = await filas<{ id: string }>(ctx.db,
    `SELECT id FROM solicitudes_baja WHERE estado = 'pendiente' OR (estado = 'error' AND intentos < $1)
       OR (estado = 'procesando' AND actualizado_en < now() - make_interval(mins => $2)) ORDER BY creado_en LIMIT 50`, [INTENTOS_AUTOMATICOS, MINUTOS_COLGADO])
  let n = 0
  for (const p of pendientes) if ((await procesarSolicitud(ctx, p.id)).estado === 'procesada') n++
  return n
}

export function solicitudParaPanel(s: FilaSolicitud) {
  return {
    id: s.id, mail: s.mail, clienteId: s.cliente_id, tipo: s.tipo, suscripcionId: s.suscripcion_id, motivo: s.motivo, comentario: s.comentario, estado: s.estado,
    intentos: s.intentos, error: s.ultimo_error ? explicarErrorMP(s.ultimo_error) : null, resultado: s.resultado, emailEnviado: !!s.email_enviado_en,
    fecha: s.creado_en.toISOString(), procesada: s.procesada_en ? s.procesada_en.toISOString() : null,
  }
}

// ─── Eliminar la cuenta (superadmin) ──────────────────────────────────────────────────────────────────────────

/**
 * Elimina un cliente del lado de Eric: primero cancela en Mercado Pago toda suscripción que pueda cobrar (también las
 * pendientes); si alguna no se puede cancelar, no se elimina nada (E10). Después se borran sus datos personales que no
 * hacen falta (envío, teléfono, equipos vistos, notas) y queda desactivado; las facturas y los cobros se conservan
 * (obligación legal). La cuenta de la app es de Telemet: no se toca.
 */
export async function eliminarCliente(ctx: Contexto, clienteId: string, d: { usuarioId: string; ip: string | null }): Promise<void> {
  const lista = await filas<FilaSuscripcion>(ctx.db, "SELECT * FROM suscripciones WHERE cliente_id = $1 AND estado NOT IN ('cancelada', 'abandonada')", [clienteId])
  for (const s of lista) {
    try {
      await cancelarEquipoMP(ctx, s, 'cuenta_eliminada', d.usuarioId)
    } catch (err) {
      throw new AppError(502, `No se eliminó: Mercado Pago no dejó cancelar una suscripción (${explicarErrorMP(err)}).`)
    }
  }
  await ctx.db.query("UPDATE licencias SET estado = 'baja', baja_en = COALESCE(baja_en, now()) WHERE cliente_id = $1 AND estado <> 'baja'", [clienteId])
  await ctx.db.query(
    "UPDATE clientes SET eliminado_en = now(), telefono = NULL, envio = NULL, equipos_telemet = '[]', notas = NULL WHERE id = $1", [clienteId])
  await registrarBitacora(ctx.db, { usuarioId: d.usuarioId, accion: 'cliente_eliminado', entidad: 'cliente', entidadId: clienteId, detalle: { suscripcionesCanceladas: lista.length }, ip: d.ip })
}
