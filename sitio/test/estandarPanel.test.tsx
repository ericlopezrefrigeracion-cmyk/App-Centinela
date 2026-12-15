// Superadmin igual que los demás paneles (ESTANDARES.md D, revisión del 10/12/2026): nombres y orden del menú, la
// tarjeta de ARCA que de verdad se dibuja en Integraciones (antes se importaba y nunca se mostraba), la Bitácora (D2)
// y las ayudas que se ocultan todas con una X (D8). Desde el 12/12/2026 el tema y las ayudas no van en el pie del menú:
// están en Preferencias, arriba de todo en Parámetros. Los valores esperados se escriben a mano.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { cambiarAyudas, cargarAyudas, GuiaAyuda } from '../src/componentes/GuiaAyuda'
import { SECCIONES } from '../src/lib/navegacion'
import { consultaBitacora, detalleTexto } from '../src/paginas/Bitacora'
import { resumenArca } from '../src/paginas/FacturacionArca'

const fuente = (archivo: string) => readFileSync(join(import.meta.dirname, '..', 'src', archivo), 'utf8')

describe('menú (D11): nombres y orden de los demás paneles', () => {
  it('lo del negocio arriba y al final Correo, Parámetros, Integraciones, Bitácora y Servidor', () => {
    expect([...SECCIONES]).toEqual(['clientes', 'bajas', 'avisos', 'registros', 'correo', 'parametros', 'integraciones', 'bitacora', 'servidor'])
    const app = fuente('App.tsx')
    const textos = [...app.matchAll(/texto: '([^']+)'/g)].map(m => m[1])
    expect(textos).toEqual(['Clientes', 'Bajas', 'Avisos', 'Registros', 'Correo', 'Parámetros', 'Integraciones', 'Bitácora', 'Servidor'])
  })
  it('usa el componente común y lleva en el pie solo el usuario y Salir, sin el tema ni las ayudas', () => {
    const app = fuente('App.tsx')
    expect(app).toContain("from './componentes/MenuLateral'")
    // El pie: lo que va entre `pie={` y el cierre de las propiedades del menú.
    const pie = app.slice(app.indexOf('pie={'), app.indexOf('<main className="contenido">'))
    expect(pie).toContain('<p className="pie-usuario">{usuario.email} · con doble factor</p>')
    expect(pie).toMatch(/Salir<\/button>/)
    expect(pie).not.toMatch(/SelectorTema|InterruptorAyudas|Preferencias/)
    expect(app).not.toContain('barraMovil=')
  })
  it('Preferencias (el tema y las ayudas) está una sola vez: en Parámetros, arriba de todo', () => {
    const app = fuente('App.tsx')
    expect(app.match(/<SelectorTema /g)).toHaveLength(1)
    expect(app.match(/<InterruptorAyudas \/>/g)).toHaveLength(1)
    expect(app).toMatch(/seccion === 'parametros' && \(\s*<Configuracion preferencias=\{<Preferencias tema=\{<SelectorTema actual=\{tema\} alCambiar=\{[^}]+\}\)\} \/>\} ayudas=\{<InterruptorAyudas \/>\} \/>\} \/>/)
    const parametros = fuente('paginas/Configuracion.tsx')
    // Después de la ayuda y antes de la primera tarjeta; también mientras los parámetros cargan.
    expect(parametros.match(/\{preferencias\}/g)).toHaveLength(2)
    const dibujada = parametros.lastIndexOf('{preferencias}')
    expect(dibujada).toBeGreaterThan(parametros.indexOf('</GuiaAyuda>'))
    expect(dibujada).toBeLessThan(parametros.indexOf('<ConfigComercial '))
    expect(parametros.indexOf('<section className="tarjeta">')).toBeGreaterThan(dibujada)
  })
  it('el interruptor dice "Mostrar las ayudas" y la X de una ayuda avisa dónde se vuelven a mostrar', () => {
    const guia = fuente('componentes/GuiaAyuda.tsx')
    expect(guia).toContain('<span>Mostrar las ayudas</span>')
    expect(guia).toContain('se vuelven a mostrar desde Preferencias, en Parámetros')
  })
  it('el menú es oscuro en los dos temas: las variables --ml-* solo están una vez, en :root', () => {
    const css = fuente('estilos.css')
    expect(css.match(/--ml-fondo:/g)).toHaveLength(1)
  })
})

