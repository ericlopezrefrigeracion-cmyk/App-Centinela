/// <reference types="vite/client" />
// Guardián de los formularios (ESTANDARES D13; Proyectos/plantillas/formulario-sin-pisar): una actualización de la
// pantalla nunca pisa un formulario que se está editando. Prohibido el efecto que vuelve a armar un estado con los
// datos cada vez que llegan:
//
//   useEffect(() => { setForm(datos) }, [datos])        // y variantes: sin llaves, con if, varios set seguidos
//
// Va `useFormulario(datos)` de lib/formularioSinPisar. Si alguien lo escribe de nuevo, este test falla y dice dónde.
// Se copia igual a cada panel: lo único que cambia es el glob de FUENTES y, si hace falta, PERMITIDOS (con su porqué).
import { describe, expect, it } from 'vitest'

/** Todas las pantallas y componentes del panel (ruta relativa a este test). */
const FUENTES = import.meta.glob('../src/**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

/** Excepciones: `ruta del glob` → por qué ese efecto no es un formulario que se pisa. Las mínimas. */
const PERMITIDOS: Record<string, string> = {}

const esPrueba = (ruta: string) => /__tests__\/|\/test\/|\.(test|spec)\.tsx?$/.test(ruta)

/** Desde `inicio` (justo después de un paréntesis que abre), dónde cierra. Saltea textos entre comillas. */
function cierreDe(texto: string, inicio: number): number {
  let nivel = 1
  for (let i = inicio; i < texto.length; i++) {
    const c = texto[i]
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < texto.length && texto[i] !== c; i++) if (texto[i] === '\\') i++
    } else if (c === '(') nivel++
    else if (c === ')' && --nivel === 0) return i
  }
  return -1
}

// `setAlgo(...)` solo o detrás de un `if (...)`. setInterval y setTimeout no son estados.
const SOLO_SET = /^(?:if\s*\(.*\)\s*)?\{?\s*set(?!Interval\b|Timeout\b)[A-Z]\w*\((.*)\)\s*\}?$/

const SALIDA_TEMPRANA = /^if\s*\(.*\)\s*return$/
const ES_ACTUALIZADOR = /^\s*(?:\(\s*\w*\s*\)|\w+)\s*=>/

/**
 * Los efectos de un archivo que vuelven a armar un estado con sus datos: el cuerpo son solo llamadas a `setAlgo(...)`
 * (con o sin `if`) y alguna recibe algo de lo que el efecto tiene por dependencia. Devuelve "línea N: efecto".
 */
export function efectosQuePisan(texto: string): string[] {
  const encontrados: string[] = []
  const BUSCAR = /\buseEffect\(/g
  let m: RegExpExecArray | null
  while ((m = BUSCAR.exec(texto))) {
    const fin = cierreDe(texto, m.index + m[0].length)
    if (fin < 0) continue
    const dentro = texto.slice(m.index + m[0].length, fin)
    // useEffect(() => CUERPO, [DEPENDENCIAS])
    const partes = dentro.match(/^\s*\(\s*\)\s*=>\s*([\s\S]*?),\s*\[([^\]]*)\]\s*$/)
    if (!partes) continue
    const dependencias = (partes[2] ?? '').split(',').map(d => d.trim().replace(/\?/g, '').split('.')[0] ?? '').filter(Boolean)
    if (!dependencias.length) continue
    const cuerpo = (partes[1] ?? '').trim().replace(/^\{/, '').replace(/\}$/, '')
    const sentencias = cuerpo.split(/[;\n]/).map(s => s.trim()).filter(s => s && !s.startsWith('//'))
    if (!sentencias.length) continue
    const argumentos: string[] = []
    const soloArma = sentencias.every(s => {
      // "if (!datos) return" antes de armar no cambia nada.
      if (SALIDA_TEMPRANA.test(s)) return true
      const a = s.match(SOLO_SET)
      // setAlgo(previo => …) ajusta un estado de la interfaz a partir del anterior: no lo reemplaza con los datos.
      if (a && !ES_ACTUALIZADOR.test(a[1] ?? '')) argumentos.push(a[1] ?? '')
      return !!a
    })
    if (!soloArma) continue
    const usaLosDatos = argumentos.some(a => dependencias.some(d => new RegExp(`(?<![\\w$])(?<![\\w$)\\]]\\.)${d}\\b`).test(a)))
    if (!usaLosDatos) continue
    const linea = texto.slice(0, m.index).split('\n').length
    encontrados.push(`línea ${linea}: ${texto.slice(m.index, fin + 1).replace(/\s+/g, ' ')}`)
  }
  return encontrados
}

