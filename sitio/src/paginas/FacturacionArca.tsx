// ARCA en Integraciones (copia del flujo de Ticketya, ESTANDARES D4): 1) el pedido de certificado con la CUIT de Eric
// (la clave privada se genera en el servidor, se guarda cifrada y nunca sale), 2) el certificado que entrega ARCA, con
// su vencimiento, 3) el punto de venta de Centinela y los datos del emisor. El punto de venta se verifica contra ARCA
// al guardarlo (sin botón Probar). Abajo, las facturas que quedaron pendientes o rechazadas, con Reintentar. La ayuda
// lleva los pasos que hay que hacer en la web de ARCA (verificados con la documentación oficial el 10/12/2026).
// Hasta el 10/12/2026 esta tarjeta existía pero nunca se dibujaba (Integraciones la importaba sin usarla).
import { GuiaAyuda } from '../componentes/GuiaAyuda'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { fechaCalendario, pesos } from '../lib/fecha'
import { navegar } from '../lib/navegacion'

interface Datos { cuit: string; puntoVenta?: number; razonSocial?: string; nombreFantasia?: string | null; domicilio?: string; condicionIva?: string; iibb?: string; inicioActividades?: string; puntoVentaVerificado?: boolean }
export interface EstadoArca {
  csrGenerado: boolean; certificadoCargado: boolean; vencimiento: string | null; diasParaVencer: number | null; alias: string; datos: Datos | null; lista: boolean
  faltantes: { campo: string; descripcion: string }[]; condiciones: string[]
  pendientes: { id: string; nombre: string; receptor: string; total: number; estado: string; motivo: string | null; clienteId: string | null }[]
}

/** El estado de una línea, arriba de la tarjeta: qué falta o cuándo vence el certificado. */
export function resumenArca(e: Pick<EstadoArca, 'lista' | 'csrGenerado' | 'certificadoCargado' | 'diasParaVencer' | 'datos'>): { tipo: 'ok' | 'error' | 'info'; texto: string } {
  if (e.certificadoCargado && e.diasParaVencer !== null && e.diasParaVencer < 0) return { tipo: 'error', texto: 'El certificado venció: generá un pedido nuevo y cargá el certificado que te dé ARCA.' }
  if (e.lista && e.diasParaVencer !== null && e.diasParaVencer <= 30) return { tipo: 'error', texto: `Facturación lista, pero el certificado vence en ${e.diasParaVencer} días: renovalo (pedido nuevo con el mismo alias).` }
  if (e.lista) return { tipo: 'ok', texto: 'Facturación lista: cada cobro sale facturado solo.' }
  if (!e.csrGenerado) return { tipo: 'info', texto: 'Falta todo: empezá por el paso 1.' }
  if (!e.certificadoCargado) return { tipo: 'info', texto: 'Falta el certificado: cargá el pedido en ARCA y pegá acá lo que te devuelve (paso 2).' }
  return { tipo: 'info', texto: 'Falta el punto de venta y los datos del emisor (paso 3).' }
}

