declare const __BUILD__: { readonly number: string; readonly date: string };

/** Counts up by itself with every change to the game, see vite.config.ts. Pilots with the same number can fly together. */
export const VERSION = `Version ${__BUILD__.number} · ${__BUILD__.date}`;
