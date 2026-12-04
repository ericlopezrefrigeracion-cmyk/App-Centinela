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
