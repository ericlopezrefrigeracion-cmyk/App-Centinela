// Parámetros (el nombre de esta sección en todos los paneles, ESTANDARES D11): precio y cobro, términos, marca,
// direcciones de la casilla (agregar, editar y quitar), a quién avisar, medición (el ID de Analytics; el aviso de
// registros a Web-redes va en el .env del servidor), los casos de uso de la landing (agregar, editar, ordenar y quitar),
// el mensaje central con sus pilares y preguntas (ídem) y cuánto se guarda la bitácora. El tema del panel va en el pie
// del menú, como en los demás paneles. Nada fijo en el código; cada cambio queda en la bitácora.
import { GuiaAyuda } from '../componentes/GuiaAyuda'
import { useEffect, useState, type ReactNode } from 'react'
import { Icono } from '../componentes/iconos'
import { api } from '../lib/api'
import { textoFirma } from '../../../servidor/src/lib/lema'
import type { CasoUso, TipoAviso } from '../../../servidor/src/lib/casos'
import type { MensajeLanding, Pilar, Pregunta } from '../../../servidor/src/lib/mensaje'
import type { ConfigComercial as ConfigComercialDatos, ConfigLegales } from '../../../servidor/src/comercial/precio'
import { ConfigComercial } from './ConfigComercial'

interface Servicio { nombre: string; dominios: string[] }
interface Codigos { avisar: boolean; horas: number; servicios: Servicio[] }
interface Marca { nombre: string; lema: string }
interface Config { comercial: ConfigComercialDatos; legales: ConfigLegales; casilla: { direccion: string; nombre: string }[]; avisos: { para: string }; bitacora: { retencionDias: number }; marca: Marca; casos: CasoUso[]; mensaje: MensajeLanding; medicion: { ga4MeasurementId: string }; codigos: Codigos; demo: Demo & { claveCargada?: boolean } }
type Escenario = 'normal' | 'fuera_de_rango' | 'sin_conexion'
interface EquipoDemo { id: string; nombre: string; descripcion: string; ubicacion: string; modelo: string; minima: number; maxima: number; setPoint: number; retardo: number; escenario: Escenario; minutosEscenario: number }
interface Demo { mail: string; nombre: string; apellido: string; telefono: string; equipos: EquipoDemo[] }
const ESCENARIOS: { valor: Escenario; texto: string }[] = [
  { valor: 'normal', texto: 'Normal (en rango)' },
  { valor: 'fuera_de_rango', texto: 'Salida de rango con alerta' },
  { valor: 'sin_conexion', texto: 'Corte de conexión con alerta' },
]

/** "-18,5" o "-18.5" → -18.5; lo que no es número, NaN (el servidor lo rechaza con su mensaje). */
export function numeroDeTexto(t: string): number {
  const limpio = t.trim().replace(',', '.')
  return limpio === '' || limpio === '-' ? Number.NaN : Number(limpio)
}

/** "instagram.com, mail.instagram.com" → ["instagram.com", "mail.instagram.com"] */
export function dominiosDeTexto(t: string): string[] {
  return t.split(/[\s,;]+/).map(x => x.trim().toLowerCase()).filter(Boolean)
}

