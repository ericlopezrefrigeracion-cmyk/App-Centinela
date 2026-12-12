// Integraciones (ESTANDARES.md D4): semáforo arriba de todo (Funciona / Con error / Falta cargar / Cargada, sin uso
// todavía) y, debajo, cargar o reemplazar cada clave (se guarda cifrada y nunca se muestra). Cada clave se verifica
// al guardarla y lo que se deriva de ella se configura solo (con la de Resend, la casilla se conecta y se sincroniza):
// no hay botones de Probar ni Conectar. Solo aparece "Reintentar" en la casilla cuando quedó con error. ARCA
// (certificado, punto de venta y datos del emisor) tiene su tarjeta propia, después de Mercado Pago (FacturacionArca).
import { GuiaAyuda } from '../componentes/GuiaAyuda'
import { useCallback, useState } from 'react'
import { IndicadorActualizacion, useActualizacion } from '../componentes/IndicadorActualizacion'
import { api } from '../lib/api'
import { fechaHora } from '../lib/fecha'
import { FacturacionArca } from './FacturacionArca'

type Estado = 'ok' | 'error' | 'falta' | 'sin_uso'
interface Uso { ultimoOk: string | null; ultimoError: string | null; error: string | null }
interface Base { estado: Estado; uso: Uso }
interface Datos {
  resend: Base & { origen: string | null; actualizada: string | null }
  casilla: Base & { direcciones: string[]; urlWebhook: string; ultimoRecibido: string | null }
  redes: Base & { url: string | null; pendientes: number; ultimoRegistro: string | null }
  ga4: Base & { measurementId: string | null }
  telemet: Base & { url: string }
  claveMaestra: Base & { secretos: number; ilegibles: number }
  mercadopago: Base & { token: string | null; webhook: string | null; urlWebhook: string }
  arca: Base & { certificado: string | null }
}
const TEXTO: Record<Estado, string> = { ok: 'Funciona', error: 'Con error', falta: 'Falta cargar', sin_uso: 'Cargada, sin uso todavía' }

function detalle(u: Uso): string {
  const partes = [u.ultimoOk ? `Último uso bien: ${fechaHora(u.ultimoOk)}` : null, u.ultimoError ? `Último error: ${fechaHora(u.ultimoError)}${u.error ? ` (${u.error})` : ''}` : null]
  return partes.filter(Boolean).join(' · ') || 'Sin uso registrado'
}

