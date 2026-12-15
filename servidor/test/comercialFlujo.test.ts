// El recorrido comercial completo contra Postgres real, con Mercado Pago, ARCA y Telemet falsos (nunca se cobra de
// verdad): identificar al cliente, pedir equipos (una suscripción anual por equipo desde el 15/12/2026, cada una con su
// checkout y el descuento por cantidad fijado al comprar), retomar el pago a la mitad, el webhook idempotente, una
// factura por cobro que espera los datos de envío, el despacho con el seguimiento, el emparejamiento de la licencia,
// el cobro rechazado con el corte de ese equipo solo, suspender y reactivar (la cuenta o un equipo), la baja de un
// equipo, las pendientes y los equipos sin checkout, el arrepentimiento y la eliminación.
import { createHmac } from 'node:crypto'
import request from 'supertest'
import { Secret, TOTP } from 'otpauth'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { guardarParametro, guardarSecreto, leerParametro, SECRETOS, SECRETOS_ARCA } from '../src/lib/parametros'
import { avisarFinSinCargo } from '../src/comercial/pedidos'
import { cortarVencidos, recordarCortes } from '../src/comercial/suscripciones'
import { barrerPendientesMP } from '../src/comercial/pendientesMP'
import { enviarAviso } from '../src/avisos/avisos'
import { equipoVinculado } from '../src/comercial/licencias'
import { COMERCIAL_INICIAL } from '../src/comercial/precio'
import { crearArnes, EMAIL_ADMIN, type Arnes } from './arnes'
import { crearArcaFalso, crearMPFalso } from './mpFalso'

const SECRETO_WEBHOOK = 'secreto-del-webhook-de-prueba'
const mp = crearMPFalso()
const arca = crearArcaFalso()

// Telemet falso: cada token es una cuenta, con su perfil y sus equipos.
const cuentas = new Map<string, { mail: string; equipos: { id: string; nombre: string }[] }>([
  ['token-existente-123', { mail: 'vieja@prueba.com', equipos: [{ id: 'EQ-1', nombre: 'Cámara' }] }],
  ['token-nuevo-123456', { mail: 'nuevo@prueba.com', equipos: [] }],
  ['token-otro-1234567', { mail: 'otro@prueba.com', equipos: [] }],
])
const telemet = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url)
  const token = new Headers(init?.headers).get('authorization')?.replace(/^Bearer /, '') ?? ''
  const c = cuentas.get(token)
  if (!c) return new Response('{"detail":"no"}', { status: 401 })
  if (u.endsWith('/app/perfil')) return new Response(JSON.stringify({ mail: c.mail, nombre: 'Ana', apellido: 'Pérez', telefono: '1155556666' }), { status: 200 })
  if (u.endsWith('/app/equipos')) return new Response(JSON.stringify(c.equipos.map(e => ({ equipo: e }))), { status: 200 })
  return new Response('{}', { status: 200 })
}) as typeof fetch

let a: Arnes
let cookies: string[]
const esperar = async (cond: () => Promise<boolean>, ms = 5000) => {
  const hasta = Date.now() + ms
  while (Date.now() < hasta) { if (await cond()) return; await new Promise(r => setTimeout(r, 50)) }
  throw new Error('No se cumplió a tiempo')
}

async function sesion(): Promise<string[]> {
  await request(a.app).post('/api/auth/recuperar').send({ email: EMAIL_ADMIN })
  const token = /token=([A-Za-z0-9_-]+)/.exec(a.correo.enviados.at(-1)!.html)![1]!
  await request(a.app).post('/api/auth/restablecer').send({ token, contrasena: 'contraseña-de-prueba-larga' })
  const r1 = await request(a.app).post('/api/auth/ingresar').send({ email: EMAIL_ADMIN, contrasena: 'contraseña-de-prueba-larga' })
  const codigo = new TOTP({ secret: Secret.fromBase32(r1.body.secreto) }).generate()
  return (await request(a.app).post('/api/auth/2fa').send({ desafio: r1.body.desafio, codigo })).headers['set-cookie'] as unknown as string[]
}

/** Un aviso de Mercado Pago firmado como lo firma Mercado Pago (x-signature con la clave del webhook). */
function webhook(tipo: string, id: string) {
  const ts = '1765000000'
  const requestId = `req-${id}`
  const v1 = createHmac('sha256', SECRETO_WEBHOOK).update(`id:${id.toLowerCase()};request-id:${requestId};ts:${ts};`).digest('hex')
  return request(a.app).post(`/api/webhooks/mercadopago?data.id=${encodeURIComponent(id)}&type=${tipo}`)
    .set('x-signature', `ts=${ts},v1=${v1}`).set('x-request-id', requestId).send({ type: tipo, data: { id } })
}

const comoCliente = (token: string) => ({
  get: (ruta: string) => request(a.app).get(`/api/cliente${ruta}`).set('Authorization', `Bearer ${token}`),
  post: (ruta: string, cuerpo: object = {}) => request(a.app).post(`/api/cliente${ruta}`).set('Authorization', `Bearer ${token}`).send(cuerpo),
  put: (ruta: string, cuerpo: object) => request(a.app).put(`/api/cliente${ruta}`).set('Authorization', `Bearer ${token}`).send(cuerpo),
})

const ENVIO = {
  nombre: 'Ana Pérez', docTipo: 'DNI', docNro: '30123456', telefono: '11 5555-6666', direccion: 'Av. Siempreviva 742',
  localidad: 'Rosario', provincia: 'Santa Fe', codigoPostal: '2000', aclaracion: 'Timbre 2, de 9 a 13',
}

