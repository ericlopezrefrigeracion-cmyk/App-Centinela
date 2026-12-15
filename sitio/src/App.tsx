// Superadmin de Centinela (solo Eric): ingreso con Google Authenticator y, adentro, el menú lateral común (ESTANDARES.md
// D11, plantillas/menu-lateral) con los nombres, el orden y el aspecto de los demás paneles: Clientes, Bajas, Avisos,
// Registros, Correo, Parámetros, Integraciones (ARCA incluida), Bitácora y Servidor (D3). Abajo del menú, solo el
// usuario y Salir: el tema y las ayudas (D8) están en Preferencias, arriba de todo en Parámetros. Abajo de la pantalla,
// el aviso de versión nueva (D7).
import { useCallback, useEffect, useState } from 'react'
import { MenuLateral } from './componentes/MenuLateral'
import { Icono, type NombreIcono } from './componentes/iconos'
import { TirarParaActualizar } from './componentes/TirarParaActualizar'
import { cargarAyudas, InterruptorAyudas } from './componentes/GuiaAyuda'
import { SelectorTema } from './componentes/SelectorTema'
import { Preferencias } from './componentes/Preferencias'
import { api, ErrorApi } from './lib/api'
import { hayFormularioSucio } from './lib/formularioSinPisar'
import { novedades, recargaAutomatica, transporteSSE } from './lib/novedades'
import { idDeRuta, rutaCanonica, seccionDeRuta, navegar, useRuta, type Seccion } from './lib/navegacion'
import { aplicarTema, leerCopia, resolverTema } from './lib/tema'
import { Ingresar, Restablecer } from './paginas/Ingresar'
import { Registros } from './paginas/Registros'
import { Clientes } from './paginas/Clientes'
import { Bajas } from './paginas/Bajas'
import { Avisos } from './paginas/Avisos'
import { Casilla } from './paginas/Casilla'
import { Integraciones } from './paginas/Integraciones'
import { Configuracion } from './paginas/Configuracion'
import { Bitacora } from './paginas/Bitacora'
import { Servidor } from './paginas/Servidor'
import { AvisoVersion } from './componentes/AvisoVersion'

export interface Usuario { id: string; nombre: string; email: string; tema: string; mostrarAyudas?: boolean }

export const MENU: { id: Seccion; texto: string; icono: NombreIcono }[] = [
  { id: 'clientes', texto: 'Clientes', icono: 'grupo' },
  { id: 'bajas', texto: 'Bajas', icono: 'personaMenos' },
  // Alertas de los equipos (15/12/2026): lo que manda Telemet y lo que salió por email y WhatsApp.
  { id: 'avisos', texto: 'Avisos', icono: 'alerta' },
  { id: 'registros', texto: 'Registros', icono: 'persona' },
  { id: 'correo', texto: 'Correo', icono: 'correo' },
  { id: 'parametros', texto: 'Parámetros', icono: 'ajustes' },
  { id: 'integraciones', texto: 'Integraciones', icono: 'enchufe' },
  { id: 'bitacora', texto: 'Bitácora', icono: 'lista' },
  { id: 'servidor', texto: 'Servidor', icono: 'servidor' },
]

/** Los temas que mueven los contadores del menú (Registros, Correo, Clientes y Bajas). */
const TEMAS_CONTADORES = ['registros', 'correo', 'clientes', 'bajas']

