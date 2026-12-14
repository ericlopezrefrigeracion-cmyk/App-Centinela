// Superadmin según ESTANDARES.md D (10/12/2026): Bitácora con filtros y "Ver más" (D2), restablecer el autenticador
// desde el panel (D1), ayudas que se ocultan y se guardan en la cuenta (D8) y la configuración de ARCA de punta a punta
// (pedido de certificado, certificado, punto de venta verificado contra ARCA aunque se haya guardado antes). Los
// valores esperados salen de cuentas hechas a mano, no de lo que calcula el código.
import forge from 'node-forge'
import { Secret, TOTP } from 'otpauth'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { patronLike } from '../src/lib/bitacora'
import { leerSecreto, SECRETOS_ARCA } from '../src/lib/parametros'
import { crearArnes, EMAIL_ADMIN, type Arnes } from './arnes'
import { crearArcaFalso } from './mpFalso'

let a: Arnes
let cookies: string[]
const CONTRASENA = 'contraseña-de-prueba-larga'
const arca = crearArcaFalso()
const consultas: number[] = []
const ultimoOriginal = arca.cliente.ultimoAutorizado.bind(arca.cliente)
arca.cliente.ultimoAutorizado = async (pv: number, tipo: number) => { consultas.push(pv); return ultimoOriginal(pv, tipo) }

async function sesion(): Promise<string[]> {
  await request(a.app).post('/api/auth/recuperar').send({ email: EMAIL_ADMIN })
  const token = /token=([A-Za-z0-9_-]+)/.exec(a.correo.enviados.at(-1)!.html)![1]!
  await request(a.app).post('/api/auth/restablecer').send({ token, contrasena: CONTRASENA }).expect(200)
  const r1 = await request(a.app).post('/api/auth/ingresar').send({ email: EMAIL_ADMIN, contrasena: CONTRASENA }).expect(200)
  const codigo = new TOTP({ secret: Secret.fromBase32(r1.body.secreto) }).generate()
  return (await request(a.app).post('/api/auth/2fa').send({ desafio: r1.body.desafio, codigo }).expect(200)).headers['set-cookie'] as unknown as string[]
}

beforeAll(async () => {
  a = await crearArnes({ deps: { clienteArca: () => arca.cliente as never } })
  cookies = await sesion()
})
afterAll(async () => { await a.cerrar() })

describe('Bitácora (D2)', () => {
  it('filtra los accesos, busca texto y pagina con "Ver más"', async () => {
    // 3 filas de una acción inventada, con un texto propio en el detalle.
    for (const n of [1, 2, 3]) await a.db.query("INSERT INTO bitacora (accion, detalle) VALUES ('prueba_pagina', $1)", [JSON.stringify({ marca: `xyz-${n}` })])
    const accesos = await request(a.app).get('/api/admin/bitacora?accion=accesos').set('Cookie', cookies).expect(200)
    const acciones = new Set((accesos.body.filas as { accion: string }[]).map(f => f.accion))
    expect(acciones.has('ingreso')).toBe(true)
    expect(acciones.has('prueba_pagina')).toBe(false)
    const buscadas = await request(a.app).get('/api/admin/bitacora?buscar=xyz-2').set('Cookie', cookies).expect(200)
    expect(buscadas.body.filas).toHaveLength(1)
    // "Ver más": las de antes del id de la más nueva de las tres (quedan las otras dos).
    const tres = await request(a.app).get('/api/admin/bitacora?accion=prueba_pagina').set('Cookie', cookies).expect(200)
    expect(tres.body.filas).toHaveLength(3)
    const masNueva = tres.body.filas[0].id as string
    const resto = await request(a.app).get(`/api/admin/bitacora?accion=prueba_pagina&antesDe=${masNueva}`).set('Cookie', cookies).expect(200)
    expect(resto.body.filas).toHaveLength(2)
    expect(tres.body.acciones).toContainEqual({ accion: 'prueba_pagina', cantidad: 3 })
    expect(tres.body.retencionDias).toBe(730)
  })

  it('las fechas se validan y un día sin filas devuelve vacío', async () => {
    await request(a.app).get('/api/admin/bitacora?desde=2026-02-31').set('Cookie', cookies).expect(400)
    const viejo = await request(a.app).get('/api/admin/bitacora?desde=2001-01-01&hasta=2001-01-01').set('Cookie', cookies).expect(200)
    expect(viejo.body.filas).toEqual([])
  })

  it('los comodines de la búsqueda se buscan tal cual', () => {
    expect(patronLike('50%_a')).toBe('%50\\%\\_a%')
  })
})

describe('Ayudas (D8)', () => {
  it('se ocultan y se vuelven a mostrar, guardado en la cuenta', async () => {
    expect((await request(a.app).get('/api/auth/yo').set('Cookie', cookies).expect(200)).body.usuario.mostrarAyudas).toBe(true)
    await request(a.app).put('/api/auth/ayudas').set('Cookie', cookies).send({ mostrar: false }).expect(200)
    expect((await request(a.app).get('/api/auth/yo').set('Cookie', cookies).expect(200)).body.usuario.mostrarAyudas).toBe(false)
    await request(a.app).put('/api/auth/ayudas').set('Cookie', cookies).send({ mostrar: 'no' }).expect(400)
    await request(a.app).put('/api/auth/ayudas').set('Cookie', cookies).send({ mostrar: true }).expect(200)
  })
})

