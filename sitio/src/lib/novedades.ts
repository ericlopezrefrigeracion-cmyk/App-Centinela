// Canal de novedades del panel (ESTANDARES D12): el servidor avisa qué TEMA cambió y la pantalla vuelve a pedir lo
// suyo por la API de siempre. Fuente única: Proyectos/plantillas/novedades/. Se copia tal cual a cada panel.
//
// Lo que viaja son solo nombres de temas ("pedidos", "chat", "bandeja"): nunca datos. Permisos y contenido siguen
// pasando por los endpoints de siempre. Este archivo no depende de React ni del proyecto:
//
//   - crearCanal(): el canal. `iniciar(transporte, document)` lo abre una vez (en la raíz de la app con sesión);
//     `suscribir(temas, fn)` avisa cuando llega un tema o cuando el canal vuelve a conectar.
//   - transporteSSE({ url, preparar }): Server-Sent Events con EventSource. La reconexión la maneja este módulo y no
//     el navegador: según el estándar HTML, una respuesta que no es 200 (sesión vencida) deja a EventSource cerrado
//     para siempre. Acá cada intento pasa primero por `preparar` (renovar la sesión o pedir el pase).
//   - recargaAutomatica({ temas, cadaMs, recargar, ... }): la regla común de cuándo volver a pedir. La usa la carga
//     de datos de cada proyecto en lugar de su setInterval:
//       · con el canal conectado no hay reloj corto: se pide al llegar un tema propio, al reconectar, al volver a
//         la pestaña y, de respaldo, cada RESPALDO_MS por si se perdió un aviso;
//       · los avisos seguidos no se vuelven una ráfaga de pedidos: el primero sale enseguida y los que llegan
//         después esperan a que pase `minimoMs` desde el último pedido (uno solo por todos);
//       · con el canal caído o sin canal (proxy, navegador viejo) vuelve sola al sondeo de antes, cada `cadaMs`;
//       · sin `temas`, la pantalla sigue con su reloj de siempre (lo que no tiene aviso: estado del servidor);
//       · con la pestaña oculta no se pide nada; con un formulario a medio escribir (`sucio`) tampoco: queda
//         pendiente y sale en la vuelta siguiente del reloj.
//
// Otro transporte (socket.io en ClimaDesk) cumple el mismo contrato `Transporte`: avisa abierto, caído y cada tema.

/** Respaldo con el canal conectado: por si se perdió un aviso. */
export const RESPALDO_MS = 5 * 60_000
/** Sondeo de las pantallas que no dicen otra cosa (y vuelta del reloj que revisa lo pendiente). */
export const CADA_MS = 60_000
/** Los avisos que llegan juntos (una mutación que toca dos temas, una ráfaga) salen en un solo pedido. */
export const JUNTAR_MS = 250
/** Entre dos pedidos por aviso pasa al menos esto (muchas mutaciones seguidas no multiplican los pedidos). */
export const MINIMO_MS = 3_000
/** Con la pestaña oculta más de esto, el canal se cierra (no ocupa una conexión del servidor); al volver, se abre. */
export const OCULTO_MS = 60_000
/** Una conexión que duró esto se da por sana: el próximo corte reintenta rápido. */
export const ESTABLE_MS = 30_000
/** Nombre del evento del stream y forma de un tema válido. */
export const EVENTO = 'novedad'
export const TEMA_VALIDO = /^[a-z0-9][a-z0-9-]{0,39}$/
/** Suscribirse a todo lo que llegue. */
export const TODOS = '*'

/** Lo único que se usa del document: así se prueba con uno falso. */
export interface DocumentoVisible {
  visibilityState: string
  addEventListener(tipo: 'visibilitychange', fn: () => void): void
  removeEventListener(tipo: 'visibilitychange', fn: () => void): void
}

/** Lo que el transporte le avisa al canal. */
export interface Enlace {
  abierto: () => void
  caido: () => void
  tema: (tema: string) => void
}
/** Abre la conexión y devuelve cómo cerrarla. Reconecta solo mientras no se la cierre. */
export type Transporte = (enlace: Enlace) => () => void

export type Motivo = 'tema' | 'reconexion'

