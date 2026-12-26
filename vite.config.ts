import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative paths work under any GitHub Pages address, whatever the repository is called.
  base: './',
  build: {
    target: 'es2022',
    // Three.js and Rapier's embedded WebAssembly are large on their own.
    chunkSizeWarningLimit: 5500,
  },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 20_000 },
});