// La preferencia de las ayudas se guarda en la cuenta (D8); estable, fuera del componente.
const guardarAyudas = (mostrar: boolean) => api('/auth/ayudas', { metodo: 'PUT', cuerpo: { mostrar } })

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

  // Un enlace con el nombre viejo de una sección (/admin/casilla, /admin/configuracion, /admin/actividad) queda con el nuevo.
  useEffect(() => {
    const canonica = rutaCanonica(ruta)
    if (canonica) window.history.replaceState(null, '', canonica + window.location.hash)
  }, [ruta])
  useEffect(() => { void cargarUsuario() }, [cargarUsuario])
  useEffect(() => { cargarAyudas(usuario?.mostrarAyudas !== false, usuario ? guardarAyudas : null) }, [usuario])
  // Canal de novedades (ESTANDARES D12): con la sesión iniciada, la API avisa qué tema cambió. Antes de cada conexión
  // se confirma la sesión con el cliente de la API (que la renueva si venció).
  const haySesion = !!usuario
  useEffect(() => {
    if (!haySesion) return
    return novedades.iniciar(transporteSSE({ url: '/api/novedades', preparar: () => api('/novedades/sesion') }), document)
  }, [haySesion])
  // Los contadores del menú: al entrar, al cambiar de sección y, con la regla común, apenas la API avisa que cambió
  // algo de lo que cuentan; cada minuto solo si el canal no conecta, y nada con la pestaña oculta.
  useEffect(() => {
    if (!haySesion) return
    cargarContadores()
    return recargaAutomatica({ temas: TEMAS_CONTADORES, cadaMs: 60_000, doc: document, sucio: hayFormularioSucio, recargar: cargarContadores })
  }, [haySesion, cargarContadores, ruta])

  const seccion = seccionDeRuta(ruta)
  if (seccion === 'restablecer') return <Restablecer />
  if (usuario === undefined) return <p className="contenido sub">Cargando…</p>
  if (!usuario) return <Ingresar alEntrar={cargarUsuario} />

  async function salir() {
    await api('/auth/salir', { metodo: 'POST' }).catch(() => {})
    setUsuario(null)
  }

  const contador = (id: Seccion) => ({ registros: contadores.registrosSinAtender, correo: contadores.casillaSinLeer, clientes: contadores.clientesAtender, bajas: contadores.bajasConError } as Partial<Record<Seccion, number>>)[id] ?? 0
  const tema = resolverTema(usuario.tema, leerCopia())
  return (
    <>
    <TirarParaActualizar />
    <MenuLateral
      etiqueta="Secciones del panel"
      elementos={MENU.map(m => ({ id: m.id, texto: m.texto, icono: <Icono nombre={m.icono} />, a: `/admin/${m.id}`, activo: seccion === m.id, contador: contador(m.id) }))}
      marca={<span className="marca-panel">Centinela<span className="marca-panel-sub">Superadmin</span></span>}
      marcaCorta={<span className="marca-panel marca-corta">C</span>}
      claveGuardado="centinela.menuAchicado" navegar={navegar}
      iconos={{ menu: <Icono nombre="menu" />, cerrar: <Icono nombre="cerrar" />, achicar: <Icono nombre="achicar" />, grupo: <Icono nombre="abajo" /> }}
      pie={achicado => achicado ? (
        <button type="button" className="pie-salir pie-salir-icono" onClick={() => void salir()} aria-label="Salir" title="Salir"><Icono nombre="salir" /></button>
      ) : (
        <div className="pie-menu">
          <p className="pie-usuario">{usuario.email} · con doble factor</p>
          <button type="button" className="pie-salir" onClick={() => void salir()}><Icono nombre="salir" /> Salir</button>
        </div>
      )}
    >
      <main className="contenido">
        {seccion === 'clientes' && <Clientes key={idDeRuta(ruta) ?? 'lista'} id={idDeRuta(ruta)} alCambiar={cargarContadores} />}
        {seccion === 'bajas' && <Bajas alCambiar={cargarContadores} />}
        {seccion === 'avisos' && <Avisos />}
        {seccion === 'registros' && <Registros alCambiar={cargarContadores} />}
        {seccion === 'correo' && <Casilla alCambiar={cargarContadores} />}
        {/* Preferencias (D11, G1 y D8): el tema del panel (Claro / Auto / Oscuro) y las ayudas, guardados en la cuenta. */}
        {seccion === 'parametros' && (
          <Configuracion preferencias={<Preferencias tema={<SelectorTema actual={tema} alCambiar={t => setUsuario({ ...usuario, tema: t })} />} ayudas={<InterruptorAyudas />} />} />
        )}
        {seccion === 'integraciones' && <Integraciones />}
        {seccion === 'bitacora' && <Bitacora />}
        {seccion === 'servidor' && <Servidor />}
      </main>
    </MenuLateral>
    <AvisoVersion pagina="/admin/" entrada="admin" nombre="el panel" />
    </>
  )
}
