// Canal de novedades del panel (Proyectos/plantillas/novedades): el canal, el transporte de Server-Sent Events con su
// reconexión propia, la regla común de cuándo volver a pedir y la copia idéntica de la plantilla. Sin React ni jsdom:
// documento, EventSource y reloj son dobles. Los valores esperados se escriben a mano.
//
// La huella: src/novedades.ts tiene que ser igual en todos los proyectos. Si se mejora, se mejora en la plantilla, se
// corre `node huellas.mjs` ahí, se pega la huella nueva acá y se copian el archivo y este test a todos el mismo día.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CADA_MS, ESTABLE_MS, JUNTAR_MS, MINIMO_MS, OCULTO_MS, RESPALDO_MS, TODOS,
  crearCanal, esperaPorDefecto, recargaAutomatica, transporteSSE,
  type DocumentoVisible, type Enlace, type FuenteDeEventos, type Transporte,
} from '../src/lib/novedades'

/** Dónde está el archivo de la plantilla, visto desde este test (lo único que cambia en cada proyecto, con el import). */
const CARPETA = '../src/lib/'

const HUELLAS: Record<string, string> = {
  'novedades.ts': '26f7060b',
}

async function leer(archivo: string): Promise<string> {
  const modulos = { fs: 'node:fs', url: 'node:url' }
  const { readFileSync } = await import(/* @vite-ignore */ modulos.fs)
  const { fileURLToPath } = await import(/* @vite-ignore */ modulos.url)
  const aqui: string = import.meta.url
  return readFileSync(fileURLToPath(new URL(CARPETA + archivo, aqui).href), 'utf8')
}

