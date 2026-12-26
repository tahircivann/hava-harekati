import { describe, expect, it } from 'vitest';
import { AIRCRAFT_SPECS } from '../src/domain/aircraft/AircraftSpec';
import { NEUTRAL_INPUT, sanitizeInput, type ControlInput } from '../src/domain/flight/ControlInput';
import { FlightController, MAX_PITCH, type FlightState } from '../src/domain/flight/FlightController';
import { forwardOf, headingOf, rotateByAttitude, vec3, wrapAngle } from '../src/domain/shared/math';
import { AIRSPACE_RADIUS, CEILING, keepInAirspace } from '../src/domain/world/airspace';

const profile = AIRCRAFT_SPECS.kestrel.flight;
const controller = new FlightController(profile);
const start = FlightController.launch(vec3(0, 300, 0), 0, 80);

const fly = (seconds: number, input: Partial<ControlInput>, from: FlightState = start): FlightState => {
  let state = from;
  for (let i = 0; i < seconds * 60; i++) state = controller.step(state, { ...NEUTRAL_INPUT, ...input }, 1 / 60);
  return state;
};

describe('FlightController', () => {
  it('flies straight ahead along -Z without input', () => {
    const state = fly(2, {});
    expect(state.position.z).toBeLessThan(-140);
    expect(state.position.x).toBeCloseTo(0);
    expect(state.position.y).toBeCloseTo(300);
  });

  it('turns right and drops the right wing when steering right', () => {
    const state = fly(1, { steerX: 1 });
    expect(state.position.x).toBeGreaterThan(5);
    expect(state.attitude.yaw).toBeLessThan(-0.25);
    expect(state.attitude.bank).toBeLessThan(-0.5);
  });

  it('has weight: a tap barely moves it, and the turn follows the bank', () => {
    const tap = fly(1.5, {}, fly(0.1, { steerX: 1, steerY: 1 }));
    expect(Math.abs(tap.attitude.yaw)).toBeLessThan(0.08);
    expect(tap.attitude.pitch).toBeLessThan(0.1);
    const early = fly(0.25, { steerX: 1 });
    expect(Math.abs(early.attitude.bank)).toBeGreaterThan(Math.abs(early.attitude.yaw) * 5);
  });

  it('holds a gentle turn with a little stick, without swinging past the bank', () => {
    let steepest = 0;
    let state = start;
    for (let i = 0; i < 60 * 4; i++) {
      state = controller.step(state, { ...NEUTRAL_INPUT, steerX: 0.3 }, 1 / 60);
      steepest = Math.max(steepest, Math.abs(state.attitude.bank));
    }
    expect(steepest).toBeLessThan(Math.abs(state.attitude.bank) * 1.06);
    expect(Math.abs(state.yawRate)).toBeLessThan(profile.turnRate * 0.5);
  });

  it('loses speed in a hard turn', () => {
    expect(fly(4, { steerX: 1 }).speed).toBeLessThan(fly(4, {}).speed - 5);
  });

  it('levels the wings again after a turn', () => {
    expect(fly(3, {}, fly(1, { steerX: 1 })).attitude.bank).toBeCloseTo(0, 2);
  });

  it('trades speed for height and back', () => {
    const level = fly(4, {});
    expect(fly(3, { steerY: 1 }).speed).toBeLessThan(level.speed - 5);
    expect(fly(3, { steerY: -1 }).speed).toBeGreaterThan(level.speed + 5);
  });

  it('never pitches past the limit or leaves the speed envelope', () => {
    const climb = fly(12, { steerY: 1, throttle: -1 });
    expect(climb.attitude.pitch).toBeLessThanOrEqual(MAX_PITCH);
    expect(climb.speed).toBeGreaterThanOrEqual(profile.minSpeed * 0.8);
  });

  it('boosts until the charge is gone, then needs to recharge', () => {
    const boosted = fly(3, { boost: true });
    expect(boosted.speed).toBeGreaterThan(profile.maxSpeed);
    // Held down, it relights in short pulses but cannot stay on.
    const held = fly(20, { boost: true });
    expect(held.boostCharge).toBeLessThan(0.4);
    expect(fly(10, {}, held).boostCharge).toBe(1);
  });

  it('rolls right round while held, turns with the wings, and levels itself when released', () => {
    const banked = fly(0.7, { roll: 1 });
    expect(banked.attitude.bank).toBeLessThan(-1);
    let state = start;
    let upsideDown = false;
    for (let i = 0; i < 60 * 3; i++) {
      state = controller.step(state, { ...NEUTRAL_INPUT, roll: 1 }, 1 / 60);
      upsideDown ||= Math.abs(state.attitude.bank) > 2.8;
    }
    expect(upsideDown).toBe(true);
    expect(fly(4, {}, banked).attitude.bank).toBeCloseTo(0, 1);
    expect(fly(4, {}, banked).attitude.yaw).toBeLessThan(-0.05);
  });

  it('swings the nose with the rudder while the wings stay level', () => {
    const state = fly(1, { rudder: 1 });
    expect(state.attitude.yaw).toBeLessThan(-0.08);
    expect(state.attitude.bank).toBeCloseTo(0);
  });

  it('slows down with the airbrake and turns tighter with flaps', () => {
    expect(fly(2, { airbrake: true }).speed).toBeLessThan(fly(2, {}).speed - 20);
    const clean = fly(3, { steerX: 1, throttle: 1 });
    const flaps = fly(3, { steerX: 1, throttle: 1, flaps: true });
    expect(flaps.speed).toBeLessThan(clean.speed);
    expect(Math.abs(flaps.yawRate)).toBeGreaterThan(Math.abs(clean.yawRate) * 1.15);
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

  it('stops endless climbs', () => {
    let state = start;
    for (let i = 0; i < 60 * 40; i++) {
      state = controller.step(state, keepInAirspace(state, { ...NEUTRAL_INPUT, steerY: 1 }), 1 / 60);
    }
    expect(state.position.y).toBeLessThan(CEILING + 200);
  });
});

describe('sanitizeInput', () => {
  it('clamps and repairs what other machines send', () => {
    expect(
      sanitizeInput({ steerX: 99, steerY: Number.NaN, throttle: 'full', boost: 1, fire: true }),
    ).toEqual({ steerX: 1, steerY: 0, throttle: 0, roll: 0, rudder: 0, airbrake: false, flaps: false, boost: false, fire: true, bomb: false });
  });
});
