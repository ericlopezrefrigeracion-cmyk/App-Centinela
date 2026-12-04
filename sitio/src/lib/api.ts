// Pedidos a la API propia (/api, mismo dominio, cookies httpOnly). Si el acceso venció, renueva una vez y repite.
export class ErrorApi extends Error {
  constructor(public estado: number, mensaje: string, public codigo?: string) { super(mensaje) }
}

let renovando: Promise<boolean> | null = null
async function renovar(): Promise<boolean> {
  renovando ??= fetch('/api/auth/renovar', { method: 'POST' }).then(r => r.ok).catch(() => false).finally(() => { renovando = null })
  return renovando
}

export async function api<T>(ruta: string, o: { metodo?: string; cuerpo?: unknown; reintento?: boolean } = {}): Promise<T> {
  const r = await fetch(`/api${ruta}`, {
    method: o.metodo ?? 'GET',
    headers: o.cuerpo !== undefined ? { 'Content-Type': 'application/json' } : {},
    ...(o.cuerpo !== undefined ? { body: JSON.stringify(o.cuerpo) } : {}),
  })
  if (r.status === 401 && o.reintento !== false && !ruta.startsWith('/auth/') && await renovar()) return api<T>(ruta, { ...o, reintento: false })
  const datos = await r.json().catch(() => ({})) as { error?: string; codigo?: string }
  if (!r.ok) throw new ErrorApi(r.status, datos.error ?? 'No se pudo completar. Probá de nuevo.', datos.codigo)
  return datos as T
}
