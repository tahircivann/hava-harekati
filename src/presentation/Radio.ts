import type { VoiceLine } from '../application/network';
import type { Pilot } from '../application/GameSimulation';
import { h } from './dom';
import type { VoiceMode } from './settings';
import { inEveryLanguage, t, tell, type Phrase } from './language/language';

/** What the radio needs from a room of friends, on the host's side as well as on a guest's. */
export interface RadioRoom {
  readonly selfId: string;
  readonly voice: VoiceLine;
  /** Opens or closes the microphone, and shows it. */
  talk(on: boolean): void;
  /** Only shows who speaks. */
  showTalking(on: boolean): void;
  onTalking: (pilotIds: readonly string[]) => void;
}

interface Cockpit {
  /** True while the pilot flies and no menu is open. */
  readonly inCockpit: () => boolean;
  readonly usesTouch: () => boolean;
  readonly hint: (text: string) => void;
  /** Turns the noise of the battle down while a friend talks. */
  readonly duck: (on: boolean) => void;
  /** Null hides the talk button for touch, otherwise it is lit or not. */
  readonly showButton: (talking: boolean | null) => void;
}

const TALK_KEY = 'Space';
/** If the microphone opens within this many milliseconds, nobody was asked, and the key is surely still held. */
const AT_ONCE = 700;

const isTyping = (target: EventTarget | null): boolean =>
  (target instanceof HTMLInputElement && target.type === 'text') || target instanceof HTMLTextAreaElement;

/** The microphone, the key that opens it or not, and who is talking. */
export class Radio {
  /** For the menus. One element that moves from screen to screen, so it keeps its state. */
  readonly panel = h('div', { className: 'voice' });
  /** For the cockpit. */
  readonly talkers = h('ul', { className: 'talkers' });
  private room: RadioRoom | null = null;
  private pilots: readonly Pilot[] = [];
  private state: 'off' | 'asking' | 'on' = 'off';
  private problem = '';
  private talking = false;

  constructor(
    private readonly cockpit: Cockpit,
    private mode: VoiceMode,
  ) {
    // Before everybody else, because the key also presses buttons and fires the boost.
    window.addEventListener('keydown', (e) => this.press(e), true);
    window.addEventListener('keyup', (e) => {
      if (e.code !== TALK_KEY || !this.usesSpace || isTyping(e.target)) return;
      // Some browsers press the button with the focus only now.
      e.preventDefault();
      this.wanted = 0;
      this.talk(false);
    }, true);
    window.addEventListener('blur', () => {
      this.wanted = 0;
      if (this.mode === 'hold') this.talk(false);
    });
    for (const end of ['pointerup', 'pointercancel'] as const) {
      // On the window: the button may be redrawn while it is held.
      window.addEventListener(end, () => this.holding && this.talk(false));
    }
    inEveryLanguage(() => this.draw());
  }

  private holding = false;
  /** When the key went down while the microphone was off, or 0. */
  private wanted = 0;

  /** Whether the space bar is for talking now. */
  get usesSpace(): boolean {
    return this.room !== null && this.mode === 'hold';
  }

  choose(mode: VoiceMode): void {
    if (mode === this.mode) return;
    this.talk(false);
    this.mode = mode;
    if (mode === 'off') this.turnOff();
    else if (mode === 'open' && this.state === 'on') this.talk(true);
    else if (mode === 'open' && this.state === 'off') this.turnOn();
    this.draw();
  }

  /** Null when the player leaves the room. */
  join(room: RadioRoom | null): void {
    this.talk(false);
    this.room = room;
    this.pilots = [];
    this.state = 'off';
    this.problem = '';
    if (room) room.onTalking = (ids) => this.show(ids);
    this.show([]);
    this.draw();
    if (this.mode === 'open') this.turnOn();
  }

  meet(pilots: readonly Pilot[]): void {
    this.pilots = pilots;
  }

  /** For touch: one tap starts, the next one ends. */
  toggle(): void {
    this.talk(!this.talking);
  }

