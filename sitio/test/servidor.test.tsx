// Pestaña Servidor (D3), aviso de versión nueva (D7) y ayuda en cada pantalla (D8). Los valores esperados se escriben
// a mano (no salen de lo que calcula el código).
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { archivoPrincipal } from '../src/componentes/AvisoVersion'
import { GraficoLineas } from '../src/componentes/GraficoLineas'
import { GuiaAyuda } from '../src/componentes/GuiaAyuda'
import { duracion, numero, porcentaje } from '../src/lib/fecha'
import { indicesEtiquetas, marcasEje, topeProlijo } from '../src/lib/grafico'
import { semaforos, type EstadoServidor } from '../src/lib/servidor'
import { SECCIONES } from '../src/lib/navegacion'

const BASE: EstadoServidor = {
  instante: '2026-12-08T15:00:00.000Z',
  api: { uptimeSeg: 3600, rssMb: 45, heapMb: 20, node: 'v26.0.0' },
  host: { carga: [0.3, 0.2, 0.1], cpus: 1, cpuUsoPct: 12, memTotalMb: 458, memUsadaPct: 70, discoTotalGb: 9, discoUsadoPct: 71 },
  db: { ok: true, latenciaMs: 2, tamanoMb: 12, conexiones: 4, version: '16.6' },
  sistema: {
    sslDias: 60, actualizaciones: { pendientes: 2, seguridad: 0, reinicio: false }, ipsBloqueadas: 5, swap: { usadaMb: 300, totalMb: 2047 },
    backup: { ultimo: '2026-12-08T06:30:00.000Z', spaces: '2026-12-08T06:30:00.000Z', copias: 14, mb: 3, prueba: '2026-12-01T08:00:00.000Z', pruebaOk: true, pruebaOrigen: 'spaces' },
    generado: '2026-12-08T14:58:00.000Z', leido: true, viejo: false,
  },
  backup: { alDia: true, spacesAlDia: true, pruebaAlDia: true },
  colas: { medicion: { pendientes: 0, reintentando: 0, masVieja: null }, facturas: { pendientes: 0, atrasadas: 0, rechazadas: 0 }, bajas: { pendientes: 0, conError: 0 } },
  tareas: [{ nombre: 'Cola de medición', cadaMin: 1, corriendo: false, ultimoInicio: null, ultimoOk: '2026-12-08T14:59:00.000Z', ultimoError: null, error: null, duracionMs: 20, nivel: 'ok' }],
  peticiones: { peticiones: 10, errores: 0, latenciaP95Ms: 40 },
}
const nivel = (e: EstadoServidor, parte: string) => semaforos(e).find(s => s.parte === parte)?.nivel

describe('semáforo del servidor', () => {
  it('todo en orden: todo verde', () => {
    expect(semaforos(BASE).every(s => s.nivel === 'ok')).toBe(true)
  })
  it('umbrales: 85 % atención, 95 % problema; swap desde 1.500 MB problema', () => {
    expect(nivel({ ...BASE, host: { ...BASE.host, discoUsadoPct: 86 } }, 'Disco')).toBe('atencion')
    expect(nivel({ ...BASE, host: { ...BASE.host, discoUsadoPct: 96 } }, 'Disco')).toBe('problema')
    expect(nivel({ ...BASE, sistema: { ...BASE.sistema, swap: { usadaMb: 1600, totalMb: 2047 } } }, 'Memoria')).toBe('problema')
  })
  it('certificado: menos de 20 días atención, menos de 7 problema', () => {
    expect(nivel({ ...BASE, sistema: { ...BASE.sistema, sslDias: 19 } }, 'Certificado SSL')).toBe('atencion')
    expect(nivel({ ...BASE, sistema: { ...BASE.sistema, sslDias: 6 } }, 'Certificado SSL')).toBe('problema')
  })
  it('backup viejo es problema; prueba de restauración fallida, problema', () => {
    expect(nivel({ ...BASE, backup: { alDia: false, spacesAlDia: true, pruebaAlDia: true } }, 'Backup diario')).toBe('problema')
    expect(nivel({ ...BASE, backup: { alDia: true, spacesAlDia: false, pruebaAlDia: true } }, 'Copia en Spaces')).toBe('problema')
    const fallida = { ...BASE, backup: { alDia: true, spacesAlDia: true, pruebaAlDia: false }, sistema: { ...BASE.sistema, backup: { ...BASE.sistema.backup!, pruebaOk: false } } }
    expect(nivel(fallida, 'Prueba de restauración')).toBe('problema')
  })
  it('la prueba dice de dónde salió la copia', () => {
    expect(semaforos(BASE).find(s => s.parte === 'Prueba de restauración')?.detalle).toContain('bajada de Spaces')
    const local = { ...BASE, sistema: { ...BASE.sistema, backup: { ...BASE.sistema.backup!, pruebaOrigen: 'local' as const } } }
    expect(semaforos(local).find(s => s.parte === 'Prueba de restauración')?.detalle).toContain('copia del servidor')
  })
  it('sin la foto del monitor: atención y lo dice', () => {
    const sin = { ...BASE, sistema: { ...BASE.sistema, leido: false, sslDias: null, actualizaciones: null, backup: null, generado: null, viejo: true } }
    expect(nivel(sin, 'Certificado SSL')).toBe('atencion')
    expect(nivel(sin, 'Monitor del servidor')).toBe('atencion')
    expect(semaforos(sin).find(s => s.parte === 'Backup diario')?.detalle).toBe('Sin datos del monitor del servidor')
  })
  it('una tarea con error es problema; atrasada, atención', () => {
    const t = BASE.tareas[0]!
    expect(nivel({ ...BASE, tareas: [{ ...t, nivel: 'error' }] }, 'Tareas')).toBe('problema')
    expect(nivel({ ...BASE, tareas: [{ ...t, nivel: 'atrasada' }] }, 'Tareas')).toBe('atencion')
  })
  it('colas: una factura atrasada o una baja con error piden atención', () => {
    expect(nivel({ ...BASE, colas: { ...BASE.colas!, facturas: { pendientes: 1, atrasadas: 1, rechazadas: 0 } } }, 'Colas')).toBe('atencion')
    expect(nivel({ ...BASE, colas: { ...BASE.colas!, bajas: { pendientes: 0, conError: 1 } } }, 'Colas')).toBe('atencion')
  })
})

