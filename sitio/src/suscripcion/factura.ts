// La factura para ver, imprimir o guardar en PDF (ESTANDARES G5, módulo comprobante-arca): el servidor manda la
// representación ya armada con lo que se informó a ARCA y acá solo se dibuja, en una hoja A4 clara, con el QR en
// vectores. La pestaña se abre en el mismo toque (Safari bloquea las que se abren después de un await) y todo el texto
// va escapado; sin <script> ni onclick (hereda la CSP).
import QRCode from 'qrcode'
import { fechaCalendario, fechaHoraAhora } from '../lib/fecha'

interface Renglon { etiqueta: string; valor: string }
export interface Representacion {
  encabezado: { letra: string; codigo: string; nombre: string; numero: string; copia: string; fechaEmision: string; renglones: Renglon[] }
  emisor: { nombre: string; renglones: Renglon[] }
  receptor: { nombre: string; renglones: Renglon[] }
  asociado: string | null
  servicio: Renglon[]
  importes: (Renglon & { total?: boolean })[]
  leyendas: string[]
  autorizacion: { renglones: Renglon[]; leyenda: string }
  qr: { url: string }
}
export interface FacturaVista {
  id: string; nombre: string; fecha: string | null; total: number; receptor: string
  periodo: { desde: string; hasta: string } | null; representacion: Representacion | null; archivo: string | null
}

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const renglon = (r: Renglon) => `<div>${r.etiqueta ? `<span class="et">${esc(r.etiqueta)}:</span> ` : ''}${esc(r.valor)}</div>`

/** El QR como SVG (cuadraditos negros sobre blanco, con 4 módulos de silencio por lado). */
export function qrSvg(texto: string, lado = 110): string {
  const qr = QRCode.create(texto, { errorCorrectionLevel: 'M' })
  const n = qr.modules.size
  const total = n + 8
  let rects = ''
  for (let f = 0; f < n; f++) for (let c = 0; c < n; c++) if (qr.modules.get(f, c)) rects += `<rect x="${c + 4}" y="${f + 4}" width="1" height="1"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${lado}" height="${lado}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><g fill="#000000">${rects}</g></svg>`
}

/** El HTML de la hoja (se testea aparte: escapado y sin scripts). */
export function htmlFactura(f: FacturaVista, marca = 'Centinela'): string {
  const r = f.representacion!
  return `<!doctype html><html lang="es-AR"><head><meta charset="utf-8"><title>${esc(f.archivo ?? f.nombre)}</title>
<style>
@page { size: A4; margin: 14mm; }
* { box-sizing: border-box; }
body { margin: 0; background: #ffffff; color: #111111; font: 12px/1.45 Arial, Helvetica, sans-serif; }
.hoja { max-width: 190mm; margin: 0 auto; padding: 8mm 0; }
.cab { display: grid; grid-template-columns: 1fr 70px 1fr; border: 1px solid #111111; }
.cab > div { padding: 10px; }
.letra { border-left: 1px solid #111111; border-right: 1px solid #111111; text-align: center; }
.letra b { display: block; font-size: 34px; line-height: 1; }
.copia { text-align: center; font-weight: 700; border: 1px solid #111111; border-bottom: 0; padding: 4px; letter-spacing: .1em; }
h1 { font-size: 18px; margin: 0 0 4px; }
h2 { font-size: 14px; margin: 0 0 6px; }
.dos { display: grid; grid-template-columns: 1fr 1fr; border: 1px solid #111111; border-top: 0; }
.dos > div { padding: 10px; }
.dos > div + div { border-left: 1px solid #111111; }
.bloque { border: 1px solid #111111; border-top: 0; padding: 10px; }
.et { color: #444444; }
table { width: 100%; border-collapse: collapse; }
td { padding: 4px 0; }
.num { text-align: right; white-space: nowrap; }
.total td { font-weight: 700; font-size: 14px; border-top: 1px solid #111111; padding-top: 6px; }
.pie { display: flex; gap: 14px; align-items: center; border: 1px solid #111111; border-top: 0; padding: 10px; }
.chico { font-size: 10px; color: #444444; }
</style></head><body><div class="hoja">
<div class="copia">${esc(r.encabezado.copia)}</div>
<div class="cab">
  <div><h1>${esc(r.emisor.nombre || marca)}</h1>${r.emisor.renglones.map(renglon).join('')}</div>
  <div class="letra"><b>${esc(r.encabezado.letra)}</b><span class="chico">${esc(r.encabezado.codigo)}</span></div>
  <div><h2>${esc(r.encabezado.nombre)} N° ${esc(r.encabezado.numero)}</h2>${r.encabezado.renglones.map(renglon).join('')}</div>
</div>
<div class="dos">
  <div><h2>${esc(r.receptor.nombre)}</h2>${r.receptor.renglones.map(renglon).join('')}</div>
  <div>${r.servicio.map(renglon).join('')}${r.asociado ? `<div>${esc(r.asociado)}</div>` : ''}</div>
</div>
<div class="bloque"><table><tr><td>${esc(marca)}: suscripción de monitoreo de temperatura${f.periodo ? ` del ${fechaCalendario(f.periodo.desde)} al ${fechaCalendario(f.periodo.hasta)}` : ''} (equipos en comodato)</td><td class="num">${esc(r.importes.at(-1)?.valor ?? '')}</td></tr></table></div>
<div class="dos">
  <div class="chico">${r.leyendas.map(l => `<p>${esc(l)}</p>`).join('')}</div>
  <div><table>${r.importes.map(i => `<tr${i.total ? ' class="total"' : ''}><td>${esc(i.etiqueta)}</td><td class="num">${esc(i.valor)}</td></tr>`).join('')}</table></div>
</div>
<div class="pie">${qrSvg(r.qr.url)}<div><b>${esc(r.autorizacion.leyenda)}</b>${r.autorizacion.renglones.map(renglon).join('')}</div></div>
<p class="chico">Generada el ${esc(fechaHoraAhora())}</p>
</div></body></html>`
}

/** Abre la factura en una pestaña nueva lista para imprimir o guardar en PDF. */
export function imprimirFactura(f: FacturaVista): void {
  if (!f.representacion) return
  const w = window.open('', '_blank')
  if (!w) return
  w.document.open()
  w.document.write(htmlFactura(f))
  w.document.close()
  w.focus()
  try { w.print() } catch { /* el navegador no deja: queda la hoja para imprimir a mano */ }
}
