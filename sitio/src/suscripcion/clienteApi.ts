// Pedidos de la página de la suscripción a la API propia (/api/cliente) con el token de la app de clientes (el mismo
// dominio: la app lo guarda en el dispositivo con la clave de src/lib/almacenamiento.ts; un test verifica que sea la
// misma). El servidor lo comprueba con Telemet y nunca lo guarda.

/** La clave con que la app de la raíz guarda el token de la sesión (CLAVES.token de src/lib/almacenamiento.ts). */
export const CLAVE_TOKEN = 'centinela_token'

export class ErrorCliente extends Error {
  constructor(public estado: number, mensaje: string) { super(mensaje) }
}

export function tokenDeLaApp(): string | null {
  try { return localStorage.getItem(CLAVE_TOKEN) } catch { return null }
}

export async function pedirCliente<T>(ruta: string, o: { metodo?: string; cuerpo?: unknown; sinSesion?: boolean } = {}): Promise<T> {
  const token = o.sinSesion ? null : tokenDeLaApp()
  const r = await fetch(`/api/cliente${ruta}`, {
    method: o.metodo ?? 'GET', cache: 'no-store',
    headers: { ...(o.cuerpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(o.cuerpo !== undefined ? { body: JSON.stringify(o.cuerpo) } : {}),
  })
  const datos = await r.json().catch(() => ({})) as { error?: string }
  if (!r.ok) throw new ErrorCliente(r.status, datos.error ?? 'No se pudo completar. Probá de nuevo.')
  return datos as T
}
