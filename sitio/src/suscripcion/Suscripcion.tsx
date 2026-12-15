// Mi suscripción (decisiones de Eric del 08/12/2026 y del 15/12/2026). El botón "Agregar" de la app trae acá: el precio
// del equipo y el pago con Mercado Pago. Cada compra es un equipo con su propia suscripción anual y su checkout (sin
// elegir la cantidad ni descuento por cantidad); para sumar otro, otra compra. Si el cliente corta el pago a la mitad,
// lo retoma desde su pedido. Después, los datos de envío y de factura. Y el estado de cada equipo (pago, renovación,
// despacho con el seguimiento, licencia), las facturas, el arrepentimiento y la baja. Todo lo decide el servidor
// (/api/cliente); la sesión es la de la app.
import { useCallback, useEffect, useState } from 'react'
import { fechaCalendario, fechaHora, pesos } from '../lib/fecha'
import { ErrorCliente, pedirCliente, tokenDeLaApp } from './clienteApi'
import { imprimirFactura, type FacturaVista } from './factura'

interface Envio { nombre: string; telefono: string; direccion: string; localidad: string; provincia: string; codigoPostal: string; aclaracion: string | null }
interface Fiscal { nombre: string; docTipo: 'DNI' | 'CUIT'; docNro: string; condicionIva: string }
/** Un pedido: un equipo con su suscripción y su envío. */
interface Pedido {
  id: string; suscripcionId: string; creadoEn: string; sinEnvio: boolean; meses: number
  monto: number; estado: string; suspendida: boolean; nombre: string | null; serie: string | null
  pagadoEn: string | null; proximoCobro: string | null; graciaHasta: string | null
  licencia: { codigo: string; serie: string | null; estado: string } | null; puedePagar: boolean
  arrepentimiento: { abierto: boolean; hasta: string | null } | null; puedeBaja: boolean
  envio: Envio | null; despacho: { empresa: string | null; seguimiento: string | null; en: string } | null; entregadoEn: string | null
}
interface Estado {
  cliente: { nombre: string | null; mail: string; origen: string; gratisHasta: string | null; suspendido: boolean; fiscal: Fiscal | null; envio: Envio | null }
  terminos: { version: string; pendiente: boolean }
  acceso: { suspendida: boolean; vencidos: { id: string; nombre: string | null; motivo: string }[]; porCortar: { corteEl: string; equipos: string[] }[]; finSinCargo: { fecha: string; equipos: string[] } | null }
  precio: { precioMensual: number; meses: number; precioPeriodo: number; diasArrepentimiento: number }
  pagoDisponible: boolean
  equiposParaSuscribir: { id: string; nombre: string | null }[]
  pedidos: Pedido[]
  facturas: FacturaVista[]
}

const ESTADO_EQUIPO: Record<string, [string, string]> = {
  pendiente_pago: ['Falta pagar', 'e-falta'], activa: ['Activa', 'e-ok'], pago_rechazado: ['Cobro rechazado', 'e-falta'],
  cortada: ['Vencida por falta de pago', 'e-error'], suspendida: ['Suspendida', 'e-error'], cancelada: ['Dada de baja', 'e-sin_uso'],
  abandonada: ['Sin pagar (cerrado)', 'e-sin_uso'],
}

const porPeriodo = (meses: number) => (meses === 12 ? 'por año' : `cada ${meses} meses`)

/** Comprar un equipo (nuevo, o uno que ya tiene: equipo) y llevar al cliente a su checkout de Mercado Pago. */
async function comprar(d: { terminos: string; emailMercadoPago?: string | null; equipo?: string }): Promise<void> {
  const r = await pedirCliente<{ initPoint: string }>('/pedidos', { metodo: 'POST', cuerpo: d })
  window.location.assign(r.initPoint)
}

