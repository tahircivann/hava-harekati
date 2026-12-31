import { TURKISH, TURKISH_TOLD } from './turkish';

export type Language = 'en' | 'tr';
/** Every language by its own name, so that everybody finds theirs. */
export const LANGUAGES: readonly (readonly [Language, string])[] = [
  ['en', 'English'],
  ['tr', 'Türkçe'],
];
/** An English text of the user interface that is known in every language. */
export type Phrase = keyof typeof TURKISH;

let language: Language = 'en';
const listeners: (() => void)[] = [];

export const currentLanguage = (): Language => language;

export const setLanguage = (chosen: Language): void => {
  if (chosen === language) return;
  language = chosen;
  for (const listener of listeners) listener();
};

/** Runs now and whenever the player chooses another language. For what stays on the screen all the time. */
export const inEveryLanguage = (write: () => void): void => {
  listeners.push(write);
  write();
};

/** A text of the user interface in the language of the player. {0}, {1} and so on are replaced by `values`. */
export const t = (phrase: Phrase, ...values: readonly (string | number)[]): string => {
  const text: string = language === 'tr' ? TURKISH[phrase] : phrase;
  return values.length === 0 ? text : text.replace(/\{(\d)\}/g, (_, i: string) => String(values[Number(i)] ?? ''));
};

/** A text that stays on the screen and follows the language. */
export const label = (phrase: Phrase): Text => {
  const text = new Text();
  inEveryLanguage(() => (text.data = t(phrase)));
  return text;
};

/** Missions, the host and the network speak English. This says it in the language of the player, or leaves what it does not know. */
export const tell = (english: string): string => (language === 'en' ? english : (sentence(english) ?? english.split(BETWEEN_SENTENCES).map((part) => sentence(part) ?? part).join(' ')));

const BETWEEN_SENTENCES = /(?<=[.!?]) (?=[A-Z(])/;

const sentence = (english: string): string | undefined => {
  const numbers = english.match(/\d+/g) ?? [];
  let next = 0;
  return TURKISH_TOLD[english.replace(/\d+/g, '#')]?.replace(/#/g, () => numbers[next++] ?? '');
};
