// Arnés de los tests de la API: una base Postgres real nueva por archivo (TEST_PG_URL, el Postgres del CI, la misma
// versión que producción) con las migraciones, un correo en memoria y un Telemet falso.
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import pino from 'pino'
import { crearApp } from '../src/app'
import type { Deps } from '../src/contexto'
import { leerConfig } from '../src/config'
import { crearCifrador } from '../src/lib/cifrado'
import { crearCorreoMemoria } from '../src/lib/correo'
import { crearDb, migrar } from '../src/lib/db'

export const EMAIL_ADMIN = 'eric@prueba.com'

/** Telemet falso: un token conocido → el mail de esa cuenta. */
export function telemetFalso(tokens: Map<string, string>, llamadas: string[] = []): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    llamadas.push(u)
    if (u.endsWith('/app/perfil')) {
      const auth = new Headers(init?.headers).get('authorization') ?? ''
      const mail = tokens.get(auth.replace(/^Bearer /, ''))
      return mail ? new Response(JSON.stringify({ mail, nombre: 'X' }), { status: 200 }) : new Response('{"detail":"no"}', { status: 401 })
    }
    return new Response('{}', { status: 200 })
  }) as typeof fetch
}

export async function crearArnes(o: { fetch?: typeof fetch; env?: Record<string, string>; deps?: Partial<Deps> } = {}) {
  const urlBase = process.env.TEST_PG_URL ?? 'postgresql://test:test@localhost:5432/postgres'
  const nombre = `centinela_test_${randomBytes(6).toString('hex')}`
  const admin = new pg.Client({ connectionString: urlBase })
  await admin.connect()
  await admin.query(`CREATE DATABASE ${nombre}`)
  await admin.end()
  const url = urlBase.replace(/\/[^/]*$/, `/${nombre}`)
  const db = crearDb(url, 3)
  await migrar(db, join(import.meta.dirname, '..', 'migraciones'))
  await db.query("INSERT INTO usuarios (email, nombre) VALUES ($1, 'Eric')", [EMAIL_ADMIN])
  const config = leerConfig({
    NODE_ENV: 'test', DATABASE_URL: url, JWT_SECRET: 'x'.repeat(40), MASTER_KEY: randomBytes(32).toString('base64'),
    APP_URL: 'https://clientes.telemet.com.ar', TELEMET_API_URL: 'https://api.telemet.prueba',
    // Lo publicado del sitio (las landings que sirve la API): una carpeta temporal por archivo de tests.
    SITIO_DIR: mkdtempSync(join(tmpdir(), 'sitio-')),
    // Las redes del pie de las landings: un dominio reservado (.invalid), así ningún test sale a Web-redes de verdad.
    REDES_URL: 'https://redes.invalid/api/publico/redes/centinela',
    ...o.env,
  })
  const correo = crearCorreoMemoria()
  const log = pino({ level: 'silent' })
  const app = crearApp({ config, log, db, correo, cifrador: crearCifrador(config.MASTER_KEY), ...(o.fetch ? { fetch: o.fetch } : {}), ...o.deps })
  return {
    app, db, correo, ctx: app.contexto,
    async cerrar() {
      await db.end()
      const c = new pg.Client({ connectionString: urlBase })
      await c.connect()
      await c.query(`DROP DATABASE IF EXISTS ${nombre} WITH (FORCE)`)
      await c.end()
    },
  }
}
export type Arnes = Awaited<ReturnType<typeof crearArnes>>
