import type { Aircraft } from '../aircraft/Aircraft';
import { NEUTRAL_INPUT, type ControlInput } from '../flight/ControlInput';
import { interceptPoint, predictBombImpact } from '../shared/ballistics';
import {
  add,
  addScaled,
  clamp,
  distance,
  dot,
  forwardOf,
  headingOf,
  horizontalDistance,
  length,
  rotateByAttitude,
  subtract,
  vec3,
  wrapAngle,
  type Vec3,
} from '../shared/math';
import { between, type Random } from '../shared/random';
import type { WorldManager } from '../world/WorldManager';
import { levelTurn, wayAround } from './groundSense';

export type Behaviour = 'patrol' | 'pursue' | 'attack' | 'evade' | 'strike' | 'withdraw';
export type SkillLevel = 'rookie' | 'regular' | 'veteran';

interface Skill {
  /** Radians the aim wanders off the perfect lead. */
  readonly aimError: number;
  readonly burst: number;
  readonly pause: number;
  readonly sight: number;
  /** Chance to break away when hit. */
  readonly nerve: number;
  /** Chance to hide in smoke from a rocket. */
  readonly caution: number;
  /** Seconds between two rockets. Long, because one hit is the end. */
  readonly rocketPause: number;
}

const SKILLS: Readonly<Record<SkillLevel, Skill>> = {
  rookie: { aimError: 0.035, burst: 0.7, pause: 1.9, sight: 1100, nerve: 0.1, caution: 0.3, rocketPause: 24 },
  regular: { aimError: 0.024, burst: 1.0, pause: 1.4, sight: 1400, nerve: 0.2, caution: 0.55, rocketPause: 18 },
  veteran: { aimError: 0.014, burst: 1.4, pause: 0.9, sight: 1800, nerve: 0.35, caution: 0.8, rocketPause: 13 },
};

export interface PilotOrders {
  readonly skill: SkillLevel;
  /** Waypoints flown in a loop while there is nothing to fight. */
  readonly route: readonly Vec3[];
  /** Bombers: the group of structures to destroy. */
  readonly strikeGroup?: string;
}

interface PilotMind {
  readonly orders: PilotOrders;
  readonly phase: number;
  behaviour: Behaviour;
  time: number;
  waypoint: number;
  targetId: string | null;
  evadeUntil: number;
  evadeSide: number;
  burstClock: number;
  nextRocketAt: number;
  /** The side on which it is flying around a mountain, 1 or -1, or 0. */
  detourSide: number;
  /** When it will lay smoke, or null. */
  smokeAt: number | null;
  /** Bombers fly on after a pass before they turn back. */
  runningOut: boolean;
}

const ATTACK_RANGE = 620;
const ATTACK_CONE = 0.45;
const FIRE_CONE = 0.075;
const LOSE_RANGE = 2400;
const BREAK_OFF_RANGE = 130;
/** More than this many attackers at once stops being fun. */
const MAX_ATTACKERS = 2;
const WITHDRAWN_AT = 3300;
const WINGMAN_GAP = 75;
/** Seconds before a pilot fires the first rocket. */
const FIRST_ROCKET = 6;
/** Above this height pilots who break away dive. */
const LOW_FIGHT = 450;

/**
 * Flies every aircraft that has no human pilot. AI pilots only produce a ControlInput, so they are
 * bound by exactly the same flight model and weapons as players.
 */
export class EnemyAI {
  private readonly minds = new Map<string, PilotMind>();

  constructor(
    private readonly world: WorldManager,
    private readonly random: Random,
  ) {}

  assign(aircraftId: string, orders: PilotOrders): void {
    this.minds.set(aircraftId, {
      orders,
      phase: this.random() * 100,
      behaviour: orders.strikeGroup ? 'strike' : 'patrol',
      time: 0,
      waypoint: 0,
      targetId: null,
      evadeUntil: 0,
      evadeSide: 1,
      burstClock: 0,
      nextRocketAt: FIRST_ROCKET,
      detourSide: 0,
      smokeAt: null,
      runningOut: false,
    });
  }

