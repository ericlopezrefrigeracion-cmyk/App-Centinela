// Datos de entrada, idempotente (corre en cada deploy después de las migraciones; si falla, el deploy falla):
// el superadmin (sin contraseña: entra la primera vez con "Olvidé mi contraseña") y los parámetros que falten.
import { crearDb } from './lib/db'
import { guardarParametro, PARAMETROS_INICIALES, type ClaveParametro } from './lib/parametros'

const db = crearDb(process.env.DATABASE_URL ?? '', 1)
try {
  const email = (process.env.EMAIL_SUPERADMIN ?? 'ericlopezrefrigeracion@gmail.com').trim().toLowerCase()
  await db.query("INSERT INTO usuarios (email, nombre, rol) VALUES ($1, 'Eric', 'superadmin') ON CONFLICT (email) DO NOTHING", [email])
  for (const clave of Object.keys(PARAMETROS_INICIALES) as ClaveParametro[]) {
    const hay = await db.query('SELECT 1 FROM parametros WHERE clave = $1', [clave])
    if (!hay.rowCount) await guardarParametro(db, clave, PARAMETROS_INICIALES[clave])
  }
  console.log('Seed OK')
} finally {
  await db.end()
}
