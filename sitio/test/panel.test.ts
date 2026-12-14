// Panel: sección de cada ruta, tema (usuario → copia → Auto) y guardianes (fechas solo por lib/fecha.ts, sin emojis).
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { idDeRuta, rutaCanonica, seccionDeRuta } from '../src/lib/navegacion'
import { resolverTema } from '../src/lib/tema'

describe('navegación', () => {
  it('cada ruta a su sección; lo desconocido, Clientes (la primera del menú)', () => {
    expect(seccionDeRuta('/admin/correo')).toBe('correo')
    expect(seccionDeRuta('/admin/bitacora')).toBe('bitacora')
    expect(seccionDeRuta('/admin/registros')).toBe('registros')
    expect(seccionDeRuta('/admin/')).toBe('clientes')
    expect(seccionDeRuta('/admin/cualquiera')).toBe('clientes')
    expect(seccionDeRuta('/admin/restablecer')).toBe('restablecer')
  })
  it('la ficha de un cliente: /admin/clientes/<id>', () => {
    const id = '3f2b8a52-6c1e-4b8e-9d0a-1c2d3e4f5a6b'
    expect(seccionDeRuta(`/admin/clientes/${id}`)).toBe('clientes')
    expect(idDeRuta(`/admin/clientes/${id}`)).toBe(id)
    expect(idDeRuta('/admin/clientes')).toBeNull()
    expect(idDeRuta('/admin/clientes/<script>')).toBeNull()
  })
})

describe('nombres de antes (hasta el 10/12/2026)', () => {
  it('siguen llevando a su sección y la barra de direcciones queda con el nombre nuevo', () => {
    expect(seccionDeRuta('/admin/casilla')).toBe('correo')
    expect(seccionDeRuta('/admin/configuracion')).toBe('parametros')
    expect(seccionDeRuta('/admin/actividad')).toBe('bitacora')
    expect(rutaCanonica('/admin/casilla')).toBe('/admin/correo')
    expect(rutaCanonica('/admin/actividad/')).toBe('/admin/bitacora/')
    expect(rutaCanonica('/admin/correo')).toBeNull()
    expect(rutaCanonica('/admin/')).toBeNull()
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
