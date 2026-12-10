// Facturación de cada cobro con ARCA, a nombre de Eric (su CUIT y su punto de venta para Centinela): copia del módulo de
// Ticketya (apps/api/src/lib/facturacion/arca.ts) sobre la base de Centinela. Factura A (cliente con CUIT, responsable
// inscripto o monotributista), B (exento o consumidor final) o C (si el emisor es monotributista); una devolución, su
// nota de crédito. El certificado, el punto de venta y los datos del emisor se cargan en Integraciones (cifrados).
//
// Emisión segura (igual que Ticketya): un cobro se factura una sola vez (único por pago y tipo); los números se piden
// de a uno (cola en serie); si ARCA no responde, queda pendiente y se reintenta sola; si quedó un número reservado sin
// respuesta, primero se consulta si ya se autorizó. Propio de Centinela: el cliente carga su DNI o CUIT después de
// pagar (con los datos de envío), así que la factura espera esos datos unas horas ("esperando_datos") y, si no
// llegan, sale a consumidor final.
import type { Contexto } from '../contexto'
import { registrarBitacora } from '../lib/bitacora'
import { filas, una } from '../lib/db'
import { formatearPesos, hoyBsAs, desdeAhora } from '../lib/fecha'
import { leerSecreto, guardarSecreto, SECRETOS_ARCA, type ClaveSecretoArca } from '../lib/parametros'
import {
  crearClienteArca, detalleCae, ErrorComunicacionArca, FACTURA_A, FACTURA_B, FACTURA_C, ivaIncluido, leerCertificado, NOTA_CREDITO_A, NOTA_CREDITO_B, NOTA_CREDITO_C,
  type ClienteArca, type DatosCae, type Receptor, type TipoCae,
} from '../lib/arca'
import { faltantesEmisor, representacionArca, type ComprobanteArca, type EmisorArca, type RepresentacionArca } from '../lib/comprobanteArca'
import type { DatosFiscales } from './clientes'
import { avisarSuperadmin, enviarAlCliente } from './emails'

/** Datos del emisor (Eric) para Centinela: los carga el superadmin en Integraciones. */
export interface DatosEmisor {
  cuit: string
  puntoVenta: number
  razonSocial: string
  nombreFantasia: string | null
  domicilio: string
  /** Una de CONDICIONES_IVA, como la imprime ARCA. */
  condicionIva: string
  iibb: string
  inicioActividades: string
  /** El punto de venta ya se verificó contra ARCA con el certificado cargado (si no, se verifica en el próximo guardado). */
  puntoVentaVerificado?: boolean
}

export interface FilaFactura {
  id: string; cliente_id: string | null; cobro_id: string | null; mp_pago_id: string; tipo: number
  receptor_nombre: string; receptor_doc_tipo: 'CUIT' | 'DNI' | null; receptor_doc: string | null; receptor_condicion: string; receptor_domicilio: string | null
  fecha: string | null; periodo_desde: string | null; periodo_hasta: string | null; neto: string; iva: string; total: string
  punto_venta: number | null; numero: number | null; cae: string | null; cae_vto: string | null
  estado: 'esperando_datos' | 'pendiente' | 'enviando' | 'autorizada' | 'rechazada'; esperar_datos_hasta: Date | null; motivo: string | null
  factura_asociada_id: string | null; aviso_enviado_en: Date | null; creado_en: Date
}

/** El abono es un servicio (el equipo va en comodato): concepto 2, con el período que se cobra. */
const CONCEPTO_SERVICIO = 2 as const
const CONSUMIDOR_FINAL = 'Consumidor final'
const LEYENDA_MONOTRIBUTO = 'El crédito fiscal discriminado en el presente comprobante sólo podrá ser computado a efectos del Régimen de Sostenimiento e Inclusión Fiscal para Pequeños Contribuyentes de la Ley N° 27.618.'
const CONDICION_IMPRESA: Record<string, string> = {
  RESPONSABLE_INSCRIPTO: 'IVA Responsable Inscripto', MONOTRIBUTO: 'Responsable Monotributo', EXENTO: 'IVA Sujeto Exento', CONSUMIDOR_FINAL: 'Consumidor Final',
}