export interface Canal {
  /** Abre el canal (una vez, con la sesión iniciada). Devuelve cómo cerrarlo (al salir). */
  iniciar: (transporte: Transporte, doc: DocumentoVisible) => () => void
  conectado: () => boolean
  /** Avisa cuando llega alguno de estos temas (o TODOS) y cuando el canal vuelve a conectar. */
  suscribir: (temas: readonly string[], fn: (motivo: Motivo) => void) => () => void
}

export function crearCanal(ocultoMs: number = OCULTO_MS): Canal {
  const suscriptores = new Set<{ temas: ReadonlySet<string>; fn: (motivo: Motivo) => void }>()
  let conectado = false
  let abrioAntes = false
  let detener: (() => void) | null = null

  const avisar = (motivo: Motivo, tema?: string) => {
    for (const s of [...suscriptores]) {
      if (tema !== undefined && !s.temas.has(tema) && !s.temas.has(TODOS)) continue
      try { s.fn(motivo) } catch { /* un suscriptor roto no frena a los demás */ }
    }
  }

  const enlace: Enlace = {
    abierto() {
      if (conectado) return
      conectado = true
      // La primera vez las pantallas acaban de cargar. Después, lo que pasó con el canal caído no llegó: se vuelve a pedir.
      if (abrioAntes) avisar('reconexion')
      abrioAntes = true
    },
    caido() { conectado = false },
    tema(tema) { if (typeof tema === 'string' && TEMA_VALIDO.test(tema)) avisar('tema', tema) },
  }

  return {
    conectado: () => conectado,
    suscribir(temas, fn) {
      const s = { temas: new Set(temas), fn }
      suscriptores.add(s)
      return () => { suscriptores.delete(s) }
    },
    iniciar(transporte, doc) {
      detener?.()
      let cerrar: (() => void) | null = null
      let oculto: ReturnType<typeof setTimeout> | null = null
      const abrir = () => { if (!cerrar) cerrar = transporte(enlace) }
      const soltar = () => { cerrar?.(); cerrar = null; conectado = false }
      const alCambiar = () => {
        if (oculto) { clearTimeout(oculto); oculto = null }
        if (doc.visibilityState === 'hidden') oculto = setTimeout(() => { oculto = null; soltar() }, ocultoMs)
        else abrir()
      }
      doc.addEventListener('visibilitychange', alCambiar)
      if (doc.visibilityState !== 'hidden') abrir()
      const fin = () => {
        if (detener !== fin) return
        detener = null
        if (oculto) clearTimeout(oculto)
        doc.removeEventListener('visibilitychange', alCambiar)
        soltar()
        abrioAntes = false
      }
      detener = fin
      return fin
    },
  }
}

/** El canal de la app (uno por pestaña). */
export const novedades: Canal = crearCanal()

/** Lo que se usa de EventSource (para probar con uno falso). */
export interface FuenteDeEventos {
  onopen: ((e: unknown) => void) | null
  onerror: ((e: unknown) => void) | null
  addEventListener(tipo: string, fn: (e: { data?: unknown }) => void): void
  close(): void
}

export interface OpcionesSSE {
  /** El endpoint del stream, del mismo origen (las cookies de la sesión viajan solas). */
  url: string
  /** Antes de cada intento: renovar la sesión o pedir el pase. Si falla, se reintenta más tarde. */
  preparar?: () => Promise<unknown>
  /** Por defecto `new EventSource(url)`. Sin EventSource en el navegador, el canal nunca conecta (queda el sondeo). */
  crear?: (url: string) => FuenteDeEventos
  /** Espera antes del intento n (0, 1, 2…). Por defecto 2 s, 4 s, 8 s… hasta 60 s, con ±25 % al azar. */
  esperaMs?: (intento: number) => number
}

export const esperaPorDefecto = (intento: number, azar: () => number = Math.random): number =>
  Math.round(Math.min(60_000, 2_000 * 2 ** Math.min(intento, 10)) * (0.75 + azar() * 0.5))

