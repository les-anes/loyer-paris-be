import { defineConfig } from 'tsdown'

export default defineConfig({
  // instrument.ts en entrée séparée : préchargée via `node --import` (prod)
  // pour que Sentry.init s'exécute AVANT le chargement d'express/mongoose.
  entry: ['src/index.ts', 'src/instrument.ts'],
  format: 'esm',
  platform: 'node',
  target: 'node24',
  outDir: 'build',
  clean: true,
  sourcemap: true,
  // dependencies restent externes ; les alias tsconfig (@services/*…) sont résolus au bundle
})