export function Suscripcion() {
  const [e, setE] = useState<Estado | null>(null)
  const [error, setError] = useState<{ texto: string; sesion?: boolean } | null>(null)
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null)
  const pedidoVuelta = new URLSearchParams(window.location.search).get('pedido')

  const cargar = useCallback(async () => {
    try {
      // Volviendo de Mercado Pago: se consulta el pago en el momento.
      setE(pedidoVuelta ? await pedirCliente<Estado>(`/pedidos/${pedidoVuelta}/consultar`, { metodo: 'POST' }).catch(() => pedirCliente<Estado>('/estado')) : await pedirCliente<Estado>('/estado'))
      setError(null)
    } catch (x) {
      setError(x instanceof ErrorCliente && x.estado === 401 ? { texto: 'Tu sesión venció: abrí la app, ingresá y volvé a tocar Agregar.', sesion: true } : { texto: x instanceof Error ? x.message : 'No se pudo cargar' })
    }
  }, [pedidoVuelta])
  useEffect(() => { void cargar() }, [cargar])

  if (!tokenDeLaApp()) return <Marco><p className="aviso aviso-info">Para ver tu suscripción, <a href="/login">ingresá en la app de Centinela</a>.</p></Marco>
  if (error) return <Marco><p className="aviso aviso-error" role="alert">{error.texto} {error.sesion && <a href="/">Abrir la app</a>}</p></Marco>
  if (!e) return <Marco><p className="sub">Cargando…</p></Marco>
  const pedidoNuevo = pedidoVuelta ? e.pedidos.find(p => p.id === pedidoVuelta) : null
  const alError = (t: string) => setMensaje({ tipo: 'error', texto: t })

  return (
    <Marco>
      {mensaje && <p className={`aviso aviso-${mensaje.tipo}`} role="status">{mensaje.texto}</p>}
      {pedidoNuevo && (pedidoNuevo.pagadoEn || pedidoNuevo.estado === 'activa'
        ? <p className="aviso aviso-ok" role="status">¡Listo! La suscripción de tu equipo está activa.{!pedidoNuevo.sinEnvio && !pedidoNuevo.envio ? ' Ahora cargá los datos de envío para que te lo mandemos.' : ''}</p>
        : <p className="aviso aviso-info" role="status">Todavía no vemos el pago. Si lo terminaste, puede tardar unos minutos: te avisamos por email.</p>)}
      <AvisoAcceso e={e} />
      {e.cliente.gratisHasta && <p className="aviso aviso-info">Los equipos que ya tenías siguen sin cargo hasta el {fechaCalendario(e.cliente.gratisHasta)}.</p>}
      {e.terminos.pendiente && !e.pedidos.length && <TerminosNuevos version={e.terminos.version} alAceptar={cargar} />}
      {/* Mientras no se pueda pagar desde acá, lo primero es el camino de siempre: vincular el equipo que ya tiene. */}
      <section className="tarjeta" aria-labelledby="t-vincular" style={e.pagoDisponible ? undefined : { borderColor: 'var(--marca)' }}>
        <h2 id="t-vincular">¿Ya tenés el equipo en la mano?</h2>
        <p className="sub">Enchufalo y vinculalo a tu cuenta con el código impreso en el equipo.</p>
        <a className={`boton${e.pagoDisponible ? '' : ' boton-principal'}`} href="/equipo/agregar">Vincular un equipo</a>
      </section>
      {!e.pagoDisponible && <p className="aviso aviso-info">Todavía no se pueden comprar ni suscribir equipos desde acá: estamos terminando de configurar el cobro. Si querés un equipo, respondé cualquier email de Centinela y te ayudamos.</p>}
      {e.pagoDisponible && e.equiposParaSuscribir.length > 0 && <SuscribirExistentes e={e} alError={alError} />}
      {e.pagoDisponible && <AgregarEquipo e={e} alError={alError} />}
      {e.pedidos.some(p => p.sinEnvio && p.pagadoEn) && !e.cliente.fiscal && <FormFactura alGuardar={async t => { setMensaje({ tipo: 'ok', texto: t }); await cargar() }} alError={alError} />}
      {e.pedidos.length > 0 && <h2 style={{ marginTop: 20 }}>Mis equipos</h2>}
      {e.pedidos.map(p => <PedidoCliente key={p.id} p={p} e={e} alCambiar={async (t) => { setMensaje({ tipo: 'ok', texto: t }); await cargar() }} alError={alError} />)}
      {e.facturas.length > 0 && (
        <section className="tarjeta">
          <h2>Mis facturas</h2>
          <ul className="lista-simple">{e.facturas.map(f => (
            <li key={f.id} className="fila" style={{ justifyContent: 'space-between' }}>
              <span>{f.nombre} · {fechaCalendario(f.fecha)} · {pesos(f.total)}</span>
              <button type="button" className="boton" onClick={() => imprimirFactura(f)}>Ver o descargar</button>
            </li>
          ))}</ul>
        </section>
      )}
    </Marco>
  )
}