beforeAll(async () => {
  a = await crearArnes({ fetch: telemet, deps: { mp: mp.cliente, clienteArca: () => arca.cliente as never } })
  cookies = await sesion()
  await guardarSecreto(a.db, a.ctx.cifrador, SECRETOS.mercadoPagoWebhook, SECRETO_WEBHOOK)
  // ARCA "configurado": el cliente es el falso, así que el certificado y la clave no se leen.
  await guardarSecreto(a.db, a.ctx.cifrador, SECRETOS_ARCA.clavePrivada, 'clave')
  await guardarSecreto(a.db, a.ctx.cifrador, SECRETOS_ARCA.certificado, 'certificado')
  await guardarSecreto(a.db, a.ctx.cifrador, SECRETOS_ARCA.datos, JSON.stringify({
    cuit: '20322925124', puntoVenta: 7, razonSocial: 'Eric López', nombreFantasia: 'Centinela', domicilio: 'Calle 1', condicionIva: 'IVA Responsable Inscripto', iibb: 'Exento', inicioActividades: '2015-01-01',
  }))
  // El año sin cargo lejos en el futuro: el test no depende de la fecha en que corre. Descuento del 10 % desde 2 equipos
  // comprados juntos: cada uno paga 252.000 − 10 % (25.200) = 226.800.
  await guardarParametro(a.db, 'comercial', { ...COMERCIAL_INICIAL, descuentos: [{ desde: 2, porcentaje: 10 }], gratisExistentes: { desde: '2026-12-08', hasta: '2099-12-08' } })
})
afterAll(async () => { await a.cerrar() })

describe('identificar al cliente', () => {
  it('sin token o con uno que Telemet no acepta: 401', async () => {
    await request(a.app).get('/api/cliente/estado').expect(401)
    await comoCliente('token-que-no-existe-1').get('/estado').expect(401)
  })

  it('el que ya tenía equipos en Telemet queda como existente, con el año sin cargo y un aviso por mail', async () => {
    const r = await comoCliente('token-existente-123').get('/estado').expect(200)
    expect(r.body.cliente).toMatchObject({ mail: 'vieja@prueba.com', origen: 'existente', gratisHasta: '2099-12-08', acceso: 'activo' })
    expect(r.body.precio).toMatchObject({ precioMensual: 21000, meses: 12, precioPeriodo: 252000 })
    expect(r.body.terminos.pendiente).toBe(true)
    await esperar(async () => a.correo.enviados.some(m => m.para === 'vieja@prueba.com' && /sin cargo/.test(m.asunto)))
    // Una segunda visita no crea otro cliente ni repite el aviso.
    await comoCliente('token-existente-123').get('/estado').expect(200)
    expect(a.correo.enviados.filter(m => m.para === 'vieja@prueba.com' && /sin cargo/.test(m.asunto))).toHaveLength(1)
    expect((await a.db.query("SELECT count(*)::int AS n FROM clientes WHERE mail = 'vieja@prueba.com'")).rows[0].n).toBe(1)
  })

  it('aceptar los términos vigentes (D9) cierra la ventana; una versión vieja se rechaza', async () => {
    const { version } = await leerParametro(a.db, 'legales')
    await comoCliente('token-existente-123').post('/terminos', { version: '2000-01-01' }).expect(409)
    await comoCliente('token-existente-123').post('/terminos', { version }).expect(200)
    expect((await comoCliente('token-existente-123').get('/estado')).body.terminos.pendiente).toBe(false)
  })
})

const preDe = (suscripcionId: string) => [...mp.suscripciones.values()].filter(x => x.externalReference === suscripcionId)
const estadoDe = async (suscripcionId: string) => (await a.db.query('SELECT estado, preapproval_id, mp_pendiente, suspendida_en FROM suscripciones WHERE id = $1', [suscripcionId])).rows[0]
const ALERTA = { texto: 'x', titulo: 'Alerta', boton: { texto: 'Ver', ruta: '/' } }

