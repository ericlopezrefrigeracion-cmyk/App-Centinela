// Parámetros editables desde el panel y secretos cifrados (Integraciones). Nada fijo en el código: lo de entrada lo
// carga el seed (idempotente) y después se cambia desde el superadmin.
import type { Cifrador } from './cifrado'
import type { ConfigCodigos } from './codigosVerificacion'
import type { ConfigDemo } from './demo'
import { MARCA_INICIAL, type MarcaTextos } from './lema'
import { CASOS_INICIALES, type CasoUso } from './casos'
import { MENSAJE_INICIAL, type MensajeLanding } from './mensaje'
import { COMERCIAL_INICIAL, LEGALES_INICIAL, type ConfigComercial, type ConfigLegales } from '../comercial/precio'
import { filas, una, type Consultor } from './db'

/** Los secretos que se cargan en Integraciones (cifrados, nunca se devuelven). */
export const SECRETOS = {
  resendApiKey: 'resend_api_key',
  resendWebhook: 'resend_webhook_secret',
  ga4ApiSecret: 'ga4_api_secret',
  // Cobro de la suscripción anual (08/12/2026): el access token de producción de la aplicación de Mercado Pago de Eric
  // (se verifica al guardarlo con GET /users/me) y la clave secreta del webhook (no se puede verificar: la usa la firma).
  mercadoPagoToken: 'mercadopago_access_token',
  mercadoPagoWebhook: 'mercadopago_webhook_secret',
  // Alertas de los equipos (15/12/2026): el secreto compartido con Telemet para la firma de sus avisos (no se puede
  // verificar al guardarlo) y el anterior, que el panel guarda solo al reemplazarlo y vale 7 días (rotación sin cortes).
  telemetWebhook: 'telemet_webhook_secret',
  telemetWebhookAnterior: 'telemet_webhook_secret_anterior',
  // WhatsApp por Twilio: se cargan los tres juntos (PUT /admin/integraciones/twilio) y se verifican contra Twilio.
  twilioAccountSid: 'twilio_account_sid',
  twilioAuthToken: 'twilio_auth_token',
  twilioRemitente: 'twilio_remitente_whatsapp',
} as const
export type ClaveSecreto = (typeof SECRETOS)[keyof typeof SECRETOS]
export const CLAVES_SECRETOS = Object.values(SECRETOS) as ClaveSecreto[]

/**
 * Facturación de ARCA (copia de Ticketya): la clave privada y el pedido de certificado se generan en el servidor (la
 * clave nunca sale de acá), el certificado lo entrega ARCA y los datos del emisor los carga Eric. No se cargan por el
 * PUT genérico de Integraciones: tienen sus propias rutas (rutas/adminComercial.ts).
 */
export const SECRETOS_ARCA = {
  clavePrivada: 'arca_clave_privada',
  csr: 'arca_csr',
  certificado: 'arca_certificado',
  datos: 'arca_datos_emisor',
  tokens: 'arca_tokens_wsaa',
} as const
export type ClaveSecretoArca = (typeof SECRETOS_ARCA)[keyof typeof SECRETOS_ARCA]

export interface DireccionCasilla { direccion: string; nombre: string }

