// Módulo común de los enlaces a las redes del proyecto en el pie de las landings (pedido de Eric del 04/12/2026,
// Web-redes/docs/enlaces-redes-landings.md; ESTANDARES F16). Fuente canónica: Proyectos/plantillas/redes-proyecto/;
// se copia tal cual a cada proyecto con su test.
//
// Los datos salen SOLO de Web-redes (GET https://redes.altoque.pro/api/publico/redes/<proyecto>): el personaje, cada red
// con su nombre público y la dirección del perfil. Nada fijo en el código: si en Web-redes se suma una red o un
// personaje, aparece solo; si se desactiva, desaparece. El servidor de cada landing lo lee con `crearFuenteRedes` (memoria
// con refresco en segundo plano, nunca en el camino de un pedido): si Web-redes no responde, la landing sale igual, con lo
// último que había o sin el bloque. Con eso arma el bloque del pie (`htmlBloqueRedes`) y el `sameAs` del JSON-LD
// (`insertarSameAs`). En el navegador, `scriptClicRed` mide cada clic como evento `clic_red` (con la red) en GA4 y en
// AltoqueAds a través del backend propio. Los enlaces salen sin UTM: los UTM son para lo que entra a la landing.
//
// TypeScript sin dependencias. La parte del navegador (`escucharClicsRed`) se escribe a mano para que su texto
// (Function.prototype.toString) funcione solo, como en atribucion-anuncios.

// ─── Datos ────────────────────────────────────────────────────────────────────────────────

export interface RedPublica {
  /** Código de la red en Web-redes (instagram, tiktok, youtube, facebook…): elige el ícono y va en el evento. */
  red: string
  /** Nombre público ("Instagram"). */
  nombre: string
  /** Dirección pública del perfil (https). */
  url: string
}
export interface PersonajePublico { nombre: string; redes: RedPublica[] }
export interface RedesProyecto { proyecto: string; nombre: string; personajes: PersonajePublico[] }

const MAX_PERSONAJES = 10
const MAX_REDES = 12

function textoLimpio(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null
  // Sin caracteres de control; espacios normalizados.
  const t = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  return t && t.length <= max ? t : null
}

/** Una dirección pública: https, sin espacios, hasta 300 caracteres. */
export function esUrlPublica(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > 300 || /\s/.test(v)) return false
  try { return new URL(v).protocol === 'https:' } catch { return false }
}

/**
 * Valida lo que devolvió Web-redes (no se confía en nada: va al HTML de la landing). Descarta lo que no valide; null si
 * la respuesta no tiene la forma esperada.
 */
export function leerRedesProyecto(v: unknown): RedesProyecto | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const proyecto = textoLimpio(o.proyecto, 60)
  const nombre = textoLimpio(o.nombre, 80)
  if (!proyecto || !nombre || !Array.isArray(o.personajes)) return null
  const personajes = o.personajes.slice(0, MAX_PERSONAJES).flatMap((p): PersonajePublico[] => {
    if (!p || typeof p !== 'object') return []
    const x = p as Record<string, unknown>
    const nom = textoLimpio(x.nombre, 60)
    if (!nom || !Array.isArray(x.redes)) return []
    const vistas = new Set<string>()
    const redes = x.redes.slice(0, MAX_REDES).flatMap((r): RedPublica[] => {
      if (!r || typeof r !== 'object') return []
      const y = r as Record<string, unknown>
      const red = typeof y.red === 'string' && /^[a-z0-9_]{1,30}$/.test(y.red) ? y.red : null
      const n = textoLimpio(y.nombre, 40)
      if (!red || !n || !esUrlPublica(y.url) || vistas.has(red)) return []
      vistas.add(red)
      return [{ red, nombre: n, url: y.url }]
    })
    return redes.length ? [{ nombre: nom, redes }] : []
  })
  return { proyecto, nombre, personajes }
}

// ─── Servidor: lectura con memoria ────────────────────────────────────────────────────────

export interface ConfigFuenteRedes {
  /** La dirección del endpoint de Web-redes del proyecto (https://redes.altoque.pro/api/publico/redes/<slug>). */
  url: string
  /** Cada cuánto se vuelve a pedir (10 minutos). */
  refrescoMs?: number
  /** Cuánto se espera la respuesta (3 s). */
  esperaMs?: number
  /** Copia del último dato válido (por ejemplo un archivo), para no quedar sin bloque si arranca con Web-redes caído. */
  copia?: { leer(): Promise<string | null>; guardar(texto: string): Promise<void> }
  /** Para los tests. */
  fetch?: typeof fetch
  ahora?: () => number
  /** Avisos (un error al pedir o al guardar la copia); nunca corta nada. */
  alFallar?: (motivo: string) => void
}

