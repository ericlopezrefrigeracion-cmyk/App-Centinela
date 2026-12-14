// Representación impresa de comprobantes de ARCA. Los esperados están escritos a mano (no copiados de lo que
// devuelve el código): el primero es el ejemplo oficial de la especificación del QR de ARCA, letra por letra; los
// demás son JSON armados a mano y pasados a base64 con Buffer (otra implementación, la de Node).
import { describe, expect, it } from 'vitest'
import {
  base64, datosQr, desdeBase64, faltantesEmisor, fechaArgentina, formatearImporte, leerUrlQr, nombreArchivoComprobante, representacionArca, urlQr,
  type ComprobanteArca,
} from '../src/lib/comprobanteArca'

// Ejemplo oficial (https://www.afip.gob.ar/fe/qr/documentos/QRespecificaciones.pdf, "Texto codificado en el QR").
const URL_OFICIAL = 'https://www.afip.gob.ar/fe/qr/?p=eyJ2ZXIiOjEsImZlY2hhIjoiMjAyMC0xMC0xMyIsImN1aXQiOjMwMDAwMDAwMDA3LCJwdG9WdGEiOjEwLCJ0aXBvQ21wIjoxLCJucm9DbXAiOjk0LCJpbXBvcnRlIjoxMjEwMCwibW9uZWRhIjoiRE9MIiwiY3R6Ijo2NSwidGlwb0RvY1JlYyI6ODAsIm5yb0RvY1JlYyI6MjAwMDAwMDAwMDEsInRpcG9Db2RBdXQiOiJFIiwiY29kQXV0Ijo3MDQxNzA1NDM2NzQ3Nn0='
const JSON_OFICIAL = '{"ver":1,"fecha":"2020-10-13","cuit":30000000007,"ptoVta":10,"tipoCmp":1,"nroCmp":94,"importe":12100,"moneda":"DOL","ctz":65,"tipoDocRec":80,"nroDocRec":20000000001,"tipoCodAut":"E","codAut":70417054367476}'

const decodificar = (url: string) => Buffer.from(url.split('?p=')[1]!, 'base64').toString('utf8')

