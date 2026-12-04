// Configuración → Códigos de verificación: los dominios se escriben separados por coma, espacio o punto y coma.
import { describe, expect, it } from 'vitest'
import { dominiosDeTexto, numeroDeTexto } from '../src/paginas/Configuracion'

describe('dominiosDeTexto', () => {
  it('separa, pasa a minúsculas y descarta vacíos', () => {
    expect(dominiosDeTexto('Instagram.com, mail.instagram.com;;  meta.com ')).toEqual(['instagram.com', 'mail.instagram.com', 'meta.com'])
    expect(dominiosDeTexto('  ')).toEqual([])
  })
})


describe('numeroDeTexto (temperaturas de la cuenta de demostración)', () => {
  it('acepta coma o punto y signo menos; vacío o solo el signo no es número', () => {
    expect(numeroDeTexto('-18,5')).toBe(-18.5)
    expect(numeroDeTexto(' 3.5 ')).toBe(3.5)
    expect(numeroDeTexto('')).toBeNaN()
    expect(numeroDeTexto('-')).toBeNaN()
  })
})
