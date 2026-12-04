// Corre las migraciones pendientes (el deploy lo llama ANTES de reemplazar la API: ESTANDARES.md B5).
//   docker compose run --rm --no-deps api node dist/migrar.js
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crearDb, migrar } from './lib/db'

const db = crearDb(process.env.DATABASE_URL ?? '', 1)
const carpeta = process.env.CARPETA_MIGRACIONES ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'migraciones')
try {
  const nuevas = await migrar(db, carpeta)
  console.log(nuevas.length ? `Migraciones aplicadas: ${nuevas.join(', ')}` : 'Base al día')
} finally {
  await db.end()
}