describe('QR de la RG 4892', () => {
  it('reproduce el ejemplo oficial de ARCA (factura A en dólares)', () => {
    const url = urlQr({
      fechaEmision: '20201013', cuitEmisor: '30-00000000-7', puntoVenta: 10, tipo: 1, numero: 94, importeTotal: '12100.00',
      moneda: 'DOL', cotizacion: 65, docTipo: 80, docNro: '20000000001', codigoAutorizacion: '70417054367476',
    })
    expect(url).toBe(URL_OFICIAL)
    expect(decodificar(url)).toBe(JSON_OFICIAL)
  })

  it('factura B a consumidor final: 99 y 0 tal como se informaron, importe con decimales', () => {
    const esperado = '{"ver":1,"fecha":"2026-11-20","cuit":20111111112,"ptoVta":6,"tipoCmp":6,"nroCmp":15,"importe":1210.5,"moneda":"PES","ctz":1,"tipoDocRec":99,"nroDocRec":0,"tipoCodAut":"E","codAut":76123456789012}'
    const url = urlQr({
      fechaEmision: '20261120', cuitEmisor: '20111111112', puntoVenta: 6, tipo: 6, numero: 15, importeTotal: '1210.50',
      moneda: 'PES', cotizacion: 1, docTipo: 99, docNro: 0, codigoAutorizacion: '76123456789012',
    })
    expect(url).toBe(`https://www.afip.gob.ar/fe/qr/?p=${Buffer.from(esperado).toString('base64')}`)
  })

  it('factura C sin receptor identificado: no lleva tipoDocRec ni nroDocRec', () => {
    const esperado = '{"ver":1,"fecha":"2026-01-05","cuit":27222222223,"ptoVta":3,"tipoCmp":11,"nroCmp":1,"importe":5000,"moneda":"PES","ctz":1,"tipoCodAut":"E","codAut":75000000000001}'
    const d = datosQr({ fechaEmision: '2026-01-05', cuitEmisor: 27222222223, puntoVenta: 3, tipo: 11, numero: 1, importeTotal: 5000, moneda: 'PES', cotizacion: '1', codigoAutorizacion: '75000000000001' })
    expect(JSON.stringify(d)).toBe(esperado)
  })

  it('nota de crédito A: tipo 3, CUIT del receptor', () => {
    const esperado = '{"ver":1,"fecha":"2026-11-18","cuit":20111111112,"ptoVta":6,"tipoCmp":3,"nroCmp":4,"importe":121,"moneda":"PES","ctz":1,"tipoDocRec":80,"nroDocRec":30712345671,"tipoCodAut":"E","codAut":76000000000004}'
    const url = urlQr({ fechaEmision: '20261118', cuitEmisor: '20111111112', puntoVenta: 6, tipo: 3, numero: 4, importeTotal: '121', moneda: 'PES', cotizacion: 1, docTipo: 80, docNro: '30-71234567-1', codigoAutorizacion: '76000000000004' })
    expect(decodificar(url)).toBe(esperado)
  })

  it('base64 → JSON: decodifica el ejemplo oficial y lee la URL', () => {
    expect(desdeBase64(URL_OFICIAL.split('?p=')[1]!)).toBe(JSON_OFICIAL)
    expect(base64(JSON_OFICIAL)).toBe(URL_OFICIAL.split('?p=')[1])
    expect(leerUrlQr(URL_OFICIAL)).toEqual(JSON.parse(JSON_OFICIAL))
    expect(leerUrlQr('https://otro.sitio/?p=abc')).toBeNull()
    // Con 1 y 2 bytes de relleno.
    expect(base64('ab')).toBe('YWI=')
    expect(base64('a')).toBe('YQ==')
    expect(desdeBase64('YWI=')).toBe('ab')
  })

  it('rechaza lo que no se puede imprimir: CAE corto, CUIT corto, fecha imposible, más de 2 decimales', () => {
    const base = { fechaEmision: '20261120', cuitEmisor: '20111111112', puntoVenta: 6, tipo: 6, numero: 1, importeTotal: '1', moneda: 'PES', cotizacion: 1, codigoAutorizacion: '76123456789012' }
    expect(() => datosQr({ ...base, codigoAutorizacion: '123' })).toThrow(/CAE/)
    expect(() => datosQr({ ...base, cuitEmisor: '2011' })).toThrow(/CUIT/)
    expect(() => datosQr({ ...base, fechaEmision: '20260231' })).toThrow(/Fecha/)
    expect(() => datosQr({ ...base, importeTotal: '10.005' })).toThrow(/2 decimales/)
  })
})

describe('formatos', () => {
  it('fecha de ARCA a dd/mm/aaaa sin tocar la zona; importes con coma, miles y signo menos', () => {
    expect(fechaArgentina('20261120')).toBe('20/11/2026')
    expect(fechaArgentina('2024-02-29')).toBe('29/02/2024')
    expect(formatearImporte('1234567.5')).toBe('$ 1.234.567,50')
    expect(formatearImporte(-12.3)).toBe('−$ 12,30')
    expect(formatearImporte('-0.00')).toBe('$ 0,00')
    expect(formatearImporte(-5, { menos: '-', simbolo: 'US$' })).toBe('-US$ 5,00')
    expect(nombreArchivoComprobante(8, 6, 3)).toBe('nota-credito-B-00006-00000003.pdf')
  })
})

const emisorCompleto = {
  razonSocial: 'PÉREZ JUAN', nombreFantasia: 'Clima Pérez', domicilioComercial: 'España 366 - Laboulaye, Córdoba', condicionIva: 'IVA Responsable Inscripto',
  cuit: '20111111112', ingresosBrutos: '280-123456-7', inicioActividades: '2015-03-01',
}

const facturaA: ComprobanteArca = {
  tipo: 1, puntoVenta: 6, numero: 12, fechaEmision: '20261120',
  emisor: emisorCompleto,
  receptor: { nombre: 'Frío SRL', docTipo: 80, docNro: '30712345671', condicionIva: 'IVA Responsable Inscripto', domicilio: 'San Martín 1, Río Cuarto' },
  importes: { total: '121.00', neto: '100.00', alicuotas: [{ porcentaje: 21, importe: '21.00' }] },
  cae: '76123456789012', caeVencimiento: '20261130',
}

