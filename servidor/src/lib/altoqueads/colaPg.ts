// La cola del cliente AltoqueAds sobre Postgres (tabla altoqueads_cola, la misma de cola.sql de la plantilla).
import type { Consultor } from '../db'
import type { Cola, Destino, EstadoFila, FilaCola } from './cola'

export function crearColaPg(db: Consultor, ahoraMs: () => number): Cola {
  return {
    async agregar(nuevas) {
      for (const f of nuevas) {
        await db.query(
          'INSERT INTO altoqueads_cola (id, destino, datos, proximo_ms, creado_ms) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING',
          [f.id, f.destino, JSON.stringify(f.datos), f.proximoMs, ahoraMs()],
        )
      }
    },
    async pendientes(destino, ahora, limite) {
      const r = await db.query<{ id: string; destino: string; datos: unknown; intentos: number; proximo_ms: string; estado: string; error: string | null }>(
        "SELECT id, destino, datos, intentos, proximo_ms, estado, error FROM altoqueads_cola WHERE destino = $1 AND estado = 'pendiente' AND proximo_ms <= $2 ORDER BY creado_ms LIMIT $3",
        [destino, ahora, limite],
      )
      return r.rows.map((f): FilaCola => ({ id: f.id, destino: f.destino as Destino, datos: f.datos, intentos: f.intentos, proximoMs: Number(f.proximo_ms), estado: f.estado as EstadoFila, error: f.error }))
    },
    async marcar(id, c) {
      await db.query(
        'UPDATE altoqueads_cola SET estado = $2, intentos = COALESCE($3, intentos), proximo_ms = COALESCE($4, proximo_ms), error = CASE WHEN $5 THEN $6 ELSE error END WHERE id = $1',
        [id, c.estado, c.intentos ?? null, c.proximoMs ?? null, c.error !== undefined, c.error ?? null],
      )
    },
  }
}

/** Borra lo enviado hace más de `dias` días (una vez por día). */
export async function limpiarColaPg(db: Consultor, ahoraMs: number, dias = 30): Promise<void> {
  await db.query("DELETE FROM altoqueads_cola WHERE estado = 'enviado' AND creado_ms < $1", [ahoraMs - dias * 86_400_000])
}
