// Lo comercial, las cuentas puras (08/12/2026). Los esperados están hechos a mano: $21.000 × 12 meses = $252.000 por
// equipo por año; nunca se copian de lo que devuelve el código.
import { describe, expect, it } from 'vitest'
import { avisoFinSinCargo, descuentoPara, totalPedido, COMERCIAL_INICIAL } from '../src/comercial/precio'
import { origenDelCliente } from '../src/comercial/clientes'
import { ALFABETO_LICENCIA, bitsLicencia, codigoLicencia, codigoParaMostrar, esDeEquipo, LARGO_LICENCIA, serieNormalizada } from '../src/comercial/licencias'
import { motivoParaCancelar, esDeLaApp } from '../src/comercial/pendientesMP'
import { estadoCliente } from '../src/comercial/metricas'
import { tipoFacturaPara, importesDe } from '../src/comercial/facturas'
import { textoEmailBaja } from '../src/comercial/bajas'
import { intervalosCortados } from '../src/comercial/acceso'
import { fechaVisible, msDeFechaTelemet, rangoVisible, restar, vigenciaDeEquipo } from '../src/comercial/vigencia'
import { formatearPesos, sumarMesesFecha, sumarDiasFecha } from '../src/lib/fecha'

describe('precio de la suscripción anual', () => {
  it('de entrada: $21.000 por mes, 12 meses, sin descuento', () => {
    expect(COMERCIAL_INICIAL.precioMensual).toBe(21000)
    expect(COMERCIAL_INICIAL.meses).toBe(12)
    expect(COMERCIAL_INICIAL.descuentos).toEqual([])
    const uno = totalPedido(1, COMERCIAL_INICIAL)
    expect(uno.precioPeriodo).toBe(252000)
    expect(uno.total).toBe(252000)
    // 3 equipos: 3 × 252.000 = 756.000
    expect(totalPedido(3, COMERCIAL_INICIAL)).toEqual({ cantidad: 3, precioPeriodo: 252000, subtotal: 756000, descuentoPct: 0, descuento: 0, porEquipo: 252000, total: 756000 })
  })

  it('descuento por cantidad: el escalón más alto alcanzado', () => {
    const c = { precioMensual: 21000, meses: 12, descuentos: [{ desde: 10, porcentaje: 15 }, { desde: 5, porcentaje: 10 }] }
    // 4 equipos: sin descuento, 4 × 252.000 = 1.008.000
    expect(totalPedido(4, c).total).toBe(1008000)
    // 5 equipos: cada uno 252.000 − 10 % (25.200) = 226.800; 5 × 226.800 = 1.134.000 (descuento 126.000)
    expect(totalPedido(5, c)).toMatchObject({ subtotal: 1260000, descuentoPct: 10, descuento: 126000, porEquipo: 226800, total: 1134000 })
    // 12 equipos: cada uno 252.000 − 15 % (37.800) = 214.200; 12 × 214.200 = 2.570.400 (descuento 453.600)
    expect(totalPedido(12, c)).toMatchObject({ subtotal: 3024000, descuentoPct: 15, descuento: 453600, porEquipo: 214200, total: 2570400 })
    expect(descuentoPara(9, c.descuentos)).toBe(10)
  })

  it('redondea al centavo por equipo: $1.000,55 por mes × 12 = $12.006,60; 3 equipos con 7 % = 3 × $11.166,14', () => {
    const c = { precioMensual: 1000.55, meses: 12, descuentos: [{ desde: 3, porcentaje: 7 }] }
    // Por equipo: 12.006,60 × 0,07 = 840,462 → 840,46; 12.006,60 − 840,46 = 11.166,14.
    // Total: 3 × 11.166,14 = 33.498,42; descuento: 36.019,80 − 33.498,42 = 2.521,38.
    expect(totalPedido(3, c)).toMatchObject({ precioPeriodo: 12006.6, subtotal: 36019.8, porEquipo: 11166.14, descuento: 2521.38, total: 33498.42 })
  })

  it('rechaza cantidades que no son enteros positivos', () => {
    expect(() => totalPedido(0, COMERCIAL_INICIAL)).toThrow()
    expect(() => totalPedido(1.5, COMERCIAL_INICIAL)).toThrow()
  })
})

