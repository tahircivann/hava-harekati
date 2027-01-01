import type { Aircraft, Lock } from '../domain/aircraft/Aircraft';
import type { AircraftModel } from '../domain/aircraft/AircraftSpec';
import type { ProjectileSystem } from '../domain/combat/ProjectileSystem';
import { liftLimit, RUDDER_TURN, flapRoom } from '../domain/flight/FlightController';
import type { MissionStatus } from '../domain/mission/MissionManager';
import { GUARD, type Faction } from '../domain/shared/Faction';
import { clamp, distance, forwardOf, type Attitude, type Vec3 } from '../domain/shared/math';
import { isOutsideAirspace } from '../domain/world/airspace';
import type { StructureKind } from '../domain/world/Structure';
import type { WorldManager } from '../domain/world/WorldManager';

/** In g. At 1 the wings can only just hold the aircraft up. */
const STALL_WARNING = 1.6;

/** Read-only picture of the battle. The only thing renderer, camera, HUD and sound ever see. */
export interface Frame {
  readonly aircraft: readonly AircraftFrame[];
  readonly structures: readonly StructureFrame[];
  readonly projectiles: readonly ProjectileFrame[];
  readonly mission: MissionStatus;
  /** The local pilot's aircraft, or null when spectating. */
  readonly own: OwnFrame | null;
}

export interface Pose {
  readonly position: Vec3;
  readonly attitude: Attitude;
}

/** Where the moving parts of the wings and tail are. */
export interface ControlSurfaces {
  /** 0 up .. 1 fully down */
  readonly flaps: number;
  /** -1 rolling left .. 1 rolling right */
  readonly ailerons: number;
  /** -1 pushing .. 1 pulling */
  readonly elevator: number;
  /** -1 left .. 1 right */
  readonly rudder: number;
}

export interface AircraftFrame extends Pose {
  readonly id: string;
  readonly callsign: string;
  readonly faction: Faction;
  readonly model: AircraftModel;
  readonly velocity: Vec3;
  readonly speed: number;
  /** Pull on the wings in g. */
  readonly load: number;
  readonly surfaces: ControlSurfaces;
  readonly boosting: boolean;
  readonly alive: boolean;
  /** 0..1 */
  readonly health: number;
  /** Lays a smoke screen. */
  readonly smoking: boolean;
  /** In smoke or in a cloud, where nobody can aim at it. */
  readonly hidden: boolean;
  /** In a battle or a storm: an enemy behind a mountain or a cloud, so the local pilot cannot see it. */
  readonly concealed: boolean;
  readonly rockets: number;
}

export interface StructureFrame {
  readonly id: string;
  readonly kind: StructureKind;
  readonly faction: Faction;
  readonly position: Vec3;
  readonly yaw: number;
  /** 0..1 */
  readonly health: number;
}

export interface ProjectileFrame {
  readonly kind: 'bullet' | 'bomb' | 'rocket';
  readonly ownerId: string;
  readonly targetId?: string | null;
  readonly homing?: boolean;
  readonly position: Vec3;
  readonly velocity: Vec3;
}

export interface OwnFrame {
  readonly aircraft: AircraftFrame;
  readonly altitude: number;
  readonly throttle: number;
  readonly boostCharge: number;
  /** Radians per second the rudder moves the nose to the right. */
  readonly swing: number;
  /** Too fast for the flaps to come down all the way. */
  readonly flapsHeldUp: boolean;
  readonly braking: boolean;
  readonly ammo: number;
  readonly maxAmmo: number;
  readonly rockets: number;
  readonly maxRockets: number;
  readonly smoke: number;
  readonly maxSmoke: number;
  /** What the rockets look at. */
  readonly lock: Lock | null;
  /** Distance of the nearest rocket that follows this aircraft. */
  readonly threat: number | null;
  readonly shotSpeed: number;
  /** Metres at which the gun can still be aimed well. */
  readonly gunRange: number;
  /** Its rockets follow a target. */
  readonly homing: boolean;
  /** Where a plain rocket fired now would hit, in missions with targets on the ground. */
  readonly rocketImpact: { readonly point: Vec3; readonly onTarget: boolean } | null;
  /** So slow that the wings hardly carry any more. */
  readonly stalling: boolean;
  /** 0..1, grows inside clouds. */
  readonly ice: number;
  readonly cover: 'none' | 'cloud' | 'betrayed';
  readonly outsideAirspace: boolean;
  readonly overBase: boolean;
}

