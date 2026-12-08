// Tests de legible-ia (se copian con el módulo; solo cambia la ruta del import). Los valores esperados se escriben a
// mano, línea por línea, a partir de la especificación de llmstxt.org y de RFC 9309, nunca copiando la salida.
import { describe, expect, it } from 'vitest'
import {
  armarLlmsTxt, grupoRobotsIa, lineaLimpia, llmsTxtSeguro, permitidaParaIa, RASTREADORES_IA, urlValida, type DatosLlms,
} from '../src/lib/legibleIa'

const COMPLETO: DatosLlms = {
  nombre: 'Marca',
  lema: 'Sin vueltas',
  queEs: 'App para cobrar desde el celular',
  mensaje: 'Terminás y cobrás ahí mismo',
  aclaraciones: ['No es un sitio oficial de ningún organismo.'],
  datos: [{ titulo: 'Precio', texto: 'desde $100 por mes' }],
  paraQuien: [{ titulo: 'Trabajás por tu cuenta', texto: 'y querés ordenarte' }],
  pilares: [{ titulo: 'Rápido', texto: 'En un minuto.' }],
  preguntas: [{ titulo: '¿Es seguro?', texto: 'Sí.' }],
  paginas: [{ titulo: 'Inicio', url: 'https://marca.com/', nota: 'qué es' }],
  ayuda: [{ titulo: 'Centro de ayuda', url: 'https://marca.com/ayuda' }],
  legales: [{ titulo: 'Términos', url: 'https://marca.com/terminos' }],
  redes: [{ titulo: 'Instagram', url: 'https://www.instagram.com/marca/' }],
}

describe('armarLlmsTxt', () => {
  it('arma el archivo en el orden de la especificación: H1, cita, detalle con H3 y listas de enlaces con H2', () => {
    expect(armarLlmsTxt(COMPLETO)).toBe([
      '# Marca',
      '',
      '> Sin vueltas. App para cobrar desde el celular.',
      '',
      'Terminás y cobrás ahí mismo.',
      '',
      'No es un sitio oficial de ningún organismo.',
      '',
      '### Datos',
      '',
      '- **Precio**: desde $100 por mes',
      '',
      '### Para quién',
      '',
      '- **Trabajás por tu cuenta**: y querés ordenarte',
      '',
      '### Pilares',
      '',
      '- **Rápido**: En un minuto.',
      '',
      '### Preguntas frecuentes',
      '',
      '**¿Es seguro?**',
      'Sí.',
      '',
      '## Páginas',
      '',
      '- [Inicio](https://marca.com/): qué es',
      '',
      '## Ayuda',
      '',
      '- [Centro de ayuda](https://marca.com/ayuda)',
      '',
      '## Legales',
      '',
      '- [Términos](https://marca.com/terminos)',
      '',
      '## Redes',
      '',
      '- [Instagram](https://www.instagram.com/marca/)',
      '',
    ].join('\n'))
  })

  it('lo vacío no sale: sin lema, sin mensaje y sin listas queda la H1, la cita y las páginas', () => {
    expect(armarLlmsTxt({ nombre: 'Marca', queEs: 'Una app', paginas: [{ titulo: 'Inicio', url: 'https://marca.com/' }], pilares: [], preguntas: [] }))
      .toBe('# Marca\n\n> Una app.\n\n## Páginas\n\n- [Inicio](https://marca.com/)\n')
  })

  it('una pregunta sin respuesta no sale; una situación sin texto sale sola', () => {
    const txt = armarLlmsTxt({ nombre: 'M', paginas: [], preguntas: [{ titulo: '¿Sola?', texto: '' }], paraQuien: [{ titulo: 'Tenés un comercio' }] })
    expect(txt).toBe('# M\n\n### Para quién\n\n- Tenés un comercio\n')
  })

  it('limpia lo que viene del panel: HTML, saltos de línea, títulos de Markdown y corchetes en los enlaces', () => {
    const txt = armarLlmsTxt({
      nombre: '## Marca <b>X</b>',
      lema: 'Uno\ndos',
      paginas: [{ titulo: 'Inicio [nuevo]', url: 'https://marca.com/' }],
    })
    expect(txt).toBe('# Marca X\n\n> Uno dos.\n\n## Páginas\n\n- [Inicio nuevo](https://marca.com/)\n')
  })

  it('descarta enlaces que no son http(s) absolutos y los repetidos', () => {
    const txt = armarLlmsTxt({
      nombre: 'M',
      paginas: [
        { titulo: 'Mal', url: 'javascript:alert(1)' }, { titulo: 'Relativa', url: '/ayuda' },
        { titulo: 'Bien', url: 'https://m.com/a' }, { titulo: 'Repetida', url: 'https://m.com/a' },
      ],
    })
    expect(txt).toBe('# M\n\n## Páginas\n\n- [Bien](https://m.com/a)\n')
  })

  it('sin nombre usa "Sitio" (la H1 es obligatoria)', () => {
    expect(armarLlmsTxt({ nombre: '  ', paginas: [] })).toBe('# Sitio\n')
  })
})

