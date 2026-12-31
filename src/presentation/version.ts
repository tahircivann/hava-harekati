import { t } from './language/language';

declare const __BUILD__: { readonly number: string; readonly date: string };

/** Counts up by itself with every change to the game, see vite.config.ts. Pilots with the same number can fly together. */
export const version = (): string => t('Version {0} · {1}', __BUILD__.number, __BUILD__.date);
