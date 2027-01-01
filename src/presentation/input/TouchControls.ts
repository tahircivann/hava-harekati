import type { OwnFrame } from '../../application/Frame';
import { h, setText } from '../dom';
import { inEveryLanguage, label, t, type Phrase } from '../language/language';

const STICK_REACH = 58;

/** Some systems take a touch away without a word, for example for a notification. Then only the capture ends. */
const LETTING_GO = ['pointerup', 'pointercancel', 'lostpointercapture'] as const;

/** Outlines for the buttons, 24 x 24. */
const ICONS = {
  fire: 'M8 22 V10 Q8 4 12 1 Q16 4 16 10 V22 Z',
  rocket: 'M10 18 V7 Q10 3 12 1 Q14 3 14 7 V18 L18 23 H6 Z',
  smoke: 'M6 19 A5 5 0 0 1 5 9.2 A6.5 6.5 0 0 1 17.4 7.6 A5.8 5.8 0 0 1 18 19 Z',
  boost: 'M12 2 L21 11 V16 L12 7.4 L3 16 V11 Z M12 10 L21 19 V24 L12 15.4 L3 24 V19 Z',
  brake: 'M4 4 H20 V9 H4 Z M12 23 L4 14 H20 Z',
} as const;

type Hold = 'fire' | 'rocket' | 'boost' | 'brake' | 'smoke' | 'rudder-left' | 'rudder-right';

/**
 * On-screen controls for phones and tablets. The left half of the screen is a stick that appears
 * under the thumb; the buttons are on the right.
 */
export class TouchControls {
  /** x right, y up, inside the unit circle. */
  readonly stick = { x: 0, y: 0 };
  onPause: () => void = () => {};
  onView: () => void = () => {};
  onFlaps: () => void = () => {};
  onTalk: () => void = () => {};
  readonly root: HTMLElement;
  private readonly held = new Set<Hold>();
  private readonly flaps = tapButton('flaps', 'Flaps', () => this.onFlaps());
  private readonly knob = h('i');
  private readonly hull = h('b');
  private readonly base = h('div', { className: 'touch-stick' }, h('span', {}, this.hull, ' ', label('Hull')), this.knob);
  private readonly rounds = h('b');
  private readonly buttons = new Map<Hold, HTMLElement>();
  private readonly talk = tapButton('talk', 'Talk', () => this.onTalk());
  private stickPointer: number | null = null;
  private centre = { x: 0, y: 0 };

