import { execSync } from 'node:child_process';
import { defineConfig } from 'vitest/config';

/** The number of commits, so that nobody has to remember to raise it, and the day of the last one. */
const git = (command: string): string => {
  try {
    return execSync(`git ${command}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return '?';
  }
};
const build = { number: git('rev-list --count HEAD'), date: git('log -1 --format=%cd --date=format:%Y-%m-%d') };

export default defineConfig({
  // Relative paths work under any GitHub Pages address, whatever the repository is called.
  base: './',
  define: { __BUILD__: JSON.stringify(build) },
  build: {
    target: 'es2022',
    // Three.js and Rapier's embedded WebAssembly are large on their own.
    chunkSizeWarningLimit: 5500,
  },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 20_000 },
});
