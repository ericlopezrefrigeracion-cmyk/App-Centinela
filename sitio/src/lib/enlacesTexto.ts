// Enlaces tocables en el texto de un email (estándar D5, el mismo archivo en las casillas de Al toque, Ticketya,
// ClimaDesk y Mayorista). Parte el texto plano en pedazos de texto y de enlace; el componente TextoConEnlaces
// los muestra con React, que escapa todo: nunca se inyecta HTML del email. Solo arma enlaces http(s) y mailto.

export type ParteTexto = { tipo: 'texto'; texto: string } | { tipo: 'enlace'; texto: string; href: string }

// Direcciones web (http://, https:// o www.) y emails sueltos (algo@dominio.tld).
const PATRON = /(?:https?:\/\/|www\.)[^\s<>"'`]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/gi

// Puntuación que cierra una oración y no es parte del enlace ("mirá https://x.com.").
const FINAL = /[.,;:!?'"*¡¿…]$/
const PARES: Record<string, string> = { ')': '(', ']': '[', '}': '{' }

const cuantas = (s: string, c: string) => s.split(c).length - 1

/** Saca del final la puntuación y los paréntesis que cierran algo abierto antes del enlace. */
function recortar(enlace: string): string {
  let s = enlace
  for (;;) {
    const ultimo = s.slice(-1)
    if (FINAL.test(s)) { s = s.slice(0, -1); continue }
    const abre = PARES[ultimo]
    // "(ver https://x.com/a)": el ")" es del texto; "https://es.wikipedia.org/wiki/Foo_(bar)": es del enlace.
    if (abre && cuantas(s, ultimo) > cuantas(s, abre)) { s = s.slice(0, -1); continue }
    return s
  }
}

/** El href seguro de un enlace encontrado, o null si no es http(s) ni mailto. */
function hrefDe(texto: string): string | null {
  const href = texto.includes('://') ? texto : texto.toLowerCase().startsWith('www.') ? `https://${texto}` : `mailto:${texto}`
  try {
    const u = new URL(href)
    return u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:' ? href : null
  } catch {
    return null
  }
}

export function partesConEnlaces(texto: string): ParteTexto[] {
  const partes: ParteTexto[] = []
  let desde = 0
  const agregarTexto = (t: string) => {
    if (!t) return
    const anterior = partes[partes.length - 1]
    if (anterior?.tipo === 'texto') anterior.texto += t
    else partes.push({ tipo: 'texto', texto: t })
  }
  for (const m of texto.matchAll(PATRON)) {
    const inicio = m.index ?? 0
    const enlace = recortar(m[0])
    const href = enlace ? hrefDe(enlace) : null
    if (!href || enlace.length < 5) continue
    agregarTexto(texto.slice(desde, inicio))
    partes.push({ tipo: 'enlace', texto: enlace, href })
    desde = inicio + enlace.length
  }
  agregarTexto(texto.slice(desde))
  return partes
}