describe('fechas del período y montos', () => {
  it('un año pago: del 10/12/2026 al 09/12/2027; el 31/01 + 1 mes cae el último día de febrero', () => {
    expect(sumarDiasFecha(sumarMesesFecha('2026-12-10', 12), -1)).toBe('2027-12-09')
    expect(sumarMesesFecha('2027-01-31', 1)).toBe('2027-02-28')
    expect(sumarMesesFecha('2028-01-31', 1)).toBe('2028-02-29')
    expect(sumarDiasFecha('2027-12-31', 1)).toBe('2028-01-01')
  })
  it('pesos con punto de miles y coma decimal', () => {
    expect(formatearPesos(252000)).toBe('$ 252.000')
    expect(formatearPesos(1234.5)).toBe('$ 1.234,50')
    expect(formatearPesos(-21000)).toBe('−$ 21.000')
  })
})

describe('cliente que Telemet ya tenía (un año sin cargo)', () => {
  const gratis = { desde: '2026-12-08', hasta: '2027-12-08' }
  const m = { diasMinimosAviso: 7 }
  it('con equipos y sin registro nuevo: existente, sin cargo hasta el 08/12/2027', () => {
    expect(origenDelCliente({ perfilCreadoEn: null, registroCreadoEn: null, equipos: 2, hoy: '2026-12-08', gratis, ...m })).toMatchObject({ origen: 'existente', gratisHasta: '2027-12-08' })
  })
  it('un registro de la landing desde el 08/12/2026: nuevo, aunque ya tenga equipos', () => {
    const r = origenDelCliente({ perfilCreadoEn: null, registroCreadoEn: new Date('2026-12-08T10:00:00-03:00'), equipos: 1, hoy: '2026-12-09', gratis, ...m })
    expect(r).toMatchObject({ origen: 'nuevo', gratisHasta: null })
  })
  it('un registro de antes del inicio (04/12) con equipos: existente', () => {
    const r = origenDelCliente({ perfilCreadoEn: null, registroCreadoEn: new Date('2026-12-05T10:00:00-03:00'), equipos: 1, hoy: '2026-12-09', gratis, ...m })
    expect(r.origen).toBe('existente')
  })
  it('si el perfil trae la fecha de alta, manda la fecha', () => {
    expect(origenDelCliente({ perfilCreadoEn: '2026-12-07T23:59:00-03:00', registroCreadoEn: null, equipos: 0, hoy: '2026-12-09', gratis, ...m }).origen).toBe('existente')
    expect(origenDelCliente({ perfilCreadoEn: '2026-12-08T00:00:00-03:00', registroCreadoEn: null, equipos: 3, hoy: '2026-12-09', gratis, ...m }).origen).toBe('nuevo')
  })
  it('sin equipos ni fecha: nuevo; un cliente de antes que aparece al final o después: 7 días con aviso, nunca un corte de golpe', () => {
    expect(origenDelCliente({ perfilCreadoEn: null, registroCreadoEn: null, equipos: 0, hoy: '2026-12-09', gratis, ...m }).origen).toBe('nuevo')
    // 08/12/2027 + 7 días = 15/12/2027
    expect(origenDelCliente({ perfilCreadoEn: null, registroCreadoEn: null, equipos: 1, hoy: '2027-12-08', gratis, ...m })).toMatchObject({ origen: 'existente', gratisHasta: '2027-12-15' })
    // 05/12/2027: faltan 3 días, menos que el mínimo: 12/12/2027
    expect(origenDelCliente({ perfilCreadoEn: null, registroCreadoEn: null, equipos: 1, hoy: '2027-12-05', gratis, ...m }).gratisHasta).toBe('2027-12-12')
  })
})

