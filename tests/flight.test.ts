import { describe, expect, it } from 'vitest';
import { AIRCRAFT_SPECS, PLAYER_MODELS, type PlayerModel } from '../src/domain/aircraft/AircraftSpec';
import { NEUTRAL_INPUT, sanitizeInput, type ControlInput } from '../src/domain/flight/ControlInput';
import { FlightController, liftLimit, type FlightState } from '../src/domain/flight/FlightController';
import { attitudeOf, dot, forwardOf, headingOf, lerpAttitude, rotateByAttitude, vec3, wrapAngle, type Attitude } from '../src/domain/shared/math';
import { AIRSPACE_RADIUS, CEILING, keepInAirspace } from '../src/domain/world/airspace';

const profile = AIRCRAFT_SPECS.kestrel.flight;
const controller = new FlightController(profile);
const start = FlightController.launch(vec3(0, 300, 0), 0, 80);

const fly = (seconds: number, input: Partial<ControlInput>, from: FlightState = start): FlightState => {
  let state = from;
  for (let i = 0; i < seconds * 60; i++) state = controller.step(state, { ...NEUTRAL_INPUT, ...input }, 1 / 60);
  return state;
};

/** Degrees per second the flight path bends sideways. */
const turnRate = (from: FlightState, input: Partial<ControlInput>): number =>
  Math.abs(wrapAngle(fly(0.5, input, from).attitude.yaw - from.attitude.yaw)) * 2 * (180 / Math.PI);

const offAim = (attitude: Attitude, aim: { yaw: number; pitch: number }): number =>
  Math.acos(Math.min(1, dot(forwardOf(attitude), forwardOf({ ...aim, bank: 0 }))));

