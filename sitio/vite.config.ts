import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import medicion from './src/landing/medicion.json'
import { aplicarLema, MARCA_INICIAL } from '../servidor/src/lib/lema'
import { armarRobots, leerPublicado, llmsMinimoTxt } from '../servidor/src/lib/legibleCentinela'
import { aplicarCasos, CASOS_INICIALES } from '../servidor/src/lib/casos'
import { aplicarMensaje, MENSAJE_INICIAL } from '../servidor/src/lib/mensaje'

// Pedido del 04/12/2026 (lema): la landing se publica dos veces. martin/plantilla.html, con las marcas del lema, la usa
// la API para servir /martin con el lema de Configuración → Marca (la misma función, servidor/src/lib/lema.ts);
// martin/index.html, sin lema, es la copia estática que sirve Nginx si la API no responde (nunca quedan marcas a la vista).
// Lo mismo con los casos de uso ({{casos}} y {{avisos}}, Configuración → Casos de uso): la copia estática lleva los de
// entrada (servidor/src/lib/casos.ts), y el mensaje, los pilares y las preguntas de entrada (servidor/src/lib/mensaje.ts).
let plantillaLanding: string | null = null

// Las páginas: el superadmin (/admin/, React), la landing (/martin/, HTML estático con un JS chico), la suscripción del
// cliente (/suscripcion, React) y los legales (/legales/terminos y /legales/privacidad, HTML con su CSS). Los archivos van
// a /recursos/ para no mezclarse con /assets/ de la app de clientes. El deploy copia dist/ dentro del dist/ de la app.
export default defineConfig({
  plugins: [react(), {
    // El ID de Analytics de la landing va en el HTML (ESTANDARES.md F13 b): sale de src/landing/medicion.json (público).
    name: 'medicion-landing',
    transformIndexHtml: html => html.replace('%GA4_ID%', medicion.ga4),
  }, {
    name: 'lema-landing',
    transformIndexHtml: {
      order: 'post',
      handler: (html, ctx) => {
        if (!ctx.filename.replace(/\\/g, '/').endsWith('/martin/index.html')) return html
        plantillaLanding = html
        return aplicarMensaje(aplicarCasos(aplicarLema(html, ''), CASOS_INICIALES), MENSAJE_INICIAL)
      },
    },
    writeBundle(opciones) {
      if (plantillaLanding && opciones.dir) writeFileSync(resolve(opciones.dir, 'martin', 'plantilla.html'), plantillaLanding)
    },
  }, {
    // Landing legible por IA (ESTANDARES F18, servidor/src/lib/legibleCentinela.ts), con lo publicado en dist/ (el
    // sitemap y los legales, lo mismo que lee la API): robots.txt con el grupo de los rastreadores de IA (el deploy lo
    // copia sobre el de la app; es el único) y llms.txt mínimo, la copia que sirve Nginx solo si la API no responde (el
    // completo lo arma la API con los datos de Configuración).
    name: 'legible-ia',
    async writeBundle(opciones) {
      if (!opciones.dir) return
      const publicado = await leerPublicado(opciones.dir)
      if (!publicado.paginas.length) throw new Error('legible-ia: el sitemap.xml publicado no tiene páginas')
      writeFileSync(resolve(opciones.dir, 'robots.txt'), armarRobots(publicado))
      writeFileSync(resolve(opciones.dir, 'llms.txt'), llmsMinimoTxt(MARCA_INICIAL.nombre, publicado))
    },
  }],
  base: '/',
  build: {
    outDir: 'dist',
    assetsDir: 'recursos',
    rollupOptions: {
      input: {
        admin: resolve(import.meta.dirname, 'admin/index.html'), martin: resolve(import.meta.dirname, 'martin/index.html'),
        // Lo comercial (08/12/2026): la página de la suscripción del cliente y los términos y la privacidad.
        suscripcion: resolve(import.meta.dirname, 'suscripcion/index.html'),
        terminos: resolve(import.meta.dirname, 'legales/terminos/index.html'), privacidad: resolve(import.meta.dirname, 'legales/privacidad/index.html'),
      },
    },
  },
  server: { proxy: { '/api': 'http://localhost:4100' } },
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.{ts,tsx}'],
    env: { TZ: 'America/Argentina/Buenos_Aires' },
  },
})
