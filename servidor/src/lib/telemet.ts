// Lo único que el servidor de Centinela le pregunta a la API de Telemet (de Carlos, documentada y la misma que usa la
// app): de quién es una sesión. Así un registro cuenta como resultado solo cuando la cuenta existe de verdad y confirmó
// su email (la API no deja iniciar sesión sin confirmar). El token se usa una vez y se descarta: nunca se guarda ni se
// loguea. Nada se crea ni se cambia en Telemet desde acá.
import { AppError } from './errores'

/** El email de la cuenta dueña de ese token de acceso, o null si Telemet no lo acepta. */
export async function mailDeSesionTelemet(f: typeof fetch, baseUrl: string, tokenAcceso: string): Promise<string | null> {
  let r: Response
  try {
    r = await f(`${baseUrl.replace(/\/$/, '')}/app/perfil`, { headers: { Authorization: `Bearer ${tokenAcceso}`, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) })
  } catch {
    throw new AppError(502, 'No pudimos comprobar la cuenta en este momento. Probá de nuevo en unos minutos.', 'telemet_sin_respuesta')
  }
  if (r.status === 401 || r.status === 403) return null
  if (!r.ok) throw new AppError(502, 'No pudimos comprobar la cuenta en este momento. Probá de nuevo en unos minutos.', 'telemet_error')
  const d = await r.json().catch(() => null) as { mail?: unknown } | null
  return typeof d?.mail === 'string' ? d.mail.trim().toLowerCase() : null
}

// ─── Lo comercial (08/12/2026) ───────────────────────────────────────────────────────────────────────────────
// Para saber de quién es el pedido de un equipo y si es un cliente que Telemet ya tenía, se le pregunta a Telemet lo
// mismo que pregunta la app con el token del cliente: GET /app/perfil y GET /app/equipos (solo lectura). El token se
// usa en el momento y se descarta: nunca se guarda ni se loguea. Nada se crea ni se cambia en Telemet desde acá.

export interface PerfilTelemet {
  mail: string
  nombre: string | null
  apellido: string | null
  telefono: string | null
  /** El id de la cuenta en Telemet, si el perfil lo trae (la llave común de docs/pedido-telemet.md). */
  id: string | null
  /** La fecha de alta de la cuenta, si el perfil la trae (ISO). */
  creadoEn: string | null
}

/** id: el UUID de Telemet. codigo: el de la etiqueta del equipo (8 hex, el chip), el que Eric carga como serie al despachar. */
export interface EquipoTelemet { id: string; nombre: string | null; rol?: string | null; codigo?: string | null }

const texto = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null)

async function pedirTelemet(f: typeof fetch, baseUrl: string, ruta: string, tokenAcceso: string): Promise<unknown | null> {
  let r: Response
  try {
    r = await f(`${baseUrl.replace(/\/$/, '')}${ruta}`, { headers: { Authorization: `Bearer ${tokenAcceso}`, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) })
  } catch {
    throw new AppError(502, 'No pudimos comprobar tu cuenta en este momento. Probá de nuevo en unos minutos.', 'telemet_sin_respuesta')
  }
  if (r.status === 401 || r.status === 403) return null
  if (!r.ok) throw new AppError(502, 'No pudimos comprobar tu cuenta en este momento. Probá de nuevo en unos minutos.', 'telemet_error')
  return r.json().catch(() => null)
}

/** El perfil de la cuenta dueña del token, o null si Telemet no lo acepta. Lee los nombres de campo que pueda traer. */
export async function perfilDeSesionTelemet(f: typeof fetch, baseUrl: string, tokenAcceso: string): Promise<PerfilTelemet | null> {
  const d = await pedirTelemet(f, baseUrl, '/app/perfil', tokenAcceso) as Record<string, unknown> | null
  const mail = texto(d?.mail ?? d?.email)?.toLowerCase()
  if (!d || !mail) return null
  return {
    mail, nombre: texto(d.nombre), apellido: texto(d.apellido), telefono: texto(d.telefono),
    id: texto(d.id ?? d.usuario_id ?? d.id_usuario),
    creadoEn: texto(d.creado_en ?? d.created_at ?? d.fecha_alta ?? d.fecha_registro),
  }
}

/** Los equipos de la cuenta (la misma lista que ve la app). [] si no tiene o si el formato no se entiende. */
export async function equiposDeSesionTelemet(f: typeof fetch, baseUrl: string, tokenAcceso: string): Promise<EquipoTelemet[] | null> {
  const d = await pedirTelemet(f, baseUrl, '/app/equipos', tokenAcceso)
  if (d === null) return null
  if (!Array.isArray(d)) return []
  return d.flatMap(x => {
    const e = (x && typeof x === 'object' && 'equipo' in x ? (x as { equipo: unknown }).equipo : x) as Record<string, unknown> | null
    const id = texto(e?.id)
    return id ? [{ id, nombre: texto(e?.nombre), rol: texto((x as Record<string, unknown> | null)?.rol), codigo: texto(e?.codigo) }] : []
  }).slice(0, 200)
}