describe('FlightController', () => {
  it('flies straight and level along -Z without input', () => {
    const state = fly(10, {});
    expect(state.position.z).toBeLessThan(-700);
    expect(state.position.x).toBeCloseTo(0);
    expect(state.position.y).toBeCloseTo(300, 0);
  });

  describe('flying to an aim point', () => {
    it.each([
      ['a little to the left', { yaw: 0.05, pitch: 0 }, 1],
      ['to the side', { yaw: -1.57, pitch: 0 }, 3],
      ['behind', { yaw: 2.9, pitch: 0 }, 5],
      ['above', { yaw: 0, pitch: 0.5 }, 2],
      ['below', { yaw: 0.2, pitch: -0.4 }, 2.5],
    ])('brings the nose there and keeps it there: %s', (_where, aim, seconds) => {
      let state = fly(seconds, { aim, throttle: 1 });
      expect(offAim(state.attitude, aim)).toBeLessThan(0.03);
      for (let i = 0; i < 60; i++) {
        state = fly(1 / 60, { aim, throttle: 1 }, state);
        expect(offAim(state.attitude, aim)).toBeLessThan(0.03);
      }
    });

    it('has weight: it banks first and turns afterwards', () => {
      const early = fly(0.3, { aim: { yaw: -1.5, pitch: 0 } });
      expect(early.attitude.bank).toBeLessThan(-0.3);
      expect(Math.abs(early.attitude.yaw)).toBeLessThan(0.05);
    });

    it('keeps the wings nearly level for small corrections', () => {
      let steepest = 0;
      let state = start;
      for (let i = 0; i < 90; i++) {
        state = fly(1 / 60, { aim: { yaw: 0.04, pitch: -0.05 } }, state);
        steepest = Math.max(steepest, Math.abs(state.attitude.bank));
      }
      expect(steepest).toBeLessThan(0.55);
    });
  });

  describe('flying by stick', () => {
    it('turns right, drops the right wing and holds its height', () => {
      const state = fly(4, { steerX: 1, throttle: 1 });
      expect(state.attitude.yaw).toBeLessThan(-0.8);
      expect(state.attitude.bank).toBeLessThan(-1);
      expect(Math.abs(state.position.y - 300)).toBeLessThan(20);
    });

    it('has weight: a tap barely moves it', () => {
      const tap = fly(1.5, {}, fly(0.1, { steerX: 1, steerY: 1 }));
      expect(Math.abs(tap.attitude.yaw)).toBeLessThan(0.08);
      expect(Math.abs(tap.attitude.pitch)).toBeLessThan(0.12);
    });

    it('turns gently with a little stick and tighter when pulling', () => {
      const gentle = turnRate(fly(2, { steerX: 0.3 }), { steerX: 0.3 });
      const steep = fly(1, { steerX: 1 });
      expect(gentle).toBeLessThan(6);
      expect(turnRate(steep, { steerX: 1, steerY: 1 })).toBeGreaterThan(turnRate(steep, { steerX: 1 }) * 1.3);
    });

    it('levels the wings again after a turn', () => {
      expect(fly(3, {}, fly(1, { steerX: 1 })).attitude.bank).toBeCloseTo(0, 1);
    });

    it('comes back to level flight slowly when left alone', () => {
      const climbing = { ...start, attitude: { yaw: 0, pitch: 0.35, bank: 0 } };
      expect(fly(1, {}, climbing).attitude.pitch).toBeGreaterThan(0.28);
      expect(Math.abs(fly(20, {}, climbing).attitude.pitch)).toBeLessThan(0.1);
    });

    it('loops when the stick is held back, and comes out the way it went in', () => {
      let state: FlightState = { ...start, speed: 100 };
      let highest = 0;
      let upsideDown = false;
      let seconds = 0;
      while (seconds < 15) {
        state = fly(1 / 60, { steerY: 1, throttle: 1 }, state);
        seconds += 1 / 60;
        highest = Math.max(highest, state.position.y - 300);
        upsideDown ||= Math.abs(state.attitude.bank) > 2.8;
        if (upsideDown && Math.abs(state.attitude.bank) < 0.5 && state.attitude.pitch >= 0) break;
      }
      expect(upsideDown).toBe(true);
      expect(seconds).toBeLessThan(12);
      expect(highest).toBeGreaterThan(120);
      expect(Math.abs(state.attitude.yaw)).toBeLessThan(0.1);
    });
  });

  describe('energy', () => {
    it('loses speed in a hard turn and gains it back afterwards', () => {
      const turned = fly(6, { steerX: 1, steerY: 1, throttle: 1 });
      expect(turned.speed).toBeLessThan(fly(6, { throttle: 1 }).speed - 15);
      expect(fly(8, { throttle: 1 }, turned).speed).toBeGreaterThan(turned.speed + 10);
    });

    it('trades speed for height and back', () => {
      const level = fly(4, {}).speed;
      expect(fly(4, { aim: { yaw: 0, pitch: 0.7 } }).speed).toBeLessThan(level - 15);
      expect(fly(4, { aim: { yaw: 0, pitch: -0.5 } }).speed).toBeGreaterThan(level + 10);
    });

    it('stalls when too slow: the nose drops although the stick is back, until speed returns', () => {
      const slow: FlightState = { ...start, speed: 24, throttle: 0 };
      expect(liftLimit(profile, slow)).toBeLessThan(1);
      const falling = fly(2, { steerY: 1 }, slow);
      expect(falling.attitude.pitch).toBeLessThan(-0.05);
      const recovered = fly(8, { throttle: 1 }, falling);
      expect(liftLimit(profile, recovered)).toBeGreaterThan(2);
    });
  });

  it('boosts until the charge is gone, then needs to recharge', () => {
    expect(fly(5, { boost: true, throttle: 1 }).speed).toBeGreaterThan(profile.maxSpeed);
    // Held down, it relights in short pulses but cannot stay on.
    const held = fly(20, { boost: true });
    expect(held.boostCharge).toBeLessThan(0.4);
    expect(fly(10.1, {}, held).boostCharge).toBe(1);
  });

  it('boosts longer in a jet', () => {
    const secondsOf = (model: PlayerModel): number => {
      const controller = new FlightController(AIRCRAFT_SPECS[model].flight);
      let state = start;
      let seconds = 0;
      do state = controller.step(state, { ...NEUTRAL_INPUT, boost: true }, 1 / 60);
      while (state.boosting && (seconds += 1 / 60) < 30);
      return seconds;
    };
    expect(secondsOf('kestrel')).toBeCloseTo(5, 0);
    expect(secondsOf('f16')).toBeCloseTo(9, 0);
    expect(secondsOf('kaan')).toBeCloseTo(9, 0);
  });

  it('rolls right round while held and levels itself when released', () => {
    const banked = fly(0.7, { roll: 1 });
    expect(banked.attitude.bank).toBeLessThan(-1);
    let state = start;
    let upsideDown = false;
    for (let i = 0; i < 60 * 3; i++) {
      state = fly(1 / 60, { roll: 1 }, state);
      upsideDown ||= Math.abs(state.attitude.bank) > 2.8;
    }
    expect(upsideDown).toBe(true);
    expect(fly(4, {}, banked).attitude.bank).toBeCloseTo(0, 1);
  });

  describe('rudder', () => {
    it.each([1, -1])('swings the nose sideways with the wings nearly level and costs speed: %i', (rudder) => {
      const state = fly(2, { rudder });
      expect(-state.attitude.yaw * rudder).toBeGreaterThan(0.45);
      expect(-state.attitude.bank * rudder).toBeGreaterThan(0.1);
      expect(Math.abs(state.attitude.bank)).toBeLessThan(0.3);
      expect(state.speed).toBeLessThan(fly(2, {}).speed - 1);
      expect(fly(1, {}, state).swing).toBeCloseTo(0, 2);
    });

    it('works together with an aim point that goes along with it', () => {
      let state = start;
      let steepest = 0;
      let yaw = 0;
      for (let i = 0; i < 120; i++) {
        yaw -= state.swing / 60;
        state = fly(1 / 60, { rudder: 1, aim: { yaw, pitch: 0 } }, state);
        steepest = Math.max(steepest, Math.abs(state.attitude.bank));
      }
      expect(state.attitude.yaw).toBeLessThan(-0.45);
      expect(steepest).toBeLessThan(0.35);
    });
  });

  it('slows down with the airbrake', () => {
    expect(fly(2, { airbrake: true }).speed).toBeLessThan(fly(2, {}).speed - 12);
  });

  describe('flaps', () => {
    const slow: FlightState = { ...start, speed: 50 };

    it('take a moment to come down, then carry more and brake', () => {
      expect(fly(0.5, { flaps: true }, slow).flaps).toBeLessThan(0.5);
      const down = fly(1.5, { flaps: true }, slow);
      expect(down.flaps).toBe(1);
      expect(liftLimit(profile, down)).toBeGreaterThan(liftLimit(profile, { ...down, flaps: 0 }) * 1.3);
      expect(fly(8, { flaps: true }).speed).toBeLessThan(fly(8, {}).speed - 5);
      expect(fly(1.5, {}, down).flaps).toBe(0);
    });

    it('tighten a slow turn', () => {
      const turn = { steerX: 1, steerY: 1, throttle: 1 };
      expect(turnRate(fly(1.3, { ...turn, flaps: true }, slow), { ...turn, flaps: true })).toBeGreaterThan(
        turnRate(fly(1.3, turn, slow), turn) * 1.15,
      );
    });

    it('are pushed back up by fast air', () => {
      const down = fly(1.5, { flaps: true }, slow);
      expect(fly(1.5, { flaps: true }, { ...down, speed: 115 }).flaps).toBeLessThan(0.3);
    });
  });

  it('is deterministic, so inputs can be replayed', () => {
    expect(fly(3, { steerX: 0.4, steerY: 0.2 })).toEqual(fly(3, { steerX: 0.4, steerY: 0.2 }));
  });
});

