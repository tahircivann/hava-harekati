import type { Aircraft } from '../aircraft/Aircraft';
import { approach, clamp, forwardOf, headingOf, wrapAngle } from '../shared/math';
import type { Terrain } from '../world/Terrain';

export interface Course {
  readonly yaw: number;
  readonly pitch: number;
}

/** Seconds a pilot looks ahead, and the steps of that. */
const FORESIGHT = 6;
const STEP = 0.3;
/** Metres a pilot wants to keep from the ground. */
const MARGIN = 45;
/** Seconds until the wings are banked for a turn. */
const ROLL_IN = 0.45;
/** Part of the possible load a pilot counts on. */
const EFFORT = 0.7;
const GRAVITY = 9.81;
/** Ground that reaches up to this far below the aircraft is not something to simply fly over. */
const WALL = 130;
/** Radians per second the nose rises, and the steepest climb to rely on. */
const PITCH_RATE = 0.4;
const ASIDE = [0, 0.3, 0.6, 0.95, 1.35, 1.75] as const;
/** Below this height nobody turns around by rolling over and diving. */
const ROOM_TO_DIVE = 600;
/** Steepest dive to turn in. Before anything else the nose has to come up. */
const STEEP_DIVE = -0.75;
const WIDEST_TURN = 1.75;
const CLIMBS = [0, 0.35, 0.7] as const;

interface Outlook {
  /** Least height above the ground on the way. */
  readonly clearance: number;
  /** Seconds until the ground is closer than the margin. */
  readonly safeFor: number;
  /** There is ground on the way that is about as high as the aircraft is now. */
  readonly wall: boolean;
}

/** Close to the ground, whoever wants to go back turns level instead of pulling through. */
export const levelTurn = (self: Aircraft, wanted: Course, terrain: Terrain): Course => {
  const { x, y, z } = self.position;
  const { yaw, pitch } = headingOf(self.velocity);
  const height = y - terrain.skylineAt(x, z, y);
  if (height > ROOM_TO_DIVE) return wanted;
  if (pitch < STEEP_DIVE) return { yaw, pitch: 0.3 };
  const aside = wrapAngle(wanted.yaw - yaw);
  return Math.abs(aside) <= WIDEST_TURN ? wanted : { yaw: yaw + Math.sign(aside) * WIDEST_TURN, pitch: Math.max(wanted.pitch, -0.1) };
};

/** Roughly where the aircraft gets when it is flown towards `course`. */
const lookAlong = (self: Aircraft, course: Course, terrain: Terrain): Outlook => {
  const { maxLoad, cornerSpeed } = self.spec.flight;
  const speed = Math.max(40, self.flight.speed);
  const load = Math.max(1.2, maxLoad * EFFORT * Math.min(1, (speed / cornerSpeed) ** 2));
  const turnRate = (GRAVITY * Math.sqrt(load * load - 1)) / speed;
  let { yaw, pitch } = headingOf(self.velocity);
  let { x, y, z } = self.position;
  let clearance = Infinity;
  let safeFor = FORESIGHT;
  let wall = false;
  for (let t = STEP; t <= FORESIGHT; t += STEP) {
    if (t > ROLL_IN) yaw += clamp(wrapAngle(course.yaw - yaw), -turnRate * STEP, turnRate * STEP);
    pitch = approach(pitch, course.pitch, PITCH_RATE * STEP);
    const way = forwardOf({ yaw, pitch, bank: 0 });
    x += way.x * speed * STEP;
    y += way.y * speed * STEP;
    z += way.z * speed * STEP;
    const ground = terrain.skylineAt(x, z, y);
    const room = y - ground;
    if (room < MARGIN) {
      safeFor = Math.min(safeFor, t);
      wall ||= ground > self.position.y - WALL;
    }
    clearance = Math.min(clearance, room);
  }
  return { clearance, safeFor, wall };
};

/**
 * Among mountains it is not enough to pull up. Returns the way around a wall that is closest to
 * where the pilot wants to go, or null if there is no wall on the way. `side` is the side the pilot
 * has already chosen, so that the choice does not flip back and forth.
 */
export const wayAround = (self: Aircraft, wanted: Course, side: number, terrain: Terrain): (Course & { readonly side: number }) | null => {
  if (!lookAlong(self, wanted, terrain).wall) return null;
  const { yaw } = headingOf(self.velocity);
  // Seen from where the aircraft flies now, because that decides what it can still reach.
  const goal = wrapAngle(wanted.yaw - yaw);
  let best: { course: Course; side: number; worth: number } | null = null;
  for (const aside of ASIDE) {
    for (const way of aside === 0 ? [side || 1] : [1, -1]) {
      for (const climb of CLIMBS) {
        const course = { yaw: yaw + aside * way, pitch: Math.max(climb, Math.min(wanted.pitch, 0.7)) };
        const { clearance, safeFor } = lookAlong(self, course, terrain);
        const detour = Math.abs(wrapAngle(goal - aside * way));
        // First of all survive, then get closer to the goal.
        const worth = safeFor * 4 + clamp(clearance, -200, MARGIN) / 20 - detour - climb * 0.6 + (aside > 0 && way === side ? 0.5 : 0);
        if (!best || worth > best.worth) best = { course, side: aside > 0 ? way : side, worth };
      }
    }
  }
  return best && { ...best.course, side: best.side };
};
