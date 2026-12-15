// Bitácora (ESTANDARES.md D2, nombre y forma de Al toque y Ticketya): ingresos, salidas, intentos fallidos y cada cambio
// del superadmin, inmutable, con filtros (fechas, qué y texto) y "Ver más" de a 100. Abajo, restablecer el Google
// Authenticator (D1): para cambiar de celular o si otro superadmin perdió el suyo.
import { GuiaAyuda } from '../componentes/GuiaAyuda'
import { useCallback, useState } from 'react'
import { IndicadorActualizacion, useActualizacion } from '../componentes/IndicadorActualizacion'
import { api } from '../lib/api'
import { fechaHora } from '../lib/fecha'

export interface FilaBitacora { id: string; en: string; accion: string; usuario: string | null; entidad: string | null; entidadId: string | null; detalle: unknown; ip: string | null }
interface Respuesta { filas: FilaBitacora[]; siguiente: number | null; acciones: { accion: string; cantidad: number }[]; retencionDias: number }
export interface Filtros { desde: string; hasta: string; accion: string; buscar: string }
const VACIOS: Filtros = { desde: '', hasta: '', accion: '', buscar: '' }

/** Nombres en criollo de las acciones más comunes (las demás se muestran tal cual). */
export const NOMBRES_ACCION: Record<string, string> = {
  ingreso: 'Ingresó', ingreso_fallido: 'Intento fallido (contraseña)', '2fa_fallido': 'Intento fallido (código del autenticador)',
  alta_2fa: 'Dio de alta el autenticador', salida: 'Salió', cambio_contrasena: 'Cambió la contraseña', recuperacion_pedida: 'Pidió recuperar la contraseña',
  autenticador_restablecido: 'Autenticador restablecido', autenticador_restablecer_fallido: 'Intento de restablecer el autenticador (contraseña incorrecta)',
  tema_cambiado: 'Cambió el tema', ayudas_cambiadas: 'Mostró u ocultó las ayudas', configuracion_editada: 'Cambió los parámetros',
  integracion_cargada: 'Cargó una clave de Integraciones', facturacion_csr_generado: 'Generó el pedido de certificado de ARCA',
  facturacion_certificado_cargado: 'Cargó el certificado de ARCA', facturacion_datos: 'Guardó los datos del emisor (ARCA)',
  // Alertas de los equipos por WhatsApp y email (15/12/2026).
  telemet_aviso_desconocido: 'Aviso de Telemet de un tipo desconocido', telemet_alerta_desconocida: 'Alerta de Telemet de un tipo desconocido',
  telemet_cuenta_desconocida: 'Alerta de una cuenta que todavía no abrió Centinela', aviso_bloqueado: 'Alerta bloqueada (equipo no vigente)',
  whatsapp_sin_canal: 'WhatsApp sin canal (plantilla sin aprobar o Twilio sin cargar)', whatsapp_error: 'Twilio rechazó un WhatsApp',
  whatsapp_limite: 'WhatsApp frenado por el tope diario', whatsapp_no_entregado: 'Un WhatsApp no se entregó', whatsapp_recibido: 'Respondieron al WhatsApp',
  whatsapp_baja: 'Pidieron la baja del WhatsApp', whatsapp_plantilla: 'Cambió el estado de una plantilla de WhatsApp',
  whatsapp_webhook_configurado: 'Se apuntaron las respuestas del WhatsApp a Centinela', whatsapp_equipo_cargado: 'El cliente cargó el WhatsApp de un equipo',
  whatsapp_equipo_quitado: 'El cliente quitó el WhatsApp de un equipo', whatsapp_reintentado: 'Reintentó la configuración de WhatsApp',
}
const FALLIDOS = new Set(['ingreso_fallido', '2fa_fallido', 'autenticador_restablecer_fallido'])

/** La consulta de GET /admin/bitacora, sin los filtros vacíos. */
export function consultaBitacora(f: Filtros, antesDe?: number | null): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(f)) if (v.trim()) p.set(k, v.trim())
  if (antesDe) p.set('antesDe', String(antesDe))
  const q = p.toString()
  return `/admin/bitacora${q ? `?${q}` : ''}`
}

