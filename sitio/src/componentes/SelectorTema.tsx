// Selector Claro / Auto / Oscuro (ESTANDARES.md G1): en el pie del menú lateral, como en los demás paneles. Se guarda en la cuenta y en el navegador.
import { api } from '../lib/api'
import { aplicarTema, type Tema } from '../lib/tema'
import { Icono } from './iconos'

const OPCIONES: { tema: Tema; texto: string; icono: 'sol' | 'monitor' | 'luna' }[] = [
  { tema: 'claro', texto: 'Claro', icono: 'sol' },
  { tema: 'auto', texto: 'Auto', icono: 'monitor' },
  { tema: 'oscuro', texto: 'Oscuro', icono: 'luna' },
]

/** `compacto`: el del pie del menú lateral (fondo oscuro, ocupa el ancho del menú). */
export function SelectorTema({ actual, alCambiar, compacto = false }: { actual: Tema; alCambiar: (t: Tema) => void; compacto?: boolean }) {
  async function elegir(t: Tema) {
    aplicarTema(t)
    alCambiar(t)
    await api('/auth/tema', { metodo: 'PUT', cuerpo: { tema: t } }).catch(() => {})
  }
  return (
    <div className={compacto ? 'segmentado segmentado-pie' : 'segmentado'} role="group" aria-label="Tema">
      {OPCIONES.map(o => (
        <button key={o.tema} type="button" aria-pressed={actual === o.tema} onClick={() => void elegir(o.tema)}>
          <Icono nombre={o.icono} /> {o.texto}
        </button>
      ))}
    </div>
  )
}
