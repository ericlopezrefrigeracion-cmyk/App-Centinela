// Formulario que no se pisa mientras se escribe (ESTANDARES: una actualización nunca pisa un formulario que se está
// editando). Fuente única: Proyectos/plantillas/formulario-sin-pisar/. Se copia tal cual a cada proyecto.
//
// Las pantallas vuelven a pedir sus datos solas (cada tanto y al volver a la pestaña) y después de otras acciones de
// la misma pantalla: cada vez llega un objeto nuevo. Un formulario armado con esos datos tiene que seguirlos mientras
// nadie lo tocó y dejar de seguirlos desde el primer cambio hasta que se guarda o se cancela. Sin esto, el clásico
// `useEffect(() => setForm(datos), [datos])` devuelve el texto original en la mitad de la escritura.
//
//   const { form, setForm, sucio, guardado, descartar } = useFormulario(datosDelServidor)
//   - setForm: como el de useState; desde ahí el formulario queda "sucio" y lo que llegue del servidor no lo toca.
//   - guardado(): se guardó; queda lo escrito a la vista y vuelve a seguir lo que mande el servidor.
//   - descartar(): se canceló; vuelve a lo último que mandó el servidor.
//
// `datosDelServidor` tiene que ser el mismo objeto mientras no cambie (el de la carga, o un useMemo sobre él): un
// objeto armado en cada dibujo cuenta como datos nuevos en cada dibujo.
//
// Mientras haya un formulario sucio en la pantalla, las actualizaciones automáticas se saltean: quien las dispara
// (el reloj de la carga de datos de cada proyecto) pregunta antes `hayFormularioSucio()`. Así tampoco se mueve ni
// desaparece lo que se está editando. El botón "Actualizar" y las recargas después de guardar corren igual.
import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react'

let sucios = 0

/** Si hay algún formulario con cambios sin guardar en la pantalla (se consulta antes de una actualización automática). */
export function hayFormularioSucio(): boolean {
  return sucios > 0
}

export interface Formulario<T> {
  form: T
  /** Como el de useState (valor o función): marca el formulario como sucio. */
  setForm: (v: SetStateAction<T>) => void
  /** Hay cambios sin guardar. */
  sucio: boolean
  /** Se guardó: queda lo escrito y vuelve a seguir a los datos que lleguen. */
  guardado: () => void
  /** Se canceló: vuelve a los últimos datos que llegaron. */
  descartar: () => void
}

export function useFormulario<T>(origen: T): Formulario<T> {
  const [form, ponerForm] = useState<T>(origen)
  const [sucio, setSucio] = useState(false)
  // En una referencia además del estado: la llegada de datos se decide con el valor del momento, no con el del dibujo.
  const estaSucio = useRef(false)
  const ultimo = useRef(origen)
  ultimo.current = origen

  useEffect(() => { if (!estaSucio.current) ponerForm(origen) }, [origen])

  // Cuenta para saltear las actualizaciones automáticas; se descuenta al guardar, al cancelar y si el formulario sale
  // de la pantalla.
  useEffect(() => {
    if (!sucio) return
    sucios++
    return () => { sucios-- }
  }, [sucio])

  const marcar = useCallback((v: boolean) => { estaSucio.current = v; setSucio(v) }, [])
  const setForm = useCallback((v: SetStateAction<T>) => { marcar(true); ponerForm(v) }, [marcar])
  const guardado = useCallback(() => { marcar(false) }, [marcar])
  const descartar = useCallback(() => { marcar(false); ponerForm(ultimo.current) }, [marcar])

  return { form, setForm, sucio, guardado, descartar }
}
