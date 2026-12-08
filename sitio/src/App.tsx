// Superadmin de Centinela (solo Eric): ingreso con Google Authenticator y, adentro, el menú lateral (ESTANDARES.md
// D11) con Clientes (lo comercial, desde el 08/12/2026), Bajas, Registros, Casilla, Integraciones, Configuración y
// Actividad, y Servidor (ESTANDARES D3). Abajo, el aviso de versión nueva (D7).
import { useCallback, useEffect, useState } from 'react'
import { MenuLateral } from './componentes/MenuLateral'
import { Icono, type NombreIcono } from './componentes/iconos'
import { TirarParaActualizar } from './componentes/TirarParaActualizar'
import { api, ErrorApi } from './lib/api'
import { idDeRuta, navegar, seccionDeRuta, useRuta, type Seccion } from './lib/navegacion'
import { aplicarTema, leerCopia, resolverTema } from './lib/tema'
import { Ingresar, Restablecer } from './paginas/Ingresar'
import { Registros } from './paginas/Registros'
import { Clientes } from './paginas/Clientes'
import { Bajas } from './paginas/Bajas'
import { Casilla } from './paginas/Casilla'
import { Integraciones } from './paginas/Integraciones'
import { Configuracion } from './paginas/Configuracion'
import { Actividad } from './paginas/Actividad'
import { Servidor } from './paginas/Servidor'
import { AvisoVersion } from './componentes/AvisoVersion'

export interface Usuario { id: string; nombre: string; email: string; tema: string }

const MENU: { id: Seccion; texto: string; icono: NombreIcono }[] = [
  { id: 'clientes', texto: 'Clientes', icono: 'grupo' },
  { id: 'bajas', texto: 'Bajas', icono: 'personaMenos' },
  { id: 'registros', texto: 'Registros', icono: 'persona' },
  { id: 'casilla', texto: 'Casilla', icono: 'correo' },
  { id: 'integraciones', texto: 'Integraciones', icono: 'enchufe' },
  { id: 'configuracion', texto: 'Configuración', icono: 'ajustes' },
  { id: 'actividad', texto: 'Actividad', icono: 'lista' },
  { id: 'servidor', texto: 'Servidor', icono: 'servidor' },
]

export function App() {
  const ruta = useRuta()
  const [usuario, setUsuario] = useState<Usuario | null | undefined>(undefined)
  const [contadores, setContadores] = useState({ registrosSinAtender: 0, casillaSinLeer: 0, clientesAtender: 0, bajasConError: 0 })

  const cargarUsuario = useCallback(async () => {
    try {
      const r = await api<{ usuario: Usuario }>('/auth/yo')
      setUsuario(r.usuario)
      aplicarTema(resolverTema(r.usuario.tema, leerCopia()))
    } catch (e) {
      if (e instanceof ErrorApi && e.estado === 401) {
        const renovado = await fetch('/api/auth/renovar', { method: 'POST' }).then(x => x.ok).catch(() => false)
        if (renovado) { const r = await api<{ usuario: Usuario }>('/auth/yo').catch(() => null); setUsuario(r?.usuario ?? null); return }
      }
      setUsuario(null)
    }
  }, [])

  const cargarContadores = useCallback(() => {
    api<typeof contadores>('/admin/resumen').then(setContadores).catch(() => {})
  }, [])

  useEffect(() => { void cargarUsuario() }, [cargarUsuario])
  useEffect(() => {
    if (!usuario) return
    cargarContadores()
    const t = setInterval(cargarContadores, 60_000)
    return () => clearInterval(t)
  }, [usuario, cargarContadores, ruta])

  const seccion = seccionDeRuta(ruta)
  if (seccion === 'restablecer') return <Restablecer />
  if (usuario === undefined) return <p className="contenido sub">Cargando…</p>
  if (!usuario) return <Ingresar alEntrar={cargarUsuario} />

  async function salir() {
    await api('/auth/salir', { metodo: 'POST' }).catch(() => {})
    setUsuario(null)
  }

  const contador = (id: Seccion) => ({ registros: contadores.registrosSinAtender, casilla: contadores.casillaSinLeer, clientes: contadores.clientesAtender, bajas: contadores.bajasConError } as Partial<Record<Seccion, number>>)[id] ?? 0
  const marca = <span className="marca-panel">Centinela <span className="sub chico">superadmin</span></span>
  return (
    <>
    <TirarParaActualizar />
    <MenuLateral
      etiqueta="Secciones del panel"
      elementos={MENU.map(m => ({ id: m.id, texto: m.texto, icono: <Icono nombre={m.icono} />, a: `/admin/${m.id}`, activo: seccion === m.id, contador: contador(m.id) }))}
      marca={marca} marcaCorta={<span className="marca-panel met">C</span>}
      claveGuardado="centinela.menuAchicado" navegar={navegar}
      iconos={{ menu: <Icono nombre="menu" />, cerrar: <Icono nombre="cerrar" />, achicar: <Icono nombre="achicar" />, grupo: <Icono nombre="abajo" /> }}
      pie={achicado => (
        <div className="fila" style={{ padding: 8 }}>
          {!achicado && <span className="sub chico">{usuario.email}</span>}
          <button type="button" className="boton boton-icono" onClick={() => void salir()} aria-label="Salir" title="Salir"><Icono nombre="salir" /></button>
        </div>
      )}
    >
      <main className="contenido">
        {seccion === 'clientes' && <Clientes key={idDeRuta(ruta) ?? 'lista'} id={idDeRuta(ruta)} alCambiar={cargarContadores} />}
        {seccion === 'bajas' && <Bajas alCambiar={cargarContadores} />}
        {seccion === 'registros' && <Registros alCambiar={cargarContadores} />}
        {seccion === 'casilla' && <Casilla alCambiar={cargarContadores} />}
        {seccion === 'integraciones' && <Integraciones />}
        {seccion === 'configuracion' && <Configuracion tema={resolverTema(usuario.tema, leerCopia())} alCambiarTema={t => setUsuario({ ...usuario, tema: t })} />}
        {seccion === 'actividad' && <Actividad />}
        {seccion === 'servidor' && <Servidor />}
      </main>
    </MenuLateral>
    <AvisoVersion pagina="/admin/" entrada="admin" nombre="el panel" />
    </>
  )
}