describe('licencias: el código no se puede adivinar', () => {
  it('27 caracteres de un alfabeto sin letras que se confundan: al menos 128 bits', () => {
    expect(ALFABETO_LICENCIA).not.toMatch(/[01ILOU]/)
    expect(new Set(ALFABETO_LICENCIA).size).toBe(ALFABETO_LICENCIA.length)
    // 27 × log2(30) = 132,48
    expect(bitsLicencia()).toBeGreaterThanOrEqual(128)
    const c = codigoLicencia()
    expect(c).toHaveLength(LARGO_LICENCIA)
    expect([...c].every(x => ALFABETO_LICENCIA.includes(x))).toBe(true)
  })
  it('no se repiten ni son correlativos', () => {
    const codigos = new Set(Array.from({ length: 2000 }, codigoLicencia))
    expect(codigos.size).toBe(2000)
  })
  it('se muestra en grupos de 4 y la serie se normaliza', () => {
    expect(codigoParaMostrar('ABCDEFGHJ')).toBe('ABCD-EFGH-J')
    expect(serieNormalizada('  cnt 001 ')).toBe('CNT001')
  })
  it('la serie es de un equipo por su id de Telemet o por el código de la etiqueta, escrito como sea', () => {
    const equipo = { id: '3f2a9c1e-0000-4000-8000-000000000001', codigo: '00b20198' }
    expect(esDeEquipo('00B20198', equipo)).toBe(true)
    expect(esDeEquipo(' 00b2 0198 ', equipo)).toBe(true)
    expect(esDeEquipo('3F2A9C1E-0000-4000-8000-000000000001', equipo)).toBe(true)
    expect(esDeEquipo('00B20199', equipo)).toBe(false)
    expect(esDeEquipo(null, equipo)).toBe(false)
    // Sin código (lo último visto de la cuenta, de antes de guardarlo): solo por el id.
    expect(esDeEquipo('00B20198', { id: equipo.id })).toBe(false)
  })
})

describe('suscripciones pendientes de Mercado Pago (E10, 6)', () => {
  const appUrl = 'https://clientes.telemet.com.ar'
  const ahora = new Date('2026-12-20T12:00:00Z')
  const base = { id: 'pre-1', status: 'pending', externalReference: '3f2b8a52-6c1e-4b8e-9d0a-1c2d3e4f5a6b', backUrl: `${appUrl}/suscripcion?pedido=x&equipo=y`, motivo: null, monto: 252000 }
  const equipo = { existe: true, preapprovalId: 'pre-1' }
  it('una autorizada o pausada nunca entra (como la de $39.000 de Eric)', () => {
    expect(motivoParaCancelar({ ...base, status: 'authorized', creada: '2026-11-01T00:00:00Z', monto: 39000 }, { appUrl, ahora, dias: 7, equipo: null })).toBeNull()
    expect(motivoParaCancelar({ ...base, status: 'paused', creada: '2026-11-01T00:00:00Z' }, { appUrl, ahora, dias: 7, equipo: null })).toBeNull()
  })
  it('de otra app (otra dirección o una referencia que no es un equipo): no se toca', () => {
    expect(esDeLaApp({ externalReference: base.externalReference, backUrl: 'https://otra.app/x' }, appUrl)).toBe(false)
    expect(esDeLaApp({ externalReference: '1234', backUrl: base.backUrl }, appUrl)).toBe(false)
  })
  it('huérfana, reemplazada o vencida; nunca una de menos de una hora', () => {
    expect(motivoParaCancelar({ ...base, creada: '2026-12-20T11:30:00Z' }, { appUrl, ahora, dias: 7, equipo: null })).toBeNull()
    expect(motivoParaCancelar({ ...base, creada: '2026-12-20T10:00:00Z' }, { appUrl, ahora, dias: 7, equipo: null })).toBe('sin_cuenta')
    expect(motivoParaCancelar({ ...base, creada: '2026-12-20T10:00:00Z' }, { appUrl, ahora, dias: 7, equipo: { existe: true, preapprovalId: 'pre-2' } })).toBe('reemplazada')
    expect(motivoParaCancelar({ ...base, creada: '2026-12-19T10:00:00Z' }, { appUrl, ahora, dias: 7, equipo })).toBeNull()
    expect(motivoParaCancelar({ ...base, creada: '2026-12-12T10:00:00Z' }, { appUrl, ahora, dias: 7, equipo })).toBe('vencida')
    expect(motivoParaCancelar({ ...base, creada: '2026-12-12T10:00:00Z' }, { appUrl, ahora, dias: 0, equipo })).toBeNull()
  })
})

