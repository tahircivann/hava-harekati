import { NEUTRAL_INPUT, type ControlInput } from '../../domain/flight/ControlInput';
import { approach, clamp } from '../../domain/shared/math';
import type { Settings } from '../settings';
import { TouchControls } from './TouchControls';

const DEAD_ZONE = 0.05;
/** Above 1: fine near the centre, strong at the edge. */
const RESPONSE = 1.5;
/** Mouse travel from the centre to full deflection, as a share of the window. */
const MOUSE_TRAVEL = 0.6;
/** Stick travel per second with the arrow keys: a tap is a small correction, holding is a full turn. */
const KEY_PUSH = 2;
const KEY_RETURN = 3.5;
const ARROW_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const;

/**
 * The mouse moves a virtual control stick: the further from the centre, the harder the turn. While
 * flying the pointer is locked if the browser allows it. It steers without the lock as well.
 */
export class InputController {
  /** Stick position inside the unit circle. x right, y up. */
  readonly stick = { x: 0, y: 0 };
  lookBack = false;
  onPause: () => void = () => {};
  onToggleSound: () => void = () => {};
  onView: () => void = () => {};
  readonly touch = new TouchControls();
  /** True on phones and tablets, and from the first touch on machines that have both. */
  usesTouch = window.matchMedia('(hover: none) and (pointer: coarse)').matches;

  private engaged = false;
  private fire = false;
  private bomb = false;
  private readonly keys = new Set<string>();
  private flaps = false;
  /** The arrow keys centre the stick when released; the mouse leaves it where it is. */
  private steersWithKeys = false;
  private lastSample = 0;
  private wasLocked = false;

  constructor(
    private readonly surface: HTMLElement,
    private readonly settings: Settings,
  ) {
    this.touch.onPause = () => this.onPause();
    this.touch.onView = () => this.onView();
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') this.usesTouch = true;
    });
    window.addEventListener('mousemove', (e) => this.moveStick(e));
    window.addEventListener('mousedown', (e) => this.setButton(e.button, true));
    window.addEventListener('mouseup', (e) => this.setButton(e.button, false));
    window.addEventListener('contextmenu', (e) => this.engaged && e.preventDefault());
    window.addEventListener('keydown', (e) => this.press(e));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.letGo());
    document.addEventListener('pointerlockchange', () => {
      // The browser releases the pointer on Escape without sending us the key.
      if (this.engaged && !this.locked && this.wasLocked) this.onPause();
      this.wasLocked = this.locked;
    });
  }

  private get locked(): boolean {
    return document.pointerLockElement === this.surface;
  }

  /** Start steering. Call from a click, or the browser will not lock the pointer. */
  engage(): void {
    this.engaged = true;
    this.stick.x = 0;
    this.stick.y = 0;
    this.flaps = false;
    this.letGo();
    this.touch.show(this.usesTouch);
    if (this.usesTouch) {
      void goFullScreen();
      return;
    }
    try {
      // Older browsers return nothing instead of a promise.
      void Promise.resolve(this.surface.requestPointerLock?.()).catch(() => {});
    } catch {
      // Steering works without the lock too.
    }
  }

  release(): void {
    this.engaged = false;
    this.letGo();
    this.touch.show(false);
    if (this.locked) document.exitPointerLock();
  }

  sample(): ControlInput {
    const now = performance.now();
    const elapsed = Math.min(0.1, (now - this.lastSample) / 1000);
    this.lastSample = now;
    if (!this.engaged) return NEUTRAL_INPUT;
    if (this.usesTouch) Object.assign(this.stick, this.touch.stick);
    this.steerWithArrows(elapsed);
    this.lookBack = this.keys.has('KeyC');
    const { x, y } = this.stick;
    const braking = this.touch.isHeld('brake');
    return {
      steerX: shape(x),
      steerY: shape(this.settings.invertY ? -y : y),
      // There is no room for a throttle on a phone: full power unless the brake is held.
      throttle: this.usesTouch ? (braking ? -1 : 1) : this.axis('KeyS', 'KeyW'),
      roll: this.axis('KeyA', 'KeyD'),
      rudder: this.axis('KeyQ', 'KeyE'),
      airbrake: braking || this.keys.has('KeyX'),
      flaps: this.flaps,
      boost: this.touch.isHeld('boost') || this.keys.has('Space') || this.keys.has('ShiftLeft'),
      fire: this.touch.isHeld('fire') || this.fire || this.keys.has('KeyF'),
      bomb: this.touch.isHeld('bomb') || this.bomb || this.keys.has('KeyB'),
    };
  }

  private axis(minus: string, plus: string): number {
    return (this.keys.has(plus) ? 1 : 0) - (this.keys.has(minus) ? 1 : 0);
  }

  private moveStick(event: MouseEvent): void {
    if (!this.engaged || (event.movementX === 0 && event.movementY === 0)) return;
    this.steersWithKeys = false;
    const radius = (Math.min(window.innerWidth, window.innerHeight) * MOUSE_TRAVEL) / this.settings.sensitivity;
    this.stick.x += event.movementX / radius;
    this.stick.y -= event.movementY / radius;
    const reach = Math.hypot(this.stick.x, this.stick.y);
    if (reach > 1) {
      this.stick.x /= reach;
      this.stick.y /= reach;
    }
  }

  private steerWithArrows(dt: number): void {
    if (ARROW_KEYS.some((key) => this.keys.has(key))) this.steersWithKeys = true;
    if (!this.steersWithKeys) return;
    const x = this.axis('ArrowLeft', 'ArrowRight');
    const y = this.axis('ArrowDown', 'ArrowUp');
    this.stick.x = approach(this.stick.x, x, dt * keySpeed(this.stick.x, x));
    this.stick.y = approach(this.stick.y, y, dt * keySpeed(this.stick.y, y));
  }

  private setButton(button: number, down: boolean): void {
    if (!this.engaged && down) return;
    if (button === 0) this.fire = down;
    if (button === 2) this.bomb = down;
  }

  private press(event: KeyboardEvent): void {
    if (!this.engaged) return;
    if (event.code === 'Escape' || event.code === 'KeyP') this.onPause();
    else if (event.code === 'KeyM' && !event.repeat) this.onToggleSound();
    else if (event.code === 'KeyV' && !event.repeat) this.onView();
    else if (event.code === 'KeyG' && !event.repeat) this.flaps = !this.flaps;
    else this.keys.add(event.code);
    if (event.code === 'Space' || event.code.startsWith('Arrow')) event.preventDefault();
    if (event.code.startsWith('Arrow') && !event.repeat) this.lastSample = performance.now();
  }

  private letGo(): void {
    this.fire = false;
    this.bomb = false;
    this.keys.clear();
  }
}

/** Back towards the centre the stick moves faster than away from it. */
const keySpeed = (from: number, to: number): number => (to === 0 || from * to < 0 ? KEY_RETURN : KEY_PUSH);

const shape = (v: number): number => {
  const strength = clamp((Math.abs(v) - DEAD_ZONE) / (1 - DEAD_ZONE), 0, 1);
  return Math.sign(v) * strength ** RESPONSE;
};

/** Phones only: hides the address bar and turns the picture sideways where the browser allows it. */
const goFullScreen = async (): Promise<void> => {
  try {
    await document.documentElement.requestFullscreen?.({ navigationUI: 'hide' });
    const orientation = screen.orientation as ScreenOrientation & { lock?: (to: string) => Promise<void> };
    await orientation.lock?.('landscape');
  } catch {
    // The game works in a normal window as well.
  }
};
