// Landing /martin: quien escribe la dirección a mano cuenta como el canal del personaje; con utm o gclid manda la URL;
// quien viene de otro sitio sin parámetros queda orgánico. Y el HTML cumple lo de "Lo que nunca se dice".
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { urlParaAtribucion } from '../src/landing/atribucionLanding'
import { aplicarLema } from '../../servidor/src/lib/lema'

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
  it('el lema (pedido del 04/12/2026) en el título, la descripción, el og:title, el hero y el cierre; el mensaje viejo ya no', () => {
    expect(html).toContain('<title>{{#lema}}{{lema}} {{/lema}}Centinela, monitoreo de temperatura de cámaras y heladeras</title>')
    expect(html).toContain('<meta name="description" content="{{#lema}}{{lema}} {{/lema}}Centinela mide')
    expect(html).toContain('<meta property="og:title" content="Centinela{{#lema}}: {{lema}}{{/lema}}">')
    expect(html).toContain('<h1>{{#lema}}{{lema}}{{/lema}}{{^lema}}')
    expect(html).toContain('{{#lema}}<h2>{{lema}}</h2>')
    expect(texto).not.toContain('si tu cámara se sale de temperatura, te enterás al instante')
    // Lo que promete no cambia: minuto a minuto, aviso al instante e historial.
    expect(texto).toContain('minuto a minuto')
    expect(texto).toContain('te avisa al instante')
    expect(texto).toContain('historial')
  })
  it('la copia estática (sin lema) no deja ninguna marca a la vista', () => {
    expect(aplicarLema(html, '')).not.toContain('{{')
    expect(aplicarLema(html, '')).toContain('<title>Centinela, monitoreo de temperatura de cámaras y heladeras</title>')
    expect(aplicarLema(html, 'La tranquilidad de saber.')).toContain('<h1>La tranquilidad de saber.</h1>')
  })
  it('nunca: precio, "cumple con", ANMAT ni porcentajes; y no promete evitar la pérdida', () => {
    expect(texto).not.toMatch(/\$\s?\d|precio|cuesta|anmat|cumple con|\d+\s?%/)
    expect(texto).toContain('no la evita: te avisa al instante')
  })
})
