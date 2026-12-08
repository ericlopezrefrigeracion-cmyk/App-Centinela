// Actividad (ESTANDARES.md D2): ingresos, salidas, intentos fallidos y cada cambio del superadmin. Inmutable.
import { GuiaAyuda } from '../componentes/GuiaAyuda'
import { useCallback, useState } from 'react'
import { IndicadorActualizacion, useActualizacion } from '../componentes/IndicadorActualizacion'
import { api } from '../lib/api'
import { fechaHora } from '../lib/fecha'

interface Fila { id: string; en: string; usuario: string | null; accion: string; entidad: string | null; entidadId: string | null; detalle: unknown; ip: string | null }

export function Actividad() {
  const [filas, setFilas] = useState<Fila[]>([])
  const [accion, setAccion] = useState('')
  const cargar = useCallback(async () => {
    setFilas((await api<{ filas: Fila[] }>(`/admin/actividad${accion ? `?accion=${encodeURIComponent(accion)}` : ''}`)).filas)
  }, [accion])
  const act = useActualizacion(cargar)
  const acciones = [...new Set(filas.map(f => f.accion))].sort()
  return (
    <>
      <div className="encabezado">
        <div><h1>Actividad</h1><p className="sub">Todo lo que pasa en el superadmin (no se puede modificar; se guarda 2 años, o lo que diga Configuración → Actividad).</p></div>
        <IndicadorActualizacion {...act} />
      </div>
      <GuiaAyuda titulo="Qué se ve en Actividad" acciones={[
        { boton: 'Filtrar por acción', hace: 'Muestra solo un tipo de evento (por ejemplo, ingresos o cambios de configuración).' },
        { boton: 'Actualizar', hace: 'Vuelve a pedir la lista (igual se actualiza sola cada minuto).' },
      ]}>
        <p>Todo lo que pasa en el superadmin: ingresos, salidas, intentos fallidos y cada cambio, con quién, cuándo, sobre qué y desde qué IP. No se puede modificar y se guarda 2 años (se cambia en Configuración → Actividad, nunca menos de uno).</p>
      </GuiaAyuda>
      <div className="tarjeta">
        <label htmlFor="accion">Filtrar por acción</label>
        <select id="accion" value={accion} onChange={e => setAccion(e.target.value)}>
          <option value="">Todas</option>
          {[...new Set([accion, ...acciones].filter(Boolean))].map(a => <option key={a} value={a}>{a}</option>)}
        </select>
      </div>
      <div className="tarjeta desplazable-x">
        <table className="tabla">
          <thead><tr><th>Cuándo</th><th>Acción</th><th>Sobre</th><th>Detalle</th><th>IP</th></tr></thead>
          <tbody>
            {filas.map(f => (
              <tr key={f.id}>
                <td>{fechaHora(f.en)}</td><td>{f.accion}</td><td>{f.entidad ?? '—'}</td>
                <td className="chico" style={{ overflowWrap: 'anywhere' }}>{f.detalle ? JSON.stringify(f.detalle) : '—'}</td><td className="chico">{f.ip ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
