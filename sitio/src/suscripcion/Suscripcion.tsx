// Mi suscripción (decisiones de Eric del 08/12/2026). El botón "Agregar" de la app trae acá: cantidad de equipos,
// total anual y pago con Mercado Pago (suscripción anual, como las cajas de Ticketya). Después, los datos de envío y
// de factura. Y el estado de cada pedido (pago, despacho con el seguimiento, licencias), las facturas, el
// arrepentimiento y la baja. Todo lo decide el servidor (/api/cliente); la sesión es la de la app (mismo dominio).
import { useCallback, useEffect, useState } from 'react'
import { fechaCalendario, fechaHora, pesos } from '../lib/fecha'
import { totalPedido, type DescuentoCantidad } from '../../../servidor/src/comercial/precio'
import { ErrorCliente, pedirCliente, tokenDeLaApp } from './clienteApi'
import { imprimirFactura, type FacturaVista } from './factura'

interface Envio { nombre: string; telefono: string; direccion: string; localidad: string; provincia: string; codigoPostal: string; aclaracion: string | null }
interface Fiscal { nombre: string; docTipo: 'DNI' | 'CUIT'; docNro: string; condicionIva: string }
interface Pedido {
  id: string; cantidad: number; total: number; descuentoPct: number; estado: string; creadoEn: string; sinEnvio: boolean; pagadoEn: string | null; proximoCobro: string | null
  graciaHasta: string | null; envio: Envio | null; despacho: { empresa: string | null; seguimiento: string | null; en: string } | null; entregadoEn: string | null
  licencias: { codigo: string; serie: string | null; estado: string }[]; arrepentimiento: { abierto: boolean; hasta: string | null } | null; puedeBaja: boolean
}
interface Estado {
  cliente: { nombre: string | null; mail: string; origen: string; gratisHasta: string | null; suspendido: boolean; fiscal: Fiscal | null; envio: Envio | null }
  terminos: { version: string; pendiente: boolean }
  acceso: { suspendida: boolean; vencidos: { id: string; nombre: string | null }[]; porCortar: { corteEl: string; equipos: string[] }[]; finSinCargo: { fecha: string; equipos: string[] } | null }
  precio: { precioMensual: number; meses: number; precioPeriodo: number; descuentos: DescuentoCantidad[]; maxPorPedido: number; diasArrepentimiento: number }
  pagoDisponible: boolean
  equiposParaSuscribir: { id: string; nombre: string | null }[]
  pedidos: Pedido[]
  facturas: FacturaVista[]
}

