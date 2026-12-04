// Enlaces tocables en el texto de los emails (estándar D5: el mismo archivo en las cuatro casillas).
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { partesConEnlaces } from '../src/lib/enlacesTexto'
import { TextoConEnlaces } from '../src/componentes/TextoConEnlaces'

const enlaces = (t: string) => partesConEnlaces(t).filter(p => p.tipo === 'enlace').map(p => (p.tipo === 'enlace' ? [p.texto, p.href] : []))

describe('partesConEnlaces', () => {
  it('una URL al final de una oración no se lleva el punto', () => {
    expect(partesConEnlaces('Entrá a https://ticketya.lat/entrar.')).toEqual([
      { tipo: 'texto', texto: 'Entrá a ' },
      { tipo: 'enlace', texto: 'https://ticketya.lat/entrar', href: 'https://ticketya.lat/entrar' },
      { tipo: 'texto', texto: '.' },
    ])
    expect(enlaces('¿Viste https://x.com/a? ¡Y https://y.com/b!')).toEqual([['https://x.com/a', 'https://x.com/a'], ['https://y.com/b', 'https://y.com/b']])
  })

  it('entre paréntesis: el que cierra es del texto, salvo que la URL abra el suyo', () => {
    expect(partesConEnlaces('(ver https://x.com/a)')).toEqual([
      { tipo: 'texto', texto: '(ver ' },
      { tipo: 'enlace', texto: 'https://x.com/a', href: 'https://x.com/a' },
      { tipo: 'texto', texto: ')' },
    ])
    expect(enlaces('Mirá https://es.wikipedia.org/wiki/Foo_(bar).')).toEqual([['https://es.wikipedia.org/wiki/Foo_(bar)', 'https://es.wikipedia.org/wiki/Foo_(bar)']])
  })

  it('conserva la query string y el fragmento', () => {
    expect(enlaces('Código: https://accounts.google.com/v?c=1&d=2#x, gracias')).toEqual([['https://accounts.google.com/v?c=1&d=2#x', 'https://accounts.google.com/v?c=1&d=2#x']])
  })

  it('www. abre por https y los emails sueltos son mailto', () => {
    expect(enlaces('Entrá a www.google.com o escribí a Soporte@Ticketya.lat.')).toEqual([
      ['www.google.com', 'https://www.google.com'],
      ['Soporte@Ticketya.lat', 'mailto:Soporte@Ticketya.lat'],
    ])
  })

  it('no arma enlaces de otros protocolos ni de un "https://" vacío', () => {
    expect(enlaces('javascript:alert(1) data:text/html,x https:// y algo@sinpunto')).toEqual([])
  })
})

describe('TextoConEnlaces', () => {
  it('el texto con <script> se ve escapado (nunca se inyecta HTML)', () => {
    const html = renderToStaticMarkup(<TextoConEnlaces texto={'<script>alert(1)</script> https://x.com/"onmouseover=alert(1)'} />)
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain(' onmouseover=')
  })

  it('las web abren en otra pestaña sin pasar la página de origen; los mailto no', () => {
    const html = renderToStaticMarkup(<TextoConEnlaces texto="Ver https://x.com/a o a@b.com" />)
    expect(html).toContain('<a href="https://x.com/a" target="_blank" rel="noopener noreferrer"')
    expect(html).toContain('<a href="mailto:a@b.com" class=')
  })
})