describe('ARCA en Integraciones', () => {
  it('la tarjeta se dibuja (no solo se importa) y el semáforo lleva a ella', () => {
    const integraciones = fuente('paginas/Integraciones.tsx')
    expect(integraciones).toMatch(/<FacturacionArca\b/)
    expect(integraciones).toContain('href="#arca"')
    expect(fuente('paginas/FacturacionArca.tsx')).toContain('id="arca"')
  })
  it('la ayuda nombra los servicios de ARCA y el servicio web de facturación', () => {
    const arca = fuente('paginas/FacturacionArca.tsx')
    for (const texto of ['Administración de Certificados Digitales', 'Administrador de Relaciones de Clave Fiscal', 'Nueva Relación', 'wsfe', 'Administración de puntos de venta y domicilios', 'A/B/M de puntos de ventas', 'Webservices']) {
      expect(arca).toContain(texto)
    }
  })
  it('el resumen dice qué falta y avisa el vencimiento', () => {
    const base = { lista: false, csrGenerado: false, certificadoCargado: false, diasParaVencer: null, datos: null }
    expect(resumenArca(base).texto).toContain('paso 1')
    expect(resumenArca({ ...base, csrGenerado: true }).texto).toContain('Falta el certificado')
    expect(resumenArca({ ...base, csrGenerado: true, certificadoCargado: true, diasParaVencer: 400 }).texto).toContain('paso 3')
    expect(resumenArca({ ...base, lista: true, csrGenerado: true, certificadoCargado: true, diasParaVencer: 400 }).tipo).toBe('ok')
    // 30 días o menos: rojo con los días que faltan; vencido: rojo.
    const pronto = resumenArca({ ...base, lista: true, csrGenerado: true, certificadoCargado: true, diasParaVencer: 12 })
    expect(pronto.tipo).toBe('error')
    expect(pronto.texto).toContain('12 días')
    expect(resumenArca({ ...base, lista: true, csrGenerado: true, certificadoCargado: true, diasParaVencer: -1 }).texto).toContain('venció')
  })
})

describe('Bitácora (D2)', () => {
  it('arma la consulta sin los filtros vacíos y con "Ver más"', () => {
    expect(consultaBitacora({ desde: '', hasta: '', accion: '', buscar: '' })).toBe('/admin/bitacora')
    expect(consultaBitacora({ desde: '2026-12-01', hasta: '', accion: 'accesos', buscar: ' ip ' }, 42)).toBe('/admin/bitacora?desde=2026-12-01&accion=accesos&buscar=ip&antesDe=42')
  })
  it('el detalle en una línea', () => {
    expect(detalleTexto({ motivo: 'contrasena', puntoVenta: 7 })).toBe('motivo: contrasena · puntoVenta: 7')
    expect(detalleTexto(null)).toBe('')
  })
})

describe('ayudas (D8)', () => {
  afterEach(() => cargarAyudas(true, null))
  const ayuda = () => renderToStaticMarkup(<GuiaAyuda titulo="Qué se hace"><p>Texto</p></GuiaAyuda>)
  it('sin sesión se ven siempre y sin X', () => {
    cargarAyudas(true, null)
    expect(ayuda()).toContain('Qué se hace')
    expect(ayuda()).not.toContain('Ocultar las ayudas')
  })
  it('con sesión llevan la X; ocultarlas las saca de todas las pantallas y se guarda', async () => {
    const guardadas: boolean[] = []
    cargarAyudas(true, async m => { guardadas.push(m) })
    expect(ayuda()).toContain('aria-label="Ocultar las ayudas"')
    await cambiarAyudas(false)
    expect(ayuda()).toBe('')
    expect(guardadas).toEqual([false])
  })
  it('si no se pudo guardar, vuelven a verse y avisa', async () => {
    cargarAyudas(true, async () => { throw new Error('sin red') })
    await cambiarAyudas(false)
    expect(ayuda()).toContain('No se pudieron ocultar las ayudas')
  })
})