  private press(event: KeyboardEvent): void {
    if (event.code !== TALK_KEY || !this.usesSpace || isTyping(event.target)) return;
    // Always, or the browser would scroll the menu or press the button with the focus.
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return;
    if (this.state === 'on') return this.talk(true);
    if (this.state === 'asking') return;
    this.wanted = performance.now();
    this.turnOn();
  }

  private talk(on: boolean): void {
    this.holding = false;
    if (on === this.talking || (on && this.state !== 'on')) return;
    this.talking = on;
    const { room } = this;
    if (this.mode === 'open') {
      // The microphone is always open, so what counts is whether somebody speaks into it.
      room?.voice.talk(on);
      room?.voice.listen(on ? (speaking) => room.showTalking(speaking) : null);
    } else room?.talk(on);
    this.cockpit.showButton(this.state === 'on' ? on : null);
  }

  private turnOn(): void {
    const { room } = this;
    if (!room) return;
    this.state = 'asking';
    this.problem = '';
    this.draw();
    room.voice.open().then(
      () => this.settle(room, 'on', ''),
      (error: Error) => this.settle(room, 'off', error.message),
    );
  }

  private settle(room: RadioRoom, state: 'on' | 'off', problem: string): void {
    // The player may have left meanwhile.
    if (room !== this.room) return;
    if (this.mode === 'off') return this.turnOff();
    this.state = state;
    this.problem = problem;
    this.draw();
    if (this.cockpit.inCockpit()) this.cockpit.hint(problem ? tell(problem) : t(this.mode === 'open' ? 'The microphone is on: your friends hear you all the time' : 'Voice chat is on: hold Space to talk'));
    else if (problem) this.panel.scrollIntoView({ block: 'nearest' });
    if (state === 'on' && (this.mode === 'open' || (this.wanted && performance.now() - this.wanted < AT_ONCE))) this.talk(true);
    this.wanted = 0;
  }

  private turnOff(): void {
    this.talk(false);
    this.room?.voice.close();
    this.state = 'off';
    this.draw();
  }

  private show(ids: readonly string[]): void {
    const self = this.room?.selfId;
    this.cockpit.duck(ids.some((id) => id !== self));
    this.talkers.replaceChildren(
      ...ids.map((id) => h('li', { className: id === self ? 'self' : '' }, id === self ? t('You are talking') : t('{0} is talking', this.pilots.find((p) => p.id === id)?.callsign ?? t('A friend')))),
    );
  }

  private draw(): void {
    const { state, problem } = this;
    this.cockpit.showButton(this.room && state === 'on' ? this.talking : null);
    const button = (id: string, text: Phrase, action: () => void): HTMLButtonElement => h('button', { type: 'button', id, className: 'plain', onclick: action }, t(text));
    const hold = h('button', { type: 'button', id: 'voice-hold', className: 'plain' }, t('Hold to talk'));
    hold.addEventListener('pointerdown', () => {
      this.talk(true);
      this.holding = true;
    });
    hold.addEventListener('contextmenu', (e) => e.preventDefault());
    if (this.mode === 'off') {
      this.panel.replaceChildren(h('p', {}, t('Your microphone is off in the settings. You still hear your friends.')));
      return;
    }
    const open = this.mode === 'open';
    this.panel.replaceChildren(
      ...(state === 'on'
        ? [
            h('p', {}, t(open ? 'The microphone is always on. Your friends hear everything. With headphones there is no echo.' : this.cockpit.usesTouch() ? 'Voice chat is on. In the air, tap Talk to start and again to stop.' : 'Voice chat is on. Hold Space to talk, here and in the air.')),
            ...(open ? [] : [hold]),
            button('voice-off', 'Turn off the microphone', () => this.turnOff()),
          ]
        : state === 'asking'
          ? [h('p', {}, t('Allow the microphone in the question from your browser.'))]
          : [
              ...(problem ? [h('p', { className: 'problem', role: 'alert' }, tell(problem))] : []),
              button('voice-on', 'Turn on voice chat', () => this.turnOn()),
              h('p', {}, t(open ? 'Then your friends hear you all the time. You always hear them.' : this.cockpit.usesTouch() ? 'You always hear your friends. They hear you only while you hold the button.' : 'Or press Space. You always hear your friends. They hear you only while you hold the key.')),
            ]),
    );
  }
}
