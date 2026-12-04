import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts'],
  format: 'esm',
  platform: 'node',
  target: 'node24',
  outDir: 'build',
  clean: true,
  sourcemap: true,
  // dependencies restent externes ; les alias tsconfig (@services/*…) sont résolus au bundle
})