describe('representación', () => {
  it('factura A completa: encabezado, emisor, receptor, importes, CAE y nada faltante', () => {
    const r = representacionArca(facturaA)
    expect(r.encabezado).toMatchObject({ letra: 'A', codigo: 'COD. 01', nombre: 'FACTURA', numero: '00006-00000012', copia: 'ORIGINAL', fechaEmision: '20/11/2026' })
    expect(r.emisor.nombre).toBe('Clima Pérez')
    expect(r.emisor.renglones).toEqual([
      { etiqueta: 'Razón Social', valor: 'PÉREZ JUAN' },
      { etiqueta: 'Domicilio Comercial', valor: 'España 366 - Laboulaye, Córdoba' },
      { etiqueta: 'Condición frente al IVA', valor: 'IVA Responsable Inscripto' },
      { etiqueta: 'CUIT', valor: '20-11111111-2' },
      { etiqueta: 'Ingresos Brutos', valor: '280-123456-7' },
      { etiqueta: 'Fecha de Inicio de Actividades', valor: '01/03/2015' },
    ])
    expect(r.receptor.renglones[0]).toEqual({ etiqueta: 'CUIT', valor: '30-71234567-1' })
    expect(r.importes).toEqual([
      { etiqueta: 'Importe Neto Gravado', valor: '$ 100,00' },
      { etiqueta: 'IVA 21%', valor: '$ 21,00' },
      { etiqueta: 'Importe Total', valor: '$ 121,00', total: true },
    ])
    expect(r.autorizacion.renglones).toEqual([{ etiqueta: 'CAE N°', valor: '76123456789012' }, { etiqueta: 'Fecha de Vto. de CAE', valor: '30/11/2026' }])
    expect(r.leyendas).toEqual([])
    expect(r.faltantes).toEqual([])
    expect(r.qr.datos.fecha).toBe('2026-11-20')
  })

  it('factura B: leyendas de transparencia fiscal con el IVA contenido que pasó el proyecto', () => {
    const r = representacionArca({
      ...facturaA, tipo: 6, receptor: { docTipo: 99, docNro: 0 }, importes: { total: '1210.50', ivaContenido: '210.09' },
    })
    expect(r.receptor.nombre).toBe('Consumidor Final')
    expect(r.receptor.renglones).toEqual([{ etiqueta: 'Condición frente al IVA', valor: 'Consumidor Final' }])
    expect(r.leyendas).toEqual([
      'Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)',
      'IVA Contenido: $ 210,09',
      'Otros Impuestos Nacionales Indirectos: $ 0,00',
    ])
    expect(r.importes).toEqual([{ etiqueta: 'Importe Total', valor: '$ 1.210,50', total: true }])
    expect(r.faltantes).toEqual([])
  })

  it('nota de crédito: comprobante asociado; sin él, queda en faltantes', () => {
    const nc = { ...facturaA, tipo: 3, numero: 4, asociado: { tipo: 1, puntoVenta: 6, numero: 12, fechaEmision: '20261120' } }
    expect(representacionArca(nc).asociado).toBe('Factura A N° 00006-00000012 del 20/11/2026')
    expect(representacionArca(nc).encabezado).toMatchObject({ nombre: 'NOTA DE CRÉDITO', codigo: 'COD. 03' })
    expect(representacionArca({ ...nc, asociado: null }).faltantes.map((f) => f.campo)).toContain('asociado')
  })

  it('emisor incompleto: el renglón no sale (no se inventa) y queda en faltantes', () => {
    const r = representacionArca({ ...facturaA, emisor: { cuit: '20111111112', razonSocial: 'PÉREZ JUAN' } })
    expect(r.emisor.renglones.map((x) => x.etiqueta)).toEqual(['CUIT'])
    expect(r.faltantes.map((f) => f.campo)).toEqual(['emisor.domicilioComercial', 'emisor.condicionIva', 'emisor.ingresosBrutos', 'emisor.inicioActividades'])
    expect(faltantesEmisor(emisorCompleto)).toEqual([])
  })

  it('tipo desconocido: error (nunca un comprobante a medias)', () => {
    expect(() => representacionArca({ ...facturaA, tipo: 999 })).toThrow(/desconocido/)
  })
})
