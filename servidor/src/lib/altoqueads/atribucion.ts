// Atribución de primer contacto (ESTANDARES.md F1/F2): de qué anuncio o campaña llegó la persona. El navegador la
// captura al entrar (navegador.ts) en una cookie de 90 días legible por el servidor y en localStorage; el servidor la
// lee del pedido al registrar, consultar o pagar y la guarda en la cuenta/organización. Todo evento posterior sale con
// ESA atribución (nunca con la del navegador que confirma un email desde otro equipo).

/** Nombre de la cookie (y de la clave de localStorage) con la atribución. */
export const COOKIE_ATRIBUCION = 'ak_atrib'
/** Días que dura la cookie. */
export const DIAS_ATRIBUCION = 90

export interface Utm { source?: string; medium?: string; campaign?: string; term?: string; content?: string }

export interface Atribucion {
  gclid?: string
  gbraid?: string
  wbraid?: string
  utm?: Utm
  /** La página por la que entró (camino, sin dominio). */
  landing?: string
  /** client_id de Analytics (de la cookie _ga), para mandar a GA4 al mismo usuario. */
  gaClientId?: string
}

const CLAVES_UTM = ['source', 'medium', 'campaign', 'term', 'content'] as const
const corto = (v: string | null | undefined, max = 300) => (v ? v.trim().slice(0, max) || undefined : undefined)

/** Saca la atribución de los parámetros de una URL de entrada (gclid, gbraid, wbraid, utm_*) y su camino. null si no trae nada. */
export function atribucionDeUrl(url: string): Atribucion | null {
  let u: URL
  try { u = new URL(url) } catch { return null }
  const p = u.searchParams
  const utm: Utm = {}
  for (const k of CLAVES_UTM) { const v = corto(p.get(`utm_${k}`), 200); if (v) utm[k] = v }
  const a: Atribucion = {
    ...(corto(p.get('gclid')) ? { gclid: corto(p.get('gclid')) } : {}),
    ...(corto(p.get('gbraid')) ? { gbraid: corto(p.get('gbraid')) } : {}),
    ...(corto(p.get('wbraid')) ? { wbraid: corto(p.get('wbraid')) } : {}),
    ...(Object.keys(utm).length ? { utm } : {}),
  }
  if (!Object.keys(a).length) return null
  return { ...a, landing: u.pathname.slice(0, 500) }
}

/** Primer contacto: si ya había una atribución, manda esa; si no, la nueva. */
export function primerContacto(previa: Atribucion | null, nueva: Atribucion | null): Atribucion | null {
  return previa && (previa.gclid || previa.gbraid || previa.wbraid || previa.utm) ? previa : nueva ?? previa
}

/** El valor de la cookie (JSON en base64url: sin caracteres que haya que escapar). */
export function codificarAtribucion(a: Atribucion): string {
  const json = JSON.stringify(a)
  const bytes = new TextEncoder().encode(json)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function decodificarAtribucion(valor: string | undefined | null): Atribucion | null {
  if (!valor) return null
  try {
    const bin = atob(valor.replace(/-/g, '+').replace(/_/g, '/'))
    const json = new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)))
    const a = JSON.parse(json) as Atribucion
    return a && typeof a === 'object' ? limpiar(a) : null
  } catch { return null }
}

/** Solo los campos conocidos y con largo razonable (la cookie la puede tocar cualquiera). */
function limpiar(a: Atribucion): Atribucion {
  const utm: Utm = {}
  for (const k of CLAVES_UTM) { const v = corto(a.utm?.[k], 200); if (v) utm[k] = v }
  return {
    ...(corto(a.gclid) ? { gclid: corto(a.gclid) } : {}),
    ...(corto(a.gbraid) ? { gbraid: corto(a.gbraid) } : {}),
    ...(corto(a.wbraid) ? { wbraid: corto(a.wbraid) } : {}),
    ...(Object.keys(utm).length ? { utm } : {}),
    ...(corto(a.landing, 500) ? { landing: corto(a.landing, 500) } : {}),
    ...(corto(a.gaClientId, 100) ? { gaClientId: corto(a.gaClientId, 100) } : {}),
  }
}

/** Las cookies de un encabezado Cookie. */
export function leerCookies(cabecera: string | undefined): Map<string, string> {
  const m = new Map<string, string>()
  for (const par of (cabecera ?? '').split(';')) {
    const i = par.indexOf('=')
    if (i <= 0) continue
    const crudo = par.slice(i + 1).trim()
    let valor = crudo
    try { valor = decodeURIComponent(crudo) } catch { /* una cookie mal codificada queda como vino */ }
    m.set(par.slice(0, i).trim(), valor)
  }
  return m
}

/**
 * En el servidor: la atribución del pedido (cookie ak_atrib) con el client_id de Analytics (cookie _ga:
 * GA1.1.1234567890.1700000000 → "1234567890.1700000000"). Si el cuerpo del pedido trae una (el front la mandó),
 * manda la del cuerpo por ser primer contacto del mismo navegador.
 */
export function atribucionDePedido(cabeceraCookie: string | undefined, delCuerpo?: Atribucion | null): Atribucion | null {
  const cookies = leerCookies(cabeceraCookie)
  const deCookie = decodificarAtribucion(cookies.get(COOKIE_ATRIBUCION))
  const base = primerContacto(delCuerpo ? limpiar(delCuerpo) : null, deCookie)
  const ga = /^GA\d+\.\d+\.(\d+\.\d+)$/.exec(cookies.get('_ga') ?? '')?.[1]
  if (!base && !ga) return null
  return { ...(base ?? {}), ...(ga && !base?.gaClientId ? { gaClientId: ga } : {}) }
}
