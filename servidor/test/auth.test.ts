// Superadmin: sin contraseña no entra; la primera contraseña sale de "Olvidé mi contraseña"; Google Authenticator
// obligatorio con alta por QR, anti-reuso del código; sin sesión, el panel responde 401.
import { Secret, TOTP } from 'otpauth'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { crearArnes, EMAIL_ADMIN, type Arnes } from './arnes'

let a: Arnes
beforeAll(async () => { a = await crearArnes() })
afterAll(async () => { await a.cerrar() })

const CONTRASENA = 'una-contraseña-larga-123'

describe('ingreso del superadmin', () => {
  it('sin sesión el panel no responde', async () => {
    await request(a.app).get('/api/admin/registros').expect(401)
  })

  it('sin contraseña cargada no entra; con el enlace del email elige una', async () => {
    await request(a.app).post('/api/auth/ingresar').send({ email: EMAIL_ADMIN, contrasena: CONTRASENA }).expect(401)
    await request(a.app).post('/api/auth/recuperar').send({ email: EMAIL_ADMIN }).expect(200)
    const email = a.correo.enviados.at(-1)!
    const token = /token=([A-Za-z0-9_-]+)/.exec(email.html)![1]!
    await request(a.app).post('/api/auth/restablecer').send({ token, contrasena: 'corta' }).expect(400)
    await request(a.app).post('/api/auth/restablecer').send({ token, contrasena: CONTRASENA }).expect(200)
    await request(a.app).post('/api/auth/restablecer').send({ token, contrasena: CONTRASENA }).expect(400)
  })

  it('doble factor: alta con QR, el código vale una sola vez y deja entrar al panel', async () => {
    const r1 = await request(a.app).post('/api/auth/ingresar').send({ email: EMAIL_ADMIN, contrasena: CONTRASENA }).expect(200)
    expect(r1.body.paso).toBe('alta2fa')
    const totp = new TOTP({ secret: Secret.fromBase32(r1.body.secreto), digits: 6, period: 30, algorithm: 'SHA1' })
    const codigo = totp.generate()
    await request(a.app).post('/api/auth/2fa').send({ desafio: r1.body.desafio, codigo: codigo === '000000' ? '111111' : '000000' }).expect(401)
    const r2 = await request(a.app).post('/api/auth/2fa').send({ desafio: r1.body.desafio, codigo }).expect(200)
    const cookies = r2.headers['set-cookie'] as unknown as string[]
    expect(cookies.some(c => c.startsWith('cat=') && c.includes('HttpOnly'))).toBe(true)
    await request(a.app).get('/api/admin/registros').set('Cookie', cookies).expect(200)
    // Mismo código otra vez: rechazado (anti-reuso).
    const r3 = await request(a.app).post('/api/auth/ingresar').send({ email: EMAIL_ADMIN, contrasena: CONTRASENA }).expect(200)
    expect(r3.body.paso).toBe('2fa')
    await request(a.app).post('/api/auth/2fa').send({ desafio: r3.body.desafio, codigo }).expect(401)
    const acciones = (await a.db.query('SELECT accion FROM bitacora ORDER BY id')).rows.map(f => f.accion)
    expect(acciones).toEqual(expect.arrayContaining(['ingreso_fallido', 'recuperacion_pedida', 'cambio_contrasena', '2fa_fallido', 'alta_2fa', 'ingreso']))
  })

  it('la bitácora no se puede modificar ni borrar', async () => {
    await expect(a.db.query("UPDATE bitacora SET accion = 'otra'")).rejects.toThrow(/no se puede modificar/)
    await expect(a.db.query('DELETE FROM bitacora')).rejects.toThrow(/no se puede borrar/)
  })
})