function Marco({ children }: { children: React.ReactNode }) {
  return (
    <main className="contenido" style={{ margin: '0 auto', maxWidth: 760 }}>
      <p><a href="/">Volver a la app</a></p>
      <h1>Mi suscripción</h1>
      {children}
      <p className="sub chico" style={{ marginTop: 24 }}><a href="/legales/terminos">Términos y condiciones</a> · <a href="/legales/privacidad">Privacidad</a> · <a href="/suscripcion/arrepentimiento">Botón de arrepentimiento</a></p>
    </main>
  )
}

function AvisoAcceso({ e }: { e: Estado }) {
  const a = e.acceso
  if (a.suspendida) return <p className="aviso aviso-error">Tu cuenta está suspendida: respondé el email que te mandamos o escribinos.</p>
  const suspendidos = a.vencidos.filter(v => v.motivo === 'equipo_suspendido')
  const vencidos = a.vencidos.filter(v => v.motivo !== 'equipo_suspendido')
  return (
    <>
      {vencidos.length > 0 && <p className="aviso aviso-error">La suscripción de {vencidos.map(v => v.nombre ?? v.id).join(', ')} está vencida: no se ven sus datos ni llegan sus avisos. Si el cobro fue rechazado, revisá el medio de pago en Mercado Pago (lo vuelve a intentar solo); si querés volver a contratar, hacé una compra nueva abajo.</p>}
      {suspendidos.length > 0 && <p className="aviso aviso-error">Suspendimos la suscripción de {suspendidos.map(v => v.nombre ?? v.id).join(', ')}: no se ven sus datos ni llegan sus avisos. Respondé el email que te mandamos o escribinos.</p>}
      {a.finSinCargo && <p className="aviso aviso-error">El {fechaCalendario(a.finSinCargo.fecha)} termina el año sin cargo de {a.finSinCargo.equipos.join(', ')}. Suscribilos abajo para que sigan avisando: es sin envío y el año pago empieza cuando termina el sin cargo.</p>}
      {a.porCortar.map((p, i) => <p key={i} className="aviso aviso-error">No pudimos cobrar la suscripción de {p.equipos.join(', ') || 'tu equipo'}: si no se regulariza, el {fechaHora(p.corteEl).slice(0, 10)} se cortan sus avisos y sus datos. Revisá el medio de pago en Mercado Pago.</p>)}
    </>
  )
}

function TerminosNuevos({ version, alAceptar }: { version: string; alAceptar: () => Promise<void> }) {
  const [ocupado, setOcupado] = useState(false)
  return (
    <section className="tarjeta" style={{ borderColor: 'var(--ambar)' }}>
      <h2>Actualizamos los términos</h2>
      <p>Leé los <a href="/legales/terminos" target="_blank" rel="noopener">términos</a> y la <a href="/legales/privacidad" target="_blank" rel="noopener">privacidad</a> (versión del {fechaCalendario(version)}).</p>
      <button type="button" className="boton boton-principal" disabled={ocupado} onClick={() => { setOcupado(true); void pedirCliente('/terminos', { metodo: 'POST', cuerpo: { version } }).then(alAceptar).finally(() => setOcupado(false)) }}>Acepto</button>
    </section>
  )
}

