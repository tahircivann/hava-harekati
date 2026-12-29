import { h, setText } from '../dom';

const STICK_REACH = 58;

type Hold = 'fire' | 'bomb' | 'boost' | 'brake' | 'smoke';

/**
 * On-screen controls for phones and tablets. The left half of the screen is a stick that appears
 * under the thumb; the buttons are on the right.
 */
export class TouchControls {
  /** x right, y up, inside the unit circle. */
  readonly stick = { x: 0, y: 0 };
  onPause: () => void = () => {};
  onView: () => void = () => {};
  readonly root: HTMLElement;
  private readonly held = new Set<Hold>();
  private readonly knob = h('i');
  private readonly base = h('div', { className: 'touch-stick' }, this.knob);
  private readonly bombButton = this.holdButton('bomb', 'Bomb');
  private stickPointer: number | null = null;
  private centre = { x: 0, y: 0 };

  constructor() {
    const zone = h('div', { className: 'touch-zone' }, this.base);
    zone.addEventListener('pointerdown', (e) => this.grab(e, zone));
    zone.addEventListener('pointermove', (e) => e.pointerId === this.stickPointer && this.move(e));
    for (const end of ['pointerup', 'pointercancel'] as const) {
      zone.addEventListener(end, (e) => e.pointerId === this.stickPointer && this.letGoOfStick());
    }
    this.root = h(
      'div',
      { className: 'touch', hidden: true },
      zone,
      this.holdButton('fire', 'Fire'),
      this.bombButton,
      this.holdButton('smoke', 'Smoke'),
      this.holdButton('boost', 'Boost'),
      this.holdButton('brake', 'Brake'),
      tapButton('pause', 'Menu', () => this.onPause()),
      tapButton('look', 'View', () => this.onView()),
      h('p', { className: 'rotate' }, 'Turn your phone sideways for a wider view.'),
    );
    // Without this the browser would also send mouse events, zoom, or select text.
    this.root.addEventListener('touchstart', (e) => e.cancelable && e.preventDefault(), { passive: false });
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  isHeld(control: Hold): boolean {
    return this.held.has(control);
  }

  /** The same button drops bombs or fires rockets. */
  carry(rockets: boolean): void {
    setText(this.bombButton, rockets ? 'Rocket' : 'Bomb');
  }

  show(visible: boolean): void {
    this.root.hidden = !visible;
    this.held.clear();
    for (const button of this.root.querySelectorAll('.held')) button.classList.remove('held');
    this.letGoOfStick();
  }

  private grab(event: PointerEvent, zone: HTMLElement): void {
    if (this.stickPointer !== null) return;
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

  private holdButton(control: Hold, label: string): HTMLButtonElement {
    const button = h('button', { type: 'button', className: `touch-button ${control}` }, label);
    button.addEventListener('pointerdown', (e) => {
      button.setPointerCapture(e.pointerId);
      button.classList.add('held');
      this.held.add(control);
    });
    for (const end of ['pointerup', 'pointercancel'] as const) {
      button.addEventListener(end, () => {
        button.classList.remove('held');
        this.held.delete(control);
      });
    }
    return button;
  }
}

const tapButton = (name: string, label: string, action: () => void): HTMLButtonElement => {
  const button = h('button', { type: 'button', className: `touch-button ${name}` }, label);
  button.addEventListener('pointerup', action);
  return button;
};