  dismiss(aircraftId: string): void {
    this.minds.delete(aircraftId);
  }

  controls(aircraftId: string): boolean {
    return this.minds.has(aircraftId);
  }

  behaviourOf(aircraftId: string): Behaviour | null {
    return this.minds.get(aircraftId)?.behaviour ?? null;
  }

  /** True once a bomber without bombs has left the fight for good. */
  hasLeft(aircraft: Aircraft): boolean {
    return (
      this.minds.get(aircraft.id)?.behaviour === 'withdraw' &&
      Math.hypot(aircraft.position.x, aircraft.position.z) > WITHDRAWN_AT
    );
  }

  noticeHit(aircraftId: string): void {
    const mind = this.minds.get(aircraftId);
    if (!mind || mind.orders.strikeGroup || mind.behaviour === 'evade') return;
    if (this.random() < SKILLS[mind.orders.skill].nerve) this.breakAway(mind, 1.6, 2.8);
  }

  /** A rocket is on its way to this aircraft. */
  noticeRocket(aircraftId: string): void {
    const mind = this.minds.get(aircraftId);
    if (!mind || this.random() > SKILLS[mind.orders.skill].caution) return;
    mind.smokeAt = mind.time + between(this.random, 0.5, 1.6);
    if (!mind.orders.strikeGroup) this.breakAway(mind, 2, 3.2);
  }

  decide(self: Aircraft, dt: number): ControlInput {
    const mind = this.minds.get(self.id);
    if (!mind) throw new Error(`No AI pilot assigned to aircraft ${self.id}`);
    mind.time += dt;
    const input = mind.orders.strikeGroup
      ? this.flyBomber(self, mind, mind.orders.strikeGroup)
      : this.flyFighter(self, mind, dt);
    return this.avoidGround(self, mind, this.useSpecials(self, mind, input.fire ? input : this.keepApart(self, input)));
  }

  private useSpecials(self: Aircraft, mind: PilotMind, input: ControlInput): ControlInput {
    const smoke = mind.smokeAt !== null && mind.time >= mind.smokeAt;
    if (smoke) mind.smokeAt = null;
    if (!self.spec.rocket?.homing) return smoke ? { ...input, smoke } : input;
    const rocket = mind.time >= mind.nextRocketAt && self.lock !== null && self.lock.progress >= 1;
    if (rocket) mind.nextRocketAt = mind.time + SKILLS[mind.orders.skill].rocketPause;
    return { ...input, smoke, bomb: rocket };
  }

  private flyFighter(self: Aircraft, mind: PilotMind, dt: number): ControlInput {
    const target = this.selectTarget(self, mind);
    if (!target) {
      mind.behaviour = 'patrol';
      return this.followRoute(self, mind);
    }
    const range = distance(self.position, target.position);
    if (mind.behaviour === 'evade') {
      if (mind.time < mind.evadeUntil) return this.evade(self, mind);
      mind.behaviour = 'pursue';
    }
    if (range < BREAK_OFF_RANGE) {
      this.breakAway(mind, 1.2, 2.2);
      return this.evade(self, mind);
    }

    const offNose = angleBetween(self, target.position);
    const inPosition = range < ATTACK_RANGE && offNose < ATTACK_CONE;
    const mayAttack = mind.behaviour === 'attack' || this.attackersOn(target.id) < MAX_ATTACKERS;
    mind.behaviour = inPosition && mayAttack ? 'attack' : 'pursue';

    return mind.behaviour === 'attack'
      ? this.attack(self, target, mind, dt)
      : this.pursue(self, target, range);
  }

  private selectTarget(self: Aircraft, mind: PilotMind): Aircraft | null {
    const current = mind.targetId === null ? undefined : this.world.findAircraft(mind.targetId);
    // In a cloud they lose each other, and look for somebody else.
    if (current?.alive && !current.clouded && distance(current.position, self.position) < LOSE_RANGE) return current;
    const sight = SKILLS[mind.orders.skill].sight;
    const found = this.world.nearestHostile(self.position, self.faction, sight, this.world.overcast);
    mind.targetId = found?.id ?? null;
    return found;
  }

