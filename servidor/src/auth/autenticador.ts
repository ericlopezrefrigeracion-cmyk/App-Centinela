// Restablecer el Google Authenticator de un superadmin (ESTANDARES.md D1, como Al toque): borra la clave del
// autenticador y la contraseña, cierra todas sus sesiones y deja la marca en la bitácora. Vuelve a entrar con
// "Olvidé mi contraseña" (prueba que tiene el email) y escanea un QR nuevo. Una sola función para el panel
// (Bitácora → Restablecer el autenticador) y para la consola (dist/restablecerAutenticador.js).
import { registrarBitacora } from '../lib/bitacora'
import type { Db } from '../lib/db'

export interface Restablecimiento {
  usuarioId: string
  /** Quién lo pidió (el mismo usuario o otro superadmin); null desde la consola. */
  porUsuarioId: string | null
  origen: 'panel' | 'consola'
  ip?: string | null
}

export async function restablecerAutenticador(db: Db, r: Restablecimiento): Promise<void> {
  await db.query('UPDATE usuarios SET totp_secreto_cifrado = NULL, totp_activo_en = NULL, totp_ultimo_paso = NULL, password_hash = NULL WHERE id = $1', [r.usuarioId])
  await db.query('UPDATE sesiones SET revocada_en = now() WHERE usuario_id = $1 AND revocada_en IS NULL', [r.usuarioId])
  await registrarBitacora(db, {
    usuarioId: r.porUsuarioId ?? r.usuarioId, accion: 'autenticador_restablecido', entidad: 'usuario', entidadId: r.usuarioId,
    detalle: { por: r.origen }, ip: r.ip ?? null,
  })
}