/** `poseOf` supplies smoothed positions between two simulation steps. */
export const buildFrame = (
  world: WorldManager,
  projectiles: ProjectileSystem,
  mission: MissionStatus,
  pilotId: string,
  poseOf: (aircraft: Aircraft) => Pose,
): Frame => {
  const ownAircraft = world.findAircraft(pilotId);
  const watcher = (mission.kind === 'duel' || world.overcast) && ownAircraft?.alive ? ownAircraft : null;
  const aircraft = [...world.aircraft].map((a) => {
    const concealed = watcher !== null && a.faction !== watcher.faction && !world.canSee(watcher.position, a);
    return describe(a, poseOf(a), concealed);
  });
  const ownFrame = aircraft.find((a) => a.id === pilotId);
  return {
    aircraft,
    structures: [...world.structures].map((s) => ({
      id: s.id,
      kind: s.placement.kind,
      faction: s.faction,
      position: s.position,
      yaw: s.placement.yaw,
      health: s.health / s.spec.maxHealth,
    })),
    projectiles: projectiles.active,
    mission,
    own: ownAircraft && ownFrame ? describeOwn(world, projectiles, ownAircraft, ownFrame) : null,
  };
};

const describe = (aircraft: Aircraft, pose: Pose, concealed: boolean): AircraftFrame => ({
  id: aircraft.id,
  callsign: aircraft.callsign,
  faction: aircraft.faction,
  model: aircraft.spec.model,
  position: pose.position,
  attitude: pose.attitude,
  velocity: aircraft.velocity,
  speed: aircraft.flight.speed,
  load: aircraft.flight.load,
  surfaces: surfacesOf(aircraft),
  boosting: aircraft.flight.boosting,
  alive: aircraft.alive,
  health: aircraft.loadout.health / aircraft.spec.maxHealth,
  smoking: aircraft.loadout.smokeTime > 0,
  hidden: aircraft.hidden,
  concealed,
  rockets: Math.floor(aircraft.loadout.rockets),
});

const surfacesOf = ({ flight, spec }: Aircraft): ControlSurfaces => ({
  flaps: flight.flaps,
  ailerons: clamp(-flight.rollRate / spec.flight.rollRate, -1, 1),
  elevator: clamp((flight.load - 1) / (spec.flight.maxLoad - 1), -1, 1),
  rudder: clamp(flight.swing / RUDDER_TURN, -1, 1),
});

const describeOwn = (world: WorldManager, projectiles: ProjectileSystem, aircraft: Aircraft, frame: AircraftFrame): OwnFrame => {
  const { loadout, flight, spec } = aircraft;
  const threats = projectiles.active.filter(({ targetId }) => targetId === aircraft.id).map(({ position }) => distance(position, frame.position));
  return {
    aircraft: frame,
    altitude: frame.position.y,
    throttle: flight.throttle,
    boostCharge: flight.boostCharge,
    swing: flight.swing,
    flapsHeldUp: flapRoom(spec.flight, flight.speed) < 0.9,
    braking: flight.braking,
    ammo: loadout.ammo,
    maxAmmo: spec.maxAmmo,
    rockets: frame.rockets,
    maxRockets: spec.maxRockets,
    smoke: Math.floor(loadout.smoke),
    maxSmoke: spec.maxSmoke,
    lock: aircraft.lock,
    threat: threats.length > 0 ? Math.min(...threats) : null,
    shotSpeed: spec.gun.muzzleSpeed + flight.speed,
    gunRange: spec.gun.range,
    homing: spec.rocket?.homing ?? false,
    rocketImpact: describeImpact(world, aircraft, frame),
    stalling: liftLimit(spec.flight, flight) < STALL_WARNING,
    ice: aircraft.ice,
    cover: aircraft.clouded ? 'cloud' : aircraft.betrayed ? 'betrayed' : 'none',
    outsideAirspace: isOutsideAirspace(flight),
    overBase: world.isOverBase(frame.position),
  };
};

const describeImpact = (world: WorldManager, { spec, faction }: Aircraft, frame: AircraftFrame): OwnFrame['rocketImpact'] => {
  // In battles the only buildings belong to the base that everybody shares.
  if (faction !== GUARD || !spec.rocket || spec.rocket.homing || frame.rockets < 1) return null;
  if (![...world.structures].some((s) => s.standing && s.faction !== GUARD)) return null;
  const impact = world.rocketImpact(frame.position, forwardOf(frame.attitude), faction);
  return impact && { point: impact.point, onTarget: impact.target !== null };
};
