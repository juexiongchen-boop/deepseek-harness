import { defineConfig } from 'tsdown'

/**
 * Node-only host plugin: the sidecar supervisor. Emits the lib half from the
 * tsc types pass, mirroring the other packages/host backends.
 */
export default defineConfig({
  entry: ['lib/types/index.js'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
})
