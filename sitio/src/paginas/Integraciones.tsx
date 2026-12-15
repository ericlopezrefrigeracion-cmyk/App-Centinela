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
  telemetAvisos: Base & { secreto: string | null; anteriorHasta: string | null; urlWebhook: string; ultimoAviso: string | null }
  whatsapp: Base & {
    remitente: string | null; actualizado: string | null; numeros: number
    webhookEntrante: { estado: 'configurado' | 'ajeno' | 'no_encontrado'; url: string; otroHost?: string | null } | null
    plantillas: { clave: string; nombre: string; estado: string; categoria: string | null; motivo: string | null; usable: boolean }[]
  }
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
      const r = await api<{ casilla?: { ok: boolean; error?: string; sincronizados?: number }; whatsapp?: { ok: boolean; error?: string; aprobadas?: number; total?: number } }>(ruta, { metodo, cuerpo })
      const c = r?.casilla
      const w = r?.whatsapp
      setMensaje(w ? (w.ok
        ? { tipo: 'ok', texto: `${exito} Las plantillas están en Twilio (${w.aprobadas ?? 0} de ${w.total ?? 0} aprobadas por Meta; el resto espera su revisión).` }
        : { tipo: 'error', texto: `${exito} Pero no se pudieron preparar las plantillas: ${w.error ?? 'error'}. Se reintenta sola cada hora.` })
        : c && !c.ok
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
    ['Avisos de Telemet (alertas de los equipos)', d.telemetAvisos, `Secreto: ${d.telemetAvisos.secreto ? `cargado ${fechaHora(d.telemetAvisos.secreto)}` : 'falta'}${d.telemetAvisos.anteriorHasta ? ` · el anterior vale hasta ${fechaHora(d.telemetAvisos.anteriorHasta)}` : ''} · último aviso: ${fechaHora(d.telemetAvisos.ultimoAviso)}`],
    ['WhatsApp (Twilio)', d.whatsapp, d.whatsapp.remitente
      ? `Número ${d.whatsapp.remitente} · plantillas aprobadas: ${d.whatsapp.plantillas.filter(p => p.usable).length} de ${d.whatsapp.plantillas.length} · ${d.whatsapp.numeros} ${d.whatsapp.numeros === 1 ? 'equipo con número' : 'equipos con número'}`
      : 'Falta cargar las credenciales de Twilio (tarjeta WhatsApp, abajo). Mientras tanto las alertas salen solo por email.'],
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
        { boton: 'Guardar (WhatsApp)', hace: 'Verifica el Account SID, el Auth Token y el número contra Twilio y, si valen, los guarda cifrados. Después, solo: crea las plantillas de las alertas, las manda a aprobar a Meta y apunta las respuestas del número a Centinela (si el número ya tiene el webhook de otro sistema, no lo toca y lo avisa).' },
        { boton: 'Reintentar WhatsApp', hace: 'Aparece solo si la configuración de WhatsApp quedó con error: la vuelve a correr sin esperar la vuelta de cada hora.' },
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
      <Secreto titulo="Avisos de Telemet: secreto del webhook" clave="telemet_webhook_secret" ocupado={ocupado} alGuardar={hacer}
        ayuda={`El secreto compartido con Telemet para firmar sus avisos (las alertas de los equipos), que llegan a ${d?.telemetAvisos.urlWebhook ?? ''}. Generá uno largo y al azar, cargalo acá y pasáselo a Telemet por un canal seguro (Telemet lo pone en INTEGRACION_WEBHOOK_SECRETO). No se puede verificar al guardarlo: el semáforo se pone en Funciona con el primer aviso firmado. Al reemplazarlo, el anterior sigue valiendo 7 días para que Telemet lo cambie de su lado sin perder avisos.`} />
      {d && <WhatsApp d={d.whatsapp} ocupado={ocupado} alGuardar={hacer} />}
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

const ESTADO_PLANTILLA: Record<string, [string, string]> = {
  approved: ['Aprobada', 'e-ok'], received: ['En revisión', 'e-falta'], pending: ['En revisión', 'e-falta'], sin_enviar: ['Sin enviar', 'e-sin_uso'],
  sin_crear: ['Sin crear', 'e-sin_uso'], rejected: ['Rechazada', 'e-error'], paused: ['Pausada por Meta', 'e-error'], disabled: ['Deshabilitada por Meta', 'e-error'],
}
const NOMBRE_PLANTILLA: Record<string, string> = {
  temperatura_alta: 'Temperatura alta', temperatura_baja: 'Temperatura baja', temperatura_critica: 'Temperatura crítica', normalizada: 'Temperatura normalizada',
  sin_conexion: 'Sin conexión', reconectado: 'Reconectado', sensor_sin_lectura: 'Sensor sin lectura', sensor_normalizado: 'Sensor normalizado',
  confirmacion: 'Confirmación del número (opt-in)',
}

/** WhatsApp por Twilio: las tres credenciales juntas (se verifican al guardar), las plantillas y el webhook entrante. */
function WhatsApp({ d, ocupado, alGuardar }: { d: Datos['whatsapp']; ocupado: boolean; alGuardar: (r: string, m: string, c: unknown, e: string) => Promise<boolean> }) {
  const [f, setF] = useState({ accountSid: '', authToken: '', remitente: '' })
  const completo = f.accountSid.trim().length >= 34 && f.authToken.trim().length >= 16 && f.remitente.trim().length >= 8
  const w = d.webhookEntrante
  return (
    <section className="tarjeta" aria-labelledby="t-whatsapp">
      <h2 id="t-whatsapp">WhatsApp (Twilio)</h2>
      <p className="sub">Las alertas de los equipos por WhatsApp salen por Twilio con plantillas que aprueba Meta. Cargá el Account SID y el Auth Token (Twilio → Account → API keys &amp; tokens) y el número de WhatsApp de Centinela, con el código de país (+54 9 …), ya dado de alta como remitente de WhatsApp en esa cuenta. Se verifican al guardarlos; nunca se vuelven a mostrar.{d.actualizado ? ` Cargadas el ${fechaHora(d.actualizado)}.` : ''}</p>
      <div className="grilla-campos">
        <div><label htmlFor="w-sid">Account SID</label><input id="w-sid" autoComplete="off" value={f.accountSid} onChange={e => setF({ ...f, accountSid: e.target.value })} /></div>
        <div><label htmlFor="w-token">Auth Token</label><input id="w-token" type="password" autoComplete="off" value={f.authToken} onChange={e => setF({ ...f, authToken: e.target.value })} /></div>
        <div><label htmlFor="w-numero">Número remitente</label><input id="w-numero" type="tel" inputMode="tel" autoComplete="off" placeholder="+54 9 11 5555 6666" value={f.remitente} onChange={e => setF({ ...f, remitente: e.target.value })} /></div>
      </div>
      <div className="fila" style={{ marginTop: 8 }}>
        <button type="button" className="boton boton-principal" disabled={ocupado || !completo} onClick={() => void alGuardar('/admin/integraciones/twilio', 'PUT', f, 'Verificadas y guardadas (cifradas).').then(ok => { if (ok) setF({ accountSid: '', authToken: '', remitente: '' }) })}>{ocupado ? 'Verificando…' : 'Guardar'}</button>
        {d.estado === 'error'
          ? <button type="button" className="boton" disabled={ocupado} onClick={() => void alGuardar('/admin/integraciones/twilio/reintentar', 'POST', undefined, 'Listo.')}>Reintentar WhatsApp</button>
          : null}
      </div>
      {d.remitente && (
        <>
          <h3>Respuestas al número</h3>
          {!w ? <p className="sub chico">Se revisa al arrancar y cada hora.</p>
            : w.estado === 'configurado' ? <p className="chico"><span className="etiqueta e-ok">Llegan a Centinela</span> <span className="sub">Se leen en Avisos (sin bot). BAJA borra el número.</span></p>
              : w.estado === 'ajeno' ? <p className="aviso aviso-error chico">El número ya manda sus respuestas a otro sistema{w.otroHost ? ` (${w.otroHost})` : ''}: no se cambió para no romperlo. Si este número es solo de Centinela, borrá ese webhook en Twilio (Messaging → Senders → el número) y se apunta solo a {w.url} en la próxima vuelta.</p>
                : <p className="aviso aviso-error chico">El número no aparece entre los remitentes de WhatsApp de la cuenta de Twilio.</p>}
          <h3>Plantillas</h3>
          <p className="sub chico">Una por tipo de alerta, con datos concretos (UTILITY), y la confirmación que sale al cargar un número. Se crean y se mandan a aprobar solas; mientras Meta no las aprueba, ese WhatsApp no sale y el email sí.</p>
          <ul className="lista-simple">
            {d.plantillas.map(p => {
              const [texto, clase] = ESTADO_PLANTILLA[p.estado] ?? [p.estado, 'e-sin_uso']
              return (
                <li key={p.clave} className="chico">
                  {NOMBRE_PLANTILLA[p.clave] ?? p.clave} <span className={`etiqueta ${clase}`}>{texto}</span>
                  {p.estado === 'approved' && !p.usable && <span className="etiqueta e-error">Meta la pasó a {p.categoria}: no se usa</span>}
                  {p.motivo && <span className="sub"> · {p.motivo}</span>}
                </li>
              )
            })}
          </ul>
        </>
      )}
    </section>
  )
}