/** FNV-1a de 32 bits sobre el texto sin retornos de carro (en Windows el archivo puede estar con CRLF). */
function huella(texto: string): string {
  let h = 0x811c9dc5
  const limpio = texto.replace(/\r/g, '')
  for (let i = 0; i < limpio.length; i++) {
    h ^= limpio.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

function documentoFalso() {
  const oyentes = new Set<() => void>()
  const doc: DocumentoVisible & { volver: () => void; ocultar: () => void; oyentes: () => number } = {
    visibilityState: 'visible',
    addEventListener: (_t, fn) => { oyentes.add(fn) },
    removeEventListener: (_t, fn) => { oyentes.delete(fn) },
    volver() { this.visibilityState = 'visible'; for (const fn of [...oyentes]) fn() },
    ocultar() { this.visibilityState = 'hidden'; for (const fn of [...oyentes]) fn() },
    oyentes: () => oyentes.size,
  }
  return doc
}

/** Un transporte que maneja el test: guarda el enlace de cada apertura y cuenta los cierres. */
function transporteFalso() {
  const t = { enlace: null as Enlace | null, aperturas: 0, cierres: 0, abrir: null as unknown as Transporte }
  t.abrir = (enlace) => { t.enlace = enlace; t.aperturas++; return () => { t.cierres++; t.enlace = null } }
  return t
}

/** Un EventSource de mentira: el test dispara open, error y los eventos. */
class FuenteFalsa implements FuenteDeEventos {
  static creadas: FuenteFalsa[] = []
  onopen: ((e: unknown) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  cerrada = false
  private oyentes = new Map<string, (e: { data?: unknown }) => void>()
  constructor(public url: string) { FuenteFalsa.creadas.push(this) }
  addEventListener(tipo: string, fn: (e: { data?: unknown }) => void) { this.oyentes.set(tipo, fn) }
  close() { this.cerrada = true }
  abrir() { this.onopen?.({}) }
  fallar() { this.onerror?.({}) }
  evento(tipo: string, data: unknown) { this.oyentes.get(tipo)?.({ data }) }
}

/** La fuente número i de las que abrió el transporte. */
const fuente = (i: number): FuenteFalsa => FuenteFalsa.creadas[i]!

/** Deja correr las promesas pendientes (el `await preparar()` del transporte). */
const respirar = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }

beforeEach(() => { vi.useFakeTimers(); FuenteFalsa.creadas = [] })
afterEach(() => { vi.useRealTimers() })

describe('el canal', () => {
  it('avisa solo a quien está suscripto al tema que llega', () => {
    const canal = crearCanal()
    const t = transporteFalso()
    canal.iniciar(t.abrir, documentoFalso())
    const pedidos = vi.fn(); const chat = vi.fn(); const todo = vi.fn()
    canal.suscribir(['pedidos', 'solicitudes'], pedidos)
    canal.suscribir(['chat'], chat)
    canal.suscribir([TODOS], todo)
    t.enlace!.abierto()
    t.enlace!.tema('chat')
    expect(pedidos).not.toHaveBeenCalled()
    expect(chat.mock.calls).toEqual([['tema']])
    expect(todo.mock.calls).toEqual([['tema']])
  })

  it('descarta lo que no tiene forma de tema (nunca llega otra cosa que un nombre)', () => {
    const canal = crearCanal()
    const t = transporteFalso()
    canal.iniciar(t.abrir, documentoFalso())
    const todo = vi.fn()
    canal.suscribir([TODOS], todo)
    for (const malo of ['', 'Pedidos', 'con espacio', '{"id":1}', 'a'.repeat(41), '-guion']) t.enlace!.tema(malo)
    expect(todo).not.toHaveBeenCalled()
    t.enlace!.tema('lista-precios')
    expect(todo).toHaveBeenCalledTimes(1)
  })

  it('al conectar por primera vez no avisa (las pantallas acaban de cargar); al reconectar, sí', () => {
    const canal = crearCanal()
    const t = transporteFalso()
    canal.iniciar(t.abrir, documentoFalso())
    const fn = vi.fn()
    canal.suscribir(['pedidos'], fn)
    expect(canal.conectado()).toBe(false)
    t.enlace!.abierto()
    expect(canal.conectado()).toBe(true)
    expect(fn).not.toHaveBeenCalled()
    t.enlace!.caido()
    expect(canal.conectado()).toBe(false)
    t.enlace!.abierto()
    expect(fn.mock.calls).toEqual([['reconexion']])
  })

  it('quien se da de baja no recibe más', () => {
    const canal = crearCanal()
    const t = transporteFalso()
    canal.iniciar(t.abrir, documentoFalso())
    const fn = vi.fn()
    const baja = canal.suscribir(['pedidos'], fn)
    baja()
    t.enlace!.tema('pedidos')
    expect(fn).not.toHaveBeenCalled()
  })

  it('con la pestaña oculta un rato cierra la conexión y al volver la abre de nuevo', () => {
    const canal = crearCanal()
    const t = transporteFalso()
    const doc = documentoFalso()
    canal.iniciar(t.abrir, doc)
    t.enlace!.abierto()
    doc.ocultar()
    vi.advanceTimersByTime(OCULTO_MS - 1)
    expect(t.cierres).toBe(0)
    vi.advanceTimersByTime(1)
    expect(t.cierres).toBe(1)
    expect(canal.conectado()).toBe(false)
    doc.volver()
    expect(t.aperturas).toBe(2)
  })

  it('un cambio rápido de pestaña no corta nada', () => {
    const canal = crearCanal()
    const t = transporteFalso()
    const doc = documentoFalso()
    canal.iniciar(t.abrir, doc)
    doc.ocultar()
    vi.advanceTimersByTime(5_000)
    doc.volver()
    vi.advanceTimersByTime(OCULTO_MS * 2)
    expect(t.cierres).toBe(0)
    expect(t.aperturas).toBe(1)
  })

  it('si arranca con la pestaña oculta, abre recién cuando se la mira', () => {
    const canal = crearCanal()
    const t = transporteFalso()
    const doc = documentoFalso()
    doc.visibilityState = 'hidden'
    canal.iniciar(t.abrir, doc)
    expect(t.aperturas).toBe(0)
    doc.volver()
    expect(t.aperturas).toBe(1)
  })

  it('al detenerlo (salir de la sesión) cierra y deja de mirar la pestaña', () => {
    const canal = crearCanal()
    const t = transporteFalso()
    const doc = documentoFalso()
    const detener = canal.iniciar(t.abrir, doc)
    detener()
    expect(t.cierres).toBe(1)
    expect(doc.oyentes()).toBe(0)
    expect(canal.conectado()).toBe(false)
  })
})

describe('transporteSSE', () => {
  const enlaceEspia = () => ({ abierto: vi.fn(), caido: vi.fn(), tema: vi.fn() })
  const crear = (url: string) => new FuenteFalsa(url)

  it('prepara la sesión, abre el stream y pasa los temas que llegan en el evento "novedad"', async () => {
    const preparar = vi.fn().mockResolvedValue(undefined)
    const enlace = enlaceEspia()
    transporteSSE({ url: '/api/novedades', preparar, crear })(enlace)
    await respirar()
    expect(preparar).toHaveBeenCalledTimes(1)
    expect(FuenteFalsa.creadas.map(f => f.url)).toEqual(['/api/novedades'])
    const f = fuente(0)
    f.abrir()
    expect(enlace.abierto).toHaveBeenCalledTimes(1)
    f.evento('novedad', 'pedidos')
    f.evento('message', 'otra-cosa')
    f.evento('novedad', 123)
    expect(enlace.tema.mock.calls).toEqual([['pedidos']])
  })

  it('ante un corte cierra, avisa y vuelve a abrir pasando otra vez por preparar', async () => {
    const preparar = vi.fn().mockResolvedValue(undefined)
    const enlace = enlaceEspia()
    transporteSSE({ url: '/api/novedades', preparar, crear, esperaMs: () => 3_000 })(enlace)
    await respirar()
    const primera = fuente(0)
    primera.abrir()
    primera.fallar()
    expect(primera.cerrada).toBe(true)
    expect(enlace.caido).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(2_999)
    await respirar()
    expect(FuenteFalsa.creadas.length).toBe(1)
    vi.advanceTimersByTime(1)
    await respirar()
    expect(preparar).toHaveBeenCalledTimes(2)
    expect(FuenteFalsa.creadas.length).toBe(2)
  })

  it('si preparar falla (sin sesión, servidor caído) reintenta cada vez más espaciado', async () => {
    const preparar = vi.fn().mockRejectedValue(new Error('401'))
    const esperas: number[] = []
    transporteSSE({ url: '/x', preparar, crear, esperaMs: (n) => { esperas.push(n); return 1_000 } })(enlaceEspia())
    await respirar()
    for (let i = 0; i < 3; i++) { vi.advanceTimersByTime(1_000); await respirar() }
    expect(preparar).toHaveBeenCalledTimes(4)
    expect(esperas).toEqual([0, 1, 2, 3])
    expect(FuenteFalsa.creadas.length).toBe(0)
  })

  it('una conexión que abre y se cae enseguida no vuelve a cero la espera; una que duró, sí', async () => {
    const esperas: number[] = []
    transporteSSE({ url: '/x', crear, esperaMs: (n) => { esperas.push(n); return 1_000 } })(enlaceEspia())
    await respirar()
    fuente(0).abrir(); fuente(0).fallar()
    vi.advanceTimersByTime(1_000); await respirar()
    fuente(1).abrir(); fuente(1).fallar()
    expect(esperas).toEqual([0, 1])
    vi.advanceTimersByTime(1_000); await respirar()
    fuente(2).abrir()
    vi.advanceTimersByTime(ESTABLE_MS)
    fuente(2).fallar()
    expect(esperas).toEqual([0, 1, 0])
  })

  it('al cerrarlo corta el stream y no reintenta más', async () => {
    const enlace = enlaceEspia()
    const cerrar = transporteSSE({ url: '/x', crear, esperaMs: () => 1_000 })(enlace)
    await respirar()
    cerrar()
    expect(fuente(0).cerrada).toBe(true)
    fuente(0).fallar()
    vi.advanceTimersByTime(60_000); await respirar()
    expect(FuenteFalsa.creadas.length).toBe(1)
    expect(enlace.caido).not.toHaveBeenCalled()
  })

  it('en un navegador sin EventSource no conecta nunca (queda el sondeo de antes) y no rompe', async () => {
    vi.stubGlobal('EventSource', undefined)
    try {
      const enlace = enlaceEspia()
      const cerrar = transporteSSE({ url: '/x' })(enlace)
      await respirar()
      vi.advanceTimersByTime(120_000)
      expect(enlace.abierto).not.toHaveBeenCalled()
      cerrar()
    } finally { vi.unstubAllGlobals() }
  })

  it('la espera por defecto: 2 s, 4 s, 8 s… con tope de 60 s y ±25 %', () => {
    // Con el azar en 0,5 el factor es exactamente 1.
    const medio = () => 0.5
    expect([0, 1, 2, 3, 4, 5, 9].map(n => esperaPorDefecto(n, medio))).toEqual([2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000])
    expect(esperaPorDefecto(0, () => 0)).toBe(1_500)
    expect(esperaPorDefecto(0, () => 1)).toBe(2_500)
  })
})

describe('recargaAutomatica', () => {
  /** Un canal con su transporte de mentira y un reloj que avanza con los timers falsos. */
  function armar(opciones: { temas?: string[]; cadaMs?: number; sucio?: () => boolean; minimoMs?: number } = {}) {
    const canal = crearCanal()
    const t = transporteFalso()
    const doc = documentoFalso()
    canal.iniciar(t.abrir, doc)
    const recargar = vi.fn().mockResolvedValue(undefined)
    let reloj = 0
    // De a pasos cortos: cada timer que salta ve el reloj en su momento, no el del final del tramo.
    const PASO = 250
    const avanzar = (ms: number) => {
      for (let falta = ms; falta > 0; falta -= PASO) { const paso = Math.min(PASO, falta); reloj += paso; vi.advanceTimersByTime(paso) }
    }
    const frenar = recargaAutomatica({ temas: 'temas' in opciones ? opciones.temas : ['pedidos'], cadaMs: opciones.cadaMs, recargar, doc, sucio: opciones.sucio, canal, ahora: () => reloj, minimoMs: opciones.minimoMs })
    // La pantalla ya lleva un rato abierta (pasó el mínimo desde su carga de entrada): el primer aviso sale enseguida.
    avanzar(MINIMO_MS)
    return { canal, t, doc, recargar, avanzar, frenar }
  }

  it('sin canal conectado sondea como antes, cada cadaMs', () => {
    const { recargar, avanzar } = armar({ cadaMs: 15_000 })
    avanzar(15_000 * 4)
    expect(recargar).toHaveBeenCalledTimes(4)
  })

  it('con el canal conectado no hay reloj corto: solo el respaldo de 5 minutos', () => {
    const { t, recargar, avanzar } = armar({ cadaMs: 15_000 })
    t.enlace!.abierto()
    avanzar(RESPALDO_MS - 15_000)
    expect(recargar).not.toHaveBeenCalled()
    avanzar(15_000)
    expect(recargar).toHaveBeenCalledTimes(1)
    // En una hora: 12 pedidos en lugar de 240.
    avanzar(60 * 60_000 - RESPALDO_MS)
    expect(recargar).toHaveBeenCalledTimes(12)
  })

  it('al llegar un tema de la pantalla pide enseguida; con uno ajeno, no', () => {
    const { t, recargar, avanzar } = armar()
    t.enlace!.abierto()
    t.enlace!.tema('chat')
    avanzar(JUNTAR_MS)
    expect(recargar).not.toHaveBeenCalled()
    t.enlace!.tema('pedidos')
    avanzar(JUNTAR_MS)
    expect(recargar).toHaveBeenCalledTimes(1)
  })

  it('una ráfaga de avisos sale en un solo pedido', () => {
    const { t, recargar, avanzar } = armar({ temas: ['pedidos', 'chat'] })
    t.enlace!.abierto()
    for (let i = 0; i < 10; i++) { t.enlace!.tema('pedidos'); t.enlace!.tema('chat') }
    avanzar(JUNTAR_MS)
    expect(recargar).toHaveBeenCalledTimes(1)
  })

  it('los avisos que siguen a un pedido esperan el mínimo y salen en uno solo', () => {
    const { t, recargar, avanzar } = armar()
    t.enlace!.abierto()
    t.enlace!.tema('pedidos')
    avanzar(JUNTAR_MS)
    expect(recargar).toHaveBeenCalledTimes(1)
    // Diez mutaciones más en el segundo siguiente: ningún pedido hasta cumplir el mínimo desde el anterior.
    for (let i = 0; i < 10; i++) { t.enlace!.tema('pedidos'); avanzar(100) }
    expect(recargar).toHaveBeenCalledTimes(1)
    avanzar(MINIMO_MS - 1_000)
    expect(recargar).toHaveBeenCalledTimes(2)
    avanzar(MINIMO_MS * 2)
    expect(recargar).toHaveBeenCalledTimes(2)
  })

  it('una pantalla pesada pone su propio mínimo entre pedidos por aviso', () => {
    const { t, recargar, avanzar } = armar({ minimoMs: 15_000 })
    t.enlace!.abierto()
    // La pantalla entró hace 3 s: el primer aviso espera a que se cumplan los 15 s desde la carga de entrada.
    t.enlace!.tema('pedidos')
    avanzar(15_000 - MINIMO_MS - 250)
    expect(recargar).toHaveBeenCalledTimes(0)
    avanzar(250)
    expect(recargar).toHaveBeenCalledTimes(1)
    // Un minuto de avisos cada segundo: 4 pedidos (uno cada 15 s), no 60.
    for (let i = 0; i < 60; i++) { t.enlace!.tema('pedidos'); avanzar(1_000) }
    expect(recargar).toHaveBeenCalledTimes(5)
  })

  it('si el canal se cae vuelve solo al sondeo, y al reconectar pide una vez y lo deja', () => {
    const { t, recargar, avanzar } = armar({ cadaMs: 60_000 })
    t.enlace!.abierto()
    avanzar(60_000)
    expect(recargar).toHaveBeenCalledTimes(0)
    t.enlace!.caido()
    avanzar(60_000 * 3)
    expect(recargar).toHaveBeenCalledTimes(3)
    t.enlace!.abierto()
    avanzar(JUNTAR_MS)
    expect(recargar).toHaveBeenCalledTimes(4)
    avanzar(60_000 * 3)
    expect(recargar).toHaveBeenCalledTimes(4)
  })

  it('con la pestaña oculta no pide nada, ni por reloj ni por aviso; al volver pide una vez', () => {
    const { t, doc, recargar, avanzar } = armar({ cadaMs: 15_000 })
    doc.ocultar()
    avanzar(15_000 * 3)
    t.enlace?.tema('pedidos')
    avanzar(JUNTAR_MS)
    expect(recargar).not.toHaveBeenCalled()
    doc.volver()
    expect(recargar).toHaveBeenCalledTimes(1)
  })

  it('con un formulario a medio escribir no pide; el aviso queda pendiente y sale en la vuelta siguiente a guardar', () => {
    let sucio = true
    const { t, recargar, avanzar } = armar({ cadaMs: 60_000, sucio: () => sucio })
    t.enlace!.abierto()
    t.enlace!.tema('pedidos')
    avanzar(JUNTAR_MS)
    avanzar(60_000 * 2)
    expect(recargar).not.toHaveBeenCalled()
    sucio = false
    avanzar(60_000)
    expect(recargar).toHaveBeenCalledTimes(1)
    // Ya sin pendientes y con el canal conectado, el reloj vuelve a callarse.
    avanzar(60_000 * 2)
    expect(recargar).toHaveBeenCalledTimes(1)
  })

  it('una pantalla sin temas sigue con su reloj de siempre aunque el canal esté conectado', () => {
    const { t, recargar, avanzar } = armar({ temas: undefined, cadaMs: 60_000 })
    t.enlace!.abierto()
    avanzar(60_000 * 5)
    expect(recargar).toHaveBeenCalledTimes(5)
  })

  it('sin cadaMs usa un minuto', () => {
    const { recargar, avanzar } = armar()
    avanzar(CADA_MS)
    expect(recargar).toHaveBeenCalledTimes(1)
  })

  it('una carga que falla no rompe el reloj', () => {
    const { recargar, avanzar } = armar({ cadaMs: 60_000 })
    recargar.mockImplementationOnce(() => { throw new Error('sin red') })
    avanzar(60_000 * 2)
    expect(recargar).toHaveBeenCalledTimes(2)
  })

  it('al frenarla (salir de la pantalla) no pide más ni queda escuchando', () => {
    const { t, doc, recargar, avanzar, frenar } = armar({ cadaMs: 15_000 })
    const antes = doc.oyentes()
    t.enlace!.tema('pedidos')
    frenar()
    avanzar(RESPALDO_MS)
    t.enlace!.tema('pedidos')
    avanzar(JUNTAR_MS)
    expect(recargar).not.toHaveBeenCalled()
    expect(doc.oyentes()).toBe(antes - 1)
  })
})

describe('huella', () => {
  it('da el valor conocido de FNV-1a y no cambia con los retornos de carro', () => {
    // Valores de referencia del algoritmo (FNV-1a de 32 bits): "" = 811c9dc5, "a" = e40c292c, "foobar" = bf9cf968.
    expect(huella('')).toBe('811c9dc5')
    expect(huella('a')).toBe('e40c292c')
    expect(huella('foobar')).toBe('bf9cf968')
    expect(huella('foo\r\nbar')).toBe(huella('foo\nbar'))
  })
})

describe('la copia de la plantilla', () => {
  it.each(Object.keys(HUELLAS))('%s es igual a la plantilla', async (archivo) => {
    expect(huella(await leer(archivo)), `${archivo} no es igual a Proyectos/plantillas/novedades/src/${archivo}: lo propio del proyecto va afuera`).toBe(HUELLAS[archivo])
  })
})
