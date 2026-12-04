// Restablecer el Google Authenticator del superadmin (perdió el celular), ESTANDARES.md D1. Auditado.
//   docker compose run --rm --no-deps api node dist/restablecerAutenticador.js <email>
import { registrarBitacora } from './lib/bitacora'
import { crearDb } from './lib/db'

const email = (process.argv[2] ?? '').trim().toLowerCase()
if (!email) { console.error('Uso: node dist/restablecerAutenticador.js <email>'); process.exit(1) }
const db = crearDb(process.env.DATABASE_URL ?? '', 1)
try {
  const r = await db.query<{ id: string }>('UPDATE usuarios SET totp_secreto_cifrado = NULL, totp_activo_en = NULL, totp_ultimo_paso = NULL WHERE email = $1 RETURNING id', [email])
  const id = r.rows[0]?.id
  if (!id) { console.error('No existe ese usuario'); process.exitCode = 1 } else {
    await db.query('UPDATE sesiones SET revocada_en = now() WHERE usuario_id = $1 AND revocada_en IS NULL', [id])
    await registrarBitacora(db, { usuarioId: id, accion: 'autenticador_restablecido', entidad: 'usuario', entidadId: id, detalle: { por: 'consola' } })
    console.log('Autenticador restablecido: en el próximo ingreso vuelve a ver el QR.')
  }
} finally {
  await db.end()
}