  constructor() {
    const zone = h('div', { className: 'touch-zone' }, this.base);
    zone.addEventListener('pointerdown', (e) => this.grab(e, zone));
    zone.addEventListener('pointermove', (e) => e.pointerId === this.stickPointer && this.move(e));
    for (const end of LETTING_GO) {
      zone.addEventListener(end, (e) => e.pointerId === this.stickPointer && this.letGoOfStick());
    }
    this.root = h(
      'div',
      { className: 'touch', hidden: true },
      zone,
      this.holdButton('fire', 'Fire'),
      this.holdButton('rocket', 'Rocket'),
      this.holdButton('smoke', 'Smoke'),
      this.holdButton('boost', 'Boost'),
      this.holdButton('brake', 'Brake'),
      this.holdButton('rudder-left', '←', 'Rudder left'),
      this.holdButton('rudder-right', '→', 'Rudder right'),
      this.flaps,
      this.talk,
      tapButton('pause', 'Menu', () => this.onPause()),
      tapButton('look', 'View', () => this.onView()),
      h('p', { className: 'rotate' }, label('Turn your phone sideways for a wider view.')),
    );
    this.talk.hidden = true;
    // Without this the browser would also send mouse events, zoom, or select text.
    this.root.addEventListener('touchstart', (e) => e.cancelable && e.preventDefault(), { passive: false });
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  isHeld(control: Hold): boolean {
    return this.held.has(control);
  }

  /** Null: there is nobody to talk to. Otherwise lit while talking. */
  showTalk(talking: boolean | null): void {
    this.talk.hidden = talking === null;
    this.talk.classList.toggle('down', talking === true);
  }

  /** The button stays lit while the flaps are down. */
  showFlaps(down: boolean): void {
    this.flaps.classList.toggle('down', down);
  }

  /** The controls themselves show how much is left, so nobody has to look away from the battle. */
  showLeft({ aircraft, ammo, maxAmmo, rockets, maxRockets, smoke, maxSmoke, boostCharge }: OwnFrame): void {
    setText(this.hull, String(Math.ceil(aircraft.health * 100)));
    setText(this.rounds, String(ammo));
    fill(this.base, Math.ceil(aircraft.health * 10) / 10);
    this.base.classList.toggle('alarm', aircraft.health < 0.35);
    this.fillButton('fire', Math.ceil((ammo / maxAmmo) * 24) / 24);
    this.fillButton('rocket', maxRockets > 0 ? rockets / maxRockets : 0);
    this.fillButton('smoke', maxSmoke > 0 ? smoke / maxSmoke : 0);
    this.fillButton('boost', Math.round(boostCharge * 50) / 50);
  }

  private fillButton(control: Hold, left: number): void {
    const button = this.buttons.get(control);
    if (button) fill(button, left);
  }

  show(visible: boolean): void {
    this.root.hidden = !visible;
    this.held.clear();
    for (const button of this.root.querySelectorAll('.held')) button.classList.remove('held');
    this.letGoOfStick();
  }

  private grab(event: PointerEvent, zone: HTMLElement): void {
    // The first finger on the glass always gets the stick, in case the end of the last touch got lost.
    if (this.stickPointer !== null && !event.isPrimary) return;
    this.stickPointer = event.pointerId;
    zone.setPointerCapture(event.pointerId);
    this.centre = { x: event.clientX, y: event.clientY };
    this.base.style.left = `${event.clientX}px`;
    this.base.style.top = `${event.clientY}px`;
    this.base.classList.add('held');
    this.move(event);
  }

  private move(event: PointerEvent): void {
    const x = (event.clientX - this.centre.x) / STICK_REACH;
    const y = (event.clientY - this.centre.y) / STICK_REACH;
    const reach = Math.max(1, Math.hypot(x, y));
    this.stick.x = x / reach;
    this.stick.y = -y / reach;
    this.knob.style.translate = `${this.stick.x * STICK_REACH}px ${-this.stick.y * STICK_REACH}px`;
  }

  private letGoOfStick(): void {
    this.stickPointer = null;
    this.stick.x = 0;
    this.stick.y = 0;
    this.knob.style.translate = '';
    this.base.style.left = '';
    this.base.style.top = '';
    this.base.classList.remove('held');
  }

  private holdButton(control: Hold, text: Phrase | '←' | '→', spoken?: Phrase): HTMLButtonElement {
    const arrow = text === '←' || text === '→';
    const icon = control in ICONS ? drawIcon(ICONS[control as keyof typeof ICONS]) : null;
    const button = h('button', { type: 'button', className: `touch-button ${control}` }, icon, arrow ? text : h('span', {}, label(text)), control === 'fire' ? this.rounds : null);
    this.buttons.set(control, button);
    if (spoken) inEveryLanguage(() => (button.ariaLabel = t(spoken)));
    button.addEventListener('pointerdown', (e) => {
      button.setPointerCapture(e.pointerId);
      button.classList.add('held');
      this.held.add(control);
    });
    for (const end of LETTING_GO) {
      button.addEventListener(end, () => {
        button.classList.remove('held');
        this.held.delete(control);
      });
    }
    return button;
  }
}

/** Sets how far the ring around a control is closed. */
const fill = (control: HTMLElement, left: number): void => {
  const text = left.toFixed(3);
  if (control.dataset['left'] === text) return;
  control.dataset['left'] = text;
  control.style.setProperty('--left', text);
};

const drawIcon = (outline: string): SVGSVGElement => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', outline);
  svg.append(path);
  return svg;
};

const tapButton = (name: string, text: Phrase, action: () => void): HTMLButtonElement => {
  const button = h('button', { type: 'button', className: `touch-button ${name}` }, label(text));
  button.addEventListener('pointerup', action);
  return button;
};
