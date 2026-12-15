// Navegación del panel sin librería: /admin/<sección>. El historial del navegador funciona (atrás y adelante).
// Las secciones llevan los nombres y el orden de los demás paneles (ESTANDARES D11): lo del negocio arriba y, al
// final, Correo, Parámetros, Integraciones, Bitácora y Servidor.
import { useEffect, useState } from 'react'

export const SECCIONES = ['clientes', 'bajas', 'avisos', 'registros', 'correo', 'parametros', 'integraciones', 'bitacora', 'servidor'] as const
export type Seccion = (typeof SECCIONES)[number]

/** Los nombres de antes (hasta el 10/12/2026): un enlace viejo o un favorito siguen llevando a la sección. */
export const ALIAS: Record<string, Seccion> = { casilla: 'correo', configuracion: 'parametros', actividad: 'bitacora' }

/** El id que sigue a la sección (/admin/clientes/<id> → <id>), o null. */
export function idDeRuta(ruta: string): string | null {
  const id = ruta.replace(/^\/admin\/?/, '').split('/')[1] ?? ''
  return /^[0-9a-f-]{36}$/.test(id) ? id : null
}

/** La sección de una ruta (/admin/correo → correo; /admin/casilla, la de antes, también); cualquier otra cosa, Clientes. */
export function seccionDeRuta(ruta: string): Seccion | 'restablecer' {
  const parte = ruta.replace(/^\/admin\/?/, '').split('/')[0] ?? ''
  if (parte === 'restablecer') return 'restablecer'
  if (ALIAS[parte]) return ALIAS[parte]
  return (SECCIONES as readonly string[]).includes(parte) ? parte as Seccion : 'clientes'
}

/** Si la ruta usa un nombre viejo, la misma con el nuevo (para corregir la barra de direcciones); si no, null. */
export function rutaCanonica(ruta: string): string | null {
  const m = /^\/admin\/([^/]+)(.*)$/.exec(ruta)
  const nuevo = m ? ALIAS[m[1]!] : undefined
  return m && nuevo ? `/admin/${nuevo}${m[2]}` : null
}

export function navegar(ruta: string): void {
  window.history.pushState(null, '', ruta)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

export function useRuta(): string {
  const [ruta, setRuta] = useState(window.location.pathname)
  useEffect(() => {
    const cambio = () => setRuta(window.location.pathname)
    window.addEventListener('popstate', cambio)
    return () => window.removeEventListener('popstate', cambio)
  }, [])
  return ruta
}
