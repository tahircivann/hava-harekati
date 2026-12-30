import { NEUTRAL_INPUT, type AimPoint, type ControlInput } from '../../domain/flight/ControlInput';
import { addScaled, approach, clamp, dot, forwardOf, headingOf, lerpVec, rotateByAttitude, vec3, wrapAngle, type Attitude, type Vec3 } from '../../domain/shared/math';
import type { Settings } from '../settings';
import { TouchControls } from './TouchControls';

const DEAD_ZONE = 0.05;
/** Above 1: fine near the centre, strong at the edge. */
const RESPONSE = 1.5;
/** Radians the aim point moves per pixel of mouse travel. */
const MOUSE_STEP = 0.0017;
/** The aim point stays above and below the horizon, and within sight of the nose. */
const AIM_STEEPEST = 1.45;
const AIM_REACH = 1.5;
/** Looking out over the nose there is less to see to the sides. */
const AIM_REACH_NOSE = 0.42;
/** Mouse travel in pixels that is taken for an accident. */
const NUDGE = 4;
/** Stick travel per second with the arrow keys: a tap is a small correction, holding is a full turn. */
const KEY_PUSH = 2;
const KEY_RETURN = 3.5;
const ARROW_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const;

/**
 * The mouse moves an aim point through the world and the aircraft flies there. Arrow keys and touch
 * move a control stick instead. While flying the pointer is locked if the browser allows it; the
 * mouse works without the lock as well.
 */
export class InputController {
  /** Stick position inside the unit circle. x right, y up. */
  readonly stick = { x: 0, y: 0 };
  /** Where the mouse points. Null while flying with keys, touch or not at all. */
  aim: AimPoint | null = null;
  lookBack = false;
  onPause: () => void = () => {};
  onToggleSound: () => void = () => {};
  onView: () => void = () => {};
  readonly touch = new TouchControls();
  /** True on phones and tablets, and from the first touch on machines that have both. */
  usesTouch = window.matchMedia('(hover: none) and (pointer: coarse)').matches;

  /** With friends the space bar is for talking, and only Shift is the boost. */
  spaceTalks = false;

  private engaged = false;
  private fire = false;
  private bomb = false;
  private readonly keys = new Set<string>();
  /** Position of the lever. The flaps themselves need a moment to follow. */
  flaps = false;
  private steersWithKeys = false;
  private lastSample = 0;
  private wasLocked = false;

  constructor(
    private readonly surface: HTMLElement,
    private readonly settings: Settings,
  ) {
    this.touch.onPause = () => this.onPause();
    this.touch.onView = () => this.onView();
    this.touch.onFlaps = () => (this.flaps = !this.flaps);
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
    this.aim = null;
    this.steersWithKeys = false;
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

  /**
   * Call before `sample` with the own aircraft, or null while there is none. `swing` is how fast its
   * rudder moves the nose to the right.
   */
  follow(own: { readonly attitude: Attitude; readonly swing: number } | null, fromNose: boolean, dt: number): void {
    // A new aircraft starts with its flaps up.
    if (!own && this.engaged) this.flaps = false;
    if (!own || !this.engaged || this.usesTouch || this.steersWithKeys) {
      this.aim = null;
      return;
    }
    const { attitude, swing } = own;
    const nose = forwardOf(attitude);
    if (!this.aim) this.aim = aimAlong(nose);
    if (this.axis('KeyQ', 'KeyE') !== 0) {
      // The rudder takes the aim point along. Otherwise the aircraft would fight its own rudder to get back there.
      const right = rotateByAttitude(attitude, vec3(1, 0, 0));
      this.aim = aimAlong(addScaled(forwardOf({ ...this.aim, bank: 0 }), right, swing * dt));
    }
    const wanted = forwardOf({ ...this.aim, bank: 0 });
    const angle = Math.acos(clamp(dot(wanted, nose), -1, 1));
    const reach = fromNose ? AIM_REACH_NOSE : AIM_REACH;
    if (angle > reach) this.aim = aimAlong(lerpVec(nose, wanted, reach / angle));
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
    this.touch.showFlaps(this.flaps);
    return {
      aim: this.aim,
      steerX: shape(x),
      steerY: shape(this.settings.invertY ? -y : y),
      // There is no room for a throttle on a phone: full power unless the brake is held.
      throttle: this.usesTouch ? (braking ? -1 : 1) : this.axis('KeyS', 'KeyW'),
      roll: this.axis('KeyA', 'KeyD'),
      rudder: clamp(this.axis('KeyQ', 'KeyE') + Number(this.touch.isHeld('rudder-right')) - Number(this.touch.isHeld('rudder-left')), -1, 1),
      airbrake: braking || this.keys.has('KeyX'),
      flaps: this.flaps,
      boost: this.touch.isHeld('boost') || (this.keys.has('Space') && !this.spaceTalks) || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
      fire: this.touch.isHeld('fire') || this.fire || this.keys.has('KeyF'),
      bomb: this.touch.isHeld('rocket') || this.bomb || this.keys.has('KeyB'),
      smoke: this.touch.isHeld('smoke') || this.keys.has('KeyR'),
    };
  }

  private axis(minus: string, plus: string): number {
    return (this.keys.has(plus) ? 1 : 0) - (this.keys.has(minus) ? 1 : 0);
  }

  private moveStick(event: MouseEvent): void {
    if (!this.engaged || (event.movementX === 0 && event.movementY === 0)) return;
    // A nudge of the desk does not take the stick away from somebody who flies with the keys.
    if (this.steersWithKeys && Math.hypot(event.movementX, event.movementY) < NUDGE) return;
    this.steersWithKeys = false;
    this.stick.x = 0;
    this.stick.y = 0;
    if (!this.aim) return;
    const step = MOUSE_STEP * this.settings.sensitivity;
    const down = this.settings.invertY ? -event.movementY : event.movementY;
    // Sideways the same travel covers the same distance on the screen, also when looking up or down.
    const spread = Math.min(3, 1 / Math.cos(this.aim.pitch));
    this.aim = {
      yaw: wrapAngle(this.aim.yaw - event.movementX * step * spread),
      pitch: clamp(this.aim.pitch - down * step, -AIM_STEEPEST, AIM_STEEPEST),
    };
  }

  private steerWithArrows(dt: number): void {
    if (ARROW_KEYS.some((key) => this.keys.has(key))) {
      this.steersWithKeys = true;
      this.aim = null;
    }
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

const aimAlong = (direction: Vec3): AimPoint => {
  const { yaw, pitch } = headingOf(direction);
  return { yaw, pitch: clamp(pitch, -AIM_STEEPEST, AIM_STEEPEST) };
};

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
