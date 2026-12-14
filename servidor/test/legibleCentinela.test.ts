// Landing legible por IA en Centinela (ESTANDARES F18): lo publicado (sitemap y legales), el /llms.txt servido por la
// API con los datos de Configuración (y el mínimo si la base no responde), sin precio, y el robots.txt con el grupo de
// los rastreadores de IA (host mixto: solo lo publicado y /llms.txt). Los esperados están escritos a mano.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Db } from '../src/lib/db'
import { permitidaParaIa } from '../src/lib/legibleIa'
import { armarRobots, leerPublicado, reglasIaCentinela, type Publicado } from '../src/lib/legibleCentinela'
import { guardarParametro } from '../src/lib/parametros'
import type { FuenteRedes, RedesProyecto } from '../src/lib/redesProyecto'
import { crearArnes, type Arnes } from './arnes'

const O = 'https://clientes.telemet.com.ar'

/** Un sitio publicado de prueba: una landing en el sitemap (y una de otro dominio, que no cuenta) y dos legales. */
function publicarSitio(dir: string) {
  writeFileSync(join(dir, 'sitemap.xml'), `<?xml version="1.0"?><urlset><url><loc>${O}/martin</loc></url><url><loc>https://otro.example/x</loc></url></urlset>`)
  mkdirSync(join(dir, 'martin'), { recursive: true })
  writeFileSync(join(dir, 'martin', 'index.html'), '<!doctype html><title>Centinela, para lo que no puede fallar</title>')
  mkdirSync(join(dir, 'legales', 'terminos'), { recursive: true })
  writeFileSync(join(dir, 'legales', 'terminos', 'index.html'), '<title>Términos &amp; condiciones · Centinela</title><meta name="description" content="Las condiciones.">')
  mkdirSync(join(dir, 'legales', 'privacidad'), { recursive: true })
  writeFileSync(join(dir, 'legales', 'privacidad', 'index.html'), '<title>Privacidad · Centinela</title>')
  // Una carpeta sin página no es un legal.
  mkdirSync(join(dir, 'legales', 'borrador'), { recursive: true })
}

const REDES: RedesProyecto = {
  proyecto: 'centinela', nombre: 'Centinela',
  personajes: [{ nombre: 'Martín', redes: [{ red: 'instagram', nombre: 'Instagram', url: 'https://www.instagram.com/martin.prueba/' }] }],
}
const redesFalsas = (datos: RedesProyecto | null): FuenteRedes => ({ actual: () => datos, refrescar: async () => {}, iniciar: async () => {} })

const PUBLICADO: Publicado = {
  origen: O,
  paginas: [{ titulo: 'Centinela, para lo que no puede fallar', url: `${O}/martin`, ruta: '/martin' }],
  legales: [
    { titulo: 'Privacidad · Centinela', url: `${O}/legales/privacidad/`, ruta: '/legales/privacidad/', nota: null },
    { titulo: 'Términos & condiciones · Centinela', url: `${O}/legales/terminos/`, ruta: '/legales/terminos/', nota: 'Las condiciones.' },
  ],
}

describe('lo publicado', () => {
  it('las páginas del sitemap del mismo origen con su título y los legales con página, en orden', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'publicado-'))
    publicarSitio(dir)
    expect(await leerPublicado(dir, O)).toEqual(PUBLICADO)
    // Sin origen: el de la primera dirección del sitemap (así lo usa el build del sitio).
    expect(await leerPublicado(dir)).toEqual(PUBLICADO)
  })

  it('una carpeta vacía o que no existe: nada publicado, sin tirar', async () => {
    expect(await leerPublicado(mkdtempSync(join(tmpdir(), 'vacio-')))).toEqual({ origen: '', paginas: [], legales: [] })
    expect(await leerPublicado(join(tmpdir(), 'no-existe-centinela'), O)).toEqual({ origen: O, paginas: [], legales: [] })
  })
})

describe('robots.txt', () => {
  it('el grupo de "*" de siempre, el de los rastreadores de IA con lo publicado y el sitemap', () => {
    expect(armarRobots(PUBLICADO)).toBe([
      '# Host mixto: la landing /martin es pública; la app de clientes, el superadmin y la API llevan noindex en la cabecera',
      '# (X-Robots-Tag) y en la meta. No se bloquean acá: si se bloquean, Google no ve el noindex.',
      'User-agent: *',
      'Disallow: /api/',
      '',
      '# Rastreadores de IA (ESTANDARES F18): leen las landings, la ayuda, los legales y /llms.txt;',
      '# nunca la app, el panel, el admin ni la API. Tienen su propio grupo: no leen el de "*".',
      'User-agent: GPTBot',
      'User-agent: OAI-SearchBot',
      'User-agent: ChatGPT-User',
      'User-agent: ClaudeBot',
      'User-agent: Claude-SearchBot',
      'User-agent: Claude-User',
      'User-agent: PerplexityBot',
      'User-agent: Perplexity-User',
      'User-agent: Google-Extended',
      'Allow: /llms.txt',
      'Allow: /martin',
      'Allow: /legales/privacidad/',
      'Allow: /legales/terminos/',
      'Disallow: /',
      '',
      'Sitemap: https://clientes.telemet.com.ar/sitemap.xml',
      '',
    ].join('\n'))
  })

  it('la IA lee la landing, los legales y /llms.txt; nunca la app, el superadmin, la suscripción, la demo ni la API', () => {
    const reglas = reglasIaCentinela(PUBLICADO)
    for (const ruta of ['/martin', '/martin?utm_source=instagram', '/legales/terminos/', '/legales/privacidad/', '/llms.txt']) {
      expect(permitidaParaIa(ruta, reglas), ruta).toBe(true)
    }
    for (const ruta of ['/', '/login', '/registro', '/equipo/123', '/alertas', '/admin/', '/suscripcion', '/suscripcion/arrepentimiento', '/demo/', '/api/salud', '/api/llms.txt']) {
      expect(permitidaParaIa(ruta, reglas), ruta).toBe(false)
    }
  })
})

