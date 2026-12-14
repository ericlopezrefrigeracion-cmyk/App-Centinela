// Licencias: el emparejamiento del pago con el equipo físico (decisión 7 del 08/12/2026).
//
//   1. Cada equipo pagado genera una licencia con un código único al azar (no adivinable: nunca correlativo, la nota
//      del 04/12 sobre el código impreso). 27 caracteres de un alfabeto de 30 sin letras que se confundan (sin 0/O,
//      1/I/L, U) = 132 bits (al menos 128, como pide docs/pedido-telemet.md para el QR).
//   2. Al despachar, Eric carga en la licencia el número de serie del equipo que sale en la caja.
//   3. La licencia pasa a "activa" cuando ese equipo aparece en la cuenta del cliente. Hoy: Eric la marca a mano en la
//      ficha. Con los endpoints de Telemet: el aviso firmado `equipo.vinculado` (docs/pedido-telemet.md, 3.3) llama a
//      equipoVinculado() con la serie y el usuario, y la activa sola. Ese aviso todavía no existe: no hay ninguna
//      llamada a Telemet acá, solo el punto de entrada listo.
import { randomInt } from 'node:crypto'
import type { Contexto } from '../contexto'
import { registrarBitacora } from '../lib/bitacora'
import { una, type Consultor } from '../lib/db'

/** Sin 0/O, 1/I/L ni U: se leen sin confusión en una etiqueta y por teléfono. */
export const ALFABETO_LICENCIA = '23456789ABCDEFGHJKMNPQRSTVWXYZ'
export const LARGO_LICENCIA = 27

/** Bits de un código (para el test: tiene que ser al menos 128). */
export const bitsLicencia = () => LARGO_LICENCIA * Math.log2(ALFABETO_LICENCIA.length)

/** Un código nuevo, con el generador seguro de Node. Se muestra en grupos de 4 para leerlo ("ABCD-EFGH-…"). */
export function codigoLicencia(): string {
  let c = ''
  for (let i = 0; i < LARGO_LICENCIA; i++) c += ALFABETO_LICENCIA[randomInt(ALFABETO_LICENCIA.length)]
  return c
}

export const codigoParaMostrar = (c: string) => c.match(/.{1,4}/g)!.join('-')

/** Normaliza una serie escrita a mano (mayúsculas, sin espacios). */
export const serieNormalizada = (s: string) => s.trim().toUpperCase().replace(/\s+/g, '')

/**
 * Si la serie de una licencia es la de este equipo. Al despachar, Eric escribe el código de la etiqueta (8 hex, el
 * chip); Telemet identifica al equipo por su UUID y trae el código aparte. Vale cualquiera de los dos (y el UUID, para
 * los equipos de antes suscriptos sin envío, que se guardan con su id).
 */
export function esDeEquipo(serie: string | null | undefined, e: { id: string; codigo?: string | null }): boolean {
  if (!serie) return false
  const s = serieNormalizada(serie)
  return s === serieNormalizada(e.id) || (!!e.codigo && s === serieNormalizada(e.codigo))
}

export interface FilaLicencia {
  id: string; pedido_id: string; cliente_id: string; codigo: string; serie: string | null
  estado: 'por_despachar' | 'despachada' | 'activa' | 'baja'; activada_en: Date | null; activada_por: 'manual' | 'telemet' | null
  telemet_equipo_id: string | null; baja_en: Date | null; creado_en: Date
}

/**
 * Crea las licencias de un pedido pagado (una por equipo). Idempotente: si ya están, no crea más. Con equipos que el
 * cliente ya tenía (pedido sin envío), nacen activas con la serie de cada uno: no hay nada que despachar.
 */
export async function crearLicencias(db: Consultor, pedido: { id: string; cliente_id: string; cantidad: number; equipos_existentes?: string[] | null }): Promise<number> {
  const ya = Number((await una<{ n: string }>(db, 'SELECT count(*) AS n FROM licencias WHERE pedido_id = $1', [pedido.id]))?.n ?? 0)
  let creadas = 0
  for (let i = ya; i < pedido.cantidad; i++) {
    const serie = pedido.equipos_existentes?.[i]
    if (serie) {
      await db.query("INSERT INTO licencias (pedido_id, cliente_id, codigo, serie, estado, activada_en, activada_por) VALUES ($1, $2, $3, $4, 'activa', now(), 'existente')",
        [pedido.id, pedido.cliente_id, codigoLicencia(), serieNormalizada(serie)])
    } else {
      await db.query('INSERT INTO licencias (pedido_id, cliente_id, codigo) VALUES ($1, $2, $3)', [pedido.id, pedido.cliente_id, codigoLicencia()])
    }
    creadas++
  }
  return creadas
}

/**
 * Punto de integración con Telemet: un equipo quedó vinculado a una cuenta (aviso `equipo.vinculado`, cuando exista).
 * Activa la licencia despachada de esa serie si es del mismo cliente (por mail, o por el id de Telemet). Devuelve qué
 * pasó; nunca activa la licencia de otro cliente: eso queda en la bitácora para que Eric lo mire.
 */
export async function equipoVinculado(ctx: Contexto, d: { serie: string; mail: string | null; telemetUsuarioId: string | null; telemetEquipoId: string | null }):
  Promise<'activada' | 'ya_activa' | 'sin_licencia' | 'otro_cliente'> {
  const serie = serieNormalizada(d.serie)
  const l = await una<FilaLicencia & { mail: string; telemet_usuario_id: string | null }>(ctx.db,
    `SELECT l.*, c.mail, c.telemet_usuario_id FROM licencias l JOIN clientes c ON c.id = l.cliente_id
     WHERE l.serie = $1 AND l.estado <> 'baja'`, [serie])
  if (!l) return 'sin_licencia'
  const mismo = (d.mail && d.mail.toLowerCase() === l.mail) || (d.telemetUsuarioId && d.telemetUsuarioId === l.telemet_usuario_id)
  if (!mismo) {
    await registrarBitacora(ctx.db, { accion: 'licencia_vinculada_a_otro', entidad: 'licencia', entidadId: l.id, detalle: { serie, mail: d.mail } })
    return 'otro_cliente'
  }
  if (l.estado === 'activa') return 'ya_activa'
  await ctx.db.query("UPDATE licencias SET estado = 'activa', activada_en = now(), activada_por = 'telemet', telemet_equipo_id = $2 WHERE id = $1", [l.id, d.telemetEquipoId])
  await registrarBitacora(ctx.db, { accion: 'licencia_activada', entidad: 'licencia', entidadId: l.id, detalle: { serie, por: 'telemet' } })
  return 'activada'
}
