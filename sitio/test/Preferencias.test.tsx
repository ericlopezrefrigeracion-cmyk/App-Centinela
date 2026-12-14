// Preferencias (ESTANDARES D11, G1 y D8): el bloque con el tema y "Mostrar las ayudas", y la copia idéntica de la
// plantilla. Con renderToStaticMarkup para que corra igual con y sin jsdom. Los valores esperados se escriben a mano.
//
// Las huellas: cada archivo de la plantilla (Proyectos/plantillas/menu-lateral/src) tiene que ser igual en todos los
// proyectos. Si se mejora uno, se mejora en la plantilla, se corre `node huellas.mjs` ahí, se pega la huella nueva
// acá y se copian el archivo y este test a todos los proyectos el mismo día. Lo propio de cada proyecto va afuera.
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Preferencias, TEXTOS_PREFERENCIAS } from '../src/componentes/Preferencias'

/** Dónde están los archivos de la plantilla, visto desde este test (lo único que cambia en cada proyecto). */
const CARPETA = '../src/componentes/'

const HUELLAS: Record<string, string> = {
  'MenuLateral.tsx': 'cafe1de0',
  'Preferencias.tsx': '59d522f6',
  'menuLateral.css': '501c8dfe',
  'menuLateralEstado.ts': '48e636f6',
  'preferencias.css': '24fb077c',
}
/** Lee el archivo del disco. No se importa con `?raw` porque Vitest vacía los .css que se importan, y los módulos de
 * Node se cargan por nombre para no pedirle sus tipos a los proyectos que no los tienen. */
async function leer(archivo: string): Promise<string> {
  const modulos = { fs: 'node:fs', url: 'node:url' }
  const { readFileSync } = await import(/* @vite-ignore */ modulos.fs)
  const { fileURLToPath } = await import(/* @vite-ignore */ modulos.url)
  const aqui: string = import.meta.url
  return readFileSync(fileURLToPath(new URL(CARPETA + archivo, aqui).href), 'utf8')
}

/** FNV-1a de 32 bits sobre el texto sin retornos de carro (en Windows el archivo puede estar con CRLF). */
function huella(texto: string): string {
  let h = 0x811c9dc5
  const limpio = texto.replace(/\r/g, '')
  for (let i = 0; i < limpio.length; i++) {
    h ^= limpio.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

const SELECTOR = <div role="group" aria-label="Tema"><button type="button">Claro</button><button type="button">Auto</button><button type="button">Oscuro</button></div>
const INTERRUPTOR = <button type="button" role="switch" aria-checked="true">Mostrar las ayudas</button>

describe('huella', () => {
  it('da el valor conocido de FNV-1a y no cambia con los retornos de carro', () => {
    // Valores de referencia del algoritmo (FNV-1a de 32 bits): "" = 811c9dc5, "a" = e40c292c, "foobar" = bf9cf968.
    expect(huella('')).toBe('811c9dc5')
    expect(huella('a')).toBe('e40c292c')
    expect(huella('foobar')).toBe('bf9cf968')
    expect(huella('foo\r\nbar')).toBe(huella('foo\nbar'))
  })
})

describe('copia de la plantilla', () => {
  it.each(Object.keys(HUELLAS))('%s es igual a la plantilla', async (archivo) => {
    expect(huella(await leer(archivo)), `${archivo} no es igual a Proyectos/plantillas/menu-lateral/src/${archivo}: lo propio del proyecto va afuera`).toBe(HUELLAS[archivo])
  })
})

describe('Preferencias', () => {
  it('se llama "Preferencias" y el título nombra al bloque', () => {
    const html = renderToStaticMarkup(<Preferencias tema={SELECTOR} ayudas={INTERRUPTOR} />)
    const id = /<section class="pref" aria-labelledby="([^"]+)">/.exec(html)?.[1]
    expect(id).toMatch(/^preferencias-[a-zA-Z0-9_-]+$/)
    expect(html).toContain(`<h2 id="${id}" class="pref-titulo">Preferencias</h2>`)
    expect(TEXTOS_PREFERENCIAS.titulo).toBe('Preferencias')
  })

  it('tiene dos renglones, en orden: el tema y las ayudas', () => {
    const html = renderToStaticMarkup(<Preferencias tema={SELECTOR} ayudas={INTERRUPTOR} />)
    expect(html.match(/class="pref-renglon"/g)).toHaveLength(2)
    expect(html).toContain('<div class="pref-renglon" data-preferencia="tema"><span class="pref-nombre">Tema</span><div class="pref-control"><div role="group" aria-label="Tema">')
    expect(html).toContain('<div class="pref-renglon" data-preferencia="ayudas"><div class="pref-entero"><button type="button" role="switch" aria-checked="true">Mostrar las ayudas</button></div></div>')
    expect(html.indexOf('data-preferencia="tema"')).toBeLessThan(html.indexOf('data-preferencia="ayudas"'))
    expect(html).toMatch(/>Claro<\/button>.*>Auto<\/button>.*>Oscuro<\/button>/)
  })

  it('dice que se guardan en la cuenta', () => {
    const html = renderToStaticMarkup(<Preferencias tema={SELECTOR} ayudas={INTERRUPTOR} />)
    expect(html).toContain('<p class="pref-nota">Son tuyas: se guardan en tu cuenta y te siguen en la computadora y en el celular. En &quot;Auto&quot;, el tema es el de tu dispositivo.</p>')
  })

  it('sin interruptor de ayudas dibuja solo el renglón del tema', () => {
    const html = renderToStaticMarkup(<Preferencias tema={SELECTOR} />)
    expect(html.match(/class="pref-renglon"/g)).toHaveLength(1)
    expect(html).not.toContain('data-preferencia="ayudas"')
  })

  it('acepta textos propios (paneles con más de un idioma) y deja los demás como están', () => {
    const html = renderToStaticMarkup(<Preferencias tema={SELECTOR} textos={{ titulo: 'Preferências' }} />)
    expect(html).toContain('class="pref-titulo">Preferências</h2>')
    expect(html).toContain('<span class="pref-nombre">Tema</span>')
  })
})