export const esNota = (tipo: number) => tipo === NOTA_CREDITO_A || tipo === NOTA_CREDITO_B || tipo === NOTA_CREDITO_C
const letra = (tipo: number) => (tipo === FACTURA_A || tipo === NOTA_CREDITO_A ? 'A' : tipo === FACTURA_B || tipo === NOTA_CREDITO_B ? 'B' : 'C')
const notaDe = (tipo: number) => (tipo === FACTURA_A ? NOTA_CREDITO_A : tipo === FACTURA_B ? NOTA_CREDITO_B : NOTA_CREDITO_C)
const emisorMonotributista = (d: Pick<DatosEmisor, 'condicionIva'> | null) => !!d && /monotribut/i.test(d.condicionIva)

/** C si el emisor es monotributista; si no, A con CUIT de responsable inscripto o monotributista, y B en lo demás. */
export function tipoFacturaPara(emisor: Pick<DatosEmisor, 'condicionIva'> | null, receptor: Pick<DatosFiscales, 'docTipo' | 'condicionIva'> | null): number {
  if (emisorMonotributista(emisor)) return FACTURA_C
  return receptor?.docTipo === 'CUIT' && (receptor.condicionIva === 'RESPONSABLE_INSCRIPTO' || receptor.condicionIva === 'MONOTRIBUTO') ? FACTURA_A : FACTURA_B
}

/** Neto e IVA de un total: con IVA 21 % incluido (A y B) o todo neto (C). */
export function importesDe(tipo: number, total: number): { neto: number; iva: number } {
  return letra(tipo) === 'C' ? { neto: total, iva: 0 } : ivaIncluido(total)
}

/** "Factura A 00007-00000015". */
export function numeroFactura(f: Pick<FilaFactura, 'tipo' | 'punto_venta' | 'numero'>): string {
  const nombre = `${esNota(f.tipo) ? 'Nota de Crédito' : 'Factura'} ${letra(f.tipo)}`
  return f.punto_venta && f.numero ? `${nombre} ${String(f.punto_venta).padStart(5, '0')}-${String(f.numero).padStart(8, '0')}` : nombre
}

// ─── Configuración (Integraciones → Facturación ARCA) ─────────────────────────────────────────────────────────

const leer = (ctx: Contexto, clave: ClaveSecretoArca) => leerSecreto(ctx.db, ctx.cifrador, clave).catch(() => null)

export async function configFacturacion(ctx: Contexto) {
  const [clavePrivadaPem, csrPem, certificadoPem, datos] = await Promise.all([
    leer(ctx, SECRETOS_ARCA.clavePrivada), leer(ctx, SECRETOS_ARCA.csr), leer(ctx, SECRETOS_ARCA.certificado), leer(ctx, SECRETOS_ARCA.datos),
  ])
  let vencimiento: string | null = null
  if (certificadoPem) { try { vencimiento = leerCertificado(certificadoPem).vencimiento.toISOString().slice(0, 10) } catch { vencimiento = null } }
  return { clavePrivadaPem, csrPem, certificadoPem, vencimiento, datos: datos ? (JSON.parse(datos) as DatosEmisor) : null }
}

export function emisorArca(datos: DatosEmisor | null): EmisorArca {
  return {
    cuit: datos?.cuit ?? '', razonSocial: datos?.razonSocial ?? null, nombreFantasia: datos?.nombreFantasia ?? null, domicilioComercial: datos?.domicilio ?? null,
    condicionIva: datos?.condicionIva ?? null, ingresosBrutos: datos?.iibb ?? null, inicioActividades: datos?.inicioActividades ?? null,
  }
}

export const faltantesDelEmisor = (datos: DatosEmisor | null) => faltantesEmisor(emisorArca(datos))

/** El cliente de ARCA con el certificado cargado; el caché de tokens de WSAA vive cifrado en la base. */
export function clienteArcaDe(ctx: Contexto, c: { cuit: string; certificadoPem: string; clavePrivadaPem: string }): ClienteArca {
  return (ctx.clienteArca ?? crearClienteArca)(
    { cuit: c.cuit, homologacion: false, certificadoPem: c.certificadoPem, clavePrivadaPem: c.clavePrivadaPem },
    { leer: () => leer(ctx, SECRETOS_ARCA.tokens), guardar: json => guardarSecreto(ctx.db, ctx.cifrador, SECRETOS_ARCA.tokens, json) },
  )
}