  private followRoute(self: Aircraft, mind: PilotMind): ControlInput {
    const { route } = mind.orders;
    const waypoint = route[mind.waypoint % route.length];
    if (!waypoint) return steer(self, addScaled(self.position, forwardOf(self.flight.attitude), 500));
    if (horizontalDistance(self.position, waypoint) < 220) mind.waypoint += 1;
    return { ...steer(self, waypoint), throttle: throttleTo(self, 0.6) };
  }

  private pursue(self: Aircraft, target: Aircraft, range: number): ControlInput {
    // Aim slightly ahead so the chase cuts the corner instead of trailing behind.
    const ahead = addScaled(target.position, target.velocity, clamp(range / 400, 0, 2));
    const aligned = angleBetween(self, ahead) < 0.5;
    return {
      ...steer(self, ahead),
      throttle: throttleTo(self, range > 350 || !aligned ? 1 : 0.6),
      boost: range > 800 && aligned,
    };
  }

  private attack(self: Aircraft, target: Aircraft, mind: PilotMind, dt: number): ControlInput {
    const skill = SKILLS[mind.orders.skill];
    const shotSpeed = self.spec.gun.muzzleSpeed + self.flight.speed;
    const lead = interceptPoint(self.position, shotSpeed, target.position, target.velocity);
    const aim = lead?.point ?? target.position;
    const range = distance(self.position, aim);
    // Wandering aim: misses look like near misses, not like dice rolls.
    const wander = skill.aimError * range;
    const t = mind.time + mind.phase;
    const offset = vec3(Math.sin(t * 1.3), Math.sin(t * 1.9 + 1), Math.cos(t * 1.1));
    const input = steer(self, addScaled(aim, offset, wander));

    mind.burstClock = (mind.burstClock + dt) % (skill.burst + skill.pause);
    const fire = !target.hidden && mind.burstClock < skill.burst && angleBetween(self, aim) < FIRE_CONE + skill.aimError;
    return { ...input, throttle: throttleTo(self, range > 250 ? 0.9 : 0.35), fire };
  }

  private breakAway(mind: PilotMind, minSeconds: number, maxSeconds: number): void {
    mind.behaviour = 'evade';
    mind.evadeUntil = mind.time + between(this.random, minSeconds, maxSeconds);
    mind.evadeSide = this.random() < 0.5 ? -1 : 1;
  }

  /** A hard break to one side: downhill from high up, which keeps speed and brings the fight back down. */
  private evade(self: Aircraft, mind: PilotMind): ControlInput {
    const { yaw } = self.flight.attitude;
    const weave = Math.sin((mind.time + mind.phase) * 2.2) * 0.35;
    const slope = self.position.y > LOW_FIGHT ? -0.4 : 0.15;
    return {
      ...NEUTRAL_INPUT,
      aim: { yaw: yaw - mind.evadeSide * 1.4, pitch: slope + weave },
      throttle: 1,
      boost: true,
    };
  }

  private flyBomber(self: Aircraft, mind: PilotMind, strikeGroup: string): ControlInput {
    const target = this.world
      .structuresIn(strikeGroup)
      .filter((s) => s.standing)
      .sort((a, b) => distance(a.position, self.position) - distance(b.position, self.position))[0];

    if (!target || self.loadout.bombs < 1 || mind.behaviour === 'withdraw') {
      mind.behaviour = 'withdraw';
      const out = Math.max(1, Math.hypot(self.position.x, self.position.z));
      const away = WITHDRAWN_AT + 600;
      const exit = vec3((self.position.x / out) * away, 320, (self.position.z / out) * away);
      return { ...steer(self, exit), throttle: 1 };
    }

    const range = horizontalDistance(self.position, target.position);
    if (range > 1000) mind.runningOut = false;
    else if (range < 160) mind.runningOut = true;

    const height = target.position.y + 190;
    const heading = mind.runningOut
      ? addScaled(self.position, forwardOf({ ...self.flight.attitude, pitch: 0 }), 600)
      : target.position;
    const impact = predictBombImpact(self.position, self.velocity, (x, z) => this.world.terrain.heightAt(x, z));
    const reach = Math.max(target.spec.hull.x, target.spec.hull.z) + 14;
    return {
      ...steer(self, { ...heading, y: height }),
      throttle: 1,
      bomb: horizontalDistance(impact, target.position) < reach,
    };
  }