describe('ARCA en Integraciones', () => {
  it('pedido, certificado y punto de venta: se verifica contra ARCA aunque se haya guardado antes del certificado', async () => {
    // CUIT válida armada a mano: 20-12345678-6 (dígito verificador 6 con los pesos 5,4,3,2,7,6,5,4,3,2).
    await request(a.app).post('/api/admin/facturacion/csr').set('Cookie', cookies).send({ cuit: '20-12345678-6', razonSocial: 'Eric Prueba' }).expect(200)
    const csr = await request(a.app).get('/api/admin/facturacion/csr').set('Cookie', cookies).expect(200)
    expect(String(csr.text ?? csr.body)).toContain('BEGIN CERTIFICATE REQUEST')
    const datos = { puntoVenta: 7, razonSocial: 'Eric Prueba', domicilio: 'Calle 1', condicionIva: 'IVA Responsable Inscripto', iibb: 'Exento', inicioActividades: '2020-01-01' }
    // Sin certificado: se guarda sin preguntarle a ARCA.
    await request(a.app).put('/api/admin/facturacion/datos').set('Cookie', cookies).send(datos).expect(200)
    expect(consultas).toEqual([])

    // El certificado que "devuelve ARCA": firmado para la clave del pedido (la que quedó cifrada en la base).
    const claveCsr = (await leerSecreto(a.db, a.ctx.cifrador, SECRETOS_ARCA.clavePrivada))!
    const privada = forge.pki.privateKeyFromPem(claveCsr)
    const cert = forge.pki.createCertificate()
    cert.publicKey = forge.pki.setRsaPublicKey(privada.n, privada.e)
    cert.serialNumber = '01'
    cert.validity.notBefore = new Date('2026-01-01T00:00:00Z')
    cert.validity.notAfter = new Date('2028-01-01T00:00:00Z')
    cert.setSubject([{ name: 'commonName', value: 'centinela' }])
    cert.setIssuer([{ name: 'commonName', value: 'ARCA de prueba' }])
    cert.sign(privada, forge.md.sha256.create())
    await request(a.app).put('/api/admin/facturacion/certificado').set('Cookie', cookies).send({ certificado: 'no es un certificado, pero es largo' }).expect(400)
    const r = await request(a.app).put('/api/admin/facturacion/certificado').set('Cookie', cookies).send({ certificado: forge.pki.certificateToPem(cert) }).expect(200)
    expect(r.body.vencimiento).toBe('2028-01-01')

    // Mismo punto de venta que antes: como nunca se verificó con este certificado, ahora sí se le pregunta a ARCA.
    await request(a.app).put('/api/admin/facturacion/datos').set('Cookie', cookies).send(datos).expect(200)
    expect(consultas).toEqual([7])
    // Ya verificado y sin cambios: no se vuelve a preguntar.
    await request(a.app).put('/api/admin/facturacion/datos').set('Cookie', cookies).send({ ...datos, domicilio: 'Calle 2' }).expect(200)
    expect(consultas).toEqual([7])

    const estado = await request(a.app).get('/api/admin/facturacion').set('Cookie', cookies).expect(200)
    expect(estado.body.lista).toBe(true)
    expect(estado.body.certificadoCargado).toBe(true)
    // La clave privada nunca sale del servidor.
    expect(JSON.stringify(estado.body)).not.toContain('PRIVATE KEY')
  })
})

describe('Restablecer el autenticador (D1)', () => {
  it('pide la contraseña, borra autenticador y contraseña, cierra las sesiones y queda en la bitácora', async () => {
    await request(a.app).post('/api/admin/autenticador/restablecer').set('Cookie', cookies).send({ contrasena: 'otra-cualquiera' }).expect(401)
    await request(a.app).post('/api/admin/autenticador/restablecer').set('Cookie', cookies).send({ email: 'nadie@prueba.com', contrasena: CONTRASENA }).expect(404)
    const r = await request(a.app).post('/api/admin/autenticador/restablecer').set('Cookie', cookies).send({ contrasena: CONTRASENA }).expect(200)
    expect(r.body.propio).toBe(true)
    const u = (await a.db.query('SELECT totp_secreto_cifrado, totp_activo_en, password_hash FROM usuarios WHERE email = $1', [EMAIL_ADMIN])).rows[0]
    expect(u).toEqual({ totp_secreto_cifrado: null, totp_activo_en: null, password_hash: null })
    const abiertas = (await a.db.query("SELECT count(*)::int AS n FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id WHERE u.email = $1 AND s.revocada_en IS NULL", [EMAIL_ADMIN])).rows[0].n
    expect(abiertas).toBe(0)
    const acciones = (await a.db.query('SELECT accion FROM bitacora ORDER BY id')).rows.map(f => f.accion)
    expect(acciones).toEqual(expect.arrayContaining(['autenticador_restablecer_fallido', 'autenticador_restablecido']))
    // Sin contraseña no entra: vuelve por "Olvidé mi contraseña" y ve el QR nuevo.
    await request(a.app).post('/api/auth/ingresar').send({ email: EMAIL_ADMIN, contrasena: CONTRASENA }).expect(401)
  })
})
