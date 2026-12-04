import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import medicion from './src/landing/medicion.json'

// Dos páginas: el superadmin (/admin/, React) y la landing (/martin/, HTML estático con un JS chico). Los archivos van
// a /recursos/ para no mezclarse con /assets/ de la app de clientes. El deploy copia dist/ dentro del dist/ de la app.
export default defineConfig({
  plugins: [react(), {
    // El ID de Analytics de la landing va en el HTML (ESTANDARES.md F13 b): sale de src/landing/medicion.json (público).
    name: 'medicion-landing',
    transformIndexHtml: html => html.replace('%GA4_ID%', medicion.ga4),
  }],
  base: '/',
  build: {
    outDir: 'dist',
    assetsDir: 'recursos',
    rollupOptions: { input: { admin: resolve(import.meta.dirname, 'admin/index.html'), martin: resolve(import.meta.dirname, 'martin/index.html') } },
  },
  server: { proxy: { '/api': 'http://localhost:4100' } },
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.{ts,tsx}'],
    env: { TZ: 'America/Argentina/Buenos_Aires' },
  },
})
