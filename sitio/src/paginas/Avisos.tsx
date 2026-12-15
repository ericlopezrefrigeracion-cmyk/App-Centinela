// Avisos (15/12/2026): las alertas de los equipos que manda Telemet (avisos firmados) y qué salió por email y WhatsApp,
// por equipo; cada WhatsApp con su estado (lo avisa Twilio) y lo que los clientes responden al número de Centinela
// (sin bot: se lee acá). Todo se hace solo: esta pantalla es para mirar.
import { GuiaAyuda } from '../componentes/GuiaAyuda'
import { useCallback, useState } from 'react'
import { IndicadorActualizacion, useActualizacion } from '../componentes/IndicadorActualizacion'
import { api } from '../lib/api'
import { fechaHora } from '../lib/fecha'

interface Evento {
  id: string; tipo: string; tipoAlerta: string | null; equipoId: string | null; nombreEquipo: string | null; ocurrido: string; recibido: string
  estado: 'recibido' | 'procesando' | 'procesado' | 'ignorado' | 'error'; resultado: { email?: string; whatsapp?: string; motivo?: string; destinatarios?: number; cuentaConocida?: boolean } | null
}
interface Envio { id: string; equipoId: string | null; telefono: string; plantilla: string; estado: string; error: string | null; fecha: string }
interface Recibido { id: string; de: string; perfil: string | null; texto: string | null; adjuntos: number; fecha: string }
interface Datos { eventos: Evento[]; envios: Envio[]; recibidos: Recibido[]; numeros: number; plantillasAprobadas: number; plantillasTotal: number }

export const NOMBRE_ALERTA: Record<string, string> = {
  temperatura_alta: 'Temperatura alta', temperatura_baja: 'Temperatura baja', temperatura_critica: 'Temperatura crítica',
  normalizada: 'Temperatura normalizada', sin_conexion: 'Sin conexión', reconectado: 'Reconectado',
  sensor_sin_lectura: 'Sensor sin lectura', sensor_normalizado: 'Sensor normalizado', confirmacion: 'Confirmación del número',
}
/** Qué pasó con cada canal, en palabras y con su color. */
export const RESULTADO: Record<string, [string, string]> = {
  enviado: ['Salió', 'e-ok'], bloqueado: ['Bloqueado (equipo no vigente)', 'e-sin_uso'], sin_canal: ['Sin canal (plantilla sin aprobar o Twilio sin cargar)', 'e-falta'],
  sin_destino: ['Sin destinatario', 'e-sin_uso'], error: ['Con error', 'e-error'], limite: ['Tope diario de WhatsApp', 'e-falta'],
  sin_numero: ['Sin número cargado', 'e-sin_uso'], aviso_viejo: ['No: llegó con más de 30 minutos', 'e-sin_uso'],
}
const MOTIVO: Record<string, string> = {
  tipo_desconocido: 'Tipo de aviso que Centinela todavía no conoce', tipo_alerta_desconocido: 'Tipo de alerta que Centinela todavía no conoce',
  episodio_cerrado: 'Ya había llegado el aviso de que se normalizó: no se mandó',
}
/** Estados de Twilio de cada mensaje. */
const ESTADO_WA: Record<string, [string, string]> = {
  queued: ['En cola', 'e-sin_uso'], accepted: ['Aceptado', 'e-sin_uso'], sending: ['Enviando', 'e-sin_uso'], sent: ['Enviado', 'e-ok'],
  delivered: ['Entregado', 'e-ok'], read: ['Leído', 'e-ok'], failed: ['Falló', 'e-error'], undelivered: ['No entregado', 'e-error'],
  error: ['Twilio lo rechazó', 'e-error'], sin_canal: ['Sin canal', 'e-falta'], limite: ['Tope diario', 'e-falta'],
}
const etiqueta = (mapa: Record<string, [string, string]>, valor: string | undefined) => {
  if (!valor) return <span className="sub">—</span>
  const [texto, clase] = mapa[valor] ?? [valor, 'e-sin_uso']
  return <span className={`etiqueta ${clase}`}>{texto}</span>
}

