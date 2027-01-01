import { AIRCRAFT_SPECS, PLAYER_MODELS, type PlayerModel } from '../../domain/aircraft/AircraftSpec';
import { h, setText } from '../dom';
import { currentLanguage, t } from '../language/language';
import type { Settings } from '../settings';
import { heroOf, sideOf, strengthsOf } from './posters';

const SVG = 'http://www.w3.org/2000/svg';
const ICONS = {
  forward: 'M9 5l7 7-7 7',
  back: 'M15 5l-7 7 7 7',
  close: 'M5 5l14 14M19 5L5 19',
  sound: 'M4 9v6h4l5 4V5L8 9H4zM17 9c1.5 1.8 1.5 4.2 0 6',
  silent: 'M4 9v6h4l5 4V5L8 9H4zM17 10l4 4M21 10l-4 4',
  full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
} as const;

export const icon = (name: keyof typeof ICONS): SVGSVGElement => {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
};

export const button = (label: string, action: () => void, className = ''): HTMLButtonElement =>
  h('button', { type: 'button', className, onclick: action }, label);

export const iconButton = (name: keyof typeof ICONS, label: string, action: () => void): HTMLButtonElement =>
  h('button', { type: 'button', className: 'tool', ariaLabel: label, title: label, onclick: action }, icon(name));

const gauge = document.createElement('canvas').getContext('2d')!;
/** Width of a text in the large letters, as a multiple of their height. */
const widthOf = (text: string): number => {
  gauge.font = '900 100px "Sofia Sans Extra Condensed", "Arial Narrow", sans-serif';
  return gauge.measureText(text).width / 100;
};

/** Large letters that fill their place: as tall as the style sheet allows, but never wider. */
export const headline = (tag: 'h1' | 'h2' | 'h3' | 'b' | 'span', text: string, className = ''): HTMLElement =>
  h(tag, { className: `headline ${className}`, style: `--width-of-text:${widthOf(text).toFixed(3)}` }, text);

/** Names of aircraft stay as they are in every language: no Turkish İ in SPITFIRE. */
export const capitals = (name: string): string => name.toUpperCase();
/** For texts in the language of the player. */
export const shout = (text: string): string => text.toLocaleUpperCase(currentLanguage());

/** The button that leads on, in large letters with a small line below. */
export const goButton = (text: string, note: string, action: () => void): HTMLButtonElement =>
  h('button', { type: 'button', className: 'go', onclick: action }, headline('span', shout(text)), note ? h('small', {}, note) : null);

/** Keeps the place of someone who is choosing right now while everything in `root` is drawn again. */
export const redraw = (root: HTMLElement, ...content: (Node | null)[]): void => {
  const focused = root.contains(document.activeElement) ? document.activeElement?.id : '';
  const scrolled = [...root.querySelectorAll<HTMLElement>('[data-scroll]')].map(({ dataset, scrollTop, scrollLeft }) => ({ name: dataset.scroll, scrollTop, scrollLeft }));
  root.replaceChildren(...content.filter((node) => node !== null));
  if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
  for (const { name, scrollTop, scrollLeft } of scrolled) {
    const again = root.querySelector(`[data-scroll="${name}"]`);
    if (again) Object.assign(again, { scrollTop, scrollLeft });
  }
};

/** A column that scrolls where the screen is too low for it, and stays where it is when it is drawn again. */
export const scrolling = (name: string, ...content: (Node | string | null | false)[]): HTMLElement => {
  const column = h('div', { className: `column ${name}` }, ...content);
  column.dataset.scroll = name;
  return column;
};

interface Choice<T> {
  readonly id: string;
  readonly label: string;
  readonly options: readonly (readonly [T, string])[];
  readonly current: T;
  /** Shown next to the row while the player looks at it. */
  readonly hint?: string;
  readonly choose: (choice: T) => void;
}

