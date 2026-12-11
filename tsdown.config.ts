import { defineConfig } from 'tsdown'

export default defineConfig({
  // instrument.ts en entrée séparée : préchargée via `node --import` (prod)
  // pour que Sentry.init s'exécute AVANT le chargement des modules de l'app.
  // src/core/server.ts : entrée unique de l'app (Effect HttpRouter, LPB-15).
  entry: ['src/core/server.ts', 'src/instrument.ts'],
  format: 'esm',
  platform: 'node',
  target: 'node24',
  outDir: 'build',
  clean: true,
  sourcemap: true,
  // dependencies restent externes ; les alias tsconfig (@services/*…) sont résolus au bundle
})
