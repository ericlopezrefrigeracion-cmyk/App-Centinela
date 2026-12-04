// Acceso a Postgres con node-postgres (sin ORM: la base es chica y el VPS tiene 512 MB). Cada conexión arranca en
// UTC (ESTANDARES.md E7) y todos los instantes son timestamptz.
import pg from 'pg'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export type Db = pg.Pool
export type Tx = pg.PoolClient
export type Consultor = Pick<pg.Pool, 'query'>

export function crearDb(url: string, max = 5): Db {
  return new pg.Pool({ connectionString: url, max, options: '-c timezone=UTC' })
}

/** Una fila (o null). */
export async function una<T extends pg.QueryResultRow>(db: Consultor, sql: string, params: unknown[] = []): Promise<T | null> {
  const r = await db.query<T>(sql, params)
  return r.rows[0] ?? null
}

export async function filas<T extends pg.QueryResultRow>(db: Consultor, sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows
}

/** Corre fn en una transacción. */
export async function transaccion<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const c = await db.connect()
  try {
    await c.query('BEGIN')
    const r = await fn(c)
    await c.query('COMMIT')
    return r
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    c.release()
  }
}

/**
 * Migraciones: los .sql de la carpeta, en orden, una sola vez cada uno y cada uno en su transacción. Las corre el
 * deploy ANTES de reemplazar la API (ESTANDARES.md B5): si una falla, el deploy se corta y sigue la versión anterior.
 */
export async function migrar(db: Db, carpeta: string): Promise<string[]> {
  await db.query('CREATE TABLE IF NOT EXISTS migraciones (nombre text PRIMARY KEY, aplicada_en timestamptz NOT NULL DEFAULT now())')
  const hechas = new Set((await filas<{ nombre: string }>(db, 'SELECT nombre FROM migraciones')).map(f => f.nombre))
  const nuevas: string[] = []
  for (const archivo of readdirSync(carpeta).filter(a => a.endsWith('.sql')).sort()) {
    if (hechas.has(archivo)) continue
    const sql = readFileSync(join(carpeta, archivo), 'utf8')
    await transaccion(db, async tx => {
      await tx.query(sql)
      await tx.query('INSERT INTO migraciones (nombre) VALUES ($1)', [archivo])
    })
    nuevas.push(archivo)
  }
  return nuevas
}