export function transporteSSE(o: OpcionesSSE): Transporte {
  const crear = o.crear ?? (typeof EventSource === 'undefined' ? null : (url: string) => new EventSource(url) as unknown as FuenteDeEventos)
  const espera = o.esperaMs ?? esperaPorDefecto
  return (enlace) => {
    if (!crear) return () => {}
    let cerrado = false
    let fuente: FuenteDeEventos | null = null
    let intento = 0
    let reintento: ReturnType<typeof setTimeout> | null = null
    let estable: ReturnType<typeof setTimeout> | null = null

    const reintentar = () => {
      if (cerrado || reintento) return
      reintento = setTimeout(() => { reintento = null; void abrir() }, espera(intento++))
    }
    const abrir = async () => {
      try { await o.preparar?.() } catch { reintentar(); return }
      if (cerrado) return
      let f: FuenteDeEventos
      try { f = crear(o.url) } catch { reintentar(); return }
      fuente = f
      f.onopen = () => {
        if (fuente !== f) return
        estable = setTimeout(() => { estable = null; intento = 0 }, ESTABLE_MS)
        enlace.abierto()
      }
      f.addEventListener(EVENTO, (e) => { if (fuente === f && typeof e.data === 'string') enlace.tema(e.data) })
      // Cualquier corte: se cierra y se vuelve a abrir desde `preparar` (el reintento propio del navegador no renueva
      // la sesión, y un 401 lo deja cerrado para siempre).
      f.onerror = () => {
        if (fuente !== f) return
        fuente = null
        f.close()
        if (estable) { clearTimeout(estable); estable = null }
        enlace.caido()
        reintentar()
      }
    }
    void abrir()
    return () => {
      cerrado = true
      if (reintento) clearTimeout(reintento)
      if (estable) clearTimeout(estable)
      const f = fuente
      fuente = null
      f?.close()
    }
  }
}

export interface OpcionesRecarga {
  /** Temas de la pantalla. Sin temas, sigue con su reloj de siempre (cada `cadaMs`), haya canal o no. */
  temas?: readonly string[]
  /** El sondeo de antes: vale cuando no hay canal y como vuelta del reloj. */
  cadaMs?: number
  /** Vuelve a pedir los datos en silencio. Si ya hay un pedido en curso, tiene que repetirlo al terminar. */
  recargar: () => unknown
  doc: DocumentoVisible
  /** `hayFormularioSucio` del proyecto: con un formulario a medio escribir no se pide. */
  sucio?: () => boolean
  canal?: Canal
  /** Reloj en milisegundos (solo para medir intervalos). */
  ahora?: () => number
  respaldoMs?: number
  /** Lo mínimo entre dos pedidos por aviso (MINIMO_MS). Más alto en las pantallas pesadas que reciben muchos avisos. */
  minimoMs?: number
}

/** Arranca las actualizaciones automáticas de una pantalla; devuelve cómo frenarlas. */
export function recargaAutomatica(o: OpcionesRecarga): () => void {
  const canal = o.canal ?? novedades
  const ahora = o.ahora ?? (() => performance.now())
  const cadaMs = o.cadaMs ?? CADA_MS
  const respaldoMs = o.respaldoMs ?? RESPALDO_MS
  const minimoMs = o.minimoMs ?? MINIMO_MS
  const conTemas = !!o.temas && o.temas.length > 0
  let ultima = ahora()
  let pendiente = false
  let junta: ReturnType<typeof setTimeout> | null = null

  const pedir = () => {
    if (o.doc.visibilityState === 'hidden' || o.sucio?.()) { pendiente = true; return }
    pendiente = false
    ultima = ahora()
    try { void Promise.resolve(o.recargar()).catch(() => {}) } catch { /* la carga avisa sus errores por su lado */ }
  }
  const vuelta = () => {
    // Con el canal conectado y nada pendiente, el reloj solo pide cuando pasó el respaldo.
    if (conTemas && canal.conectado() && !pendiente && ahora() - ultima < respaldoMs) return
    pedir()
  }
  const alAviso = () => {
    if (junta) return
    // Enseguida si hace rato que no se pide; si se acaba de pedir, cuando se cumpla el mínimo.
    junta = setTimeout(() => { junta = null; pedir() }, Math.max(JUNTAR_MS, minimoMs - (ahora() - ultima)))
  }
  const alVolver = () => { if (o.doc.visibilityState === 'visible') pedir() }

  const reloj = setInterval(vuelta, cadaMs)
  const soltar = conTemas ? canal.suscribir(o.temas!, alAviso) : () => {}
  o.doc.addEventListener('visibilitychange', alVolver)
  return () => {
    clearInterval(reloj)
    if (junta) clearTimeout(junta)
    soltar()
    o.doc.removeEventListener('visibilitychange', alVolver)
  }
}
