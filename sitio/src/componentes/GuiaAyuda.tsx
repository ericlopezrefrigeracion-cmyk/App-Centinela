// Ayuda contextual de cada pantalla del superadmin (ESTANDARES.md D8, igual que la GuiaAyuda de ClimaDesk, Al toque y
// Ticketya): recuadro de información cerrado (un renglón con el ícono "i") que se abre con qué se hace en la pantalla
// y qué hace cada botón. La X de cualquiera oculta TODAS de una vez; se vuelven a mostrar con InterruptorAyudas (en
// Preferencias, arriba de Parámetros). La preferencia se guarda en la cuenta (PUT /api/auth/ayudas), así vale en todos los dispositivos. Toda
// pantalla nueva del panel lleva una (lo vigila sitio/test/servidor.test.tsx).
import { useSyncExternalStore, type ReactNode } from 'react'
import { Icono } from './iconos'

type Guardar = (mostrar: boolean) => Promise<unknown>
interface EstadoAyudas { mostrar: boolean; guardar: Guardar | null; aviso: string | null }

export const AVISO_NO_SE_OCULTARON = 'No se pudieron ocultar las ayudas. Revisá la conexión y probá de nuevo.'
export const AVISO_NO_SE_MOSTRARON = 'No se pudieron volver a mostrar las ayudas. Revisá la conexión y probá de nuevo.'

// Estado compartido por todos los recuadros de la pantalla (sin librería: useSyncExternalStore).
let estado: EstadoAyudas = { mostrar: true, guardar: null, aviso: null }
const oyentes = new Set<() => void>()
function fijar(nuevo: Partial<EstadoAyudas>) {
  estado = { ...estado, ...nuevo }
  oyentes.forEach(o => o())
}
const suscribir = (o: () => void) => { oyentes.add(o); return () => { oyentes.delete(o) } }
const leer = () => estado

/** Al entrar: la preferencia guardada en la cuenta y cómo guardarla. Sin sesión, `guardar` null: se ven siempre, sin X. */
export function cargarAyudas(mostrar: boolean, guardar: Guardar | null): void {
  fijar({ mostrar, guardar, aviso: null })
}

/** Optimista: cambia al instante y guarda; si falla, vuelve como estaba y avisa. */
export async function cambiarAyudas(mostrar: boolean): Promise<void> {
  const { guardar, mostrar: antes } = estado
  if (!guardar || mostrar === antes) return
  fijar({ mostrar, aviso: null })
  try {
    await guardar(mostrar)
  } catch {
    fijar({ mostrar: antes, aviso: mostrar ? AVISO_NO_SE_MOSTRARON : AVISO_NO_SE_OCULTARON })
  }
}

export function useAyudas(): EstadoAyudas {
  return useSyncExternalStore(suscribir, leer, leer)
}

/** Un botón o una acción de la pantalla y lo que hace. */
export interface AccionAyuda { boton: string; hace: ReactNode }

export function GuiaAyuda({ titulo, children, acciones = [] }: { titulo: string; children: ReactNode; acciones?: AccionAyuda[] }) {
  const { mostrar, guardar, aviso } = useAyudas()
  if (!mostrar) return null
  return (
    <div className="ayuda-marco">
      <details className={`ayuda${guardar ? ' ayuda-con-x' : ''}`}>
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
      {guardar && (
        <button type="button" className="ayuda-cerrar" aria-label="Ocultar las ayudas" title="Ocultar las ayudas de todas las pantallas (se vuelven a mostrar desde Preferencias, en Parámetros)" onClick={() => void cambiarAyudas(false)}>
          <Icono nombre="cerrar" />
        </button>
      )}
      {aviso && <p role="alert" className="aviso aviso-error chico">{aviso}</p>}
    </div>
  )
}

/** Interruptor para volver a mostrar (u ocultar) las ayudas de todas las pantallas: el renglón "Mostrar las ayudas" de Preferencias. */
export function InterruptorAyudas() {
  const { mostrar, guardar, aviso } = useAyudas()
  if (!guardar) return null
  return (
    <div>
      <button type="button" role="switch" aria-checked={mostrar} className="interruptor" onClick={() => void cambiarAyudas(!mostrar)}>
        <span>Mostrar las ayudas</span>
        <span aria-hidden="true" className="interruptor-pista"><span className="interruptor-bolita" /></span>
      </button>
      {aviso && !mostrar && <p role="alert" className="chico interruptor-aviso">{aviso}</p>}
    </div>
  )
}
