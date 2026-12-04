// Tema del panel (ESTANDARES.md G1): Claro / Auto / Oscuro, guardado en la cuenta (PUT /api/auth/tema) y una copia en
// el navegador (tema-admin) que lee public/admin/tema-inicial.js antes de pintar. Sin data-theme manda el sistema.
export type Tema = 'claro' | 'auto' | 'oscuro'
const CLAVE = 'tema-admin'

/** Usuario → copia del navegador → Auto. */
export function resolverTema(delUsuario: string | null | undefined, copia: string | null | undefined): Tema {
  const ok = (t: unknown): t is Tema => t === 'claro' || t === 'auto' || t === 'oscuro'
  return ok(delUsuario) ? delUsuario : ok(copia) ? copia : 'auto'
}

export function leerCopia(): string | null {
  try { return localStorage.getItem(CLAVE) } catch { return null }
}

export function aplicarTema(t: Tema): void {
  try { localStorage.setItem(CLAVE, t) } catch { /* sin almacenamiento */ }
  const raiz = document.documentElement
  if (t === 'auto') { raiz.removeAttribute('data-theme'); raiz.style.colorScheme = '' } else {
    const a = t === 'oscuro' ? 'dark' : 'light'
    raiz.setAttribute('data-theme', a)
    raiz.style.colorScheme = a
  }
}