describe('attitude math', () => {
  it('converts between attitude and direction', () => {
    const attitude = { yaw: 0.7, pitch: -0.3, bank: 0.9 };
    const heading = headingOf(forwardOf(attitude));
    expect(heading.yaw).toBeCloseTo(0.7);
    expect(heading.pitch).toBeCloseTo(-0.3);
    const nose = rotateByAttitude(attitude, vec3(0, 0, -1));
    const forward = forwardOf(attitude);
    expect(nose.x).toBeCloseTo(forward.x);
    expect(nose.y).toBeCloseTo(forward.y);
    expect(nose.z).toBeCloseTo(forward.z);
    const back = attitudeOf(forward, rotateByAttitude(attitude, vec3(0, 1, 0)));
    expect([back.yaw, back.pitch, back.bank]).toEqual([0.7, -0.3, 0.9].map((v) => expect.closeTo(v)));
  });

  it('blends through the top of a loop without a flick', () => {
    // Just before and just after the vertical, yaw and bank jump by half a turn.
    const before = { yaw: 0, pitch: 1.5, bank: 0 };
    const after = { yaw: Math.PI, pitch: 1.5, bank: Math.PI };
    const middle = forwardOf(lerpAttitude(before, after, 0.5));
    expect(middle.y).toBeGreaterThan(0.99);
  });
});

