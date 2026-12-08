// Los clientes de Centinela del lado de Eric (08/12/2026). La cuenta es de Telemet: el cliente se identifica con el token
// de la app (el mismo que guarda la app de clientes), que se comprueba con Telemet (GET /app/perfil) y se descarta. Así
// queda una ficha por mail con lo comercial: pedidos, cobros, facturas, licencias y estado.
//
// Cliente "existente" (decisión 8: un año sin cobrar): ver origenDelCliente. Se decide una sola vez, al primer contacto
// (abrir la app o la página de compra), y Eric lo puede corregir en la ficha.
import { createHash } from 'node:crypto'
import type { Contexto } from '../contexto'
import { registrarBitacora } from '../lib/bitacora'
import { filas, una } from '../lib/db'
import { AppError, enSegundoPlano } from '../lib/errores'
import { ahora, ahoraMs, fechaBsAs, formatearFecha, hoyBsAs, inicioDelDiaBsAs, instanteDeISO, sumarDiasFecha } from '../lib/fecha'
import { leerParametro } from '../lib/parametros'
import { equiposDeSesionTelemet, perfilDeSesionTelemet, type EquipoTelemet } from '../lib/telemet'
import { enviarAlCliente } from './emails'

export interface FilaCliente {
  id: string; mail: string; telemet_usuario_id: string | null; nombre: string | null; apellido: string | null; telefono: string | null
  origen: 'existente' | 'nuevo'; origen_motivo: string; gratis_hasta: string | null; aviso_gratis_en: Date | null
  equipos_telemet: EquipoTelemet[]; equipos_vistos_en: Date | null; ultima_visita: Date | null
  terminos_version: string | null; terminos_aceptados_en: Date | null; terminos_ip: string | null
  fiscal: DatosFiscales | null; envio: DatosEnvio | null
  suspendido_en: Date | null; suspendido_motivo: string | null
  acceso: 'activo' | 'cortado'; acceso_motivo: string | null; acceso_cambiado_en: Date | null
  notas: string | null; prueba: boolean; eliminado_en: Date | null; creado_en: Date
}

export interface DatosFiscales {
  /** Nombre y apellido o razón social. */
  nombre: string
  docTipo: 'DNI' | 'CUIT'
  docNro: string
  condicionIva: 'RESPONSABLE_INSCRIPTO' | 'MONOTRIBUTO' | 'EXENTO' | 'CONSUMIDOR_FINAL'
}

export interface DatosEnvio {
  nombre: string
  telefono: string
  direccion: string
  localidad: string
  provincia: string
  codigoPostal: string
  aclaracion: string | null
}

/** Cuánto vale una sesión comprobada con Telemet antes de volver a preguntarle. */
const MINUTOS_SESION = 5
/** Cada cuánto se vuelve a mirar la lista de equipos de la cuenta en Telemet (para emparejar a mano). */
const HORAS_EQUIPOS = 24

const hashDe = (token: string) => createHash('sha256').update(token).digest('hex')

export interface OrigenCliente { origen: 'existente' | 'nuevo'; motivo: string; gratisHasta: string | null }

/**
 * Si es un cliente que Telemet ya tenía (año sin cargo) o uno nuevo. Lo más robusto con lo que hay hoy, en orden:
 *   1. Si el perfil de Telemet trae la fecha de alta, manda la fecha: antes del inicio del año sin cargo, existente.
 *   2. Si tiene un registro de la landing o de /registro de la app creado desde el inicio, es nuevo (todo registro
 *      nuevo pasa por ahí desde el 04/12/2026).
 *   3. Si ya tiene equipos vinculados en Telemet (y ningún registro nuevo), los compró antes: existente.
 *   4. Si no, nuevo (sin equipos no hay nada que dejar sin cargo).
 * El año sin cargo vale hasta gratis.hasta. Si a un cliente de antes se lo identifica cuando ya terminó (o faltan menos
 * de diasMinimosAviso días), sus equipos no se cortan de golpe: tiene diasMinimosAviso días desde hoy, con aviso.
 */
