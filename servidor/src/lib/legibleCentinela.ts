// Landing legible por IA en Centinela (ESTANDARES F18, pedido de Eric del 08/12/2026: "sí a las mejoras en las landings
// para que sean legibles por IA, que sea un estándar"). Lo común está en legibleIa.ts (copia tal cual de
// Proyectos/plantillas/legible-ia); acá va lo propio de Centinela: de dónde salen los datos.
//
// - Las páginas salen de lo publicado (la misma dist/ que sirve Nginx, SITIO_DIR en la API y sitio/dist en el build):
//   las del sitemap.xml (las mismas que ve Google) con el <title> de su index.html, y los legales de legales/*/index.html.
//   Nada de listas escritas a mano: una landing o un legal nuevo se suma solo.
// - Lo demás, de los mismos parámetros editables que usa la landing /martin: Configuración → Marca (nombre y lema),
//   Mensaje y preguntas (mensaje central, pilares y preguntas) y Casos de uso ("para quién", por situación); las redes,
//   de Web-redes (las mismas del pie y del sameAs, F16).
// - SIN PRECIO: la landing de Centinela no muestra precio (docs/PROGRESO.md), así que el /llms.txt tampoco. No se lee el
//   parámetro `comercial` ni se arma la sección de datos.
// - robots.txt: host mixto (la app de clientes, /admin y /api en el mismo dominio, con noindex). El grupo de "*" no
//   cambia (solo bloquea /api/: si bloqueara lo privado, Google no vería el noindex); los rastreadores de IA solo leen
//   lo publicado (landings y legales) y /llms.txt, nada más (`bloqueadas: ['/']`). Lo arma el build del sitio.
// Sin dependencias fuera de Node: también lo usa el armado del sitio (sitio/vite.config.ts).
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { armarLlmsTxt, grupoRobotsIa, type DatosLlms, type EnlaceLlms, type ReglasIa } from './legibleIa'
import type { MarcaTextos } from './lema'
import { mensajeEfectivo, type MensajeLanding } from './mensaje'
import type { CasoUso } from './casos'
import type { RedesProyecto } from './redesProyecto'

/** Una página publicada: su título (el <title>), su dirección absoluta, su ruta y una nota (la meta description). */
export interface PaginaPublicada { titulo: string; url: string; ruta: string; nota?: string | null }

/** Lo publicado del sitio: el origen (https://clientes.telemet.com.ar), las páginas del sitemap y los legales. */
export interface Publicado { origen: string; paginas: PaginaPublicada[]; legales: PaginaPublicada[] }