export interface FuenteRedes {
  /** Lo último que se sabe, al instante (null: sin redes o todavía sin dato). Si está viejo, pide en segundo plano. */
  actual(): RedesProyecto | null
  /** Pide ya (lo deduplica si hay uno en curso). Nunca lanza. */
  refrescar(): Promise<void>
  /** Al arrancar: la copia guardada y un primer pedido. Nunca lanza. */
  iniciar(): Promise<void>
}

/**
 * La fuente de las redes del proyecto. Un 200 válido reemplaza el dato; un 404 (el proyecto no tiene redes en
 * Web-redes) lo deja vacío; un error de red, un 5xx, una espera vencida o una respuesta inválida lo dejan como estaba.
 */
export function crearFuenteRedes(cfg: ConfigFuenteRedes): FuenteRedes {
  const refrescoMs = cfg.refrescoMs ?? 600_000
  const esperaMs = cfg.esperaMs ?? 3_000
  const pedir = cfg.fetch ?? fetch
  const ahora = cfg.ahora ?? (() => Date.now())
  const avisar = (m: string) => { try { cfg.alFallar?.(m) } catch { /* nada */ } }
  let dato: RedesProyecto | null = null
  let pedidoEn = -Infinity
  let enCurso: Promise<void> | null = null

  async function guardarCopia(d: RedesProyecto | null): Promise<void> {
    if (!cfg.copia) return
    try { await cfg.copia.guardar(JSON.stringify(d)) } catch (e) { avisar(`No se pudo guardar la copia de las redes: ${String(e)}`) }
  }

  async function traer(): Promise<void> {
    pedidoEn = ahora()
    const control = new AbortController()
    const reloj = setTimeout(() => control.abort(), esperaMs)
    try {
      const r = await pedir(cfg.url, { headers: { accept: 'application/json' }, signal: control.signal, redirect: 'error' })
      if (r.status === 404) {
        if (dato !== null) { dato = null; await guardarCopia(null) }
        return
      }
      if (!r.ok) { avisar(`Web-redes respondió ${r.status}`); return }
      const leido = leerRedesProyecto(await r.json())
      if (!leido) { avisar('Web-redes respondió algo que no tiene la forma esperada'); return }
      const cambio = JSON.stringify(leido) !== JSON.stringify(dato)
      dato = leido
      if (cambio) await guardarCopia(leido)
    } catch (e) {
      avisar(`No se pudo leer Web-redes: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      clearTimeout(reloj)
    }
  }

  const fuente: FuenteRedes = {
    actual() {
      if (!enCurso && ahora() - pedidoEn >= refrescoMs) void fuente.refrescar()
      return dato
    },
    refrescar() {
      if (!enCurso) enCurso = traer().finally(() => { enCurso = null })
      return enCurso
    },
    async iniciar() {
      if (cfg.copia) {
        try {
          const t = await cfg.copia.leer()
          if (t) dato = t.trim() === 'null' ? null : leerRedesProyecto(JSON.parse(t))
        } catch (e) { avisar(`No se pudo leer la copia de las redes: ${String(e)}`) }
      }
      await fuente.refrescar()
    },
  }
  return fuente
}

// ─── Servidor: HTML ───────────────────────────────────────────────────────────────────────

/** Escapa texto para HTML (contenido y atributos). */
export function escaparHtml(t: string): string {
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

/** "Instagram", "Instagram y TikTok", "Instagram, TikTok, YouTube y Facebook". */
export function listaConY(nombres: readonly string[]): string {
  if (nombres.length <= 1) return nombres[0] ?? ''
  return `${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]}`
}

export interface OpcionesBloque {
  /** SVG de cada red del sistema de íconos del proyecto, por código de red (instagram, tiktok…). Nunca emojis. */
  iconos: Readonly<Record<string, string>>
  /** El SVG para una red sin ícono propio (una red nueva cargada en Web-redes): por ejemplo un enlace externo. */
  iconoGenerico: string
  /** Clase base del bloque para los estilos del proyecto ("redes-proyecto"). */
  clase?: string
}

/**
 * El bloque del pie: por personaje, "Seguí a <nombre> en Instagram, TikTok, YouTube y Facebook" y un enlace con el ícono
 * por red (target _blank, rel noopener, sin UTM). Vacío si no hay redes: el pie queda como estaba. Los íconos son del
 * proyecto (confiables); todo lo que viene de Web-redes va escapado.
 */
export function htmlBloqueRedes(datos: RedesProyecto | null, op: OpcionesBloque): string {
  if (!datos?.personajes.length) return ''
  const c = op.clase ?? 'redes-proyecto'
  const personajes = datos.personajes.map(p => {
    const enlaces = p.redes.map(r => {
      const icono = op.iconos[r.red] ?? op.iconoGenerico
      return `<li><a class="${c}__enlace" href="${escaparHtml(r.url)}" target="_blank" rel="noopener" data-red="${escaparHtml(r.red)}" data-personaje="${escaparHtml(p.nombre)}" aria-label="${escaparHtml(`${p.nombre} en ${r.nombre}`)}">${icono}<span>${escaparHtml(r.nombre)}</span></a></li>`
    }).join('')
    return `<div class="${c}__personaje"><p class="${c}__texto">Seguí a ${escaparHtml(p.nombre)} en ${escaparHtml(listaConY(p.redes.map(r => r.nombre)))}</p><ul class="${c}__lista">${enlaces}</ul></div>`
  }).join('')
  return `<nav class="${c}" data-redes-proyecto aria-label="${escaparHtml(`Redes de ${datos.nombre}`)}">${personajes}</nav>`
}

/** Las direcciones de los perfiles, sin repetir (para el `sameAs` del JSON-LD). */
export function sameAsDe(datos: RedesProyecto | null): string[] {
  return [...new Set((datos?.personajes ?? []).flatMap(p => p.redes.map(r => r.url)))]
}

const TIPOS_SAME_AS = new Set(['Organization', 'Corporation', 'LocalBusiness', 'HVACBusiness', 'Store', 'OnlineStore', 'Person', 'SoftwareApplication', 'WebApplication', 'MobileApplication'])

function esTipoConSameAs(t: unknown): boolean {
  return typeof t === 'string' ? TIPOS_SAME_AS.has(t) : Array.isArray(t) && t.some(x => typeof x === 'string' && TIPOS_SAME_AS.has(x))
}

/**
 * Suma las direcciones al `sameAs` de cada nodo Organization/Person (y afines: LocalBusiness, Store,
 * SoftwareApplication…) de un objeto JSON-LD, también dentro de `@graph`. Sin repetir lo que ya tenía. Devuelve uno nuevo.
 */
export function conSameAs<T>(jsonLd: T, urls: readonly string[]): T {
  if (!urls.length) return jsonLd
  const nodo = (n: unknown): unknown => {
    if (Array.isArray(n)) return n.map(nodo)
    if (!n || typeof n !== 'object') return n
    const o = { ...(n as Record<string, unknown>) }
    if (Array.isArray(o['@graph'])) o['@graph'] = (o['@graph'] as unknown[]).map(nodo)
    if (esTipoConSameAs(o['@type'])) {
      const antes = Array.isArray(o.sameAs) ? o.sameAs.filter((x): x is string => typeof x === 'string') : typeof o.sameAs === 'string' ? [o.sameAs] : []
      o.sameAs = [...new Set([...antes, ...urls])]
    }
    return o
  }
  return nodo(jsonLd) as T
}

/** JSON para dentro de un <script>: "<" como su escape unicode (no puede cerrar el script). */
export function jsonParaScript(v: unknown): string {
  return JSON.stringify(v).split('<').join(String.fromCharCode(92) + 'u003c')
}

/**
 * En un HTML ya armado: suma las direcciones al `sameAs` de cada `<script type="application/ld+json">`. Un bloque que no
 * se puede leer queda tal cual. Sin direcciones, el HTML sale igual.
 */
export function insertarSameAs(html: string, urls: readonly string[]): string {
  if (!urls.length) return html
  return html.replace(/(<script\b[^>]*type=["']application\/ld\+json["'][^>]*>)([\s\S]*?)(<\/script>)/gi, (todo, abre: string, cuerpo: string, cierra: string) => {
    try { return abre + jsonParaScript(conSameAs(JSON.parse(cuerpo), urls)) + cierra } catch { return todo }
  })
}

/** La marca del pie donde va el bloque en las páginas que se arman con un HTML ya hecho. */
export const MARCA_REDES = '<!--redes-proyecto-->'

/** Pone el bloque en la marca (todas las veces que esté). Sin bloque, la marca se va y el pie queda como estaba. */
export function insertarBloque(html: string, bloque: string, marca: string = MARCA_REDES): string {
  return html.split(marca).join(bloque)
}

// ─── Navegador: medición del clic ─────────────────────────────────────────────────────────

// Tipos mínimos del navegador: el módulo también compila en servidores sin la librería "dom" de TypeScript (como
// atribucion-anuncios). Dentro de un módulo tapan a los globales, así que en un front con "dom" compila igual.
interface ElementoClicRed { closest?(selector: string): ElementoClicRed | null; getAttribute(nombre: string): string | null }
declare const document: { addEventListener(tipo: 'click', fn: (ev: { target: unknown }) => void, captura: boolean): void }
declare const window: unknown
declare const location: { pathname: string }
declare const navigator: { sendBeacon?: (url: string, datos: Blob) => boolean }

export interface ConfigClicRed {
  /**
   * El backend propio que reenvía el evento a AltoqueAds con su token (mismo sitio: sin CORS), por sendBeacon con
   * respaldo fetch keepalive. Cuerpo: { tipo: 'clic_red', subtipo: <red>, red, personaje, pagina }.
   */
  endpoint?: string | null
  /**
   * Si el proyecto ya tiene la API de atribucion-anuncios en window (window[global].enviar), se usa esa: el cuerpo sale
   * con el primer contacto en `campana`. Tiene prioridad sobre `endpoint`.
   */
  global?: string | null
}

/**
 * Corre en el navegador: cada clic en un enlace del bloque (`[data-redes-proyecto] a[data-red]`) manda el evento
 * `clic_red` a GA4 (gtag, con la red y el personaje) y al backend propio para AltoqueAds. No frena la navegación: el
 * enlace abre en otra pestaña y los envíos son en segundo plano.
 */
export function escucharClicsRed(cfg: ConfigClicRed): void {
  function enviarBackend(cuerpo: Record<string, string>): void {
    try {
      var w = window as unknown as Record<string, unknown>
      var api = cfg.global ? (w[cfg.global] as { enviar?: (c: Record<string, unknown>) => boolean } | undefined) : undefined
      if (api && typeof api.enviar === 'function') { api.enviar(cuerpo); return }
      if (!cfg.endpoint) return
      var b = JSON.stringify(cuerpo), ok = false
      try { ok = !!(navigator.sendBeacon && navigator.sendBeacon(cfg.endpoint, new Blob([b], { type: 'application/json' }))) } catch (e) { ok = false }
      if (!ok) fetch(cfg.endpoint, { method: 'POST', body: b, headers: { 'Content-Type': 'application/json' }, keepalive: true, credentials: 'same-origin' })['catch'](function () { /* sin conexión */ })
    } catch (e) { /* la página sigue igual */ }
  }
  document.addEventListener('click', function (ev) {
    try {
      var t = ev.target as ElementoClicRed | null
      var a = t && t.closest ? t.closest('[data-redes-proyecto] a[data-red]') : null
      if (!a) return
      var red = (a.getAttribute('data-red') || '').slice(0, 30)
      var personaje = (a.getAttribute('data-personaje') || '').slice(0, 60)
      if (!red) return
      var g = (window as unknown as { gtag?: (...x: unknown[]) => void }).gtag
      if (typeof g === 'function') g('event', 'clic_red', { red: red, personaje: personaje, transport_type: 'beacon' })
      enviarBackend({ tipo: 'clic_red', subtipo: red, red: red, personaje: personaje, pagina: location.pathname.slice(0, 200) })
    } catch (e) { /* la página sigue igual */ }
  }, true)
}

/** El <script> (sin las etiquetas) para una página armada en el servidor, o para un archivo .js propio (CSP). */
export function scriptClicRed(cfg: ConfigClicRed): string {
  return `(${escucharClicsRed.toString()})(${jsonParaScript(cfg)});`
}

// ─── Servidor: el evento para AltoqueAds ──────────────────────────────────────────────────

/** La red de un clic que llegó al backend (de lo que manda el navegador): código válido o null. */
export function redDelClic(cuerpo: unknown): string | null {
  if (!cuerpo || typeof cuerpo !== 'object') return null
  const o = cuerpo as Record<string, unknown>
  const red = o.subtipo ?? o.red
  return typeof red === 'string' && /^[a-z0-9_]{1,30}$/.test(red) ? red : null
}