/** `preferencias`: el bloque Preferencias de quien entró (el tema y las ayudas), que arma App.tsx y va arriba de todo. */
export function Configuracion({ preferencias }: { preferencias?: ReactNode }) {
  const [c, setC] = useState<Config | null>(null)
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null)
  useEffect(() => { api<Config>('/admin/configuracion').then(setC).catch(e => setMensaje({ tipo: 'error', texto: e.message })) }, [])

  async function guardar(parte: Partial<Config>) {
    setMensaje(null)
    try { await api('/admin/configuracion', { metodo: 'PUT', cuerpo: parte }); setMensaje({ tipo: 'ok', texto: 'Guardado.' }) } catch (e) { setMensaje({ tipo: 'error', texto: e instanceof Error ? e.message : 'No se pudo guardar' }) }
  }
  // Las Preferencias no dependen de los parámetros: se ven también mientras cargan o si no se pudieron traer.
  if (!c) return <><div className="encabezado"><div><h1>Parámetros</h1></div></div>{preferencias}<p className="sub">{mensaje?.texto ?? 'Cargando…'}</p></>
  const cambiarDireccion = (i: number, campo: 'direccion' | 'nombre', v: string) => setC({ ...c, casilla: c.casilla.map((d, j) => (j === i ? { ...d, [campo]: v } : d)) })

  return (
    <>
      <div className="encabezado"><div><h1>Parámetros</h1></div></div>
      <GuiaAyuda titulo="Qué se hace en Parámetros" acciones={[
        { boton: 'Preferencias', hace: 'Arriba de todo: tu tema (Claro, Auto u Oscuro; Auto sigue el del dispositivo) y si se muestran estas ayudas. Son tuyas y se guardan en tu cuenta, sin botón Guardar.' },
        { boton: 'Guardar (de cada tarjeta)', hace: 'Guarda solo esa tarjeta y queda en la Bitácora. La landing toma los cambios de Marca, Casos de uso y Mensaje enseguida.' },
        { boton: 'Bitácora', hace: 'Cuántos días se guarda la bitácora (mínimo 365, los pone la base).' },
        { boton: 'Agregar … / quitar', hace: 'Suman o sacan direcciones de la casilla, servicios de códigos, casos de uso, pilares y preguntas, descuentos por cantidad.' },
      ]}>
        <p>Los datos que cambian sin programar: precio y cobro, términos, marca y lema, direcciones de la casilla, a quién avisar, medición, códigos de verificación, la cuenta de demostración, los casos de uso y el mensaje de la landing. El tema (Claro, Auto u Oscuro) y las ayudas están abajo del menú.</p>
      </GuiaAyuda>
      {preferencias}
      {mensaje && <p className={`aviso aviso-${mensaje.tipo}`} role="status">{mensaje.texto}</p>}
      <ConfigComercial inicial={c.comercial} legales={c.legales} guardar={guardar} />
      <section className="tarjeta">
        <h2>Marca</h2>
        <p className="sub">El lema es el eje de toda la comunicación: va en la landing (título, descripción y portada), en la firma de cada email que sale y en el ingreso y el registro de la app. Vacío: no se muestra en ningún lado. La imagen para compartir de la landing lo tiene escrito: si cambia, hay que rehacerla (docs/PROGRESO.md).</p>
        <label htmlFor="marca-nombre">Nombre</label>
        <input id="marca-nombre" value={c.marca.nombre} onChange={e => setC({ ...c, marca: { ...c.marca, nombre: e.target.value } })} />
        <label htmlFor="marca-lema">Lema</label>
        <input id="marca-lema" maxLength={120} value={c.marca.lema} onChange={e => setC({ ...c, marca: { ...c.marca, lema: e.target.value } })} />
        <p className="sub">Firma de los emails: {textoFirma(c.marca) || '—'}</p>
        <div className="fila" style={{ marginTop: 10 }}><button type="button" className="boton boton-principal" onClick={() => void guardar({ marca: c.marca })}>Guardar la marca</button></div>
      </section>
      <SeccionMensaje mensaje={c.mensaje} alCambiar={mensaje => setC({ ...c, mensaje })} alGuardar={() => void guardar({ mensaje: c.mensaje })} />
      <SeccionCasos casos={c.casos} alCambiar={casos => setC({ ...c, casos })} alGuardar={() => void guardar({ casos: c.casos })} />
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
      <SeccionDemo demo={c.demo} alGuardar={demo => void guardar({ demo })} />
      <section className="tarjeta">
        <h2>Avisos</h2>
        <label htmlFor="avisos">Email que recibe cada registro nuevo y los errores</label>
        <input id="avisos" type="email" value={c.avisos.para} onChange={e => setC({ ...c, avisos: { para: e.target.value } })} />
        <div className="fila" style={{ marginTop: 10 }}><button type="button" className="boton boton-principal" onClick={() => void guardar({ avisos: c.avisos })}>Guardar</button></div>
      </section>
      <section className="tarjeta">
        <h2>Bitácora</h2>
        <p className="sub">Cuántos días se guarda la bitácora del superadmin (D2). Por defecto 730 (2 años); entre 365 y 3.650. Lo más viejo se borra solo una vez por día.</p>
        <label htmlFor="retencion">Días que se guarda</label>
        <input id="retencion" inputMode="numeric" value={String(c.bitacora.retencionDias)} onChange={e => setC({ ...c, bitacora: { retencionDias: numeroDeTexto(e.target.value) } })} />
        <div className="fila" style={{ marginTop: 10 }}><button type="button" className="boton boton-principal" onClick={() => void guardar({ bitacora: c.bitacora })}>Guardar</button></div>
      </section>
      <section className="tarjeta">
        <h2>Medición</h2>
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
      <input id="horas" inputMode="numeric" value={String(codigos.horas)} onChange={e => alCambiar({ ...codigos, horas: Number(e.target.value.replace(/\D/g, '')) || 0 })} />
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

/** Cuenta de demostración: datos 100 % simulados para las demostraciones y capturas de Web-redes. */
function SeccionDemo({ demo, alGuardar }: { demo: Demo & { claveCargada?: boolean }; alGuardar: (d: Demo) => void }) {
  const { claveCargada, ...inicial } = demo
  const [d, setD] = useState<Demo>(inicial)
  // Las temperaturas se editan como texto (coma decimal) y se pasan a número al guardar.
  const [temps, setTemps] = useState(() => inicial.equipos.map(e => ({ minima: String(e.minima).replace('.', ','), maxima: String(e.maxima).replace('.', ','), setPoint: String(e.setPoint).replace('.', ',') })))
  const cambiar = (i: number, cambio: Partial<EquipoDemo>) => setD({ ...d, equipos: d.equipos.map((e, j) => (j === i ? { ...e, ...cambio } : e)) })
  const cambiarTemp = (i: number, campo: 'minima' | 'maxima' | 'setPoint', v: string) => setTemps(temps.map((t, j) => (j === i ? { ...t, [campo]: v } : t)))
  const guardarTodo = () => alGuardar({ ...d, equipos: d.equipos.map((e, i) => ({ ...e, minima: numeroDeTexto(temps[i]!.minima), maxima: numeroDeTexto(temps[i]!.maxima), setPoint: numeroDeTexto(temps[i]!.setPoint) })) })
  return (
    <section className="tarjeta">
      <h2>Cuenta de demostración</h2>
      <p className="sub">La usan las demostraciones y capturas de los videos: <a href="/demo/">clientes.telemet.com.ar/demo</a>. Datos 100 % simulados (nunca la API de Telemet ni clientes reales); no cuenta como registro ni manda avisos. La contraseña está en el servidor (DEMO_CLAVE){claveCargada ? '' : ': todavía no está cargada'}.</p>
      <div className="fila">
        <div style={{ flex: 2, minWidth: 200 }}><label htmlFor="demo-mail">Email para entrar</label><input id="demo-mail" type="email" value={d.mail} onChange={e => setD({ ...d, mail: e.target.value })} /></div>
        <div style={{ flex: 1, minWidth: 120 }}><label htmlFor="demo-nombre">Nombre</label><input id="demo-nombre" value={d.nombre} onChange={e => setD({ ...d, nombre: e.target.value })} /></div>
        <div style={{ flex: 1, minWidth: 120 }}><label htmlFor="demo-apellido">Apellido</label><input id="demo-apellido" value={d.apellido} onChange={e => setD({ ...d, apellido: e.target.value })} /></div>
      </div>
      {d.equipos.map((e, i) => (
        <fieldset key={e.id} className="tarjeta" style={{ marginTop: 10 }}>
          <legend className="sub chico">Equipo {e.id}</legend>
          <div className="fila">
            <div style={{ flex: 2, minWidth: 160 }}><label htmlFor={`eq-n-${i}`}>Nombre</label><input id={`eq-n-${i}`} value={e.nombre} maxLength={30} onChange={x => cambiar(i, { nombre: x.target.value })} /></div>
            <div style={{ flex: 2, minWidth: 160 }}><label htmlFor={`eq-u-${i}`}>Ubicación</label><input id={`eq-u-${i}`} value={e.ubicacion} maxLength={40} onChange={x => cambiar(i, { ubicacion: x.target.value })} /></div>
          </div>
          <div className="fila">
            <div style={{ flex: 1, minWidth: 90 }}><label htmlFor={`eq-min-${i}`}>Mínima °C</label><input id={`eq-min-${i}`} inputMode="decimal" value={temps[i]?.minima ?? ''} onChange={x => cambiarTemp(i, 'minima', x.target.value)} /></div>
            <div style={{ flex: 1, minWidth: 90 }}><label htmlFor={`eq-sp-${i}`}>Ajuste °C</label><input id={`eq-sp-${i}`} inputMode="decimal" value={temps[i]?.setPoint ?? ''} onChange={x => cambiarTemp(i, 'setPoint', x.target.value)} /></div>
            <div style={{ flex: 1, minWidth: 90 }}><label htmlFor={`eq-max-${i}`}>Máxima °C</label><input id={`eq-max-${i}`} inputMode="decimal" value={temps[i]?.maxima ?? ''} onChange={x => cambiarTemp(i, 'maxima', x.target.value)} /></div>
            <div style={{ flex: 1, minWidth: 90 }}><label htmlFor={`eq-r-${i}`}>Retardo (min)</label><input id={`eq-r-${i}`} inputMode="numeric" value={String(e.retardo)} onChange={x => cambiar(i, { retardo: Number(x.target.value.replace(/\D/g, '')) || 0 })} /></div>
          </div>
          <div className="fila">
            <div style={{ flex: 2, minWidth: 200 }}><label htmlFor={`eq-e-${i}`}>Qué muestra</label>
              <select id={`eq-e-${i}`} value={e.escenario} onChange={x => cambiar(i, { escenario: x.target.value as Escenario })}>
                {ESCENARIOS.map(o => <option key={o.valor} value={o.valor}>{o.texto}</option>)}
              </select>
            </div>
            <div style={{ flex: 1, minWidth: 140 }}><label htmlFor={`eq-m-${i}`}>Hace cuántos minutos empezó</label><input id={`eq-m-${i}`} inputMode="numeric" disabled={e.escenario === 'normal'} value={String(e.minutosEscenario)} onChange={x => cambiar(i, { minutosEscenario: Number(x.target.value.replace(/\D/g, '')) || 0 })} /></div>
          </div>
        </fieldset>
      ))}
      <div className="fila" style={{ marginTop: 10 }}><button type="button" className="boton boton-principal" onClick={guardarTodo}>Guardar</button></div>
    </section>
  )
}

const TIPOS_AVISO: { valor: TipoAviso; texto: string }[] = [
  { valor: 'fuera_de_rango', texto: 'Fuera de rango (con la temperatura)' },
  { valor: 'sin_conexion', texto: 'Dejó de reportar' },
]

/** Un caso nuevo, vacío, para completar. */
export const casoVacio = (): CasoUso => ({ nombre: '', riesgo: '', portada: false, aviso: { tipo: 'fuera_de_rango', titulo: '', valor: '', detalle: '' } })

/** Mueve el caso i un lugar (−1 arriba, +1 abajo); fuera de los bordes, la lista queda igual. */
export function moverCaso<T>(lista: T[], i: number, paso: -1 | 1): T[] {
  const j = i + paso
  if (i < 0 || i >= lista.length || j < 0 || j >= lista.length) return lista
  const copia = [...lista]
  ;[copia[i], copia[j]] = [copia[j]!, copia[i]!]
  return copia
}

/**
 * Casos de uso (pedido de Eric del 04/12/2026): todo lo que depende de una temperatura. La landing /martin muestra cada
 * caso con su riesgo y, en la portada, el aviso de ejemplo de los marcados. Sin promesas de normas ni certificaciones.
 */
function SeccionCasos({ casos, alCambiar, alGuardar }: { casos: CasoUso[]; alCambiar: (c: CasoUso[]) => void; alGuardar: () => void }) {
  const cambiar = (i: number, cambio: Partial<CasoUso>) => alCambiar(casos.map((c, j) => (j === i ? { ...c, ...cambio } : c)))
  const cambiarAviso = (i: number, cambio: Partial<CasoUso['aviso']>) => alCambiar(casos.map((c, j) => (j === i ? { ...c, aviso: { ...c.aviso, ...cambio } } : c)))
  return (
    <section className="tarjeta">
      <h2>Casos de uso</h2>
      <p className="sub">Lo que se muestra en la landing en "Para todo lo que depende de una temperatura", en este orden, cada uno con su riesgo concreto. Los marcados "En la portada" (conviene dos, de casos distintos) ponen su aviso de ejemplo arriba de todo. Nunca prometer que evita fallas ni que cumple o certifica normas (ANMAT, cadena de frío): se puede decir que avisa y que deja historial exportable.</p>
      {casos.map((c, i) => (
        <fieldset key={i} className="tarjeta" style={{ marginTop: 10 }}>
          <legend className="sub chico">Caso {i + 1}</legend>
          <div className="fila" style={{ alignItems: 'flex-end' }}>
            <div style={{ flex: 2, minWidth: 200 }}><label htmlFor={`caso-n-${i}`}>Nombre</label><input id={`caso-n-${i}`} maxLength={60} value={c.nombre} onChange={e => cambiar(i, { nombre: e.target.value })} /></div>
            <label className="fila" style={{ gap: 8, flex: 1, minWidth: 140 }}><input type="checkbox" checked={c.portada} onChange={e => cambiar(i, { portada: e.target.checked })} style={{ width: 'auto' }} /> En la portada</label>
            <button type="button" className="boton boton-icono" aria-label={`Subir ${c.nombre || 'el caso'}`} disabled={i === 0} onClick={() => alCambiar(moverCaso(casos, i, -1))}><Icono nombre="arriba" /></button>
            <button type="button" className="boton boton-icono" aria-label={`Bajar ${c.nombre || 'el caso'}`} disabled={i === casos.length - 1} onClick={() => alCambiar(moverCaso(casos, i, 1))}><Icono nombre="abajo" /></button>
            <button type="button" className="boton boton-icono boton-peligro" aria-label={`Quitar ${c.nombre || 'el caso'}`} disabled={casos.length < 2} onClick={() => alCambiar(casos.filter((_, j) => j !== i))}><Icono nombre="basura" /></button>
          </div>
          <label htmlFor={`caso-r-${i}`}>Riesgo concreto</label>
          <textarea id={`caso-r-${i}`} rows={2} maxLength={240} value={c.riesgo} onChange={e => cambiar(i, { riesgo: e.target.value })} />
          <div className="fila">
            <div style={{ flex: 2, minWidth: 200 }}><label htmlFor={`caso-at-${i}`}>Aviso de ejemplo: título</label><input id={`caso-at-${i}`} maxLength={60} value={c.aviso.titulo} onChange={e => cambiarAviso(i, { titulo: e.target.value })} /></div>
            <div style={{ flex: 1, minWidth: 160 }}><label htmlFor={`caso-tipo-${i}`}>Tipo</label>
              <select id={`caso-tipo-${i}`} value={c.aviso.tipo} onChange={e => cambiarAviso(i, { tipo: e.target.value as TipoAviso })}>
                {TIPOS_AVISO.map(o => <option key={o.valor} value={o.valor}>{o.texto}</option>)}
              </select>
            </div>
            <div style={{ flex: 1, minWidth: 90 }}><label htmlFor={`caso-av-${i}`}>Temperatura</label><input id={`caso-av-${i}`} maxLength={12} disabled={c.aviso.tipo !== 'fuera_de_rango'} value={c.aviso.valor} onChange={e => cambiarAviso(i, { valor: e.target.value })} /></div>
          </div>
          <label htmlFor={`caso-ad-${i}`}>Aviso de ejemplo: detalle</label>
          <input id={`caso-ad-${i}`} maxLength={80} value={c.aviso.detalle} onChange={e => cambiarAviso(i, { detalle: e.target.value })} />
        </fieldset>
      ))}
      <div className="fila" style={{ marginTop: 10 }}>
        <button type="button" className="boton" disabled={casos.length >= 12} onClick={() => alCambiar([...casos, casoVacio()])}><Icono nombre="mas" /> Agregar caso</button>
        <button type="button" className="boton boton-principal" onClick={alGuardar}>Guardar los casos</button>
      </div>
    </section>
  )
}

/** Un pilar y una pregunta nuevos, vacíos, para completar. */
export const pilarVacio = (): Pilar => ({ nombre: '', prueba: '' })
export const preguntaVacia = (): Pregunta => ({ pregunta: '', respuesta: '' })

/**
 * Mensaje y preguntas (pedido de Eric del 05/12/2026, Web-redes/docs/mensaje-quirurgico.md): el mensaje central es la
 * bajada de la portada de la landing (el título es el lema, Marca) y su descripción; los pilares, el bloque "Lo que te da Centinela"; las preguntas,
 * el único bloque de preguntas (y el FAQPage del JSON-LD). Cada lista se agrega, edita, ordena y quita.
 */
function SeccionMensaje({ mensaje, alCambiar, alGuardar }: { mensaje: MensajeLanding; alCambiar: (m: MensajeLanding) => void; alGuardar: () => void }) {
  const cambiarPilar = (i: number, cambio: Partial<Pilar>) => alCambiar({ ...mensaje, pilares: mensaje.pilares.map((p, j) => (j === i ? { ...p, ...cambio } : p)) })
  const cambiarPregunta = (i: number, cambio: Partial<Pregunta>) => alCambiar({ ...mensaje, preguntas: mensaje.preguntas.map((p, j) => (j === i ? { ...p, ...cambio } : p)) })
  return (
    <section className="tarjeta">
      <h2>Mensaje y preguntas</h2>
      <p className="sub">Lo que dice la landing /martin: el mensaje central (bajada de la portada, debajo del lema, y descripción para Google y al compartir), los pilares ("Lo que te da Centinela") y las preguntas, primero las objeciones. Las respuestas, siempre como hace la app de verdad. Nunca prometer que evita la falla o la pérdida, que funciona sin luz o sin WiFi, aval de ANMAT ni cifras. Evitar: IoT, telemetría, monitoreo remoto, sensor inteligente, solución, plataforma, dashboard, tiempo real.</p>
      <label htmlFor="mensaje-central">Mensaje central</label>
      <textarea id="mensaje-central" rows={2} maxLength={240} value={mensaje.central} onChange={e => alCambiar({ ...mensaje, central: e.target.value })} />
      <h3 style={{ marginTop: 16 }}>Pilares</h3>
      {mensaje.pilares.map((p, i) => (
        <fieldset key={i} className="tarjeta" style={{ marginTop: 10 }}>
          <legend className="sub chico">Pilar {i + 1}</legend>
          <div className="fila" style={{ alignItems: 'flex-end' }}>
            <div style={{ flex: 2, minWidth: 200 }}><label htmlFor={`pilar-n-${i}`}>Nombre</label><input id={`pilar-n-${i}`} maxLength={60} value={p.nombre} onChange={e => cambiarPilar(i, { nombre: e.target.value })} /></div>
            <button type="button" className="boton boton-icono" aria-label={`Subir ${p.nombre || 'el pilar'}`} disabled={i === 0} onClick={() => alCambiar({ ...mensaje, pilares: moverCaso(mensaje.pilares, i, -1) })}><Icono nombre="arriba" /></button>
            <button type="button" className="boton boton-icono" aria-label={`Bajar ${p.nombre || 'el pilar'}`} disabled={i === mensaje.pilares.length - 1} onClick={() => alCambiar({ ...mensaje, pilares: moverCaso(mensaje.pilares, i, 1) })}><Icono nombre="abajo" /></button>
            <button type="button" className="boton boton-icono boton-peligro" aria-label={`Quitar ${p.nombre || 'el pilar'}`} disabled={mensaje.pilares.length < 2} onClick={() => alCambiar({ ...mensaje, pilares: mensaje.pilares.filter((_, j) => j !== i) })}><Icono nombre="basura" /></button>
          </div>
          <label htmlFor={`pilar-p-${i}`}>Prueba (qué hace, como hecho)</label>
          <textarea id={`pilar-p-${i}`} rows={2} maxLength={300} value={p.prueba} onChange={e => cambiarPilar(i, { prueba: e.target.value })} />
        </fieldset>
      ))}
      <div className="fila" style={{ marginTop: 10 }}>
        <button type="button" className="boton" disabled={mensaje.pilares.length >= 6} onClick={() => alCambiar({ ...mensaje, pilares: [...mensaje.pilares, pilarVacio()] })}><Icono nombre="mas" /> Agregar pilar</button>
      </div>
      <h3 style={{ marginTop: 16 }}>Preguntas</h3>
      {mensaje.preguntas.map((p, i) => (
        <fieldset key={i} className="tarjeta" style={{ marginTop: 10 }}>
          <legend className="sub chico">Pregunta {i + 1}</legend>
          <div className="fila" style={{ alignItems: 'flex-end' }}>
            <div style={{ flex: 2, minWidth: 200 }}><label htmlFor={`preg-p-${i}`}>Pregunta</label><input id={`preg-p-${i}`} maxLength={140} value={p.pregunta} onChange={e => cambiarPregunta(i, { pregunta: e.target.value })} /></div>
            <button type="button" className="boton boton-icono" aria-label={`Subir la pregunta ${i + 1}`} disabled={i === 0} onClick={() => alCambiar({ ...mensaje, preguntas: moverCaso(mensaje.preguntas, i, -1) })}><Icono nombre="arriba" /></button>
            <button type="button" className="boton boton-icono" aria-label={`Bajar la pregunta ${i + 1}`} disabled={i === mensaje.preguntas.length - 1} onClick={() => alCambiar({ ...mensaje, preguntas: moverCaso(mensaje.preguntas, i, 1) })}><Icono nombre="abajo" /></button>
            <button type="button" className="boton boton-icono boton-peligro" aria-label={`Quitar la pregunta ${i + 1}`} disabled={mensaje.preguntas.length < 2} onClick={() => alCambiar({ ...mensaje, preguntas: mensaje.preguntas.filter((_, j) => j !== i) })}><Icono nombre="basura" /></button>
          </div>
          <label htmlFor={`preg-r-${i}`}>Respuesta</label>
          <textarea id={`preg-r-${i}`} rows={2} maxLength={500} value={p.respuesta} onChange={e => cambiarPregunta(i, { respuesta: e.target.value })} />
        </fieldset>
      ))}
      <div className="fila" style={{ marginTop: 10 }}>
        <button type="button" className="boton" disabled={mensaje.preguntas.length >= 15} onClick={() => alCambiar({ ...mensaje, preguntas: [...mensaje.preguntas, preguntaVacia()] })}><Icono nombre="mas" /> Agregar pregunta</button>
        <button type="button" className="boton boton-principal" onClick={alGuardar}>Guardar el mensaje y las preguntas</button>
      </div>
    </section>
  )
}
