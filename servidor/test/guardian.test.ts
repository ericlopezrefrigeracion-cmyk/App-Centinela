// Guardián de fechas (ESTANDARES.md E7): fuera de src/lib/fecha.ts nadie usa el reloj ni formatea fechas por su cuenta.
// El cliente AltoqueAds (copia de la plantilla) recibe la utilidad de fechas por opciones, salvo su valor por defecto.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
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

// Guardián de base (ESTANDARES.md E7, punto 4, desde el 08/12/2026): la base en UTC, un solo tipo de columna para los
// instantes (timestamptz; las fechas de calendario van como texto "AAAA-MM-DD") y ningún corte por día u hora escrito
// a mano en el código: todo pasa por src/lib/fechaSql.ts.
describe('guardián de la base', () => {
  it('ningún corte de fechas en SQL fuera de lib/fechaSql.ts', () => {
    const malos: string[] = []
    for (const a of archivos(RAIZ)) {
      const rel = relative(RAIZ, a).split(sep).join('/')
      if (rel === 'lib/fechaSql.ts') continue
      if (/date_trunc|date_bin|::date\b|to_char\(|AT TIME ZONE/i.test(readFileSync(a, 'utf8'))) malos.push(rel)
    }
    expect(malos).toEqual([])
  })

  it('la base en UTC y todos los instantes como timestamptz', async () => {
    const { crearArnes } = await import('./arnes')
    const a = await crearArnes()
    try {
      const zona = await a.db.query<{ TimeZone: string }>('SHOW TimeZone')
      expect(zona.rows[0]!.TimeZone).toBe('UTC')
      const otros = await a.db.query<{ tabla: string; columna: string; tipo: string }>(`
        SELECT table_name AS tabla, column_name AS columna, data_type AS tipo FROM information_schema.columns
        WHERE table_schema = 'public' AND data_type IN ('timestamp without time zone', 'date', 'time without time zone', 'time with time zone')`)
      expect(otros.rows).toEqual([])
    } finally {
      await a.cerrar()
    }
  })
})
