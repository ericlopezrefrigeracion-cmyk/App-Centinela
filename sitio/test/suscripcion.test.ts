// La página de la suscripción (08/12/2026): usa la misma clave del token que la app de la raíz, y la factura impresa
// va escapada y sin scripts (hereda la CSP), con el QR de ARCA.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CLAVE_TOKEN } from '../src/suscripcion/clienteApi'
import { htmlFactura, qrSvg, type FacturaVista } from '../src/suscripcion/factura'

describe('sesión de la app', () => {
  it('la clave del token es la de la app (src/lib/almacenamiento.ts con el prefijo de src/lib/modo.ts)', () => {
    const modo = readFileSync(join(import.meta.dirname, '..', '..', 'src', 'lib', 'modo.ts'), 'utf8')
    const almacenamiento = readFileSync(join(import.meta.dirname, '..', '..', 'src', 'lib', 'almacenamiento.ts'), 'utf8')
    expect(modo).toMatch(/ES_DEMO \? 'centinela_demo_' : 'centinela_'/)
    expect(almacenamiento).toMatch(/token: `\$\{PREFIJO_SESION\}token`/)
    expect(CLAVE_TOKEN).toBe('centinela_token')
  })
})

const factura: FacturaVista = {
  id: 'f', nombre: 'Factura B 00007-00000001', fecha: '2026-12-10', total: 252000, receptor: 'Ana <script>alert(1)</script>',
  periodo: { desde: '2026-12-10', hasta: '2027-12-09' }, archivo: 'Factura-B.pdf',
  representacion: {
    encabezado: { letra: 'B', codigo: 'COD. 06', nombre: 'FACTURA', numero: '00007-00000001', copia: 'ORIGINAL', fechaEmision: '10/12/2026', renglones: [{ etiqueta: 'Punto de Venta', valor: '00007' }] },
    emisor: { nombre: 'Centinela', renglones: [{ etiqueta: 'CUIT', valor: '20-32292512-4' }] },
    receptor: { nombre: 'Ana <img src=x onerror=alert(1)>', renglones: [{ etiqueta: 'DNI', valor: '30123456' }] },
    asociado: null, servicio: [{ etiqueta: 'Período facturado desde', valor: '10/12/2026' }],
    importes: [{ etiqueta: 'IVA contenido', valor: '$ 43.735,54' }, { etiqueta: 'Importe total', valor: '$ 252.000,00', total: true }],
    leyendas: ['Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)'], autorizacion: { leyenda: 'Comprobante Autorizado', renglones: [{ etiqueta: 'CAE N°', valor: '76123456789012' }] },
    qr: { url: 'https://www.afip.gob.ar/fe/qr/?p=eyJ2ZXIiOjF9' },
  },
}

describe('factura impresa', () => {
  it('escapa todo el texto y no lleva scripts ni manejadores', () => {
    const html = htmlFactura(factura)
    expect(html).not.toMatch(/<script/i)
    expect(html).not.toMatch(/<img/i)
    expect(html).not.toMatch(/<[^>]*(onerror|onclick)=/i)
    expect(html).toContain('Ana &lt;img src=x onerror=alert(1)&gt;')
    expect(html).toContain('$ 252.000,00')
    expect(html).toContain('del 10/12/2026 al 09/12/2027')
    expect(html).toContain('@page { size: A4')
  })
  it('el QR es un SVG cuadrado con fondo blanco', () => {
    const svg = qrSvg('https://www.afip.gob.ar/fe/qr/?p=eyJ2ZXIiOjF9', 100)
    expect(svg).toMatch(/^<svg [^>]*width="100" height="100"/)
    expect(svg).toContain('fill="#ffffff"')
    expect((svg.match(/<rect /g) ?? []).length).toBeGreaterThan(50)
  })
})
