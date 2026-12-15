// La vigencia de cada equipo (decisiones de Eric del 08/12/2026: el corte es por equipo, porque el pago es por equipo).
// Cada equipo tiene sus períodos pagos, su vencimiento y su estado:
//   - Con licencia (lo compró por la página de la suscripción y Eric cargó su serie al despacharlo): sus períodos son
//     los cobros sin devolver de su suscripción (una por equipo desde el 15/12/2026). Con la suscripción activa o con
//     un cobro rechazado todavía en gracia, el último período sigue abierto (el cobro siguiente puede llegar unas horas
//     después). Cortado por falta de pago o dado de baja: solo los períodos cobrados. Suspendido aparte por el
//     superadmin: no vigente mientras dure (los demás equipos siguen igual).
//   - Sin licencia (lo tenía antes de Centinela): visible si su cliente tiene el año sin cargo vigente (todo lo de antes
//     de esa fecha). Compartido por otro (rol "compartido"), sin licencia: se ve (el que paga es el dueño, y hoy Telemet
//     no dice quién es; docs/superadmin-decisiones.md).
//   - Cuenta suspendida por el superadmin: ningún equipo; y lo que llegó mientras estuvo suspendida queda oculto.
// Del equipo no vigente no se ven datos ni salen avisos; al volver a pagar se ven solo los datos de los períodos pagos.
// Lo aplica el proxy de solo lectura hacia Telemet (rutas/proxyTelemet.ts) y el punto único de avisos.
import type { Contexto } from '../contexto'
import { filas, una } from '../lib/db'
import { ahora, inicioDelDiaBsAs, sumarDiasFecha } from '../lib/fecha'
import type { FilaCliente } from './clientes'
import { intervalosCortados } from './acceso'
import { esDeEquipo, serieNormalizada } from './licencias'

/** Un período en milisegundos, [desde, hasta). */
export interface Periodo { desde: number; hasta: number }

export type MotivoVigencia = 'pagado' | 'gracia' | 'sin_cargo' | 'compartido' | 'vencido' | 'baja' | 'sin_suscripcion' | 'suspendida' | 'equipo_suspendido'

export interface VigenciaEquipo {
  vigente: boolean
  motivo: MotivoVigencia
  /** Los períodos en que se ven sus datos (ya sin los de la cuenta suspendida). */
  periodos: Periodo[]
  suscripcionId: string | null
}

export interface DatosLicencia {
  suscripcionId: string
  suscripcionEstado: string
  /** Suspendido aparte por el superadmin (solo este equipo). */
  suspendida?: boolean
  /** Fechas de calendario "AAAA-MM-DD" de los cobros sin devolver. */
  cobros: { desde: string; hasta: string }[]
  /** Un equipo que el cliente ya tenía, suscripto sin envío: además se ve todo lo de su año sin cargo. */
  sinEnvio?: boolean
}

/** Resta los intervalos ocultos a una lista de períodos. */
export function restar(periodos: Periodo[], ocultos: Periodo[]): Periodo[] {
  let out = periodos
  for (const o of ocultos) {
    out = out.flatMap(p => {
      if (o.hasta <= p.desde || o.desde >= p.hasta) return [p]
      const partes: Periodo[] = []
      if (o.desde > p.desde) partes.push({ desde: p.desde, hasta: o.desde })
      if (o.hasta < p.hasta) partes.push({ desde: o.hasta, hasta: p.hasta })
      return partes
    })
  }
  return out
}