export function origenDelCliente(d: {
  perfilCreadoEn: string | null; registroCreadoEn: Date | null; equipos: number; hoy: string; gratis: { desde: string; hasta: string }; diasMinimosAviso: number
}): OrigenCliente {
  const inicio = inicioDelDiaBsAs(d.gratis.desde)
  const minimo = sumarDiasFecha(d.hoy, d.diasMinimosAviso)
  const gratisHasta = d.gratis.hasta > minimo ? d.gratis.hasta : minimo
  let creada: Date | null = null
  if (d.perfilCreadoEn) { try { creada = instanteDeISO(d.perfilCreadoEn) } catch { creada = null } }
  if (creada) {
    return creada < inicio
      ? { origen: 'existente', motivo: `La cuenta de Telemet es del ${formatearFecha(fechaBsAs(creada))}, antes del ${formatearFecha(d.gratis.desde)}.`, gratisHasta }
      : { origen: 'nuevo', motivo: `La cuenta de Telemet es del ${formatearFecha(fechaBsAs(creada))}.`, gratisHasta: null }
  }
  if (d.registroCreadoEn && d.registroCreadoEn >= inicio) {
    return { origen: 'nuevo', motivo: `Se registró por la landing o la app el ${formatearFecha(fechaBsAs(d.registroCreadoEn))}.`, gratisHasta: null }
  }
  if (d.equipos > 0) {
    return { origen: 'existente', motivo: `Ya tenía ${d.equipos === 1 ? '1 equipo vinculado' : `${d.equipos} equipos vinculados`} en Telemet y ningún registro desde el ${formatearFecha(d.gratis.desde)}.`, gratisHasta }
  }
  return { origen: 'nuevo', motivo: 'Sin equipos en Telemet ni fecha de alta de la cuenta.', gratisHasta: null }
}

/**
 * El cliente dueño del token de la app (Authorization: Bearer <token de Telemet>). Lo crea la primera vez. 401 si
 * Telemet no acepta el token.
 */
export async function clienteDeSesion(ctx: Contexto, token: string | undefined): Promise<FilaCliente> {
  if (!token || token.length < 10 || token.length > 4000) throw new AppError(401, 'Iniciá sesión en la app para seguir.', 'sesion_invalida')
  const hash = hashDe(token)
  const enCache = ctx.sesionesClientes.get(hash)
  if (enCache && enCache.hasta > ahoraMs()) {
    const c = await una<FilaCliente>(ctx.db, 'SELECT * FROM clientes WHERE id = $1', [enCache.clienteId])
    if (c) return c
  }
  let perfil
  try {
    perfil = await perfilDeSesionTelemet(ctx.fetch, ctx.config.TELEMET_API_URL, token)
    ctx.integraciones.ok('telemet')
  } catch (e) {
    ctx.integraciones.error('telemet', e)
    throw e
  }
  if (!perfil) throw new AppError(401, 'Tu sesión venció: abrí la app e ingresá de nuevo.', 'sesion_invalida')

  let c = await una<FilaCliente>(ctx.db, 'SELECT * FROM clientes WHERE mail = $1', [perfil.mail])
  const verEquipos = !c || !c.equipos_vistos_en || ahoraMs() - c.equipos_vistos_en.getTime() > HORAS_EQUIPOS * 3600_000
  const equipos = verEquipos ? await equiposDeSesionTelemet(ctx.fetch, ctx.config.TELEMET_API_URL, token).catch(() => null) : null
  if (!c) {
    const [comercial, registro] = await Promise.all([
      leerParametro(ctx.db, 'comercial'),
      una<{ creado_en: Date }>(ctx.db, 'SELECT creado_en FROM registros WHERE mail = $1', [perfil.mail]),
    ])
    const o = origenDelCliente({ perfilCreadoEn: perfil.creadoEn, registroCreadoEn: registro?.creado_en ?? null, equipos: equipos?.length ?? 0, hoy: hoyBsAs(), gratis: comercial.gratisExistentes, diasMinimosAviso: comercial.diasMinimosAviso })
    c = await una<FilaCliente>(ctx.db,
      `INSERT INTO clientes (mail, telemet_usuario_id, nombre, apellido, telefono, origen, origen_motivo, gratis_hasta, equipos_telemet, equipos_vistos_en, ultima_visita)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now()) ON CONFLICT (mail) DO NOTHING RETURNING *`,
      [perfil.mail, perfil.id, perfil.nombre, perfil.apellido, perfil.telefono, o.origen, o.motivo, o.gratisHasta, JSON.stringify(equipos ?? []), equipos ? ahora() : null])
    if (c) {
      await registrarBitacora(ctx.db, { accion: 'cliente_identificado', entidad: 'cliente', entidadId: c.id, detalle: { origen: o.origen, motivo: o.motivo, gratisHasta: o.gratisHasta } })
      const nuevo = c
      if (o.gratisHasta) enSegundoPlano(ctx.log, 'aviso del año sin cargo', () => avisarAnioSinCargo(ctx, nuevo))
    } else {
      // Otro pedido lo creó en el medio.
      c = (await una<FilaCliente>(ctx.db, 'SELECT * FROM clientes WHERE mail = $1', [perfil.mail]))!
    }
  } else {
    c = (await una<FilaCliente>(ctx.db,
      `UPDATE clientes SET ultima_visita = now(),
         telemet_usuario_id = COALESCE(telemet_usuario_id, $2), nombre = COALESCE($3, nombre), apellido = COALESCE($4, apellido), telefono = COALESCE(telefono, $5),
         equipos_telemet = CASE WHEN $6::jsonb IS NULL THEN equipos_telemet ELSE $6::jsonb END,
         equipos_vistos_en = CASE WHEN $6::jsonb IS NULL THEN equipos_vistos_en ELSE now() END,
         eliminado_en = NULL
       WHERE id = $1 RETURNING *`,
      [c.id, perfil.id, perfil.nombre, perfil.apellido, perfil.telefono, equipos ? JSON.stringify(equipos) : null]))!
  }
  ctx.sesionesClientes.set(hash, { clienteId: c.id, mail: c.mail, hasta: ahoraMs() + MINUTOS_SESION * 60_000 })
  if (ctx.sesionesClientes.size > 2000) {
    for (const [k, v] of ctx.sesionesClientes) if (v.hasta <= ahoraMs()) ctx.sesionesClientes.delete(k)
  }
  return c
}

