// El recorrido comercial completo contra Postgres real, con Mercado Pago, ARCA y Telemet falsos (nunca se cobra de
// verdad): identificar al cliente, pedir equipos (suscripción anual), el webhook idempotente, la factura que espera los
// datos de envío, el despacho con el seguimiento, el emparejamiento de la licencia, el cobro rechazado con el corte,
// suspender y reactivar, las pendientes, el arrepentimiento y la eliminación.
import { createHmac } from 'node:crypto'
import request from 'supertest'
import { Secret, TOTP } from 'otpauth'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { guardarParametro, guardarSecreto, leerParametro, SECRETOS, SECRETOS_ARCA } from '../src/lib/parametros'
import { avisarFinSinCargo, cortarVencidos, recordarCortes } from '../src/comercial/pedidos'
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
  // El año sin cargo lejos en el futuro: el test no depende de la fecha en que corre.
  await guardarParametro(a.db, 'comercial', { ...COMERCIAL_INICIAL, gratisExistentes: { desde: '2026-12-08', hasta: '2099-12-08' } })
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

describe('pedir equipos, pagar y recibirlos', () => {
  let pedidoId: string
  let preapprovalId: string

  it('el pedido crea una suscripción anual por el total (2 × $252.000 = $504.000)', async () => {
    const { version } = await leerParametro(a.db, 'legales')
    const c = comoCliente('token-nuevo-123456')
    await c.post('/pedidos', { cantidad: 2 }).expect(400)
    const r = await c.post('/pedidos', { cantidad: 2, terminos: version }).expect(200)
    expect(r.body.initPoint).toMatch(/^https:\/\/www\.mercadopago\.com\.ar\//)
    pedidoId = r.body.pedidoId
    const s = [...mp.suscripciones.values()].find(x => x.externalReference === pedidoId)!
    preapprovalId = s.id
    expect(s).toMatchObject({ monto: 504000, frecuenciaMeses: 12, status: 'pending', backUrl: `https://clientes.telemet.com.ar/suscripcion?pedido=${pedidoId}` })
    const cliente = (await a.db.query("SELECT origen, terminos_version FROM clientes WHERE mail = 'nuevo@prueba.com'")).rows[0]
    expect(cliente).toEqual({ origen: 'nuevo', terminos_version: version })
  })

  it('un aviso sin firma o con la firma mal se rechaza', async () => {
    await request(a.app).post(`/api/webhooks/mercadopago?data.id=${preapprovalId}&type=subscription_preapproval`).send({}).expect(401)
  })

  it('autorizado y cobrado: activo, un cobro, dos licencias; el aviso repetido no duplica nada', async () => {
    mp.autorizar(preapprovalId)
    await webhook('subscription_preapproval', preapprovalId).expect(200)
    const aviso = mp.cobro(preapprovalId, 'approved')
    await webhook('subscription_authorized_payment', aviso).expect(200)
    await webhook('subscription_authorized_payment', aviso).expect(200)
    const p = (await a.db.query('SELECT estado, pagado_en FROM pedidos WHERE id = $1', [pedidoId])).rows[0]
    expect(p.estado).toBe('activa')
    expect(p.pagado_en).not.toBeNull()
    const cobros = (await a.db.query('SELECT monto, periodo_desde, periodo_hasta FROM cobros WHERE pedido_id = $1', [pedidoId])).rows
    expect(cobros).toHaveLength(1)
    expect(Number(cobros[0].monto)).toBe(504000)
    expect((await a.db.query('SELECT count(*)::int AS n FROM licencias WHERE pedido_id = $1', [pedidoId])).rows[0].n).toBe(2)
    // La factura espera los datos del cliente (todavía no cargó el DNI): no se pidió ningún número a ARCA.
    expect((await a.db.query('SELECT estado FROM facturas WHERE cliente_id = (SELECT cliente_id FROM pedidos WHERE id = $1)', [pedidoId])).rows).toEqual([{ estado: 'esperando_datos' }])
    expect(arca.pedidos).toHaveLength(0)
    expect(a.correo.enviados.some(m => m.para === 'nuevo@prueba.com' && /recibimos tu pago/i.test(m.asunto))).toBe(true)
  })

  it('con los datos de envío sale la factura B con su DNI y el período del año', async () => {
    const c = comoCliente('token-nuevo-123456')
    await c.put(`/pedidos/${pedidoId}/envio`, { ...ENVIO, docNro: '123' }).expect(400)
    await c.put(`/pedidos/${pedidoId}/envio`, ENVIO).expect(200)
    await esperar(async () => (await a.db.query("SELECT 1 FROM facturas WHERE estado = 'autorizada'")).rowCount === 1)
    const f = (await a.db.query("SELECT tipo, receptor_doc_tipo, receptor_doc, total, numero, punto_venta FROM facturas WHERE estado = 'autorizada'")).rows[0]
    expect(f).toMatchObject({ tipo: 6, receptor_doc_tipo: 'DNI', receptor_doc: '30123456', numero: 1, punto_venta: 7 })
    expect(Number(f.total)).toBe(504000)
    expect(arca.pedidos[0]).toMatchObject({ tipo: 6, total: 504000, docTipo: 96 })
    const r = await c.get('/estado').expect(200)
    expect(r.body.facturas[0].representacion.encabezado.letra).toBe('B')
    expect(r.body.facturas[0].representacion.qr.url).toMatch(/^https:\/\/www\.afip\.gob\.ar\/fe\/qr\/\?p=/)
  })

  it('Eric despacha con la serie de cada equipo y el cliente recibe el seguimiento', async () => {
    const ficha = (await request(a.app).get(`/api/admin/clientes/${(await a.db.query('SELECT cliente_id FROM pedidos WHERE id = $1', [pedidoId])).rows[0].cliente_id}`).set('Cookie', cookies).expect(200)).body
    const pedido = ficha.pedidos.find((p: { id: string }) => p.id === pedidoId)
    const [l1, l2] = pedido.licencias
    await request(a.app).put(`/api/admin/pedidos/${pedidoId}/despacho`).set('Cookie', cookies)
      .send({ empresa: 'Andreani', seguimiento: 'AND-123', series: [{ licenciaId: l1.id, serie: 'cnt-001' }, { licenciaId: l2.id, serie: 'CNT-001' }] }).expect(400)
    await request(a.app).put(`/api/admin/pedidos/${pedidoId}/despacho`).set('Cookie', cookies)
      .send({ empresa: 'Andreani', seguimiento: 'AND-123', series: [{ licenciaId: l1.id, serie: 'cnt-001' }, { licenciaId: l2.id, serie: 'CNT-002' }] }).expect(200)
    const mail = a.correo.enviados.find(m => m.para === 'nuevo@prueba.com' && /ya salió/.test(m.asunto))!
    expect(mail.texto).toContain('AND-123')
    expect(mail.texto).toContain('Andreani')
    const acciones = (await a.db.query("SELECT accion FROM bitacora WHERE entidad_id = $1", [pedidoId])).rows.map(x => x.accion)
    expect(acciones).toEqual(expect.arrayContaining(['pedido_iniciado', 'pago_aprobado', 'envio_cargado', 'pedido_despachado', 'despacho_avisado']))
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

  it('cobro rechazado: aviso con la fecha y los equipos; vencida la gracia, se cortan esos equipos (no la cuenta)', async () => {
    const aviso = mp.cobro(preapprovalId, 'rejected')
    await webhook('subscription_authorized_payment', aviso).expect(200)
    expect((await a.db.query('SELECT estado FROM pedidos WHERE id = $1', [pedidoId])).rows[0].estado).toBe('pago_rechazado')
    const mail = a.correo.enviados.find(m => m.para === 'nuevo@prueba.com' && /no pudimos cobrar/i.test(m.asunto))!
    expect(mail.texto).toMatch(/se cortan los avisos y el acceso/)
    // El aviso nombra los equipos (el corte es por equipo).
    expect(mail.texto).toContain('CNT-001')
    expect(mail.texto).toContain('CNT-002')
    // Unos días antes del corte, el recordatorio (una sola vez), y queda en la bitácora que WhatsApp todavía no salió.
    await a.db.query("UPDATE pedidos SET gracia_hasta = now() + interval '2 days' WHERE id = $1", [pedidoId])
    expect(await recordarCortes(a.ctx)).toBe(1)
    expect(await recordarCortes(a.ctx)).toBe(0)
    expect(a.correo.enviados.some(m => m.para === 'nuevo@prueba.com' && /sigue sin pagarse/.test(m.asunto))).toBe(true)
    expect((await a.db.query("SELECT count(*)::int AS n FROM bitacora WHERE accion = 'whatsapp_no_enviado' AND entidad_id = $1", [pedidoId])).rows[0].n).toBeGreaterThanOrEqual(2)
    const antes = (await comoCliente('token-nuevo-123456').get('/acceso').expect(200)).body
    expect(antes.vencidos).toEqual([])
    expect(antes.porCortar[0].equipos).toEqual(['CNT-001', 'CNT-002'])
    await a.db.query("UPDATE pedidos SET gracia_hasta = now() - interval '1 minute' WHERE id = $1", [pedidoId])
    expect(await cortarVencidos(a.ctx)).toBe(1)
    // La cuenta no se corta: se cortan los equipos de ese pedido.
    const c = (await a.db.query("SELECT id, acceso FROM clientes WHERE mail = 'nuevo@prueba.com'")).rows[0]
    expect(c.acceso).toBe('activo')
    const corte = (await comoCliente('token-nuevo-123456').get('/acceso').expect(200)).body
    expect(corte.vencidos.map((v: { id: string; motivo: string }) => [v.id, v.motivo])).toEqual([['CNT-001', 'vencido'], ['CNT-002', 'vencido']])
    // De un equipo vencido no sale ninguna alerta, por ningún canal; los avisos de la cuenta sí.
    const alerta = await enviarAviso(a.ctx, { tipo: 'alerta_equipo', equipoId: 'CNT-001', mail: 'nuevo@prueba.com', telefono: '1155556666', canales: ['email', 'whatsapp'], asunto: 'Alerta', titulo: 'Alerta', texto: 'x', boton: { texto: 'Ver', ruta: '/' } })
    expect(alerta).toEqual({ email: 'bloqueado', whatsapp: 'bloqueado' })
    expect(a.correo.enviados.some(m => m.asunto === 'Alerta')).toBe(false)
    // Cuando Mercado Pago logra cobrar, vuelve solo; el período nuevo empieza ese día (los días sin pago quedan afuera).
    await webhook('subscription_authorized_payment', mp.cobro(preapprovalId, 'approved')).expect(200)
    expect((await comoCliente('token-nuevo-123456').get('/acceso').expect(200)).body.vencidos).toEqual([])
    expect(await enviarAviso(a.ctx, { tipo: 'alerta_equipo', equipoId: 'CNT-001', mail: 'nuevo@prueba.com', canales: ['email'], asunto: 'Alerta 2', titulo: 'Alerta', texto: 'x', boton: { texto: 'Ver', ruta: '/' } })).toMatchObject({ email: 'enviado' })
    const periodos = (await a.db.query('SELECT periodo_desde FROM cobros WHERE pedido_id = $1 ORDER BY creado_en', [pedidoId])).rows
    expect(periodos).toHaveLength(2)
    expect(periodos[1].periodo_desde).toBe(periodos[0].periodo_desde)
    expect((await a.db.query("SELECT count(*)::int AS n FROM bitacora WHERE accion IN ('pedido_cortado', 'pedido_reactivado_por_pago') AND entidad_id = $1", [pedidoId])).rows[0].n).toBe(2)
  })

  it('suspender pausa en Mercado Pago y reactivar reanuda, con la misma clave en cada reintento', async () => {
    const clienteId = (await a.db.query("SELECT id FROM clientes WHERE mail = 'nuevo@prueba.com'")).rows[0].id
    mp.fallarProximas('pausar')
    const r1 = await request(a.app).post(`/api/admin/clientes/${clienteId}/suspender`).set('Cookie', cookies).send({ motivo: 'Prueba de suspensión' }).expect(200)
    expect(r1.body.errores).toHaveLength(1)
    // Lo local quedó: suspendido y con el cambio pendiente a la vista.
    expect((await a.db.query('SELECT estado, mp_pendiente FROM pedidos WHERE id = $1', [pedidoId])).rows[0]).toEqual({ estado: 'suspendida', mp_pendiente: 'pausar' })
    await request(a.app).post(`/api/admin/pedidos/${pedidoId}/reintentar-mp`).set('Cookie', cookies).expect(200)
    expect(mp.suscripciones.get(preapprovalId)!.status).toBe('paused')
    const pausa = mp.cambios.filter(x => x.status === 'paused')
    expect(pausa).toHaveLength(1)
    expect(pausa[0]!.clave).toMatch(new RegExp(`^pausar-${preapprovalId}-\\d+$`))
    await request(a.app).post(`/api/admin/clientes/${clienteId}/reactivar`).set('Cookie', cookies).expect(200)
    expect(mp.suscripciones.get(preapprovalId)!.status).toBe('authorized')
    expect((await a.db.query('SELECT estado, mp_pendiente FROM pedidos WHERE id = $1', [pedidoId])).rows[0]).toEqual({ estado: 'activa', mp_pendiente: null })
    expect((await a.db.query('SELECT acceso FROM clientes WHERE id = $1', [clienteId])).rows[0].acceso).toBe('activo')
  })

  it('la ficha y la lista muestran el cliente con sus métricas', async () => {
    const lista = (await request(a.app).get('/api/admin/clientes').set('Cookie', cookies).expect(200)).body.clientes
    const c = lista.find((x: { mail: string }) => x.mail === 'nuevo@prueba.com')
    expect(c).toMatchObject({ estado: 'al_dia', equipos: 2, activas: 2, cobrado: 1008000 })
    const m = (await request(a.app).get('/api/admin/comercial/metricas').set('Cookie', cookies).expect(200)).body
    expect(m).toMatchObject({ pagando: 1, equiposPagos: 2, licenciasActivas: 2, ingresoAnual: 504000, existentes: 1 })
  })
})

describe('pendientes, arrepentimiento y eliminación', () => {
  it('un pedido nuevo cancela la pendiente del anterior sin pagar (nunca una autorizada)', async () => {
    const { version } = await leerParametro(a.db, 'legales')
    const c = comoCliente('token-otro-1234567')
    const r1 = await c.post('/pedidos', { cantidad: 1, terminos: version }).expect(200)
    const r2 = await c.post('/pedidos', { cantidad: 3, terminos: version }).expect(200)
    const primera = [...mp.suscripciones.values()].find(x => x.externalReference === r1.body.pedidoId)!
    expect(primera.status).toBe('cancelled')
    expect((await a.db.query('SELECT estado, preapproval_id FROM pedidos WHERE id = $1', [r1.body.pedidoId])).rows[0]).toEqual({ estado: 'abandonado', preapproval_id: null })
    expect((await a.db.query('SELECT estado FROM pedidos WHERE id = $1', [r2.body.pedidoId])).rows[0].estado).toBe('pendiente_pago')
    expect((await a.db.query("SELECT detalle->>'motivo' AS m FROM bitacora WHERE accion = 'mp_pendiente_cancelada'")).rows.map(x => x.m)).toContain('reemplazada')
  })

  it('arrepentimiento desde la página: cancela, devuelve todo y emite la nota de crédito', async () => {
    const { version } = await leerParametro(a.db, 'legales')
    const c = comoCliente('token-otro-1234567')
    const { pedidoId } = (await c.post('/pedidos', { cantidad: 1, terminos: version }).expect(200)).body
    const pre = [...mp.suscripciones.values()].find(x => x.externalReference === pedidoId)!.id
    mp.autorizar(pre)
    await webhook('subscription_preapproval', pre).expect(200)
    await webhook('subscription_authorized_payment', mp.cobro(pre, 'approved')).expect(200)
    await c.put(`/pedidos/${pedidoId}/envio`, { ...ENVIO, docTipo: 'CUIT', docNro: '20-32292512-4', condicionIva: 'RESPONSABLE_INSCRIPTO' }).expect(200)
    await esperar(async () => (await a.db.query("SELECT 1 FROM facturas f JOIN pedidos p ON p.cliente_id = f.cliente_id WHERE p.id = $1 AND f.estado = 'autorizada' AND f.tipo = 1", [pedidoId])).rowCount === 1)
    const r = await c.post('/baja', { tipo: 'arrepentimiento', pedidoId }).expect(200)
    expect(r.body.estado).toBe('procesada')
    expect(mp.suscripciones.get(pre)!.status).toBe('cancelled')
    expect(mp.reembolsos).toHaveLength(1)
    await esperar(async () => (await a.db.query("SELECT 1 FROM facturas f JOIN pedidos p ON p.cliente_id = f.cliente_id WHERE p.id = $1 AND f.tipo = 3 AND f.estado = 'autorizada'", [pedidoId])).rowCount === 1)
    expect((await a.db.query("SELECT count(*)::int AS n FROM licencias WHERE pedido_id = $1 AND estado = 'baja'", [pedidoId])).rows[0].n).toBe(1)
    const mail = a.correo.enviados.find(m => m.para === 'otro@prueba.com' && /arrepentimiento est/.test(m.asunto))!
    expect(mail.texto).toContain('$ 252.000')
    const bajas = (await request(a.app).get('/api/admin/bajas').set('Cookie', cookies).expect(200)).body.bajas
    expect(bajas[0]).toMatchObject({ tipo: 'arrepentimiento', estado: 'procesada', emailEnviado: true })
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
    mp.fallarProximas('cancelar')
    await request(a.app).delete(`/api/admin/clientes/${clienteId}`).set('Cookie', cookies).expect(502)
    expect((await a.db.query('SELECT eliminado_en FROM clientes WHERE id = $1', [clienteId])).rows[0].eliminado_en).toBeNull()
    await request(a.app).delete(`/api/admin/clientes/${clienteId}`).set('Cookie', cookies).expect(200)
    const pre = (await a.db.query("SELECT preapproval_id FROM pedidos WHERE cliente_id = $1 AND preapproval_id IS NOT NULL LIMIT 1", [clienteId])).rows[0].preapproval_id
    expect(mp.suscripciones.get(pre)!.status).toBe('cancelled')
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
    const { pedidoId } = (await c.post('/pedidos', { cantidad: 1, terminos: version, equipos: ['EQ-1'] }).expect(200)).body
    const pre = [...mp.suscripciones.values()].find(x => x.externalReference === pedidoId)!
    expect(pre.monto).toBe(252000)
    mp.autorizar(pre.id)
    await webhook('subscription_preapproval', pre.id).expect(200)
    await webhook('subscription_authorized_payment', mp.cobro(pre.id, 'approved')).expect(200)
    expect((await a.db.query('SELECT serie, estado, activada_por FROM licencias WHERE pedido_id = $1', [pedidoId])).rows).toEqual([{ serie: 'EQ-1', estado: 'activa', activada_por: 'existente' }])
    expect((await a.db.query('SELECT periodo_desde FROM cobros WHERE pedido_id = $1', [pedidoId])).rows[0].periodo_desde).toBe(sumar(7))
    expect(a.correo.enviados.some(m => m.para === 'vieja@prueba.com' && /siguen andando/.test(m.asunto))).toBe(true)
    // Nada que despachar, y ya no quedan equipos para suscribir.
    expect((await c.get('/estado').expect(200)).body.equiposParaSuscribir).toEqual([])
    const ficha = (await request(a.app).get('/api/admin/clientes?filtro=por_despachar').set('Cookie', cookies).expect(200)).body.clientes
    expect(ficha.some((x: { mail: string }) => x.mail === 'vieja@prueba.com')).toBe(false)
    // Datos de factura sin envío.
    await c.put('/factura', { nombre: 'Vieja SRL', docTipo: 'CUIT', docNro: '20-32292512-4', condicionIva: 'MONOTRIBUTO' }).expect(200)
  })
})
