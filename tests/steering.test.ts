import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Vector3 } from 'three';
import type { Terrain } from '../src/domain/world/Terrain';
import type { AircraftFrame, Frame } from '../src/application/Frame';
import { AIRCRAFT_SPECS } from '../src/domain/aircraft/AircraftSpec';
import { FlightController } from '../src/domain/flight/FlightController';
import { forwardOf, vec3, wrapAngle } from '../src/domain/shared/math';
import { Sightings } from '../src/presentation/hud/Sightings';
import { CameraController } from '../src/presentation/camera/CameraController';
import { InputController } from '../src/presentation/input/InputController';
import { DEFAULTS, type Settings } from '../src/presentation/settings';

vi.mock('../src/presentation/input/TouchControls', () => ({
  TouchControls: class {
    stick = { x: 0, y: 0 };
    show = (): void => {};
    showFlaps = (): void => {};
    isHeld = (): boolean => false;
  },
}));

const DT = 1 / 60;
const fire = (type: string, fields: object = {}): void => void window.dispatchEvent(Object.assign(new Event(type), fields));
const mouse = (movementX: number, clientX: number): void => fire('mousemove', { movementX, movementY: 0, clientX, clientY: 400 });

/** Flies for some seconds. Degrees turned to the right, and metres climbed. */
const fly = (input: InputController, seconds: number): { turned: number; climbed: number } => {
  const controller = new FlightController(AIRCRAFT_SPECS.kestrel.flight);
  let state = FlightController.launch(vec3(0, 900, 0), 0, 95);
  let turned = 0;
  for (let t = 0; t < seconds; t += DT) {
    input.follow({ attitude: state.attitude, swing: 0 }, false, DT);
    clock += DT * 1000;
    const next = controller.step(state, input.sample(), DT);
    turned -= wrapAngle(next.attitude.yaw - state.attitude.yaw);
    state = next;
  }
  return { turned: (turned * 180) / Math.PI, climbed: state.position.y - 900 };
};

let clock = 0;
const settings: Settings = { ...DEFAULTS, language: 'en' };

/** A window whose browser refuses to lock the mouse. */
const start = (): InputController => {
  const surface = { requestPointerLock: () => Promise.reject(new Error('refused')) };
  const input = new InputController(surface as unknown as HTMLElement, settings);
  input.engage();
  return input;
};

beforeEach(() => {
  Object.assign(settings, DEFAULTS);
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 1000, innerHeight: 800, matchMedia: () => ({ matches: false }) }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { pointerLockElement: null, exitPointerLock: () => {} }));
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('steering', () => {
  it('spins right round and back with A and D, without leaving the way it flies', () => {
    for (const [code, way] of [['KeyD', -1], ['KeyA', 1]] as const) {
      const input = start();
      fire('keydown', { code });
      const controller = new FlightController(AIRCRAFT_SPECS.kestrel.flight);
      let state = FlightController.launch(vec3(0, 900, 0), 0, 95);
      let spun = 0;
      for (let t = 0; t < 3; t += DT) {
        input.follow({ attitude: state.attitude, swing: 0 }, false, DT);
        clock += DT * 1000;
        const { bank } = state.attitude;
        state = controller.step(state, input.sample(), DT);
        spun += wrapAngle(state.attitude.bank - bank);
      }
      expect(spun * way).toBeGreaterThan(Math.PI * 2);
      expect(Math.abs(state.attitude.yaw)).toBeLessThan(0.35);
      fire('keyup', { code });
    }
  });

  it('turns with the arrow keys, and with A and D for those who want that', () => {
    settings.keysTurn = true;
    const input = start();
    fire('keydown', { code: 'KeyD' });
    expect(fly(input, 4).turned).toBeGreaterThan(50);
    fire('keyup', { code: 'KeyD' });
    fire('keydown', { code: 'KeyA' });
    expect(fly(input, 4).turned).toBeLessThan(-50);
  });

  it('gives the mouse the stick back after the keys, but not for a nudge', () => {
    const input = start();
    fire('keydown', { code: 'ArrowRight' });
    fly(input, 0.1);
    fire('keyup', { code: 'ArrowRight' });
    mouse(3, 500);
    expect(input.steering).toBe('keys');
    // Fast mice report many small steps.
    for (let i = 0; i < 6; i++) mouse(3, 500);
    expect(input.steering).toBe('mouse without lock');
  });

  it('goes on turning, and level, when the free mouse is at the edge of the window', () => {
    const input = start();
    mouse(1, 700);
    mouse(299, 995);
    const { turned, climbed } = fly(input, 12);
    expect(turned).toBeGreaterThan(180);
    expect(Math.abs(climbed)).toBeLessThan(150);
  });

  it('flies straight on while the mouse still rests on the button that started the flight', () => {
    const input = start();
    fire('mousemove', { movementX: 0, movementY: 0, clientX: 300, clientY: 790 });
    const { turned, climbed } = fly(input, 4);
    expect(Math.abs(turned)).toBeLessThan(1);
    expect(Math.abs(climbed)).toBeLessThan(5);
  });

  it('stays with the thumbs when somebody types a name with an A on a phone', () => {
    const input = start();
    input.release();
    fire('pointerdown', { pointerType: 'touch' });
    fire('keydown', { code: 'KeyA' });
    fire('keyup', { code: 'KeyA' });
    input.engage();
    expect(input.steering).toBe('touch');
  });

  it('does not lose mouse and keys after one touch on the screen of a laptop', () => {
    const input = start();
    const touch = (): void => fire('pointerdown', { pointerType: 'touch' });
    touch();
    expect(input.usesTouch).toBe(true);
    fire('pointermove', { pointerType: 'mouse', movementX: 40, movementY: 0 });
    expect(input.usesTouch).toBe(false);
    touch();
    fire('keydown', { code: 'ArrowRight' });
    expect(fly(input, 4).turned).toBeGreaterThan(50);
  });
});