function AgregarEquipo({ e, alError }: { e: Estado; alError: (t: string) => void }) {
  const [acepto, setAcepto] = useState(false)
  const [otroMail, setOtroMail] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const anual = e.precio.meses === 12

  async function pagar() {
    setOcupado(true)
    try {
      await comprar({ terminos: e.terminos.version, emailMercadoPago: otroMail.trim() || null })
    } catch (x) {
      alError(x instanceof Error ? x.message : 'No se pudo iniciar el pago')
      setOcupado(false)
    }
  }

  if (e.cliente.suspendido) return null
  return (
    <section className="tarjeta" aria-labelledby="t-agregar">
      <h2 id="t-agregar">Agregar un equipo</h2>
      <p className="sub">{pesos(e.precio.precioMensual)} por mes, {anual ? 'cobrado por año adelantado' : `cobrado cada ${e.precio.meses} meses`}. El equipo va en comodato y el envío es gratis a todo el país. La suscripción se renueva sola {anual ? 'cada año' : ''} y te avisamos antes. ¿Querés más de uno? Cuando termines, agregá el siguiente: cada equipo tiene su propia suscripción.</p>
      <p style={{ marginTop: 12 }}>Total {porPeriodo(e.precio.meses)}: <span className="total-grande">{pesos(e.precio.precioPeriodo)}</span></p>
      <details>
        <summary className="sub chico">¿Pagás con otra cuenta de Mercado Pago?</summary>
        <label htmlFor="mp-mail">Email de esa cuenta de Mercado Pago</label>
        <input id="mp-mail" type="email" value={otroMail} onChange={x => setOtroMail(x.target.value)} placeholder={e.cliente.mail} />
      </details>
      <label className="check"><input type="checkbox" checked={acepto} onChange={x => setAcepto(x.target.checked)} /> <span>Acepto los <a href="/legales/terminos" target="_blank" rel="noopener">términos</a> (comodato, renovación automática, aviso antes del corte, arrepentimiento en {e.precio.diasArrepentimiento} días) y la <a href="/legales/privacidad" target="_blank" rel="noopener">privacidad</a>.</span></label>
      <button type="button" className="boton boton-principal" style={{ marginTop: 10 }} disabled={!acepto || ocupado || !e.pagoDisponible} onClick={() => void pagar()}>{ocupado ? 'Yendo a Mercado Pago…' : 'Pagar con Mercado Pago'}</button>
    </section>
  )
}

