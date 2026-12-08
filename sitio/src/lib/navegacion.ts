// Navegación del panel sin librería: /admin/<sección>. El historial del navegador funciona (atrás y adelante).
import { useEffect, useState } from 'react'

export const SECCIONES = ['clientes', 'bajas', 'registros', 'casilla', 'integraciones', 'configuracion', 'actividad', 'servidor'] as const
export type Seccion = (typeof SECCIONES)[number]

/** El id que sigue a la sección (/admin/clientes/<id> → <id>), o null. */
export function idDeRuta(ruta: string): string | null {
  const id = ruta.replace(/^\/admin\/?/, '').split('/')[1] ?? ''
  return /^[0-9a-f-]{36}$/.test(id) ? id : null
}

/** La sección de una ruta (/admin/casilla → casilla); cualquier otra cosa, Clientes (la primera del menú). */
export function seccionDeRuta(ruta: string): Seccion | 'restablecer' {
  const parte = ruta.replace(/^\/admin\/?/, '').split('/')[0] ?? ''
  if (parte === 'restablecer') return 'restablecer'
  return (SECCIONES as readonly string[]).includes(parte) ? parte as Seccion : 'clientes'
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
