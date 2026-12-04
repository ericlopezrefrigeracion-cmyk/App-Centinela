// Enlace de primera entrada (o para recuperar la contraseña sin email) del superadmin, por consola. Vence en 24 horas
// y sirve una vez; queda en la bitácora. Lo mismo que "Olvidé mi contraseña", para cuando el correo todavía no anda.
//   docker compose run --rm --no-deps -T api node dist/enlace.js [email]
import { registrarBitacora } from './lib/bitacora'
import { crearDb } from './lib/db'
import { desdeAhora } from './lib/fecha'
import { hashToken, tokenAlAzar } from './lib/tokens'

const email = (process.argv[2] ?? process.env.EMAIL_SUPERADMIN ?? '').trim().toLowerCase()
const db = crearDb(process.env.DATABASE_URL ?? '', 1)
try {
  const r = await db.query<{ id: string }>('SELECT id FROM usuarios WHERE email = $1 AND activo', [email])
  const id = r.rows[0]?.id
  if (!id) { console.error('No existe ese usuario'); process.exitCode = 1 } else {
    const token = tokenAlAzar()
    await db.query('INSERT INTO tokens_email (usuario_id, token_hash, expira_en) VALUES ($1, $2, $3)', [id, hashToken(token), desdeAhora({ horas: 24 })])
    await registrarBitacora(db, { usuarioId: id, accion: 'enlace_entrada_por_consola', entidad: 'usuario', entidadId: id })
    console.log(`${process.env.APP_URL ?? 'https://clientes.telemet.com.ar'}/admin/restablecer?token=${token}`)
  }
} finally {
  await db.end()
}