/** La vigencia de un equipo. Pura: los tests le pasan todo. */
export function vigenciaDeEquipo(d: {
  licencia: DatosLicencia | null
  gratisHasta: string | null
  rol: string | null
  suspendida: boolean
  /** Los períodos con la cuenta suspendida (se ocultan). */
  ocultosCuenta: Periodo[]
  ahoraMs: number
}): VigenciaEquipo {
  let periodos: Periodo[]
  let motivo: MotivoVigencia
  const suscripcionId = d.licencia?.suscripcionId ?? null
  if (d.licencia) {
    periodos = d.licencia.cobros
      .map(c => ({ desde: inicioDelDiaBsAs(c.desde).getTime(), hasta: inicioDelDiaBsAs(sumarDiasFecha(c.hasta, 1)).getTime() }))
      .sort((a, b) => a.desde - b.desde)
    const abierta = ['activa', 'pago_rechazado', 'suspendida'].includes(d.licencia.suscripcionEstado)
    if (abierta && periodos.length) periodos[periodos.length - 1] = { ...periodos[periodos.length - 1]!, hasta: Infinity }
    // Equipo de antes suscripto sin envío: su año sin cargo (y lo anterior) sigue a la vista y vigente hasta que empieza
    // el período pago.
    if (d.licencia.sinEnvio && d.gratisHasta) periodos.unshift({ desde: -Infinity, hasta: inicioDelDiaBsAs(d.gratisHasta).getTime() })
    // Cortado por falta de pago: no vigente aunque un período cobrado llegue hasta hoy (lo que manda es el corte).
    const enCurso = d.licencia.suscripcionEstado !== 'cortada' && periodos.some(p => d.ahoraMs >= p.desde && d.ahoraMs < p.hasta)
    motivo = !enCurso ? (['cancelada', 'abandonada'].includes(d.licencia.suscripcionEstado) ? 'baja' : 'vencido')
      : d.licencia.suspendida ? 'equipo_suspendido'
        : d.licencia.suscripcionEstado === 'pago_rechazado' ? 'gracia' : 'pagado'
  } else if (d.gratisHasta) {
    periodos = [{ desde: -Infinity, hasta: inicioDelDiaBsAs(d.gratisHasta).getTime() }]
    motivo = d.ahoraMs < periodos[0]!.hasta ? 'sin_cargo' : 'vencido'
  } else if (d.rol === 'compartido') {
    periodos = [{ desde: -Infinity, hasta: Infinity }]
    motivo = 'compartido'
  } else {
    periodos = []
    motivo = 'sin_suscripcion'
  }
  periodos = restar(periodos, d.ocultosCuenta)
  if (d.suspendida) return { vigente: false, motivo: 'suspendida', periodos, suscripcionId }
  const vigente = ['pagado', 'gracia', 'sin_cargo', 'compartido'].includes(motivo)
  return { vigente, motivo, periodos, suscripcionId }
}

/**
 * Milisegundos de una fecha de Telemet. Sin zona ("2026-03-30 14:00:00", como manda el historial, o "2026-03-30") es
 * hora de Buenos Aires (UTC−3 todo el año). NaN si no se entiende.
 */
export function msDeFechaTelemet(fecha: string): number {
  const f = fecha.trim()
  const m = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?$/.exec(f)
  if (m) return Date.parse(`${m[1]}T${m[2] ?? '00:00:00'}-03:00`)
  return Date.parse(f)
}

/** Si un instante cae en alguno de los períodos visibles. Sin fecha legible, no se muestra. */
export function fechaVisible(fecha: unknown, periodos: Periodo[]): boolean {
  if (typeof fecha !== 'string') return false
  const t = msDeFechaTelemet(fecha)
  return Number.isFinite(t) && periodos.some(p => t >= p.desde && t < p.hasta)
}

/** Si un rango [desde, hasta] entra entero en un período visible (para exportar: el archivo no se puede filtrar). */
export function rangoVisible(desde: string, hasta: string, periodos: Periodo[]): boolean {
  const a = msDeFechaTelemet(desde), b = msDeFechaTelemet(hasta)
  return Number.isFinite(a) && Number.isFinite(b) && periodos.some(p => a >= p.desde && b <= p.hasta)
}

export const idEquipo = (id: unknown) => serieNormalizada(String(id ?? ''))

/**
 * Las vigencias de los equipos que ve un cliente, de una sola vez (las licencias de esos equipos, de cualquier cliente:
 * un equipo compartido sigue la licencia de su dueño). roles: id del equipo → rol, de la lista de Telemet.
 */
