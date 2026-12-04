// La cola local del producto (persistente: si AltoqueAds o Google no responden, nada se pierde y se reintenta). Una
// interfaz chica para que cada proyecto use su base: en memoria (pruebas), Prisma (colaPrisma.ts) o la que haga falta.
// Los instantes van en milisegundos (números): el módulo no crea fechas por su cuenta (cada producto pasa su reloj).

export type Destino = 'altoqueads' | 'ga4'
export type EstadoFila = 'pendiente' | 'enviado' | 'fallido'

export interface FilaCola {
  /** "<destino>:<id del evento>": el mismo evento no se encola dos veces para el mismo destino. */
  id: string
  destino: Destino
  datos: unknown
  intentos: number
  /** Cuándo se puede intentar (ms). */
  proximoMs: number
  estado: EstadoFila
  error: string | null
}

export interface Cola {
  /** Agrega filas nuevas; las que ya existen (mismo id) se ignoran. */
  agregar(filas: { id: string; destino: Destino; datos: unknown; proximoMs: number }[]): Promise<void>
  /** Las pendientes de un destino que ya pueden salir, las más viejas primero. */
  pendientes(destino: Destino, ahoraMs: number, limite: number): Promise<FilaCola[]>
  /** Cambia el estado de una fila (enviada, a reintentar o fallida). */
  marcar(id: string, cambio: { estado: EstadoFila; intentos?: number; proximoMs?: number; error?: string | null }): Promise<void>
}

/** Cola en memoria: para pruebas o para un proceso que no necesita sobrevivir reinicios. */
export function crearColaMemoria(): Cola & { filas: Map<string, FilaCola> } {
  const filas = new Map<string, FilaCola>()
  return {
    filas,
    async agregar(nuevas) {
      for (const f of nuevas) if (!filas.has(f.id)) filas.set(f.id, { ...f, intentos: 0, estado: 'pendiente', error: null })
    },
    async pendientes(destino, ahoraMs, limite) {
      return [...filas.values()].filter(f => f.destino === destino && f.estado === 'pendiente' && f.proximoMs <= ahoraMs).slice(0, limite).map(f => ({ ...f }))
    },
    async marcar(id, cambio) {
      const f = filas.get(id)
      if (f) filas.set(id, { ...f, ...cambio, intentos: cambio.intentos ?? f.intentos, proximoMs: cambio.proximoMs ?? f.proximoMs, error: cambio.error === undefined ? f.error : cambio.error })
    },
  }
}
