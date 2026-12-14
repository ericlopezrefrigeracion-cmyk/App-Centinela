// Botón de arrepentimiento (Ley 24.240 y Res. 424/2020): sin iniciar sesión. Se escribe el email de la cuenta y le
// llega un enlace para confirmarlo (así nadie lo hace por otro); al confirmarlo se procesa solo: cancelación y
// devolución de lo pagado dentro del plazo, con un email de lo que se hizo.
import { useEffect, useState } from 'react'
import { pedirCliente } from './clienteApi'

export function Arrepentimiento() {
  const token = new URLSearchParams(window.location.search).get('token')
  const [mail, setMail] = useState('')
  const [comentario, setComentario] = useState('')
  const [estado, setEstado] = useState<'form' | 'enviado' | 'confirmando' | 'hecho' | 'error'>(token ? 'confirmando' : 'form')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!token) return
    pedirCliente<{ estado: string }>('/arrepentimiento/confirmar', { metodo: 'POST', cuerpo: { token }, sinSesion: true })
      .then(r => {
        if (r.estado === 'procesada') { setEstado('hecho'); return }
        setEstado('error')
        setError('Lo recibimos, pero todavía no se pudo completar: se reintenta solo y te llega un email con el resultado.')
      })
      .catch(e => { setEstado('error'); setError(e instanceof Error ? e.message : 'No se pudo confirmar') })
  }, [token])

  async function enviar() {
    setError('')
    try {
      await pedirCliente('/arrepentimiento', { metodo: 'POST', cuerpo: { mail, comentario: comentario || null }, sinSesion: true })
      setEstado('enviado')
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo enviar') }
  }

  return (
    <main className="contenido" style={{ margin: '0 auto', maxWidth: 640 }}>
      <h1>Botón de arrepentimiento</h1>
      <p className="sub">Podés arrepentirte de la suscripción dentro de los 10 días corridos desde el pago o desde que recibiste el equipo (lo último), sin explicar por qué y sin costo: cancelamos la suscripción, te devolvemos todo lo pagado y, si el equipo ya salió, coordinamos su devolución sin cargo. Pasado ese plazo, es una baja: no se cobra más y el servicio sigue hasta el fin del año pago.</p>
      {estado === 'form' && (
        <section className="tarjeta">
          <label htmlFor="a-mail">Email de tu cuenta de Centinela</label>
          <input id="a-mail" type="email" autoComplete="email" value={mail} onChange={e => setMail(e.target.value)} />
          <label htmlFor="a-com">Comentario (opcional)</label>
          <textarea id="a-com" value={comentario} onChange={e => setComentario(e.target.value)} maxLength={1000} />
          {error && <p className="aviso aviso-error" role="alert">{error}</p>}
          <button type="button" className="boton boton-principal" style={{ marginTop: 10 }} disabled={!mail.includes('@')} onClick={() => void enviar()}>Me arrepiento</button>
        </section>
      )}
      {estado === 'enviado' && <p className="aviso aviso-ok" role="status">Listo. Si ese email es de una cuenta de Centinela, te llega un enlace para confirmarlo (vale 48 horas). Si no llega, revisá el correo no deseado.</p>}
      {estado === 'confirmando' && <p className="sub">Confirmando…</p>}
      {estado === 'hecho' && <p className="aviso aviso-ok" role="status">Hecho: tu pedido quedó procesado y te mandamos un email con todo lo que se hizo.</p>}
      {estado === 'error' && <p className="aviso aviso-error" role="alert">{error}</p>}
      <p className="sub chico"><a href="/legales/terminos">Términos y condiciones</a> · <a href="/legales/privacidad">Privacidad</a> · <a href="/suscripcion">Mi suscripción</a></p>
    </main>
  )
}
