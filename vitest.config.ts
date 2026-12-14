import { defineConfig } from 'vitest/config'
import path from 'node:path'

const src = (p: string) => path.resolve(__dirname, 'src', p)

export default defineConfig({
  resolve: {
    alias: {
      '@api': src('api'),
      '@core': src('core'),
      '@cronjobs': src('cronjobs'),
      '@db': src('db'),
      '@interfaces': src('interfaces'),
      '@messenger': src('messenger'),
      '@services': src('services'),
      '@test-utils': src('test-utils'),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.{test,spec}.ts'],
    testTimeout: 120000,
    hookTimeout: 120000,
    globalSetup: ['./vitest.global-setup.ts'],
    setupFiles: ['./vitest.setup.ts'],
    // Les suites partagent une seule Mongo en mémoire : pas de parallélisme entre fichiers.
    fileParallelism: false,
  },
})
