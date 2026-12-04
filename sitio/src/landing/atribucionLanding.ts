// Atribución de la landing del personaje (ESTANDARES.md F1): la de la URL si trae utm/gclid; si no trae nada y la
// persona llegó escribiendo la dirección (sin un sitio externo de referencia), cuenta como el canal del personaje
// escrito a mano: utm_source=martin, utm_medium=social, utm_campaign=martin (igual que altoque.pro/caro).
// Quien llega desde un buscador u otro sitio sin parámetros queda sin atribución (orgánico).

export const CANAL = 'martin'

/** La URL con la que se captura la atribución (la misma si ya trae parámetros o si vino de otro sitio). */
export function urlParaAtribucion(url: string, referente: string): string {
  let u: URL
  try { u = new URL(url) } catch { return url }
  const conParametros = ['gclid', 'gbraid', 'wbraid'].some(k => u.searchParams.has(k)) || [...u.searchParams.keys()].some(k => k.startsWith('utm_'))
  if (conParametros) return url
  let externo = false
  try { externo = !!referente && new URL(referente).host !== u.host } catch { externo = false }
  if (externo) return url
  u.searchParams.set('utm_source', CANAL)
  u.searchParams.set('utm_medium', 'social')
  u.searchParams.set('utm_campaign', CANAL)
  return u.toString()
}