async function clienteFacturacion(ctx: Contexto): Promise<{ arca: ClienteArca; datos: DatosEmisor } | null> {
  const c = await configFacturacion(ctx)
  if (!c.clavePrivadaPem || !c.certificadoPem || !c.datos) return null
  return { arca: clienteArcaDe(ctx, { cuit: c.datos.cuit, certificadoPem: c.certificadoPem, clavePrivadaPem: c.clavePrivadaPem }), datos: c.datos }
}

// ─── Armado ───────────────────────────────────────────────────────────────────────────────────────────────────

function receptorDe(f: Pick<FilaFactura, 'receptor_doc_tipo' | 'receptor_doc' | 'receptor_condicion'>): Receptor {
  return f.receptor_doc_tipo && f.receptor_doc
    ? { tipoDoc: f.receptor_doc_tipo, nroDoc: f.receptor_doc, condicionIva: f.receptor_condicion as Receptor['condicionIva'] }
    : { tipoDoc: null, nroDoc: null, condicionIva: 'CONSUMIDOR_FINAL' }
}

type Asociada = Pick<FilaFactura, 'tipo' | 'punto_venta' | 'numero' | 'fecha'>

function datosCaeDe(f: FilaFactura, n: { puntoVenta: number; numero: number; fecha: string }, asociada: Asociada | null, cuitEmisor: string): DatosCae {
  return {
    tipo: f.tipo as TipoCae, puntoVenta: n.puntoVenta, numero: n.numero, fecha: n.fecha, concepto: CONCEPTO_SERVICIO, total: Number(f.total), receptor: receptorDe(f),
    ...(f.periodo_desde && f.periodo_hasta ? { periodo: { desde: f.periodo_desde, hasta: f.periodo_hasta } } : {}),
    asociado: asociada ? { tipo: asociada.tipo as 1 | 6 | 11, puntoVenta: asociada.punto_venta!, numero: asociada.numero!, fecha: asociada.fecha!, cuitEmisor } : undefined,
  }
}

/** La entrada de la representación impresa (ESTANDARES G5) con lo informado a ARCA; null si todavía no tiene CAE. */
export function comprobanteArcaDe(f: FilaFactura, datos: DatosEmisor | null, asociada: FilaFactura | null): ComprobanteArca | null {
  if (f.estado !== 'autorizada' || !f.cae || !f.cae_vto || !f.punto_venta || !f.numero || !f.fecha) return null
  const asoc = asociada?.punto_venta && asociada.numero ? asociada : null
  const d = detalleCae(datosCaeDe(f, { puntoVenta: f.punto_venta, numero: f.numero, fecha: f.fecha }, asoc, datos?.cuit ?? ''))
  const a = d.CbtesAsoc?.CbteAsoc[0]
  const alicuota = d.Iva?.AlicIva[0]
  const l = letra(f.tipo)
  return {
    tipo: f.tipo, puntoVenta: f.punto_venta, numero: f.numero, fechaEmision: d.CbteFch, concepto: d.Concepto,
    servicio: d.FchServDesde ? { desde: d.FchServDesde, hasta: d.FchServHasta!, vencimientoPago: d.FchVtoPago! } : null,
    emisor: emisorArca(datos),
    receptor: {
      nombre: f.receptor_doc ? f.receptor_nombre : null, docTipo: d.DocTipo, docNro: d.DocNro, condicionIva: CONDICION_IMPRESA[f.receptor_condicion] ?? null,
      domicilio: f.receptor_doc ? f.receptor_domicilio : null,
    },
    importes: l === 'B'
      ? { total: d.ImpTotal, ivaContenido: d.ImpIVA, otrosImpuestosNacionalesIndirectos: 0 }
      : l === 'A' ? { total: d.ImpTotal, neto: d.ImpNeto, alicuotas: alicuota ? [{ porcentaje: 21, importe: alicuota.Importe }] : [] }
        : { total: d.ImpTotal },
    moneda: d.MonId, cotizacion: d.MonCotiz, cae: f.cae, caeVencimiento: f.cae_vto,
    asociado: a ? { tipo: a.Tipo, puntoVenta: a.PtoVta, numero: a.Nro, fechaEmision: a.CbteFch } : null,
    condicionVenta: 'Contado',
    leyendasExtra: l === 'A' && f.receptor_condicion === 'MONOTRIBUTO' ? [LEYENDA_MONOTRIBUTO] : [],
  }
}

