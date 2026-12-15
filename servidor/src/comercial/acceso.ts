// El resumen de la suscripción que muestra la app arriba de todo (decisiones de Eric del 08/12/2026). El corte es por
// equipo (comercial/vigencia.ts) y lo aplica el proxy (rutas/proxyTelemet.ts): acá solo se arma el aviso para la
// pantalla. Lo decide el servidor, nunca el navegador:
//   - cuenta suspendida por el superadmin;
//   - equipos vencidos (con el botón para pagar);
//   - cobros rechazados todavía en gracia, con la fecha del corte y los equipos que se cortan.
// Los períodos con la cuenta suspendida salen del registro de cambios de acceso (cambios_telemet).
import type { Contexto } from '../contexto'
import { filas } from '../lib/db'
import { isoDeInstante } from '../lib/fecha'
import type { FilaCliente } from './clientes'
import { idEquipo, vigencias, type MotivoVigencia } from './vigencia'
import { equiposParaSuscribir } from './pedidos'
import { esDeEquipo } from './licencias'
import { leerParametro } from '../lib/parametros'
import { hoyBsAs, sumarDiasFecha } from '../lib/fecha'

export interface Intervalo { desde: string; hasta: string | null }

/** Los períodos con el acceso cortado, de un registro de cambios ordenado por fecha. Pura (se testea sola). */
export function intervalosCortados(cambios: { estado: 'activo' | 'suspendido'; en: Date }[]): Intervalo[] {
  const out: Intervalo[] = []
  let abierto: Date | null = null
  for (const c of [...cambios].sort((a, b) => a.en.getTime() - b.en.getTime())) {
    if (c.estado === 'suspendido' && !abierto) abierto = c.en
    else if (c.estado === 'activo' && abierto) { out.push({ desde: isoDeInstante(abierto), hasta: isoDeInstante(c.en) }); abierto = null }
  }
  if (abierto) out.push({ desde: isoDeInstante(abierto), hasta: null })
  return out
}

export interface ResumenAcceso {
  suspendida: boolean
  /**
   * Los equipos de la cuenta que no están vigentes (no se ven sus datos ni salen sus avisos): vencidos, de baja o
   * suspendidos aparte por el superadmin (motivo 'equipo_suspendido').
   */
  vencidos: { id: string; nombre: string | null; motivo: MotivoVigencia }[]
  /** Cobros rechazados en gracia: la fecha del corte y los equipos que se cortarían. */
  porCortar: { corteEl: string; equipos: string[] }[]
  /** El fin del año sin cargo, si está cerca y hay equipos de antes sin suscribir ("AAAA-MM-DD"). */
  finSinCargo: { fecha: string; equipos: string[] } | null
}

export async function resumenAcceso(ctx: Contexto, c: FilaCliente): Promise<ResumenAcceso> {
  const [licencias, gracias] = await Promise.all([
    filas<{ serie: string; suscripcion_id: string }>(ctx.db, "SELECT serie, suscripcion_id FROM licencias WHERE cliente_id = $1 AND estado <> 'baja' AND serie IS NOT NULL ORDER BY serie", [c.id]),
    filas<{ id: string; gracia_hasta: Date }>(ctx.db, "SELECT id, gracia_hasta FROM suscripciones WHERE cliente_id = $1 AND estado = 'pago_rechazado' AND gracia_hasta IS NOT NULL ORDER BY gracia_hasta", [c.id]),
  ])
  // Los equipos que vio la última vez en Telemet, más los que compró y todavía no aparecen ahí.
  const equipos = [...c.equipos_telemet.map(e => ({ id: e.id, nombre: e.nombre, rol: e.rol ?? null, codigo: e.codigo ?? null }))]
  for (const l of licencias) if (!equipos.some(e => esDeEquipo(l.serie, e))) equipos.push({ id: l.serie, nombre: null, rol: null, codigo: null })
  const v = await vigencias(ctx, c, equipos.map(e => ({ id: e.id, rol: e.rol, codigo: e.codigo })))
  const nombre = (serie: string) => equipos.find(e => esDeEquipo(serie, e))?.nombre ?? serie
  return {
    suspendida: !!c.suspendido_en,
    vencidos: equipos.flatMap(e => {
      const vi = v.get(idEquipo(e.id))
      return vi && !vi.vigente && vi.motivo !== 'suspendida' ? [{ id: e.id, nombre: e.nombre, motivo: vi.motivo }] : []
    }),
    finSinCargo: await finSinCargo(ctx, c),
    porCortar: gracias.map(g => ({ corteEl: isoDeInstante(g.gracia_hasta), equipos: licencias.filter(l => l.suscripcion_id === g.id).map(l => nombre(l.serie)) })),
  }
}

async function finSinCargo(ctx: Contexto, c: FilaCliente): Promise<ResumenAcceso['finSinCargo']> {
  if (!c.gratis_hasta) return null
  const { avisosFinSinCargo } = await leerParametro(ctx.db, 'comercial')
  const hoy = hoyBsAs()
  if (c.gratis_hasta <= hoy || c.gratis_hasta > sumarDiasFecha(hoy, Math.max(...avisosFinSinCargo))) return null
  const equipos = await equiposParaSuscribir(ctx, c)
  return equipos.length ? { fecha: c.gratis_hasta, equipos: equipos.map(e => e.nombre ?? e.id) } : null
}
