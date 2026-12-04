// atribucion-anuncios (fuente canónica: Proyectos/plantillas/atribucion-anuncios, ESTANDARES F1, F2, F6 y F15).
// Se copia IGUAL a cada proyecto, con su test. Si se mejora, se mejora en la plantilla y se vuelve a copiar.
//
// De qué anuncio llegó la persona (primer contacto) y cómo viaja con su consulta o su registro:
//  1. Al llegar con gclid, gbraid, wbraid o utm_* en la dirección, se guarda el primer contacto (esos valores, la
//     página de entrada y la fecha) durante N días (90) en una cookie propia de primera parte y en localStorage.
//     Un contacto posterior nunca lo pisa mientras esté vigente; si se borró uno de los dos lugares, se repone.
//  2. Si el servidor arma la página, él mismo pone la cookie al llegar (cookieDeLlegada): Safari (ITP) limita a 24 h
//     las cookies escritas por JavaScript cuando la visita viene de un clic con parámetros de seguimiento, y a 7 días
//     el localStorage sin interacción (https://webkit.org/tracking-prevention/); la puesta por el servidor no tiene
//     ese límite. El script del navegador NUNCA reescribe una cookie que ya está (así no la vuelve de 24 h).
//  3. Cada consulta (WhatsApp, teléfono, formulario) o registro se manda al backend propio con sendBeacon y, si no
//     está o lo rechaza, fetch con keepalive: los dos sobreviven a que se abra WhatsApp o se cierre la página
//     (https://developer.mozilla.org/en-US/docs/Web/API/Navigator/sendBeacon). El backend la guarda con su
//     order_id estable y la reenvía a AltoqueAds con su token (que nunca llega al navegador).
//  4. En el servidor, campanaDelPedido lee el primer contacto de la cookie y, si no llegó, del cuerpo.
//
// Nada fijo: nombre de la cookie, días, parámetros y dirección del backend salen de la configuración del proyecto.
// Los navegadores automatizados (navigator.webdriver) no guardan nada (las pruebas de punta a punta lo fuerzan a
// false y usan gclid "PRUEBA…", que AltoqueAds guarda como prueba y nunca sube a Google Ads).
//
// Este archivo corre en el navegador (instalarAtribucion, que se inyecta en la página como texto con
// scriptAtribucion, o se importa desde un front con bundler) y en el servidor (las demás funciones). Por eso los
// guardianes de fechas lo dejan usar Date: el navegador no tiene la utilidad de fechas del servidor, y en el servidor
// solo se leen instantes ISO con su zona y el "ahora" llega por parámetro.

// Tipos mínimos del navegador: el módulo también compila en servidores sin la librería "dom" de TypeScript.
declare const document: { cookie: string }
declare const window: { localStorage: { getItem(k: string): string | null; setItem(k: string, v: string): void } }
declare const location: { search: string; pathname: string; protocol: string }
declare const navigator: { webdriver?: boolean; sendBeacon?: (url: string, datos: Blob) => boolean }