/** Para mostrar y descargar (el PDF se arma en el navegador con `representacion`). */
export async function facturaParaMostrar(ctx: Contexto, f: FilaFactura, datos?: DatosEmisor | null) {
  const emisor = datos === undefined ? (await configFacturacion(ctx)).datos : datos
  const asociada = f.factura_asociada_id ? await una<FilaFactura>(ctx.db, 'SELECT * FROM facturas WHERE id = $1', [f.factura_asociada_id]) : null
  const c = comprobanteArcaDe(f, emisor, asociada)
  let representacion: RepresentacionArca | null = null
  try { representacion = c ? representacionArca(c) : null } catch { representacion = null }
  return {
    id: f.id, tipo: f.tipo, nombre: numeroFactura(f), fecha: f.fecha, total: Number(f.total), estado: f.estado, motivo: f.motivo,
    receptor: f.receptor_nombre, periodo: f.periodo_desde && f.periodo_hasta ? { desde: f.periodo_desde, hasta: f.periodo_hasta } : null,
    representacion, archivo: c ? `${numeroFactura(f).replace(/\s+/g, '-')}.pdf` : null,
  }
}

// ─── Emisión ──────────────────────────────────────────────────────────────────────────────────────────────────

// Los números se piden de a uno: dos facturas a la vez pedirían el mismo.
let cola: Promise<unknown> = Promise.resolve()
function enCola<T>(tarea: () => Promise<T>): Promise<T> {
  const r = cola.then(tarea, tarea)
  cola = r.catch(() => undefined)
  return r
}

interface CobroParaFacturar { id: string; cliente_id: string; mp_pago_id: string; monto: string; periodo_desde: string; periodo_hasta: string }

/**
 * La factura de un cobro (una sola vez por cobro, aunque el aviso de Mercado Pago llegue repetido). Si el cliente ya
 * cargó sus datos de factura, sale en el momento; si no, espera horasEspera horas (y sale al cargarlos o al vencer).
 */
export async function facturarCobro(ctx: Contexto, cobroId: string, o: { horasEspera: number }): Promise<void> {
  const cobro = await una<CobroParaFacturar>(ctx.db, 'SELECT * FROM cobros WHERE id = $1', [cobroId])
  if (!cobro) return
  const ya = await una<FilaFactura>(ctx.db, 'SELECT * FROM facturas WHERE mp_pago_id = $1 AND tipo IN ($2, $3, $4)', [cobro.mp_pago_id, FACTURA_A, FACTURA_B, FACTURA_C])
  if (ya) return
  const [cliente, config] = await Promise.all([
    una<{ fiscal: DatosFiscales | null; envio: { direccion: string; localidad: string; provincia: string } | null }>(ctx.db, 'SELECT fiscal, envio FROM clientes WHERE id = $1', [cobro.cliente_id]),
    configFacturacion(ctx),
  ])
  const fiscal = cliente?.fiscal ?? null
  const total = Number(cobro.monto)
  if (!fiscal) {
    // Todavía sin datos: el tipo se decide al completarlos (completarDatosFactura). Por ahora, B (o C) a consumidor final.
    const tipo = tipoFacturaPara(config.datos, null)
    const { neto, iva } = importesDe(tipo, total)
    await ctx.db.query(
      `INSERT INTO facturas (cliente_id, cobro_id, mp_pago_id, tipo, receptor_nombre, receptor_condicion, periodo_desde, periodo_hasta, neto, iva, total, estado, esperar_datos_hasta)
       VALUES ($1, $2, $3, $4, $5, 'CONSUMIDOR_FINAL', $6, $7, $8, $9, $10, 'esperando_datos', $11) ON CONFLICT (mp_pago_id, tipo) DO NOTHING`,
      [cobro.cliente_id, cobro.id, cobro.mp_pago_id, tipo, CONSUMIDOR_FINAL, cobro.periodo_desde, cobro.periodo_hasta, neto, iva, total, desdeAhora({ horas: o.horasEspera })])
    return
  }
  const id = await insertarConReceptor(ctx, cobro, fiscal, cliente?.envio ?? null, config.datos)
  if (id) void procesarFactura(ctx, id).catch(err => ctx.log.error({ err }, 'No se pudo emitir la factura de un cobro'))
}

