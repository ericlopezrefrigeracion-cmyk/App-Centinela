// "Act. HH:MM" + "Actualizar" (ESTANDARES.md D6): refresco automático cada minuto y al volver a la pestaña; si falla,
// la hora anterior en ámbar. En el celular no va el botón: se tira la pantalla hacia abajo.
import { useCallback, useEffect, useState } from 'react'
import { horaActual } from '../lib/fecha'
import { useRecargaDePantalla } from './TirarParaActualizar'
import { Icono } from './iconos'

export function useActualizacion(cargar: () => Promise<unknown>, cadaMs = 60_000) {
  const [hora, setHora] = useState<string | null>(null)
  const [fallo, setFallo] = useState(false)
  const actualizar = useCallback(async () => {
    try { await cargar(); setHora(horaActual()); setFallo(false) } catch { setFallo(true) }
  }, [cargar])
  useEffect(() => {
    void actualizar()
    const t = setInterval(() => void actualizar(), cadaMs)
    const visible = () => { if (document.visibilityState === 'visible') void actualizar() }
    document.addEventListener('visibilitychange', visible)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', visible) }
  }, [actualizar, cadaMs])
  return { hora, fallo, actualizar }
}

export function IndicadorActualizacion({ hora, fallo, actualizar }: ReturnType<typeof useActualizacion>) {
  useRecargaDePantalla(actualizar)
  return (
    <div className="fila">
      <span className="sub chico" style={fallo ? { color: 'var(--ambar)' } : undefined}>{hora ? `Act. ${hora}` : ''}{fallo ? ' (sin conexión)' : ''}</span>
      <button type="button" className="boton tpa-oculto-celular" onClick={() => void actualizar()}><Icono nombre="actualizar" /> Actualizar</button>
    </div>
  )
}
