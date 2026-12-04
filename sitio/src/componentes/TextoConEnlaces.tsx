// Texto de un email con las direcciones web y los emails como enlaces tocables (estándar D5, el mismo componente en
// todas las casillas). React escapa el texto: nunca se inyecta HTML. Los enlaces abren en otra pestaña sin pasar la
// página de origen; las URLs largas hacen salto de línea.
import { Fragment } from 'react'
import { partesConEnlaces } from '../lib/enlacesTexto'

export function TextoConEnlaces({ texto }: { texto: string }) {
  return (
    <>
      {partesConEnlaces(texto).map((p, i) => p.tipo === 'texto'
        ? <Fragment key={i}>{p.texto}</Fragment>
        : (
          <a key={i} href={p.href} {...(p.href.startsWith('mailto:') ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
            className="enlace-texto">{p.texto}</a>
        ))}
    </>
  )
}
