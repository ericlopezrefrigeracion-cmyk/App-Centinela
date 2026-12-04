import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // Los tests de la API comparten una base de Postgres real (TEST_PG_URL en el CI): de a un archivo.
    fileParallelism: false,
    env: { TZ: 'America/Argentina/Buenos_Aires' },
  },
})
