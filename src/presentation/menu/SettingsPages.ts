import { h, setText } from '../dom';
import { LANGUAGES, t, type Language, type Phrase } from '../language/language';
import type { RivalBook } from '../RivalBook';
import type { Quality, Settings, VoiceMode } from '../settings';
import { version } from '../version';
import type { Drawer } from './Drawer';
import { button, choiceRow, copyButton, scrolling, switchRow } from './parts';

const KEYS: readonly (readonly [Phrase, Phrase])[] = [
  ['Mouse', 'Aim: the aircraft flies to where you point'],
  ['A / D', 'Roll left or right: hold to spin right round'],
  ['Arrows', 'Stick: turn, climb, dive, loop'],
  ['Left button or F', 'Machine gun: put the crosshair on the yellow circle ahead of the enemy, not on the enemy'],
  ['Right button or B', 'Rocket: flies to where the nose points, or to a locked target from the F-16 and the KAAN'],
  ['R', 'Smoke: hides you and shakes off rockets'],
  ['W / S', 'Throttle'],
  ['Q / E', 'Rudder: swing the nose left or right'],
  ['Shift', 'Boost. Also Space, unless that is for talking'],
  ['Space', 'With friends and push to talk: hold to talk'],
  ['X', 'Airbrake'],
  ['G', 'Flaps down or up: tighter turns when slow'],
  ['V', 'Change view'],
  ['Middle button', 'Hold to look around. The aircraft flies on'],
  ['C', 'Look back'],
  ['M', 'Sound on or off'],
  ['I', 'Frames per second on or off'],
  ['Esc', 'Pause'],
];

const TOUCH_KEYS: readonly (readonly [Phrase, Phrase])[] = [
  ['Left thumb', 'Stick, anywhere on the left half. Hold it up for a loop'],
  ['Fire, Rocket', 'Hold to shoot. Rockets fly to where the nose points, those of the F-16 and the KAAN to a locked target'],
  ['Smoke', 'Hides you and shakes off rockets'],
  ['Boost, Brake', 'Hold. Otherwise you fly at full power'],
  ['← →', 'Rudder: swing the nose left or right, for small corrections'],
  ['Flaps', 'Down for tighter turns, but slower. Tap again to raise them'],
  ['Talk', 'With friends and voice chat on: tap to start, tap to stop'],
  ['View', 'Change view'],
  ['Menu', 'Pause'],
];

const VOICES: readonly (readonly [VoiceMode, Phrase])[] = [
  ['hold', 'Push to talk'],
  ['open', 'Always on'],
  ['off', 'Microphone off'],
];

const QUALITIES: readonly (readonly [Quality, Phrase])[] = [
  ['auto', 'Automatic'],
  ['high', 'High'],
  ['medium', 'Medium'],
  ['low', 'Low: smoothest'],
];

interface SettingsActions {
  settingsChanged(): void;
  speak(language: Language): void;
  /** Technical notes about this machine and the last flight. */
  report(): string;
}

/** Controls, preferences, the score against friends, and the report for trouble. */
export class SettingsPages {
  constructor(
    private readonly drawer: Drawer,
    private readonly settings: Settings,
    private readonly rivals: RivalBook,
    private readonly actions: SettingsActions,
  ) {}

