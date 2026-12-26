import type { ControlInput } from '../flight/ControlInput';
import type { FlightState } from '../flight/FlightController';
import { clamp, headingOf, subtract, ZERO } from '../shared/math';

export const AIRSPACE_RADIUS = 3700;
export const CEILING = 1400;

export const isOutsideAirspace = (state: FlightState): boolean =>
  Math.hypot(state.position.x, state.position.z) > AIRSPACE_RADIUS;

/** Turns aircraft that leave the map back towards the bay and stops them climbing forever. */
export const keepInAirspace = (state: FlightState, input: ControlInput): ControlInput => {
  let guided = input;
  if (isOutsideAirspace(state)) {
    const { yaw } = headingOf(subtract(ZERO, state.position));
    guided = { ...guided, roll: 0, aim: { yaw, pitch: clamp(input.aim?.pitch ?? 0, -0.3, 0.3) } };
  }
  if (state.position.y > CEILING) {
    const excess = (state.position.y - CEILING) / 60;
    guided = guided.aim
      ? { ...guided, aim: { ...guided.aim, pitch: Math.min(guided.aim.pitch, -excess / 3) } }
      : { ...guided, steerY: Math.min(guided.steerY, clamp(-state.attitude.pitch * 3 - excess, -1, 1)) };
  }
  return guided;
};
