// Guardián de fechas (ESTANDARES.md E7): fuera de src/lib/fecha.ts nadie usa el reloj ni formatea fechas por su cuenta.
// El cliente AltoqueAds (copia de la plantilla) recibe la utilidad de fechas por opciones, salvo su valor por defecto.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const RAIZ = join(import.meta.dirname, '..', 'src')
const archivos = (dir: string): string[] => readdirSync(dir).flatMap(n => {
  const p = join(dir, n)
  return statSync(p).isDirectory() ? archivos(p) : p.endsWith('.ts') ? [p] : []
})
// atribucionAnuncios.ts y redesProyecto.ts son módulos comunes copiados tal cual de Proyectos/plantillas (F15 y F16):
// redesProyecto usa Date.now() solo como reloj por defecto de su memoria (los tests lo cambian). De atribucionAnuncios, una parte
// corre en el navegador y en el servidor solo lee instantes ISO con zona y recibe el "ahora" por parámetro.
const PERMITIDOS = new Set(['lib/fecha.ts', 'lib/altoqueads/cliente.ts', 'lib/atribucionAnuncios.ts', 'lib/redesProyecto.ts'])

describe('guardián de fechas', () => {
  it('nadie fuera de fecha.ts usa new Date, Date.now, toLocale* ni Intl', () => {
    const malos: string[] = []
    for (const a of archivos(RAIZ)) {
      const rel = relative(RAIZ, a).split('\\').join('/')
      if (PERMITIDOS.has(rel)) continue
      const codigo = readFileSync(a, 'utf8').replace(/\/\/.*$/gm, '')
      if (/new Date\(|Date\.now\(|\.toLocale\w*\(|\bIntl\./.test(codigo)) malos.push(rel)
    }
    expect(malos).toEqual([])
  })
})