describe('airspace', () => {
  it('turns runaways back into the bay', () => {
    let state = FlightController.launch(vec3(0, 300, -AIRSPACE_RADIUS - 50), 0, 90);
    for (let i = 0; i < 60 * 12; i++) {
      state = controller.step(state, keepInAirspace(state, NEUTRAL_INPUT), 1 / 60);
    }
    expect(Math.abs(wrapAngle(state.attitude.yaw))).toBeGreaterThan(2);
    expect(Math.hypot(state.position.x, state.position.z)).toBeLessThan(AIRSPACE_RADIUS);
  });

  it.each([
    ['mouse', { aim: { yaw: 0, pitch: 0.6 } }],
    ['stick', { steerY: 0.35 }],
  ])('stops endless climbs: %s', (_how, input) => {
    let state = start;
    let highest = 0;
    for (let i = 0; i < 60 * 60; i++) {
      state = controller.step(state, keepInAirspace(state, { ...NEUTRAL_INPUT, ...input, throttle: 1 }), 1 / 60);
      highest = Math.max(highest, state.position.y);
    }
    expect(highest).toBeLessThan(CEILING + 200);
  });
});

describe('without levelling', () => {
  const manual = true;

  it.each([
    ['stick', { steerX: 1 }],
    ['A and D', { roll: 1 }],
  ])('keeps the bank it is left in: %s', (_how, input) => {
    const banked = fly(0.3, { ...input, manual, throttle: 1 });
    expect(Math.abs(banked.attitude.bank)).toBeGreaterThan(0.4);
    const settled = fly(0.5, { manual, throttle: 1 }, banked);
    const later = fly(4, { manual, throttle: 1 }, settled);
    expect(later.attitude.bank).toBeCloseTo(settled.attitude.bank, 1);
    // With levelling the wings are level by then.
    expect(Math.abs(fly(4, { throttle: 1 }, settled).attitude.bank)).toBeLessThan(0.05);
  });

  it('keeps the nose where it is left', () => {
    const climbing = fly(0.5, { manual, throttle: 1 }, FlightController.launch(vec3(0, 300, 0), 0, 90, 0.3));
    expect(fly(3, { manual, throttle: 1 }, climbing).attitude.pitch).toBeCloseTo(climbing.attitude.pitch, 1);
    expect(fly(3, { throttle: 1 }, climbing).attitude.pitch).toBeLessThan(climbing.attitude.pitch - 0.03);
  });

  it('rolls right round for as long as the stick is held', () => {
    let turned = 0;
    let state = start;
    for (let i = 0; i < 300; i++) {
      const next = fly(1 / 60, { steerX: 1, manual, throttle: 1 }, state);
      turned += wrapAngle(next.attitude.bank - state.attitude.bank);
      state = next;
    }
    expect(Math.abs(turned)).toBeGreaterThan(2 * Math.PI);
  });

  it.each([
    ['to the side', { yaw: -1.2, pitch: 0 }, 3.5],
    ['behind', { yaw: 2.9, pitch: 0 }, 6],
    ['above', { yaw: 0.3, pitch: 0.5 }, 3],
    ['below', { yaw: 0.2, pitch: -0.4 }, 3],
  ])('still brings the nose to the mouse and holds it there: %s', (_where, aim, seconds) => {
    let state = fly(seconds, { aim, manual, throttle: 1 });
    for (let i = 0; i < 180; i++) {
      state = fly(1 / 60, { aim, manual, throttle: 1 }, state);
      expect(offAim(state.attitude, aim)).toBeLessThan(0.04);
    }
  });

  it('leaves the wings as they are once the mouse is reached', () => {
    const aim = { yaw: -1.2, pitch: 0 };
    const settled = fly(4, { aim, manual, throttle: 1 });
    expect(Math.abs(settled.attitude.bank)).toBeGreaterThan(0.3);
    expect(fly(3, { aim, manual, throttle: 1 }, settled).attitude.bank).toBeCloseTo(settled.attitude.bank, 1);
    expect(Math.abs(fly(4, { aim, throttle: 1 }, settled).attitude.bank)).toBeLessThan(0.1);
  });
});

