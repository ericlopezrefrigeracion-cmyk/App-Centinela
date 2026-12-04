// Configuración: direcciones de la casilla (agregar, editar y quitar), a quién avisar, medición (AltoqueAds y el ID de
// Analytics) y el tema del panel. Nada fijo en el código; cada cambio queda en la actividad.
import { useEffect, useState } from 'react'
import { SelectorTema } from '../componentes/SelectorTema'
import { Icono } from '../componentes/iconos'
import { api } from '../lib/api'
import type { Tema } from '../lib/tema'

interface Servicio { nombre: string; dominios: string[] }
interface Codigos { avisar: boolean; horas: number; servicios: Servicio[] }
interface Config { casilla: { direccion: string; nombre: string }[]; avisos: { para: string }; medicion: { altoqueadsUrl: string; ga4MeasurementId: string }; codigos: Codigos }

/** "instagram.com, mail.instagram.com" → ["instagram.com", "mail.instagram.com"] */
export function dominiosDeTexto(t: string): string[] {
  return t.split(/[s,;]+/).map(x => x.trim().toLowerCase()).filter(Boolean)
}

export function Configuracion({ tema, alCambiarTema }: { tema: Tema; alCambiarTema: (t: Tema) => void }) {
  const [c, setC] = useState<Config | null>(null)
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null)
  useEffect(() => { api<Config>('/admin/configuracion').then(setC).catch(e => setMensaje({ tipo: 'error', texto: e.message })) }, [])

  async function guardar(parte: Partial<Config>) {
    setMensaje(null)
    try { await api('/admin/configuracion', { metodo: 'PUT', cuerpo: parte }); setMensaje({ tipo: 'ok', texto: 'Guardado.' }) } catch (e) { setMensaje({ tipo: 'error', texto: e instanceof Error ? e.message : 'No se pudo guardar' }) }
  }
  if (!c) return <p className="sub">{mensaje?.texto ?? 'Cargando…'}</p>
  const cambiarDireccion = (i: number, campo: 'direccion' | 'nombre', v: string) => setC({ ...c, casilla: c.casilla.map((d, j) => (j === i ? { ...d, [campo]: v } : d)) })

  return (
    <>
      <div className="encabezado"><div><h1>Configuración</h1></div></div>
      {mensaje && <p className={`aviso aviso-${mensaje.tipo}`} role="status">{mensaje.texto}</p>}
      <section className="tarjeta">
        <h2>Tema</h2>
        <SelectorTema actual={tema} alCambiar={t => alCambiarTema(t)} />
      </section>
      <section className="tarjeta">
        <h2>Direcciones de la casilla</h2>
        <p className="sub">Reciben y mandan. La primera es la que usan los avisos. El dominio tiene que estar verificado en Resend.</p>
        {c.casilla.map((d, i) => (
          <div key={i} className="fila" style={{ alignItems: 'flex-end' }}>
            <div style={{ flex: 2, minWidth: 200 }}><label htmlFor={`dir-${i}`}>Dirección</label><input id={`dir-${i}`} type="email" value={d.direccion} onChange={e => cambiarDireccion(i, 'direccion', e.target.value)} /></div>
            <div style={{ flex: 2, minWidth: 200 }}><label htmlFor={`nom-${i}`}>Nombre que se ve</label><input id={`nom-${i}`} value={d.nombre} onChange={e => cambiarDireccion(i, 'nombre', e.target.value)} /></div>
            <button type="button" className="boton boton-icono boton-peligro" aria-label={`Quitar ${d.direccion}`} disabled={c.casilla.length < 2} onClick={() => setC({ ...c, casilla: c.casilla.filter((_, j) => j !== i) })}><Icono nombre="basura" /></button>
          </div>
        ))}
        <div className="fila" style={{ marginTop: 10 }}>
          <button type="button" className="boton" onClick={() => setC({ ...c, casilla: [...c.casilla, { direccion: '', nombre: '' }] })}><Icono nombre="mas" /> Agregar dirección</button>
          <button type="button" className="boton boton-principal" onClick={() => void guardar({ casilla: c.casilla })}>Guardar direcciones</button>
        </div>
      </section>
      <SeccionCodigos codigos={c.codigos} alCambiar={codigos => setC({ ...c, codigos })} alGuardar={() => void guardar({ codigos: c.codigos })} />
      <section className="tarjeta">
        <h2>Avisos</h2>
        <label htmlFor="avisos">Email que recibe cada registro nuevo y los errores</label>
        <input id="avisos" type="email" value={c.avisos.para} onChange={e => setC({ ...c, avisos: { para: e.target.value } })} />
        <div className="fila" style={{ marginTop: 10 }}><button type="button" className="boton boton-principal" onClick={() => void guardar({ avisos: c.avisos })}>Guardar</button></div>
      </section>
      <section className="tarjeta">
        <h2>Medición</h2>
        <label htmlFor="ak">Dirección de eventos de AltoqueAds</label>
        <input id="ak" type="url" value={c.medicion.altoqueadsUrl} onChange={e => setC({ ...c, medicion: { ...c.medicion, altoqueadsUrl: e.target.value } })} />
        <label htmlFor="ga4">ID de Google Analytics (G-…)</label>
        <input id="ga4" value={c.medicion.ga4MeasurementId} onChange={e => setC({ ...c, medicion: { ...c.medicion, ga4MeasurementId: e.target.value.trim() } })} />
        <p className="sub chico">La landing toma el ID al publicarse (sitio/src/landing/medicion.json); este es el que usa el servidor para mandar los registros.</p>
        <div className="fila" style={{ marginTop: 10 }}><button type="button" className="boton boton-principal" onClick={() => void guardar({ medicion: c.medicion })}>Guardar</button></div>
      </section>
    </>
  )
}