export function Avisos() {
  const [filtro, setFiltro] = useState('')
  const [aplicado, setAplicado] = useState('')
  const [d, setD] = useState<Datos | null>(null)
  const cargar = useCallback(async () => {
    setD(await api<Datos>(`/admin/avisos${aplicado ? `?equipo=${encodeURIComponent(aplicado)}` : ''}`))
  }, [aplicado])
  const act = useActualizacion(cargar, 60_000, ['avisos'])

  return (
    <>
      <div className="encabezado">
        <div><h1>Avisos</h1><p className="sub">Las alertas de los equipos que manda Telemet y qué salió por email y por WhatsApp.</p></div>
        <IndicadorActualizacion {...act} />
      </div>
      <GuiaAyuda titulo="Qué se ve en Avisos" acciones={[
        { boton: 'Filtrar', hace: 'Muestra solo lo de un equipo (su id de Telemet o parte de su nombre). Limpiar vuelve a todo.' },
      ]}>
        <p>Cada alerta de un equipo (temperatura, conexión, sensor) llega de Telemet como un aviso firmado y sale sola: por email a todos los destinatarios que manda Telemet y por WhatsApp al número que el propietario cargó en el detalle del equipo. Un equipo no vigente (vencido, de baja o con la cuenta suspendida) no avisa por ningún canal.</p>
        <p>Si un aviso llega con más de 30 minutos de atraso sale solo por email; si ya llegó el de "se normalizó", la alerta de ese mismo episodio no se manda. Mientras Meta no apruebe las plantillas de WhatsApp (Integraciones), el WhatsApp queda "sin canal" y el email sale igual.</p>
        <p>Abajo, cada WhatsApp con su estado (entregado, leído, no entregado con el código de Meta) y lo que los clientes responden al número: no hay bot, se lee acá. Si alguien responde BAJA, su número se borra solo y se le confirma.</p>
      </GuiaAyuda>
      {d && <p className="sub">{d.numeros} {d.numeros === 1 ? 'equipo con número' : 'equipos con número'} de WhatsApp · plantillas aprobadas: {d.plantillasAprobadas} de {d.plantillasTotal}</p>}
      <section className="tarjeta" aria-label="Filtro">
        <label htmlFor="a-equipo">Equipo (id de Telemet o nombre)</label>
        <div className="fila">
          <input id="a-equipo" value={filtro} onChange={e => setFiltro(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') setAplicado(filtro.trim()) }} style={{ flex: '1 1 220px' }} />
          <button type="button" className="boton boton-principal" onClick={() => setAplicado(filtro.trim())}>Filtrar</button>
          {aplicado && <button type="button" className="boton" onClick={() => { setFiltro(''); setAplicado('') }}>Limpiar</button>}
        </div>
      </section>

      <section className="tarjeta desplazable-x" aria-labelledby="t-recibidos">
        <h2 id="t-recibidos">Avisos recibidos de Telemet</h2>
        {d && d.eventos.length === 0 ? <p className="sub">Todavía no llegó ningún aviso{aplicado ? ' de ese equipo' : ''}.</p> : (
          <table className="tabla">
            <thead><tr><th>Cuándo pasó</th><th>Equipo</th><th>Alerta</th><th>Email</th><th>WhatsApp</th></tr></thead>
            <tbody>{(d?.eventos ?? []).map(e => (
              <tr key={e.id}>
                <td style={{ whiteSpace: 'nowrap' }}>{fechaHora(e.ocurrido)}<p className="sub chico" style={{ margin: 0 }}>llegó {fechaHora(e.recibido)}</p></td>
                <td>{e.nombreEquipo ?? '—'}<p className="sub chico" style={{ margin: 0, overflowWrap: 'anywhere' }}>{e.equipoId ?? ''}</p></td>
                <td>
                  <strong>{e.tipo === 'alerta' ? (NOMBRE_ALERTA[e.tipoAlerta ?? ''] ?? e.tipoAlerta) : `Aviso "${e.tipo}"`}</strong>
                  {(e.estado === 'recibido' || e.estado === 'procesando') && <p className="sub chico" style={{ margin: 0 }}>Procesando…</p>}
                  {e.resultado?.motivo && <p className={`chico ${e.estado === 'error' ? 'texto-error' : 'sub'}`} style={{ margin: 0 }}>{MOTIVO[e.resultado.motivo] ?? e.resultado.motivo}</p>}
                  {e.resultado?.cuentaConocida === false && <p className="sub chico" style={{ margin: 0 }}>Cuenta que todavía no abrió Centinela</p>}
                </td>
                <td>{etiqueta(RESULTADO, e.resultado?.email)}{e.resultado?.destinatarios ? <p className="sub chico" style={{ margin: 0 }}>{e.resultado.destinatarios} {e.resultado.destinatarios === 1 ? 'destinatario' : 'destinatarios'}</p> : null}</td>
                <td>{etiqueta(RESULTADO, e.resultado?.whatsapp)}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>

      <section className="tarjeta desplazable-x" aria-labelledby="t-envios">
        <h2 id="t-envios">WhatsApp enviados</h2>
        {d && d.envios.length === 0 ? <p className="sub">Todavía no salió ningún WhatsApp.</p> : (
          <table className="tabla">
            <thead><tr><th>Cuándo</th><th>Equipo</th><th>Número</th><th>Qué</th><th>Estado</th></tr></thead>
            <tbody>{(d?.envios ?? []).map(e => (
              <tr key={e.id}>
                <td style={{ whiteSpace: 'nowrap' }}>{fechaHora(e.fecha)}</td>
                <td className="chico" style={{ overflowWrap: 'anywhere' }}>{e.equipoId ?? '—'}</td>
                <td>{e.telefono}</td>
                <td>{NOMBRE_ALERTA[e.plantilla] ?? e.plantilla}</td>
                <td>{etiqueta(ESTADO_WA, e.estado)}{e.error && <p className="chico texto-error" style={{ margin: 0 }}>{e.error}</p>}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>

      <section className="tarjeta desplazable-x" aria-labelledby="t-respuestas">
        <h2 id="t-respuestas">Respuestas al número de WhatsApp</h2>
        {d && d.recibidos.length === 0 ? <p className="sub">Nadie respondió todavía.</p> : (
          <table className="tabla">
            <thead><tr><th>Cuándo</th><th>De</th><th>Mensaje</th></tr></thead>
            <tbody>{(d?.recibidos ?? []).map(r => (
              <tr key={r.id}>
                <td style={{ whiteSpace: 'nowrap' }}>{fechaHora(r.fecha)}</td>
                <td>{r.perfil ? <>{r.perfil}<p className="sub chico" style={{ margin: 0 }}>{r.de}</p></> : r.de}</td>
                <td style={{ overflowWrap: 'anywhere' }}>{r.texto || <span className="sub">(sin texto)</span>}{r.adjuntos ? <p className="sub chico" style={{ margin: 0 }}>{r.adjuntos} {r.adjuntos === 1 ? 'adjunto' : 'adjuntos'} (se ven en Twilio)</p> : null}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
    </>
  )
}

/** Los números de WhatsApp de los equipos de un cliente, para su ficha (montado en Clientes). */
export function WhatsAppDelCliente({ clienteId }: { clienteId: string }) {
  const [d, setD] = useState<{ numeros: { equipoId: string; nombre: string | null; telefono: string; confirmacion: string; confirmacionEn: string | null }[]; envios: { equipoId: string | null; plantilla: string; estado: string; fecha: string }[] } | null>(null)
  const cargar = useCallback(async () => { setD(await api(`/admin/avisos/cliente/${clienteId}`)) }, [clienteId])
  useActualizacion(cargar, 60_000, ['avisos'])
  if (!d) return null
  return (
    <section className="tarjeta desplazable-x" aria-labelledby="t-whatsapp-cliente">
      <h2 id="t-whatsapp-cliente">WhatsApp de las alertas</h2>
      {d.numeros.length === 0 ? <p className="sub">No cargó ningún número (se carga desde el detalle de cada equipo en la app; solo el propietario).</p> : (
        <table className="tabla">
          <thead><tr><th>Equipo</th><th>Número</th><th>Confirmación</th></tr></thead>
          <tbody>{d.numeros.map(n => (
            <tr key={n.equipoId}>
              <td>{n.nombre ?? '—'}<p className="sub chico" style={{ margin: 0, overflowWrap: 'anywhere' }}>{n.equipoId}</p></td>
              <td>{n.telefono}</td>
              <td>{n.confirmacion === 'enviada' ? <span className="etiqueta e-ok">Enviada {fechaHora(n.confirmacionEn)}</span>
                : n.confirmacion === 'error' ? <span className="etiqueta e-error">No salió</span>
                  : <span className="etiqueta e-falta">Pendiente (espera la aprobación de Meta)</span>}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {d.envios.length > 0 && <p className="sub chico">Últimos WhatsApp: {d.envios.slice(0, 5).map(e => `${NOMBRE_ALERTA[e.plantilla] ?? e.plantilla} (${ESTADO_WA[e.estado]?.[0] ?? e.estado}, ${fechaHora(e.fecha)})`).join(' · ')}</p>}
    </section>
  )
}
