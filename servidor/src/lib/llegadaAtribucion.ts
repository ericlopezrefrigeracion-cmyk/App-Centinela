// La cookie del primer contacto puesta por el servidor al servir la landing (ESTANDARES F15). Safari (ITP) recorta a
// 24 h la cookie que escribe JavaScript cuando la visita llega desde un anuncio (parámetros de seguimiento en la
// dirección) y borra el almacenamiento local a los 7 días (https://webkit.org/tracking-prevention/); la que llega en el
// Set-Cookie de la respuesta dura los 90 días. Las reglas (cuándo se pone, que no se pisa un primer contacto con anuncio,
// Max-Age, SameSite=Lax, Secure) salen del módulo común atribucionAnuncios.ts; el formato es el de siempre de Centinela
// (ak_atrib en base64url, lib/altoqueads/atribucion.ts), así el registro sigue leyendo lo mismo (atribucionDePedido).
// El navegador no la reescribe (lib/altoqueads/navegador.ts).
import { atribucionDeUrl, codificarAtribucion, COOKIE_ATRIBUCION, decodificarAtribucion, DIAS_ATRIBUCION, type Atribucion } from './altoqueads/atribucion'
import { cookieDeLlegadaCon, valorLimpio, type FormatoPrimerContacto } from './atribucionAnuncios'
import { ahora, isoDeInstante } from './fecha'

const conCampana = (a: Atribucion | null): a is Atribucion => !!a && !!(a.gclid || a.gbraid || a.wbraid || a.utm)

/** El formato de la cookie ak_atrib para el módulo común. */
export const FORMATO_ATRIBUCION: FormatoPrimerContacto<Atribucion> = {
  // Una atribución con anuncio o campaña no se pisa (primerContacto); ak_atrib no guarda fecha: vence con la cookie.
  guardado: valor => {
    const a = decodificarAtribucion(valor)
    return conCampana(a) ? a : null
  },
  // Solo los parámetros con texto válido (sin caracteres de control; el largo lo acota atribucionDeUrl).
  deLlegada: u => {
    const limpia = new URL(u.pathname, 'https://x')
    for (const [k, v] of u.searchParams) {
      const l = valorLimpio(v)
      if (l) limpia.searchParams.append(k, l)
    }
    return atribucionDeUrl(limpia.href)
  },
  texto: codificarAtribucion,
}

/**
 * El Set-Cookie del primer contacto para la landing pedida, o null si no hay que poner nada. `rutaPublica` es la
 * dirección que vio la persona ("/martin?gclid=…"), no la de la API.
 */
export function cookieAtribucionDeLlegada(rutaPublica: string, cabeceraCookie: string | undefined, https: boolean): string | null {
  return cookieDeLlegadaCon(rutaPublica, cabeceraCookie, { cookie: COOKIE_ATRIBUCION, dias: DIAS_ATRIBUCION }, FORMATO_ATRIBUCION, isoDeInstante(ahora()), https)
}
