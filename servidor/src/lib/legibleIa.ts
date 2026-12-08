// legible-ia: toda landing legible por IA (ESTANDARES F18, pedido de Eric del 08/12/2026: "sí a las mejoras en las
// landings para que sean legibles por IA, que sea un estándar"). Fuente canónica: Proyectos/plantillas/legible-ia/;
// se copia tal cual a cada proyecto con su test (solo cambia la ruta del import en el test). Si se mejora, se mejora
// acá y se copia a todos el mismo día.
//
// Dos piezas, sin dependencias (TypeScript puro, sirve en Express, Fastify o un script):
// 1. /llms.txt (https://llmstxt.org): lo arma el servidor de cada landing con los MISMOS datos editables que ya usa la
//    landing (marca, lema, mensaje, pilares, preguntas, páginas publicadas). Nada escrito a mano en el código. Si los
//    datos no responden, sale la versión mínima: nunca un 500 ni el HTML de la SPA.
// 2. El grupo de robots.txt para los rastreadores de IA (documentación oficial de cada uno, leída el 08/12/2026):
//    OpenAI GPTBot (entrenamiento), OAI-SearchBot (búsqueda de ChatGPT) y ChatGPT-User (lo que pide una persona);
//    Anthropic ClaudeBot (entrenamiento), Claude-SearchBot (búsqueda) y Claude-User (lo que pide una persona);
//    PerplexityBot (búsqueda) y Perplexity-User; Google-Extended (solo un token de control: Gemini y grounding fuera
//    de la Búsqueda; no cambia nada de Google Search, que sigue con Googlebot y el grupo "*").
//    Según RFC 9309, un rastreador que tiene su propio grupo IGNORA el de "*": por eso el grupo repite todo lo que
//    tiene que quedar afuera (la API, la app, el panel). Gana la regla más larga; con empate, Allow. `$` marca el
//    final (obligatorio en RFC 9309 §2.2.3): "Allow: /$" es solo la portada.
//    El grupo de "*" no se toca: en un host mixto, Google tiene que poder leer lo privado para ver su noindex.

/** Los rastreadores y tokens de IA que nombra el grupo, en este orden. */
export const RASTREADORES_IA = [
  'GPTBot', 'OAI-SearchBot', 'ChatGPT-User',
  'ClaudeBot', 'Claude-SearchBot', 'Claude-User',
  'PerplexityBot', 'Perplexity-User',
  'Google-Extended',
] as const

/** El Content-Type de /llms.txt (la especificación lo define como Markdown; se sirve como texto plano, UTF-8). */
export const TIPO_LLMS_TXT = 'text/plain; charset=utf-8'

/** Una página del sitio: título visible, dirección absoluta y una nota opcional ("qué es", "preguntas frecuentes"). */
export interface EnlaceLlms { titulo: string; url: string; nota?: string | null }
/** Un par título-texto: un pilar, una pregunta con su respuesta, una situación ("para quién"). */
export interface ParLlms { titulo: string; texto?: string | null }

export interface DatosLlms {
  /** El nombre de la marca (la H1, lo único obligatorio de la especificación). */
  nombre: string
  /** El lema vigente (va primero en el resumen). Vacío: sin lema. */
  lema?: string | null
  /** Qué es, en una o dos frases (va en el resumen, después del lema). */
  queEs?: string | null
  /** El mensaje central (párrafo propio). */
  mensaje?: string | null
  /** Para quién, por situación ("Terminás el trabajo y querés cobrar en el momento"…). */
  paraQuien?: ParLlms[]
  /** Los pilares: nombre y prueba. */
  pilares?: ParLlms[]
  /** Las objeciones (o preguntas frecuentes) con su respuesta. */
  preguntas?: ParLlms[]
  /** Otros datos de una línea ("Precio: desde $21.000 por mes", "Zona: Rosario y alrededores"). Nunca el precio donde la regla del proyecto lo prohíbe. */
  datos?: ParLlms[]
  /** Aclaraciones que tienen que quedar dichas (por ejemplo, "no es un sitio oficial de ARCA"). */
  aclaraciones?: string[]
  /** Las landings y páginas públicas del sitio. */
  paginas: EnlaceLlms[]
  /** El centro de ayuda o las preguntas frecuentes. */
  ayuda?: EnlaceLlms[]
  /** Términos, privacidad, arrepentimiento. */
  legales?: EnlaceLlms[]
  /** Los perfiles de las redes (los mismos del sameAs, F16). */
  redes?: EnlaceLlms[]
}

/** Largos máximos: un dato mal cargado no puede inflar el archivo. */
export const LARGO_TITULO = 200
export const LARGO_TEXTO = 1500
export const ITEMS_MAXIMOS = 50

