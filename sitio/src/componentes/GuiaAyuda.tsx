// Ayuda contextual de cada pantalla del superadmin (ESTANDARES.md D8, como la GuiaAyuda de ClimaDesk): qué se hace ahí
// y qué hace cada botón. Va cerrada (un renglón con el ícono "i"): no tapa nada y se abre cuando hace falta, así que no
// necesita un "ocultar las ayudas" guardado en la cuenta. Toda pantalla nueva del panel lleva una.
import type { ReactNode } from 'react'
import { Icono } from './iconos'

/** Un botón o una acción de la pantalla y lo que hace. */
export interface AccionAyuda { boton: string; hace: ReactNode }

export function GuiaAyuda({ titulo, children, acciones = [] }: { titulo: string; children: ReactNode; acciones?: AccionAyuda[] }) {
  return (
    <details className="ayuda">
      <summary><Icono nombre="info" /> {titulo}</summary>
      <div className="ayuda-cuerpo">
        {children}
        {acciones.length > 0 && (
          <dl className="ayuda-acciones">
            {acciones.map(a => (
              <div key={a.boton}><dt>{a.boton}</dt><dd>{a.hace}</dd></div>
            ))}
          </dl>
        )}
      </div>
    </details>
  )
}
