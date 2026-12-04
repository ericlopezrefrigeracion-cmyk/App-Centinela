// Configuración → Códigos de verificación: los dominios se escriben separados por coma, espacio o punto y coma.
import { describe, expect, it } from 'vitest'
import { dominiosDeTexto } from '../src/paginas/Configuracion'

describe('dominiosDeTexto', () => {
  it('separa, pasa a minúsculas y descarta vacíos', () => {
    expect(dominiosDeTexto('Instagram.com, mail.instagram.com;;  meta.com ')).toEqual(['instagram.com', 'mail.instagram.com', 'meta.com'])
    expect(dominiosDeTexto('  ')).toEqual([])
  })
})
