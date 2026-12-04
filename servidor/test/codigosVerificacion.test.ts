// Códigos de verificación de la casilla: de qué remitente vienen y qué número es el código. Los valores esperados son
// los números escritos en cada email de ejemplo (copiados del formato real de cada red), no salen del código.
import { describe, expect, it } from 'vitest'
import { codigoEnTexto, detectarCodigo, servicioDelRemitente } from '../src/lib/codigosVerificacion'
import { PARAMETROS_INICIALES } from '../src/lib/parametros'

const servicios = PARAMETROS_INICIALES.codigos.servicios

describe('servicioDelRemitente', () => {
  it('reconoce el dominio y sus subdominios, y nada más', () => {
    expect(servicioDelRemitente('Instagram <security@mail.instagram.com>', servicios)).toBe('Instagram')
    expect(servicioDelRemitente('no-reply@accounts.google.com', servicios)).toBe('YouTube / Google')
    expect(servicioDelRemitente('TikTok <register@account.tiktok.com>', servicios)).toBe('TikTok')
    expect(servicioDelRemitente('Facebook <security@facebookmail.com>', servicios)).toBe('Facebook')
    expect(servicioDelRemitente('alguien@noinstagram.com', servicios)).toBeNull()
    expect(servicioDelRemitente('vendedor@gmail.com', servicios)).toBeNull()
  })
})

describe('codigoEnTexto', () => {
  it('toma el número que sigue a la palabra clave', () => {
    expect(codigoEnTexto('Hola Martín. Usá este código para confirmar tu cuenta: 482913. Si no fuiste vos, ignoralo.')).toBe('482913')
    expect(codigoEnTexto('Your verification code is 731 204')).toBe('731204')
    expect(codigoEnTexto('Your confirmation code is FB-90817')).toBe('90817')
  })
  it('sin palabra clave cerca no inventa un código', () => {
    expect(codigoEnTexto('Av. Siempreviva 742, piso 3. Llamá al 4567-8901.')).toBeNull()
    expect(codigoEnTexto('')).toBeNull()
  })
})

describe('detectarCodigo', () => {
  it('Instagram con el código al principio del asunto', () => {
    expect(detectarCodigo({ de: 'Instagram <security@mail.instagram.com>', asunto: '590234 es tu código de Instagram', texto: 'Alguien intentó…' }, servicios))
      .toEqual({ servicio: 'Instagram', codigo: '590234' })
  })
  it('Google con prefijo G- en el asunto', () => {
    expect(detectarCodigo({ de: 'Google <noreply@google.com>', asunto: 'G-318274 es tu código de verificación de Google', texto: null }, servicios))
      .toEqual({ servicio: 'YouTube / Google', codigo: '318274' })
  })
  it('TikTok con el código solo en el cuerpo', () => {
    expect(detectarCodigo({ de: 'TikTok <register@account.tiktok.com>', asunto: 'Verificá tu email', texto: 'Para terminar, ingresá este código de verificación:\n\n604125\n\nVence en 5 minutos.' }, servicios))
      .toEqual({ servicio: 'TikTok', codigo: '604125' })
  })
  it('un remitente que no está en la lista no da código aunque traiga uno', () => {
    expect(detectarCodigo({ de: 'promo@tienda.com', asunto: 'Tu código de descuento 123456', texto: null }, servicios)).toBeNull()
  })
  it('un email de una red sin código (aviso de inicio de sesión) no da código', () => {
    expect(detectarCodigo({ de: 'security@mail.instagram.com', asunto: 'Nuevo inicio de sesión en Instagram', texto: 'Notamos un inicio de sesión desde Chrome en Windows.' }, servicios)).toBeNull()
  })
})
