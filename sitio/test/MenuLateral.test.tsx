// Menú lateral (ESTANDARES D11): la lógica sin pantalla y lo que se dibuja. Con renderToStaticMarkup para que corra
// igual en los proyectos con jsdom y en los que no lo tienen. Los valores esperados se escriben a mano.
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MenuLateral } from '../src/componentes/MenuLateral'
import {
  entradaActiva, grupoDeLaActiva, guardarAchicado, leerAchicado, textoContador, totalGrupo, type AlmacenPreferencia, type ElementoMenu,
} from '../src/componentes/menuLateralEstado'

function almacenDePrueba(inicial: Record<string, string> = {}): AlmacenPreferencia & { datos: Record<string, string> } {
  const datos = { ...inicial }
  return { datos, getItem: (k) => datos[k] ?? null, setItem: (k, v) => { datos[k] = v } }
}
const roto: AlmacenPreferencia = { getItem: () => { throw new Error('bloqueado') }, setItem: () => { throw new Error('bloqueado') } }

const ICONOS = { menu: <svg data-i="menu" />, cerrar: <svg data-i="cerrar" />, achicar: <svg data-i="achicar" />, grupo: <svg data-i="grupo" /> }

const ELEMENTOS: ElementoMenu[] = [
  { id: 'inicio', texto: 'Inicio', icono: <svg />, a: '/admin', activo: false },
  { id: 'pedidos', texto: 'Pedidos', icono: <svg />, a: '/admin/pedidos', activo: true, contador: 3 },
  { id: 'correo', texto: 'Correo', icono: <svg />, activo: false, contador: 250, alElegir: () => {} },
]
const CON_GRUPOS: ElementoMenu[] = [
  { id: 'tablero', texto: 'Tablero', icono: <svg />, a: '/tablero', activo: false },
  { id: 'taller', texto: 'Taller', icono: <svg />, entradas: [
    { id: 'agenda', texto: 'Agenda', icono: <svg />, a: '/agenda', activo: false, contador: 2 },
    { id: 'ordenes', texto: 'Órdenes', icono: <svg />, a: '/ordenes', activo: true, contador: 5 },
  ] },
  { id: 'compras', texto: 'Compras', icono: <svg />, entradas: [
    { id: 'stock', texto: 'Stock', icono: <svg />, a: '/stock', activo: false, contador: 4 },
  ] },
  { id: 'vacio', texto: 'Vacío', icono: <svg />, entradas: [] },
]

const dibujar = (elementos: ElementoMenu[], almacen: AlmacenPreferencia | null = almacenDePrueba()) => renderToStaticMarkup(
  <MenuLateral etiqueta="Secciones del panel" elementos={elementos} marca={<b>Marca</b>} marcaCorta={<b>M</b>} claveGuardado="prueba.menu"
    iconos={ICONOS} almacen={almacen} pie={(achicado) => <span>{achicado ? 'pie-chico' : 'pie-grande'}</span>}>
    <p>Contenido</p>
  </MenuLateral>,
)

describe('contadores', () => {
  it('nada sin pendientes, el número tal cual hasta 99 y 99+ desde 100', () => {
    expect(textoContador(0)).toBeNull()
    expect(textoContador(undefined)).toBeNull()
    expect(textoContador(-2)).toBeNull()
    expect(textoContador(7)).toBe('7')
    expect(textoContador(99)).toBe('99')
    expect(textoContador(100)).toBe('99+')
  })
  it('el grupo suma los de sus secciones (2 + 5 = 7)', () => {
    expect(totalGrupo(CON_GRUPOS[1] as never)).toBe(7)
  })
})

describe('sección activa y grupos', () => {
  it('encuentra la activa suelta o dentro de un grupo, y el grupo que la tiene', () => {
    expect(entradaActiva(ELEMENTOS)?.id).toBe('pedidos')
    expect(entradaActiva(CON_GRUPOS)?.id).toBe('ordenes')
    expect(grupoDeLaActiva(CON_GRUPOS)).toBe('taller')
    expect(grupoDeLaActiva(ELEMENTOS)).toBeUndefined()
  })
})

describe('preferencia de achicado', () => {
  it('se guarda como "1" o "0" y se lee igual', () => {
    const a = almacenDePrueba()
    expect(leerAchicado('k', a)).toBe(false)
    guardarAchicado('k', true, a)
    expect(a.datos.k).toBe('1')
    expect(leerAchicado('k', a)).toBe(true)
    guardarAchicado('k', false, a)
    expect(a.datos.k).toBe('0')
  })
  it('con el almacenamiento bloqueado no rompe: se toma abierto y guardar no hace nada', () => {
    expect(leerAchicado('k', roto)).toBe(false)
    expect(() => guardarAchicado('k', true, roto)).not.toThrow()
    expect(leerAchicado('k', null)).toBe(false)
  })
})

