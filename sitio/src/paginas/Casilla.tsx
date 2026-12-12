// Casilla (ESTANDARES.md D5, igual a la de Al toque): lo que llega a las direcciones del personaje (los códigos de
// Instagram, TikTok, YouTube, Facebook y Upload-Post) y lo que se responde. Selector de dirección con sin leer;
// se responde desde la dirección a la que llegó. El texto se muestra con React (nunca HTML del email), con enlaces.
import { GuiaAyuda } from '../componentes/GuiaAyuda'
import { useCallback, useState } from 'react'
import { IndicadorActualizacion, useActualizacion } from '../componentes/IndicadorActualizacion'
import { TextoConEnlaces } from '../componentes/TextoConEnlaces'
import { Icono } from '../componentes/iconos'
import { api } from '../lib/api'
import { fechaHora } from '../lib/fecha'

interface Hilo { id: string; con: string; asunto: string; ultimo: string; extracto: string; cantidad: number; sinLeer: number }
interface CodigoRecibido { id: string; servicio: string; codigo: string; casilla: string; asunto: string; llego: string }
interface Bandeja { direccion: string; conectada: boolean; codigos: CodigoRecibido[]; direcciones: { direccion: string; nombre: string; sinLeer: number }[]; sinLeer: number; archivados: number; hilos: Hilo[] }
interface Mensaje { id: string; direccion: 'entrante' | 'saliente'; de: string; para: string; asunto: string; texto: string; creadoEn: string; adjuntos: { id: string; nombre: string | null; tipo: string }[] }
interface Conversacion { casilla: string; con: string; asunto: string; archivado: boolean; mensajes: Mensaje[] }

