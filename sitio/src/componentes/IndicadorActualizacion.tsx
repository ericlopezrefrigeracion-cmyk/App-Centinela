// "Act. HH:MM" + "Actualizar" (ESTANDARES.md D6) y la carga común de las pantallas del panel (D12 y D13,
// lib/novedades.ts): con `temas`, la pantalla se actualiza apenas la API avisa que uno cambió (canal de novedades), al
// reconectar el canal, al volver a la pestaña y, de respaldo, cada 5 minutos; si el canal no conecta, o la pantalla no
// tiene temas, cada `cadaMs` como antes. Con la pestaña oculta no se pide nada, ni con un formulario a medio escribir
// (lib/formularioSinPisar.ts). Si falla, la hora anterior en ámbar. En el celular no va el botón: se tira la pantalla.
import { useCallback, useEffect, useRef, useState } from 'react'
import { horaActual } from '../lib/fecha'
import { hayFormularioSucio } from '../lib/formularioSinPisar'
import { recargaAutomatica } from '../lib/novedades'
import { useRecargaDePantalla } from './TirarParaActualizar'
import { Icono } from './iconos'

export function useActualizacion(cargar: () => Promise<unknown>, cadaMs = 60_000, temas?: readonly string[]) {
  const [hora, setHora] = useState<string | null>(null)
  const [fallo, setFallo] = useState(false)
  // La función más nueva (con los filtros de ahora), sin reiniciar el reloj ni la suscripción.
  const fn = useRef(cargar)
  fn.current = cargar
  const enCurso = useRef(false)
  const repetir = useRef(false)
  // Dos cargas nunca se pisan: si piden otra con una en curso (un aviso, el botón), se repite al terminar.
  const actualizar = useCallback(async () => {
    if (enCurso.current) { repetir.current = true; return }
    enCurso.current = true
    try {
      do {
        repetir.current = false
        try { await fn.current(); setHora(horaActual()); setFallo(false) } catch { setFallo(true) }
      } while (repetir.current)
    } finally { enCurso.current = false }
  }, [])
  useEffect(() => { void actualizar() }, [actualizar, cargar])
  // Los temas como texto: un arreglo escrito en el dibujo es otro en cada vuelta y reiniciaría la suscripción.
  const clave = temas?.join(',') ?? ''
  useEffect(() => recargaAutomatica({
    temas: clave ? clave.split(',') : undefined, cadaMs, doc: document, sucio: hayFormularioSucio, recargar: actualizar,
  }), [actualizar, cadaMs, clave])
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
