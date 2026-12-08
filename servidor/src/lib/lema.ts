// El lema de Centinela (pedido de Eric del 04/12/2026, Web-redes/docs/centinela-lema.md): "La tranquilidad de saber."
// Vive en Configuración → Marca (parámetro `marca`, lo carga el seed una vez y después se edita en el superadmin) y lo
// usan la landing /martin (título, descripción, hero y cierre), la firma de cada email que sale y la app de clientes
// (GET /api/marca). Sin lema no se muestra nada: las secciones {{#lema}} desaparecen y quedan las {{^lema}}.
// Sin dependencias: también lo usa el armado del sitio (sitio/vite.config.ts) para la copia estática de la landing.

/** La marca que se ve en los textos: el nombre y el lema (vacío: sin lema). */
export interface MarcaTextos { nombre: string; lema: string }

/** La marca de entrada (el seed la carga una vez; después se edita en el superadmin). También es el nombre del /llms.txt mínimo. */
export const MARCA_INICIAL: MarcaTextos = { nombre: 'Centinela', lema: 'La tranquilidad de saber.' }

export const escaparHtml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/** El lema limpio (espacios de más afuera); vacío si no hay. */
export function lemaLimpio(lema: string | null | undefined): string {
  return (lema ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * Aplica el lema a una plantilla HTML: {{#lema}}…{{/lema}} va solo con lema, {{^lema}}…{{/lema}} solo sin lema y
 * {{lema}} se reemplaza por el lema escapado. Nada de esto queda en la salida.
 */
export function aplicarLema(html: string, lema: string | null | undefined): string {
  const l = lemaLimpio(lema)
  return html
    .replace(/\{\{#lema\}\}([\s\S]*?)\{\{\/lema\}\}/g, (_m, adentro: string) => (l ? adentro : ''))
    .replace(/\{\{\^lema\}\}([\s\S]*?)\{\{\/lema\}\}/g, (_m, adentro: string) => (l ? '' : adentro))
    .replaceAll('{{lema}}', escaparHtml(l))
}

/** La firma de los emails: "Centinela. La tranquilidad de saber." (sin lema, solo el nombre). */
export function textoFirma(m: MarcaTextos): string {
  const nombre = m.nombre.trim()
  const lema = lemaLimpio(m.lema)
  if (!nombre) return lema
  return lema ? `${nombre}. ${lema}` : nombre
}