describe('looking around with the middle button', () => {
  it('leaves the aircraft on its way, also when the free mouse ends at the edge of the window', () => {
    const input = start();
    fire('mousedown', { button: 1 });
    mouse(200, 700);
    mouse(290, 990);
    expect(input.takeGlance()!.right).toBeGreaterThan(1);
    expect(Math.abs(fly(input, 2).turned)).toBeLessThan(1);
    // Resting at the edge goes on turning the view.
    expect(input.takeGlance()!.right).toBeGreaterThan(1);
    fire('mouseup', { button: 1 });
    expect(input.takeGlance()).toBeNull();
    expect(Math.abs(fly(input, 2).turned)).toBeLessThan(1);
    mouse(-300, 690);
    expect(fly(input, 2).turned).toBeLessThan(-10);
  });

  it('does not take the stick away from the arrow keys', () => {
    const input = start();
    fire('keydown', { code: 'ArrowRight' });
    fire('mousedown', { button: 1 });
    fly(input, 0.1);
    fire('keyup', { code: 'ArrowRight' });
    mouse(300, 500);
    expect(input.steering).toBe('keys');
  });

  it.each(['behind', 'the nose'])('turns the view from %s and brings it back', (from) => {
    const camera = new CameraController({ surfaceAt: () => 0, skylineAt: () => 0 } as unknown as Terrain);
    if (from === 'the nose') for (let i = 0; i < 2; i++) camera.nextView();
    const attitude = { yaw: 0.4, pitch: 0.1, bank: 0 };
    const aircraft = { id: 'me', model: 'kestrel', alive: true, attitude, position: vec3(0, 900, 0), velocity: vec3(0, 0, -90), load: 1, speed: 90, boosting: false };
    const frame = { own: { aircraft }, aircraft: [aircraft] } as unknown as Frame;
    const ahead = forwardOf(attitude);
    /** Degrees between the view and the way the aircraft flies. */
    const watch = (seconds: number, right: number | null, up = 0): number => {
      const steps = Math.round(seconds / DT);
      for (let i = 0; i < steps; i++) camera.update(frame, { yaw: 0.4, pitch: 0.1 }, right === null ? null : { right: right / steps, up: up / steps }, false, () => null, null, DT);
      const look = camera.camera.getWorldDirection(new Vector3());
      expect(look.length()).toBeCloseTo(1);
      return (Math.acos(Math.min(1, look.dot(new Vector3(ahead.x, ahead.y, ahead.z)))) * 180) / Math.PI;
    };
    expect(watch(1, null)).toBeLessThan(1);
    expect(watch(1, Math.PI / 2)).toBeGreaterThan(70);
    expect(watch(1, null)).toBeLessThan(2);
    // Over the shoulder, and up as far as it goes.
    expect(watch(1, Math.PI * 0.85)).toBeGreaterThan(130);
    expect(watch(1, null)).toBeLessThan(2);
    watch(1, Math.PI, 9);
    expect(watch(1.5, null)).toBeLessThan(2);
  });
});

