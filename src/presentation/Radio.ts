import type { VoiceLine } from '../application/network';
import type { Pilot } from '../application/GameSimulation';
import { h } from './dom';

/** What the radio needs from a room of friends, on the host's side as well as on a guest's. */
export interface RadioRoom {
  readonly selfId: string;
  readonly voice: VoiceLine;
  talk(on: boolean): void;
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

const isTyping = (target: EventTarget | null): boolean =>
  (target instanceof HTMLInputElement && target.type === 'text') || target instanceof HTMLTextAreaElement;

/** Push to talk: the microphone, the key that opens it, and who is talking. */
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

  constructor(private readonly cockpit: Cockpit) {
    // Before everybody else, because the key also presses buttons and fires the boost.
    window.addEventListener('keydown', (e) => this.press(e), true);
    window.addEventListener('keyup', (e) => {
      if (e.code !== TALK_KEY || !this.talking) return;
      e.preventDefault();
      this.talk(false);
    }, true);
    window.addEventListener('blur', () => this.talk(false));
    for (const end of ['pointerup', 'pointercancel'] as const) {
      // On the window: the button may be redrawn while it is held.
      window.addEventListener(end, () => this.holding && this.talk(false));
    }
  }

  private holding = false;

  get inRoom(): boolean {
    return this.room !== null;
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
  }

  meet(pilots: readonly Pilot[]): void {
    this.pilots = pilots;
  }

  /** For touch: one tap starts, the next one ends. */
  toggle(): void {
    this.talk(!this.talking);
  }

  private press(event: KeyboardEvent): void {
    if (event.code !== TALK_KEY || !this.room || isTyping(event.target)) return;
    if (this.state !== 'on' && !this.cockpit.inCockpit()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return;
    if (this.state === 'on') this.talk(true);
    else this.cockpit.hint('Voice chat is off: turn it on in the menu');
  }

  private talk(on: boolean): void {
    this.holding = false;
    if (on === this.talking || (on && this.state !== 'on')) return;
    this.talking = on;
    this.room?.talk(on);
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
    this.state = state;
    this.problem = problem;
    this.draw();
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
      ...ids.map((id) => h('li', { className: id === self ? 'self' : '' }, id === self ? 'You are talking' : `${this.pilots.find((p) => p.id === id)?.callsign ?? 'A friend'} is talking`)),
    );
  }

  private draw(): void {
    const { state, problem } = this;
    this.cockpit.showButton(this.room && state === 'on' ? this.talking : null);
    const button = (id: string, label: string, action: () => void): HTMLButtonElement => h('button', { type: 'button', id, onclick: action }, label);
    const hold = h('button', { type: 'button', id: 'voice-hold' }, 'Hold to talk');
    hold.addEventListener('pointerdown', () => {
      this.talk(true);
      this.holding = true;
    });
    hold.addEventListener('contextmenu', (e) => e.preventDefault());
    this.panel.replaceChildren(
      ...(state === 'on'
        ? [
            h('p', {}, this.cockpit.usesTouch() ? 'Voice chat is on. In the air, tap Talk to start and again to stop.' : 'Voice chat is on. Hold Space to talk, here and in the air.'),
            hold,
            button('voice-off', 'Turn off the microphone', () => this.turnOff()),
          ]
        : state === 'asking'
          ? [h('p', {}, 'Allow the microphone in the question from your browser.')]
          : [
              ...(problem ? [h('p', { className: 'problem', role: 'alert' }, problem)] : []),
              button('voice-on', 'Turn on voice chat', () => this.turnOn()),
              h('p', {}, 'You hear your friends without it. They hear you only while you hold the button.'),
            ]),
    );
  }
}