describe('números y ejes', () => {
  it('coma decimal, punto de miles y signo menos', () => {
    expect(numero(1234.56, 1)).toBe('1.234,6')
    expect(numero(-2.5, 1)).toBe('−2,5')
    expect(numero(null)).toBe('—')
    expect(porcentaje(85)).toBe('85 %')
    expect(duracion(90_061)).toBe('1 d 1 h')
    expect(duracion(3_720)).toBe('1 h 2 min')
  })
  it('topes y marcas redondas', () => {
    expect(topeProlijo(1.98)).toBe(2)
    expect(topeProlijo(22)).toBe(25)
    // Máximo 100 → 110 con aire; el tope prolijo de 110 es 200, la quinta parte 40 → paso prolijo 50; 110 redondeado a 50 → 150.
    expect(marcasEje(100)).toEqual({ tope: 150, marcas: [0, 50, 100, 150] })
    expect(marcasEje(0).tope).toBeGreaterThan(0)
  })
  it('etiquetas del eje: la primera, la última y repartidas', () => {
    expect(indicesEtiquetas(10, 4)).toEqual([0, 3, 6, 9])
    expect(indicesEtiquetas(3, 5)).toEqual([0, 1, 2])
    expect(indicesEtiquetas(0, 5)).toEqual([])
  })
  it('el gráfico dibuja una línea por serie y la leyenda', () => {
    const html = renderToStaticMarkup(<GraficoLineas titulo="Prueba" datos={[{ etiqueta: '10:00', a: 1, b: 2 }, { etiqueta: '10:01', a: 3, b: null }]}
      series={[{ clave: 'a', nombre: 'Uno' }, { clave: 'b', nombre: 'Dos' }]} formato={v => String(v)} />)
    expect(html.match(/<polyline/g)).toHaveLength(2)
    expect(html).toContain('Uno')
    expect(html).toContain('Dos: 2')
    expect(html).not.toMatch(/#[0-9a-f]{3,6}\b/i)
  })
})

describe('aviso de versión nueva (D7)', () => {
  it('encuentra el archivo principal de cada página', () => {
    const html = '<script src="/admin/tema-inicial.js"></script><script type="module" crossorigin src="/recursos/admin-Cn-chHCd.js"></script>'
    expect(archivoPrincipal(html, 'admin')).toBe('/recursos/admin-Cn-chHCd.js')
    expect(archivoPrincipal(html, 'suscripcion')).toBeNull()
    expect(archivoPrincipal('<script src="/src/main.tsx">', 'admin')).toBeNull()
  })
})

describe('ayuda en cada pantalla (D8)', () => {
  it('dibuja el título y cada botón con lo que hace', () => {
    const html = renderToStaticMarkup(<GuiaAyuda titulo="Qué se hace" acciones={[{ boton: 'Guardar', hace: 'Guarda.' }]}><p>Texto</p></GuiaAyuda>)
    expect(html).toContain('<details class="ayuda">')
    expect(html).toContain('<dt>Guardar</dt><dd>Guarda.</dd>')
  })
  it('toda pantalla del panel tiene su GuiaAyuda (salvo el ingreso)', () => {
    const dir = join(import.meta.dirname, '..', 'src', 'paginas')
    const sin = readdirSync(dir).filter(a => a.endsWith('.tsx') && a !== 'Ingresar.tsx')
      .filter(a => !readFileSync(join(dir, a), 'utf8').includes('<GuiaAyuda'))
    expect(sin).toEqual([])
  })
  it('la sección Servidor está en el menú', () => {
    expect(SECCIONES).toContain('servidor')
  })
})