/** Parámetros con su valor de entrada (el seed los guarda si no están). */
export const PARAMETROS_INICIALES = {
  // Casilla del personaje (ESTANDARES.md D5). Hoy en altoque.pro (dominio de Eric, ya verificado en Resend): el
  // dominio de la landing no se pudo sumar a Resend sin subir de plan (ver docs/PROGRESO.md). Editable.
  casilla: [{ direccion: 'martin@altoque.pro', nombre: 'Martín de Centinela' }] as DireccionCasilla[],
  // La marca que se ve en los textos (pedido de Eric del 04/12/2026, Web-redes/docs/centinela-lema.md): el nombre y el
  // lema. Los usan la landing /martin, la firma de cada email y la app de clientes (GET /api/marca). Editable en
  // Configuración; lema vacío: no se muestra en ningún lado.
  marca: MARCA_INICIAL as MarcaTextos,
  // Casos de uso (pedido de Eric del 04/12/2026, lib/casos.ts): todo lo que depende de una temperatura, cada uno con su
  // riesgo y su aviso de ejemplo. Los muestra la landing /martin (casos y portada). Editable en Configuración.
  casos: CASOS_INICIALES as CasoUso[],
  // Mensaje central, pilares y preguntas (pedido de Eric del 05/12/2026, lib/mensaje.ts): el mismo mensaje de las redes
  // en la landing /martin (título de la portada, descripciones, pilares y el único bloque de preguntas con su FAQPage).
  // Editable en Configuración → Mensaje y preguntas. Posible unificación futura con Web-redes (docs/PROGRESO.md).
  mensaje: MENSAJE_INICIAL as MensajeLanding,
  // Lo comercial (decisiones de Eric del 08/12/2026, comercial/precio.ts): precio por equipo, meses que se cobran por
  // adelantado (sin descuento por cantidad desde el 15/12/2026), días de gracia y de aviso, y el año sin cargo de los clientes que Telemet ya
  // tenía. Editable en Configuración → Precio y cobro.
  comercial: COMERCIAL_INICIAL as ConfigComercial,
  // Términos y privacidad (D9): la versión vigente (una fecha). Al subirla, todos vuelven a aceptar.
  legales: LEGALES_INICIAL as ConfigLegales,
  // A quién se avisa cada registro confirmado (y los errores 500).
  avisos: { para: 'ericlopezrefrigeracion@gmail.com' },
  // Cuánto se guarda la bitácora (ESTANDARES D2): 2 años por defecto, entre 365 y 3.650 días (el piso lo pone la base).
  bitacora: { retencionDias: 730 },
  // Medición: el ID de Analytics (público; el secreto va en SECRETOS). El aviso a Web-redes va en el .env.
  medicion: { ga4MeasurementId: '' },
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
  // Cuenta de demostración (lib/demo.ts): la que usan las demostraciones y capturas de Web-redes. Datos 100 %
  // simulados; la contraseña es DEMO_CLAVE del .env del servidor. Editable en Configuración.
  demo: {
    mail: 'demo@centinela.demo',
    nombre: 'Martín',
    apellido: 'Demo',
    telefono: '',
    equipos: [
      { id: 'DEMO-01', nombre: 'Cámara de carnes', descripcion: 'Cámara principal', ubicacion: 'Depósito', modelo: 'Centinela WiFi',
        minima: 0, maxima: 5, setPoint: 2, retardo: 5, escenario: 'normal', minutosEscenario: 0 },
      { id: 'DEMO-02', nombre: 'Cámara de lácteos', descripcion: 'Lácteos y fiambres', ubicacion: 'Depósito', modelo: 'Centinela WiFi',
        minima: 1, maxima: 6, setPoint: 3.5, retardo: 5, escenario: 'fuera_de_rango', minutosEscenario: 45 },
      { id: 'DEMO-03', nombre: 'Freezer de helados', descripcion: 'Freezer del mostrador', ubicacion: 'Local', modelo: 'Centinela WiFi',
        minima: -24, maxima: -16, setPoint: -20, retardo: 10, escenario: 'sin_conexion', minutosEscenario: 120 },
      // Pedido del 04/12/2026 (Centinela es para todo lo que depende de una temperatura): en producción los suma la
      // migración 005 (el seed no pisa un parámetro que ya está).
      { id: 'DEMO-04', nombre: 'Sala de servidores', descripcion: 'Rack principal', ubicacion: 'Oficina', modelo: 'Centinela WiFi',
        minima: 18, maxima: 27, setPoint: 22, retardo: 10, escenario: 'fuera_de_rango', minutosEscenario: 75 },
      { id: 'DEMO-05', nombre: 'Heladera de vacunas', descripcion: 'Medicamentos y vacunas', ubicacion: 'Farmacia', modelo: 'Centinela WiFi',
        minima: 2, maxima: 8, setPoint: 5, retardo: 5, escenario: 'sin_conexion', minutosEscenario: 40 },
    ],
  } as ConfigDemo,
}
export type Parametros = typeof PARAMETROS_INICIALES
export type ClaveParametro = keyof Parametros

export async function leerParametro<K extends ClaveParametro>(db: Consultor, clave: K): Promise<Parametros[K]> {
  const f = await una<{ valor: Parametros[K] }>(db, 'SELECT valor FROM parametros WHERE clave = $1', [clave])
  const inicial = PARAMETROS_INICIALES[clave]
  // Un objeto guardado antes de que se sumara un campo nuevo recibe el valor de entrada de ese campo.
  if (f?.valor && typeof f.valor === 'object' && !Array.isArray(f.valor) && typeof inicial === 'object' && !Array.isArray(inicial)) return { ...inicial, ...f.valor }
  return f?.valor ?? inicial
}

export async function guardarParametro<K extends ClaveParametro>(db: Consultor, clave: K, valor: Parametros[K]): Promise<void> {
  await db.query(
    'INSERT INTO parametros (clave, valor) VALUES ($1, $2) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, actualizado_en = now()',
    [clave, JSON.stringify(valor)],
  )
}

export async function leerSecreto(db: Consultor, cifrador: Cifrador, clave: ClaveSecreto | ClaveSecretoArca): Promise<string | null> {
  const f = await una<{ valor_cifrado: string }>(db, 'SELECT valor_cifrado FROM secretos WHERE clave = $1', [clave])
  return f ? cifrador.descifrar(f.valor_cifrado) : null
}

export async function guardarSecreto(db: Consultor, cifrador: Cifrador, clave: ClaveSecreto | ClaveSecretoArca, valor: string): Promise<void> {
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