/** Una sola línea, sin marcas de HTML ni espacios de más, recortada al largo máximo. */
export function lineaLimpia(t: unknown, maximo = LARGO_TEXTO): string {
  const limpio = String(t ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    // Que ninguna línea arranque como un título, una cita o una lista de Markdown.
    // ("## Marca", "> cita", "- ítem"; un "+54 9…" o un "-5 %" quedan como están).
    .replace(/^(?:(?:#{1,6}|>|[*+-])\s+)+/, '')
  return limpio.length > maximo ? `${limpio.slice(0, maximo - 1).trimEnd()}…` : limpio
}

/** El texto de un enlace de Markdown: sin corchetes. */
function textoEnlace(t: string): string {
  return lineaLimpia(t, LARGO_TITULO).replace(/[[\]]/g, '')
}

/** Solo direcciones http(s) absolutas, sin espacios ni paréntesis que rompan el Markdown; null si no sirve. */
export function urlValida(u: unknown): string | null {
  const texto = String(u ?? '').trim()
  if (!/^https?:\/\/[^\s()<>]+$/i.test(texto)) return null
  try {
    return new URL(texto).toString()
  } catch {
    return null
  }
}

/** Termina con punto (o con ? ! …) para que el resumen se lea de corrido. */
function conPunto(t: string): string {
  return /[.!?…:]$/.test(t) ? t : `${t}.`
}

function listaEnlaces(enlaces: EnlaceLlms[] | undefined): string[] {
  const vistas = new Set<string>()
  return (enlaces ?? []).slice(0, ITEMS_MAXIMOS).flatMap(e => {
    const url = urlValida(e.url)
    const titulo = textoEnlace(e.titulo)
    if (!url || !titulo || vistas.has(url)) return []
    vistas.add(url)
    const nota = lineaLimpia(e.nota, LARGO_TITULO)
    return [`- [${titulo}](${url})${nota ? `: ${nota}` : ''}`]
  })
}

function listaPares(pares: ParLlms[] | undefined): string[] {
  return (pares ?? []).slice(0, ITEMS_MAXIMOS).flatMap(p => {
    const titulo = lineaLimpia(p.titulo, LARGO_TITULO)
    const texto = lineaLimpia(p.texto)
    if (!titulo) return []
    return [texto ? `- **${titulo.replace(/\*/g, '')}**: ${texto}` : `- ${titulo}`]
  })
}

/** Las preguntas: la objeción en negrita y la respuesta en el párrafo de abajo (se leen mejor que en una línea). */
function bloquePreguntas(pares: ParLlms[] | undefined): string[] {
  return (pares ?? []).slice(0, ITEMS_MAXIMOS).flatMap(p => {
    const titulo = lineaLimpia(p.titulo, LARGO_TITULO).replace(/\*/g, '')
    const texto = lineaLimpia(p.texto)
    if (!titulo || !texto) return []
    return [`**${titulo}**`, texto, '']
  })
}

function seccion(titulo: string, lineas: string[], nivel: '##' | '###'): string[] {
  const sinVaciasAlFinal = [...lineas]
  while (sinVaciasAlFinal.length && sinVaciasAlFinal[sinVaciasAlFinal.length - 1] === '') sinVaciasAlFinal.pop()
  return sinVaciasAlFinal.length ? [`${nivel} ${titulo}`, '', ...sinVaciasAlFinal, ''] : []
}

/**
 * El /llms.txt según https://llmstxt.org: H1 con el nombre (obligatoria), una cita con el resumen (lema y qué es),
 * párrafos y subtítulos H3 con el detalle (mensaje, aclaraciones, para quién, pilares, preguntas) y después las
 * secciones H2, cada una con su lista de enlaces (páginas, ayuda, legales, redes). Lo vacío no sale.
 */
export function armarLlmsTxt(d: DatosLlms): string {
  const nombre = lineaLimpia(d.nombre, LARGO_TITULO) || 'Sitio'
  const lema = lineaLimpia(d.lema, LARGO_TITULO)
  const queEs = lineaLimpia(d.queEs)
  const resumen = [lema, queEs].filter(Boolean).map(conPunto).join(' ')
  const mensaje = lineaLimpia(d.mensaje)
  const aclaraciones = (d.aclaraciones ?? []).slice(0, ITEMS_MAXIMOS).map(a => lineaLimpia(a)).filter(Boolean)

  const lineas: string[] = [`# ${nombre}`, '']
  if (resumen) lineas.push(`> ${resumen}`, '')
  if (mensaje) lineas.push(conPunto(mensaje), '')
  for (const a of aclaraciones) lineas.push(conPunto(a), '')
  lineas.push(
    ...seccion('Datos', listaPares(d.datos), '###'),
    ...seccion('Para quién', listaPares(d.paraQuien), '###'),
    ...seccion('Pilares', listaPares(d.pilares), '###'),
    ...seccion('Preguntas frecuentes', bloquePreguntas(d.preguntas), '###'),
    ...seccion('Páginas', listaEnlaces(d.paginas), '##'),
    ...seccion('Ayuda', listaEnlaces(d.ayuda), '##'),
    ...seccion('Legales', listaEnlaces(d.legales), '##'),
    ...seccion('Redes', listaEnlaces(d.redes), '##'),
  )
  while (lineas.length && lineas[lineas.length - 1] === '') lineas.pop()
  return `${lineas.join('\n')}\n`
}

/**
 * El /llms.txt de los datos que da `obtener` (los del panel, la base o los archivos de contenido) o, si no responden en
 * `esperaMs`, tiran un error o vienen sin nombre, el mínimo (`minimo`: nombre, qué es y las páginas fijas del sitio,
 * lo que el servidor sabe sin leer nada). Nunca tira: el pedido siempre responde 200 con texto.
 */
export async function llmsTxtSeguro(
  obtener: () => Promise<DatosLlms>,
  minimo: DatosLlms,
  { esperaMs = 3000, alFallar }: { esperaMs?: number; alFallar?: (motivo: unknown) => void } = {},
): Promise<string> {
  let reloj: ReturnType<typeof setTimeout> | undefined
  try {
    const vencido = new Promise<never>((_, rechazar) => { reloj = setTimeout(() => rechazar(new Error(`llms.txt: los datos no respondieron en ${esperaMs} ms`)), esperaMs) })
    const datos = await Promise.race([obtener(), vencido])
    if (!lineaLimpia(datos?.nombre)) throw new Error('llms.txt: los datos vinieron sin nombre')
    return armarLlmsTxt(datos)
  } catch (motivo) {
    alFallar?.(motivo)
    try {
      return armarLlmsTxt(minimo)
    } catch {
      return `# ${lineaLimpia(minimo?.nombre, LARGO_TITULO) || 'Sitio'}\n`
    }
  } finally {
    if (reloj) clearTimeout(reloj)
  }
}

export interface ReglasIa {
  /** Lo que los rastreadores de IA pueden leer: "/$" (solo la portada), "/ayuda", "/terminos$"… o "/" (todo). */
  permitidas: string[]
  /** Lo que no pueden leer: "/" (todo lo que no esté permitido), "/api/", "/admin"… */
  bloqueadas: string[]
}

/** Una ruta de robots.txt válida: empieza con "/", sin espacios ni saltos de línea. */
function rutaRobots(r: string): string | null {
  const t = String(r ?? '').trim()
  return /^\/[^\s#]*$/.test(t) ? t : null
}

/**
 * El grupo de robots.txt para los rastreadores de IA (RASTREADORES_IA), con un comentario que lo explica. /llms.txt
 * siempre queda permitido. Va además del grupo "*", que no cambia (en un host mixto, Google tiene que leer lo privado
 * para ver su noindex). Devuelve las líneas, sin línea vacía al final.
 */
export function grupoRobotsIa({ permitidas, bloqueadas }: ReglasIa): string[] {
  const unicas = (lista: string[]) => [...new Set(lista.map(rutaRobots).filter((r): r is string => r !== null))]
  const allow = unicas(['/llms.txt', ...permitidas])
  const disallow = unicas(bloqueadas)
  return [
    '# Rastreadores de IA (ESTANDARES F18): leen las landings, la ayuda, los legales y /llms.txt;',
    '# nunca la app, el panel, el admin ni la API. Tienen su propio grupo: no leen el de "*".',
    ...RASTREADORES_IA.map(r => `User-agent: ${r}`),
    ...allow.map(r => `Allow: ${r}`),
    ...disallow.map(r => `Disallow: ${r}`),
  ]
}

/**
 * ¿La ruta queda permitida para un rastreador de IA con estas reglas? (RFC 9309: la regla más larga gana, con empate
 * gana Allow; `*` es cualquier cosa y `$` el final.) Sirve para los tests de cada proyecto: las landings, sí; la app,
 * el panel y la API, no.
 */
export function permitidaParaIa(ruta: string, { permitidas, bloqueadas }: ReglasIa): boolean {
  const reglas = [
    ...['/llms.txt', ...permitidas].map(p => ({ patron: p, permitir: true })),
    ...bloqueadas.map(p => ({ patron: p, permitir: false })),
  ]
  let mejor: { largo: number; permitir: boolean } | null = null
  for (const { patron, permitir } of reglas) {
    if (!coincide(patron, ruta)) continue
    const largo = patron.length
    if (!mejor || largo > mejor.largo || (largo === mejor.largo && permitir)) mejor = { largo, permitir }
  }
  return mejor ? mejor.permitir : true
}

function coincide(patron: string, ruta: string): boolean {
  const anclado = patron.endsWith('$')
  const cuerpo = anclado ? patron.slice(0, -1) : patron
  const regex = cuerpo.split('*').map(p => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')
  return new RegExp(`^${regex}${anclado ? '$' : ''}`).test(ruta)
}
