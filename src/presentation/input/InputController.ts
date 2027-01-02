import { NEUTRAL_INPUT, type AimPoint, type ControlInput } from '../../domain/flight/ControlInput';
import { addScaled, approach, clamp, dot, forwardOf, headingOf, lerpVec, rotateByAttitude, vec3, wrapAngle, type Attitude, type Vec3 } from '../../domain/shared/math';
import type { Settings } from '../settings';
import { TouchControls } from './TouchControls';

const DEAD_ZONE = 0.05;
/** Above 1: fine near the centre, strong at the edge. */
const RESPONSE = 1.5;
/** Radians the aim point moves per pixel of mouse travel. */
const MOUSE_STEP = 0.0017;
/** The same for looking around: a hand's width goes all the way round to the tail. */
const GLANCE_STEP = 0.0035;
/** The aim point stays above and below the horizon, and within sight of the nose. */
const AIM_STEEPEST = 1.45;
const AIM_REACH = 1.5;
/** Looking out over the nose there is less to see to the sides. */
const AIM_REACH_NOSE = 0.42;
/** Mouse travel in pixels that is taken for an accident. */
const NUDGE = 12;
/** Seconds after which earlier travel no longer counts. */
const NUDGE_MEMORY = 0.3;
/** Without the pointer lock the mouse stops at the edge of the window. From this share of the window on, the aim goes on by itself, in radians per second. */
const EDGE = 0.06;
const EDGE_SPEED = 1.7;
/** Browsers refuse the lock for a moment after Escape. */
const LOCK_AGAIN = 1400;
const MOST_REFUSALS = 4;
/** Stick travel per second with the arrow keys: a tap is a small correction, holding is a full turn. */
const KEY_PUSH = 2;
const KEY_RETURN = 3.5;
const ARROW_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const;
const FLIGHT_KEYS: ReadonlySet<string> = new Set([...ARROW_KEYS, 'KeyA', 'KeyD', 'KeyW', 'KeyS']);

/** How far the pilot turns the head: to the right and up, in radians. */
export interface Glance {
  readonly right: number;
  readonly up: number;
}

/**
 * The mouse moves an aim point through the world and the aircraft flies there. Arrow keys and touch
 * move a control stick instead, and A and D roll. While flying the pointer is locked if the browser allows it; the
 * mouse works without the lock as well.
 */
export class InputController {
  /** Travel of the mouse since the last frame while its middle button is held, in radians. Null while it steers. */
  private glance: Glance | null = null;
  /** Stick position inside the unit circle. x right, y up. */
  readonly stick = { x: 0, y: 0 };
  /** Where the mouse points. Null while flying with keys, touch or not at all. */
  aim: AimPoint | null = null;
  lookBack = false;
  onPause: () => void = () => {};
  onToggleSound: () => void = () => {};
  onView: () => void = () => {};
  /** Shows or hides the frames per second. */
  onSpeed: () => void = () => {};
  readonly touch = new TouchControls();
  /** True on phones and tablets, and from the first touch on machines that have both. */
  usesTouch = window.matchMedia('(hover: none) and (pointer: coarse)').matches;

  /** With friends the space bar may be for talking, and then only Shift is the boost. */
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
  /** How often the browser has refused to lock the pointer in this flight. */
  private refusals = 0;
  /** Recent mouse travel in pixels while something else steers. */
  private travel = 0;
  private travelledAt = 0;
  /** Where the free mouse pushes against the edge of the window. x right, y up. */
  private push = { x: 0, y: 0 };
  /** The button that starts the flight may be at the edge. Resting there pushes nothing until the mouse has been elsewhere. */
  private leftEdge = false;