describe('efectosQuePisan (el detector)', () => {
  it.each([
    ['el clásico', 'useEffect(() => { setForm(datos) }, [datos])'],
    ['sin llaves', 'useEffect(() => setForm(datos), [datos])'],
    ['con if', 'useEffect(() => { if (p) setForm(aFormulario(p)) }, [p])'],
    ['varios campos', 'useEffect(() => {\n  setNombre(c.nombre)\n  setTelefono(c.telefono ?? "")\n}, [c])'],
    ['un campo del dato', 'useEffect(() => { setTexto(String(valor)) }, [valor])'],
    ['dependencia con punto', 'useEffect(() => { setGuia(config.guia) }, [config.guia])'],
    ['con salida temprana', 'useEffect(() => {\n  if (!datos) return\n  setForm(datos.config)\n}, [datos])'],
    ['dependencia opcional', 'useEffect(() => { if (datos) setForm({ ...datos }) }, [datos?.id])'],
  ])('encuentra %s', (_caso, codigo) => {
    expect(efectosQuePisan(codigo).length).toBe(1)
  })

  it.each([
    ['volver a la página 1 al cambiar un filtro', 'useEffect(() => { setPage(1) }, [statusFilter])'],
    ['cerrar el menú al navegar', 'useEffect(() => { setMenuOpen(false) }, [location.pathname])'],
    ['una carga al entrar', 'useEffect(() => { api.get("/x").then(setDatos) }, [])'],
    ['un efecto que hace otra cosa además', 'useEffect(() => { setForm(datos); medir(datos) }, [datos])'],
    ['un reloj', 'useEffect(() => { setInterval(tick, 1000) }, [tick])'],
    ['el mismo nombre como propiedad de otra cosa', 'useEffect(() => { setAbierto(otro.datos) }, [datos])'],
    ['un efecto con limpieza', 'useEffect(() => { const t = setInterval(f, 1000); return () => clearInterval(t) }, [f])'],
    ['un ajuste de la interfaz a partir del estado anterior', 'useEffect(() => { if (activa) setAbiertos((g) => ({ ...g, [activa]: true })) }, [activa])'],
    ['el hook que reemplaza al patrón', 'const { form, setForm } = useFormulario(datos)'],
  ])('no marca %s', (_caso, codigo) => {
    expect(efectosQuePisan(codigo)).toEqual([])
  })

  it('dice la línea', () => {
    expect(efectosQuePisan('a\nb\nuseEffect(() => { setForm(datos) }, [datos])')[0]).toBe('línea 3: useEffect(() => { setForm(datos) }, [datos])')
  })
})

describe('ningún formulario se vuelve a armar con cada actualización (ESTANDARES D13)', () => {
  const rutas = Object.keys(FUENTES).filter(r => !esPrueba(r))

  it('recorre el código (si no encuentra archivos, el glob está mal)', () => {
    expect(rutas.length).toBeGreaterThan(10)
    for (const permitido of Object.keys(PERMITIDOS)) expect(rutas, `${permitido} ya no existe: sacarlo de PERMITIDOS`).toContain(permitido)
  })

  it('no queda ningún useEffect(() => setForm(datos), [datos]): va useFormulario', () => {
    const violaciones: string[] = []
    for (const ruta of rutas) {
      if (ruta in PERMITIDOS) continue
      for (const e of efectosQuePisan(FUENTES[ruta] ?? '')) violaciones.push(`${ruta} — ${e}`)
    }
    expect(violaciones, `\n${violaciones.join('\n')}\n`).toEqual([])
  })
})
