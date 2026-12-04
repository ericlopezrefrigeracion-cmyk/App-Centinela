// La firma de cada email que sale de Centinela (pedido de Eric del 04/12/2026, Web-redes/docs/centinela-lema.md): la
// casilla de Martín (martin@altoque.pro), los avisos y el registro. "Centinela. La tranquilidad de saber.", con el
// nombre y el lema de Configuración → Marca. Se agrega en un solo lugar (el envío de app.ts), así ningún email sale sin
// ella. Lo que se guarda en la casilla es lo que se escribió, sin la firma.
import { textoPlano, type Mensaje } from './correo'
import { textoFirma, type MarcaTextos } from './lema'

const escapar = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** El mensaje con la firma al final del HTML (antes de </body> si lo tiene) y del texto plano. Sin firma, igual. */
export function conFirma(m: Mensaje, marca: MarcaTextos | null | undefined): Mensaje {
  const firma = marca ? textoFirma(marca) : ''
  if (!firma) return m
  const bloque = `<p style="margin:24px 0 0;font-family:Arial,sans-serif;font-size:13px;color:#666">${escapar(firma)}</p>`
  const html = /<\/body>/i.test(m.html) ? m.html.replace(/<\/body>/i, `${bloque}</body>`) : `${m.html}${bloque}`
  const texto = `${m.texto ?? textoPlano(m.html)}\n\n-- \n${firma}`
  return { ...m, html, texto }
}