const ESTADO_PEDIDO: Record<string, [string, string]> = {
  pendiente_pago: ['Esperando el pago', 'e-sin_uso'], activa: ['Activa', 'e-ok'], pago_rechazado: ['Cobro rechazado', 'e-falta'],
  cortada: ['Vencida por falta de pago', 'e-error'], suspendida: ['Suspendida', 'e-error'], cancelada: ['Dada de baja', 'e-sin_uso'],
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

  return (
    <Marco>
      {mensaje && <p className={`aviso aviso-${mensaje.tipo}`} role="status">{mensaje.texto}</p>}
      {pedidoNuevo && (pedidoNuevo.pagadoEn || pedidoNuevo.estado === 'activa'
        ? <p className="aviso aviso-ok" role="status">¡Listo! Tu suscripción por {pedidoNuevo.cantidad === 1 ? '1 equipo' : `${pedidoNuevo.cantidad} equipos`} está activa. {pedidoNuevo.envio ? '' : 'Ahora cargá los datos de envío para que te lo mandemos.'}</p>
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
      {e.pagoDisponible && e.equiposParaSuscribir.length > 0 && <SuscribirExistentes e={e} alError={t => setMensaje({ tipo: 'error', texto: t })} />}
      {e.pagoDisponible && <AgregarEquipos e={e} alError={t => setMensaje({ tipo: 'error', texto: t })} />}
      {e.pedidos.some(p => p.sinEnvio && p.pagadoEn) && !e.cliente.fiscal && <FormFactura alGuardar={async t => { setMensaje({ tipo: 'ok', texto: t }); await cargar() }} alError={t => setMensaje({ tipo: 'error', texto: t })} />}
      {e.pedidos.length > 0 && <h2 style={{ marginTop: 20 }}>Mis pedidos</h2>}
      {e.pedidos.map(p => <PedidoCliente key={p.id} p={p} e={e} alCambiar={async (t) => { setMensaje({ tipo: 'ok', texto: t }); await cargar() }} alError={t => setMensaje({ tipo: 'error', texto: t })} />)}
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
  return (
    <>
      {a.vencidos.length > 0 && <p className="aviso aviso-error">La suscripción de {a.vencidos.map(v => v.nombre ?? v.id).join(', ')} está vencida: no se ven sus datos ni llegan sus avisos. Si el cobro fue rechazado, revisá el medio de pago en Mercado Pago (lo vuelve a intentar solo); si querés volver a contratar, hacé un pedido nuevo abajo.</p>}
      {a.finSinCargo && <p className="aviso aviso-error">El {fechaCalendario(a.finSinCargo.fecha)} termina el año sin cargo de {a.finSinCargo.equipos.join(', ')}. Suscribilos abajo para que sigan avisando: es sin envío y el año pago empieza cuando termina el sin cargo.</p>}
      {a.porCortar.map((p, i) => <p key={i} className="aviso aviso-error">No pudimos cobrar la suscripción de {p.equipos.join(', ') || 'tus equipos'}: si no se regulariza, el {fechaHora(p.corteEl).slice(0, 10)} se cortan sus avisos y sus datos. Revisá el medio de pago en Mercado Pago.</p>)}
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

function AgregarEquipos({ e, alError }: { e: Estado; alError: (t: string) => void }) {
  const [cantidad, setCantidad] = useState(1)
  const [acepto, setAcepto] = useState(false)
  const [otroMail, setOtroMail] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const t = totalPedido(cantidad, e.precio)
  const anual = e.precio.meses === 12

  async function pagar() {
    setOcupado(true)
    try {
      const r = await pedirCliente<{ initPoint: string }>('/pedidos', { metodo: 'POST', cuerpo: { cantidad, terminos: e.terminos.version, emailMercadoPago: otroMail.trim() || null } })
      window.location.assign(r.initPoint)
    } catch (x) {
      alError(x instanceof Error ? x.message : 'No se pudo iniciar el pago')
      setOcupado(false)
    }
  }

  if (e.cliente.suspendido) return null
  return (
    <section className="tarjeta" aria-labelledby="t-agregar">
      <h2 id="t-agregar">Agregar equipos</h2>
      <p className="sub">{pesos(e.precio.precioMensual)} por mes por equipo, {anual ? 'cobrado por año adelantado' : `cobrado cada ${e.precio.meses} meses`}. El equipo va en comodato y el envío es gratis a todo el país. La suscripción se renueva sola {anual ? 'cada año' : ''} y te avisamos antes.</p>
      {e.precio.descuentos.length > 0 && <p className="sub chico">Descuentos: {e.precio.descuentos.map(d => `desde ${d.desde} equipos, ${d.porcentaje} %`).join(' · ')}.</p>}
      <div className="cantidad" role="group" aria-label="Cantidad de equipos">
        <button type="button" className="boton boton-icono" aria-label="Uno menos" disabled={cantidad <= 1} onClick={() => setCantidad(cantidad - 1)}>−</button>
        <input aria-label="Cantidad" inputMode="numeric" value={cantidad} onChange={x => { const n = Number(x.target.value.replace(/\D/g, '')); if (n >= 1 && n <= e.precio.maxPorPedido) setCantidad(n) }} />
        <button type="button" className="boton boton-icono" aria-label="Uno más" disabled={cantidad >= e.precio.maxPorPedido} onClick={() => setCantidad(cantidad + 1)}>+</button>
        <span>{cantidad === 1 ? 'equipo' : 'equipos'}</span>
      </div>
      <p style={{ marginTop: 12 }}>Total {anual ? 'por año' : `cada ${e.precio.meses} meses`}: <span className="total-grande">{pesos(t.total)}</span>
        {t.descuento > 0 && <span className="sub chico"> ({pesos(t.subtotal)} − {t.descuentoPct} %)</span>}</p>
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
  const estado = ESTADO_PEDIDO[p.estado] ?? [p.estado, 'e-sin_uso']
  const pagado = !!p.pagadoEn
  async function baja(tipo: 'arrepentimiento' | 'baja') {
    const texto = tipo === 'arrepentimiento'
      ? '¿Te arrepentís de esta suscripción? La cancelamos y te devolvemos todo lo pagado. Si el equipo ya salió, coordinamos su devolución sin cargo.'
      : '¿Dar de baja esta suscripción? No se cobra más; el servicio sigue hasta el fin del año pago y después el equipo se devuelve (comodato).'
    if (!window.confirm(texto)) return
    setOcupado(true)
    try {
      const r = await pedirCliente<{ estado: string }>('/baja', { metodo: 'POST', cuerpo: { tipo, pedidoId: p.id } })
      await alCambiar(r.estado === 'procesada' ? 'Hecho. Te mandamos un email con todo lo que se hizo.' : 'Lo recibimos: se completa solo en unos minutos y te llega un email.')
    } catch (x) { alError(x instanceof Error ? x.message : 'No se pudo') } finally { setOcupado(false) }
  }
  return (
    <section className="tarjeta">
      <div className="fila" style={{ justifyContent: 'space-between' }}>
        <strong>{p.cantidad === 1 ? '1 equipo' : `${p.cantidad} equipos`}{p.sinEnvio ? ' que ya tenías' : ''} · {pesos(p.total)} por año</strong>
        <span className={`etiqueta ${estado[1]}`}>{estado[0]}</span>
      </div>
      <p className="sub chico">Pedido el {fechaHora(p.creadoEn)}{p.pagadoEn ? ` · pagado el ${fechaHora(p.pagadoEn)}` : ''}{p.proximoCobro && p.estado === 'activa' ? ` · se renueva el ${fechaCalendario(p.proximoCobro)}` : ''}</p>
      {p.despacho ? <p>Salió por <strong>{p.despacho.empresa}</strong>, seguimiento <strong>{p.despacho.seguimiento}</strong>{p.entregadoEn ? ' · entregado' : ''}.</p>
        : pagado && p.envio ? <p className="sub">Ya tenemos los datos de envío: te avisamos por email cuando salga.</p> : null}
      {p.sinEnvio ? <p className="sub chico">Sin envío: son los equipos que ya tenías.</p> : pagado && (!p.envio || editando) && !p.despacho
        ? <FormEnvio p={p} e={e} alGuardar={async t => { setEditando(false); await alCambiar(t) }} alError={alError} />
        : p.envio && !p.despacho ? <p className="chico">Envío a: {p.envio.nombre}, {p.envio.direccion}, {p.envio.localidad}, {p.envio.provincia} ({p.envio.codigoPostal}). <button type="button" className="boton" onClick={() => setEditando(true)}>Corregir</button></p> : null}
      {p.licencias.length > 0 && (
        <details>
          <summary className="sub chico">Licencias ({p.licencias.length})</summary>
          <ul className="lista-simple">{p.licencias.map(l => <li key={l.codigo} className="chico"><span className="codigo-licencia">{l.codigo}</span>{l.serie ? ` · equipo ${l.serie}` : ''} · {l.estado === 'activa' ? 'activo' : l.estado === 'despachada' ? 'despachado' : l.estado === 'baja' ? 'de baja' : 'por despachar'}</li>)}</ul>
        </details>
      )}
      <div className="fila" style={{ marginTop: 8 }}>
        {p.arrepentimiento?.abierto && <button type="button" className="boton" disabled={ocupado} onClick={() => void baja('arrepentimiento')}>Me arrepiento{p.arrepentimiento.hasta ? ` (hasta el ${fechaCalendario(p.arrepentimiento.hasta)})` : ''}</button>}
        {p.puedeBaja && <button type="button" className="boton boton-peligro" disabled={ocupado} onClick={() => void baja('baja')}>Dar de baja</button>}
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

function SuscribirExistentes({ e, alError }: { e: Estado; alError: (t: string) => void }) {
  const [elegidos, setElegidos] = useState<string[]>(e.equiposParaSuscribir.map(x => x.id))
  const [acepto, setAcepto] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const t = elegidos.length ? totalPedido(elegidos.length, e.precio) : null
  async function pagar() {
    setOcupado(true)
    try {
      const r = await pedirCliente<{ initPoint: string }>('/pedidos', { metodo: 'POST', cuerpo: { cantidad: elegidos.length, equipos: elegidos, terminos: e.terminos.version } })
      window.location.assign(r.initPoint)
    } catch (x) {
      alError(x instanceof Error ? x.message : 'No se pudo iniciar el pago')
      setOcupado(false)
    }
  }
  return (
    <section className="tarjeta" aria-labelledby="t-existentes">
      <h2 id="t-existentes">Suscribir los equipos que ya tenés</h2>
      <p className="sub">Sin envío ni instalación: siguen funcionando como hasta ahora.{e.cliente.gratisHasta ? ` El año pago empieza el ${fechaCalendario(e.cliente.gratisHasta)}, cuando termina el sin cargo.` : ''}</p>
      {e.equiposParaSuscribir.map(x => (
        <label key={x.id} className="check"><input type="checkbox" checked={elegidos.includes(x.id)} onChange={c => setElegidos(c.target.checked ? [...elegidos, x.id] : elegidos.filter(y => y !== x.id))} /> {x.nombre ? `${x.nombre} (${x.id})` : x.id}</label>
      ))}
      {t && <p>Total por año: <span className="total-grande">{pesos(t.total)}</span>{t.descuento > 0 && <span className="sub chico"> ({pesos(t.subtotal)} − {t.descuentoPct} %)</span>}</p>}
      <label className="check"><input type="checkbox" checked={acepto} onChange={x => setAcepto(x.target.checked)} /> <span>Acepto los <a href="/legales/terminos" target="_blank" rel="noopener">términos</a> y la <a href="/legales/privacidad" target="_blank" rel="noopener">privacidad</a>.</span></label>
      <button type="button" className="boton boton-principal" style={{ marginTop: 10 }} disabled={!acepto || ocupado || !elegidos.length} onClick={() => void pagar()}>{ocupado ? 'Yendo a Mercado Pago…' : 'Pagar con Mercado Pago'}</button>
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
