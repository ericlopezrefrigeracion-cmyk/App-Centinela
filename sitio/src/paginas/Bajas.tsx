// Bajas (ESTANDARES D10): los pedidos de baja y de arrepentimiento, que se procesan solos. Fecha, quién, qué pasó, el
// reintegro y si salió el email; los que quedaron con error, con el motivo en palabras y Reintentar. Sin cuentas de
// prueba.
import { GuiaAyuda } from '../componentes/GuiaAyuda'
import { useCallback, useState } from 'react'
import { IndicadorActualizacion, useActualizacion } from '../componentes/IndicadorActualizacion'
import { api } from '../lib/api'
import { fechaCalendario, fechaHora, pesos } from '../lib/fecha'
import { navegar } from '../lib/navegacion'

interface Baja {
  id: string; mail: string; clienteId: string | null; tipo: 'arrepentimiento' | 'baja'; motivo: string | null; comentario: string | null
  estado: 'por_confirmar' | 'pendiente' | 'procesando' | 'procesada' | 'error' | 'sin_cuenta' | 'descartada'; intentos: number; error: string | null
  // Un renglón por equipo (cada equipo es su propia suscripción desde el 15/12/2026).
  resultado: { equipos?: { equipo: string; accion: 'arrepentimiento' | 'baja'; devuelto: number; hasta: string | null; despachado: boolean }[] } | null
  emailEnviado: boolean; fecha: string; procesada: string | null
}
const ESTADO: Record<Baja['estado'], [string, string]> = {
  por_confirmar: ['Espera que confirme por email', 'e-sin_uso'], pendiente: ['Pendiente', 'e-falta'], procesando: ['Procesando', 'e-falta'],
  procesada: ['Hecha', 'e-ok'], error: ['Con error', 'e-error'], sin_cuenta: ['Sin cliente con ese email', 'e-sin_uso'], descartada: ['Descartada', 'e-sin_uso'],
}

export function Bajas({ alCambiar }: { alCambiar: () => void }) {
  const [lista, setLista] = useState<Baja[]>([])
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const cargar = useCallback(async () => { setLista((await api<{ bajas: Baja[] }>('/admin/bajas')).bajas) }, [])
  const act = useActualizacion(cargar, 60_000, ['bajas'])

  async function reintentar(b: Baja) {
    setOcupado(true); setMensaje(null)
    try {
      const r = await api<{ estado: string }>(`/admin/bajas/${b.id}/reintentar`, { metodo: 'POST' })
      setMensaje(r.estado === 'procesada' ? { tipo: 'ok', texto: 'Hecha.' } : { tipo: 'error', texto: 'Sigue con error: mirá el motivo.' })
      await cargar(); alCambiar()
    } catch (e) { setMensaje({ tipo: 'error', texto: e instanceof Error ? e.message : 'No se pudo' }) } finally { setOcupado(false) }
  }

  return (
    <>
      <div className="encabezado">
        <div><h1>Bajas</h1><p className="sub">Bajas y arrepentimientos: se hacen solos (cancelar la suscripción, devolver si corresponde y avisar por email).</p></div>
        <IndicadorActualizacion {...act} />
      </div>
      <GuiaAyuda titulo="Qué se hace en Bajas" acciones={[
        { boton: 'El mail del cliente', hace: 'Abre su ficha.' },
        { boton: 'Reintentar', hace: 'Aparece solo si algo falló (por ejemplo, el reintegro en Mercado Pago): vuelve a intentar con el motivo a la vista. La suscripción igual ya quedó cancelada.' },
      ]}>
        <p>Las bajas y arrepentimientos se hacen solos: se cancela la suscripción, se devuelve si corresponde y se le manda un email al cliente con lo que se hizo. Acá ves cada una, qué pasó, el reintegro y si salió el email. No hace falta tocar nada salvo que haya un error.</p>
      </GuiaAyuda>
      {mensaje && <p className={`aviso aviso-${mensaje.tipo}`} role="status">{mensaje.texto}</p>}
      <div className="tarjeta desplazable-x">
        {lista.length === 0 ? <p className="sub">Sin bajas.</p> : (
          <table className="tabla">
            <thead><tr><th>Fecha</th><th>Quién</th><th>Qué pasó</th><th>Reintegro</th><th>Email</th></tr></thead>
            <tbody>{lista.map(b => {
              const devuelto = b.resultado?.equipos?.reduce((s, p) => s + p.devuelto, 0) ?? 0
              return (
                <tr key={b.id}>
                  <td>{fechaHora(b.fecha)}</td>
                  <td>{b.clienteId ? <a href={`/admin/clientes/${b.clienteId}`} onClick={e => { e.preventDefault(); navegar(`/admin/clientes/${b.clienteId}`) }}>{b.mail}</a> : b.mail}</td>
                  <td>
                    <strong>{b.tipo === 'arrepentimiento' ? 'Arrepentimiento' : 'Baja'}</strong> <span className={`etiqueta ${ESTADO[b.estado][1]}`}>{ESTADO[b.estado][0]}</span>
                    {b.resultado?.equipos?.map((p, i) => <p key={i} className="sub chico" style={{ margin: '4px 0 0' }}>{p.equipo}: {p.accion === 'arrepentimiento' ? 'cancelado y devuelto' : `cancelado, sigue hasta el ${fechaCalendario(p.hasta)}`}{p.despachado ? ' · el equipo vuelve' : ''}</p>)}
                    {(b.motivo || b.comentario) && <p className="sub chico" style={{ margin: '4px 0 0' }}>{[b.motivo, b.comentario].filter(Boolean).join(' · ')}</p>}
                    {b.error && <p className="aviso aviso-error chico" style={{ margin: '6px 0 0' }}>{b.error} ({b.intentos} intentos) <button type="button" className="boton" disabled={ocupado} onClick={() => void reintentar(b)}>Reintentar</button></p>}
                  </td>
                  <td>{devuelto ? pesos(devuelto) : <span className="sub">No corresponde</span>}</td>
                  <td>{b.emailEnviado ? <span className="etiqueta e-ok">Salió</span> : <span className="etiqueta e-sin_uso">No</span>}</td>
                </tr>
              )
            })}</tbody>
          </table>
        )}
      </div>
    </>
  )
}