describe('sanitizeInput', () => {
  it('clamps and repairs what other machines send', () => {
    expect(
      sanitizeInput({ steerX: 99, steerY: Number.NaN, throttle: 'full', boost: 1, fire: true }),
    ).toEqual({ aim: null, steerX: 1, steerY: 0, throttle: 0, roll: 0, rudder: 0, airbrake: false, flaps: false, boost: false, fire: true, bomb: false, smoke: false, manual: false });
  });
  it('accepts an aim point only when it is complete', () => {
    expect(sanitizeInput({ aim: { yaw: 0.5, pitch: 9 } }).aim).toEqual({ yaw: 0.5, pitch: Math.PI / 2 });
    expect(sanitizeInput({ aim: { yaw: 0.5 } }).aim).toBeNull();
    expect(sanitizeInput({ aim: { yaw: Number.POSITIVE_INFINITY, pitch: 0 } }).aim).toBeNull();
  });
});

describe('the choice of aircraft', () => {
  /** Radians turned in five seconds of hard turning at full throttle. */
  const turned = (model: PlayerModel): number => {
    const own = new FlightController(AIRCRAFT_SPECS[model].flight);
    let state = start;
    let sum = 0;
    for (let i = 0; i < 300; i++) {
      const next = own.step(state, { ...NEUTRAL_INPUT, steerX: 1, steerY: 1, throttle: 1 }, 1 / 60);
      sum += Math.abs(wrapAngle(next.attitude.yaw - state.attitude.yaw));
      state = next;
    }
    return sum;
  };

  it('has a price: the KAAN is the fastest, but the F-16 rolls faster and is harder to hit', () => {
    const { kaan, f16 } = AIRCRAFT_SPECS;
    for (const model of PLAYER_MODELS.filter((m) => m !== 'kaan')) expect(kaan.flight.boostSpeed).toBeGreaterThan(AIRCRAFT_SPECS[model].flight.boostSpeed);
    expect(kaan.flight.rollRate).toBeLessThan(f16.flight.rollRate);
    expect(kaan.maxRockets).toBe(f16.maxRockets);
    expect(kaan.hull.x * kaan.hull.z).toBeGreaterThan(f16.hull.x * f16.hull.z * 1.5);
    expect(turned('f16')).toBeGreaterThan(turned('kaan'));
  });

  it('has a price: the Bf 109 runs away from a Spitfire, but turns wider than it and than the Swift, and carries little', () => {
    const { bf109, spitfire, swift, kestrel } = AIRCRAFT_SPECS;
    expect(bf109.flight.boostSpeed).toBeGreaterThan(spitfire.flight.boostSpeed);
    expect(bf109.flight.acceleration).toBeGreaterThan(spitfire.flight.acceleration);
    expect(bf109.gun.spread).toBeLessThan(spitfire.gun.spread);
    expect(turned('bf109')).toBeLessThan(turned('swift'));
    expect(bf109.flight.boostSpeed).toBeLessThan(swift.flight.boostSpeed);
    expect(bf109.maxHealth).toBeLessThan(kestrel.maxHealth);
  });

  it('has a price: the Spitfire turns best, but others are faster, tougher and carry more', () => {
    const { flight, maxHealth, maxAmmo, maxRockets } = AIRCRAFT_SPECS.spitfire;
    for (const model of PLAYER_MODELS.filter((m) => m !== 'spitfire')) {
      expect(turned('spitfire')).toBeGreaterThan(turned(model));
      expect(maxAmmo).toBeLessThan(AIRCRAFT_SPECS[model].maxAmmo);
      expect(maxRockets).toBeLessThanOrEqual(AIRCRAFT_SPECS[model].maxRockets);
    }
    expect(flight.boostSpeed).toBeLessThan(AIRCRAFT_SPECS.swift.flight.boostSpeed);
    expect(maxHealth).toBeLessThan(AIRCRAFT_SPECS.kestrel.maxHealth);
  });
});