  open(): void {
    const { settings, actions } = this;
    const slider = (id: string, label: string, min: number, max: number, value: number, set: (v: number) => void): HTMLElement => {
      const input = h('input', { id, type: 'range', min: String(min), max: String(max), step: '0.05', value: String(value), ariaLabel: label });
      const fill = (): void => input.style.setProperty('--filled', `${((Number(input.value) - min) / (max - min)) * 100}%`);
      input.addEventListener('input', () => {
        set(Number(input.value));
        fill();
        actions.settingsChanged();
      });
      fill();
      return h('div', { className: 'row' }, h('span', {}, label), input);
    };
    const check = (id: string, label: string, on: boolean, set: (on: boolean) => void): HTMLElement =>
      switchRow(id, label, on, (chosen) => {
        set(chosen);
        actions.settingsChanged();
      });
    const touch = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
    this.drawer.open(
      'settings',
      t('Settings'),
      scrolling(
        'options',
        h(
          'div',
          { className: 'rows' },
          choiceRow({
            id: 'language',
            label: t('Language'),
            options: LANGUAGES,
            current: settings.language,
            choose: (language) => {
              actions.speak(language);
              this.open();
            },
          }),
          choiceRow({
            id: 'quality',
            label: t('Graphics'),
            options: QUALITIES.map(([value, label]) => [value, t(label)] as const),
            current: settings.quality,
            hint: t('Automatic: follows your device'),
            choose: (quality) => {
              settings.quality = quality;
              actions.settingsChanged();
            },
          }),
          choiceRow({
            id: 'voice',
            label: t('Voice chat'),
            options: VOICES.map(([value, label]) => [value, t(label)] as const),
            current: settings.voice,
            hint: t('With friends. You hear them in any case'),
            choose: (voice) => {
              settings.voice = voice;
              actions.settingsChanged();
            },
          }),
          slider('sensitivity', t('Mouse sensitivity'), 0.4, 2, settings.sensitivity, (v) => (settings.sensitivity = v)),
          slider('volume', t('Volume'), 0, 1, settings.volume, (v) => (settings.volume = v)),
          check('invert', touch ? t('Pulling the stick down raises the nose') : t('Mouse down raises the nose'), settings.invertY, (on) => (settings.invertY = on)),
          touch ? null : check('keys-turn', t('A and D turn the aircraft instead of rolling it'), settings.keysTurn, (on) => (settings.keysTurn = on)),
          check('levelling', t('The aircraft levels itself'), settings.levelling, (on) => (settings.levelling = on)),
          check('flashes', t('Bright flash of explosions and lightning'), settings.flashes, (on) => (settings.flashes = on)),
          check('culprit', t('When shot down, show who did it'), settings.showCulprit, (on) => (settings.showCulprit = on)),
          check('speed', t('Show frames per second (FPS) while flying'), settings.showSpeed, (on) => (settings.showSpeed = on)),
        ),
        button(t('Your rivals'), () => this.openRivals(), 'plain'),
        button(t('Report a problem'), () => this.openReport(), 'plain'),
        h('p', { className: 'version' }, version()),
      ),
      scrolling('keys', h('h3', {}, t('Controls')), h('dl', {}, ...(touch ? TOUCH_KEYS : KEYS).flatMap(([key, action]) => [h('dt', {}, h('kbd', {}, t(key))), h('dd', {}, t(action))]))),
    );
  }

  /** The score against every friend, and how to take it to another browser. */
  private openRivals(message = ''): void {
    const { rivals } = this;
    const backup = h('textarea', { className: 'notes', readOnly: true, rows: 3, value: rivals.backup(), ariaLabel: t('Backup code') });
    const code = h('textarea', { id: 'restore', className: 'notes', rows: 3, placeholder: t('Paste a backup code here'), ariaLabel: t('Backup code from another browser') });
    let sure = false;
    const forget = button(t('Forget all rivals'), () => {
      if (sure) {
        rivals.forget();
        this.openRivals(t('All forgotten.'));
      } else {
        sure = true;
        setText(forget, t('Really forget all? This cannot be undone'));
      }
    }, 'plain');
    this.drawer.open(
      'rivals',
      t('Your rivals'),
      scrolling(
        'options',
        message ? h('p', { className: 'result', role: 'status' }, message) : null,
        rivals.rivals.length > 0
          ? h(
              'table',
              {},
              h('thead', {}, h('tr', {}, h('th', {}, t('Friend')), h('th', {}, t('You shot down')), h('th', {}, t('Shot you down')))),
              h('tbody', {}, ...rivals.rivals.map(({ name, won, lost }) => h('tr', {}, h('th', {}, name), h('td', {}, String(won)), h('td', {}, String(lost))))),
            )
          : h('p', {}, t('Nobody yet. Fly a battle with friends while rivalry is on.')),
        rivals.rivals.length > 0 ? forget : null,
        this.back(),
      ),
      scrolling(
        'keys',
        h('p', {}, t('This score is kept in this browser only. To move it to another device, or to be safe, copy the code and keep it.')),
        backup,
        copyButton(t('Copy the backup code'), backup, 'plain'),
        code,
        button(t('Restore from the code'), () => this.openRivals(rivals.restore(code.value) ? t('Restored.') : t('This is not a backup code.')), 'plain'),
      ),
    );
  }

  /** What the game noticed about this machine and the last minute of flight, for the player to send on. */
  openReport(): void {
    const text = h('textarea', { className: 'notes', readOnly: true, rows: 16, value: this.actions.report(), ariaLabel: t('Report') });
    this.drawer.open(
      'trouble',
      t('Report a problem'),
      scrolling(
        'options',
        h('p', {}, t('If the aircraft does not turn or the game stutters: fly until it happens, open this page at once and send the report to the friend who runs the game.')),
        h('p', {}, t('It covers the last minute of flight, your browser and your graphics card. It is only sent if you send it.')),
        copyButton(t('Copy the report'), text, 'plain strong'),
        this.back(),
      ),
      scrolling('keys', text),
    );
  }

  private back(): HTMLElement {
    return button(t('All settings'), () => this.open(), 'plain');
  }
}
