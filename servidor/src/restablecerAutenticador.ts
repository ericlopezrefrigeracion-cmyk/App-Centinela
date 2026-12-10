// Restablecer el Google Authenticator del superadmin (perdió el celular), ESTANDARES.md D1. Auditado. Lo mismo que
// el panel (Bitácora → Restablecer el autenticador), para cuando no se puede entrar:
//   docker compose run --rm --no-deps api node dist/restablecerAutenticador.js <email>
import { restablecerAutenticador } from './auth/autenticador'
import { crearDb } from './lib/db'

const email = (process.argv[2] ?? '').trim().toLowerCase()
if (!email) { console.error('Uso: node dist/restablecerAutenticador.js <email>'); process.exit(1) }
const db = crearDb(process.env.DATABASE_URL ?? '', 1)
try {
  const r = await db.query<{ id: string }>('SELECT id FROM usuarios WHERE email = $1', [email])
  const id = r.rows[0]?.id
  if (!id) { console.error('No existe ese usuario'); process.exitCode = 1 } else {
    await restablecerAutenticador(db, { usuarioId: id, porUsuarioId: null, origen: 'consola' })
    console.log('Autenticador restablecido: entrar con "Olvidé mi contraseña" y escanear el QR nuevo.')
  }
} finally {
  await db.end()
}