/** Mail (una sola vez) al cliente que Telemet ya tenía: su año sin cargo, con las fechas claras (decisión del 04/12). */
export async function avisarAnioSinCargo(ctx: Contexto, c: FilaCliente): Promise<void> {
  if (c.aviso_gratis_en || !c.gratis_hasta || c.prueba) return
  const { gratisExistentes } = await leerParametro(ctx.db, 'comercial')
  await enviarAlCliente(ctx, c.mail, {
    asunto: 'Centinela: tus equipos siguen sin cargo por un año',
    titulo: 'Un año sin cargo para tus equipos',
    texto: `Gracias por usar Centinela desde antes. Los equipos que ya tenés vinculados siguen funcionando sin cargo desde el ${formatearFecha(gratisExistentes.desde)} hasta el ${formatearFecha(c.gratis_hasta)}. Para que sigan avisando después, suscribilos desde Mi suscripción (sin envío: son los que ya tenés); te lo vamos a recordar antes. Si sumás equipos nuevos, esos se pagan con la suscripción anual.`,
    boton: { texto: 'Abrir Centinela', ruta: '/' },
  })
  await ctx.db.query('UPDATE clientes SET aviso_gratis_en = now() WHERE id = $1 AND aviso_gratis_en IS NULL', [c.id])
}

/** Los términos vigentes que el cliente todavía no aceptó (la ventana estándar de D9), o null si está al día. */
export async function terminosPendientes(ctx: Contexto, c: Pick<FilaCliente, 'terminos_version'>): Promise<string | null> {
  const { version } = await leerParametro(ctx.db, 'legales')
  return version && version <= hoyBsAs() && c.terminos_version !== version ? version : null
}

export async function aceptarTerminos(ctx: Contexto, c: FilaCliente, version: string, ip: string | null): Promise<void> {
  const vigente = (await leerParametro(ctx.db, 'legales')).version
  if (version !== vigente) throw new AppError(409, 'Hay una versión más nueva de los términos: recargá la página.', 'terminos_viejos')
  if (c.terminos_version === version) return
  await ctx.db.query('UPDATE clientes SET terminos_version = $2, terminos_aceptados_en = now(), terminos_ip = $3 WHERE id = $1', [c.id, version, ip])
  await registrarBitacora(ctx.db, { accion: 'terminos_aceptados', entidad: 'cliente', entidadId: c.id, detalle: { version }, ip })
}

/** Lista de clientes vivos (para las tareas). */
export async function clientesVivos(ctx: Contexto): Promise<FilaCliente[]> {
  return filas<FilaCliente>(ctx.db, 'SELECT * FROM clientes WHERE eliminado_en IS NULL')
}
