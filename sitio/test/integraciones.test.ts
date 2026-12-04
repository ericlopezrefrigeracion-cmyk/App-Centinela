// Integraciones sin botones de Probar ni Conectar (ESTANDARES.md D4, 04/12/2026): cada clave se verifica al guardarla
// y la casilla se conecta sola. Solo puede aparecer "Reintentar" en la casilla, y únicamente cuando quedó con error.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const codigo = readFileSync(join(import.meta.dirname, '..', 'src', 'paginas', 'Integraciones.tsx'), 'utf8')

describe('Integraciones', () => {
  it('no llama a rutas de probar ni de conectar', () => {
    expect(codigo).not.toMatch(/\/probar'/)
    expect(codigo).not.toMatch(/casilla\/conectar/)
    expect(codigo).not.toMatch(/>\s*(Probar|Conectar|Mandar un email de prueba)\s*</)
  })

  it('no deja cargar a mano el secreto del webhook', () => {
    expect(codigo).not.toMatch(/clave="resend_webhook_secret"/)
  })

  it('Reintentar solo aparece con la casilla en error, y los botones se deshabilitan durante el pedido', () => {
    expect(codigo).toMatch(/casilla\.estado === 'error'\s*\n?\s*\?\s*<button[^>]*disabled=\{ocupado\}/)
    expect(codigo).toMatch(/disabled=\{ocupado \|\| valor\.trim\(\)\.length < 8\}/)
  })
})
