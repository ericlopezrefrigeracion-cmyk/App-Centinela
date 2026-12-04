// Ingreso del superadmin: contraseña y Google Authenticator (la primera vez, con el QR para darlo de alta). Desde acá
// también "Olvidé mi contraseña" (es la forma de elegir la primera).
import { useEffect, useState, type FormEvent } from 'react'
import QRCode from 'qrcode'
import { api } from '../lib/api'

type Paso = { tipo: 'clave' } | { tipo: '2fa'; desafio: string } | { tipo: 'alta2fa'; desafio: string; otpauthUrl: string; secreto: string }

export function Ingresar({ alEntrar }: { alEntrar: () => void }) {
  const [paso, setPaso] = useState<Paso>({ tipo: 'clave' })
  const [email, setEmail] = useState('')
  const [contrasena, setContrasena] = useState('')
  const [codigo, setCodigo] = useState('')
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  const [qr, setQr] = useState('')
  const [enviando, setEnviando] = useState(false)

  useEffect(() => {
    if (paso.tipo === 'alta2fa') void QRCode.toDataURL(paso.otpauthUrl, { margin: 1, width: 220 }).then(setQr)
  }, [paso])

  async function enviar(e: FormEvent) {
    e.preventDefault()
    setError(''); setEnviando(true)
    try {
      if (paso.tipo === 'clave') {
        const r = await api<{ paso: '2fa' | 'alta2fa'; desafio: string; otpauthUrl?: string; secreto?: string }>('/auth/ingresar', { metodo: 'POST', cuerpo: { email, contrasena } })
        setPaso(r.paso === 'alta2fa' ? { tipo: 'alta2fa', desafio: r.desafio, otpauthUrl: r.otpauthUrl!, secreto: r.secreto! } : { tipo: '2fa', desafio: r.desafio })
      } else {
        await api('/auth/2fa', { metodo: 'POST', cuerpo: { desafio: paso.desafio, codigo: codigo.trim() } })
        alEntrar()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo ingresar')
    } finally {
      setEnviando(false)
    }
  }

  async function olvide() {
    setError(''); setAviso('')
    if (!email.trim()) { setError('Escribí tu email arriba y tocá de nuevo.'); return }
    await api('/auth/recuperar', { metodo: 'POST', cuerpo: { email } }).catch(() => {})
    setAviso('Si el email es del superadmin, te llegó un enlace para elegir la contraseña.')
  }

  return (
    <main className="ingreso">
      <h1>Centinela <span className="sub">superadmin</span></h1>
      <form className="tarjeta" onSubmit={e => void enviar(e)}>
        {error && <p className="aviso aviso-error" role="alert">{error}</p>}
        {aviso && <p className="aviso aviso-ok" role="status">{aviso}</p>}
        {paso.tipo === 'clave' ? (
          <>
            <label htmlFor="email">Email</label>
            <input id="email" type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required />
            <label htmlFor="clave">Contraseña</label>
            <input id="clave" type="password" autoComplete="current-password" value={contrasena} onChange={e => setContrasena(e.target.value)} required />
          </>
        ) : (
          <>
            {paso.tipo === 'alta2fa' && (
              <>
                <p>Escaneá este código con Google Authenticator (es obligatorio para el superadmin).</p>
                {qr && <p><span className="qr"><img src={qr} width={220} height={220} alt="Código QR para Google Authenticator" /></span></p>}
                <p className="sub chico">Si no podés escanearlo, cargá esta clave a mano: <code>{paso.secreto}</code></p>
              </>
            )}
            <label htmlFor="codigo">Código de 6 números de Google Authenticator</label>
            <input id="codigo" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={codigo} onChange={e => setCodigo(e.target.value)} required autoFocus />
          </>
        )}
        <div className="fila" style={{ marginTop: 14 }}>
          <button className="boton boton-principal" disabled={enviando}>{paso.tipo === 'clave' ? 'Ingresar' : 'Confirmar'}</button>
          {paso.tipo === 'clave' && <button type="button" className="boton" onClick={() => void olvide()}>Olvidé mi contraseña</button>}
        </div>
      </form>
    </main>
  )
}

export function Restablecer() {
  const token = new URLSearchParams(window.location.search).get('token') ?? ''
  const [contrasena, setContrasena] = useState('')
  const [estado, setEstado] = useState<{ tipo: 'error' | 'ok'; texto: string } | null>(null)

  async function enviar(e: FormEvent) {
    e.preventDefault()
    try {
      await api('/auth/restablecer', { metodo: 'POST', cuerpo: { token, contrasena } })
      setEstado({ tipo: 'ok', texto: 'Listo. Ya podés ingresar con tu contraseña nueva.' })
    } catch (err) {
      setEstado({ tipo: 'error', texto: err instanceof Error ? err.message : 'No se pudo guardar' })
    }
  }

  return (
    <main className="ingreso">
      <h1>Elegí tu contraseña</h1>
      <form className="tarjeta" onSubmit={e => void enviar(e)}>
        {estado && <p className={`aviso aviso-${estado.tipo}`} role="status">{estado.texto}</p>}
        <label htmlFor="nueva">Contraseña nueva (12 caracteres o más)</label>
        <input id="nueva" type="password" autoComplete="new-password" minLength={12} value={contrasena} onChange={e => setContrasena(e.target.value)} required />
        <div className="fila" style={{ marginTop: 14 }}>
          <button className="boton boton-principal">Guardar</button>
          <a className="boton" href="/admin/">Ir a ingresar</a>
        </div>
      </form>
    </main>
  )
}