  constructor(
    private readonly surface: HTMLElement,
    private readonly settings: Settings,
  ) {
    this.touch.onPause = () => this.onPause();
    this.touch.onView = () => this.onView();
    this.touch.onFlaps = () => (this.flaps = !this.flaps);
    window.addEventListener('pointerdown', (e) => e.pointerType === 'touch' && this.useTouch(true));
    // Many laptops have a touch screen as well. Touching it once must not turn the mouse off for good.
    window.addEventListener('pointermove', (e) => {
      if (this.engaged && this.usesTouch && e.pointerType === 'mouse' && this.travels(e)) this.useTouch(false);
    });
    window.addEventListener('mousemove', (e) => this.moveStick(e));
    window.addEventListener('mousedown', (e) => {
      this.setButton(e.button, true);
      // Some browsers scroll with the middle button.
      if (this.engaged && e.button === 1) e.preventDefault();
      this.lockPointer();
    });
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

  /** For the player and for reports: what steers right now. */
  get steering(): 'touch' | 'keys' | 'mouse' | 'mouse without lock' {
    if (this.usesTouch) return 'touch';
    if (this.steersWithKeys) return 'keys';
    return this.locked ? 'mouse' : 'mouse without lock';
  }

  get lockRefusals(): number {
    return this.refusals;
  }

  private get locked(): boolean {
    return document.pointerLockElement === this.surface;
  }

  /** Start steering. Call from a click, or the browser will not lock the pointer. */
  engage(): void {
    this.engaged = true;
    this.leftEdge = false;
    this.stick.x = 0;
    this.stick.y = 0;
    this.flaps = false;
    this.aim = null;
    this.steersWithKeys = false;
    this.letGo();
    this.touch.show(this.usesTouch);
    this.refusals = 0;
    if (!this.usesTouch) this.lockPointer();
  }

  /** Keeps the mouse from leaving the window. If the browser refuses, steering works without it. */
  private lockPointer(): void {
    if (!this.engaged || this.usesTouch || this.locked || this.refusals >= MOST_REFUSALS) return;
    const refused = (): void => {
      this.refusals += 1;
      setTimeout(() => this.lockPointer(), LOCK_AGAIN);
    };
    try {
      // Older browsers return nothing instead of a promise.
      Promise.resolve(this.surface.requestPointerLock?.()).catch(refused);
    } catch {
      refused();
    }
  }

  /** How far the player has looked around since the last call. Null when the view belongs to the flight. */
  takeGlance(): Glance | null {
    const { glance } = this;
    if (glance) this.glance = { right: 0, up: 0 };
    return glance;
  }

  private useTouch(touch: boolean): void {
    if (this.usesTouch === touch) return;
    this.usesTouch = touch;
    this.stick.x = 0;
    this.stick.y = 0;
    this.steersWithKeys = false;
    if (this.engaged) this.touch.show(touch);
  }

  /** True once the mouse has really been moved, and not only nudged. */
  private travels(event: MouseEvent): boolean {
    const now = performance.now();
    if (now - this.travelledAt > NUDGE_MEMORY * 1000) this.travel = 0;
    this.travelledAt = now;
    this.travel += Math.hypot(event.movementX, event.movementY);
    return this.travel >= NUDGE;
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
    if (this.glance && !this.locked) this.look(this.push.x * EDGE_SPEED * dt, this.push.y * EDGE_SPEED * dt);
    // A new aircraft starts with its flaps up.
    if (!own && this.engaged) this.flaps = false;
    if (!own || !this.engaged || this.usesTouch || this.steersWithKeys) {
      this.aim = null;
      return;
    }
    const { attitude, swing } = own;
    const nose = forwardOf(attitude);
    if (!this.aim) this.aim = aimAlong(nose);
    const pushed = !this.locked && !this.glance && (this.push.x !== 0 || this.push.y !== 0);
    if (pushed) this.moveAim(this.push.x * EDGE_SPEED * dt, this.push.y * EDGE_SPEED * dt);
    if (this.axis('KeyQ', 'KeyE') !== 0) {
      // The rudder takes the aim point along. Otherwise the aircraft would fight its own rudder to get back there.
      const right = rotateByAttitude(attitude, vec3(1, 0, 0));
      this.aim = aimAlong(addScaled(forwardOf({ ...this.aim, bank: 0 }), right, swing * dt));
    }
    const wanted = forwardOf({ ...this.aim, bank: 0 });
    const angle = Math.acos(clamp(dot(wanted, nose), -1, 1));
    const reach = fromNose ? AIM_REACH_NOSE : AIM_REACH;
    if (angle <= reach) return;
    const { pitch } = this.aim;
    this.aim = aimAlong(lerpVec(nose, wanted, reach / angle));
    // Somebody who only pushes sideways wants a level turn. Without this the ring would sink with the nose.
    if (pushed && this.push.y === 0) this.aim = { yaw: this.aim.yaw, pitch };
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
      roll: this.settings.keysTurn ? 0 : this.axis('KeyA', 'KeyD'),
      rudder: clamp(this.axis('KeyQ', 'KeyE') + Number(this.touch.isHeld('rudder-right')) - Number(this.touch.isHeld('rudder-left')), -1, 1),
      airbrake: braking || this.keys.has('KeyX'),
      flaps: this.flaps,
      boost: this.touch.isHeld('boost') || (this.keys.has('Space') && !this.spaceTalks) || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
      fire: this.touch.isHeld('fire') || this.fire || this.keys.has('KeyF'),
      bomb: this.touch.isHeld('rocket') || this.bomb || this.keys.has('KeyB'),
      smoke: this.touch.isHeld('smoke') || this.keys.has('KeyR'),
      manual: !this.settings.levelling,
    };
  }

