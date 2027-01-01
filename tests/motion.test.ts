import { BoxGeometry, Vector3, type BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import type { AircraftFrame } from '../src/application/Frame';
import { AIRCRAFT_SPECS, type AircraftModel } from '../src/domain/aircraft/AircraftSpec';
import { vec3 } from '../src/domain/shared/math';
import { GStrain } from '../src/presentation/hud/strain';
import { BodyMotion, MOTION_LIMITS, roughAir, Spring } from '../src/presentation/rendering/BodyMotion';
import { breakApart, breakWing } from '../src/presentation/rendering/breakWing';
import { FALL_KINDS, stepFall, type Fall, type FallKind } from '../src/presentation/rendering/fall';

const flying = (change: Partial<AircraftFrame> = {}): AircraftFrame => ({
  id: 'a',
  callsign: 'a',
  faction: 'guard',
  model: 'kestrel',
  position: vec3(0, 600, 0),
  attitude: { yaw: 0, pitch: 0, bank: 0 },
  velocity: vec3(0, 0, -80),
  speed: 80,
  load: 1,
  surfaces: { flaps: 0, ailerons: 0, elevator: 0, rudder: 0 },
  boosting: false,
  alive: true,
  health: 1,
  smoking: false,
  hidden: false,
  concealed: false,
  rockets: 0,
  ...change,
});

const poseOf = ({ x, y, z, pitch, yaw, roll }: BodyMotion): number[] => [x, y, z, pitch, yaw, roll];

describe('movement of the drawn aircraft', () => {
  it('stays within its limits, whatever happens', () => {
    for (const model of Object.keys(AIRCRAFT_SPECS) as AircraftModel[]) {
      const motion = new BodyMotion(model, 3.3);
      for (let i = 0; i < 3000; i++) {
        const way = Math.floor(i / 20) % 2 ? 1 : -1;
        motion.kick();
        if (i % 3 === 0) motion.jolt();
        const speed = i % 400 < 200 ? 30 : 170;
        motion.step(flying({ model, health: 0.05, speed, load: 7 * way, surfaces: { flaps: 1, ailerons: way, elevator: -way, rudder: way } }), 1, i % 2 === 0, 1 / 60);
        expect(Math.abs(motion.roll)).toBeLessThanOrEqual(MOTION_LIMITS.roll);
        expect(Math.abs(motion.pitch)).toBeLessThanOrEqual(MOTION_LIMITS.pitch);
        expect(Math.abs(motion.yaw)).toBeLessThanOrEqual(MOTION_LIMITS.yaw);
        expect(Math.abs(motion.x)).toBeLessThanOrEqual(MOTION_LIMITS.shift);
        expect(Math.abs(motion.y)).toBeLessThanOrEqual(MOTION_LIMITS.shift);
        expect(Math.abs(motion.z)).toBeLessThanOrEqual(MOTION_LIMITS.shift + MOTION_LIMITS.surge);
      }
    }
  });

  it('is calm in level flight high up, and does not move at all while the game is paused', () => {
    const motion = new BodyMotion('kestrel', 1);
    for (let i = 0; i < 1200; i++) {
      motion.step(flying(), 0, false, 1 / 60);
      expect(Math.abs(motion.roll)).toBeLessThan(0.006);
      expect(Math.abs(motion.y)).toBeLessThan(0.06);
    }
    const before = poseOf(motion);
    for (let i = 0; i < 100; i++) motion.step(flying({ load: 7, health: 0.1 }), 1, false, 0);
    expect(poseOf(motion)).toEqual(before);
  });

  it('shakes the own aircraft far less than others, so that nothing dances in front of the crosshair', () => {
    const shaking = (own: boolean): number => {
      const motion = new BodyMotion('kestrel', 1);
      let [last, most] = [0, 0];
      for (let i = 0; i < 600; i++) {
        motion.step(flying({ load: 7, health: 0.1 }), 0.5, own, 1 / 60);
        if (i > 300) most = Math.max(most, Math.abs(motion.roll - last));
        last = motion.roll;
      }
      return most;
    };
    expect(shaking(true)).toBeLessThan(shaking(false) * 0.3);
    expect(shaking(true)).toBeLessThan(0.002);
  });

  it('looks the same at 30, 60 and 144 frames per second', () => {
    const fly = (rate: number): number[] => {
      const motion = new BodyMotion('swift', 2);
      for (let i = 1; i <= rate * 4; i++) {
        const t = i / rate;
        const roll = t > 3 ? 1 : 0;
        if (i === rate * 2 + 1) motion.jolt();
        motion.step(flying({ model: 'swift', load: 2, surfaces: { flaps: 0, ailerons: roll, elevator: 0.3, rudder: 0 } }), 0.6, false, 1 / rate);
      }
      return poseOf(motion);
    };
    const reference = fly(60);
    for (const rate of [30, 144]) fly(rate).forEach((value, i) => expect(Math.abs(value - reference[i]!)).toBeLessThan(0.0025));
  });

  it('moves heavy aircraft more slowly', () => {
    const settling = (model: AircraftModel): number => {
      const motion = new BodyMotion(model, 1);
      motion.jolt();
      const start = motion.roll;
      let [crossed, last] = [0, start];
      for (let i = 1; crossed === 0 && i < 600; i++) {
        motion.step(flying({ model }), 0, false, 1 / 60);
        if (Math.abs(motion.roll) < Math.abs(last)) crossed = i;
        last = motion.roll;
      }
      return crossed;
    };
    expect(settling('pelican')).toBeGreaterThan(settling('swift'));
  });

  it('finds rough air close to the ground and near hills', () => {
    const flat = { surfaceAt: () => 0 };
    const hills = { surfaceAt: (x: number) => 200 + Math.sin(x / 60) * 120 };
    const high = roughAir(flat, vec3(0, 900, 0), 80);
    const low = roughAir(flat, vec3(0, 40, 0), 80);
    expect(high).toBe(0);
    expect(low).toBeGreaterThan(0.3);
    expect(roughAir(hills, vec3(0, 240, 0), 80)).toBeGreaterThan(low);
    expect(roughAir(flat, vec3(0, 900, 0), 150)).toBeGreaterThan(high);
  });
});

describe('spring', () => {
  it('gives the same answer in one step and in many', () => {
    const [one, many] = [new Spring(9, 0.4), new Spring(9, 0.4)];
    one.velocity = many.velocity = 2;
    one.step(1, 0.5);
    for (let i = 0; i < 100; i++) many.step(1, 0.005);
    expect(one.value).toBeCloseTo(many.value, 9);
    expect(one.velocity).toBeCloseTo(many.velocity, 9);
  });
});

describe('falling wrecks', () => {
  const drop = (kind: FallKind, seconds: number, rate = 60, attitude = { yaw: 0.4, pitch: 0.2, bank: 1 }): Fall => {
    let fall: Fall = { kind, side: 1, position: vec3(0, 800, 0), velocity: vec3(0, 5, -80), attitude, age: 0 };
    for (let i = 0; i < seconds * rate; i++) fall = stepFall(fall, 1 / rate);
    return fall;
  };

  it.each(FALL_KINDS)('%s: comes down in reasonable time and never leaves the numbers', (kind) => {
    for (const bank of [-3, 0, 3]) for (const pitch of [-1.5, 0, 1.5]) {
      const { position, velocity, attitude } = drop(kind, 6, 60, { yaw: 2, pitch, bank });
      for (const value of [...Object.values(position), ...Object.values(attitude)]) expect(Number.isFinite(value)).toBe(true);
      expect(position.y).toBeLessThan(760);
      expect(velocity.y).toBeLessThan(-25);
      expect(Math.abs(attitude.pitch)).toBeLessThan(1.6);
    }
  });

  it.each(FALL_KINDS)('%s: does not depend on the frame rate', (kind) => {
    const [slow, fast] = [drop(kind, 4, 30), drop(kind, 4, 120)];
    expect(Math.abs(slow.position.y - fast.position.y)).toBeLessThan(4);
    expect(Math.abs(slow.attitude.pitch - fast.attitude.pitch)).toBeLessThan(0.05);
  });

  it('spins flat, dives steeply and rolls without a wing', () => {
    expect(drop('spin', 5).attitude.pitch).toBeGreaterThan(-0.5);
    expect(drop('dive', 5).attitude.pitch).toBeLessThan(-0.9);
    expect(drop('spin', 5).velocity.y).toBeGreaterThan(drop('dive', 5).velocity.y);
  });
});

describe('breaking wings', () => {
  it.each([1, -1] as const)('cuts the wing off on side %i and closes the ends', (side) => {
    const body = new BoxGeometry(10, 0.4, 2);
    const { wing, rest, cut, middle } = breakWing(body, side);
    /** Smallest and largest distance from the middle on that side. */
    const reach = (geometry: typeof wing): number[] => {
      const xs = Array.from(geometry.index!.array, (vertex) => geometry.getAttribute('position').getX(vertex) * side);
      return [Math.min(...xs), Math.max(...xs)];
    };
    expect(reach(wing)).toEqual([expect.closeTo(cut), expect.closeTo(5)]);
    expect(reach(rest)).toEqual([expect.closeTo(-5), expect.closeTo(cut)]);
    expect(middle.x * side).toBeGreaterThan(cut);
    expect(breakWing(body, side).wing).toBe(wing);
  });
});

describe('breaking apart', () => {
  const body = new BoxGeometry(10, 1, 12, 6, 1, 6);
  const area = (geometry: BufferGeometry): number => {
    const at = geometry.getAttribute('position');
    const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
    let sum = 0;
    for (let i = 0; i < geometry.index!.count; i += 3) {
      [a, b, c].forEach((corner, k) => corner.fromBufferAttribute(at, geometry.index!.getX(i + k)));
      sum += b.sub(a).cross(c.sub(a)).length() / 2;
    }
    return sum;
  };

  it('leaves five pieces that together make up the whole aircraft', () => {
    const { nose, trunk, tail, right, left, cut, noseEnd, tailStart } = breakApart(body);
    const pieces = [nose, trunk, tail, right, left];
    // Each break is closed on both ends, and each end from both sides. Where the wings were, there
    // are already two layers, so the breaks behind them get some triangles twice.
    const breaks = 4 * (2 * 12 * 1 + 2 * 3 * cut * 1);
    expect(pieces.reduce((sum, { geometry }) => sum + area(geometry), 0)).toBeCloseTo(area(body) + breaks);
    expect(nose.middle.z).toBeLessThan(noseEnd);
    expect(tail.middle.z).toBeGreaterThan(tailStart);
    expect(right.middle.x).toBeGreaterThan(cut);
    expect(left.middle.x).toBeLessThan(-cut);
    for (const { geometry } of pieces) {
      const { count } = geometry.getAttribute('position');
      expect(new Set(geometry.index!.array).size).toBe(count);
    }
    expect(breakApart(body).nose).toBe(nose);
  });
});

describe('strain of long hard turns', () => {
  const pull = (load: number, seconds: number): number => {
    const strain = new GStrain();
    for (let t = 0; t < seconds; t += 1 / 60) strain.step(load, 1 / 60);
    return strain.dimming;
  };

  it('grows with the pull, spares gentle and short turns, and passes again', () => {
    expect(pull(5, 60)).toBe(0);
    expect(pull(7, 0.2)).toBe(0);
    expect(pull(6.6, 5)).toBeGreaterThan(0.02);
    expect(pull(7.2, 5)).toBeGreaterThan(pull(6.6, 5));
    expect(pull(8.4, 5)).toBeGreaterThan(0.95);
    const strain = new GStrain();
    for (let i = 0; i < 400; i++) strain.step(7.5, 1 / 60);
    for (let i = 0; i < 90; i++) strain.step(1, 1 / 60);
    expect(strain.dimming).toBe(0);
  });
});