function receptorDesde(fiscal: DatosFiscales | null, envio: { direccion: string; localidad: string; provincia: string } | null) {
  if (!fiscal || fiscal.condicionIva === 'CONSUMIDOR_FINAL' && fiscal.docTipo === 'DNI' && !fiscal.docNro) {
    return { nombre: CONSUMIDOR_FINAL, docTipo: null, doc: null, condicion: 'CONSUMIDOR_FINAL', domicilio: null }
  }
  const condicion = fiscal.docTipo === 'DNI' ? 'CONSUMIDOR_FINAL' : fiscal.condicionIva
  const domicilio = envio ? [envio.direccion, envio.localidad, envio.provincia].filter(Boolean).join(', ') : null
  return { nombre: fiscal.nombre, docTipo: fiscal.docTipo, doc: fiscal.docNro, condicion, domicilio }
}

async function insertarConReceptor(ctx: Contexto, cobro: CobroParaFacturar, fiscal: DatosFiscales | null, envio: { direccion: string; localidad: string; provincia: string } | null, emisor: DatosEmisor | null): Promise<string | null> {
  const tipo = tipoFacturaPara(emisor, fiscal)
  const total = Number(cobro.monto)
  const { neto, iva } = importesDe(tipo, total)
  const r = receptorDesde(fiscal, envio)
  const f = await una<{ id: string }>(ctx.db,
    `INSERT INTO facturas (cliente_id, cobro_id, mp_pago_id, tipo, receptor_nombre, receptor_doc_tipo, receptor_doc, receptor_condicion, receptor_domicilio, periodo_desde, periodo_hasta, neto, iva, total)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) ON CONFLICT (mp_pago_id, tipo) DO NOTHING RETURNING id`,
    [cobro.cliente_id, cobro.id, cobro.mp_pago_id, tipo, r.nombre, r.docTipo, r.doc, r.condicion, r.domicilio, cobro.periodo_desde, cobro.periodo_hasta, neto, iva, total])
  return f?.id ?? null
}

/**
 * El cliente cargó sus datos de factura (o venció la espera): las facturas que esperaban se rehacen con su receptor y
 * salen. vencida: sale a consumidor final aunque no haya datos.
 */
export async function completarDatosFactura(ctx: Contexto, d: { clienteId?: string; vencidas?: boolean }): Promise<number> {
  const esperando = await filas<FilaFactura>(ctx.db,
    `SELECT * FROM facturas WHERE estado = 'esperando_datos' AND ${d.clienteId ? 'cliente_id = $1' : 'esperar_datos_hasta < now()'} LIMIT 100`,
    d.clienteId ? [d.clienteId] : [])
  if (!esperando.length) return 0
  const config = await configFacturacion(ctx)
  let n = 0
  for (const f of esperando) {
    const cobro = await una<CobroParaFacturar>(ctx.db, 'SELECT * FROM cobros WHERE id = $1', [f.cobro_id])
    const cliente = await una<{ fiscal: DatosFiscales | null; envio: { direccion: string; localidad: string; provincia: string } | null }>(ctx.db, 'SELECT fiscal, envio FROM clientes WHERE id = $1', [f.cliente_id])
    if (!cobro || (!cliente?.fiscal && !d.vencidas)) continue
    // Se borra la de espera (nunca se pidió un número) y se crea la definitiva con el tipo que corresponde.
    const borrada = await ctx.db.query("DELETE FROM facturas WHERE id = $1 AND estado = 'esperando_datos'", [f.id])
    if (!borrada.rowCount) continue
    const id = await insertarConReceptor(ctx, cobro, cliente?.fiscal ?? null, cliente?.envio ?? null, config.datos)
    if (id) { n++; void procesarFactura(ctx, id).catch(err => ctx.log.error({ err }, 'No se pudo emitir una factura')) }
  }
  return n
}

