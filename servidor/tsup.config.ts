import { defineConfig } from 'tsup'

// Las dependencias de npm quedan externas y se instalan en la imagen.
export default defineConfig({
  entry: ['src/index.ts', 'src/migrar.ts', 'src/seed.ts', 'src/restablecerAutenticador.ts', 'src/claveResend.ts', 'src/enlace.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
})