const entidades: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'" }
const sinEntidades = (t: string) => t.replace(/&(amp|lt|gt|quot|#39|apos);/g, (_m, e: string) => entidades[e] ?? '')

/** Las direcciones (<loc>) de un sitemap.xml, en su orden y sin repetir. */
export function locsDeSitemap(xml: string): string[] {
  return [...new Set([...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map(m => sinEntidades(m[1]!)))]
}

/** El <title> de un HTML (vacío si no tiene). */
export function tituloDeHtml(html: string): string {
  const m = /<title>([^<]*)<\/title>/i.exec(html)
  return m ? sinEntidades(m[1]!).replace(/\s+/g, ' ').trim() : ''
}

/** La meta description de un HTML (vacía si no tiene). */
export function descripcionDeHtml(html: string): string {
  const m = /<meta\s+name="description"\s+content="([^"]*)"/i.exec(html)
  return m ? sinEntidades(m[1]!).replace(/\s+/g, ' ').trim() : ''
}

/** El index.html de una ruta dentro de lo publicado (null si se sale de la carpeta). */
function archivoDeRuta(dir: string, ruta: string): string | null {
  const relativo = ruta.endsWith('.html') ? ruta : path.posix.join(ruta, 'index.html')
  const archivo = path.resolve(dir, `.${path.posix.normalize(relativo)}`)
  return archivo.startsWith(path.resolve(dir) + path.sep) ? archivo : null
}

/** Las plantillas sin aplicar no sirven de título ni de nota (la de /martin lleva marcas del lema). */
const sinMarcas = (t: string) => (/\{\{/.test(t) ? '' : t)

/**
 * Lee lo publicado en `dir`: las páginas del sitemap.xml del mismo origen (con su título; sin nota: la de /martin
 * cambia con el mensaje, que el /llms.txt ya trae entero) y los legales (legales/<nombre>/index.html, con su título
 * y su descripción). `origen`: el de la API (APP_URL); sin él, el de la primera dirección del sitemap. Lo que no se
 * puede leer no sale; nunca tira.
 */
export async function leerPublicado(dir: string, origen?: string): Promise<Publicado> {
  const leer = (archivo: string | null) => (archivo ? readFile(archivo, 'utf8').catch(() => '') : Promise.resolve(''))
  const locs = locsDeSitemap(await leer(path.join(dir, 'sitemap.xml')))
  let base = ''
  try { base = new URL(origen ?? locs[0] ?? '').origin } catch { /* sin origen: sin páginas */ }
  if (!base) return { origen: '', paginas: [], legales: [] }

  const paginas: PaginaPublicada[] = []
  for (const loc of locs) {
    let url: URL
    try { url = new URL(loc) } catch { continue }
    if (url.origin !== base) continue
    const html = await leer(archivoDeRuta(dir, url.pathname))
    paginas.push({ titulo: sinMarcas(tituloDeHtml(html)) || url.pathname, url: url.toString(), ruta: url.pathname })
  }

  const legales: PaginaPublicada[] = []
  const carpetas = await readdir(path.join(dir, 'legales'), { withFileTypes: true }).catch(() => [])
  for (const c of carpetas.filter(c => c.isDirectory() && /^[a-z0-9-]+$/.test(c.name)).sort((a, b) => a.name.localeCompare(b.name))) {
    const html = await leer(path.join(dir, 'legales', c.name, 'index.html'))
    const titulo = sinMarcas(tituloDeHtml(html))
    if (!titulo) continue
    const ruta = `/legales/${c.name}/`
    legales.push({ titulo, url: `${base}${ruta}`, ruta, nota: sinMarcas(descripcionDeHtml(html)) || null })
  }
  return { origen: base, paginas, legales }
}

const enlaces = (lista: PaginaPublicada[]): EnlaceLlms[] => lista.map(p => ({ titulo: p.titulo, url: p.url, nota: p.nota ?? null }))

/**
 * El /llms.txt mínimo: lo que se sabe sin leer la base (el nombre de entrada de la marca y lo publicado). "Qué es": el
 * título de la primera página publicada (la landing).
 */
export function minimoLlms(nombre: string, pub: Publicado): DatosLlms {
  return { nombre, queEs: pub.paginas[0]?.titulo ?? null, paginas: enlaces(pub.paginas), legales: enlaces(pub.legales) }
}

/** Los datos editables que usa la landing /martin (los mismos parámetros) y las redes de Web-redes. */
export interface DatosCentinela {
  marca: MarcaTextos
  mensaje: Partial<MensajeLanding> | null | undefined
  casos: CasoUso[] | null | undefined
  redes: RedesProyecto | null
  publicado: Publicado
}

/**
 * El /llms.txt completo: nombre y lema (Marca), qué es (el título de la landing), el mensaje central, para quién (los
 * casos de uso: el nombre y su riesgo), los pilares y las preguntas (las mismas que se ven en /martin y en su FAQPage,
 * con el mismo `mensajeEfectivo`), las páginas y los legales publicados y las redes. Sin precio.
 */
export function datosLlms({ marca, mensaje, casos, redes, publicado }: DatosCentinela): DatosLlms {
  const m = mensajeEfectivo(mensaje)
  return {
    nombre: marca.nombre,
    lema: marca.lema,
    queEs: publicado.paginas[0]?.titulo ?? null,
    mensaje: m.central,
    paraQuien: (Array.isArray(casos) ? casos : []).map(c => ({ titulo: c?.nombre, texto: c?.riesgo })),
    pilares: m.pilares.map(p => ({ titulo: p.nombre, texto: p.prueba })),
    preguntas: m.preguntas.map(p => ({ titulo: p.pregunta, texto: p.respuesta })),
    paginas: enlaces(publicado.paginas),
    legales: enlaces(publicado.legales),
    redes: (redes?.personajes ?? []).flatMap(p => p.redes.map(r => ({ titulo: `${r.nombre} de ${p.nombre}`, url: r.url }))),
  }
}

/** Lo que pueden leer los rastreadores de IA: lo publicado (landings y legales) y /llms.txt; nada más. */
export function reglasIaCentinela(pub: Publicado): ReglasIa {
  return { permitidas: [...pub.paginas, ...pub.legales].map(p => p.ruta), bloqueadas: ['/'] }
}

/**
 * El robots.txt: el grupo de "*" de siempre (host mixto: solo /api/), el de los rastreadores de IA (F18) y el sitemap.
 */
export function armarRobots(pub: Publicado): string {
  return [
    '# Host mixto: la landing /martin es pública; la app de clientes, el superadmin y la API llevan noindex en la cabecera',
    '# (X-Robots-Tag) y en la meta. No se bloquean acá: si se bloquean, Google no ve el noindex.',
    'User-agent: *',
    'Disallow: /api/',
    '',
    ...grupoRobotsIa(reglasIaCentinela(pub)),
    '',
    `Sitemap: ${pub.origen}/sitemap.xml`,
    '',
  ].join('\n')
}

/** El /llms.txt mínimo como texto (la copia estática que sirve Nginx si la API no responde). */
export function llmsMinimoTxt(nombre: string, pub: Publicado): string {
  return armarLlmsTxt(minimoLlms(nombre, pub))
}