/** La nota de crédito por la devolución de un cobro ya facturado (la de su misma letra). */
export async function notaDeCredito(ctx: Contexto, cobroId: string): Promise<void> {
  const cobro = await una<CobroParaFacturar>(ctx.db, 'SELECT * FROM cobros WHERE id = $1', [cobroId])
  if (!cobro) return
  // Si la factura todavía esperaba datos, nunca se emitió: se borra y no hace falta nota.
  await ctx.db.query("DELETE FROM facturas WHERE mp_pago_id = $1 AND estado = 'esperando_datos'", [cobro.mp_pago_id])
  const factura = await una<FilaFactura>(ctx.db, 'SELECT * FROM facturas WHERE mp_pago_id = $1 AND tipo IN ($2, $3, $4)', [cobro.mp_pago_id, FACTURA_A, FACTURA_B, FACTURA_C])
  if (!factura) return
  const nc = await una<{ id: string }>(ctx.db,
    `INSERT INTO facturas (cliente_id, cobro_id, mp_pago_id, tipo, receptor_nombre, receptor_doc_tipo, receptor_doc, receptor_condicion, receptor_domicilio, periodo_desde, periodo_hasta, neto, iva, total, factura_asociada_id)
     SELECT cliente_id, cobro_id, mp_pago_id, $2, receptor_nombre, receptor_doc_tipo, receptor_doc, receptor_condicion, receptor_domicilio, periodo_desde, periodo_hasta, neto, iva, total, id
     FROM facturas WHERE id = $1 ON CONFLICT (mp_pago_id, tipo) DO NOTHING RETURNING id`, [factura.id, notaDe(factura.tipo)])
  if (nc) void procesarFactura(ctx, nc.id).catch(err => ctx.log.error({ err }, 'No se pudo emitir la nota de crédito'))
}

export type ResultadoFactura = 'autorizada' | 'rechazada' | 'pendiente'