export function Casilla({ alCambiar }: { alCambiar: () => void }) {
  const [direccion, setDireccion] = useState('')
  const [archivados, setArchivados] = useState(false)
  const [bandeja, setBandeja] = useState<Bandeja | null>(null)
  const [abierta, setAbierta] = useState<Conversacion | null>(null)
  const [abiertaId, setAbiertaId] = useState('')
  const [escribiendo, setEscribiendo] = useState(false)
  const [error, setError] = useState('')

  const cargar = useCallback(async () => {
    const q = new URLSearchParams({ ...(direccion ? { direccion } : {}), ...(archivados ? { archivados: '1' } : {}) })
    setBandeja(await api<Bandeja>(`/admin/casilla?${q}`))
  }, [direccion, archivados])
  const act = useActualizacion(cargar, 60_000, ['correo'])

  async function abrir(id: string) {
    setError(''); setEscribiendo(false); setAbiertaId(id)
    try { setAbierta(await api<Conversacion>(`/admin/casilla/${id}`)); alCambiar(); void cargar() } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo abrir') }
  }
  async function accion(ruta: string, metodo: string, cuerpo?: unknown) {
    setError('')
    try { await api(ruta, { metodo, cuerpo }); setAbierta(null); setAbiertaId(''); await cargar(); alCambiar() } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo') }
  }
  async function adjunto(mensajeId: string, id: string) {
    const v = window.open('', '_blank')
    try { const r = await api<{ url: string }>(`/admin/casilla/${mensajeId}/adjuntos/${id}`); if (v) v.location.href = r.url } catch (e) { v?.close(); setError(e instanceof Error ? e.message : 'No se pudo abrir el adjunto') }
  }

  const actual = bandeja?.direccion ?? ''
  return (
    <>
      <div className="encabezado">
        <div><h1>Correo</h1><p className="sub">Los emails de {actual || 'la casilla'}: acá llegan los códigos de las redes.</p></div>
        <IndicadorActualizacion {...act} />
      </div>
      <GuiaAyuda titulo="Qué se hace en Correo" acciones={[
        { boton: 'Direcciones y Archivados', hace: 'Cambian la bandeja: cada dirección de la casilla con sus sin leer, o lo archivado.' },
        { boton: 'Escribir', hace: 'Manda un email nuevo desde la dirección elegida.' },
        { boton: 'Responder', hace: 'Dentro de un email: contesta desde la dirección a la que llegó y queda en el mismo hilo.' },
        { boton: 'Marcar no leído / Archivar / Borrar', hace: 'Ordenan la bandeja; borrar no lo vuelve a traer la sincronización.' },
        { boton: 'Copiar / Ver email', hace: 'En los códigos de verificación de arriba: copia el código o abre el email de donde salió.' },
      ]}>
        <p>Los emails que llegan a las direcciones de la casilla (Parámetros) y los que se mandan desde acá. Los códigos de verificación de las redes quedan arriba de todo por unas horas y además te llegan por email. La casilla se conecta y se sincroniza sola con Resend.</p>
      </GuiaAyuda>
      {error && <p className="aviso aviso-error" role="alert">{error}</p>}
      {bandeja && !bandeja.conectada && <p className="aviso aviso-info">La casilla todavía no está conectada: se conecta sola cuando se guarda la API key de Resend en Integraciones (y se reintenta cada hora).</p>}
      {bandeja && bandeja.codigos.length > 0 && <Codigos codigos={bandeja.codigos} alAbrir={id => void abrir(id)} />}
      <div className="filtros" role="group" aria-label="Dirección">
        {bandeja?.direcciones.map(d => (
          <button key={d.direccion} type="button" className="filtro" aria-pressed={actual === d.direccion} onClick={() => { setDireccion(d.direccion); setAbierta(null) }}>
            {d.direccion}{d.sinLeer ? ` (${d.sinLeer})` : ''}
          </button>
        ))}
        <button type="button" className="filtro" aria-pressed={archivados} onClick={() => { setArchivados(!archivados); setAbierta(null) }}>Archivados{bandeja?.archivados ? ` (${bandeja.archivados})` : ''}</button>
        <button type="button" className="boton" onClick={() => { setEscribiendo(true); setAbierta(null); setAbiertaId('') }}><Icono nombre="mas" /> Escribir</button>
      </div>
      <div className="grilla2">
        <div className="tarjeta" style={{ padding: 0 }}>
          {bandeja?.hilos.length ? bandeja.hilos.map(h => (
            <button key={h.id} type="button" className={`hilo${h.sinLeer ? ' hilo-sin-leer' : ''}`} aria-current={abiertaId === h.id} onClick={() => void abrir(h.id)}>
              <span className="fila" style={{ justifyContent: 'space-between' }}><span>{h.con}</span><span className="sub chico">{fechaHora(h.ultimo)}</span></span>
              <span style={{ display: 'block' }}>{h.asunto}{h.cantidad > 1 ? ` (${h.cantidad})` : ''}</span>
              <span className="sub chico" style={{ display: 'block' }}>{h.extracto}</span>
            </button>
          )) : <p className="sub" style={{ padding: 12 }}>No hay emails.</p>}
        </div>
        <div>
          {escribiendo && <Redactar desde={actual} alEnviar={c => void accion('/admin/casilla/enviar', 'POST', c)} alCancelar={() => setEscribiendo(false)} />}
          {abierta && (
            <div className="tarjeta">
              <h2>{abierta.asunto}</h2>
              <p className="sub chico">Con {abierta.con} · en {abierta.casilla}</p>
              {abierta.mensajes.map(m => (
                <div key={m.id} className={`mensaje${m.direccion === 'saliente' ? ' mensaje-saliente' : ''}`}>
                  <p className="sub chico">{m.direccion === 'entrante' ? `De ${m.de}` : `Para ${m.para}`} · {fechaHora(m.creadoEn)}</p>
                  <div className="mensaje-texto"><TextoConEnlaces texto={m.texto || '(sin texto)'} /></div>
                  {m.adjuntos.length > 0 && (
                    <div className="fila" style={{ marginTop: 8 }}>
                      {m.adjuntos.map(x => <button key={x.id} type="button" className="boton" onClick={() => void adjunto(m.id, x.id)}><Icono nombre="adjunto" /> {x.nombre ?? 'Adjunto'}</button>)}
                    </div>
                  )}
                </div>
              ))}
              <Redactar desde={abierta.casilla} respondeA={abierta.mensajes.at(-1)?.id} para={abierta.con} asunto={abierta.asunto}
                alEnviar={c => void accion('/admin/casilla/enviar', 'POST', c)} />
              <div className="fila" style={{ marginTop: 10 }}>
                <button type="button" className="boton" onClick={() => void accion(`/admin/casilla/${abiertaId}/archivar`, 'PUT', { archivado: !abierta.archivado })}>{abierta.archivado ? 'Sacar de archivados' : 'Archivar'}</button>
                {abierta.mensajes.some(m => m.direccion === 'entrante') && (
                  <button type="button" className="boton" onClick={() => void accion(`/admin/casilla/${abierta.mensajes.filter(m => m.direccion === 'entrante').at(-1)!.id}/no-leido`, 'PUT')}>Marcar no leído</button>
                )}
                <button type="button" className="boton boton-peligro" onClick={() => { if (window.confirm('¿Borrar esta conversación?')) void accion(`/admin/casilla/${abiertaId}`, 'DELETE') }}><Icono nombre="basura" /> Borrar</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  )
}

function Redactar({ desde, para: paraInicial = '', asunto: asuntoInicial = '', respondeA, alEnviar, alCancelar }: {
  desde: string; para?: string; asunto?: string; respondeA?: string; alEnviar: (c: unknown) => void; alCancelar?: () => void
}) {
  const [para, setPara] = useState(paraInicial)
  const [asunto, setAsunto] = useState(asuntoInicial)
  const [texto, setTexto] = useState('')
  const responder = !!respondeA
  return (
    <div className={responder ? '' : 'tarjeta'} style={responder ? { marginTop: 12 } : undefined}>
      {!responder && <h2>Escribir desde {desde}</h2>}
      {!responder && (<>
        <label htmlFor="para">Para</label>
        <input id="para" type="email" value={para} onChange={e => setPara(e.target.value)} />
        <label htmlFor="asunto">Asunto</label>
        <input id="asunto" value={asunto} onChange={e => setAsunto(e.target.value)} maxLength={200} />
      </>)}
      <label htmlFor={responder ? 'respuesta' : 'texto'}>{responder ? `Responder (sale desde ${desde})` : 'Mensaje'}</label>
      <textarea id={responder ? 'respuesta' : 'texto'} value={texto} onChange={e => setTexto(e.target.value)} />
      <div className="fila" style={{ marginTop: 8 }}>
        <button type="button" className="boton boton-principal" disabled={!texto.trim() || !para.trim()} onClick={() => alEnviar({ desde, para, asunto, texto, ...(respondeA ? { respondeA } : {}) })}>Enviar</button>
        {alCancelar && <button type="button" className="boton" onClick={alCancelar}>Cancelar</button>}
      </div>
    </div>
  )
}

/** Códigos de verificación de las últimas horas, arriba de todo y bien grandes, con "Copiar". */
function Codigos({ codigos, alAbrir }: { codigos: CodigoRecibido[]; alAbrir: (id: string) => void }) {
  const [copiado, setCopiado] = useState('')
  async function copiar(c: CodigoRecibido) {
    try { await navigator.clipboard.writeText(c.codigo); setCopiado(c.id) } catch { setCopiado('') }
  }
  return (
    <section className="tarjeta codigos" aria-label="Códigos de verificación">
      <h2>Códigos de verificación</h2>
      <ul className="codigos-lista">
        {codigos.map(c => (
          <li key={c.id} className="codigo-fila">
            <div>
              <span className="codigo-servicio">{c.servicio}</span>
              <span className="sub chico" style={{ display: 'block' }}>{c.casilla} · {fechaHora(c.llego)}</span>
            </div>
            <span className="codigo-numero" aria-label={`Código ${c.codigo.split('').join(' ')}`}>{c.codigo}</span>
            <div className="fila">
              <button type="button" className="boton boton-principal" onClick={() => void copiar(c)}>{copiado === c.id ? 'Copiado' : 'Copiar'}</button>
              <button type="button" className="boton" onClick={() => alAbrir(c.id)}>Ver email</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
