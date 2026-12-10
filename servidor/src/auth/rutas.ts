// Ingreso del superadmin (copia de Web-AltoqueAds): contraseña + Google Authenticator obligatorio (ESTANDARES.md D1,
// anti-reuso del código), renovación, recuperación de contraseña (también la primera: el seed no pone ninguna),
// salida y tema. No hay registro abierto: el único usuario es el superadmin del seed.
import { Router, type Request } from 'express'
import rateLimit from 'express-rate-limit'
import { hash, verify } from '@node-rs/argon2'
import { Secret, TOTP } from 'otpauth'
import { z } from 'zod'
import type { Contexto } from '../contexto'
import { registrarBitacora } from '../lib/bitacora'
import { una } from '../lib/db'
import { AppError } from '../lib/errores'
import { ahora, desdeAhora } from '../lib/fecha'
import { leerParametro, remitenteDe } from '../lib/parametros'
import { hashToken, tokenAlAzar } from '../lib/tokens'
import { autenticar } from './autenticar'

const MARCA = 'Centinela'
const HORAS_RECUPERACION = 24
export const FALLIDOS_POR_CUENTA = 10

const email = z.string().trim().toLowerCase().email('Email inválido').max(200)
const ingresoSchema = z.object({ email, contrasena: z.string().min(1).max(200) })
const codigoSchema = z.object({ desafio: z.string().min(10), codigo: z.string().regex(/^\d{6}$/, 'El código tiene 6 números') })
const restablecerSchema = z.object({ token: z.string().min(10).max(200), contrasena: z.string().min(12, 'La contraseña tiene que tener 12 caracteres o más').max(200) })

let hashFicticio: Promise<string> | null = null
const hashParaComparar = () => (hashFicticio ??= hash('contraseña-que-nadie-tiene-' + tokenAlAzar()))

function totpDe(email: string, secreto: string): TOTP {
  return new TOTP({ issuer: MARCA, label: email, algorithm: 'SHA1', digits: 6, period: 30, secret: Secret.fromBase32(secreto) })
}

/** El paso de 30 segundos del código (con uno de tolerancia para cada lado), o null si no vale. */
export function pasoTotp(totp: TOTP, codigo: string, instante: Date = ahora()): number | null {
  const timestamp = instante.getTime()
  const delta = totp.validate({ token: codigo, window: 1, timestamp })
  return delta === null ? null : totp.counter({ timestamp }) + delta
}

interface FilaUsuario { id: string; email: string; nombre: string; rol: 'superadmin'; password_hash: string | null; activo: boolean; totp_secreto_cifrado: string | null; totp_activo_en: Date | null; tema: string; mostrar_ayudas: boolean }