  /** Edges away from wingmen, so squadrons that chase the same target do not merge into one. */
  private keepApart(self: Aircraft, input: ControlInput): ControlInput {
    const right = rotateByAttitude({ ...self.flight.attitude, bank: 0 }, vec3(1, 0, 0));
    let push = 0;
    for (const other of this.world.aircraft) {
      if (other === self || !other.alive || other.faction !== self.faction) continue;
      const gap = distance(other.position, self.position);
      if (gap > WINGMAN_GAP) continue;
      const side = dot(subtract(other.position, self.position), right);
      const otherIsRight = Math.abs(side) > 0.5 ? side > 0 : other.id > self.id;
      push += (otherIsRight ? -1 : 1) * (1 - gap / WINGMAN_GAP);
    }
    if (push === 0) return input;
    return input.aim
      ? { ...input, aim: { ...input.aim, yaw: input.aim.yaw - push * 0.3 } }
      : { ...input, steerX: clamp(input.steerX + push, -1, 1) };
  }

  private avoidGround(self: Aircraft, mind: PilotMind, planned: ControlInput): ControlInput {
    const { position, velocity } = self;
    const { terrain } = this.world;
    const input = planned.aim ? { ...planned, aim: levelTurn(self, planned.aim, terrain) } : planned;
    const heading = headingOf(velocity).yaw;
    const detour = wayAround(self, input.aim ?? { yaw: heading - input.steerX, pitch: 0 }, mind.detourSide, terrain);
    mind.detourSide = detour?.side ?? 0;
    if (detour) return { ...input, aim: { yaw: detour.yaw, pitch: detour.pitch }, boost: false };
    let pull = 0;
    for (const seconds of [0.6, 1.4, 2.4, 3.6]) {
      const ahead = add(position, vec3(velocity.x * seconds, velocity.y * seconds, velocity.z * seconds));
      const clearance = ahead.y - this.world.terrain.skylineAt(ahead.x, ahead.z, ahead.y);
      pull = Math.max(pull, clamp((60 - clearance) / 40, 0, 1));
    }
    if (pull === 0) return input;
    const { yaw } = headingOf(velocity);
    // The more urgent it is, the less it turns on the way up.
    const wanted = input.aim ?? { yaw: yaw - input.steerX, pitch: 0 };
    const aim = { yaw: yaw + wrapAngle(wanted.yaw - yaw) * (1 - pull), pitch: Math.max(wanted.pitch, pull * 0.7) };
    return { ...input, aim };
  }

  private attackersOn(targetId: string): number {
    let count = 0;
    for (const mind of this.minds.values()) {
      if (mind.behaviour === 'attack' && mind.targetId === targetId) count += 1;
    }
    return count;
  }
}

/** Points the nose at a place in the world. Never steeper than a pilot would like near the ground. */
const steer = (self: Aircraft, point: Vec3): ControlInput => {
  const { yaw, pitch } = headingOf(subtract(point, self.position));
  return { ...NEUTRAL_INPUT, aim: { yaw, pitch: clamp(pitch, -0.9, 0.9) } };
};

const throttleTo = (self: Aircraft, wanted: number): number =>
  clamp((wanted - self.flight.throttle) * 8, -1, 1);

const angleBetween = (self: Aircraft, point: Vec3): number => {
  const nose = forwardOf(self.flight.attitude);
  const to = subtract(point, self.position);
  const cosine = (nose.x * to.x + nose.y * to.y + nose.z * to.z) / Math.max(1e-6, length(to));
  return Math.acos(clamp(cosine, -1, 1));
};
