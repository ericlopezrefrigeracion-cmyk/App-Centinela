// Clientes (08/12/2026, como Al toque y Ticketya): métricas arriba, la lista con filtros y la ficha de cada uno con sus
// datos, pedidos (cada equipo con su suscripción de Mercado Pago desde el 15/12/2026: estado, pagos, licencia,
// suspender, reactivar y dar de baja por equipo; envío y despacho por pedido), pagos, facturas, estado de la cuenta
// (suspender, reactivar, acceso), bajas, lo que falta aplicar en Telemet y la actividad. Toda acción queda en la
// actividad del servidor.
import { GuiaAyuda } from '../componentes/GuiaAyuda'
import { useCallback, useState } from 'react'
import { IndicadorActualizacion, useActualizacion } from '../componentes/IndicadorActualizacion'
import { Icono } from '../componentes/iconos'
import { api } from '../lib/api'
import { fechaCalendario, fechaHora, pesos } from '../lib/fecha'
import { navegar } from '../lib/navegacion'
import { imprimirFactura, type FacturaVista } from '../suscripcion/factura'
import { WhatsAppDelCliente } from './Avisos'

type EstadoCliente = 'eliminado' | 'suspendido' | 'cortado' | 'pago_rechazado' | 'al_dia' | 'pago_en_curso' | 'sin_cargo' | 'baja' | 'sin_pedidos'
export const TEXTO_ESTADO: Record<EstadoCliente, [string, string]> = {
  eliminado: ['Eliminado', 'e-sin_uso'], suspendido: ['Suspendido', 'e-error'], cortado: ['Cortado por falta de pago', 'e-error'],
  pago_rechazado: ['Cobro rechazado', 'e-falta'], al_dia: ['Al día', 'e-ok'], pago_en_curso: ['Pago sin terminar', 'e-sin_uso'],
  sin_cargo: ['Año sin cargo', 'e-ok'], baja: ['De baja', 'e-sin_uso'], sin_pedidos: ['Sin pedidos', 'e-sin_uso'],
}
const TEXTO_SUSCRIPCION: Record<string, string> = {
  pendiente_pago: 'Esperando el pago', activa: 'Activa', pago_rechazado: 'Cobro rechazado', cortada: 'Cortada por falta de pago',
  suspendida: 'Suspendida', cancelada: 'Dada de baja', abandonada: 'Sin pagar (abandonada)',
}
const TEXTO_LICENCIA: Record<string, string> = { por_despachar: 'Por despachar', despachada: 'Despachada', activa: 'Activa', baja: 'De baja' }

interface Metricas {
  clientes: number; existentes: number; sinCargo: number; pagando: number; equiposPagos: number; licenciasActivas: number; porActivar: number; porDespachar: number
  ingresoAnual: number; cobradoMes: number; cobradoAnio: number; devuelto: number; rechazados: number; cortados: number; checkoutsAbiertos: number
  mpPendientes: number; facturasConProblema: number; bajasConError: number; bajasMes: number; telemetPendientes: number
}
interface FilaCliente {
  id: string; mail: string; nombre: string | null; telefono: string | null; origen: 'existente' | 'nuevo'; gratisHasta: string | null; estado: EstadoCliente
  acceso: 'activo' | 'cortado'; equipos: number; activas: number; porDespachar: number; cobrado: number; proximoCobro: string | null; problemas: number
  prueba: boolean; ultimaVisita: string | null; creadoEn: string
}
const FILTROS = [['todos', 'Todos'], ['por_despachar', 'Por despachar'], ['problemas', 'Con algo pendiente'], ['con_pedidos', 'Con pedidos'], ['existentes', 'Clientes de antes'], ['prueba', 'De prueba'], ['eliminados', 'Eliminados']] as const

export function Clientes({ id, alCambiar }: { id: string | null; alCambiar: () => void }) {
  return id ? <Ficha id={id} alCambiar={alCambiar} /> : <Lista />
}

