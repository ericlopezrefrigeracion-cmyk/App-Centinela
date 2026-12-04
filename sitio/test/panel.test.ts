// Panel: sección de cada ruta, tema (usuario → copia → Auto) y guardianes (fechas solo por lib/fecha.ts, sin emojis).
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { seccionDeRuta } from '../src/lib/navegacion'
import { resolverTema } from '../src/lib/tema'

describe('navegación', () => {
  it('cada ruta a su sección; lo desconocido, Registros', () => {
    expect(seccionDeRuta('/admin/casilla')).toBe('casilla')
    expect(seccionDeRuta('/admin/')).toBe('registros')
    expect(seccionDeRuta('/admin/cualquiera')).toBe('registros')
    expect(seccionDeRuta('/admin/restablecer')).toBe('restablecer')
  })
})

describe('tema', () => {
  it('manda el del usuario; si no, la copia; si no, Auto', () => {
    expect(resolverTema('oscuro', 'claro')).toBe('oscuro')
    expect(resolverTema(null, 'claro')).toBe('claro')
    expect(resolverTema('raro', 'otro')).toBe('auto')
  })
})

const RAIZ = join(import.meta.dirname, '..', 'src')
const archivos = (dir: string): string[] => readdirSync(dir).flatMap(n => {
  const p = join(dir, n)
  return statSync(p).isDirectory() ? archivos(p) : /\.tsx?$/.test(p) ? [p] : []
})

describe('guardianes', () => {
  it('fechas solo por lib/fecha.ts (la landing usa new Date solo para gtag)', () => {
    const permitidos = new Set(['lib/fecha.ts', 'landing/landing.ts'])
    const malos = archivos(RAIZ).map(a => relative(RAIZ, a).replace(/[\\/]+/g, '/')).filter(r => !permitidos.has(r))
      .filter(r => /new Date\(|Date\.now\(|\.toLocale\w*\(|\bIntl\./.test(readFileSync(join(RAIZ, r), 'utf8').replace(/\/\/.*$/gm, '')))
    expect(malos).toEqual([])
  })
  it('sin emojis en la interfaz (ESTANDARES.md G2)', () => {
    const malos = archivos(RAIZ).filter(a => /\p{Extended_Pictographic}/u.test(readFileSync(a, 'utf8')))
    expect(malos).toEqual([])
  })
})
