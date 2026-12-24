import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts', 'src/serverless.ts'],
  format: ['esm'],
  outDir: 'dist',
  target: 'es2022',
  sourcemap: true,
  clean: true,
  noExternal: ['@pilotdocket/domain', '@pilotdocket/contracts'],
  external: ['mongodb-memory-server']
});