function PedidoCliente({ p, e, alCambiar, alError }: { p: Pedido; e: Estado; alCambiar: (t: string) => Promise<void>; alError: (t: string) => void }) {
  const [editando, setEditando] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const pagado = !!p.pagadoEn
  const estado = ESTADO_EQUIPO[p.estado] ?? [p.estado, 'e-sin_uso']
  const nombre = p.nombre ? `${p.nombre}${p.serie ? ` (${p.serie})` : ''}` : p.serie
  async function baja(tipo: 'arrepentimiento' | 'baja') {
    const texto = tipo === 'arrepentimiento'
      ? '¿Te arrepentís de la suscripción de este equipo? La cancelamos y te devolvemos lo pagado. Si el equipo ya salió, coordinamos su devolución sin cargo. Tus otros equipos siguen igual.'
      : '¿Dar de baja la suscripción de este equipo? No se cobra más; el servicio sigue hasta el fin del año pago y después el equipo se devuelve (comodato). Tus otros equipos siguen igual.'
    if (!window.confirm(texto)) return
    setOcupado(true)
    try {
      const r = await pedirCliente<{ estado: string }>('/baja', { metodo: 'POST', cuerpo: { tipo, suscripcionId: p.suscripcionId } })
      await alCambiar(r.estado === 'procesada' ? 'Hecho. Te mandamos un email con todo lo que se hizo.' : 'Lo recibimos: se completa solo en unos minutos y te llega un email.')
    } catch (y) { alError(y instanceof Error ? y.message : 'No se pudo') } finally { setOcupado(false) }
  }
  async function pagar() {
    setOcupado(true)
    try {
      const r = await pedirCliente<{ initPoint: string }>(`/suscripciones/${p.suscripcionId}/pagar`, { metodo: 'POST' })
      window.location.assign(r.initPoint)
    } catch (y) { alError(y instanceof Error ? y.message : 'No se pudo iniciar el pago'); setOcupado(false) }
  }
  return (
    <section className="tarjeta">
      <div className="fila" style={{ justifyContent: 'space-between' }}>
        <strong>{nombre ?? (p.sinEnvio ? 'Equipo que ya tenías' : 'Equipo')} · {pesos(p.monto)} {porPeriodo(p.meses)}</strong>
        <span className={`etiqueta ${estado[1]}`}>{estado[0]}</span>
      </div>
      <p className="sub chico">
        Pedido el {fechaHora(p.creadoEn)}{p.pagadoEn ? ` · pagado el ${fechaHora(p.pagadoEn)}` : ''}
        {p.proximoCobro && p.estado === 'activa' ? ` · se renueva el ${fechaCalendario(p.proximoCobro)}` : ''}
        {p.graciaHasta && p.estado === 'pago_rechazado' ? ` · si no se cobra, se corta el ${fechaCalendario(p.graciaHasta)}` : ''}
        {p.licencia ? ` · licencia ${p.licencia.codigo}` : ''}
      </p>
      {p.despacho ? <p>Salió por <strong>{p.despacho.empresa}</strong>, seguimiento <strong>{p.despacho.seguimiento}</strong>{p.entregadoEn ? ' · entregado' : ''}.</p>
        : pagado && p.envio && !p.sinEnvio ? <p className="sub">Ya tenemos los datos de envío: te avisamos por email cuando salga.</p> : null}
      {p.sinEnvio ? <p className="sub chico">Sin envío: es un equipo que ya tenías.</p> : pagado && (!p.envio || editando) && !p.despacho
        ? <FormEnvio p={p} e={e} alGuardar={async t => { setEditando(false); await alCambiar(t) }} alError={alError} />
        : p.envio && !p.despacho ? <p className="chico">Envío a: {p.envio.nombre}, {p.envio.direccion}, {p.envio.localidad}, {p.envio.provincia} ({p.envio.codigoPostal}). <button type="button" className="boton" onClick={() => setEditando(true)}>Corregir</button></p> : null}
      <div className="fila" style={{ marginTop: 8 }}>
        {p.puedePagar && <button type="button" className="boton boton-principal" disabled={ocupado || !e.pagoDisponible} onClick={() => void pagar()}>Terminar el pago con Mercado Pago</button>}
        {p.arrepentimiento?.abierto && <button type="button" className="boton" disabled={ocupado} onClick={() => void baja('arrepentimiento')}>Me arrepiento{p.arrepentimiento.hasta ? ` (hasta el ${fechaCalendario(p.arrepentimiento.hasta)})` : ''}</button>}
        {p.puedeBaja && pagado && <button type="button" className="boton boton-peligro" disabled={ocupado} onClick={() => void baja('baja')}>Dar de baja</button>}
      </div>
    </section>
  )
}

const PROVINCIAS = ['Buenos Aires', 'Ciudad Autónoma de Buenos Aires', 'Catamarca', 'Chaco', 'Chubut', 'Córdoba', 'Corrientes', 'Entre Ríos', 'Formosa', 'Jujuy', 'La Pampa', 'La Rioja', 'Mendoza', 'Misiones', 'Neuquén', 'Río Negro', 'Salta', 'San Juan', 'San Luis', 'Santa Cruz', 'Santa Fe', 'Santiago del Estero', 'Tierra del Fuego', 'Tucumán']

