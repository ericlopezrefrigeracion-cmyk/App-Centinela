// Landing /martin: quien escribe la dirección a mano cuenta como el canal del personaje; con utm o gclid manda la URL;
// quien viene de otro sitio sin parámetros queda orgánico. Y el HTML cumple lo de "Lo que nunca se dice".
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { urlParaAtribucion } from '../src/landing/atribucionLanding'

describe('atribución de la landing', () => {
  it('sin parámetros y sin sitio de referencia: canal martin escrito a mano', () => {
    const u = new URL(urlParaAtribucion('https://clientes.telemet.com.ar/martin', ''))
    expect([u.searchParams.get('utm_source'), u.searchParams.get('utm_medium'), u.searchParams.get('utm_campaign')]).toEqual(['martin', 'social', 'martin'])
  })
  it('con los utm de la bio manda la URL tal cual', () => {
    const url = 'https://clientes.telemet.com.ar/martin?utm_source=instagram&utm_medium=social&utm_campaign=martin'
    expect(urlParaAtribucion(url, 'https://l.instagram.com/')).toBe(url)
  })
  it('desde un buscador sin parámetros: sin atribución inventada', () => {
    expect(urlParaAtribucion('https://clientes.telemet.com.ar/martin', 'https://www.google.com/')).toBe('https://clientes.telemet.com.ar/martin')
  })
  it('una navegación dentro del mismo sitio no cuenta como externa', () => {
    expect(new URL(urlParaAtribucion('https://clientes.telemet.com.ar/martin', 'https://clientes.telemet.com.ar/login')).searchParams.get('utm_source')).toBe('martin')
  })
})

describe('contenido de la landing', () => {
  const html = readFileSync(join(import.meta.dirname, '..', 'martin', 'index.html'), 'utf8')
  const texto = html.replace(/<[^>]+>/g, ' ').toLowerCase()
  it('botón principal "Registrate" hacia /registro, canonical absoluto y la declaración de IA', () => {
    expect(html).toContain('<a class="boton" href="/registro" data-registro>Registrate</a>')
    expect(html).toContain('<link rel="canonical" href="https://clientes.telemet.com.ar/martin">')
    expect(texto).toContain('personaje creado con ia por centinela')
  })
  it('FAQ honestas: WiFi y luz, avisa si se corta, no certifica normas', () => {
    expect(texto).toContain('necesita wifi y electricidad')
    expect(texto).toContain('dejó de reportar')
    expect(texto).toContain('no certifica ninguna norma')
  })
  it('nunca: precio, "cumple con", ANMAT ni porcentajes; y no promete evitar la pérdida', () => {
    expect(texto).not.toMatch(/\$\s?\d|precio|cuesta|anmat|cumple con|\d+\s?%/)
    expect(texto).toContain('no la evita: te avisa al instante')
  })
})
