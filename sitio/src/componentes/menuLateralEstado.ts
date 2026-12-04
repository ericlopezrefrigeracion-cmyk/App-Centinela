// Menú lateral del panel (ESTANDARES D11): la parte sin pantalla. Tipos de las entradas, el texto de los contadores,
// qué grupo arranca abierto y la preferencia de "achicado a íconos" guardada en el navegador.
// Fuente única: Proyectos/plantillas/menu-lateral/. Se copia tal cual a cada proyecto (si se mejora, se mejora allá).
import type { ReactNode } from 'react'

/** Hasta este ancho (en px) el menú se abre con el botón de la barra de arriba; desde el siguiente, queda fijo. */
export const ANCHO_MOVIL_MAX = 767
/** La misma condición para matchMedia (el CSS usa el mismo número en sus @media). */
export const CONSULTA_ESCRITORIO = `(min-width: ${ANCHO_MOVIL_MAX + 1}px)`

/** Una sección del panel. Con `a` se dibuja como enlace; sin `a`, como botón (paneles que cambian de pestaña por estado). */
export interface EntradaMenu {
  id: string
  texto: string
  icono: ReactNode
  activo: boolean
  a?: string
  /** Pendientes de esa sección (sin leer, por atender…): 0 o nada no muestra nada. */
  contador?: number
  /** Color propio de este contador (por ejemplo, el de cada canal en ClimaDesk), como valor CSS: "var(--c-green-500)".
   *  Sin él, los colores de siempre (--ml-contador-fondo y --ml-contador-texto). */
  colorContador?: { fondo: string; texto?: string }
  alElegir?: () => void
}

/** Un grupo plegable de secciones (ClimaDesk). Achicado a íconos, sus secciones se ven sueltas. */
export interface GrupoMenu {
  id: string
  texto: string
  icono: ReactNode
  entradas: EntradaMenu[]
}

export type ElementoMenu = EntradaMenu | GrupoMenu

export const esGrupo = (e: ElementoMenu): e is GrupoMenu => 'entradas' in e

/** Texto del contador: nada si no hay pendientes y "99+" desde 100. */
export function textoContador(n?: number | null): string | null {
  if (!n || n <= 0) return null
  return n > 99 ? '99+' : String(Math.floor(n))
}

/** La sección activa, esté suelta o dentro de un grupo. */
export function entradaActiva(elementos: ElementoMenu[]): EntradaMenu | undefined {
  for (const e of elementos) {
    if (esGrupo(e)) { const a = e.entradas.find((x) => x.activo); if (a) return a }
    else if (e.activo) return e
  }
  return undefined
}

/** El id del grupo que tiene la sección activa (para abrirlo solo). */
export function grupoDeLaActiva(elementos: ElementoMenu[]): string | undefined {
  return elementos.find((e) => esGrupo(e) && e.entradas.some((x) => x.activo))?.id
}

/** Suma de los contadores de un grupo: se muestra en el grupo cuando está cerrado (si no, no se verían). */
export function totalGrupo(g: GrupoMenu): number {
  return g.entradas.reduce((t, x) => t + (x.contador && x.contador > 0 ? x.contador : 0), 0)
}

/** Lo mínimo de localStorage que se usa (los tests pasan uno propio). */
export interface AlmacenPreferencia {
  getItem(clave: string): string | null
  setItem(clave: string, valor: string): void
}

function almacenDelNavegador(): AlmacenPreferencia | null {
  // En una ventana privada o con los datos del sitio bloqueados, solo tocar localStorage ya puede tirar error.
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

/** Si la persona dejó el menú achicado a íconos en este navegador (si no se puede leer, abierto). */
export function leerAchicado(clave: string, almacen: AlmacenPreferencia | null = almacenDelNavegador()): boolean {
  try { return almacen?.getItem(clave) === '1' } catch { return false }
}

/** Guarda la preferencia; si el navegador no deja, sigue andando igual (solo no la recuerda). */
export function guardarAchicado(clave: string, achicado: boolean, almacen: AlmacenPreferencia | null = almacenDelNavegador()): void {
  try { almacen?.setItem(clave, achicado ? '1' : '0') } catch { /* sin almacenamiento: no se recuerda */ }
}

/** Si la pantalla es de escritorio (sin matchMedia, como en los tests, se toma escritorio). */
export function esEscritorio(): boolean {
  try { return typeof matchMedia !== 'function' || matchMedia(CONSULTA_ESCRITORIO).matches } catch { return true }
}