function FormEnvio({ p, e, alGuardar, alError }: { p: Pedido; e: Estado; alGuardar: (t: string) => Promise<void>; alError: (t: string) => void }) {
  const base = p.envio ?? e.cliente.envio
  const fiscal = e.cliente.fiscal
  const [f, setF] = useState({
    nombre: base?.nombre ?? fiscal?.nombre ?? e.cliente.nombre ?? '', docTipo: fiscal?.docTipo ?? 'DNI', docNro: fiscal?.docNro ?? '', condicionIva: fiscal?.condicionIva ?? 'CONSUMIDOR_FINAL',
    telefono: base?.telefono ?? '', direccion: base?.direccion ?? '', localidad: base?.localidad ?? '', provincia: base?.provincia ?? '', codigoPostal: base?.codigoPostal ?? '', aclaracion: base?.aclaracion ?? '',
  })
  const [ocupado, setOcupado] = useState(false)
  const campo = (k: keyof typeof f, etiqueta: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div><label htmlFor={`env-${p.id}-${k}`}>{etiqueta}</label><input id={`env-${p.id}-${k}`} value={f[k]} onChange={x => setF({ ...f, [k]: x.target.value })} {...extra} /></div>
  )
  async function guardar() {
    setOcupado(true)
    try {
      await pedirCliente(`/pedidos/${p.id}/envio`, { metodo: 'PUT', cuerpo: { ...f, condicionIva: f.docTipo === 'DNI' ? 'CONSUMIDOR_FINAL' : f.condicionIva, aclaracion: f.aclaracion || null } })
      await alGuardar('Datos de envío guardados. Te avisamos por email cuando salga el equipo.')
    } catch (x) { alError(x instanceof Error ? x.message : 'No se pudo guardar') } finally { setOcupado(false) }
  }
  return (
    <div className="despacho">
      <h3>Datos de envío y de factura</h3>
      <div className="grilla-campos">
        {campo('nombre', 'Nombre y apellido o razón social', { autoComplete: 'name' })}
        <div><label htmlFor={`env-${p.id}-doc`}>DNI o CUIT</label>
          <select id={`env-${p.id}-doc`} value={f.docTipo} onChange={x => setF({ ...f, docTipo: x.target.value as 'DNI' | 'CUIT' })}><option value="DNI">DNI</option><option value="CUIT">CUIT</option></select></div>
        {campo('docNro', f.docTipo === 'DNI' ? 'Número de DNI' : 'CUIT', { inputMode: 'numeric' })}
        {f.docTipo === 'CUIT' && <div><label htmlFor={`env-${p.id}-iva`}>Condición frente al IVA</label>
          <select id={`env-${p.id}-iva`} value={f.condicionIva} onChange={x => setF({ ...f, condicionIva: x.target.value })}>
            <option value="CONSUMIDOR_FINAL">Elegí…</option><option value="RESPONSABLE_INSCRIPTO">Responsable inscripto</option><option value="MONOTRIBUTO">Monotributo</option><option value="EXENTO">Exento</option>
          </select></div>}
        {campo('telefono', 'Teléfono', { inputMode: 'tel', autoComplete: 'tel' })}
        {campo('direccion', 'Dirección (calle, número, piso)', { autoComplete: 'street-address' })}
        {campo('localidad', 'Localidad', { autoComplete: 'address-level2' })}
        <div><label htmlFor={`env-${p.id}-prov`}>Provincia</label>
          <select id={`env-${p.id}-prov`} value={f.provincia} onChange={x => setF({ ...f, provincia: x.target.value })}><option value="">Elegí…</option>{PROVINCIAS.map(x => <option key={x} value={x}>{x}</option>)}</select></div>
        {campo('codigoPostal', 'Código postal', { autoComplete: 'postal-code' })}
      </div>
      <label htmlFor={`env-${p.id}-acl`}>Aclaración u horario de entrega (opcional)</label>
      <textarea id={`env-${p.id}-acl`} value={f.aclaracion} onChange={x => setF({ ...f, aclaracion: x.target.value })} maxLength={300} style={{ minHeight: 60 }} />
      <button type="button" className="boton boton-principal" style={{ marginTop: 10 }} disabled={ocupado} onClick={() => void guardar()}>Guardar</button>
    </div>
  )
}

