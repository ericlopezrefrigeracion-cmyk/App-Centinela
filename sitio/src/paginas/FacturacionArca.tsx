// Facturación de ARCA en Integraciones (copia del flujo de Ticketya): 1) el pedido de certificado con la CUIT de Eric
// (la clave privada se genera en el servidor y nunca sale), 2) el certificado que entrega ARCA, 3) el punto de venta
// de Centinela y los datos del emisor. El punto de venta se verifica contra ARCA al guardarlo (sin botón Probar, D4).
// Abajo, las facturas que quedaron pendientes o rechazadas, con Reintentar.
import { GuiaAyuda } from '../componentes/GuiaAyuda'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { fechaCalendario, pesos } from '../lib/fecha'
import { navegar } from '../lib/navegacion'

interface Datos { cuit: string; puntoVenta?: number; razonSocial?: string; nombreFantasia?: string | null; domicilio?: string; condicionIva?: string; iibb?: string; inicioActividades?: string }
interface Estado {
  csrGenerado: boolean; certificadoCargado: boolean; vencimiento: string | null; datos: Datos | null; lista: boolean
  faltantes: { campo: string; descripcion: string }[]; condiciones: string[]
  pendientes: { id: string; nombre: string; receptor: string; total: number; estado: string; motivo: string | null; clienteId: string | null }[]
}

export function FacturacionArca({ alCambiar }: { alCambiar: () => void }) {
  const [e, setE] = useState<Estado | null>(null)
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [csr, setCsr] = useState({ cuit: '', razonSocial: '' })
  const [cert, setCert] = useState('')
  const [d, setD] = useState({ puntoVenta: '', razonSocial: '', nombreFantasia: '', domicilio: '', condicionIva: '', iibb: '', inicioActividades: '' })
  const cargar = useCallback(async () => {
    const x = await api<Estado>('/admin/facturacion')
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

  async function hacer(ruta: string, metodo: string, cuerpo: unknown, exito: string) {
    setOcupado(true); setMensaje(null)
    try { await api(ruta, { metodo, cuerpo }); setMensaje({ tipo: 'ok', texto: exito }); await cargar(); alCambiar() } catch (err) {
      setMensaje({ tipo: 'error', texto: err instanceof Error ? err.message : 'No se pudo' })
    } finally { setOcupado(false) }
  }

  if (!e) return null
  return (
    <section className="tarjeta" aria-labelledby="t-arca">
      <h2 id="t-arca">Facturación de ARCA (a nombre de Eric)</h2>
      <GuiaAyuda titulo="Cómo se configura la facturación" acciones={[
        { boton: 'Generar el pedido / Descargar el pedido', hace: 'Crea la clave privada en el servidor (nunca sale de ahí) y el CSR para cargar en ARCA. Generar otro reemplaza la clave.' },
        { boton: 'Guardar el certificado', hace: 'Guarda cifrado el .crt que te devuelve ARCA.' },
        { boton: 'Guardar (datos del emisor)', hace: 'Verifica el punto de venta contra ARCA y guarda los datos que salen en cada factura.' },
        { boton: 'Reintentar / Ver la ficha', hace: 'En las facturas con problema: vuelve a pedirla a ARCA o abre la ficha del cliente.' },
      ]}><p>Tres pasos, en orden. Con los tres hechos, cada cobro sale facturado solo.</p></GuiaAyuda>
      <p className="sub">Cada cobro de la suscripción sale facturado solo, con tu CUIT y un punto de venta propio de Centinela (para no mezclar la numeración con Ticketya o Al toque). {e.lista ? <span className="etiqueta e-ok">Lista</span> : <span className="etiqueta e-falta">Falta configurar</span>}</p>
      {mensaje && <p className={`aviso aviso-${mensaje.tipo}`} role="status">{mensaje.texto}</p>}

      <h3>1. Pedido de certificado</h3>
      <p className="sub chico">Genera la clave privada acá (nunca sale del servidor) y el pedido (CSR) con el alias «centinela». Descargalo y cargalo en ARCA → Administración de certificados digitales; después asociá el certificado al servicio «Facturación electrónica» (wsfe). {e.csrGenerado ? 'Ya hay un pedido generado: generar otro reemplaza la clave.' : ''}</p>
      <div className="grilla-campos">
        <div><label htmlFor="a-cuit">CUIT</label><input id="a-cuit" inputMode="numeric" value={csr.cuit} onChange={x => setCsr({ ...csr, cuit: x.target.value })} /></div>
        <div><label htmlFor="a-rs">Razón social</label><input id="a-rs" value={csr.razonSocial} onChange={x => setCsr({ ...csr, razonSocial: x.target.value })} /></div>
      </div>
      <div className="fila" style={{ marginTop: 8 }}>
        <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer('/admin/facturacion/csr', 'POST', csr, 'Pedido de certificado generado: descargalo y cargalo en ARCA.')}>Generar el pedido</button>
        {e.csrGenerado && <a className="boton" href="/api/admin/facturacion/csr" download>Descargar el pedido (.csr)</a>}
      </div>

      <h3>2. Certificado de ARCA</h3>
      <p className="sub chico">{e.certificadoCargado ? `Cargado${e.vencimiento ? `, vence el ${fechaCalendario(e.vencimiento)}` : ''}.` : 'Pegá el contenido del archivo .crt que te dio ARCA.'}</p>
      <label htmlFor="a-cert">Certificado</label>
      <textarea id="a-cert" value={cert} onChange={x => setCert(x.target.value)} placeholder="-----BEGIN CERTIFICATE-----" />
      <button type="button" className="boton" style={{ marginTop: 8 }} disabled={ocupado || cert.trim().length < 50} onClick={() => void hacer('/admin/facturacion/certificado', 'PUT', { certificado: cert }, 'Certificado guardado (cifrado).').then(() => setCert(''))}>Guardar el certificado</button>

      <h3>3. Punto de venta y datos del emisor</h3>
      <p className="sub chico">Creá en ARCA un punto de venta «RECE para aplicativo y web services» solo para Centinela. Al guardarlo se verifica contra ARCA.</p>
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
    </section>
  )
}
