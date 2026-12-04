// Captura en el navegador (se importa en el front del producto y se llama una vez al cargar): si la URL trae gclid,
// gbraid, wbraid o utm_*, guarda la atribución de PRIMER contacto en la cookie ak_atrib (90 días, legible por el
// servidor) y en localStorage. Un contacto posterior nunca la pisa. Los bots (navigator.webdriver) se saltean; las
// pruebas de punta a punta lo fuerzan a false. Sin dependencias.
// Una cookie que ya tiene una atribución con anuncio o campaña NUNCA se reescribe desde acá: si la puso el servidor al
// servir la página (ESTANDARES F15, cookieDeLlegada de plantillas/atribucion-anuncios), dura sus 90 días, y Safari (ITP)
// recorta a 24 h la vida de una cookie escrita por JavaScript en una llegada con parámetros de seguimiento
// (https://webkit.org/tracking-prevention/).
import { atribucionDeUrl, codificarAtribucion, COOKIE_ATRIBUCION, decodificarAtribucion, DIAS_ATRIBUCION, primerContacto, type Atribucion } from './atribucion'

export interface EntornoNavegador {
  url: string
  /** document.cookie (lectura y escritura). */
  leerCookie: () => string
  escribirCookie: (valor: string) => void
  /** localStorage (puede no estar: modo privado). */
  almacen?: { getItem(k: string): string | null; setItem(k: string, v: string): void } | null
  esBot?: boolean
  /** Dominio de la cookie (".altoque.pro" para compartirla con subdominios); sin esto, el del sitio. */
  dominio?: string
}

/** Guarda la atribución si hay una nueva y no había otra. Devuelve la que queda (o null). */
export function capturarAtribucion(e: EntornoNavegador): Atribucion | null {
  if (e.esBot) return null
  const cookie = new Map(e.leerCookie().split(';').map(p => { const i = p.indexOf('='); return [p.slice(0, i).trim(), p.slice(i + 1).trim()] as const }))
  const enCookie = decodificarAtribucion(cookie.get(COOKIE_ATRIBUCION))
  let previa = enCookie
  if (!previa) { try { previa = decodificarAtribucion(e.almacen?.getItem(COOKIE_ATRIBUCION)) } catch { /* sin localStorage */ } }
  const queda = primerContacto(previa, atribucionDeUrl(e.url))
  if (!queda) return null
  const valor = codificarAtribucion(queda)
  const conCampana = !!enCookie && !!(enCookie.gclid || enCookie.gbraid || enCookie.wbraid || enCookie.utm)
  if (!conCampana) e.escribirCookie(`${COOKIE_ATRIBUCION}=${valor}; Max-Age=${DIAS_ATRIBUCION * 86400}; Path=/; SameSite=Lax; Secure${e.dominio ? `; Domain=${e.dominio}` : ''}`)
  try { e.almacen?.setItem(COOKIE_ATRIBUCION, valor) } catch { /* sin localStorage */ }
  return queda
}

/** La atribución guardada (para mandarla en el cuerpo del registro o la consulta). */
export function atribucionGuardada(e: Pick<EntornoNavegador, 'leerCookie' | 'almacen'>): Atribucion | null {
  const par = e.leerCookie().split(';').map(p => p.trim()).find(p => p.startsWith(`${COOKIE_ATRIBUCION}=`))
  return decodificarAtribucion(par?.slice(COOKIE_ATRIBUCION.length + 1)) ?? (() => { try { return decodificarAtribucion(e.almacen?.getItem(COOKIE_ATRIBUCION)) } catch { return null } })()
}

/** En el navegador de verdad: arma el entorno con window y document. */
export function capturarEnEsteNavegador(dominio?: string): Atribucion | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null
  let almacen: EntornoNavegador['almacen'] = null
  try { almacen = window.localStorage } catch { /* bloqueado */ }
  return capturarAtribucion({
    url: window.location.href, leerCookie: () => document.cookie, escribirCookie: v => { document.cookie = v }, almacen,
    esBot: typeof navigator !== 'undefined' && navigator.webdriver === true, dominio,
  })
}
