// Parámetros editables desde el panel y secretos cifrados (Integraciones). Nada fijo en el código: lo de entrada lo
// carga el seed (idempotente) y después se cambia desde el superadmin.
import type { Cifrador } from './cifrado'
import type { ConfigCodigos } from './codigosVerificacion'
import { filas, una, type Consultor } from './db'

/** Los secretos que se cargan en Integraciones (cifrados, nunca se devuelven). */
export const SECRETOS = {
  resendApiKey: 'resend_api_key',
  resendWebhook: 'resend_webhook_secret',
  altoqueadsToken: 'altoqueads_token',
  ga4ApiSecret: 'ga4_api_secret',
} as const
export type ClaveSecreto = (typeof SECRETOS)[keyof typeof SECRETOS]
export const CLAVES_SECRETOS = Object.values(SECRETOS) as ClaveSecreto[]

export interface DireccionCasilla { direccion: string; nombre: string }

/** Parámetros con su valor de entrada (el seed los guarda si no están). */
export const PARAMETROS_INICIALES = {
  // Casilla del personaje (ESTANDARES.md D5). Hoy en altoque.pro (dominio de Eric, ya verificado en Resend): el
  // dominio de la landing no se pudo sumar a Resend sin subir de plan (ver docs/PROGRESO.md). Editable.
  casilla: [{ direccion: 'martin@altoque.pro', nombre: 'Martín de Centinela' }] as DireccionCasilla[],
  // A quién se avisa cada registro confirmado (y los errores 500).
  avisos: { para: 'ericlopezrefrigeracion@gmail.com' },
  // Medición: AltoqueAds (URL del ingreso de eventos) y el ID de Analytics (público; el secreto va en SECRETOS).
  medicion: { altoqueadsUrl: 'https://ads.altoque.pro/api/ingest/events', ga4MeasurementId: '' },
  // Códigos de verificación de las redes (lib/codigosVerificacion.ts): de qué remitentes se buscan, cuántas horas
  // quedan arriba de la Casilla y si se avisa por email. Editable en Configuración.
  codigos: {
    avisar: true,
    horas: 24,
    servicios: [
      { nombre: 'Instagram', dominios: ['instagram.com'] },
      { nombre: 'Facebook', dominios: ['facebookmail.com', 'facebook.com', 'meta.com'] },
      { nombre: 'TikTok', dominios: ['tiktok.com', 'tiktokv.com'] },
      { nombre: 'YouTube / Google', dominios: ['google.com', 'youtube.com'] },
      { nombre: 'Upload-Post', dominios: ['upload-post.com'] },
      { nombre: 'HeyGen', dominios: ['heygen.com'] },
    ],
  } as ConfigCodigos,
}
export type Parametros = typeof PARAMETROS_INICIALES
export type ClaveParametro = keyof Parametros

export async function leerParametro<K extends ClaveParametro>(db: Consultor, clave: K): Promise<Parametros[K]> {
  const f = await una<{ valor: Parametros[K] }>(db, 'SELECT valor FROM parametros WHERE clave = $1', [clave])
  return f?.valor ?? PARAMETROS_INICIALES[clave]
}

export async function guardarParametro<K extends ClaveParametro>(db: Consultor, clave: K, valor: Parametros[K]): Promise<void> {
  await db.query(
    'INSERT INTO parametros (clave, valor) VALUES ($1, $2) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, actualizado_en = now()',
    [clave, JSON.stringify(valor)],
  )
}

export async function leerSecreto(db: Consultor, cifrador: Cifrador, clave: ClaveSecreto): Promise<string | null> {
  const f = await una<{ valor_cifrado: string }>(db, 'SELECT valor_cifrado FROM secretos WHERE clave = $1', [clave])
  return f ? cifrador.descifrar(f.valor_cifrado) : null
}

export async function guardarSecreto(db: Consultor, cifrador: Cifrador, clave: ClaveSecreto, valor: string): Promise<void> {
  await db.query(
    'INSERT INTO secretos (clave, valor_cifrado) VALUES ($1, $2) ON CONFLICT (clave) DO UPDATE SET valor_cifrado = EXCLUDED.valor_cifrado, actualizado_en = now()',
    [clave, cifrador.cifrar(valor)],
  )
}

/** Cuándo se cargó cada secreto (sin el valor). */
export async function secretosCargados(db: Consultor): Promise<Map<string, Date>> {
  const f = await filas<{ clave: string; actualizado_en: Date }>(db, 'SELECT clave, actualizado_en FROM secretos')
  return new Map(f.map(x => [x.clave, x.actualizado_en]))
}

/** "Nombre <direccion>" para el From de un email. */
export function remitenteDe(d: DireccionCasilla): string {
  return `${d.nombre.replace(/[<>"]/g, '')} <${d.direccion}>`
}