export async function vigencias(ctx: Contexto, c: FilaCliente, equiposPedidos: { id: string; rol: string | null; codigo?: string | null }[]): Promise<Map<string, VigenciaEquipo>> {
  // El código de la etiqueta: el que viene con el equipo o, si no (detalle, alertas, avisos), lo último visto de la cuenta.
  const equipos = equiposPedidos.map(e => ({ ...e, codigo: e.codigo ?? c.equipos_telemet.find(x => idEquipo(x.id) === idEquipo(e.id))?.codigo ?? null }))
  const ids = [...new Set(equipos.map(e => idEquipo(e.id)))]
  const claves = [...new Set([...ids, ...equipos.flatMap(e => e.codigo ? [idEquipo(e.codigo)] : [])])]
  const [licencias, cambios] = await Promise.all([
    ids.length ? filas<{ id: string; cliente_id: string; serie: string | null; telemet_equipo_id: string | null; suscripcion_id: string; estado: string; suspendida: boolean; sin_envio: boolean }>(ctx.db,
      `SELECT l.id, l.cliente_id, l.serie, l.telemet_equipo_id, l.suscripcion_id, s.estado, s.suspendida_en IS NOT NULL AS suspendida, p.sin_envio
       FROM licencias l JOIN suscripciones s ON s.id = l.suscripcion_id JOIN pedidos p ON p.id = s.pedido_id
       WHERE l.estado <> 'baja' AND (upper(l.serie) = ANY($1::text[]) OR upper(l.telemet_equipo_id) = ANY($1::text[]))`, [claves]) : Promise.resolve([]),
    filas<{ estado: 'activo' | 'suspendido'; creado_en: Date }>(ctx.db, 'SELECT estado, creado_en FROM cambios_telemet WHERE cliente_id = $1 ORDER BY creado_en', [c.id]),
  ])
  const suscripcionIds = [...new Set(licencias.map(l => l.suscripcion_id))]
  const cobros = suscripcionIds.length ? await filas<{ suscripcion_id: string; periodo_desde: string; periodo_hasta: string }>(ctx.db,
    'SELECT suscripcion_id, periodo_desde, periodo_hasta FROM cobros WHERE suscripcion_id = ANY($1::uuid[]) AND devuelto_en IS NULL', [suscripcionIds]) : []
  const ocultosCuenta = intervalosCortados(cambios.map(x => ({ estado: x.estado, en: x.creado_en })))
    .map(i => ({ desde: Date.parse(i.desde), hasta: i.hasta ? Date.parse(i.hasta) : Infinity }))
  const ahoraMs = ahora().getTime()
  const out = new Map<string, VigenciaEquipo>()
  for (const e of equipos) {
    const id = idEquipo(e.id)
    const l = licencias.find(x => (x.telemet_equipo_id && idEquipo(x.telemet_equipo_id) === id) || esDeEquipo(x.serie, e))
    // Emparejada por el código de la etiqueta: se anota el id de Telemet, así la encuentran también los avisos (que solo
    // traen el id) aunque la cuenta no se haya vuelto a mirar. Solo si la licencia es de este cliente (un código mal
    // cargado no ancla la licencia de otro al equipo equivocado; si Eric corrige la serie, el id se borra y se vuelve a
    // anotar). Si falla, no corta la lectura: se anota la próxima vez.
    if (l && !l.telemet_equipo_id && l.cliente_id === c.id && l.serie && idEquipo(l.serie) !== id) {
      l.telemet_equipo_id = e.id
      await ctx.db.query('UPDATE licencias SET telemet_equipo_id = $2 WHERE id = $1 AND telemet_equipo_id IS NULL', [l.id, e.id])
        .catch(err => ctx.log.warn({ err, licencia: l.id }, 'No se pudo anotar el id de Telemet en la licencia'))
    }
    out.set(id, vigenciaDeEquipo({
      licencia: l ? {
        suscripcionId: l.suscripcion_id, suscripcionEstado: l.estado, suspendida: l.suspendida, sinEnvio: l.sin_envio,
        cobros: cobros.filter(x => x.suscripcion_id === l.suscripcion_id).map(x => ({ desde: x.periodo_desde, hasta: x.periodo_hasta })),
      } : null,
      gratisHasta: c.gratis_hasta, rol: e.rol, suspendida: !!c.suspendido_en, ocultosCuenta, ahoraMs,
    }))
  }
  return out
}

/** La vigencia de un equipo suelto (para los avisos): busca el rol en lo último que se vio de la cuenta. */
export async function vigenciaDe(ctx: Contexto, c: FilaCliente, equipoId: string, rol: string | null = null): Promise<VigenciaEquipo> {
  rol ??= c.equipos_telemet.find(e => idEquipo(e.id) === idEquipo(equipoId))?.rol ?? null
  return (await vigencias(ctx, c, [{ id: equipoId, rol }])).get(idEquipo(equipoId))!
}

/** El cliente dueño de un mail o un id de Telemet (para los avisos). */
export async function clientePorMail(ctx: Contexto, d: { mail?: string | null; telemetUsuarioId?: string | null }): Promise<FilaCliente | null> {
  return una<FilaCliente>(ctx.db,
    'SELECT * FROM clientes WHERE eliminado_en IS NULL AND (mail = $1 OR (telemet_usuario_id IS NOT NULL AND telemet_usuario_id = $2)) LIMIT 1',
    [d.mail?.trim().toLowerCase() ?? '', d.telemetUsuarioId ?? ''])
}