  private axis(minus: string, plus: string): number {
    return (this.keys.has(plus) ? 1 : 0) - (this.keys.has(minus) ? 1 : 0);
  }

  private moveStick(event: MouseEvent): void {
    const edge = this.edgeUnder(event);
    if (edge.x === 0 && edge.y === 0) this.leftEdge = true;
    if (this.leftEdge) this.push = edge;
    if (!this.engaged || this.usesTouch || (event.movementX === 0 && event.movementY === 0)) return;
    if (this.glance) {
      const step = GLANCE_STEP * this.settings.sensitivity;
      this.look(event.movementX * step, -event.movementY * step);
      return;
    }
    // A nudge of the desk does not take the stick away from somebody who flies with the keys.
    if (this.steersWithKeys && (this.steeringKeyDown || !this.travels(event))) return;
    this.steersWithKeys = false;
    this.stick.x = 0;
    this.stick.y = 0;
    if (!this.aim) return;
    const step = MOUSE_STEP * this.settings.sensitivity;
    this.moveAim(event.movementX * step, -event.movementY * step);
  }

  private look(right: number, up: number): void {
    if (this.glance) this.glance = { right: this.glance.right + right, up: this.glance.up + (this.settings.invertY ? -up : up) };
  }

  /** In radians, to the right and up as the hand moves. */
  private moveAim(right: number, up: number): void {
    if (!this.aim) return;
    // Sideways the same travel covers the same distance on the screen, also when looking up or down.
    const spread = Math.min(3, 1 / Math.cos(this.aim.pitch));
    this.aim = {
      yaw: wrapAngle(this.aim.yaw - right * spread),
      pitch: clamp(this.aim.pitch + (this.settings.invertY ? -up : up), -AIM_STEEPEST, AIM_STEEPEST),
    };
  }

  private edgeUnder({ clientX, clientY }: MouseEvent): { x: number; y: number } {
    const side = (at: number, size: number): number => (at < size * EDGE ? -1 : at > size * (1 - EDGE) ? 1 : 0);
    return { x: side(clientX, window.innerWidth), y: -side(clientY, window.innerHeight) };
  }

  /** Sideways and lengthways, from the arrow keys, and from A and D for those who want that. */
  private get keyStick(): { x: number; y: number } {
    const turn = this.settings.keysTurn ? this.axis('KeyA', 'KeyD') : 0;
    return { x: clamp(this.axis('ArrowLeft', 'ArrowRight') + turn, -1, 1), y: this.axis('ArrowDown', 'ArrowUp') };
  }

  private get steeringKeyDown(): boolean {
    return ARROW_KEYS.some((key) => this.keys.has(key)) || (this.settings.keysTurn && (this.keys.has('KeyA') || this.keys.has('KeyD')));
  }

  private steerWithArrows(dt: number): void {
    if (this.steeringKeyDown) {
      this.steersWithKeys = true;
      this.aim = null;
    }
    if (!this.steersWithKeys) return;
    const { x, y } = this.keyStick;
    this.stick.x = approach(this.stick.x, x, dt * keySpeed(this.stick.x, x));
    this.stick.y = approach(this.stick.y, y, dt * keySpeed(this.stick.y, y));
  }

  private setButton(button: number, down: boolean): void {
    if (!this.engaged && down) return;
    if (button === 0) this.fire = down;
    if (button === 2) this.bomb = down;
    if (button === 1 && down !== (this.glance !== null)) {
      this.glance = down ? { right: 0, up: 0 } : null;
      // Looking around may have taken the free mouse to the edge. That must not turn the aircraft afterwards.
      this.push = { x: 0, y: 0 };
      this.leftEdge = false;
    }
  }

  private press(event: KeyboardEvent): void {
    if (!this.engaged) return;
    if (event.code === 'Escape' || event.code === 'KeyP') this.onPause();
    else if (event.code === 'KeyM' && !event.repeat) this.onToggleSound();
    else if (event.code === 'KeyV' && !event.repeat) this.onView();
    else if (event.code === 'KeyI' && !event.repeat) this.onSpeed();
    else if (event.code === 'KeyG' && !event.repeat) this.flaps = !this.flaps;
    else {
      // Somebody flies a tablet or a laptop with a touch screen by its keyboard.
      if (this.engaged && FLIGHT_KEYS.has(event.code)) this.useTouch(false);
      this.keys.add(event.code);
    }
    if (event.code === 'Space' || event.code.startsWith('Arrow')) event.preventDefault();
    if (FLIGHT_KEYS.has(event.code) && !event.repeat) this.lastSample = performance.now();
  }

  private letGo(): void {
    this.fire = false;
    this.bomb = false;
    this.glance = null;
    this.push = { x: 0, y: 0 };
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