function Lista() {
  const [filtro, setFiltro] = useState<(typeof FILTROS)[number][0]>('todos')
  const [lista, setLista] = useState<FilaCliente[]>([])
  const [m, setM] = useState<Metricas | null>(null)
  const [buscar, setBuscar] = useState('')
  const cargar = useCallback(async () => {
    const [l, met] = await Promise.all([api<{ clientes: FilaCliente[] }>(`/admin/clientes?filtro=${filtro}`), api<Metricas>('/admin/comercial/metricas')])
    setLista(l.clientes); setM(met)
  }, [filtro])
  const act = useActualizacion(cargar, 60_000, ['clientes'])
  const q = buscar.trim().toLowerCase()
  const vistos = q ? lista.filter(c => `${c.mail} ${c.nombre ?? ''} ${c.telefono ?? ''}`.toLowerCase().includes(q)) : lista

  return (
    <>
      <div className="encabezado">
        <div><h1>Clientes</h1><p className="sub">Lo comercial de Centinela: suscripciones anuales, equipos, cobros y facturas. La cuenta y los equipos siguen siendo de Telemet.</p></div>
        <IndicadorActualizacion {...act} />
      </div>
      <GuiaAyuda titulo="Qué se hace en Clientes" acciones={[
        { boton: 'Filtros y buscador', hace: 'Muestran solo los clientes en ese estado (por ejemplo, los que hay que despachar) o los que coinciden con un mail, nombre o teléfono.' },
        { boton: 'Tocar un cliente', hace: 'Abre su ficha: datos, equipos pedidos, pagos, facturas, bajas, acceso y su actividad.' },
        { boton: 'Actualizar', hace: 'Vuelve a pedir la lista (igual se actualiza sola cada minuto).' },
      ]}>
        <p>Lo comercial de Centinela: cada cliente con sus suscripciones anuales (una por equipo, cada una con su cobro de Mercado Pago y su factura de ARCA por cobro). Arriba, las métricas del negocio. La cuenta y los equipos siguen viviendo en Telemet: borrar acá no borra la cuenta de la app.</p>
      </GuiaAyuda>
      {m && (
        <div className="metricas" role="list" aria-label="Métricas">
          <Metrica t="Ingreso anual" v={pesos(m.ingresoAnual)} d={`${m.pagando} ${m.pagando === 1 ? 'cliente pagando' : 'clientes pagando'}`} />
          <Metrica t="Cobrado este mes" v={pesos(m.cobradoMes)} d={`En el año: ${pesos(m.cobradoAnio)}`} />
          <Metrica t="Equipos pagos" v={String(m.equiposPagos)} d={`${m.licenciasActivas} activos · ${m.porActivar} por activar`} />
          <Metrica t="Por despachar" v={String(m.porDespachar)} d="Equipos pagos sin despachar" alerta={m.porDespachar > 0} />
          <Metrica t="Clientes" v={String(m.clientes)} d={`${m.existentes} de antes · ${m.sinCargo} con el año sin cargo`} />
          <Metrica t="Cobros con problema" v={String(m.rechazados + m.cortados)} d={`${m.rechazados} rechazados · ${m.cortados} cortados`} alerta={m.rechazados + m.cortados > 0} />
          <Metrica t="Pendiente con Mercado Pago" v={String(m.mpPendientes)} d={`${m.checkoutsAbiertos} ${m.checkoutsAbiertos === 1 ? 'equipo' : 'equipos'} sin pagar todavía`} alerta={m.mpPendientes > 0} />
          <Metrica t="Facturas con problema" v={String(m.facturasConProblema)} d="Pendientes o rechazadas por ARCA" alerta={m.facturasConProblema > 0} />
          <Metrica t="Bajas del mes" v={String(m.bajasMes)} d={`${m.bajasConError} con error · devuelto ${pesos(m.devuelto)}`} alerta={m.bajasConError > 0} />
          <Metrica t="Falta aplicar en Telemet" v={String(m.telemetPendientes)} d="Cortes y devoluciones de acceso (falta el endpoint)" />
        </div>
      )}
      <div className="filtros" role="group" aria-label="Filtro">
        {FILTROS.map(([f, texto]) => <button key={f} type="button" className="filtro" aria-pressed={filtro === f} onClick={() => setFiltro(f)}>{texto}</button>)}
      </div>
      <label htmlFor="buscar-cliente" className="sr-solo">Buscar</label>
      <input id="buscar-cliente" type="search" placeholder="Buscar por email, nombre o teléfono" value={buscar} onChange={e => setBuscar(e.target.value)} style={{ marginBottom: 12 }} />
      <div className="tarjeta desplazable-x">
        {vistos.length === 0 ? <p className="sub">No hay clientes con este filtro. Aparecen solos cuando abren la app o la página de compra.</p> : (
          <table className="tabla">
            <thead><tr><th>Cliente</th><th>Estado</th><th>Equipos</th><th>Cobrado</th><th>Próximo cobro</th></tr></thead>
            <tbody>
              {vistos.map(c => (
                <tr key={c.id} className="fila-tocable" onClick={() => navegar(`/admin/clientes/${c.id}`)}>
                  <td>
                    <a href={`/admin/clientes/${c.id}`} onClick={e => { e.preventDefault(); navegar(`/admin/clientes/${c.id}`) }}><strong>{c.nombre ?? c.mail}</strong></a>
                    <br /><span className="sub chico">{c.mail}</span>
                    {c.origen === 'existente' && <><br /><span className="sub chico">Cliente de antes{c.gratisHasta ? ` · sin cargo hasta ${fechaCalendario(c.gratisHasta)}` : ''}</span></>}
                  </td>
                  <td><span className={`etiqueta ${TEXTO_ESTADO[c.estado][1]}`}>{TEXTO_ESTADO[c.estado][0]}</span>{c.problemas > 0 && <><br /><span className="sub chico">{c.problemas} para revisar</span></>}{c.prueba && <><br /><span className="etiqueta e-falta">De prueba</span></>}</td>
                  <td>{c.equipos}{c.activas < c.equipos && <span className="sub chico"> ({c.activas} activos)</span>}{c.porDespachar > 0 && <><br /><span className="etiqueta e-falta">Despachar</span></>}</td>
                  <td>{pesos(c.cobrado)}</td>
                  <td>{fechaCalendario(c.proximoCobro)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  )
}

function Metrica({ t, v, d, alerta }: { t: string; v: string; d: string; alerta?: boolean }) {
  return (
    <div className={`metrica${alerta ? ' metrica-alerta' : ''}`} role="listitem">
      <span className="sub chico">{t}</span>
      <strong className="metrica-valor">{v}</strong>
      <span className="sub chico">{d}</span>
    </div>
  )
}

// ─── Ficha ──────────────────────────────────────────────────────────────────────────────────────────────────────

interface Envio { nombre: string; telefono: string; direccion: string; localidad: string; provincia: string; codigoPostal: string; aclaracion: string | null }
interface Fiscal { nombre: string; docTipo: 'DNI' | 'CUIT'; docNro: string; condicionIva: string }
interface Licencia { id: string; codigo: string; serie: string | null; estado: string; activadaEn: string | null; activadaPor: string | null }
interface EquipoSuscripcion {
  id: string; numero: number; monto: number; estado: string; estadoAntesSuspension: string | null; suspendida: { en: string; motivo: string | null } | null
  equipoExistente: string | null; preapprovalId: string | null; pagadoEn: string | null; proximoCobro: string | null; graciaHasta: string | null
  canceladoEn: string | null; canceladoMotivo: string | null; mpPendiente: { accion: string; error: string | null; intentos: number; desde: string | null } | null
  cobrado: number; cobros: number; licencia: Licencia | null
}
interface Pedido {
  id: string; cantidad: number; precioMensual: number; meses: number; descuentoPct: number; total: number; emailPago: string | null; sinEnvio: boolean
  creadoEn: string; envio: Envio | null; envioCargado: string | null; despacho: { empresa: string | null; seguimiento: string | null; en: string | null; avisado: string | null }
  entregadoEn: string | null; equipos: EquipoSuscripcion[]
}
interface FichaDatos {
  cliente: {
    id: string; mail: string; telemetUsuarioId: string | null; nombre: string | null; apellido: string | null; telefono: string | null; origen: 'existente' | 'nuevo'; origenMotivo: string
    gratisHasta: string | null; avisoGratis: string | null; equiposTelemet: { id: string; nombre: string | null }[]; equiposVistos: string | null; ultimaVisita: string | null
    terminos: { version: string; en: string } | null; fiscal: Fiscal | null; envio: Envio | null; suspendido: { en: string; motivo: string } | null
    acceso: 'activo' | 'cortado'; accesoMotivo: string | null; accesoCambiado: string | null; notas: string | null; prueba: boolean; eliminado: string | null; creadoEn: string; estado: EstadoCliente
  }
  metricas: { cobrado: number; cobros: number; devuelto: number; equipos: number; activas: number; anual: number }
  pedidos: Pedido[]
  cobros: { id: string; suscripcionId: string; equipo: string | null; pagoId: string; monto: number; desde: string; hasta: string; devuelto: string | null; fecha: string }[]
  facturas: (FacturaVista & { motivo: string | null; estado: string })[]
  solicitudes: { id: string; tipo: string; estado: string; error: string | null; fecha: string }[]
  telemet: { id: string; estado: string; motivo: string; aplicado: string | null; fecha: string }[]
  actividad: { id: string; en: string; usuario: string | null; accion: string; detalle: unknown }[]
}

function Ficha({ id, alCambiar }: { id: string; alCambiar: () => void }) {
  const [d, setD] = useState<FichaDatos | null>(null)
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [editando, setEditando] = useState(false)
  const cargar = useCallback(async () => { setD(await api<FichaDatos>(`/admin/clientes/${id}`)) }, [id])
  const act = useActualizacion(cargar, 60_000, ['clientes'])

  async function hacer(ruta: string, metodo: string, cuerpo: unknown, exito: string, confirmar?: string): Promise<boolean> {
    if (ocupado || (confirmar && !window.confirm(confirmar))) return false
    setMensaje(null); setOcupado(true)
    try {
      const r = await api<{ errores?: string[]; resultado?: string; error?: string }>(ruta, { metodo, cuerpo })
      const errores = [...(r?.errores ?? []), ...(r?.resultado === 'error' && r.error ? [r.error] : [])]
      setMensaje(errores.length ? { tipo: 'error', texto: `${exito} Pero Mercado Pago falló: ${errores.join(' ')} Se reintenta solo; también podés tocar Reintentar.` } : { tipo: 'ok', texto: exito })
      await cargar(); alCambiar()
      return true
    } catch (e) {
      setMensaje({ tipo: 'error', texto: e instanceof Error ? e.message : 'No se pudo' })
      return false
    } finally { setOcupado(false) }
  }

  if (!d) return <p className="sub">Cargando…</p>
  const c = d.cliente
  const nombre = [c.nombre, c.apellido].filter(Boolean).join(' ') || c.mail
  return (
    <>
      <div className="encabezado">
        <div>
          <button type="button" className="boton" onClick={() => navegar('/admin/clientes')}><Icono nombre="volver" /> Clientes</button>
          <h1 style={{ marginTop: 10 }}>{nombre}</h1>
          <p className="sub"><a href={`mailto:${c.mail}`}>{c.mail}</a>{c.telefono ? ` · ${c.telefono}` : ''} · <span className={`etiqueta ${TEXTO_ESTADO[c.estado][1]}`}>{TEXTO_ESTADO[c.estado][0]}</span></p>
        </div>
        <IndicadorActualizacion {...act} />
      </div>
      <GuiaAyuda titulo="Qué se hace en la ficha" acciones={[
        { boton: 'Editar', hace: 'Cambia los datos del cliente, el fin del año sin cargo y las notas.' },
        { boton: 'Suspender / Reactivar (arriba)', hace: 'Toda la cuenta: Suspender pausa en Mercado Pago la suscripción de cada equipo y corta el acceso (le llega un mail con el motivo); Reactivar reanuda los cobros y devuelve el acceso. Un equipo suspendido aparte sigue suspendido.' },
        { boton: 'Eliminar', hace: 'Cancela en Mercado Pago la suscripción de cada equipo, borra los datos de envío y lo desactiva. Las facturas se conservan; la cuenta de Telemet no se toca.' },
        { boton: 'Suspender equipo / Reactivar equipo', hace: 'Un solo equipo: pausa (o reanuda) su suscripción en Mercado Pago y corta (o devuelve) sus avisos y sus datos. Los demás equipos siguen igual. Al cliente le llega un mail con el motivo.' },
        { boton: 'Dar de baja el equipo', hace: 'Cancela la suscripción de ese equipo en Mercado Pago: no se cobra más, sigue hasta el fin del año pago y después el equipo se devuelve (comodato). Los demás siguen igual. Le llega un mail.' },
        { boton: 'Despachar / Editar el despacho', hace: 'Cargás la empresa, el seguimiento y la serie de cada equipo pagado; al guardar, al cliente le llega el mail con el seguimiento. Si después paga otro equipo del pedido, aparece "por despachar" y lo sumás editando el despacho.' },
        { boton: 'Reenviar el seguimiento / Marcar entregado', hace: 'Vuelve a mandar el mail del envío; marcar entregado arranca los 10 días del arrepentimiento.' },
        { boton: 'Activar / Deshacer', hace: 'Activa a mano la licencia de un equipo que ya ves en la cuenta del cliente, o la vuelve a despachada.' },
        { boton: 'Reintentar con Mercado Pago / Reintentar (factura)', hace: 'Aparecen solo cuando algo falló: vuelve a intentar pausar o reanudar la suscripción de un equipo en Mercado Pago, o a pedir la factura a ARCA.' },
        { boton: 'Ver (factura)', hace: 'Abre la factura en A4 con el QR de ARCA para imprimirla o guardarla en PDF.' },
      ]}>
        <p>Todo lo de un cliente en una pantalla. Cada equipo tiene su propia suscripción anual de Mercado Pago (desde el 15/12/2026): se cobra, se suspende y se da de baja por separado, y cada cobro tiene su factura. El descuento por cantidad se fijó al comprar, en el monto de cada equipo. Cada acción queda en su actividad (abajo) y en la Bitácora.</p>
      </GuiaAyuda>
      {mensaje && <p className={`aviso aviso-${mensaje.tipo}`} role="status">{mensaje.texto}</p>}

      <div className="metricas" role="list" aria-label="Métricas del cliente">
        <Metrica t="Cobrado" v={pesos(d.metricas.cobrado)} d={`${d.metricas.cobros} ${d.metricas.cobros === 1 ? 'cobro' : 'cobros'}${d.metricas.devuelto ? ` · devuelto ${pesos(d.metricas.devuelto)}` : ''}`} />
        <Metrica t="Por año" v={pesos(d.metricas.anual)} d="Suscripciones activas" />
        <Metrica t="Equipos" v={String(d.metricas.equipos)} d={`${d.metricas.activas} activos`} />
        <Metrica t="Cliente desde" v={fechaHora(c.creadoEn).slice(0, 10)} d={`Última visita: ${fechaHora(c.ultimaVisita)}`} />
      </div>

      <section className="tarjeta">
        <h2>Datos</h2>
        {editando ? <EditarCliente c={c} ocupado={ocupado} alCerrar={() => setEditando(false)}
          alGuardar={cambios => void hacer(`/admin/clientes/${c.id}`, 'PATCH', cambios, 'Guardado.').then(ok => { if (ok) setEditando(false) })} /> : (
          <>
            <dl className="datos">
              <dt>Origen</dt><dd>{c.origen === 'existente' ? 'Cliente que Telemet ya tenía' : 'Nuevo'} <span className="sub chico">({c.origenMotivo})</span></dd>
              <dt>Año sin cargo</dt><dd>{c.gratisHasta ? `Hasta el ${fechaCalendario(c.gratisHasta)}${c.avisoGratis ? ` · avisado el ${fechaHora(c.avisoGratis)}` : ''}` : 'No'}</dd>
              <dt>Términos</dt><dd>{c.terminos ? `Versión ${c.terminos.version}, aceptada el ${fechaHora(c.terminos.en)}` : 'Todavía no los aceptó'}</dd>
              <dt>Factura a</dt><dd>{c.fiscal ? `${c.fiscal.nombre} · ${c.fiscal.docTipo} ${c.fiscal.docNro} · ${c.fiscal.condicionIva.replace(/_/g, ' ').toLowerCase()}` : 'Sin datos (factura a consumidor final)'}</dd>
              <dt>Equipos en Telemet</dt><dd>{c.equiposTelemet.length ? c.equiposTelemet.map(e => `${e.id}${e.nombre ? ` (${e.nombre})` : ''}`).join(', ') : 'Ninguno'} <span className="sub chico">visto {fechaHora(c.equiposVistos)}</span></dd>
              <dt>Acceso</dt><dd>{c.acceso === 'activo' ? 'Activo' : <span className="etiqueta e-error">Cortado</span>}{c.accesoMotivo ? ` · ${c.accesoMotivo}` : ''}{c.accesoCambiado ? ` · ${fechaHora(c.accesoCambiado)}` : ''}</dd>
              {c.notas && <><dt>Notas</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{c.notas}</dd></>}
            </dl>
            <div className="fila" style={{ marginTop: 10 }}>
              <button type="button" className="boton" onClick={() => setEditando(true)} disabled={!!c.eliminado}><Icono nombre="lapiz" /> Editar</button>
              {!c.eliminado && (c.suspendido
                ? <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer(`/admin/clientes/${c.id}/reactivar`, 'POST', {}, 'Reactivado: se reanudan los cobros y vuelve el acceso.')}><Icono nombre="play" /> Reactivar</button>
                : <button type="button" className="boton" disabled={ocupado} onClick={() => {
                  const motivo = window.prompt('Motivo de la suspensión (le llega al cliente por mail):')
                  if (motivo?.trim()) void hacer(`/admin/clientes/${c.id}/suspender`, 'POST', { motivo }, 'Suspendido: se pausan los cobros y se corta el acceso.')
                }}><Icono nombre="pausa" /> Suspender</button>)}
              {!c.eliminado && <button type="button" className="boton boton-peligro" disabled={ocupado} onClick={() => void hacer(`/admin/clientes/${c.id}`, 'DELETE', undefined, 'Eliminado.',
                `¿Eliminar a ${nombre}? Se cancelan en Mercado Pago todas sus suscripciones (no se cobra más), se borran sus datos de envío y queda desactivado. Las facturas se conservan. La cuenta de la app (Telemet) no se toca.`)}><Icono nombre="basura" /> Eliminar</button>}
            </div>
            {c.suspendido && <p className="aviso aviso-error" style={{ marginTop: 10 }}>Suspendido el {fechaHora(c.suspendido.en)}: {c.suspendido.motivo}</p>}
          </>
        )}
      </section>

      {/* El WhatsApp de las alertas de sus equipos (15/12/2026, paginas/Avisos.tsx). */}
      <WhatsAppDelCliente clienteId={c.id} />

      <section className="tarjeta">
        <h2>Pedidos y equipos</h2>
        {d.pedidos.length === 0 && <p className="sub">Todavía no pidió equipos.</p>}
        {d.pedidos.map(p => <PedidoTarjeta key={p.id} p={p} ocupado={ocupado} hacer={hacer} />)}
      </section>

      <section className="tarjeta desplazable-x">
        <h2>Pagos</h2>
        {d.cobros.length === 0 ? <p className="sub">Sin cobros.</p> : (
          <table className="tabla">
            <thead><tr><th>Fecha</th><th>Equipo</th><th>Monto</th><th>Período</th><th>Pago de Mercado Pago</th></tr></thead>
            <tbody>{d.cobros.map(x => (
              <tr key={x.id}><td>{fechaHora(x.fecha)}</td><td>{x.equipo ?? '—'}</td><td>{pesos(x.monto)}{x.devuelto && <><br /><span className="etiqueta e-falta">Devuelto {fechaHora(x.devuelto)}</span></>}</td>
                <td>{fechaCalendario(x.desde)} al {fechaCalendario(x.hasta)}</td><td className="chico">{x.pagoId}</td></tr>
            ))}</tbody>
          </table>
        )}
      </section>

      <section className="tarjeta desplazable-x">
        <h2>Facturas</h2>
        {d.facturas.length === 0 ? <p className="sub">Sin facturas.</p> : (
          <table className="tabla">
            <thead><tr><th>Comprobante</th><th>Total</th><th>Estado</th><th><span className="sub">Acciones</span></th></tr></thead>
            <tbody>{d.facturas.map(f => (
              <tr key={f.id}>
                <td>{f.nombre}<br /><span className="sub chico">{f.receptor} · {fechaCalendario(f.fecha)}</span></td>
                <td>{pesos(f.total)}</td>
                <td>{f.estado === 'autorizada' ? <span className="etiqueta e-ok">Autorizada</span> : f.estado === 'esperando_datos' ? <span className="etiqueta e-sin_uso">Espera los datos del cliente</span> : <span className={`etiqueta ${f.estado === 'rechazada' ? 'e-error' : 'e-falta'}`}>{f.estado === 'rechazada' ? 'Rechazada' : 'Pendiente'}</span>}
                  {f.motivo && <p className="sub chico" style={{ margin: '4px 0 0' }}>{f.motivo}</p>}</td>
                <td><div className="fila">
                  {f.representacion && <button type="button" className="boton" onClick={() => imprimirFactura(f)}><Icono nombre="documento" /> Ver</button>}
                  {(f.estado === 'pendiente' || f.estado === 'rechazada') && <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer(`/admin/facturas/${f.id}/reintentar`, 'POST', {}, 'Reintentada.')}>Reintentar</button>}
                </div></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>

      {(d.solicitudes.length > 0 || d.telemet.length > 0) && (
        <section className="tarjeta">
          <h2>Bajas y acceso</h2>
          {d.solicitudes.map(s => <p key={s.id}>{s.tipo === 'arrepentimiento' ? 'Arrepentimiento' : 'Baja'} del {fechaHora(s.fecha)}: {s.estado}{s.error ? ` (${s.error})` : ''}</p>)}
          {d.telemet.map(t => (
            <p key={t.id} className="chico">{t.estado === 'suspendido' ? 'Cortar el acceso' : 'Devolver el acceso'} en Telemet ({t.motivo}), {fechaHora(t.fecha)}: {t.aplicado ? `aplicado ${fechaHora(t.aplicado)}` : <span className="etiqueta e-falta">Falta aplicarlo: falta el endpoint de Telemet</span>}</p>
          ))}
        </section>
      )}

      <section className="tarjeta">
        <h2>Actividad</h2>
        {d.actividad.length === 0 ? <p className="sub">Sin movimientos.</p> : (
          <ul className="lista-simple">{d.actividad.map(a => (
            <li key={a.id}><span className="sub chico">{fechaHora(a.en)}</span> {a.accion.replace(/_/g, ' ')}{a.usuario ? ' (superadmin)' : ''}{a.detalle ? <span className="sub chico"> · {JSON.stringify(a.detalle).slice(0, 160)}</span> : null}</li>
          ))}</ul>
        )}
      </section>
    </>
  )
}

type Hacer = (ruta: string, metodo: string, cuerpo: unknown, exito: string, confirmar?: string) => Promise<boolean>

function PedidoTarjeta({ p, ocupado, hacer }: { p: Pedido; ocupado: boolean; hacer: Hacer }) {
  const [despachando, setDespachando] = useState(false)
  const [empresa, setEmpresa] = useState(p.despacho.empresa ?? '')
  const [seguimiento, setSeguimiento] = useState(p.despacho.seguimiento ?? '')
  const licencias = p.equipos.flatMap(e => (e.licencia ? [e.licencia] : []))
  const [series, setSeries] = useState<Record<string, string>>(Object.fromEntries(licencias.map(l => [l.id, l.serie ?? ''])))
  const vivas = licencias.filter(l => l.estado !== 'baja')
  const pagados = p.equipos.filter(e => e.pagadoEn).length
  const anual = p.meses === 12
  return (
    <div className="pedido">
      <div className="fila" style={{ justifyContent: 'space-between' }}>
        <strong>{p.cantidad} {p.cantidad === 1 ? 'equipo' : 'equipos'}{p.sinEnvio ? ' que ya tenía' : ''} · {pesos(p.total)} {anual ? 'por año' : `cada ${p.meses} meses`}{p.descuentoPct ? ` (−${p.descuentoPct} % por cantidad)` : ''}</strong>
        <span className={`etiqueta ${pagados === p.cantidad ? 'e-ok' : 'e-falta'}`}>Pagó {pagados} de {p.cantidad}</span>
      </div>
      <p className="sub chico">Pedido {fechaHora(p.creadoEn)}{p.emailPago ? ` · paga con ${p.emailPago}` : ''}</p>
      <div className="desplazable-x">
        <table className="tabla">
          <thead><tr><th>Equipo</th><th>Suscripción</th><th>Licencia y serie</th><th><span className="sub">Acciones</span></th></tr></thead>
          <tbody>{p.equipos.map(e => {
            const l = e.licencia
            const cobrando = ['activa', 'pago_rechazado', 'cortada'].includes(e.estado)
            return (
              <tr key={e.id}>
                <td><strong>{e.numero} de {p.cantidad}</strong><br /><span className="sub chico">{pesos(e.monto)} {anual ? 'por año' : `cada ${p.meses} meses`}</span>{e.equipoExistente && <><br /><span className="sub chico">Ya lo tenía: {e.equipoExistente}</span></>}</td>
                <td>
                  <span className={`etiqueta ${e.estado === 'activa' ? 'e-ok' : ['pago_rechazado', 'cortada', 'suspendida'].includes(e.estado) ? 'e-error' : 'e-sin_uso'}`}>{TEXTO_SUSCRIPCION[e.estado] ?? e.estado}</span>
                  <p className="sub chico" style={{ margin: '4px 0 0' }}>
                    {e.pagadoEn ? `Pagado ${fechaHora(e.pagadoEn)} · ${e.cobros} ${e.cobros === 1 ? 'cobro' : 'cobros'}, ${pesos(e.cobrado)}` : 'Sin pagar'}
                    {e.proximoCobro ? ` · próximo cobro ${fechaCalendario(e.proximoCobro)}` : ''}
                    {e.graciaHasta ? ` · se corta el ${fechaHora(e.graciaHasta)}` : ''}
                    {e.canceladoEn ? ` · cancelada ${fechaHora(e.canceladoEn)} (${e.canceladoMotivo ?? ''})` : ''}
                    {e.suspendida ? ` · suspendido aparte el ${fechaHora(e.suspendida.en)}: ${e.suspendida.motivo ?? ''}` : ''}
                    {e.preapprovalId ? ` · Mercado Pago ${e.preapprovalId}` : ''}
                  </p>
                  {e.mpPendiente && (
                    <p className="aviso aviso-error chico">Falta {e.mpPendiente.accion} la suscripción en Mercado Pago ({e.mpPendiente.intentos} intentos){e.mpPendiente.error ? `: ${e.mpPendiente.error}` : ''}{' '}
                      <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer(`/admin/suscripciones/${e.id}/reintentar-mp`, 'POST', {}, 'Reintentado con Mercado Pago.')}>Reintentar con Mercado Pago</button></p>
                  )}
                </td>
                <td>{l ? (
                  <>
                    <span className="chico codigo-licencia">{l.codigo}</span><br />
                    {despachando && l.estado !== 'baja'
                      ? <input aria-label={`Serie del equipo ${e.numero} (licencia ${l.codigo})`} value={series[l.id] ?? ''} onChange={x => setSeries({ ...series, [l.id]: x.target.value })} />
                      : l.serie ?? <span className="sub">sin serie</span>}{' '}
                    <span className={`etiqueta ${l.estado === 'activa' ? 'e-ok' : l.estado === 'baja' ? 'e-sin_uso' : 'e-falta'}`}>{TEXTO_LICENCIA[l.estado]}</span>{l.activadaEn ? <span className="sub chico"> {l.activadaPor === 'telemet' ? 'por Telemet' : l.activadaPor === 'existente' ? 'ya lo tenía' : 'a mano'}</span> : null}
                  </>
                ) : <span className="sub chico">Se crea al pagar</span>}</td>
                <td><div className="fila">
                  {l?.estado === 'despachada' && <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer(`/admin/licencias/${l.id}/activar`, 'POST', {}, 'Licencia activa.', `¿Ya ves el equipo ${l.serie} en la cuenta del cliente? La licencia queda activa.`)}><Icono nombre="ok" /> Activar</button>}
                  {l?.estado === 'activa' && l.activadaPor === 'manual' && <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer(`/admin/licencias/${l.id}/desactivar`, 'POST', {}, 'Licencia otra vez despachada.')}>Deshacer</button>}
                  {e.suspendida
                    ? <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer(`/admin/suscripciones/${e.id}/reactivar`, 'POST', {}, 'Equipo reactivado: se reanuda su cobro y vuelven sus datos y avisos.')}><Icono nombre="play" /> Reactivar equipo</button>
                    : (cobrando || e.estado === 'suspendida') && <button type="button" className="boton" disabled={ocupado} onClick={() => {
                      const motivo = window.prompt(`Motivo para suspender el equipo ${e.numero} de ${p.cantidad} (le llega al cliente por mail):`)
                      if (motivo?.trim()) void hacer(`/admin/suscripciones/${e.id}/suspender`, 'POST', { motivo }, 'Equipo suspendido: se pausa su cobro y se cortan sus datos y avisos. Los demás siguen igual.')
                    }}><Icono nombre="pausa" /> Suspender equipo</button>}
                  {!['cancelada', 'abandonada'].includes(e.estado) && <button type="button" className="boton boton-peligro" disabled={ocupado} onClick={() => void hacer(`/admin/suscripciones/${e.id}/baja`, 'POST', {}, 'Equipo dado de baja: no se cobra más y al cliente le llegó el mail.',
                    e.estado === 'pendiente_pago' ? `¿Sacar el equipo ${e.numero} de ${p.cantidad} del pedido? No se cobró nada.` : `¿Dar de baja el equipo ${e.numero} de ${p.cantidad}? Se cancela su suscripción en Mercado Pago (no se cobra más), sigue hasta el fin del año pago y después se devuelve. Los demás siguen igual.`)}>Dar de baja el equipo</button>}
                </div></td>
              </tr>
            )
          })}</tbody>
        </table>
      </div>
      {p.envio ? (
        <p className="chico"><Icono nombre="camion" tamano={14} /> {p.envio.nombre} · {p.envio.direccion}, {p.envio.localidad}, {p.envio.provincia} ({p.envio.codigoPostal}) · {p.envio.telefono}{p.envio.aclaracion ? ` · ${p.envio.aclaracion}` : ''}</p>
      ) : pagados > 0 && !p.sinEnvio ? <p className="aviso aviso-info chico">Todavía no cargó los datos de envío.</p> : null}
      {p.despacho.en && <p className="chico">Despachado {fechaHora(p.despacho.en)} por {p.despacho.empresa}, seguimiento <strong>{p.despacho.seguimiento}</strong>{p.despacho.avisado ? ` · avisado ${fechaHora(p.despacho.avisado)}` : ' · el mail no salió'}{p.entregadoEn ? ` · entregado ${fechaHora(p.entregadoEn)}` : ''}</p>}
      {p.despacho.en && vivas.some(l => l.estado === 'por_despachar') && <p className="aviso aviso-error chico">Hay un equipo pagado después del despacho: editá el despacho para cargar su serie.</p>}
      {pagados > 0 && !p.sinEnvio && (despachando ? (
        <div className="despacho">
          <div className="grilla-campos">
            <div><label htmlFor={`emp-${p.id}`}>Empresa de envío</label><input id={`emp-${p.id}`} value={empresa} onChange={e => setEmpresa(e.target.value)} placeholder="Andreani, Correo Argentino…" /></div>
            <div><label htmlFor={`seg-${p.id}`}>Número de seguimiento</label><input id={`seg-${p.id}`} value={seguimiento} onChange={e => setSeguimiento(e.target.value)} /></div>
          </div>
          <div className="fila" style={{ marginTop: 10 }}>
            <button type="button" className="boton boton-principal" disabled={ocupado} onClick={() => void hacer(`/admin/pedidos/${p.id}/despacho`, 'PUT', {
              empresa, seguimiento, series: vivas.filter(l => (series[l.id] ?? '').trim()).map(l => ({ licenciaId: l.id, serie: series[l.id] })),
            }, 'Despacho guardado. Si cambió el seguimiento, al cliente le llega el mail.').then(ok => { if (ok) setDespachando(false) })}>Guardar y avisar al cliente</button>
            <button type="button" className="boton" onClick={() => setDespachando(false)}>Cancelar</button>
          </div>
        </div>
      ) : (
        <div className="fila" style={{ marginTop: 8 }}>
          <button type="button" className="boton" onClick={() => setDespachando(true)}><Icono nombre="camion" /> {p.despacho.en ? 'Editar el despacho' : 'Despachar'}</button>
          {p.despacho.en && <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer(`/admin/pedidos/${p.id}/avisar-despacho`, 'POST', {}, 'Mail del seguimiento enviado otra vez.')}>Reenviar el seguimiento</button>}
          {p.despacho.en && <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer(`/admin/pedidos/${p.id}/entregado`, 'PUT', { entregado: !p.entregadoEn }, p.entregadoEn ? 'Entrega deshecha.' : 'Marcado como entregado (desde hoy corren los 10 días del arrepentimiento).')}>{p.entregadoEn ? 'Deshacer la entrega' : 'Marcar entregado'}</button>}
        </div>
      ))}
    </div>
  )
}

function EditarCliente({ c, ocupado, alCerrar, alGuardar }: { c: FichaDatos['cliente']; ocupado: boolean; alCerrar: () => void; alGuardar: (cambios: object) => void }) {
  const [f, setF] = useState({ nombre: c.nombre ?? '', apellido: c.apellido ?? '', telefono: c.telefono ?? '', notas: c.notas ?? '', prueba: c.prueba, origen: c.origen, gratisHasta: c.gratisHasta ?? '' })
  return (
    <div>
      <div className="grilla-campos">
        <div><label htmlFor="c-nombre">Nombre</label><input id="c-nombre" value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} /></div>
        <div><label htmlFor="c-apellido">Apellido</label><input id="c-apellido" value={f.apellido} onChange={e => setF({ ...f, apellido: e.target.value })} /></div>
        <div><label htmlFor="c-tel">Teléfono</label><input id="c-tel" value={f.telefono} onChange={e => setF({ ...f, telefono: e.target.value })} /></div>
        <div><label htmlFor="c-origen">Origen</label>
          <select id="c-origen" value={f.origen} onChange={e => setF({ ...f, origen: e.target.value as 'existente' | 'nuevo' })}>
            <option value="existente">Cliente que Telemet ya tenía</option><option value="nuevo">Nuevo</option>
          </select></div>
        <div><label htmlFor="c-gratis">Sin cargo hasta (AAAA-MM-DD, vacío: no)</label><input id="c-gratis" value={f.gratisHasta} onChange={e => setF({ ...f, gratisHasta: e.target.value })} placeholder="2027-12-08" /></div>
      </div>
      <label htmlFor="c-notas">Notas</label>
      <textarea id="c-notas" value={f.notas} onChange={e => setF({ ...f, notas: e.target.value })} maxLength={4000} />
      <label className="check"><input type="checkbox" checked={f.prueba} onChange={e => setF({ ...f, prueba: e.target.checked })} /> Es una cuenta de prueba (no cuenta en las métricas ni recibe mails)</label>
      <div className="fila" style={{ marginTop: 10 }}>
        <button type="button" className="boton boton-principal" disabled={ocupado} onClick={() => alGuardar({
          nombre: f.nombre.trim() || null, apellido: f.apellido.trim() || null, telefono: f.telefono.trim() || null, notas: f.notas.trim() || null,
          prueba: f.prueba, origen: f.origen, gratisHasta: f.gratisHasta.trim() || null,
        })}>Guardar</button>
        <button type="button" className="boton" onClick={alCerrar}>Cancelar</button>
      </div>
    </div>
  )
}
