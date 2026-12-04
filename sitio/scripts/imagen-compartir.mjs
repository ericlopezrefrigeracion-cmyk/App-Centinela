// Rehace public/martin/compartir.png (la imagen para compartir de /martin) con el lema de Configuración → Marca.
// Uso: node scripts/imagen-compartir.mjs "La tranquilidad de saber." (con Playwright y Chromium instalados en la PC; no
// es parte del build ni del deploy: la imagen se commitea).
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const lema = (process.argv[2] ?? '').trim()
if (!lema) { console.error('Pasá el lema entre comillas'); process.exit(1) }
const aqui = dirname(fileURLToPath(import.meta.url))
const escapar = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const html = readFileSync(join(aqui, 'imagen-compartir.html'), 'utf8').replaceAll('{{lema}}', escapar(lema))
const navegador = await chromium.launch()
const pagina = await navegador.newPage({ viewport: { width: 1200, height: 630 } })
await pagina.setContent(html)
await pagina.screenshot({ path: join(aqui, '..', 'public', 'martin', 'compartir.png') })
await navegador.close()
console.log('Listo: public/martin/compartir.png')
