// Códigos de verificación que llegan a la casilla del personaje (Instagram, TikTok, YouTube/Google, Facebook…): se
// detectan al recibir el email, quedan arriba de todo en la Casilla del superadmin con el código destacado y se le
// avisa a Eric por email (el mismo canal de los avisos de registro). Así, al crear las cuentas, solo copia el código.
//
// Qué servicios cuentan y desde qué dominios escriben es un parámetro editable (Configuración → Códigos de
// verificación), no una lista en el código: solo se busca código en los emails de esos remitentes, para no confundir
// un número cualquiera con un código.
import { direccionDe } from './casilla'

export interface ServicioCodigos { nombre: string; dominios: string[] }
export interface ConfigCodigos { avisar: boolean; horas: number; servicios: ServicioCodigos[] }
export interface CodigoDetectado { servicio: string; codigo: string }

/** El servicio que manda el email según el dominio del remitente (o un subdominio suyo), o null. */
export function servicioDelRemitente(de: string, servicios: ServicioCodigos[]): string | null {
  const dominio = direccionDe(de).split('@')[1] ?? ''
  if (!dominio) return null
  for (const s of servicios) {
    if (s.dominios.some(d => { const x = d.trim().toLowerCase(); return !!x && (dominio === x || dominio.endsWith(`.${x}`)) })) return s.nombre
  }
  return null
}

// Palabras que suelen ir pegadas al código, en castellano e inglés.
const PALABRAS = /(c[oó]digo|code|verificaci[oó]n|verification|confirmaci[oó]n|confirmation|confirm|verify|security|seguridad|PIN)/i
// Códigos de 4 a 8 cifras, también partidos "123 456" o "123-456"; pueden venir con prefijo ("G-123456", "FB-12345").
const CODIGO = /(?<![\d\w-])(?:[A-Z]{1,3}-)?(\d{3}[ -]\d{3}|\d{4,8})(?![\d-]?\d)/g

function candidatos(texto: string): { codigo: string; pos: number }[] {
  const out: { codigo: string; pos: number }[] = []
  for (const m of texto.matchAll(CODIGO)) out.push({ codigo: m[1]!.replace(/[ -]/g, ''), pos: m.index ?? 0 })
  return out
}

/** Busca el código en un texto: el primero que esté cerca (hasta 120 caracteres) después de una palabra clave. */
export function codigoEnTexto(texto: string): string | null {
  if (!texto) return null
  const lista = candidatos(texto)
  if (!lista.length) return null
  const palabras = [...texto.matchAll(new RegExp(PALABRAS.source, 'gi'))].map(m => m.index ?? 0)
  const cerca = lista.find(c => palabras.some(p => c.pos >= p && c.pos - p <= 120))
  return cerca?.codigo ?? null
}

/**
 * Código de verificación de un email recibido, o null. Solo de los servicios configurados. Primero el asunto (Instagram,
 * TikTok y Google suelen ponerlo ahí: "123456 es tu código…"), después el cuerpo.
 */
export function detectarCodigo(e: { de: string; asunto: string; texto: string | null }, servicios: ServicioCodigos[]): CodigoDetectado | null {
  const servicio = servicioDelRemitente(e.de, servicios)
  if (!servicio) return null
  const enAsunto = codigoEnTexto(e.asunto) ?? (PALABRAS.test(e.asunto) ? candidatos(e.asunto)[0]?.codigo ?? null : null)
  const codigo = enAsunto ?? codigoEnTexto(e.texto ?? '')
  return codigo ? { servicio, codigo } : null
}
