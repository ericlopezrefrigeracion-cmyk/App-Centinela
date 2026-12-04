// Imprime la API key de Resend en uso (la de Integraciones o, si no, la del .env) para los avisos del monitor y del
// backup. Solo la usa el deploy, que la guarda en /opt/scripts/centinela-resend.env (600) sin mostrarla.
import { crearCifrador } from './lib/cifrado'
import { crearDb } from './lib/db'
import { leerSecreto, SECRETOS } from './lib/parametros'

const db = crearDb(process.env.DATABASE_URL ?? '', 1)
try {
  const k = await leerSecreto(db, crearCifrador(process.env.MASTER_KEY ?? ''), SECRETOS.resendApiKey).catch(() => null)
  const clave = k ?? process.env.RESEND_API_KEY ?? ''
  if (clave) process.stdout.write(clave)
} finally {
  await db.end()
}
