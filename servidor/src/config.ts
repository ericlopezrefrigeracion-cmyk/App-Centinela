// Configuración desde variables de entorno, validada al arrancar: si falta algo obligatorio la API no levanta y
// el error dice qué variable falta (sin mostrar ningún valor). Los secretos viven en /opt/centinela/.env (600) o
// cifrados en Integraciones; nunca en el repo (el repo es público).
import { z } from 'zod'

const esquema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4100),
  /** Dirección pública (https://clientes.telemet.com.ar): enlaces de los emails y del webhook de Resend. */
  APP_URL: z.string().url().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1),
  /** Firma de los tokens de sesión del superadmin (mínimo 32 caracteres). */
  JWT_SECRET: z.string().min(32),
  /** Clave maestra AES-256 en base64 (32 bytes): cifra los secretos guardados en la base. */
  MASTER_KEY: z.string().refine(v => Buffer.from(v, 'base64').length === 32, 'MASTER_KEY tiene que ser 32 bytes en base64'),
  /** API de Telemet (de Carlos): solo se usa para comprobar que un registro confirmó su email (GET /app/perfil). */
  TELEMET_API_URL: z.string().url().default('https://api.telemet.com.ar'),
  /** Respaldo de Integraciones: lo cargado en el panel (cifrado) manda sobre esto. */
  RESEND_API_KEY: z.string().optional(),
  /**
   * Aviso de cada registro a Web-redes (registros por ángulo de las publicaciones; desde el 05/12/2026 Centinela no habla
   * con AltoqueAds): https://redes.altoque.pro/api/ingest/registros y el token del proyecto, que se genera en el panel de
   * Web-redes y se pasa por una tubería al .env (nunca se muestra). Sin los dos, el aviso espera en la cola.
   */
  REDES_REGISTROS_URL: z.string().url().optional(),
  REDES_REGISTROS_TOKEN: z.string().min(16).optional(),
  GA4_MEASUREMENT_ID: z.string().optional(),
  GA4_API_SECRET: z.string().optional(),
  /**
   * Carpeta con lo publicado del sitio (la misma dist/ que sirve Nginx, montada solo lectura): la API sirve desde ahí
   * las landings (/martin) para poner la cookie del primer contacto al llegar desde un anuncio (ESTANDARES F15).
   */
  SITIO_DIR: z.string().min(1).default('/var/www/sitio'),
  /**
   * La foto del host que deja deploy/monitor.sh cada 5 minutos (certificado, actualizaciones, swap, backups), montada
   * solo lectura: la API no ve el host desde su contenedor (pestaña Servidor, ESTANDARES D3).
   */
  ESTADO_HOST: z.string().min(1).default('/var/lib/centinela-monitor/servidor.json'),
  /**
   * Las redes del proyecto para el pie de las landings (Web-redes, endpoint público de solo lectura; ESTANDARES F16).
   * Si no responde, la landing sale igual, con lo último que había o sin el bloque.
   */
  REDES_URL: z.string().url().default('https://redes.altoque.pro/api/publico/redes/centinela'),
  /** Contraseña de la cuenta de demostración (rutas/demoTelemet.ts). La genera el deploy; sin ella nadie entra a la demo. */
  DEMO_CLAVE: z.string().min(12).optional(),
  /** El superadmin que crea el seed (Eric). Entra la primera vez con "Olvidé mi contraseña". */
  EMAIL_SUPERADMIN: z.string().email().default('ericlopezrefrigeracion@gmail.com'),
})

export type Config = z.infer<typeof esquema>

export function leerConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const r = esquema.safeParse(env)
  if (!r.success) {
    const faltan = r.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ')
    throw new Error(`Configuración inválida -- ${faltan}`)
  }
  return r.data
}
