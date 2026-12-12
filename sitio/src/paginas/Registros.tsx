// Registros: quienes se registraron desde la landing (/martin) o desde /registro de la app. La cuenta ya la creó la API
// de Telemet; acá se ve por qué red llegaron, si confirmaron el email, y se siguen (atendido y notas). Las pruebas se
// marcan "de prueba" (no cuentan en ningún lado) y se pueden borrar.
import { GuiaAyuda } from '../componentes/GuiaAyuda'
import { useCallback, useState } from 'react'
import { IndicadorActualizacion, useActualizacion } from '../componentes/IndicadorActualizacion'
import { Icono } from '../componentes/iconos'
import { api } from '../lib/api'
import { fechaHora } from '../lib/fecha'

interface Registro {
  id: string; mail: string; nombre: string; apellido: string; telefono: string | null; estado: 'pendiente' | 'confirmado'; red: string
  campana: string | null; medio: string | null; landing: string | null; creadoEn: string; confirmadoEn: string | null; atendidoEn: string | null; notas: string | null; prueba: boolean
}
const FILTROS = [['sin_atender', 'Sin atender'], ['confirmados', 'Confirmados'], ['pendientes', 'Sin confirmar el email'], ['todos', 'Todos'], ['prueba', 'De prueba']] as const

export function Registros({ alCambiar }: { alCambiar: () => void }) {
  const [filtro, setFiltro] = useState<(typeof FILTROS)[number][0]>('sin_atender')
  const [lista, setLista] = useState<Registro[]>([])
  const [editando, setEditando] = useState<Registro | null>(null)
  const [error, setError] = useState('')
  const cargar = useCallback(async () => { setLista((await api<{ registros: Registro[] }>(`/admin/registros?filtro=${filtro}`)).registros) }, [filtro])
  const act = useActualizacion(cargar, 60_000, ['registros'])

  async function guardar(r: Registro, cambios: { notas?: string | null; atendido?: boolean; prueba?: boolean }) {
    setError('')
    try {
      await api(`/admin/registros/${r.id}`, { metodo: 'PATCH', cuerpo: cambios })
      setEditando(null); await act.actualizar(); alCambiar()
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo guardar') }
  }
  async function borrar(r: Registro) {
    if (!window.confirm(`¿Borrar el registro de ${r.nombre} ${r.apellido}? La cuenta en la app de clientes no se borra.`)) return
    try { await api(`/admin/registros/${r.id}`, { metodo: 'DELETE' }); await act.actualizar(); alCambiar() } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo borrar') }
  }

  return (
    <>
      <div className="encabezado">
        <div><h1>Registros</h1><p className="sub">Los que crearon su cuenta desde la landing o la app. Seguilos para que tengan su equipo.</p></div>
        <IndicadorActualizacion {...act} />
      </div>
      <GuiaAyuda titulo="Qué se hace en Registros" acciones={[
        { boton: 'Filtros', hace: 'Sin atender, confirmados (verificaron el email), sin confirmar, todos o los de prueba.' },
        { boton: 'Editar', hace: 'Anotás notas del seguimiento y lo marcás atendido o de prueba (los de prueba no cuentan en ningún lado).' },
        { boton: 'Borrar (tacho)', hace: 'Borra el registro de acá; la cuenta en la app de clientes no se borra.' },
      ]}>
        <p>Cada persona que creó su cuenta desde la landing o la app, con la red por la que llegó y si confirmó el email. Sirve para seguirlos hasta que tengan su equipo. El contador del menú muestra los sin atender.</p>
      </GuiaAyuda>
      {error && <p className="aviso aviso-error" role="alert">{error}</p>}
      <div className="filtros" role="group" aria-label="Filtro">
        {FILTROS.map(([id, texto]) => <button key={id} type="button" className="filtro" aria-pressed={filtro === id} onClick={() => setFiltro(id)}>{texto}</button>)}
      </div>
      <div className="tarjeta desplazable-x">
        {lista.length === 0 ? <p className="sub">No hay registros con este filtro.</p> : (
          <table className="tabla">
            <thead><tr><th>Persona</th><th>Red</th><th>Email confirmado</th><th>Seguimiento</th><th><span className="sub">Acciones</span></th></tr></thead>
            <tbody>
              {lista.map(r => (
                <tr key={r.id}>
                  <td><strong>{r.nombre} {r.apellido}</strong><br /><a href={`mailto:${r.mail}`}>{r.mail}</a>{r.telefono && <><br /><span className="sub">{r.telefono}</span></>}<br /><span className="sub chico">Llegó {fechaHora(r.creadoEn)}</span></td>
                  <td>{r.red}{r.campana && <><br /><span className="sub chico">campaña {r.campana}</span></>}</td>
                  <td>{r.estado === 'confirmado' ? <span className="etiqueta e-ok">Sí · {fechaHora(r.confirmadoEn)}</span> : <span className="etiqueta e-falta">Todavía no</span>}</td>
                  <td>{r.atendidoEn ? <span className="etiqueta e-ok">Atendido</span> : <span className="etiqueta e-sin_uso">Sin atender</span>}{r.prueba && <> <span className="etiqueta e-falta">De prueba</span></>}{r.notas && <p className="sub chico" style={{ marginTop: 6 }}>{r.notas}</p>}</td>
                  <td>
                    <div className="fila">
                      <button type="button" className="boton" onClick={() => setEditando(r)}><Icono nombre="lapiz" /> Editar</button>
                      <button type="button" className="boton boton-icono boton-peligro" aria-label={`Borrar el registro de ${r.nombre}`} onClick={() => void borrar(r)}><Icono nombre="basura" /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {editando && <EditarRegistro r={editando} alCerrar={() => setEditando(null)} alGuardar={c => void guardar(editando, c)} />}
    </>
  )
}

function EditarRegistro({ r, alCerrar, alGuardar }: { r: Registro; alCerrar: () => void; alGuardar: (c: { notas: string | null; atendido: boolean; prueba: boolean }) => void }) {
  const [notas, setNotas] = useState(r.notas ?? '')
  const [atendido, setAtendido] = useState(!!r.atendidoEn)
  const [prueba, setPrueba] = useState(r.prueba)
  return (
    <div className="tarjeta" role="dialog" aria-modal="false" aria-labelledby="t-editar">
      <h2 id="t-editar">Editar el registro de {r.nombre} {r.apellido}</h2>
      <label htmlFor="notas">Notas</label>
      <textarea id="notas" value={notas} onChange={e => setNotas(e.target.value)} maxLength={2000} />
      <label className="check"><input type="checkbox" checked={atendido} onChange={e => setAtendido(e.target.checked)} /> Ya lo atendí</label>
      <label className="check"><input type="checkbox" checked={prueba} onChange={e => setPrueba(e.target.checked)} /> Es una cuenta de prueba (no cuenta en ningún lado)</label>
      <div className="fila" style={{ marginTop: 10 }}>
        <button type="button" className="boton boton-principal" onClick={() => alGuardar({ notas: notas.trim() || null, atendido, prueba })}>Guardar</button>
        <button type="button" className="boton" onClick={alCerrar}>Cancelar</button>
      </div>
    </div>
  )
}