export function FacturacionArca({ alCambiar }: { alCambiar: () => void }) {
  const [e, setE] = useState<EstadoArca | null>(null)
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [csr, setCsr] = useState({ cuit: '', razonSocial: '' })
  const [cert, setCert] = useState('')
  const [d, setD] = useState({ puntoVenta: '', razonSocial: '', nombreFantasia: '', domicilio: '', condicionIva: '', iibb: '', inicioActividades: '' })
  const cargar = useCallback(async () => {
    const x = await api<EstadoArca>('/admin/facturacion')
    setE(x)
    if (x.datos) {
      setCsr({ cuit: x.datos.cuit, razonSocial: x.datos.razonSocial ?? '' })
      setD({
        puntoVenta: x.datos.puntoVenta ? String(x.datos.puntoVenta) : '', razonSocial: x.datos.razonSocial ?? '', nombreFantasia: x.datos.nombreFantasia ?? '',
        domicilio: x.datos.domicilio ?? '', condicionIva: x.datos.condicionIva ?? '', iibb: x.datos.iibb ?? '', inicioActividades: x.datos.inicioActividades ?? '',
      })
    }
  }, [])
  useEffect(() => { void cargar().catch(err => setMensaje({ tipo: 'error', texto: err instanceof Error ? err.message : 'No se pudo cargar' })) }, [cargar])
  // Enlace directo (/admin/integraciones#arca, el que se le pasa a Eric): baja a esta tarjeta cuando ya está dibujada.
  const cargada = e !== null
  useEffect(() => {
    if (cargada && window.location.hash === '#arca') document.getElementById('arca')?.scrollIntoView({ block: 'start' })
  }, [cargada])

  async function hacer(ruta: string, metodo: string, cuerpo: unknown, exito: string): Promise<boolean> {
    if (ocupado) return false
    setOcupado(true); setMensaje(null)
    try { await api(ruta, { metodo, cuerpo }); setMensaje({ tipo: 'ok', texto: exito }); await cargar(); alCambiar(); return true } catch (err) {
      setMensaje({ tipo: 'error', texto: err instanceof Error ? err.message : 'No se pudo' }); return false
    } finally { setOcupado(false) }
  }

  const resumen = e ? resumenArca(e) : null
  return (
    <section className="tarjeta" id="arca" aria-labelledby="t-arca">
      <h2 id="t-arca">ARCA (facturación electrónica)</h2>
      <GuiaAyuda titulo="Cómo se configura ARCA, paso a paso" acciones={[
        { boton: 'Generar el pedido / Descargar el pedido', hace: 'Crea la clave privada en el servidor (se guarda cifrada y nunca sale de ahí) y el pedido de certificado (CSR) para subir a ARCA. Generar otro reemplaza la clave: el certificado anterior deja de servir.' },
        { boton: 'Guardar el certificado', hace: 'Guarda cifrado el .crt que te devuelve ARCA, después de comprobar que corresponde al último pedido. Muestra cuándo vence.' },
        { boton: 'Guardar (datos del emisor)', hace: 'Verifica el punto de venta contra ARCA (no emite nada) y guarda los datos que salen impresos en cada factura. Si ARCA no lo acepta, no se guarda y te dice por qué.' },
        { boton: 'Reintentar / Ver la ficha', hace: 'En las facturas con problema: vuelve a pedirla a ARCA o abre la ficha del cliente.' },
      ]}>
        <p>Lo que hay que hacer en la web de ARCA (con tu clave fiscal, en arca.gob.ar → Iniciar sesión), en este orden:</p>
        <ol className="pasos">
          <li><strong>Punto de venta nuevo, solo para Centinela.</strong> Servicio «Administración de puntos de venta y domicilios» (también se llega desde «Comprobantes en línea» → «ABM Puntos de Ventas») → elegí tu nombre → «A/B/M de puntos de ventas» → «Agregar». Número: uno que no uses (distinto del de Ticketya y Al toque). Nombre de fantasía: «Centinela» (opcional). Sistema: «Factura Electrónica - RI IVA - Aplicativo y Webservices» si sos Responsable Inscripto, o «Factura Electrónica - Monotributo - Webservices» si sos monotributista (nunca uno de «Comprobantes en Línea»: esos no sirven por web service). Domicilio: uno dado de alta en «Sistema Registral». «Aceptar» y «Confirmar».</li>
          <li><strong>Pedido de certificado.</strong> Acá abajo, paso 1: «Generar el pedido» y «Descargar el pedido (.csr)».</li>
          <li><strong>Subir el pedido a ARCA.</strong> Servicio «Administración de Certificados Digitales» (si no lo ves en tu lista, se habilita en el «Administrador de Relaciones de Clave Fiscal») → «Agregar alias» → escribí el alias <code>{e?.alias ?? 'centinela'}</code>, subí el archivo .csr y confirmá. Después entrá al detalle del alias y, en la tabla de certificados, «Descargar» el certificado (.crt).</li>
          <li><strong>Pegar el certificado acá</strong> (paso 2) y «Guardar el certificado».</li>
          <li><strong>Autorizar el certificado para facturar.</strong> Servicio «Administrador de Relaciones de Clave Fiscal» → «Nueva Relación» → «Buscar» y elegí el servicio web «Facturación Electrónica» (wsfe) → en Representante, «Buscar» y elegí el computador fiscal <code>{e?.alias ?? 'centinela'}</code> → «Confirmar».</li>
          <li><strong>Punto de venta y datos del emisor acá</strong> (paso 3) y «Guardar»: se verifica contra ARCA en el momento.</li>
        </ol>
        <p>El certificado tiene vencimiento (lo ves arriba y en el semáforo). Antes de que venza: «Generar otro pedido» acá y, en ARCA, en el mismo alias, «Agregar certificado» con ese pedido; después pegá el certificado nuevo.</p>
      </GuiaAyuda>
      {!e && <p className="sub">{mensaje?.texto ?? 'Cargando…'}</p>}
      {e && resumen && <>
      <p className={`aviso aviso-${resumen.tipo}`}>{resumen.texto}</p>
      <dl className="datos">
        <dt>Certificado</dt><dd>{e.certificadoCargado ? `Cargado${e.vencimiento ? `, vence el ${fechaCalendario(e.vencimiento)}${e.diasParaVencer !== null && e.diasParaVencer >= 0 ? ` (en ${e.diasParaVencer} días)` : ''}` : ''}` : e.csrGenerado ? 'Pedido generado, falta el certificado' : 'Sin pedido todavía'}</dd>
        <dt>Punto de venta</dt><dd>{e.datos?.puntoVenta ? `${e.datos.puntoVenta}${e.datos.puntoVentaVerificado ? ' (verificado con ARCA)' : e.certificadoCargado ? ' (se verifica al guardar)' : ''}` : 'Sin cargar'}</dd>
        <dt>CUIT</dt><dd>{e.datos?.cuit ?? '—'}</dd>
      </dl>
      {mensaje && <p className={`aviso aviso-${mensaje.tipo}`} role="status">{mensaje.texto}</p>}

      <h3>1. Pedido de certificado</h3>
      <p className="sub chico">Genera la clave privada acá (nunca sale del servidor) y el pedido (CSR) con el alias «{e.alias}». Descargalo y subilo en ARCA → Administración de Certificados Digitales. {e.csrGenerado ? 'Ya hay un pedido generado: generar otro reemplaza la clave y el certificado anterior deja de servir.' : ''}</p>
      <div className="grilla-campos">
        <div><label htmlFor="a-cuit">CUIT</label><input id="a-cuit" inputMode="numeric" value={csr.cuit} onChange={x => setCsr({ ...csr, cuit: x.target.value })} /></div>
        <div><label htmlFor="a-rs">Razón social</label><input id="a-rs" value={csr.razonSocial} onChange={x => setCsr({ ...csr, razonSocial: x.target.value })} /></div>
      </div>
      <div className="fila" style={{ marginTop: 8 }}>
        <button type="button" className="boton" disabled={ocupado} onClick={() => {
          if (e.csrGenerado && !window.confirm('Generar otro pedido reemplaza la clave: el certificado cargado deja de servir hasta que cargues el nuevo. ¿Seguir?')) return
          void hacer('/admin/facturacion/csr', 'POST', csr, 'Pedido de certificado generado: descargalo y subilo en ARCA.')
        }}>{e.csrGenerado ? 'Generar otro pedido' : 'Generar el pedido'}</button>
        {e.csrGenerado && <a className="boton" href="/api/admin/facturacion/csr" download>Descargar el pedido (.csr)</a>}
      </div>

      <h3>2. Certificado de ARCA</h3>
      <p className="sub chico">{e.certificadoCargado ? 'Ya hay uno cargado; pegar otro lo reemplaza.' : 'Abrí con el Bloc de notas el archivo .crt que te dio ARCA y pegá todo el contenido.'}</p>
      <label htmlFor="a-cert">Certificado</label>
      <textarea id="a-cert" value={cert} onChange={x => setCert(x.target.value)} placeholder="-----BEGIN CERTIFICATE-----" disabled={!e.csrGenerado} />
      <button type="button" className="boton" style={{ marginTop: 8 }} disabled={ocupado || !e.csrGenerado || cert.trim().length < 50} onClick={() => void hacer('/admin/facturacion/certificado', 'PUT', { certificado: cert }, 'Certificado guardado (cifrado).').then(ok => { if (ok) setCert('') })}>Guardar el certificado</button>

      <h3>3. Punto de venta y datos del emisor</h3>
      <p className="sub chico">El punto de venta «Web Services» que creaste en ARCA solo para Centinela. Al guardarlo se verifica contra ARCA (si el certificado ya está cargado y asociado a Facturación Electrónica).</p>
      {e.faltantes.length > 0 && <p className="aviso aviso-info chico">Falta: {e.faltantes.map(f => f.descripcion).join(', ')}.</p>}
      <div className="grilla-campos">
        <div><label htmlFor="a-pv">Punto de venta</label><input id="a-pv" inputMode="numeric" value={d.puntoVenta} onChange={x => setD({ ...d, puntoVenta: x.target.value })} /></div>
        <div><label htmlFor="a-rs2">Razón social</label><input id="a-rs2" value={d.razonSocial} onChange={x => setD({ ...d, razonSocial: x.target.value })} /></div>
        <div><label htmlFor="a-nf">Nombre de fantasía (opcional)</label><input id="a-nf" value={d.nombreFantasia} onChange={x => setD({ ...d, nombreFantasia: x.target.value })} placeholder="Centinela" /></div>
        <div><label htmlFor="a-dom">Domicilio comercial</label><input id="a-dom" value={d.domicilio} onChange={x => setD({ ...d, domicilio: x.target.value })} /></div>
        <div><label htmlFor="a-iva">Condición frente al IVA</label>
          <select id="a-iva" value={d.condicionIva} onChange={x => setD({ ...d, condicionIva: x.target.value })}>
            <option value="">Elegí…</option>
            {e.condiciones.map(c => <option key={c} value={c}>{c}</option>)}
          </select></div>
        <div><label htmlFor="a-iibb">Ingresos Brutos</label><input id="a-iibb" value={d.iibb} onChange={x => setD({ ...d, iibb: x.target.value })} placeholder="Número, Convenio Multilateral o Exento" /></div>
        <div><label htmlFor="a-ini">Inicio de actividades (AAAA-MM-DD)</label><input id="a-ini" value={d.inicioActividades} onChange={x => setD({ ...d, inicioActividades: x.target.value })} /></div>
      </div>
      {!e.datos?.cuit && <p className="sub chico">Primero generá el pedido de certificado (paso 1): ahí queda tu CUIT.</p>}
      <button type="button" className="boton boton-principal" style={{ marginTop: 8 }} disabled={ocupado || !e.datos?.cuit} onClick={() => void hacer('/admin/facturacion/datos', 'PUT', { ...d, puntoVenta: Number(d.puntoVenta), nombreFantasia: d.nombreFantasia || null }, 'Datos del emisor guardados.')}>{ocupado ? 'Verificando…' : 'Guardar'}</button>

      {e.pendientes.length > 0 && (
        <>
          <h3>Facturas con problema</h3>
          <ul className="lista-simple">{e.pendientes.map(f => (
            <li key={f.id}>{f.nombre} · {f.receptor} · {pesos(f.total)} · {f.estado}{f.motivo ? `: ${f.motivo}` : ''}{' '}
              <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer(`/admin/facturas/${f.id}/reintentar`, 'POST', {}, 'Reintentada.')}>Reintentar</button>
              {f.clienteId && <button type="button" className="boton" onClick={() => navegar(`/admin/clientes/${f.clienteId}`)}>Ver la ficha</button>}</li>
          ))}</ul>
        </>
      )}
      </>}
    </section>
  )
}