describe('/llms.txt servido por la API', () => {
  let a: Arnes
  beforeAll(async () => {
    a = await crearArnes({ deps: { redes: redesFalsas(REDES) } })
    publicarSitio(a.ctx.config.SITIO_DIR)
    await guardarParametro(a.db, 'marca', { nombre: 'Centinela', lema: 'Saber.' })
    await guardarParametro(a.db, 'mensaje', {
      central: 'Te enterás en el momento.',
      pilares: [{ nombre: 'Aviso', prueba: 'Por WhatsApp.' }],
      preguntas: [{ pregunta: '¿Y sin luz?', respuesta: 'Avisa que se desconectó.' }],
    })
    await guardarParametro(a.db, 'casos', [{
      nombre: 'Freezer', riesgo: 'Se corta la luz.', portada: true,
      aviso: { tipo: 'sin_conexion', titulo: 'Freezer: dejó de reportar', valor: '', detalle: '02:47' },
    }])
  })
  afterAll(async () => { await a.cerrar() })

  it('200, texto plano UTF-8 con cache de 5 minutos y los datos de Configuración, lo publicado y las redes', async () => {
    const r = await request(a.app).get('/api/llms.txt').expect(200)
    expect(r.headers['content-type']).toBe('text/plain; charset=utf-8')
    expect(r.headers['cache-control']).toBe('public, max-age=300')
    expect(r.text).toBe([
      '# Centinela',
      '',
      '> Saber. Centinela, para lo que no puede fallar.',
      '',
      'Te enterás en el momento.',
      '',
      '### Para quién',
      '',
      '- **Freezer**: Se corta la luz.',
      '',
      '### Pilares',
      '',
      '- **Aviso**: Por WhatsApp.',
      '',
      '### Preguntas frecuentes',
      '',
      '**¿Y sin luz?**',
      'Avisa que se desconectó.',
      '',
      '## Páginas',
      '',
      '- [Centinela, para lo que no puede fallar](https://clientes.telemet.com.ar/martin)',
      '',
      '## Legales',
      '',
      '- [Privacidad · Centinela](https://clientes.telemet.com.ar/legales/privacidad/)',
      '- [Términos & condiciones · Centinela](https://clientes.telemet.com.ar/legales/terminos/): Las condiciones.',
      '',
      '## Redes',
      '',
      '- [Instagram de Martín](https://www.instagram.com/martin.prueba/)',
      '',
    ].join('\n'))
  })

  it('sin precio: aunque Configuración → Precio y cobro tenga uno, el /llms.txt no lo muestra', async () => {
    const r = await request(a.app).get('/api/llms.txt').expect(200)
    expect(r.text).not.toMatch(/\$\s?\d/)
    expect(r.text).not.toMatch(/precio/i)
  })

  it('con los datos de entrada (nada editado), las preguntas son las mismas que la landing: las 10 de entrada', async () => {
    const b = await crearArnes({ deps: { redes: redesFalsas(null) } })
    try {
      const r = await request(b.app).get('/api/llms.txt').expect(200)
      expect(r.text.startsWith('# Centinela\n\n> La tranquilidad de saber.\n')).toBe(true)
      // Diez preguntas de entrada (cinco objeciones y cinco dudas): diez líneas en negrita en la sección.
      const preguntas = r.text.split('### Preguntas frecuentes')[1]!.split('\n## ')[0]!
      expect(preguntas.split('\n').filter(l => /^\*\*.+\*\*$/.test(l))).toHaveLength(10)
      expect(r.text).toContain('**Si se corta la luz, tampoco anda.**')
      expect(r.text).not.toContain('## Redes')
    } finally { await b.cerrar() }
  })

  it('si la base no responde: el mínimo (el nombre de entrada y lo publicado), siempre 200 con texto', async () => {
    const dbRota = { query: async () => { throw new Error('sin base') } } as unknown as Db
    const b = await crearArnes({ deps: { db: dbRota, redes: redesFalsas(REDES) } })
    try {
      publicarSitio(b.ctx.config.SITIO_DIR)
      const r = await request(b.app).get('/api/llms.txt').expect(200)
      expect(r.headers['content-type']).toBe('text/plain; charset=utf-8')
      expect(r.text).toBe([
        '# Centinela',
        '',
        '> Centinela, para lo que no puede fallar.',
        '',
        '## Páginas',
        '',
        '- [Centinela, para lo que no puede fallar](https://clientes.telemet.com.ar/martin)',
        '',
        '## Legales',
        '',
        '- [Privacidad · Centinela](https://clientes.telemet.com.ar/legales/privacidad/)',
        '- [Términos & condiciones · Centinela](https://clientes.telemet.com.ar/legales/terminos/): Las condiciones.',
        '',
      ].join('\n'))
    } finally { await b.cerrar() }
  })

  it('sin nada publicado ni base: solo el nombre, nunca un 500', async () => {
    const dbRota = { query: async () => { throw new Error('sin base') } } as unknown as Db
    const b = await crearArnes({ deps: { db: dbRota, redes: redesFalsas(null) } })
    try {
      const r = await request(b.app).get('/api/llms.txt').expect(200)
      expect(r.text).toBe('# Centinela\n')
    } finally { await b.cerrar() }
  })
})