/** Pide el CAE de una factura o nota de crédito (en la cola, de a una). */
export function procesarFactura(ctx: Contexto, id: string): Promise<ResultadoFactura> {
  return enCola(async () => {
    const f = await una<FilaFactura>(ctx.db, 'SELECT * FROM facturas WHERE id = $1', [id])
    if (!f || f.estado === 'esperando_datos') return 'pendiente'
    if (f.estado === 'autorizada' || f.estado === 'rechazada') return f.estado
    const cliente = await clienteFacturacion(ctx)
    if (!cliente) {
      await ctx.db.query("UPDATE facturas SET estado = 'pendiente', motivo = $2 WHERE id = $1", [id, 'Falta configurar la facturación (certificado, punto de venta y datos del emisor en Integraciones).'])
      return 'pendiente'
    }
    const { arca, datos } = cliente
    const pv = datos.puntoVenta
    const tipo = f.tipo as TipoCae
    const total = Number(f.total)
    const asociada = f.factura_asociada_id ? await una<FilaFactura>(ctx.db, 'SELECT * FROM facturas WHERE id = $1', [f.factura_asociada_id]) : null
    if (asociada && (asociada.estado !== 'autorizada' || !asociada.numero || !asociada.punto_venta)) {
      await ctx.db.query("UPDATE facturas SET estado = 'pendiente', motivo = 'Espera a que se autorice la factura que corrige.' WHERE id = $1", [id])
      return 'pendiente'
    }
    try {
      let numero = f.numero
      if (numero !== null && f.punto_venta === pv) {
        const ya = await arca.consultar(pv, tipo, numero)
        if (ya && Math.round(ya.total * 100) === Math.round(total * 100)) return autorizar(numero, ya.cae, ya.caeVto, ya.fecha)
        if ((await arca.ultimoAutorizado(pv, tipo)) >= numero) numero = null
      } else {
        numero = null
      }
      if (numero === null) {
        numero = (await arca.ultimoAutorizado(pv, tipo)) + 1
        await ctx.db.query("UPDATE facturas SET numero = $2, punto_venta = $3, estado = 'enviando' WHERE id = $1", [id, numero, pv])
      }
      const hoy = hoyBsAs()
      const r = await arca.solicitarCae(datosCaeDe(f, { puntoVenta: pv, numero, fecha: hoy }, asociada, datos.cuit))
      ctx.integraciones.ok('arca')
      if (r.resultado === 'autorizada') return autorizar(numero, r.cae, r.caeVto, hoy)
      await ctx.db.query("UPDATE facturas SET estado = 'rechazada', motivo = $2, numero = NULL WHERE id = $1", [id, r.motivo])
      await registrarBitacora(ctx.db, { accion: 'factura_rechazada', entidad: 'factura', entidadId: id, detalle: { motivo: r.motivo } })
      await avisarSuperadmin(ctx, {
        asunto: 'Centinela: ARCA rechazó una factura', titulo: 'ARCA rechazó una factura',
        texto: `${f.receptor_nombre}, ${formatearPesos(total)}: ${r.motivo}`, boton: { texto: 'Ver la ficha', ruta: `/admin/clientes/${f.cliente_id ?? ''}` },
      })
      return 'rechazada'
    } catch (e) {
      if (e instanceof ErrorComunicacionArca) {
        ctx.integraciones.error('arca', e)
        await ctx.db.query("UPDATE facturas SET estado = 'pendiente', motivo = 'ARCA no respondió: se reintenta sola.' WHERE id = $1", [id])
        return 'pendiente'
      }
      throw e
    }

    async function autorizar(numero: number, cae: string, caeVto: string, fecha: string): Promise<ResultadoFactura> {
      const a = await una<FilaFactura>(ctx.db,
        "UPDATE facturas SET estado = 'autorizada', numero = $2, punto_venta = $3, cae = $4, cae_vto = $5, fecha = $6, motivo = NULL WHERE id = $1 RETURNING *",
        [id, numero, pv, cae, caeVto, fecha])
      await registrarBitacora(ctx.db, { accion: 'factura_emitida', entidad: 'factura', entidadId: id, detalle: { comprobante: numeroFactura(a!), total, cae } })
      await avisarFactura(ctx, a!).catch(err => ctx.log.warn({ err }, 'No se pudo avisar la factura al cliente'))
      return 'autorizada'
    }
  })
}

/** Mail al cliente con la factura (se descarga en la página de la suscripción). */
async function avisarFactura(ctx: Contexto, f: FilaFactura): Promise<void> {
  if (!f.cliente_id || f.aviso_enviado_en) return
  const c = await una<{ mail: string; prueba: boolean }>(ctx.db, 'SELECT mail, prueba FROM clientes WHERE id = $1', [f.cliente_id])
  if (!c) return
  const nota = esNota(f.tipo)
  await enviarAlCliente(ctx, c.mail, {
    asunto: nota ? 'Centinela: tu nota de crédito' : 'Centinela: tu factura',
    titulo: nota ? 'Tu nota de crédito' : 'Tu factura',
    texto: `Ya está tu ${numeroFactura(f)} por ${formatearPesos(Number(f.total))}. La podés ver y descargar en tu suscripción.`,
    boton: { texto: 'Ver mis facturas', ruta: '/suscripcion' },
  })
  await ctx.db.query('UPDATE facturas SET aviso_enviado_en = now() WHERE id = $1', [f.id])
}

/** Reintenta las pendientes (ARCA no respondió o faltaba la configuración) y saca las que esperaban datos de más. */
export async function reintentarFacturas(ctx: Contexto): Promise<number> {
  await completarDatosFactura(ctx, { vencidas: true })
  const pendientes = await filas<{ id: string }>(ctx.db,
    "SELECT id FROM facturas WHERE estado IN ('pendiente', 'enviando') ORDER BY tipo, creado_en LIMIT 100")
  let autorizadas = 0
  for (const p of pendientes) if ((await procesarFactura(ctx, p.id).catch(() => 'pendiente')) === 'autorizada') autorizadas++
  return autorizadas
}
