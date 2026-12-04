// Navegación del panel sin librería: /admin/<sección>. El historial del navegador funciona (atrás y adelante).
import { useEffect, useState } from 'react'

export const SECCIONES = ['registros', 'casilla', 'integraciones', 'configuracion', 'actividad'] as const
export type Seccion = (typeof SECCIONES)[number]

/** La sección de una ruta (/admin/casilla → casilla); cualquier otra cosa, registros. */
export function seccionDeRuta(ruta: string): Seccion | 'restablecer' {
  const parte = ruta.replace(/^\/admin\/?/, '').split('/')[0] ?? ''
  if (parte === 'restablecer') return 'restablecer'
  return (SECCIONES as readonly string[]).includes(parte) ? parte as Seccion : 'registros'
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