describe('estado del cliente en una palabra', () => {
  const d = { eliminado: false, suspendido: false, acceso: 'activo' as const, gratisHasta: null, hoy: '2026-12-10', estadosSuscripciones: [] as string[] }
  it('de lo más urgente a lo más tranquilo', () => {
    expect(estadoCliente({ ...d, suspendido: true, estadosSuscripciones: ['activa'] })).toBe('suspendido')
    expect(estadoCliente({ ...d, acceso: 'cortado', estadosSuscripciones: ['cortada', 'activa'] })).toBe('cortado')
    expect(estadoCliente({ ...d, estadosSuscripciones: ['activa', 'pago_rechazado'] })).toBe('pago_rechazado')
    expect(estadoCliente({ ...d, estadosSuscripciones: ['activa', 'cancelada'] })).toBe('al_dia')
    expect(estadoCliente({ ...d, gratisHasta: '2027-12-08' })).toBe('sin_cargo')
    expect(estadoCliente({ ...d, gratisHasta: '2026-12-10' })).toBe('sin_pedidos')
    expect(estadoCliente({ ...d, estadosSuscripciones: ['cancelada'] })).toBe('baja')
    // Un equipo suspendido aparte (la cuenta no): sigue al día; uno pago y otro sin pagar, al día.
    expect(estadoCliente({ ...d, estadosSuscripciones: ['suspendida', 'cancelada'] })).toBe('al_dia')
    expect(estadoCliente({ ...d, estadosSuscripciones: ['activa', 'pendiente_pago', 'abandonada'] })).toBe('al_dia')
    expect(estadoCliente({ ...d, estadosSuscripciones: ['pendiente_pago', 'abandonada'] })).toBe('pago_en_curso')
  })
})

describe('factura: tipo e importes', () => {
  it('emisor responsable inscripto: A a un CUIT inscripto o monotributista, B al resto', () => {
    const ri = { condicionIva: 'IVA Responsable Inscripto' }
    expect(tipoFacturaPara(ri, { docTipo: 'CUIT', condicionIva: 'RESPONSABLE_INSCRIPTO' })).toBe(1)
    expect(tipoFacturaPara(ri, { docTipo: 'CUIT', condicionIva: 'MONOTRIBUTO' })).toBe(1)
    expect(tipoFacturaPara(ri, { docTipo: 'CUIT', condicionIva: 'EXENTO' })).toBe(6)
    expect(tipoFacturaPara(ri, { docTipo: 'DNI', condicionIva: 'CONSUMIDOR_FINAL' })).toBe(6)
    expect(tipoFacturaPara(ri, null)).toBe(6)
  })
  it('emisor monotributista: siempre C, sin IVA', () => {
    expect(tipoFacturaPara({ condicionIva: 'Responsable Monotributo' }, { docTipo: 'CUIT', condicionIva: 'RESPONSABLE_INSCRIPTO' })).toBe(11)
    expect(importesDe(11, 252000)).toEqual({ neto: 252000, iva: 0 })
  })
  it('A y B: IVA 21 % incluido en el precio final ($252.000 = $208.264,46 + $43.735,54)', () => {
    // 252.000 / 1,21 = 208.264,4628 → 208.264,46; IVA = 252.000 − 208.264,46 = 43.735,54
    expect(importesDe(6, 252000)).toEqual({ neto: 208264.46, iva: 43735.54 })
  })
})

describe('email de la baja', () => {
  it('arrepentimiento con el equipo ya despachado: devolución y retiro sin cargo', () => {
    const t = textoEmailBaja({ equipos: [{ suscripcionId: 'x', equipo: 'Cámara (CNT-001)', accion: 'arrepentimiento', devuelto: 252000, hasta: null, despachado: true }] }, 'arrepentimiento')
    expect(t).toContain('Cámara (CNT-001)')
    expect(t).toContain('$ 252.000')
    expect(t).toContain('devolución sin cargo')
    // Un solo equipo: se aclara que los demás siguen igual (cada uno tiene su suscripción).
    expect(t).toContain('otros equipos')
  })
  it('baja: sin reintegro, sigue hasta el fin del año pago y el equipo se devuelve (comodato)', () => {
    const t = textoEmailBaja({ equipos: [{ suscripcionId: 'x', equipo: 'CNT-002', accion: 'baja', devuelto: 0, hasta: '2027-12-09', despachado: true }] }, 'baja')
    expect(t).toContain('09/12/2027')
    expect(t).toContain('comodato')
    expect(t).not.toContain('devolvimos')
  })
  it('dos equipos: un renglón por equipo; un resultado viejo (sin equipos) no rompe', () => {
    const t = textoEmailBaja({ equipos: [
      { suscripcionId: 'a', equipo: 'CNT-001', accion: 'baja', devuelto: 0, hasta: '2027-12-09', despachado: false },
      { suscripcionId: 'b', equipo: 'CNT-002', accion: 'baja', devuelto: 0, hasta: '2028-01-04', despachado: false },
    ] }, 'baja')
    expect(t).toContain('Suscripción de CNT-001')
    expect(t).toContain('Suscripción de CNT-002')
    expect(t).not.toContain('otros equipos')
    expect(textoEmailBaja({} as never, 'baja')).toMatch(/No encontramos/)
  })
})