describe('lo que se dibuja', () => {
  it('un nav con nombre, la activa con aria-current y solo ella', () => {
    const html = dibujar(ELEMENTOS)
    expect(html).toContain('<nav class="ml-nav" aria-label="Secciones del panel">')
    expect(html.match(/aria-current="page"/g)).toHaveLength(1)
    expect(html).toMatch(/<a href="\/admin\/pedidos" class="ml-entrada" aria-current="page">/)
    expect(html).toContain('<a href="/admin" class="ml-entrada">')
  })
  it('sin dirección es un botón, y los contadores van al lado (250 → 99+)', () => {
    const html = dibujar(ELEMENTOS)
    expect(html).toMatch(/<button type="button" class="ml-entrada">.*Correo<\/span><span class="ml-contador">99\+<\/span><\/button>/)
    expect(html).toMatch(/Pedidos<\/span><span class="ml-contador">3<\/span>/)
  })
  it('el botón del celular dice qué hace y a qué menú abre, y arranca cerrado', () => {
    const html = dibujar(ELEMENTOS)
    const id = html.match(/<aside id="([^"]+)"/)![1]
    expect(html).toContain(`aria-label="Abrir el menú" aria-expanded="false" aria-controls="${id}"`)
    expect(html).not.toContain('data-abierto')
    expect(html).not.toContain('ml-velo')
    expect(html).toContain('aria-label="Cerrar el menú"')
  })
  it('achicado (guardado en el navegador): data-achicado, marca corta, nombres al pasar el mouse y el pie chico', () => {
    const html = dibujar(ELEMENTOS, almacenDePrueba({ 'prueba.menu': '1' }))
    expect(html).toContain('data-achicado=""')
    expect(html).toContain('<div class="ml-marca"><b>M</b></div>')
    expect(html).toContain('title="Pedidos"')
    expect(html).toContain('pie-chico')
    expect(html).toContain('aria-pressed="true"')
  })
  it('sin preferencia: con los nombres, la marca entera y el pie grande', () => {
    const html = dibujar(ELEMENTOS)
    expect(html).not.toContain('data-achicado')
    expect(html).toContain('<div class="ml-marca"><b>Marca</b></div>')
    expect(html).not.toContain('title="Pedidos"')
    expect(html).toContain('pie-grande')
    expect(html).toContain('aria-pressed="false"')
  })
  it('grupos: el de la activa abierto, los demás cerrados con la suma de sus contadores; los vacíos no se dibujan', () => {
    const html = dibujar(CON_GRUPOS)
    expect(html).toMatch(/aria-expanded="true"[^>]*>.*?Taller<\/span><span class="ml-flecha"/)
    expect(html).toMatch(/aria-expanded="false"[^>]*>.*?Compras<\/span><span class="ml-contador">4<\/span>/)
    // Cerrado, sus secciones no se dibujan; el abierto sí.
    expect(html).not.toContain('Stock')
    expect(html).toMatch(/<ul id="[^"]+" class="ml-subgrupo">.*Agenda/)
    expect(html).not.toContain('Vacío')
  })
  it('con la base del router ("/app"), el href la lleva', () => {
    const html = renderToStaticMarkup(
      <MenuLateral etiqueta="Panel" elementos={ELEMENTOS} marca="Marca" claveGuardado="k" iconos={ICONOS} almacen={null} prefijo="/app"><p /></MenuLateral>,
    )
    expect(html).toContain('<a href="/app/admin/pedidos" class="ml-entrada" aria-current="page">')
  })
  it('el contenido va en su propio bloque, sin inert con el menú cerrado', () => {
    expect(dibujar(ELEMENTOS)).toContain('<div class="ml-contenido"><p>Contenido</p></div>')
  })
})

describe('achicado con grupos', () => {
  it('se ven las secciones de todos los grupos (también de los cerrados)', () => {
    const html = dibujar(CON_GRUPOS, almacenDePrueba({ 'prueba.menu': '1' }))
    expect(html).toContain('Stock')
    expect(html).toContain('Agenda')
    expect(html).toContain('title="Stock"')
  })
})

describe('color propio del contador', () => {
  it('con colorContador lleva ese fondo y texto; sin él, los colores de siempre (sin style)', () => {
    const html = dibujar([
      { id: 'wa', texto: 'WhatsApp', icono: <svg />, a: '/whatsapp', activo: false, contador: 5, colorContador: { fondo: 'var(--c-green-500)', texto: 'white' } },
      { id: 'email', texto: 'Bandejas', icono: <svg />, a: '/email', activo: false, contador: 2 },
    ])
    expect(html).toContain('<span class="ml-contador" style="background:var(--c-green-500);color:white">5</span>')
    expect(html).toContain('<span class="ml-contador">2</span>')
  })
})
