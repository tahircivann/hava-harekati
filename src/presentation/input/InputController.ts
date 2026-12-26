import { NEUTRAL_INPUT, type ControlInput } from '../../domain/flight/ControlInput';
import { approach, clamp } from '../../domain/shared/math';
import type { Settings } from '../settings';

const DEAD_ZONE = 0.05;
/** Above 1: fine near the centre, strong at the edge. */
const RESPONSE = 1.45;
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

  private engaged = false;
  private fire = false;
  private bomb = false;
  private readonly keys = new Set<string>();
  private lastSample = 0;
  private wasLocked = false;

  constructor(
    private readonly surface: HTMLElement,
    private readonly settings: Settings,
  ) {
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
    this.letGo();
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
    if (this.locked) document.exitPointerLock();
  }

  sample(): ControlInput {
    const now = performance.now();
    const elapsed = Math.min(0.1, (now - this.lastSample) / 1000);
    this.lastSample = now;
    if (!this.engaged) return NEUTRAL_INPUT;
    this.steerWithArrows(elapsed);
    this.lookBack = this.keys.has('KeyC');
    const { x, y } = this.stick;
    return {
      steerX: shape(x),
      steerY: shape(this.settings.invertY ? -y : y),
      throttle: (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0),
      boost: this.keys.has('Space') || this.keys.has('ShiftLeft'),
      fire: this.fire || this.keys.has('KeyF'),
      bomb: this.bomb || this.keys.has('KeyB'),
    };
  }

  private moveStick(event: MouseEvent): void {
    if (!this.engaged) return;
    const radius = (Math.min(window.innerWidth, window.innerHeight) * 0.4) / this.settings.sensitivity;
    this.stick.x += event.movementX / radius;
    this.stick.y -= event.movementY / radius;
    const reach = Math.hypot(this.stick.x, this.stick.y);
    if (reach > 1) {
      this.stick.x /= reach;
      this.stick.y /= reach;
    }
  }

  private steerWithArrows(dt: number): void {
    if (!ARROW_KEYS.some((key) => this.keys.has(key))) return;
    const x = (this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('ArrowLeft') ? 1 : 0);
    const y = (this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('ArrowDown') ? 1 : 0);
    this.stick.x = approach(this.stick.x, x * 0.9, dt * 4);
    this.stick.y = approach(this.stick.y, y * 0.9, dt * 4);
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

const shape = (v: number): number => {
  const strength = clamp((Math.abs(v) - DEAD_ZONE) / (1 - DEAD_ZONE), 0, 1);
  return Math.sign(v) * strength ** RESPONSE;
};