export function Integraciones() {
  const [d, setD] = useState<Datos | null>(null)
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null)
  // Un pedido a la vez: los botones quedan deshabilitados mientras hay uno en curso.
  const [ocupado, setOcupado] = useState(false)
  const cargar = useCallback(async () => { setD(await api<Datos>('/admin/integraciones')) }, [])
  const act = useActualizacion(cargar, 60_000, ['integraciones'])

  async function hacer(ruta: string, metodo: string, cuerpo: unknown, exito: string): Promise<boolean> {
    if (ocupado) return false
    setMensaje(null)
    setOcupado(true)
    try {
      const r = await api<{ casilla?: { ok: boolean; error?: string; sincronizados?: number } }>(ruta, { metodo, cuerpo })
      const c = r?.casilla
      setMensaje(c && !c.ok
        ? { tipo: 'error', texto: `${exito} Pero la casilla no se pudo conectar: ${c.error ?? 'error'}. Se reintenta sola cada hora.` }
        : { tipo: 'ok', texto: c ? `${exito} La casilla quedó conectada${c.sincronizados ? ` y se trajeron ${c.sincronizados} emails` : ''}.` : exito })
      await cargar()
      return true
    } catch (e) {
      setMensaje({ tipo: 'error', texto: e instanceof Error ? e.message : 'No se pudo' })
      return false
    } finally {
      setOcupado(false)
    }
  }

  const filas: [string, Base, string][] = d ? [
    ['Resend (correo saliente)', d.resend, d.resend.origen === 'panel' ? 'Clave cargada en el panel' : d.resend.origen === 'servidor' ? 'Clave del servidor (.env)' : 'Sin clave'],
    ['Casilla (correo entrante)', d.casilla, `${d.casilla.direcciones.join(', ')} · último recibido: ${fechaHora(d.casilla.ultimoRecibido)}`],
    // El token del aviso a Web-redes va en el .env del servidor (se genera en el panel de Web-redes y se pasa sin mostrarlo).
    ['Web-redes (aviso de cada registro)', d.redes, `${d.redes.url ? 'Configurado en el servidor (.env)' : 'Sin configurar en el .env del servidor'} · ${d.redes.pendientes} en cola · último registro: ${fechaHora(d.redes.ultimoRegistro)}`],
    ['Google Analytics (Measurement Protocol)', d.ga4, d.ga4.measurementId ?? 'Sin ID de Analytics (Parámetros)'],
    ['API de Telemet (cuentas y equipos de los clientes)', d.telemet, d.telemet.url],
    ['Mercado Pago (suscripción anual)', d.mercadopago, `Access token: ${d.mercadopago.token ? `cargado ${fechaHora(d.mercadopago.token)}` : 'falta'} · clave del webhook: ${d.mercadopago.webhook ? `cargada ${fechaHora(d.mercadopago.webhook)}` : 'falta'}`],
    ['ARCA (factura de cada cobro)', d.arca, d.arca.certificado ? `Certificado cargado ${fechaHora(d.arca.certificado)} · todo en la tarjeta ARCA, abajo` : 'Falta configurar: tarjeta ARCA (facturación electrónica), abajo'],
    ['Clave maestra (MASTER_KEY)', d.claveMaestra, `${d.claveMaestra.secretos} secretos guardados${d.claveMaestra.ilegibles ? `, ${d.claveMaestra.ilegibles} ilegibles` : ''}`],
  ] : []

  return (
    <>
      <div className="encabezado">
        <div><h1>Integraciones</h1><p className="sub">Las claves se guardan cifradas y nunca se muestran.</p></div>
        <IndicadorActualizacion {...act} />
      </div>
      <GuiaAyuda titulo="Qué se hace en Integraciones" acciones={[
        { boton: 'Guardar', hace: 'Verifica la clave contra el servicio y, si vale, la guarda cifrada (nunca se vuelve a mostrar). Lo que depende de ella se configura solo: con la de Resend, la casilla se conecta y se sincroniza.' },
        { boton: 'Reintentar la casilla', hace: 'Aparece solo si la casilla quedó con error: vuelve a conectarla sin esperar la vuelta de cada hora.' },
        { boton: 'Ir a ARCA', hace: 'Baja a la tarjeta ARCA (facturación electrónica): generar el pedido de certificado (CSR), cargar el certificado que te devuelve ARCA, el punto de venta y los datos del emisor, con los pasos a seguir en la web de ARCA.' },
      ]}>
        <p>Todas las conexiones externas de Centinela. Arriba, el semáforo: verde funciona, rojo con error (con el motivo), ámbar falta cargar y gris cargada sin uso todavía. Las claves que no se pueden verificar al guardarlas lo dicen en su texto.</p>
      </GuiaAyuda>
      {mensaje && <p className={`aviso aviso-${mensaje.tipo}`} role="status">{mensaje.texto}</p>}
      <section className="tarjeta" aria-labelledby="t-estado">
        <h2 id="t-estado">Estado</h2>
        {filas.map(([nombre, b, extra]) => (
          <div key={nombre} className="semaforo-fila">
            <span className={`punto p-${b.estado}`} style={{ marginTop: 6 }} aria-hidden="true" />
            <div style={{ flex: 1 }}>
              <strong>{nombre}</strong> <span className={`etiqueta e-${b.estado}`}>{TEXTO[b.estado]}</span>
              <p className="sub chico" style={{ margin: 0 }}>{extra}</p>
              <p className="sub chico" style={{ margin: 0 }}>{detalle(b.uso)}</p>
              {b === d?.arca && <a className="boton" style={{ marginTop: 6 }} href="#arca" onClick={ev => { ev.preventDefault(); document.getElementById('arca')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}>Ir a ARCA</a>}
            </div>
          </div>
        ))}
      </section>

      <Secreto titulo="Resend: API key" clave="resend_api_key" ocupado={ocupado} alGuardar={hacer}
        ayuda={`La de la cuenta de Resend (empieza con re_, con acceso completo). Se verifica al guardarla y la casilla se conecta sola: webhook ${d?.casilla.urlWebhook ?? ''} y su secreto, sin duplicados.`}
        extra={d?.casilla.estado === 'error'
          ? <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer('/admin/integraciones/casilla/reintentar', 'POST', undefined, 'Casilla conectada.')}>Reintentar la casilla</button>
          : null} />
      <Secreto titulo="Mercado Pago: access token de producción" clave="mercadopago_access_token" ocupado={ocupado} alGuardar={hacer}
        ayuda="El de la aplicación de Mercado Pago de Eric para Centinela (Tus integraciones → la aplicación → Credenciales de producción → Access token, empieza con APP_USR-). Se verifica al guardarlo. Con él se crean las suscripciones anuales, se pausan, se reanudan, se cancelan y se devuelven los arrepentimientos." />
      <Secreto titulo="Mercado Pago: clave secreta del webhook" clave="mercadopago_webhook_secret" ocupado={ocupado} alGuardar={hacer}
        ayuda={`En la misma aplicación: Webhooks → Configurar notificaciones → modo productivo, URL ${d?.mercadopago.urlWebhook ?? ''} y los eventos de "Planes y suscripciones". Copiá la clave secreta que muestra ahí. No se puede verificar sola: el semáforo se pone en Funciona con el primer aviso firmado.`} />
      <FacturacionArca alCambiar={() => void cargar()} />
      <Secreto titulo="Google Analytics: secreto de Measurement Protocol" clave="ga4_api_secret" ocupado={ocupado} alGuardar={hacer} ayuda="El de la propiedad de Analytics de Centinela (Analytics → Flujo web → Secretos de Measurement Protocol). Google no permite verificarlo: el semáforo se pone en Funciona con el primer envío." />
    </>
  )
}

function Secreto({ titulo, clave, ayuda, alGuardar, extra, ocupado }: { titulo: string; clave: string; ayuda: string; alGuardar: (r: string, m: string, c: unknown, e: string) => Promise<boolean>; extra?: React.ReactNode; ocupado: boolean }) {
  const [valor, setValor] = useState('')
  return (
    <section className="tarjeta">
      <h2>{titulo}</h2>
      <p className="sub">{ayuda}</p>
      <label htmlFor={`s-${clave}`}>Cargar o reemplazar</label>
      <input id={`s-${clave}`} type="password" autoComplete="off" value={valor} onChange={e => setValor(e.target.value)} />
      <div className="fila" style={{ marginTop: 8 }}>
        <button type="button" className="boton boton-principal" disabled={ocupado || valor.trim().length < 8} onClick={() => void alGuardar(`/admin/integraciones/${clave}`, 'PUT', { valor }, 'Verificada y guardada (cifrada).').then(ok => { if (ok) setValor('') })}>{ocupado ? 'Verificando…' : 'Guardar'}</button>
        {extra}
      </div>
    </section>
  )
}