/** El detalle en una línea ("motivo: contrasena · puntoVenta: 7"). */
export function detalleTexto(d: unknown): string {
  if (d === null || d === undefined) return ''
  if (typeof d !== 'object') return String(d)
  return Object.entries(d as Record<string, unknown>).map(([k, v]) => `${k}: ${typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v)}`).join(' · ')
}

export function Bitacora() {
  const [filtros, setFiltros] = useState<Filtros>(VACIOS)
  const [aplicados, setAplicados] = useState<Filtros>(VACIOS)
  const [datos, setDatos] = useState<Respuesta | null>(null)
  const [mas, setMas] = useState<FilaBitacora[]>([])
  const [siguiente, setSiguiente] = useState<number | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const cargar = useCallback(async () => {
    try { setDatos(await api<Respuesta>(consultaBitacora(aplicados))); setError(null) } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo cargar'); throw e }
  }, [aplicados])
  const act = useActualizacion(cargar, 60_000, ['bitacora'])
  const aplicar = (f: Filtros) => { setAplicados(f); setMas([]); setSiguiente(undefined) }
  const filas = [...(datos?.filas ?? []), ...mas]
  const proxima = siguiente === undefined ? datos?.siguiente ?? null : siguiente

  async function verMas() {
    if (!proxima) return
    const r = await api<Respuesta>(consultaBitacora(aplicados, proxima))
    setMas([...mas, ...r.filas]); setSiguiente(r.siguiente)
  }

  return (
    <>
      <div className="encabezado">
        <div><h1>Bitácora</h1><p className="sub">Todo lo que pasa en el superadmin. No se puede modificar ni borrar.</p></div>
        <IndicadorActualizacion {...act} />
      </div>
      <GuiaAyuda titulo="Qué se ve en la Bitácora" acciones={[
        { boton: 'Filtrar / Limpiar', hace: 'Muestra solo lo de esas fechas, ese tipo de evento o lo que contenga el texto (en el detalle, la IP o el email). Limpiar vuelve a todo.' },
        { boton: 'Ver más', hace: 'Trae los 100 anteriores.' },
        { boton: 'Restablecer', hace: 'Borra el Google Authenticator y la contraseña de un superadmin y cierra sus sesiones: vuelve a entrar con "Olvidé mi contraseña" y escanea un QR nuevo. Pide tu contraseña y queda acá.' },
      ]}>
        <p>Ingresos, salidas, intentos fallidos (en rojo) y cada cambio, con quién, cuándo, sobre qué y desde qué IP. Nadie la puede modificar; lo más viejo que la retención (Parámetros → Bitácora, nunca menos de 365 días) se borra solo una vez por día.</p>
      </GuiaAyuda>
      {error && <p className="aviso aviso-error" role="alert">{error}</p>}
      <section className="tarjeta" aria-label="Filtros">
        <div className="grilla-campos">
          <div><label htmlFor="b-desde">Desde</label><input id="b-desde" type="date" value={filtros.desde} onChange={e => setFiltros({ ...filtros, desde: e.target.value })} /></div>
          <div><label htmlFor="b-hasta">Hasta</label><input id="b-hasta" type="date" value={filtros.hasta} onChange={e => setFiltros({ ...filtros, hasta: e.target.value })} /></div>
          <div><label htmlFor="b-accion">Qué</label>
            <select id="b-accion" value={filtros.accion} onChange={e => setFiltros({ ...filtros, accion: e.target.value })}>
              <option value="">Todo</option>
              <option value="accesos">Ingresos, salidas e intentos fallidos</option>
              {(datos?.acciones ?? []).map(a => <option key={a.accion} value={a.accion}>{NOMBRES_ACCION[a.accion] ?? a.accion} ({a.cantidad})</option>)}
            </select></div>
          <div><label htmlFor="b-buscar">Texto (detalle, IP o email)</label><input id="b-buscar" value={filtros.buscar} onChange={e => setFiltros({ ...filtros, buscar: e.target.value })} /></div>
        </div>
        <div className="fila" style={{ marginTop: 10 }}>
          <button type="button" className="boton boton-principal" onClick={() => aplicar(filtros)}>Filtrar</button>
          <button type="button" className="boton" onClick={() => { setFiltros(VACIOS); aplicar(VACIOS) }}>Limpiar</button>
        </div>
      </section>
      <section className="tarjeta">
        {datos && <p className="sub chico">Se guarda {datos.retencionDias} días (Parámetros → Bitácora).</p>}
        <div className="desplazable-x">
          <table className="tabla">
            <thead><tr><th>Cuándo</th><th>Qué</th><th>Quién</th><th>Sobre</th><th>Detalle</th><th>IP</th></tr></thead>
            <tbody>
              {filas.map(f => (
                <tr key={f.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{fechaHora(f.en)}</td>
                  <td className={FALLIDOS.has(f.accion) ? 'texto-error' : undefined}><strong>{NOMBRES_ACCION[f.accion] ?? f.accion}</strong></td>
                  <td className="chico">{f.usuario ?? '—'}</td>
                  <td className="chico">{f.entidad ?? '—'}</td>
                  <td className="chico sub" style={{ overflowWrap: 'anywhere' }}>{detalleTexto(f.detalle) || '—'}</td>
                  <td className="chico sub">{f.ip ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {datos && filas.length === 0 && <p className="sub">No hay nada con esos filtros.</p>}
        {proxima && <button type="button" className="boton" style={{ marginTop: 10 }} onClick={() => void verMas().catch(e => setError(e instanceof Error ? e.message : 'No se pudo'))}>Ver más</button>}
      </section>
      <RestablecerAutenticador />
    </>
  )
}

/** D1: restablecer el Google Authenticator (el propio o el de otro superadmin), con la contraseña de quien lo pide. */
function RestablecerAutenticador() {
  const [d, setD] = useState({ email: '', contrasena: '' })
  const [ocupado, setOcupado] = useState(false)
  const [estado, setEstado] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null)
  async function restablecer() {
    const quien = d.email.trim() || 'tu usuario'
    if (!window.confirm(`¿Restablecer el autenticador de ${quien}? Se borran su autenticador y su contraseña y se cierran todas sus sesiones.`)) return
    setOcupado(true); setEstado(null)
    try {
      const r = await api<{ propio: boolean }>('/admin/autenticador/restablecer', { metodo: 'POST', cuerpo: { email: d.email.trim(), contrasena: d.contrasena } })
      setD({ email: '', contrasena: '' })
      if (r.propio) { window.location.assign('/admin/'); return }
      setEstado({ tipo: 'ok', texto: 'Listo. Para volver a entrar: "Olvidé mi contraseña" con ese email, una contraseña nueva y el QR nuevo.' })
    } catch (e) {
      setEstado({ tipo: 'error', texto: e instanceof Error ? e.message : 'No se pudo' })
    } finally { setOcupado(false) }
  }
  return (
    <section className="tarjeta" aria-labelledby="t-autenticador">
      <h2 id="t-autenticador">Restablecer el Google Authenticator</h2>
      <p className="sub">Para cambiar de celular o si un superadmin perdió el suyo: se borran su autenticador y su contraseña y se cierran sus sesiones. Vuelve a entrar con "Olvidé mi contraseña" (prueba que tiene el email) y escanea un QR nuevo. Vacío el email, el tuyo (te saca del panel). Sin acceso al panel, por consola en el servidor: <code>cd /opt/centinela && docker compose run --rm --no-deps api node dist/restablecerAutenticador.js EMAIL</code>.</p>
      <div className="grilla-campos">
        <div><label htmlFor="r-email">Email del superadmin (vacío: el tuyo)</label><input id="r-email" type="email" autoComplete="off" value={d.email} onChange={e => setD({ ...d, email: e.target.value })} /></div>
        <div><label htmlFor="r-contrasena">Tu contraseña</label><input id="r-contrasena" type="password" autoComplete="current-password" value={d.contrasena} onChange={e => setD({ ...d, contrasena: e.target.value })} /></div>
      </div>
      <button type="button" className="boton boton-peligro" style={{ marginTop: 10 }} disabled={ocupado || !d.contrasena} onClick={() => void restablecer()}>{ocupado ? 'Restableciendo…' : 'Restablecer'}</button>
      {estado && <p className={`aviso aviso-${estado.tipo}`} role="status" style={{ marginTop: 10 }}>{estado.texto}</p>}
    </section>
  )
}
