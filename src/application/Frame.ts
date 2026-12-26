import type { Aircraft } from '../domain/aircraft/Aircraft';
import type { AircraftModel } from '../domain/aircraft/AircraftSpec';
import type { ProjectileSystem } from '../domain/combat/ProjectileSystem';
import { liftLimit } from '../domain/flight/FlightController';
import type { MissionStatus } from '../domain/mission/MissionManager';
import { predictBombImpact } from '../domain/shared/ballistics';
import type { Faction } from '../domain/shared/Faction';
import type { Attitude, Vec3 } from '../domain/shared/math';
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

export interface AircraftFrame extends Pose {
  readonly id: string;
  readonly callsign: string;
  readonly faction: Faction;
  readonly model: AircraftModel;
  readonly velocity: Vec3;
  readonly speed: number;
  /** Pull on the wings in g. */
  readonly load: number;
  readonly boosting: boolean;
  readonly alive: boolean;
  /** 0..1 */
  readonly health: number;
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
  readonly kind: 'bullet' | 'bomb';
  readonly ownerId: string;
  readonly position: Vec3;
  readonly velocity: Vec3;
}

export interface OwnFrame {
  readonly aircraft: AircraftFrame;
  readonly altitude: number;
  readonly throttle: number;
  readonly boostCharge: number;
  readonly flaps: number;
  readonly braking: boolean;
  readonly ammo: number;
  readonly maxAmmo: number;
  readonly bombs: number;
  readonly maxBombs: number;
  readonly shotSpeed: number;
  /** Where a bomb released now would land. Null without bombs. */
  readonly bombImpact: Vec3 | null;
  /** So slow that the wings hardly carry any more. */
  readonly stalling: boolean;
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
  const aircraft = [...world.aircraft].map((a) => describe(a, poseOf(a)));
  const ownAircraft = world.findAircraft(pilotId);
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
    own: ownAircraft && ownFrame ? describeOwn(world, ownAircraft, ownFrame) : null,
  };
};

const describe = (aircraft: Aircraft, pose: Pose): AircraftFrame => ({
  id: aircraft.id,
  callsign: aircraft.callsign,
  faction: aircraft.faction,
  model: aircraft.spec.model,
  position: pose.position,
  attitude: pose.attitude,
  velocity: aircraft.velocity,
  speed: aircraft.flight.speed,
  load: aircraft.flight.load,
  boosting: aircraft.flight.boosting,
  alive: aircraft.alive,
  health: aircraft.loadout.health / aircraft.spec.maxHealth,
});

const describeOwn = (world: WorldManager, aircraft: Aircraft, frame: AircraftFrame): OwnFrame => {
  const { loadout, flight, spec } = aircraft;
  const bombs = Math.floor(loadout.bombs);
  return {
    aircraft: frame,
    altitude: frame.position.y,
    throttle: flight.throttle,
    boostCharge: flight.boostCharge,
    flaps: flight.flaps,
    braking: flight.braking,
    ammo: loadout.ammo,
    maxAmmo: spec.maxAmmo,
    bombs,
    maxBombs: spec.maxBombs,
    shotSpeed: spec.gun.muzzleSpeed + flight.speed,
    bombImpact:
      bombs > 0
        ? predictBombImpact(frame.position, aircraft.velocity, (x, z) => world.terrain.heightAt(x, z))
        : null,
    stalling: liftLimit(spec.flight, flight) < STALL_WARNING,
    outsideAirspace: isOutsideAirspace(flight),
    overBase: world.isOverBase(frame.position),
  };
};