/** Códigos de verificación: de qué servicios (por el dominio del remitente), cuántas horas quedan arriba y si se avisa. */
function SeccionCodigos({ codigos, alCambiar, alGuardar }: { codigos: Codigos; alCambiar: (c: Codigos) => void; alGuardar: () => void }) {
  const [textos, setTextos] = useState(() => codigos.servicios.map(s => s.dominios.join(', ')))
  const cambiar = (i: number, campo: 'nombre' | 'dominios', v: string) => {
    if (campo === 'dominios') setTextos(textos.map((t, j) => (j === i ? v : t)))
    alCambiar({ ...codigos, servicios: codigos.servicios.map((s, j) => (j !== i ? s : campo === 'nombre' ? { ...s, nombre: v } : { ...s, dominios: dominiosDeTexto(v) })) })
  }
  return (
    <section className="tarjeta">
      <h2>Códigos de verificación</h2>
      <p className="sub">Cuando un email de estos servicios trae un código, se muestra arriba de la Casilla y se avisa al email de Avisos.</p>
      <label className="fila" style={{ gap: 8 }}><input type="checkbox" checked={codigos.avisar} onChange={e => alCambiar({ ...codigos, avisar: e.target.checked })} style={{ width: 'auto' }} /> Avisar por email cada código</label>
      <label htmlFor="horas">Horas que el código queda arriba de la Casilla</label>
      <input id="horas" inputMode="numeric" value={String(codigos.horas)} onChange={e => alCambiar({ ...codigos, horas: Number(e.target.value.replace(/D/g, '')) || 0 })} />
      {codigos.servicios.map((s, i) => (
        <div key={i} className="fila" style={{ alignItems: 'flex-end' }}>
          <div style={{ flex: 1, minWidth: 150 }}><label htmlFor={`srv-${i}`}>Servicio</label><input id={`srv-${i}`} value={s.nombre} onChange={e => cambiar(i, 'nombre', e.target.value)} /></div>
          <div style={{ flex: 2, minWidth: 200 }}><label htmlFor={`dom-${i}`}>Dominios del remitente (separados por coma)</label><input id={`dom-${i}`} value={textos[i] ?? ''} onChange={e => cambiar(i, 'dominios', e.target.value)} /></div>
          <button type="button" className="boton boton-icono boton-peligro" aria-label={`Quitar ${s.nombre}`} onClick={() => { setTextos(textos.filter((_, j) => j !== i)); alCambiar({ ...codigos, servicios: codigos.servicios.filter((_, j) => j !== i) }) }}><Icono nombre="basura" /></button>
        </div>
      ))}
      <div className="fila" style={{ marginTop: 10 }}>
        <button type="button" className="boton" onClick={() => { setTextos([...textos, '']); alCambiar({ ...codigos, servicios: [...codigos.servicios, { nombre: '', dominios: [] }] }) }}><Icono nombre="mas" /> Agregar servicio</button>
        <button type="button" className="boton boton-principal" onClick={alGuardar}>Guardar</button>
      </div>
    </section>
  )
}