describe('lineaLimpia y urlValida', () => {
  it('recorta al largo máximo con puntos suspensivos', () => {
    expect(lineaLimpia('abcdefghij', 5)).toBe('abcd…')
  })
  it('saca la marca de cita o de lista del principio', () => {
    expect(lineaLimpia('> - hola')).toBe('hola')
  })
  it('urlValida acepta https y rechaza espacios y paréntesis', () => {
    expect(urlValida('https://a.com/x')).toBe('https://a.com/x')
    expect(urlValida('https://a.com/x (y)')).toBeNull()
    expect(urlValida('ftp://a.com')).toBeNull()
  })
})

describe('llmsTxtSeguro', () => {
  const MINIMO: DatosLlms = { nombre: 'Marca', queEs: 'Una app', paginas: [{ titulo: 'Inicio', url: 'https://marca.com/' }] }
  const SALIDA_MINIMA = '# Marca\n\n> Una app.\n\n## Páginas\n\n- [Inicio](https://marca.com/)\n'

  it('con datos, arma el completo', async () => {
    expect(await llmsTxtSeguro(async () => ({ nombre: 'Otra', paginas: [] }), MINIMO)).toBe('# Otra\n')
  })
  it('si los datos tiran, sale el mínimo y avisa', async () => {
    const motivos: unknown[] = []
    const txt = await llmsTxtSeguro(async () => { throw new Error('base caída') }, MINIMO, { alFallar: m => motivos.push(m) })
    expect(txt).toBe(SALIDA_MINIMA)
    expect(motivos).toHaveLength(1)
  })
  it('si los datos no responden a tiempo, sale el mínimo', async () => {
    const txt = await llmsTxtSeguro(() => new Promise<DatosLlms>(() => {}), MINIMO, { esperaMs: 20 })
    expect(txt).toBe(SALIDA_MINIMA)
  })
  it('si los datos vienen sin nombre, sale el mínimo', async () => {
    expect(await llmsTxtSeguro(async () => ({ nombre: '', paginas: [] }), MINIMO)).toBe(SALIDA_MINIMA)
  })
})

describe('grupoRobotsIa', () => {
  it('nombra a los nueve rastreadores de la documentación oficial y siempre permite /llms.txt', () => {
    expect(RASTREADORES_IA).toEqual([
      'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User', 'Google-Extended',
    ])
    const lineas = grupoRobotsIa({ permitidas: ['/$', '/ayuda', '/ayuda'], bloqueadas: ['/', 'mal'] })
    expect(lineas.filter(l => !l.startsWith('#'))).toEqual([
      'User-agent: GPTBot', 'User-agent: OAI-SearchBot', 'User-agent: ChatGPT-User',
      'User-agent: ClaudeBot', 'User-agent: Claude-SearchBot', 'User-agent: Claude-User',
      'User-agent: PerplexityBot', 'User-agent: Perplexity-User', 'User-agent: Google-Extended',
      'Allow: /llms.txt', 'Allow: /$', 'Allow: /ayuda',
      'Disallow: /',
    ])
  })
})

describe('permitidaParaIa (RFC 9309)', () => {
  // Host mixto: solo la portada, la ayuda y los legales; todo lo demás (la app, el panel, la API), no.
  const MIXTO = { permitidas: ['/$', '/ayuda', '/terminos$'], bloqueadas: ['/'] }
  it('host mixto: la portada, la ayuda, los legales y /llms.txt sí', () => {
    for (const ruta of ['/', '/ayuda', '/ayuda/como-hacer', '/terminos', '/llms.txt']) expect(permitidaParaIa(ruta, MIXTO), ruta).toBe(true)
  })
  it('host mixto: la app, el panel, el admin y la API no', () => {
    for (const ruta of ['/inicio', '/admin', '/panel/x', '/api/marca', '/terminos/otra']) expect(permitidaParaIa(ruta, MIXTO), ruta).toBe(false)
  })
  // Sitio público: todo menos la API.
  const PUBLICO = { permitidas: ['/'], bloqueadas: ['/api/'] }
  it('sitio público: todo menos la API (la regla más larga gana)', () => {
    expect(permitidaParaIa('/servicios/aire', PUBLICO)).toBe(true)
    expect(permitidaParaIa('/api/consultas', PUBLICO)).toBe(false)
  })
  it('con empate gana Allow y * es cualquier cosa', () => {
    expect(permitidaParaIa('/x', { permitidas: ['/x'], bloqueadas: ['/x'] })).toBe(true)
    expect(permitidaParaIa('/a/b.pdf', { permitidas: [], bloqueadas: ['/*.pdf$'] })).toBe(false)
  })
})