describe('the view of whoever shot the player down', () => {
  const camera = (): CameraController => new CameraController({ surfaceAt: () => 0, skylineAt: () => 0 } as unknown as Terrain);
  const own = { id: 'me', model: 'kestrel', alive: false, position: vec3(0, 900, 0), velocity: vec3(0, 0, -90), attitude: { yaw: 0, pitch: 0, bank: 0 } };
  const ann = (z: number): object => ({ id: 'ann', model: 'f16', alive: true, position: vec3(700, 600, z), attitude: { yaw: 1, pitch: 0, bank: 0.5 } });
  const see = (view: CameraController, others: object[], culprit: string | null): void =>
    view.update({ own: { aircraft: own }, aircraft: [own, ...others], structures: [] } as unknown as Frame, null, null, false, (id) => (id === 'me' ? vec3(0, 850, 0) : null), culprit, DT);
  /** Degrees between the middle of the picture and a place. */
  const aside = ({ camera: eye }: CameraController, z: number): number =>
    (eye.getWorldDirection(new Vector3()).angleTo(new Vector3(700, 600, z).sub(eye.position)) * 180) / Math.PI;

  it('flies along ahead of them, near enough to see the aircraft', () => {
    const view = camera();
    for (let i = 0; i < 180; i++) {
      see(view, [ann(-i)], 'ann');
      expect(aside(view, -i)).toBeLessThan(15);
      expect(view.camera.position.distanceTo(new Vector3(700, 600, -i))).toBeLessThan(30);
    }
    const nose = forwardOf({ yaw: 1, pitch: 0, bank: 0 });
    expect(view.camera.position.clone().sub(new Vector3(700, 600, -179)).dot(new Vector3(nose.x, nose.y, nose.z))).toBeGreaterThan(5);
  });

  it('stays where it is when they are shot down meanwhile, and with the wreck when they are gone already', () => {
    const view = camera();
    see(view, [ann(0)], 'ann');
    const place = view.camera.position.clone();
    see(view, [], 'ann');
    expect(view.camera.position.distanceTo(place)).toBe(0);
    expect(aside(view, 0)).toBeLessThan(15);

    const late = camera();
    late.camera.position.set(0, 900, 40);
    for (let i = 0; i < 60; i++) see(late, [], 'ann');
    expect(late.camera.position.distanceTo(new Vector3(0, 850, 0))).toBeLessThan(90);
  });
});

describe('the radar in a battle', () => {
  const frame = (concealed: boolean, x: number): Frame =>
    ({
      own: { aircraft: { id: 'me', faction: 'a' } },
      aircraft: [{ id: 'foe', faction: 'b', alive: true, concealed, position: vec3(x, 0, 0), attitude: { yaw: 0, pitch: 0, bank: 0 } }],
    }) as unknown as Frame;
  const foe = (f: Frame): AircraftFrame => f.aircraft[0]!;

  it('remembers for a moment where an enemy went behind a mountain', () => {
    const sightings = new Sightings();
    sightings.update(frame(false, 10), 0.1);
    expect(sightings.of(foe(frame(false, 10)))).toMatchObject({ strength: 1, position: { x: 10 } });
    const later = frame(true, 500);
    sightings.update(later, 1);
    expect(sightings.of(foe(later))).toMatchObject({ position: { x: 10 } });
    sightings.update(later, 5);
    expect(sightings.of(foe(later))).toBeNull();
    // Nobody has to search forever.
    sightings.update(later, 10);
    expect(sightings.of(foe(later))).toMatchObject({ position: { x: 500 } });
  });
});