describe('períodos ocultos (al volver a pagar solo se ve lo de cuando pagaba)', () => {
  const t = (iso: string) => new Date(iso)
  it('cada corte abre un período y cada devolución lo cierra; uno abierto queda sin fin', () => {
    expect(intervalosCortados([
      { estado: 'suspendido', en: t('2027-01-10T03:00:00Z') }, { estado: 'activo', en: t('2027-01-20T15:00:00Z') },
      { estado: 'suspendido', en: t('2027-03-01T03:00:00Z') },
    ])).toEqual([
      { desde: '2027-01-10T03:00:00.000Z', hasta: '2027-01-20T15:00:00.000Z' },
      { desde: '2027-03-01T03:00:00.000Z', hasta: null },
    ])
  })
  it('sin cortes, nada oculto; una devolución sin corte previo no abre nada', () => {
    expect(intervalosCortados([])).toEqual([])
    expect(intervalosCortados([{ estado: 'activo', en: t('2027-01-10T03:00:00Z') }])).toEqual([])
  })
})

describe('vigencia por equipo (el corte es por equipo)', () => {
  const ahora = Date.parse('2027-03-15T12:00:00-03:00')
  const base = { gratisHasta: null, rol: 'dueño', suspendida: false, ocultosCuenta: [], ahoraMs: ahora }
  // Pagó del 10/12/2026 al 09/12/2027: se ve desde el 10/12/2026 a las 00:00 de Buenos Aires.
  const pagado = { suscripcionId: 's', suscripcionEstado: 'activa', cobros: [{ desde: '2026-12-10', hasta: '2027-12-09' }] }
  it('pagado: vigente, se ve desde que empezó el período y sigue abierto hasta el próximo cobro', () => {
    const v = vigenciaDeEquipo({ ...base, licencia: pagado })
    expect(v).toMatchObject({ vigente: true, motivo: 'pagado' })
    expect(v.periodos).toEqual([{ desde: Date.parse('2026-12-10T00:00:00-03:00'), hasta: Infinity }])
    expect(fechaVisible('2026-12-09T23:59:00-03:00', v.periodos)).toBe(false)
    expect(fechaVisible('2026-12-10 00:00:00', v.periodos)).toBe(true)
  })
  it('cortado por falta de pago: no vigente; al volver a pagar se ven solo los períodos pagos', () => {
    const cortado = vigenciaDeEquipo({ ...base, licencia: { suscripcionId: 's', suscripcionEstado: 'cortada', cobros: [{ desde: '2026-01-10', hasta: '2027-01-09' }] } })
    expect(cortado).toMatchObject({ vigente: false, motivo: 'vencido' })
    // Pagó otra vez el 01/03/2027: lo del 10/01 al 28/02 queda oculto.
    const vuelta = vigenciaDeEquipo({ ...base, licencia: { suscripcionId: 's', suscripcionEstado: 'activa', cobros: [{ desde: '2026-01-10', hasta: '2027-01-09' }, { desde: '2027-03-01', hasta: '2028-02-29' }] } })
    expect(vuelta.vigente).toBe(true)
    expect(fechaVisible('2027-01-08T10:00:00-03:00', vuelta.periodos)).toBe(true)
    expect(fechaVisible('2027-02-15T10:00:00-03:00', vuelta.periodos)).toBe(false)
    expect(fechaVisible('2027-03-01T10:00:00-03:00', vuelta.periodos)).toBe(true)
  })
  it('en gracia (cobro rechazado, todavía sin corte): sigue vigente', () => {
    expect(vigenciaDeEquipo({ ...base, licencia: { ...pagado, suscripcionEstado: 'pago_rechazado', cobros: [{ desde: '2026-03-01', hasta: '2027-02-28' }] } })).toMatchObject({ vigente: true, motivo: 'gracia' })
  })
  it('equipo suspendido aparte por el superadmin: no vigente, los períodos pagos no cambian', () => {
    const v = vigenciaDeEquipo({ ...base, licencia: { ...pagado, suscripcionEstado: 'suspendida', suspendida: true } })
    expect(v).toMatchObject({ vigente: false, motivo: 'equipo_suspendido', suscripcionId: 's' })
    expect(v.periodos).toEqual([{ desde: Date.parse('2026-12-10T00:00:00-03:00'), hasta: Infinity }])
    // Suspendido con la cuenta (no aparte): manda la cuenta.
    expect(vigenciaDeEquipo({ ...base, licencia: { ...pagado, suscripcionEstado: 'suspendida' }, suspendida: true }).motivo).toBe('suspendida')
  })
  it('sin licencia: con el año sin cargo, todo lo de antes del fin; compartido por otro, se ve; si no, nada', () => {
    const sinCargo = vigenciaDeEquipo({ ...base, licencia: null, gratisHasta: '2027-12-08' })
    expect(sinCargo).toMatchObject({ vigente: true, motivo: 'sin_cargo' })
    expect(fechaVisible('2020-01-01T00:00:00Z', sinCargo.periodos)).toBe(true)
    expect(vigenciaDeEquipo({ ...base, licencia: null, gratisHasta: '2027-03-15' })).toMatchObject({ vigente: false, motivo: 'vencido' })
    expect(vigenciaDeEquipo({ ...base, licencia: null, rol: 'compartido' })).toMatchObject({ vigente: true, motivo: 'compartido' })
    expect(vigenciaDeEquipo({ ...base, licencia: null })).toMatchObject({ vigente: false, motivo: 'sin_suscripcion', periodos: [] })
  })
  it('cuenta suspendida: ningún equipo; lo de mientras estuvo suspendida queda oculto', () => {
    expect(vigenciaDeEquipo({ ...base, licencia: pagado, suspendida: true }).vigente).toBe(false)
    const oculto = { desde: Date.parse('2027-01-05T00:00:00-03:00'), hasta: Date.parse('2027-01-20T00:00:00-03:00') }
    const v = vigenciaDeEquipo({ ...base, licencia: pagado, ocultosCuenta: [oculto] })
    expect(v.periodos).toEqual([{ desde: Date.parse('2026-12-10T00:00:00-03:00'), hasta: oculto.desde }, { desde: oculto.hasta, hasta: Infinity }])
  })
  it('restar y las fechas de Telemet sin zona (hora de Buenos Aires)', () => {
    expect(restar([{ desde: 0, hasta: 100 }], [{ desde: 20, hasta: 30 }, { desde: 90, hasta: 200 }])).toEqual([{ desde: 0, hasta: 20 }, { desde: 30, hasta: 90 }])
    expect(msDeFechaTelemet('2026-03-30 14:00:00')).toBe(Date.parse('2026-03-30T17:00:00Z'))
    expect(msDeFechaTelemet('2026-03-30')).toBe(Date.parse('2026-03-30T03:00:00Z'))
    expect(msDeFechaTelemet('2026-03-30T14:00:00Z')).toBe(Date.parse('2026-03-30T14:00:00Z'))
    expect(rangoVisible('2027-01-01', '2027-02-01', [{ desde: Date.parse('2026-12-10T03:00:00Z'), hasta: Infinity }])).toBe(true)
    expect(rangoVisible('2026-12-01', '2027-02-01', [{ desde: Date.parse('2026-12-10T03:00:00Z'), hasta: Infinity }])).toBe(false)
  })
})

describe('avisos del fin del año sin cargo (30, 7 y 1 días antes)', () => {
  const e = [30, 7, 1]
  it('cada escalón sale una vez, y si el primero llega tarde sale el que corresponde', () => {
    expect(avisoFinSinCargo(31, e, null)).toBeNull()
    expect(avisoFinSinCargo(30, e, null)).toBe(30)
    expect(avisoFinSinCargo(20, e, 30)).toBeNull()
    expect(avisoFinSinCargo(7, e, 30)).toBe(7)
    expect(avisoFinSinCargo(5, e, null)).toBe(7)
    expect(avisoFinSinCargo(1, e, 7)).toBe(1)
    expect(avisoFinSinCargo(1, e, 1)).toBeNull()
  })
})