export function rutasAuth(ctx: Contexto): Router {
  const r = Router()
  const { db, sesiones, cifrador, correo, config } = ctx
  const enTest = () => config.NODE_ENV === 'test'
  const limite = rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false, skip: enTest, message: { error: 'Demasiados intentos. Esperá unos minutos y probá de nuevo.' } })
  const limiteCuenta = rateLimit({
    windowMs: 15 * 60_000, limit: FALLIDOS_POR_CUENTA, standardHeaders: 'draft-8', legacyHeaders: false, skipSuccessfulRequests: true, skip: enTest,
    keyGenerator: req => `cuenta:${String((req.body as { email?: unknown } | undefined)?.email ?? '').trim().toLowerCase()}`,
    message: { error: 'Demasiados intentos con esta cuenta. Esperá unos minutos y probá de nuevo.' },
  })
  const fallido = (accion: string, usuarioId: string | null, req: Request, detalle?: Record<string, string>) =>
    registrarBitacora(db, { usuarioId, accion, entidad: 'usuario', entidadId: usuarioId, ip: req.ip, ...(detalle ? { detalle } : {}) })

  r.post('/ingresar', limite, limiteCuenta, async (req, res) => {
    const d = ingresoSchema.parse(req.body)
    const u = await una<FilaUsuario>(db, 'SELECT * FROM usuarios WHERE email = $1', [d.email])
    const valida = await verify(u?.password_hash ?? await hashParaComparar(), d.contrasena) && !!u?.password_hash
    if (!u || !valida || !u.activo) {
      await fallido('ingreso_fallido', u?.id ?? null, req, u ? { motivo: !u.activo ? 'usuario_inactivo' : 'contrasena' } : { motivo: 'email_inexistente', email: d.email.slice(0, 120) })
      throw new AppError(401, 'Email o contraseña incorrectos', 'credenciales')
    }
    // Doble factor obligatorio. La primera vez se da de alta: QR para Google Authenticator; el alta se completa con
    // el primer código correcto.
    const desafio = sesiones.firmarDesafio(u.id)
    if (u.totp_activo_en && u.totp_secreto_cifrado) return void res.json({ paso: '2fa', desafio })
    const secreto = new Secret({ size: 20 }).base32
    await db.query('UPDATE usuarios SET totp_secreto_cifrado = $2, totp_activo_en = NULL, totp_ultimo_paso = NULL WHERE id = $1', [u.id, cifrador.cifrar(secreto)])
    res.json({ paso: 'alta2fa', desafio, otpauthUrl: totpDe(u.email, secreto).toString(), secreto })
  })

  r.post('/2fa', limite, async (req, res) => {
    const d = codigoSchema.parse(req.body)
    const usuarioId = sesiones.verificarDesafio(d.desafio)
    const u = await una<FilaUsuario>(db, 'SELECT * FROM usuarios WHERE id = $1', [usuarioId])
    if (!u?.totp_secreto_cifrado || !u.activo) {
      await fallido('2fa_fallido', u?.id ?? null, req, { motivo: 'sin_doble_factor' })
      throw new AppError(401, 'Código incorrecto', 'codigo_incorrecto')
    }
    const paso = pasoTotp(totpDe(u.email, cifrador.descifrar(u.totp_secreto_cifrado)), d.codigo)
    // Anti-reuso: cada código sirve una vez. Se marca el paso de forma atómica.
    const usado = paso === null ? 0 : (await db.query('UPDATE usuarios SET totp_ultimo_paso = $2 WHERE id = $1 AND (totp_ultimo_paso IS NULL OR totp_ultimo_paso < $2)', [u.id, paso])).rowCount ?? 0
    if (!usado) {
      await fallido('2fa_fallido', u.id, req, { motivo: paso === null ? 'codigo_incorrecto' : 'codigo_reusado' })
      throw new AppError(401, paso === null ? 'Código incorrecto' : 'Ese código ya se usó. Esperá el siguiente.', 'codigo_incorrecto')
    }
    if (!u.totp_activo_en) {
      await db.query('UPDATE usuarios SET totp_activo_en = now() WHERE id = $1', [u.id])
      await registrarBitacora(db, { usuarioId: u.id, accion: 'alta_2fa', entidad: 'usuario', entidadId: u.id, ip: req.ip })
    }
    await sesiones.emitir(req, res, { id: u.id, rol: u.rol })
    await registrarBitacora(db, { usuarioId: u.id, accion: 'ingreso', ip: req.ip })
    res.json({ paso: 'listo' })
  })

  r.post('/renovar', async (req, res) => {
    await sesiones.renovar(req, res)
    res.json({ ok: true })
  })

  r.post('/salir', async (req, res) => {
    const usuarioId = await sesiones.cerrar(req, res)
    if (usuarioId) await registrarBitacora(db, { usuarioId, accion: 'salida', entidad: 'usuario', entidadId: usuarioId, ip: req.ip })
    res.json({ ok: true })
  })

  r.post('/recuperar', limite, async (req, res) => {
    const d = z.object({ email }).parse(req.body)
    const u = await una<FilaUsuario>(db, 'SELECT * FROM usuarios WHERE email = $1', [d.email])
    if (u?.activo) {
      const token = tokenAlAzar()
      await db.query('INSERT INTO tokens_email (usuario_id, token_hash, expira_en) VALUES ($1, $2, $3)', [u.id, hashToken(token), desdeAhora({ horas: HORAS_RECUPERACION })])
      const casilla = await leerParametro(db, 'casilla')
      const url = `${config.APP_URL}/admin/restablecer?token=${token}`
      await correo.enviar({
        para: u.email, ...(casilla[0] ? { de: remitenteDe(casilla[0]) } : {}), asunto: 'Elegí tu contraseña del superadmin de Centinela',
        html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;color:#111"><h1 style="font-size:22px">Contraseña nueva</h1>
<p>Tocá el botón para elegir tu contraseña. El enlace vence en 24 horas. Si no lo pediste, ignorá este email.</p>
<p><a href="${url}" style="display:inline-block;background:#111;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none">Elegir contraseña</a></p></div>`,
      })
      await registrarBitacora(db, { usuarioId: u.id, accion: 'recuperacion_pedida', entidad: 'usuario', entidadId: u.id, ip: req.ip })
    }
    res.json({ ok: true })
  })

  r.post('/restablecer', limite, async (req, res) => {
    const d = restablecerSchema.parse(req.body)
    const t = await una<{ usuario_id: string }>(db, 'UPDATE tokens_email SET usado_en = now() WHERE token_hash = $1 AND usado_en IS NULL AND expira_en > now() RETURNING usuario_id', [hashToken(d.token)])
    if (!t) throw new AppError(400, 'El enlace venció o ya se usó. Pedí uno nuevo.', 'token_invalido')
    await db.query('UPDATE usuarios SET password_hash = $2 WHERE id = $1', [t.usuario_id, await hash(d.contrasena)])
    await sesiones.revocarTodas(t.usuario_id)
    await registrarBitacora(db, { usuarioId: t.usuario_id, accion: 'cambio_contrasena', entidad: 'usuario', entidadId: t.usuario_id, ip: req.ip })
    res.json({ ok: true })
  })

  r.get('/yo', autenticar(ctx), async (req, res) => {
    const u = await una<FilaUsuario>(db, 'SELECT * FROM usuarios WHERE id = $1', [req.usuario!.id])
    if (!u?.activo) throw new AppError(401, 'Sesión vencida', 'sin_sesion')
    res.json({ usuario: { id: u.id, nombre: u.nombre, email: u.email, rol: u.rol, tema: u.tema, mostrarAyudas: u.mostrar_ayudas } })
  })

  // Tema del panel (Claro / Auto / Oscuro, ESTANDARES.md G1): se guarda en la cuenta.
  r.put('/tema', autenticar(ctx), async (req, res) => {
    const tema = z.enum(['claro', 'auto', 'oscuro']).parse(req.body?.tema)
    const antes = await una<{ tema: string }>(db, 'SELECT tema FROM usuarios WHERE id = $1', [req.usuario!.id])
    if (antes && antes.tema !== tema) {
      await db.query('UPDATE usuarios SET tema = $2 WHERE id = $1', [req.usuario!.id, tema])
      await registrarBitacora(db, { usuarioId: req.usuario!.id, accion: 'tema_cambiado', entidad: 'usuario', entidadId: req.usuario!.id, detalle: { antes: antes.tema, despues: tema }, ip: req.ip })
    }
    res.json({ tema })
  })

  // Ayudas de cada pantalla (ESTANDARES.md D8): la X de una GuiaAyuda las oculta todas; el interruptor del pie del
  // menú las vuelve a mostrar. Se guarda en la cuenta (vale en todos sus dispositivos).
  r.put('/ayudas', autenticar(ctx), async (req, res) => {
    const mostrar = z.boolean().parse(req.body?.mostrar)
    const r1 = await db.query('UPDATE usuarios SET mostrar_ayudas = $2 WHERE id = $1 AND mostrar_ayudas <> $2', [req.usuario!.id, mostrar])
    if (r1.rowCount) await registrarBitacora(db, { usuarioId: req.usuario!.id, accion: 'ayudas_cambiadas', entidad: 'usuario', entidadId: req.usuario!.id, detalle: { mostrar }, ip: req.ip })
    res.json({ mostrar })
  })

  return r
}