/** Los equipos que ya tiene (sin envío): cada uno es una compra, con su botón de pago. */
function SuscribirExistentes({ e, alError }: { e: Estado; alError: (t: string) => void }) {
  const [acepto, setAcepto] = useState(false)
  const [ocupado, setOcupado] = useState<string | null>(null)
  async function pagar(equipo: string) {
    setOcupado(equipo)
    try {
      await comprar({ terminos: e.terminos.version, equipo })
    } catch (x) {
      alError(x instanceof Error ? x.message : 'No se pudo iniciar el pago')
      setOcupado(null)
    }
  }
  return (
    <section className="tarjeta" aria-labelledby="t-existentes">
      <h2 id="t-existentes">Suscribir los equipos que ya tenés</h2>
      <p className="sub">Sin envío ni instalación: siguen funcionando como hasta ahora. {pesos(e.precio.precioPeriodo)} {porPeriodo(e.precio.meses)} cada uno, de a uno: cada equipo tiene su propia suscripción.{e.cliente.gratisHasta ? ` El año pago empieza el ${fechaCalendario(e.cliente.gratisHasta)}, cuando termina el sin cargo.` : ''}</p>
      <label className="check"><input type="checkbox" checked={acepto} onChange={x => setAcepto(x.target.checked)} /> <span>Acepto los <a href="/legales/terminos" target="_blank" rel="noopener">términos</a> y la <a href="/legales/privacidad" target="_blank" rel="noopener">privacidad</a>.</span></label>
      <ul className="lista-simple">{e.equiposParaSuscribir.map(x => (
        <li key={x.id} className="fila" style={{ justifyContent: 'space-between' }}>
          <span>{x.nombre ? `${x.nombre} (${x.id})` : x.id}</span>
          <button type="button" className="boton boton-principal" disabled={!acepto || !!ocupado} onClick={() => void pagar(x.id)}>{ocupado === x.id ? 'Yendo a Mercado Pago…' : 'Suscribir'}</button>
        </li>
      ))}</ul>
    </section>
  )
}

function FormFactura({ alGuardar, alError }: { alGuardar: (t: string) => Promise<void>; alError: (t: string) => void }) {
  const [f, setF] = useState({ nombre: '', docTipo: 'DNI', docNro: '', condicionIva: 'CONSUMIDOR_FINAL' })
  const [ocupado, setOcupado] = useState(false)
  async function guardar() {
    setOcupado(true)
    try {
      await pedirCliente('/factura', { metodo: 'PUT', cuerpo: { ...f, condicionIva: f.docTipo === 'DNI' ? 'CONSUMIDOR_FINAL' : f.condicionIva } })
      await alGuardar('Datos de factura guardados.')
    } catch (x) { alError(x instanceof Error ? x.message : 'No se pudo guardar') } finally { setOcupado(false) }
  }
  return (
    <section className="tarjeta">
      <h2>Datos de factura</h2>
      <div className="grilla-campos">
        <div><label htmlFor="fac-nombre">Nombre y apellido o razón social</label><input id="fac-nombre" value={f.nombre} onChange={x => setF({ ...f, nombre: x.target.value })} /></div>
        <div><label htmlFor="fac-doc">DNI o CUIT</label><select id="fac-doc" value={f.docTipo} onChange={x => setF({ ...f, docTipo: x.target.value })}><option value="DNI">DNI</option><option value="CUIT">CUIT</option></select></div>
        <div><label htmlFor="fac-nro">Número</label><input id="fac-nro" inputMode="numeric" value={f.docNro} onChange={x => setF({ ...f, docNro: x.target.value })} /></div>
        {f.docTipo === 'CUIT' && <div><label htmlFor="fac-iva">Condición frente al IVA</label>
          <select id="fac-iva" value={f.condicionIva} onChange={x => setF({ ...f, condicionIva: x.target.value })}>
            <option value="CONSUMIDOR_FINAL">Elegí…</option><option value="RESPONSABLE_INSCRIPTO">Responsable inscripto</option><option value="MONOTRIBUTO">Monotributo</option><option value="EXENTO">Exento</option>
          </select></div>}
      </div>
      <button type="button" className="boton boton-principal" style={{ marginTop: 10 }} disabled={ocupado} onClick={() => void guardar()}>Guardar</button>
    </section>
  )
}
