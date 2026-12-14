// Menú lateral del panel (ESTANDARES D11): la navegación principal entre secciones va a la izquierda, no en pestañas
// arriba. Escritorio: fijo, con la sección activa resaltada y un botón para achicarlo a solo íconos (se recuerda en
// el navegador). Celular: una barra arriba con el botón del menú; el menú se abre encima y se cierra al elegir una
// sección, al tocar afuera, con Escape o con la X. Los contadores van al lado de cada sección.
//
// No depende del router ni de Tailwind: recibe las secciones ya armadas (con `activo` calculado por el proyecto), una
// función `navegar` del router y los íconos del archivo de íconos del proyecto (G2). Los colores son variables
// --ml-* que cada proyecto define con los de su tema (ver menuLateral.css y el README).
// Fuente única: Proyectos/plantillas/menu-lateral/. Se copia tal cual a cada proyecto.
import { useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import './menuLateral.css'
import {
  CONSULTA_ESCRITORIO, esEscritorio, esGrupo, grupoDeLaActiva, guardarAchicado, leerAchicado, textoContador, totalGrupo,
  type AlmacenPreferencia, type ElementoMenu, type EntradaMenu, type GrupoMenu,
} from './menuLateralEstado'

export interface IconosMenuLateral {
  /** Botón que abre el menú en el celular (tres rayas). */
  menu: ReactNode
  /** X que lo cierra en el celular. */
  cerrar: ReactNode
  /** Flecha a la izquierda: achicar a íconos (se da vuelta para volver a mostrar los nombres). */
  achicar: ReactNode
  /** Flecha hacia abajo de los grupos (solo si hay grupos). */
  grupo?: ReactNode
}

export interface PropsMenuLateral {
  /** Nombre del menú para los lectores de pantalla ("Secciones del panel"). */
  etiqueta: string
  elementos: ElementoMenu[]
  /** Marca o título de arriba del menú (también va en la barra del celular). */
  marca: ReactNode
  /** Versión corta de la marca para el menú achicado (una inicial o el logo). */
  marcaCorta?: ReactNode
  /** Lo de abajo del menú: solo el usuario y "Salir" (el tema y las ayudas van en Preferencias); recibe si está achicado para mostrar solo íconos. */
  pie?: (achicado: boolean) => ReactNode
  /** Lo que va a la derecha en la barra del celular (por ejemplo, un aviso o un contador; el tema no: va en Preferencias). */
  barraMovil?: ReactNode
  /** navigate del router: los enlaces se abren sin recargar (con Ctrl o la rueda, en otra pestaña como siempre). */
  navegar?: (a: string) => void
  /** Base del router (el basename de BrowserRouter, por ejemplo "/app"): se antepone en el href de los enlaces. */
  prefijo?: string
  /** Clave de localStorage para recordar el achicado (una por panel: "mayorista.menuAchicado"). */
  claveGuardado: string
  iconos: IconosMenuLateral
  /** Solo para los tests. */
  almacen?: AlmacenPreferencia | null
  children: ReactNode
}

export function MenuLateral({ etiqueta, elementos, marca, marcaCorta, pie, barraMovil, navegar, prefijo = '', claveGuardado, iconos, almacen, children }: PropsMenuLateral) {
  const [achicadoGuardado, setAchicadoGuardado] = useState(() => leerAchicado(claveGuardado, almacen))
  const [escritorio, setEscritorio] = useState(esEscritorio)
  const [abierto, setAbierto] = useState(false)
  const activaEnGrupo = grupoDeLaActiva(elementos)
  const [gruposAbiertos, setGruposAbiertos] = useState<Record<string, boolean>>(() => (activaEnGrupo ? { [activaEnGrupo]: true } : {}))
  const idLateral = `menu-lateral-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const botonAbrir = useRef<HTMLButtonElement>(null)
  const botonCerrar = useRef<HTMLButtonElement>(null)

  // En el celular el menú siempre muestra los nombres: el achicado es solo de la computadora.
  const achicado = achicadoGuardado && escritorio

  // Al pasar de celular a computadora (o al revés, girando una tableta) el menú se acomoda solo.
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const mq = matchMedia(CONSULTA_ESCRITORIO)
    const alCambiar = () => { setEscritorio(mq.matches); if (mq.matches) setAbierto(false) }
    mq.addEventListener?.('change', alCambiar)
    return () => mq.removeEventListener?.('change', alCambiar)
  }, [])

  // Si se llega a una sección de un grupo cerrado (por un enlace), el grupo se abre.
  useEffect(() => {
    if (activaEnGrupo) setGruposAbiertos((g) => (g[activaEnGrupo] ? g : { ...g, [activaEnGrupo]: true }))
  }, [activaEnGrupo])

  // Abierto en el celular: Escape lo cierra, la página de atrás no se desplaza y el foco entra al menú.
  useEffect(() => {
    if (!abierto) return
    const alTeclear = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrar() }
    document.addEventListener('keydown', alTeclear)
    const desplazamiento = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    botonCerrar.current?.focus()
    return () => { document.removeEventListener('keydown', alTeclear); document.body.style.overflow = desplazamiento }
  }, [abierto])

  /** Cierra el menú del celular y devuelve el foco al botón que lo abrió. */
  function cerrar() {
    setAbierto(false)
    botonAbrir.current?.focus()
  }

  function cambiarAchicado() {
    const nuevo = !achicadoGuardado
    setAchicadoGuardado(nuevo)
    guardarAchicado(claveGuardado, nuevo, almacen)
  }

  function elegir(e: MouseEvent, entrada: EntradaMenu) {
    if (entrada.a && navegar) {
      // Ctrl, Shift, Cmd o la rueda: que el navegador lo abra en otra pestaña o ventana, como cualquier enlace.
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      e.preventDefault()
      navegar(entrada.a)
    }
    entrada.alElegir?.()
    setAbierto(false)
  }

  function dibujarEntrada(entrada: EntradaMenu) {
    const contador = textoContador(entrada.contador)
    const contenido = (
      <>
        <span className="ml-icono" aria-hidden="true">{entrada.icono}</span>
        <span className="ml-texto">{entrada.texto}</span>
        {contador && <span className="ml-contador" style={entrada.colorContador ? { background: entrada.colorContador.fondo, color: entrada.colorContador.texto } : undefined}>{contador}</span>}
      </>
    )
    const comunes = {
      className: 'ml-entrada',
      'aria-current': entrada.activo ? ('page' as const) : undefined,
      // Achicado, el nombre aparece al pasar el mouse (y los lectores de pantalla lo siguen leyendo del texto oculto).
      title: achicado ? entrada.texto : undefined,
      onClick: (e: MouseEvent) => elegir(e, entrada),
    }
    return (
      <li key={entrada.id}>
        {entrada.a
          ? <a href={prefijo + entrada.a} {...comunes}>{contenido}</a>
          : <button type="button" {...comunes}>{contenido}</button>}
      </li>
    )
  }

  function dibujarGrupo(g: GrupoMenu) {
    const abiertoG = !!gruposAbiertos[g.id]
    const total = abiertoG ? null : textoContador(totalGrupo(g))
    const idSub = `${idLateral}-${g.id}`
    return (
      <li key={g.id} className="ml-grupo">
        <button
          type="button"
          className="ml-entrada ml-cabeza-grupo"
          aria-expanded={abiertoG}
          aria-controls={idSub}
          data-activo={!abiertoG && g.entradas.some((x) => x.activo) ? '' : undefined}
          onClick={() => setGruposAbiertos((s) => ({ ...s, [g.id]: !abiertoG }))}
        >
          <span className="ml-icono" aria-hidden="true">{g.icono}</span>
          <span className="ml-texto">{g.texto}</span>
          {total && <span className="ml-contador">{total}</span>}
          {iconos.grupo && <span className="ml-flecha" aria-hidden="true">{iconos.grupo}</span>}
        </button>
        {/* Cerrado no se dibuja (ni sus enlaces). Achicado a íconos, las secciones de todos los grupos se ven sueltas. */}
        {(abiertoG || achicado) && (
          <ul id={idSub} className="ml-subgrupo">
            {g.entradas.map(dibujarEntrada)}
          </ul>
        )}
      </li>
    )
  }

  const visibles = elementos.filter((e) => !esGrupo(e) || e.entradas.length > 0)

  return (
    <div className="ml-marco">
      {/* Celular: la barra de arriba con el botón del menú (en la computadora no se ve). */}
      <div className="ml-barra-movil" inert={abierto || undefined}>
        <button
          ref={botonAbrir}
          type="button"
          className="ml-boton"
          aria-label="Abrir el menú"
          aria-expanded={abierto}
          aria-controls={idLateral}
          onClick={() => setAbierto(true)}
        >
          {iconos.menu}
        </button>
        <div className="ml-barra-marca">{marca}</div>
        {barraMovil && <div className="ml-barra-extra">{barraMovil}</div>}
      </div>

      {abierto && <div className="ml-velo" aria-hidden="true" onClick={cerrar} />}

      <aside id={idLateral} className="ml-lateral" data-abierto={abierto ? '' : undefined} data-achicado={achicado ? '' : undefined}>
        <div className="ml-cabecera">
          <div className="ml-marca">
            {marcaCorta && achicado ? marcaCorta : marca}
          </div>
          <button ref={botonCerrar} type="button" className="ml-boton ml-cerrar" aria-label="Cerrar el menú" onClick={cerrar}>
            {iconos.cerrar}
          </button>
        </div>

        <nav className="ml-nav" aria-label={etiqueta}>
          <ul className="ml-lista">
            {visibles.map((e) => (esGrupo(e) ? dibujarGrupo(e) : dibujarEntrada(e)))}
          </ul>
        </nav>

        {pie && <div className="ml-pie">{pie(achicado)}</div>}

        <button
          type="button"
          className="ml-entrada ml-achicar"
          aria-pressed={achicado}
          title={achicado ? 'Mostrar los nombres del menú' : undefined}
          onClick={cambiarAchicado}
        >
          <span className="ml-icono" aria-hidden="true">{iconos.achicar}</span>
          <span className="ml-texto">Achicar el menú</span>
        </button>
      </aside>

      {/* Con el menú abierto en el celular, la página de atrás no recibe el foco ni los toques. */}
      <div className="ml-contenido" inert={abierto || undefined}>
        {children}
      </div>
    </div>
  )
}
