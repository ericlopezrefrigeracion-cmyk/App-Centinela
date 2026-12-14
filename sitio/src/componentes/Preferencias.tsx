// Preferencias del usuario (ESTANDARES D11, G1 y D8): el tema (Claro / Auto / Oscuro) y "Mostrar las ayudas" van
// juntos en un bloque, siempre con este nombre y en este orden. Vive en Parámetros (arriba de todo, o en su primera
// pestaña) y, donde hay usuarios que no entran a Parámetros, también en su perfil. En el celular, en el mismo lugar.
// El pie del menú lateral ya no lleva estos controles: queda solo con el usuario y "Salir".
//
// No sabe cómo se guarda nada: recibe armados el selector de tema y el interruptor de ayudas del proyecto, que son
// los que aplican y guardan la elección por usuario (cada proyecto con su endpoint). Los colores son variables
// --pref-* que cada proyecto define con las de su tema (ver preferencias.css y el README).
// Fuente única: Proyectos/plantillas/menu-lateral/. Se copia tal cual a cada proyecto.
import { useId, type ReactNode } from 'react'
import './preferencias.css'

export interface TextosPreferencias {
  titulo: string
  nota: string
  tema: string
}

/** Los textos de siempre; un panel con más de un idioma pasa los suyos en `textos`. */
export const TEXTOS_PREFERENCIAS: TextosPreferencias = {
  titulo: 'Preferencias',
  nota: 'Son tuyas: se guardan en tu cuenta y te siguen en la computadora y en el celular. En "Auto", el tema es el de tu dispositivo.',
  tema: 'Tema',
}

export interface PropsPreferencias {
  /** El selector Claro / Auto / Oscuro del proyecto (su SelectorTema, con ícono y rótulo en cada botón). */
  tema: ReactNode
  /** El interruptor "Mostrar las ayudas" del proyecto (su InterruptorAyudas). Sin él, ese renglón no se dibuja. */
  ayudas?: ReactNode
  textos?: Partial<TextosPreferencias>
}

export function Preferencias({ tema, ayudas, textos }: PropsPreferencias) {
  const t = { ...TEXTOS_PREFERENCIAS, ...textos }
  const idTitulo = `preferencias-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  return (
    <section className="pref" aria-labelledby={idTitulo}>
      <h2 id={idTitulo} className="pref-titulo">{t.titulo}</h2>
      <p className="pref-nota">{t.nota}</p>
      <div className="pref-renglon" data-preferencia="tema">
        <span className="pref-nombre">{t.tema}</span>
        <div className="pref-control">{tema}</div>
      </div>
      {ayudas && <div className="pref-renglon" data-preferencia="ayudas"><div className="pref-entero">{ayudas}</div></div>}
    </section>
  )
}