describe('pedir equipos, pagar cada uno y recibirlos', () => {
  let pedidoId: string
  let s1: string
  let s2: string

  it('un pedido de 2 equipos crea 2 suscripciones de $226.800 (10 % por cantidad) y abre el checkout del primero', async () => {
    const { version } = await leerParametro(a.db, 'legales')
    const c = comoCliente('token-nuevo-123456')
    await c.post('/pedidos', { cantidad: 2 }).expect(400)
    const r = await c.post('/pedidos', { cantidad: 2, terminos: version }).expect(200)
    expect(r.body.initPoint).toMatch(/^https:\/\/www\.mercadopago\.com\.ar\//)
    pedidoId = r.body.pedidoId
    const filas = (await a.db.query('SELECT id, numero, monto, estado, preapproval_id FROM suscripciones WHERE pedido_id = $1 ORDER BY numero', [pedidoId])).rows
    expect(filas.map(f => [f.numero, Number(f.monto), f.estado])).toEqual([[1, 226800, 'pendiente_pago'], [2, 226800, 'pendiente_pago']])
    ;[s1, s2] = filas.map(f => f.id as string) as [string, string]
    expect(r.body.suscripcionId).toBe(s1)
    // El pedido: 2 × 226.800 = 453.600, con el 10 %.
    const p = (await a.db.query('SELECT cantidad, total, descuento_pct FROM pedidos WHERE id = $1', [pedidoId])).rows[0]
    expect([p.cantidad, Number(p.total), Number(p.descuento_pct)]).toEqual([2, 453600, 10])
    // Solo el primero tiene suscripción en Mercado Pago: anual, por su monto, y vuelve a la página con el pedido y el equipo.
    expect(filas[1].preapproval_id).toBeNull()
    const [pre] = preDe(s1)
    expect(pre).toMatchObject({ monto: 226800, frecuenciaMeses: 12, status: 'pending', motivo: 'Centinela: equipo 1 de 2 (anual)', backUrl: `https://clientes.telemet.com.ar/suscripcion?pedido=${pedidoId}&equipo=${s1}` })
    expect(pre!.motivo!.length).toBeLessThanOrEqual(60)
    const cliente = (await a.db.query("SELECT origen, terminos_version FROM clientes WHERE mail = 'nuevo@prueba.com'")).rows[0]
    expect(cliente).toEqual({ origen: 'nuevo', terminos_version: version })
  })

  it('un aviso sin firma o con la firma mal se rechaza', async () => {
    await request(a.app).post(`/api/webhooks/mercadopago?data.id=${preDe(s1)[0]!.id}&type=subscription_preapproval`).send({}).expect(401)
  })

  it('el primero autorizado y cobrado: activo, un cobro, su licencia; el aviso repetido no duplica nada; el segundo sigue esperando', async () => {
    const pre = preDe(s1)[0]!.id
    mp.autorizar(pre)
    await webhook('subscription_preapproval', pre).expect(200)
    const aviso = mp.cobro(pre, 'approved')
    await webhook('subscription_authorized_payment', aviso).expect(200)
    await webhook('subscription_authorized_payment', aviso).expect(200)
    const e1 = (await a.db.query('SELECT estado, pagado_en FROM suscripciones WHERE id = $1', [s1])).rows[0]
    expect(e1.estado).toBe('activa')
    expect(e1.pagado_en).not.toBeNull()
    const cobros = (await a.db.query('SELECT monto FROM cobros WHERE suscripcion_id = $1', [s1])).rows
    expect(cobros.map(x => Number(x.monto))).toEqual([226800])
    expect((await a.db.query('SELECT count(*)::int AS n FROM licencias WHERE suscripcion_id = $1', [s1])).rows[0].n).toBe(1)
    expect((await estadoDe(s2)).estado).toBe('pendiente_pago')
    // La factura espera los datos del cliente (todavía no cargó el DNI): no se pidió ningún número a ARCA.
    expect((await a.db.query('SELECT estado FROM facturas WHERE cliente_id = (SELECT cliente_id FROM pedidos WHERE id = $1)', [pedidoId])).rows).toEqual([{ estado: 'esperando_datos' }])
    expect(arca.pedidos).toHaveLength(0)
    const mail = a.correo.enviados.find(m => m.para === 'nuevo@prueba.com' && /recibimos tu pago/i.test(m.asunto))!
    expect(mail.texto).toContain('equipo 1 de 2')
    expect(mail.texto).toContain('te falta pagar 1 equipo')
    // La página muestra el pedido con un equipo pago y otro por pagar.
    const estado = (await comoCliente('token-nuevo-123456').get('/estado').expect(200)).body
    const pedido = estado.pedidos.find((x: { id: string }) => x.id === pedidoId)
    expect(pedido).toMatchObject({ cantidad: 2, pagados: 1, porPagar: 1 })
    expect(pedido.equipos.map((x: { numero: number; puedePagar: boolean }) => [x.numero, x.puedePagar])).toEqual([[1, false], [2, true]])
  })

  it('retomar: pagar el segundo abre su checkout; volver a tocar Pagar da el mismo enlace; otro cliente no puede', async () => {
    const c = comoCliente('token-nuevo-123456')
    await c.post(`/suscripciones/${s1}/pagar`).expect(409)
    await comoCliente('token-otro-1234567').post(`/suscripciones/${s2}/pagar`).expect(404)
    const r1 = await c.post(`/suscripciones/${s2}/pagar`).expect(200)
    const r2 = await c.post(`/suscripciones/${s2}/pagar`).expect(200)
    expect(r2.body.initPoint).toBe(r1.body.initPoint)
    expect(preDe(s2)).toHaveLength(1)
    expect(preDe(s2)[0]).toMatchObject({ monto: 226800, motivo: 'Centinela: equipo 2 de 2 (anual)' })
    // Volviendo de Mercado Pago con el segundo autorizado: se consulta en el momento, sin esperar el aviso.
    mp.autorizar(preDe(s2)[0]!.id)
    const vuelta = (await c.post(`/pedidos/${pedidoId}/consultar`).expect(200)).body
    expect(vuelta.pedidos.find((x: { id: string }) => x.id === pedidoId).equipos[1].estado).toBe('activa')
    await webhook('subscription_authorized_payment', mp.cobro(preDe(s2)[0]!.id, 'approved')).expect(200)
    expect((await a.db.query('SELECT count(*)::int AS n FROM licencias l JOIN suscripciones s ON s.id = l.suscripcion_id WHERE s.pedido_id = $1', [pedidoId])).rows[0].n).toBe(2)
    // Ya no queda nada por pagar en el pedido.
    await c.post(`/suscripciones/${s2}/pagar`).expect(409)
  })

  it('con los datos de envío sale una factura B por cada cobro, con su DNI', async () => {
    const c = comoCliente('token-nuevo-123456')
    await c.put(`/pedidos/${pedidoId}/envio`, { ...ENVIO, docNro: '123' }).expect(400)
    await c.put(`/pedidos/${pedidoId}/envio`, ENVIO).expect(200)
    await esperar(async () => (await a.db.query("SELECT 1 FROM facturas WHERE estado = 'autorizada'")).rowCount === 2)
    const f = (await a.db.query("SELECT tipo, receptor_doc, total, numero, punto_venta FROM facturas WHERE estado = 'autorizada' ORDER BY numero")).rows
    expect(f.map(x => [x.tipo, x.receptor_doc, Number(x.total), x.numero, x.punto_venta])).toEqual([[6, '30123456', 226800, 1, 7], [6, '30123456', 226800, 2, 7]])
    expect(arca.pedidos.map(x => [x.tipo, x.total, x.docTipo])).toEqual([[6, 226800, 96], [6, 226800, 96]])
    const r = await c.get('/estado').expect(200)
    expect(r.body.facturas).toHaveLength(2)
    expect(r.body.facturas[0].representacion.encabezado.letra).toBe('B')
    expect(r.body.facturas[0].representacion.qr.url).toMatch(/^https:\/\/www\.afip\.gob\.ar\/fe\/qr\/\?p=/)
  })

  it('Eric despacha con la serie de cada equipo y el cliente recibe el seguimiento', async () => {
    const clienteId = (await a.db.query('SELECT cliente_id FROM pedidos WHERE id = $1', [pedidoId])).rows[0].cliente_id
    const ficha = (await request(a.app).get(`/api/admin/clientes/${clienteId}`).set('Cookie', cookies).expect(200)).body
    const pedido = ficha.pedidos.find((p: { id: string }) => p.id === pedidoId)
    expect(pedido.equipos.map((e: { numero: number; estado: string; monto: number; cobrado: number }) => [e.numero, e.estado, e.monto, e.cobrado])).toEqual([[1, 'activa', 226800, 226800], [2, 'activa', 226800, 226800]])
    const [l1, l2] = pedido.equipos.map((e: { licencia: { id: string } }) => e.licencia)
    await request(a.app).put(`/api/admin/pedidos/${pedidoId}/despacho`).set('Cookie', cookies)
      .send({ empresa: 'Andreani', seguimiento: 'AND-123', series: [{ licenciaId: l1.id, serie: 'cnt-001' }, { licenciaId: l2.id, serie: 'CNT-001' }] }).expect(400)
    await request(a.app).put(`/api/admin/pedidos/${pedidoId}/despacho`).set('Cookie', cookies)
      .send({ empresa: 'Andreani', seguimiento: 'AND-123', series: [{ licenciaId: l1.id, serie: 'cnt-001' }, { licenciaId: l2.id, serie: 'CNT-002' }] }).expect(200)
    const mail = a.correo.enviados.find(m => m.para === 'nuevo@prueba.com' && /ya salieron/.test(m.asunto))!
    expect(mail.texto).toContain('AND-123')
    expect(mail.texto).toContain('Andreani')
    const acciones = (await a.db.query('SELECT accion FROM bitacora WHERE entidad_id = $1', [pedidoId])).rows.map(x => x.accion)
    expect(acciones).toEqual(expect.arrayContaining(['pedido_iniciado', 'envio_cargado', 'pedido_despachado', 'despacho_avisado']))
    const deS1 = (await a.db.query('SELECT accion FROM bitacora WHERE entidad_id = $1', [s1])).rows.map(x => x.accion)
    expect(deS1).toEqual(expect.arrayContaining(['checkout_abierto', 'suscripcion_autorizada', 'pago_aprobado']))
  })

  it('emparejamiento: el equipo vinculado a la cuenta del cliente activa su licencia; en la cuenta de otro, no', async () => {
    expect(await equipoVinculado(a.ctx, { serie: 'CNT-001', mail: 'otro@prueba.com', telemetUsuarioId: null, telemetEquipoId: 'x' })).toBe('otro_cliente')
    expect(await equipoVinculado(a.ctx, { serie: ' cnt-001 ', mail: 'nuevo@prueba.com', telemetUsuarioId: null, telemetEquipoId: 'T-9' })).toBe('activada')
    expect(await equipoVinculado(a.ctx, { serie: 'CNT-001', mail: 'nuevo@prueba.com', telemetUsuarioId: null, telemetEquipoId: 'T-9' })).toBe('ya_activa')
    expect(await equipoVinculado(a.ctx, { serie: 'NO-EXISTE', mail: 'nuevo@prueba.com', telemetUsuarioId: null, telemetEquipoId: null })).toBe('sin_licencia')
    // A mano (hasta tener los endpoints de Telemet): Eric activa la otra.
    const l2 = (await a.db.query("SELECT id FROM licencias WHERE serie = 'CNT-002'")).rows[0].id
    await request(a.app).post(`/api/admin/licencias/${l2}/activar`).set('Cookie', cookies).expect(200)
    expect((await a.db.query("SELECT estado, activada_por FROM licencias WHERE serie = 'CNT-002'")).rows[0]).toEqual({ estado: 'activa', activada_por: 'manual' })
  })

  it('cobro rechazado de un equipo: aviso con la fecha y ese equipo; vencida la gracia se corta solo ese (no el otro ni la cuenta)', async () => {
    const pre1 = preDe(s1)[0]!.id
    await webhook('subscription_authorized_payment', mp.cobro(pre1, 'rejected')).expect(200)
    expect((await estadoDe(s1)).estado).toBe('pago_rechazado')
    expect((await estadoDe(s2)).estado).toBe('activa')
    const mail = a.correo.enviados.find(m => m.para === 'nuevo@prueba.com' && /no pudimos cobrar/i.test(m.asunto))!
    expect(mail.texto).toMatch(/se cortan los avisos y el acceso/)
    // El aviso nombra el equipo (el cobro y el corte son por equipo).
    expect(mail.texto).toContain('CNT-001')
    expect(mail.texto).not.toContain('CNT-002')
    // Unos días antes del corte, el recordatorio (una sola vez), y queda en la bitácora que WhatsApp todavía no salió.
    await a.db.query("UPDATE suscripciones SET gracia_hasta = now() + interval '2 days' WHERE id = $1", [s1])
    expect(await recordarCortes(a.ctx)).toBe(1)
    expect(await recordarCortes(a.ctx)).toBe(0)
    expect(a.correo.enviados.some(m => m.para === 'nuevo@prueba.com' && /sigue sin pagarse/.test(m.asunto))).toBe(true)
    expect((await a.db.query("SELECT count(*)::int AS n FROM bitacora WHERE accion = 'whatsapp_no_enviado' AND entidad_id = $1", [s1])).rows[0].n).toBeGreaterThanOrEqual(2)
    const antes = (await comoCliente('token-nuevo-123456').get('/acceso').expect(200)).body
    expect(antes.vencidos).toEqual([])
    expect(antes.porCortar.map((x: { equipos: string[] }) => x.equipos)).toEqual([['CNT-001']])
    await a.db.query("UPDATE suscripciones SET gracia_hasta = now() - interval '1 minute' WHERE id = $1", [s1])
    expect(await cortarVencidos(a.ctx)).toBe(1)
    const c = (await a.db.query("SELECT id, acceso FROM clientes WHERE mail = 'nuevo@prueba.com'")).rows[0]
    expect(c.acceso).toBe('activo')
    const corte = (await comoCliente('token-nuevo-123456').get('/acceso').expect(200)).body
    expect(corte.vencidos.map((v: { id: string; motivo: string }) => [v.id, v.motivo])).toEqual([['CNT-001', 'vencido']])
    // Del equipo cortado no sale ninguna alerta, por ningún canal; del otro, sí.
    const alerta = await enviarAviso(a.ctx, { ...ALERTA, tipo: 'alerta_equipo', equipoId: 'CNT-001', mail: 'nuevo@prueba.com', telefono: '1155556666', canales: ['email', 'whatsapp'], asunto: 'Alerta' })
    expect(alerta).toEqual({ email: 'bloqueado', whatsapp: 'bloqueado' })
    expect(a.correo.enviados.some(m => m.asunto === 'Alerta')).toBe(false)
    expect(await enviarAviso(a.ctx, { ...ALERTA, tipo: 'alerta_equipo', equipoId: 'CNT-002', mail: 'nuevo@prueba.com', canales: ['email'], asunto: 'Alerta del otro' })).toMatchObject({ email: 'enviado' })
    // Cuando Mercado Pago logra cobrar, vuelve solo; el período nuevo empieza ese día (los días sin pago quedan afuera).
    await webhook('subscription_authorized_payment', mp.cobro(pre1, 'approved')).expect(200)
    expect((await comoCliente('token-nuevo-123456').get('/acceso').expect(200)).body.vencidos).toEqual([])
    expect(await enviarAviso(a.ctx, { ...ALERTA, tipo: 'alerta_equipo', equipoId: 'CNT-001', mail: 'nuevo@prueba.com', canales: ['email'], asunto: 'Alerta 2' })).toMatchObject({ email: 'enviado' })
    const periodos = (await a.db.query('SELECT periodo_desde FROM cobros WHERE suscripcion_id = $1 ORDER BY creado_en', [s1])).rows
    expect(periodos).toHaveLength(2)
    expect(periodos[1].periodo_desde).toBe(periodos[0].periodo_desde)
    expect((await a.db.query("SELECT count(*)::int AS n FROM bitacora WHERE accion IN ('suscripcion_cortada', 'suscripcion_reactivada_por_pago') AND entidad_id = $1", [s1])).rows[0].n).toBe(2)
  })

  it('suspender la cuenta pausa cada equipo en Mercado Pago y reactivar los reanuda, con la misma clave en cada reintento', async () => {
    const clienteId = (await a.db.query("SELECT id FROM clientes WHERE mail = 'nuevo@prueba.com'")).rows[0].id
    mp.fallarProximas('pausar')
    const r = await request(a.app).post(`/api/admin/clientes/${clienteId}/suspender`).set('Cookie', cookies).send({ motivo: 'Prueba de suspensión' }).expect(200)
    expect(r.body.errores).toHaveLength(1)
    // Lo local quedó: los dos suspendidos, uno con el cambio pendiente a la vista.
    const estados = [await estadoDe(s1), await estadoDe(s2)]
    expect(estados.map(e => e.estado)).toEqual(['suspendida', 'suspendida'])
    expect(estados.map(e => e.mp_pendiente).filter(Boolean)).toEqual(['pausar'])
    const pendiente = estados[0].mp_pendiente === 'pausar' ? s1 : s2
    await request(a.app).post(`/api/admin/suscripciones/${pendiente}/reintentar-mp`).set('Cookie', cookies).expect(200)
    expect([preDe(s1)[0]!.status, preDe(s2)[0]!.status]).toEqual(['paused', 'paused'])
    const preP = preDe(pendiente)[0]!.id
    const pausas = mp.cambios.filter(x => x.status === 'paused' && x.id === preP)
    expect(pausas).toHaveLength(1)
    expect(pausas[0]!.clave).toMatch(new RegExp(`^pausar-${preP}-\\d+$`))
    await request(a.app).post(`/api/admin/clientes/${clienteId}/reactivar`).set('Cookie', cookies).expect(200)
    expect([preDe(s1)[0]!.status, preDe(s2)[0]!.status]).toEqual(['authorized', 'authorized'])
    expect([(await estadoDe(s1)).estado, (await estadoDe(s2)).estado]).toEqual(['activa', 'activa'])
    expect((await a.db.query('SELECT acceso FROM clientes WHERE id = $1', [clienteId])).rows[0].acceso).toBe('activo')
  })

  it('suspender un solo equipo: pausa su cobro y corta sus datos; el otro sigue; reactivar la cuenta no lo levanta', async () => {
    const clienteId = (await a.db.query("SELECT id FROM clientes WHERE mail = 'nuevo@prueba.com'")).rows[0].id
    await request(a.app).post(`/api/admin/suscripciones/${s2}/suspender`).set('Cookie', cookies).send({ motivo: 'no' }).expect(400)
    await request(a.app).post(`/api/admin/suscripciones/${s2}/suspender`).set('Cookie', cookies).send({ motivo: 'Equipo mal usado' }).expect(200)
    await request(a.app).post(`/api/admin/suscripciones/${s2}/suspender`).set('Cookie', cookies).send({ motivo: 'Otra vez' }).expect(409)
    expect((await estadoDe(s2)).estado).toBe('suspendida')
    expect((await estadoDe(s1)).estado).toBe('activa')
    expect([preDe(s1)[0]!.status, preDe(s2)[0]!.status]).toEqual(['authorized', 'paused'])
    const mail = a.correo.enviados.filter(m => m.para === 'nuevo@prueba.com' && /suspendimos la suscripción de un equipo/i.test(m.asunto)).at(-1)!
    expect(mail.texto).toContain('CNT-002')
    expect(mail.texto).toContain('Equipo mal usado')
    const acceso = (await comoCliente('token-nuevo-123456').get('/acceso').expect(200)).body
    expect(acceso.suspendida).toBe(false)
    expect(acceso.vencidos.map((v: { id: string; motivo: string }) => [v.id, v.motivo])).toEqual([['CNT-002', 'equipo_suspendido']])
    expect(await enviarAviso(a.ctx, { ...ALERTA, tipo: 'alerta_equipo', equipoId: 'CNT-002', mail: 'nuevo@prueba.com', canales: ['email'], asunto: 'Alerta 3' })).toMatchObject({ email: 'bloqueado' })
    // La cuenta suspendida y reactivada: el equipo suspendido aparte sigue suspendido y pausado.
    await request(a.app).post(`/api/admin/clientes/${clienteId}/suspender`).set('Cookie', cookies).send({ motivo: 'Toda la cuenta' }).expect(200)
    await request(a.app).post(`/api/admin/clientes/${clienteId}/reactivar`).set('Cookie', cookies).expect(200)
    expect([(await estadoDe(s1)).estado, (await estadoDe(s2)).estado]).toEqual(['activa', 'suspendida'])
    expect([preDe(s1)[0]!.status, preDe(s2)[0]!.status]).toEqual(['authorized', 'paused'])
    // Reactivar el equipo: vuelve a cobrarse y a verse.
    await request(a.app).post(`/api/admin/suscripciones/${s2}/reactivar`).set('Cookie', cookies).expect(200)
    await request(a.app).post(`/api/admin/suscripciones/${s2}/reactivar`).set('Cookie', cookies).expect(409)
    expect(await estadoDe(s2)).toMatchObject({ estado: 'activa', mp_pendiente: null, suspendida_en: null })
    expect(preDe(s2)[0]!.status).toBe('authorized')
    expect((await comoCliente('token-nuevo-123456').get('/acceso').expect(200)).body.vencidos).toEqual([])
    const deS2 = (await a.db.query('SELECT accion FROM bitacora WHERE entidad_id = $1', [s2])).rows.map(x => x.accion)
    expect(deS2).toEqual(expect.arrayContaining(['suscripcion_suspendida', 'suscripcion_reactivada', 'mp_suscripcion_pausada', 'mp_suscripcion_reanudada']))
  })

  it('la ficha y la lista muestran el cliente con sus métricas', async () => {
    const lista = (await request(a.app).get('/api/admin/clientes').set('Cookie', cookies).expect(200)).body.clientes
    const c = lista.find((x: { mail: string }) => x.mail === 'nuevo@prueba.com')
    // Cobrado: 226.800 (equipo 1) + 226.800 (equipo 2) + 226.800 (el equipo 1 otra vez, después del rechazo) = 680.400.
    expect(c).toMatchObject({ estado: 'al_dia', equipos: 2, activas: 2, cobrado: 680400 })
    const m = (await request(a.app).get('/api/admin/comercial/metricas').set('Cookie', cookies).expect(200)).body
    // Ingreso anual: 2 × 226.800 = 453.600.
    expect(m).toMatchObject({ pagando: 1, equiposPagos: 2, licenciasActivas: 2, ingresoAnual: 453600, existentes: 1, porDespachar: 0 })
  })

  it('dar de baja un equipo desde la ficha: cancela solo esa suscripción, sigue hasta el fin del año pago y avisa', async () => {
    await request(a.app).post(`/api/admin/suscripciones/${s2}/baja`).set('Cookie', cookies).expect(200)
    expect([preDe(s1)[0]!.status, preDe(s2)[0]!.status]).toEqual(['authorized', 'cancelled'])
    expect([(await estadoDe(s1)).estado, (await estadoDe(s2)).estado]).toEqual(['activa', 'cancelada'])
    await request(a.app).post(`/api/admin/suscripciones/${s2}/baja`).set('Cookie', cookies).expect(409)
    const mail = a.correo.enviados.filter(m => m.para === 'nuevo@prueba.com' && /dimos de baja/i.test(m.asunto)).at(-1)!
    expect(mail.texto).toContain('CNT-002')
    expect(mail.texto).toMatch(/El servicio sigue hasta el/)
    // Sigue vigente hasta el fin del año pago (la licencia pasa a baja cuando termina).
    expect((await comoCliente('token-nuevo-123456').get('/acceso').expect(200)).body.vencidos).toEqual([])
    expect((await a.db.query("SELECT estado FROM licencias WHERE serie = 'CNT-002'")).rows[0].estado).toBe('activa')
  })
})

describe('pendientes, equipos sin checkout, arrepentimiento y eliminación', () => {
  it('un pedido nuevo cancela las pendientes de los equipos sin pagar del anterior (nunca una autorizada)', async () => {
    const { version } = await leerParametro(a.db, 'legales')
    const c = comoCliente('token-otro-1234567')
    const r1 = await c.post('/pedidos', { cantidad: 1, terminos: version }).expect(200)
    const r2 = await c.post('/pedidos', { cantidad: 3, terminos: version }).expect(200)
    expect(preDe(r1.body.suscripcionId)[0]!.status).toBe('cancelled')
    expect((await a.db.query('SELECT estado, preapproval_id FROM suscripciones WHERE id = $1', [r1.body.suscripcionId])).rows[0]).toEqual({ estado: 'abandonada', preapproval_id: null })
    const nuevas = (await a.db.query('SELECT estado, preapproval_id, monto FROM suscripciones WHERE pedido_id = $1 ORDER BY numero', [r2.body.pedidoId])).rows
    expect(nuevas.map(x => [x.estado, !!x.preapproval_id, Number(x.monto)])).toEqual([['pendiente_pago', true, 226800], ['pendiente_pago', false, 226800], ['pendiente_pago', false, 226800]])
    expect((await a.db.query("SELECT detalle->>'motivo' AS m FROM bitacora WHERE accion = 'mp_pendiente_cancelada'")).rows.map(x => x.m)).toContain('reemplazada')
  })

  it('el barrido diario deja abandonados los equipos que nunca se empezaron a pagar en el plazo (sin tocar Mercado Pago)', async () => {
    const otro = (await a.db.query("SELECT id FROM clientes WHERE mail = 'otro@prueba.com'")).rows[0].id
    await a.db.query("UPDATE suscripciones SET creado_en = now() - interval '8 days' WHERE cliente_id = $1 AND estado = 'pendiente_pago' AND preapproval_id IS NULL", [otro])
    const cambiosAntes = mp.cambios.length
    const r = await barrerPendientesMP(a.ctx, { aplicar: true })
    expect(r.abandonadosSinCheckout).toBe(2)
    expect(mp.cambios.length).toBe(cambiosAntes)
    // La que tiene el checkout abierto (recién creada) no se toca.
    expect((await a.db.query("SELECT count(*)::int AS n FROM suscripciones WHERE cliente_id = $1 AND estado = 'pendiente_pago'", [otro])).rows[0].n).toBe(1)
    expect((await a.db.query("SELECT count(*)::int AS n FROM bitacora WHERE accion = 'suscripcion_abandonada'")).rows[0].n).toBeGreaterThanOrEqual(2)
  })

  it('arrepentimiento desde la página: cancela, devuelve todo y emite la nota de crédito', async () => {
    const { version } = await leerParametro(a.db, 'legales')
    const c = comoCliente('token-otro-1234567')
    const { pedidoId, suscripcionId } = (await c.post('/pedidos', { cantidad: 1, terminos: version }).expect(200)).body
    const pre = preDe(suscripcionId)[0]!
    // 1 equipo: sin descuento, 252.000.
    expect(pre.monto).toBe(252000)
    mp.autorizar(pre.id)
    await webhook('subscription_preapproval', pre.id).expect(200)
    await webhook('subscription_authorized_payment', mp.cobro(pre.id, 'approved')).expect(200)
    await c.put(`/pedidos/${pedidoId}/envio`, { ...ENVIO, docTipo: 'CUIT', docNro: '20-32292512-4', condicionIva: 'RESPONSABLE_INSCRIPTO' }).expect(200)
    await esperar(async () => (await a.db.query("SELECT 1 FROM facturas f JOIN cobros co ON co.id = f.cobro_id WHERE co.suscripcion_id = $1 AND f.estado = 'autorizada' AND f.tipo = 1", [suscripcionId])).rowCount === 1)
    const r = await c.post('/baja', { tipo: 'arrepentimiento', suscripcionId }).expect(200)
    expect(r.body.estado).toBe('procesada')
    expect(mp.suscripciones.get(pre.id)!.status).toBe('cancelled')
    expect(mp.reembolsos).toHaveLength(1)
    await esperar(async () => (await a.db.query("SELECT 1 FROM facturas f JOIN cobros co ON co.id = f.cobro_id WHERE co.suscripcion_id = $1 AND f.tipo = 3 AND f.estado = 'autorizada'", [suscripcionId])).rowCount === 1)
    expect((await a.db.query("SELECT count(*)::int AS n FROM licencias WHERE suscripcion_id = $1 AND estado = 'baja'", [suscripcionId])).rows[0].n).toBe(1)
    const mail = a.correo.enviados.find(m => m.para === 'otro@prueba.com' && /arrepentimiento est/.test(m.asunto))!
    expect(mail.texto).toContain('$ 252.000')
    const bajas = (await request(a.app).get('/api/admin/bajas').set('Cookie', cookies).expect(200)).body.bajas
    expect(bajas[0]).toMatchObject({ tipo: 'arrepentimiento', estado: 'procesada', emailEnviado: true, suscripcionId })
  })

  it('el botón público de arrepentimiento pide confirmar por email; responde igual si el email no es de nadie', async () => {
    await request(a.app).post('/api/cliente/arrepentimiento').send({ mail: 'nadie@prueba.com' }).expect(200)
    await request(a.app).post('/api/cliente/arrepentimiento').send({ mail: 'vieja@prueba.com' }).expect(200)
    const mail = a.correo.enviados.find(m => m.para === 'vieja@prueba.com' && /confirmá/i.test(m.asunto))!
    const token = /token=([A-Za-z0-9_-]+)/.exec(mail.html)![1]!
    const r = await request(a.app).post('/api/cliente/arrepentimiento/confirmar').send({ token }).expect(200)
    expect(r.body.estado).toBe('procesada')
  })

  it('eliminar un cliente cancela antes toda suscripción que pueda cobrar; si Mercado Pago falla, no se elimina', async () => {
    const clienteId = (await a.db.query("SELECT id FROM clientes WHERE mail = 'nuevo@prueba.com'")).rows[0].id
    const viva = (await a.db.query("SELECT id FROM suscripciones WHERE cliente_id = $1 AND estado = 'activa'", [clienteId])).rows[0].id
    mp.fallarProximas('cancelar')
    await request(a.app).delete(`/api/admin/clientes/${clienteId}`).set('Cookie', cookies).expect(502)
    expect((await a.db.query('SELECT eliminado_en FROM clientes WHERE id = $1', [clienteId])).rows[0].eliminado_en).toBeNull()
    await request(a.app).delete(`/api/admin/clientes/${clienteId}`).set('Cookie', cookies).expect(200)
    expect(preDe(viva)[0]!.status).toBe('cancelled')
    const c = (await a.db.query('SELECT eliminado_en, envio FROM clientes WHERE id = $1', [clienteId])).rows[0]
    expect(c.eliminado_en).not.toBeNull()
    expect(c.envio).toBeNull()
    // Las facturas se conservan (obligación legal).
    expect((await a.db.query("SELECT count(*)::int AS n FROM facturas WHERE cliente_id = $1 AND estado = 'autorizada'", [clienteId])).rows[0].n).toBeGreaterThan(0)
  })
})

describe('fin del año sin cargo de un cliente de antes', () => {
  const sumar = (dias: number) => new Date(Date.now() + dias * 86_400_000 - 3 * 3600_000).toISOString().slice(0, 10)

  it('avisa antes nombrando los equipos, una vez por escalón; si el aviso llega tarde, estira el sin cargo', async () => {
    await a.db.query("UPDATE clientes SET gratis_hasta = $1, aviso_fin_gratis_dias = NULL WHERE mail = 'vieja@prueba.com'", [sumar(10)])
    expect(await avisarFinSinCargo(a.ctx)).toBe(1)
    expect(await avisarFinSinCargo(a.ctx)).toBe(0)
    const mail = a.correo.enviados.filter(m => m.para === 'vieja@prueba.com' && /termina el año sin cargo/.test(m.asunto)).at(-1)!
    expect(mail.texto).toContain('Cámara (EQ-1)')
    expect(mail.texto).toContain('sin envío')
    // Faltan 2 días y nunca se avisó: el sin cargo se estira a 7 días desde hoy y sale el aviso.
    await a.db.query("UPDATE clientes SET gratis_hasta = $1, aviso_fin_gratis_dias = NULL WHERE mail = 'vieja@prueba.com'", [sumar(2)])
    expect(await avisarFinSinCargo(a.ctx)).toBe(1)
    expect((await a.db.query("SELECT gratis_hasta FROM clientes WHERE mail = 'vieja@prueba.com'")).rows[0].gratis_hasta).toBe(sumar(7))
    a.ctx.sesionesClientes.clear()
    const r = (await comoCliente('token-existente-123').get('/acceso').expect(200)).body
    expect(r.finSinCargo).toEqual({ fecha: sumar(7), equipos: ['Cámara'] })
  })

  it('suscribe sus equipos sin envío: licencia activa con su serie y el año pago empieza al terminar el sin cargo', async () => {
    const { version } = await leerParametro(a.db, 'legales')
    const c = comoCliente('token-existente-123')
    expect((await c.get('/estado').expect(200)).body.equiposParaSuscribir).toEqual([{ id: 'EQ-1', nombre: 'Cámara' }])
    await c.post('/pedidos', { cantidad: 1, terminos: version, equipos: ['OTRO-9'] }).expect(409)
    const { suscripcionId } = (await c.post('/pedidos', { cantidad: 1, terminos: version, equipos: ['EQ-1'] }).expect(200)).body
    const pre = preDe(suscripcionId)[0]!
    expect(pre.monto).toBe(252000)
    expect(pre.motivo).toBe('Centinela: equipo 1 de 1 que ya tenés (anual)')
    mp.autorizar(pre.id)
    await webhook('subscription_preapproval', pre.id).expect(200)
    await webhook('subscription_authorized_payment', mp.cobro(pre.id, 'approved')).expect(200)
    expect((await a.db.query('SELECT serie, estado, activada_por FROM licencias WHERE suscripcion_id = $1', [suscripcionId])).rows).toEqual([{ serie: 'EQ-1', estado: 'activa', activada_por: 'existente' }])
    expect((await a.db.query('SELECT periodo_desde FROM cobros WHERE suscripcion_id = $1', [suscripcionId])).rows[0].periodo_desde).toBe(sumar(7))
    expect(a.correo.enviados.some(m => m.para === 'vieja@prueba.com' && /sigue andando/.test(m.asunto))).toBe(true)
    // Nada que despachar, y ya no quedan equipos para suscribir.
    expect((await c.get('/estado').expect(200)).body.equiposParaSuscribir).toEqual([])
    const ficha = (await request(a.app).get('/api/admin/clientes?filtro=por_despachar').set('Cookie', cookies).expect(200)).body.clientes
    expect(ficha.some((x: { mail: string }) => x.mail === 'vieja@prueba.com')).toBe(false)
    // Datos de factura sin envío.
    await c.put('/factura', { nombre: 'Vieja SRL', docTipo: 'CUIT', docNro: '20-32292512-4', condicionIva: 'MONOTRIBUTO' }).expect(200)
  })
})
