// Aviso de versión nueva (ESTANDARES.md D7, el mismo criterio que la app de clientes): cada 5 minutos y al volver a la
// pestaña se fija si el index.html publicado de esta página apunta a otro archivo principal; si cambió, abajo aparece
// "Hay una versión nueva" con "Actualizar". En desarrollo (sin archivo con hash) no hace nada.
import { useEffect, useState } from 'react'
import { Icono } from './iconos'

const CADA_MS = 5 * 60 * 1000

/** El archivo principal de una página del sitio que nombra un index.html ("/recursos/admin-abc123.js"). */
export function archivoPrincipal(html: string, entrada: string): string | null {
  // Los archivos de entrada se llaman /recursos/<entrada>-<hash>.js (el hash puede tener guiones).
  for (const m of html.matchAll(/\/recursos\/([a-z]+)-[\w-]+\.js/g)) if (m[1] === entrada) return m[0]
  return null
}

/** `pagina`: dónde está publicado su index.html ("/admin/"); `entrada`: el nombre de su archivo ("admin"). */
export function AvisoVersion({ pagina, entrada, nombre }: { pagina: string; entrada: string; nombre: string }) {
  const [hayNueva, setHayNueva] = useState(false)

  useEffect(() => {
    const actual = archivoPrincipal(document.documentElement.innerHTML, entrada)
    if (!actual) return
    let cancelado = false
    const revisar = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const r = await fetch(pagina, { cache: 'no-store' })
        const publicado = archivoPrincipal(await r.text(), entrada)
        if (!cancelado && publicado && publicado !== actual) setHayNueva(true)
      } catch {
        // Sin conexión: se prueba en la próxima vuelta.
      }
    }
    const intervalo = setInterval(() => void revisar(), CADA_MS)
    document.addEventListener('visibilitychange', revisar)
    return () => { cancelado = true; clearInterval(intervalo); document.removeEventListener('visibilitychange', revisar) }
  }, [pagina, entrada])

  if (!hayNueva) return null
  return (
    <div className="aviso-version" role="status">
      <Icono nombre="actualizar" />
      <span>Hay una versión nueva de {nombre}.</span>
      <button type="button" className="boton boton-principal" onClick={() => window.location.reload()}>Actualizar</button>
    </div>
  )
}