/** One line of a list of settings, with an arrow on either side of what is chosen. */
export const choiceRow = <T>({ id, label, options, current, hint, choose }: Choice<T>): HTMLElement => {
  let at = Math.max(0, options.findIndex(([value]) => value === current));
  const value = h('b', { role: 'status' }, options[at]![1]);
  const turn = (by: -1 | 1): void => {
    at = (at + by + options.length) % options.length;
    setText(value, options[at]![1]);
    choose(options[at]![0]);
  };
  const arrow = (by: -1 | 1): HTMLButtonElement => {
    const step = iconButton(by < 0 ? 'back' : 'forward', t(by < 0 ? '{0}: previous' : '{0}: next', label), () => turn(by));
    step.title = '';
    step.id = `${id}-${by < 0 ? 'previous' : 'next'}`;
    return step;
  };
  const row = h('div', { className: 'row' }, h('span', {}, label), arrow(-1), value, arrow(1));
  if (hint) explain(row, hint);
  return row;
};

export const switchRow = (id: string, label: string, on: boolean, choose: (on: boolean) => void, hint?: string): HTMLElement =>
  choiceRow({ id, label, options: [[true, t('On')], [false, t('Off')]], current: on, choose, ...(hint ? { hint } : {}) });

/** A line that opens something. */
export const openRow = (id: string, label: string, value: string, open: () => void, hint?: string): HTMLElement => {
  const row = h('button', { type: 'button', id, className: 'row', onclick: open }, h('span', {}, label), h('b', {}, value), icon('forward'));
  if (hint) explain(row, hint);
  return row;
};

const explain = (row: HTMLElement, hint: string): void => {
  row.dataset.hint = hint;
  row.setAttribute('aria-description', hint);
};

export const nameField = (settings: Settings, changed: () => void, clean: (name: string) => string): HTMLInputElement =>
  h('input', {
    id: 'callsign',
    className: 'callsign',
    value: settings.callsign,
    maxLength: 14,
    autocomplete: 'off',
    spellcheck: false,
    placeholder: t('Your name'),
    ariaLabel: t('Your name'),
    title: t('Shown to other players'),
    oninput: (e) => {
      const { value } = e.target as HTMLInputElement;
      settings.callsign = value.trim() ? clean(value) : '';
      changed();
    },
  });

/** All aircraft side by side, along the lower edge. */
export const aircraftStrip = (chosen: PlayerModel, choose: (model: PlayerModel) => void): HTMLElement =>
  h(
    'fieldset',
    { className: 'strip' },
    h('legend', { className: 'sr-only' }, t('Your aircraft')),
    ...PLAYER_MODELS.map((model) =>
      h(
        'label',
        {},
        h('input', { id: `aircraft-${model}`, type: 'radio', name: 'aircraft', checked: model === chosen, onchange: () => choose(model) }),
        h('img', { src: sideOf(model), alt: '' }),
        h('span', {}, AIRCRAFT_SPECS[model].name),
      ),
    ),
  );

export const hero = (model: PlayerModel): HTMLElement => h('div', { className: 'hero' }, h('img', { src: heroOf(model), alt: '', draggable: false }));

/** Strong sides of an aircraft as bars. */
export const strengths = (model: PlayerModel): HTMLElement =>
  h(
    'dl',
    { className: 'strengths' },
    ...strengthsOf(model).flatMap(([name, share]) => [h('dt', {}, t(name)), h('dd', { className: 'bar' }, h('i', { style: `width:${Math.round(Math.min(1, share) * 100)}%` }))]),
  );

/** Copies what is in the field, or says how to do it by hand. */
export const copyButton = (label: string, text: HTMLTextAreaElement, className = ''): HTMLButtonElement => {
  const copy = button(label, () => {
    const copied = (): void => setText(copy, t('Copied. Now paste it into a message'));
    const byHand = (): void => {
      text.select();
      setText(copy, document.execCommand('copy') ? t('Copied. Now paste it into a message') : t('Select the text above and copy it'));
    };
    if (navigator.clipboard) navigator.clipboard.writeText(text.value).then(copied, byHand);
    else byHand();
  }, className);
  return copy;
};