/** Los parámetros de un anuncio que se guardan (los de Google y los utm). */
export const CAMPOS_ATRIBUCION = ['gclid', 'gbraid', 'wbraid', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const

export interface ConfigAtribucion {
  /** Nombre de la cookie y de la clave de localStorage (la de siempre de cada proyecto: no perder lo guardado). */
  cookie: string
  /** Días que vale el primer contacto (90). */
  dias: number
  /** Parámetros de la dirección que se guardan (CAMPOS_ATRIBUCION). */
  campos: readonly string[]
  /** Dirección del backend propio que recibe las consultas ("/api/sitio/clic"); mismo sitio: sin CORS. */
  endpoint: string
  /** Nombre del objeto en window con la API del navegador ("atribucionAnuncios"). */
  global: string
  /** Dominio de la cookie para compartirla con subdominios (".altoque.pro"); null: solo el host. */
  dominio?: string | null
}

/** El primer contacto: los parámetros del anuncio, la página de entrada y cuándo (ISO con zona). */
export type Atribucion = Record<string, string>

/** Lo que expone el navegador en window[config.global]. */
export interface ApiAtribucion {
  /** El primer contacto vigente, o null. */
  atribucion(): Atribucion | null
  /** Manda un cuerpo JSON al backend (con `campana` = el primer contacto). true si el navegador lo aceptó. */
  enviar(cuerpo: Record<string, unknown>): boolean
}

const LARGO_VALOR = 300
const LARGO_LANDING = 200
const LARGO_FECHA = 40

// ─── Navegador ────────────────────────────────────────────────────────────────────────────

/**
 * Corre en el navegador. Se escribe a mano para que su texto (Function.prototype.toString) funcione solo, sin nada
 * de afuera: scriptAtribucion lo inyecta así en las páginas armadas en el servidor. Sin `?.` ni `??` ni spread
 * (cualquier destino de compilación lo deja igual) y todo con try/catch: si algo falla, la página sigue igual.
 */
export function instalarAtribucion(cfg: ConfigAtribucion): ApiAtribucion {
  var DIA = 864e5
  function leerCookie(): string | null {
    try {
      var partes = document.cookie.split(';')
      for (var i = 0; i < partes.length; i++) {
        var p = partes[i]!.replace(/^\s+/, '')
        if (p.indexOf(cfg.cookie + '=') === 0) return decodeURIComponent(p.slice(cfg.cookie.length + 1))
      }
    } catch (e) { /* sin cookies */ }
    return null
  }
  function leerLocal(): string | null {
    try { return window.localStorage.getItem(cfg.cookie) } catch (e) { return null }
  }
  function tieneCampos(a: Atribucion | null): boolean {
    if (!a) return false
    for (var i = 0; i < cfg.campos.length; i++) if (a[cfg.campos[i]!]) return true
    return false
  }
  // Un texto guardado, como primer contacto vigente (solo las claves conocidas); null si no sirve o venció.
  function leer(texto: string | null): Atribucion | null {
    if (!texto) return null
    try {
      var x = JSON.parse(texto)
      if (!x || typeof x !== 'object') return null
      var f = Date.parse(String(x.fecha))
      if (isNaN(f) || Date.now() - f >= cfg.dias * DIA) return null
      var a: Atribucion = {}
      for (var i = 0; i < cfg.campos.length; i++) {
        var k = cfg.campos[i]!
        if (typeof x[k] === 'string' && x[k]) a[k] = x[k].slice(0, 300)
      }
      if (!tieneCampos(a)) return null
      if (typeof x.landing === 'string') a.landing = x.landing.slice(0, 200)
      a.fecha = String(x.fecha).slice(0, 40)
      return a
    } catch (e) { return null }
  }
  function escribirCookie(texto: string, a: Atribucion) {
    try {
      var resta = Math.floor((cfg.dias * DIA - (Date.now() - Date.parse(a.fecha!))) / 1000)
      if (resta <= 0) return
      document.cookie = cfg.cookie + '=' + encodeURIComponent(texto) + '; Max-Age=' + resta + '; Path=/; SameSite=Lax' +
        (location.protocol === 'https:' ? '; Secure' : '') + (cfg.dominio ? '; Domain=' + cfg.dominio : '')
    } catch (e) { /* sin cookies */ }
  }
  function escribirLocal(texto: string) {
    try { window.localStorage.setItem(cfg.cookie, texto) } catch (e) { /* sin almacenamiento */ }
  }

  var deCookie = leer(leerCookie())
  var deLocal = leer(leerLocal())
  var previa = deCookie || deLocal
  var queda = previa
  var automatizado = false
  try { automatizado = navigator.webdriver === true } catch (e) { /* sin navigator */ }
  if (!automatizado) {
    try {
      if (!previa) {
        var q = new URLSearchParams(location.search)
        var nueva: Atribucion = {}
        for (var i = 0; i < cfg.campos.length; i++) {
          var v = q.get(cfg.campos[i]!)
          if (v) nueva[cfg.campos[i]!] = v.slice(0, 300)
        }
        if (tieneCampos(nueva)) {
          nueva.landing = location.pathname.slice(0, 200)
          nueva.fecha = new Date().toISOString()
          queda = nueva
        }
      }
      if (queda) {
        var texto = JSON.stringify(queda)
        // La cookie solo se escribe si no estaba (nueva o borrada): nunca se reescribe la que puso el servidor.
        if (!deCookie) escribirCookie(texto, queda)
        if (!deLocal) escribirLocal(texto)
      }
    } catch (e) { /* la página sigue igual */ }
  }

  var api: ApiAtribucion = {
    atribucion: function () { return queda },
    enviar: function (cuerpo) {
      var datos: Record<string, unknown> = {}
      for (var k in cuerpo) if (Object.prototype.hasOwnProperty.call(cuerpo, k)) datos[k] = cuerpo[k]
      if (queda && datos.campana === undefined) datos.campana = queda
      var b = JSON.stringify(datos), ok = false
      try { ok = !!(navigator.sendBeacon && navigator.sendBeacon(cfg.endpoint, new Blob([b], { type: 'application/json' }))) } catch (e) { ok = false }
      if (!ok) {
        try {
          fetch(cfg.endpoint, { method: 'POST', body: b, headers: { 'Content-Type': 'application/json' }, keepalive: true, credentials: 'same-origin' })['catch'](function () { /* sin conexión */ })
          ok = true
        } catch (e) { ok = false }
      }
      return ok
    },
  }
  try { (window as unknown as Record<string, unknown>)[cfg.global] = api } catch (e) { /* sin window */ }
  return api
}

/**
 * El <script> (sin las etiquetas) para una página armada en el servidor: instala la atribución y deja la API en
 * window[config.global]. Va ANTES del script de la página que la usa. La configuración va como JSON con "<" escapado
 * (no puede cerrar el script); sale de la configuración del proyecto, nunca de lo que manda el visitante.
 */
export function scriptAtribucion(cfg: ConfigAtribucion): string {
  // "<" como su escape unicode (barra invertida, u003c): el JSON sigue igual y no puede cerrar el <script>.
  const json = JSON.stringify(cfg).split('<').join(String.fromCharCode(92) + 'u003c')
  return `(${instalarAtribucion.toString()})(${json});`
}

// ─── Servidor ─────────────────────────────────────────────────────────────────────────────

/** Las cookies de un encabezado Cookie (valor decodificado; una mal codificada queda como vino). */
export function cookiesDelEncabezado(cabecera: string | undefined): Map<string, string> {
  const m = new Map<string, string>()
  for (const parte of (cabecera ?? '').split(';')) {
    const i = parte.indexOf('=')
    if (i <= 0) continue
    const crudo = parte.slice(i + 1).trim()
    let valor = crudo
    try { valor = decodeURIComponent(crudo) } catch { /* queda como vino */ }
    m.set(parte.slice(0, i).trim(), valor)
  }
  return m
}

/**
 * Un valor del anuncio limpio: texto sin espacios de más, sin caracteres de control y con largo máximo; undefined si no
 * sirve. Lo usan la cookie del servidor y la lectura de lo que manda el navegador (la cookie la puede tocar cualquiera).
 */
export function valorLimpio(v: unknown, largo = LARGO_VALOR): string | undefined {
  if (typeof v !== 'string') return undefined
  const t = v.trim()
  // eslint-disable-next-line no-control-regex
  if (!t || /[\u0000-\u001f\u007f]/.test(t)) return undefined
  return t.slice(0, largo)
}

/**
 * Un primer contacto que llega del navegador (cookie o cuerpo, en texto JSON o ya como objeto) limpio: solo los
 * campos de la configuración, texto con largo máximo, landing como ruta y fecha válida dentro de los días. null si no
 * trae ningún parámetro de anuncio, venció o no se puede leer. `ahoraMs`: el instante actual del servidor.
 */
export function leerAtribucion(valor: unknown, cfg: Pick<ConfigAtribucion, 'campos' | 'dias'>, ahoraMs: number): Atribucion | null {
  let x: unknown = valor
  if (typeof valor === 'string') { try { x = JSON.parse(valor) } catch { return null } }
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null
  const o = x as Record<string, unknown>
  const a: Atribucion = {}
  for (const k of cfg.campos) {
    const v = valorLimpio(o[k])
    if (v) a[k] = v
  }
  if (!Object.keys(a).length) return null
  const fecha = typeof o.fecha === 'string' ? o.fecha.slice(0, LARGO_FECHA) : ''
  const ms = Date.parse(fecha)
  // Sin fecha válida, más vieja que los días o más de un día en el futuro (reloj muy corrido): no se usa.
  if (Number.isNaN(ms) || ahoraMs - ms >= cfg.dias * 86_400_000 || ms - ahoraMs > 86_400_000) return null
  if (typeof o.landing === 'string' && o.landing.startsWith('/')) a.landing = o.landing.split(/[?#]/)[0]!.slice(0, LARGO_LANDING)
  a.fecha = fecha
  return a
}

/**
 * El primer contacto de un pedido (consulta, registro): el de la cookie propia y, si no llegó (cookies bloqueadas),
 * el que mandó el script en el cuerpo. null si no hay.
 */
export function campanaDelPedido(cabeceraCookie: string | undefined, delCuerpo: unknown, cfg: Pick<ConfigAtribucion, 'cookie' | 'campos' | 'dias'>, ahoraMs: number): Atribucion | null {
  return leerAtribucion(cookiesDelEncabezado(cabeceraCookie).get(cfg.cookie), cfg, ahoraMs) ?? leerAtribucion(delCuerpo, cfg, ahoraMs)
}

/**
 * Cómo guarda su primer contacto un proyecto que ya tenía su cookie con otro formato (utm anidados, base64, otros
 * nombres): con esto, cookieDeLlegadaCon pone SU cookie con las reglas de este módulo y su registro sigue leyendo lo
 * mismo. El de este módulo es formatoAtribucion.
 */
export interface FormatoPrimerContacto<T> {
  /**
   * El primer contacto que ya está en la cookie (valor decodificado), solo si sigue vigente y vino de un anuncio; null
   * si no hay o no sirve. Si devuelve algo, la llegada no lo pisa (regla del primer contacto).
   */
  guardado(valor: string | undefined, ahoraIso: string): T | null
  /** El de esta llegada (los parámetros del anuncio de la dirección pedida, su ruta y el instante); null si no trae anuncio. */
  deLlegada(url: URL, ahoraIso: string): T | null
  /** El texto que se guarda (la cookie lo lleva con encodeURIComponent). */
  texto(c: T): string
}

/** El formato de este módulo: JSON plano con los campos de la configuración, landing y fecha. */
export function formatoAtribucion(cfg: Pick<ConfigAtribucion, 'campos' | 'dias'>): FormatoPrimerContacto<Atribucion> {
  return {
    guardado: (valor, ahoraIso) => leerAtribucion(valor, cfg, Date.parse(ahoraIso)),
    deLlegada: (u, ahoraIso) => {
      const a: Atribucion = {}
      for (const k of cfg.campos) {
        const v = valorLimpio(u.searchParams.get(k))
        if (v) a[k] = v
      }
      if (!Object.keys(a).length) return null
      a.landing = u.pathname.slice(0, LARGO_LANDING)
      a.fecha = ahoraIso
      return a
    },
    texto: a => JSON.stringify(a),
  }
}

/**
 * El Set-Cookie del primer contacto: los días completos (la llegada es el primer contacto), toda la ruta, SameSite=Lax
 * (viaja al volver desde el anuncio), Secure en https y el dominio si la configuración lo pide. Sin HttpOnly: el
 * script de la página la lee para mandarla en el cuerpo.
 */
export function encabezadoCookie(cfg: Pick<ConfigAtribucion, 'cookie' | 'dias' | 'dominio'>, texto: string, https = true): string {
  return `${cfg.cookie}=${encodeURIComponent(texto)}; Max-Age=${cfg.dias * 86_400}; Path=/; SameSite=Lax${https ? '; Secure' : ''}${cfg.dominio ? `; Domain=${cfg.dominio}` : ''}`
}

/**
 * Al servir una página, con el formato de cookie del proyecto: si la dirección trae parámetros de un anuncio y el
 * visitante no tiene un primer contacto vigente, el valor de Set-Cookie para guardarlo desde el servidor (Safari no le
 * recorta la vida como a la escrita por JavaScript). null si no hay que poner nada. `urlPedido` es la ruta pública
 * con la consulta ("/contacto?gclid=…"); `ahoraIso`, el instante actual en ISO con zona. La respuesta que la lleva va
 * con Cache-Control private.
 */
export function cookieDeLlegadaCon<T>(urlPedido: string, cabeceraCookie: string | undefined, cfg: Pick<ConfigAtribucion, 'cookie' | 'dias' | 'dominio'>,
  formato: FormatoPrimerContacto<T>, ahoraIso: string, https = true): string | null {
  if (formato.guardado(cookiesDelEncabezado(cabeceraCookie).get(cfg.cookie), ahoraIso)) return null
  let u: URL
  try { u = new URL(urlPedido, 'http://x') } catch { return null }
  const c = formato.deLlegada(u, ahoraIso)
  return c ? encabezadoCookie(cfg, formato.texto(c), https) : null
}

/** cookieDeLlegadaCon con el formato de este módulo (proyectos nuevos y los que ya lo usan). */
export function cookieDeLlegada(urlPedido: string, cabeceraCookie: string | undefined, cfg: ConfigAtribucion, ahoraIso: string, https = true): string | null {
  return cookieDeLlegadaCon(urlPedido, cabeceraCookie, cfg, formatoAtribucion(cfg), ahoraIso, https)
}

/** Un primer contacto de prueba (gclid, gbraid o wbraid "PRUEBA…", o campaña con "prueba"): nunca va a Google. */
export function esAtribucionDePrueba(a: Atribucion | null | undefined): boolean {
  if (!a) return false
  return [a.gclid, a.gbraid, a.wbraid].some(x => /^prueba/i.test(x ?? '')) || /prueba/i.test(a.utm_campaign ?? '')
}
