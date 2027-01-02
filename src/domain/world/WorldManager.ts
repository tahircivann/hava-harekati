import type { Aircraft } from '../aircraft/Aircraft';
import { FlightController, type FlightState } from '../flight/FlightController';
import type { Faction } from '../shared/Faction';
import { addScaled, distance, forwardOf, horizontalDistance, lerpVec, vec3, ZERO, type Vec3 } from '../shared/math';
import { Structure, type StructurePlacement } from './Structure';
import type { Terrain } from './Terrain';
import { cloudBetween, isInCloud, SIGHT_IN_CLOUD } from './weather';

const SAFE_PLACES = 8;
const SIGHT_STEP = 25;
/** A rocket that hits the ground this close (m) to a building still damages it. */
export const ROCKET_SPLASH = 12;
/** Rockets burn out not far beyond this. */
const ROCKET_REACH = 1400;
/** Where new aircraft appear in a battle, in metres: height, free way ahead, and free room around. */
const START_HEIGHT = 420;
const START_RUN = 700;
const START_ROOM = 70;
/** Among mountains this height is good enough. */
const GOOD_START = 560;
export const SERVICE_RADIUS = 380;
export const SERVICE_HEIGHT = 130;

/** Owns everything that exists on the map and answers questions about where things are. */
export class WorldManager {
  /** Middle of the runway. */
  readonly runway: Vec3;
  private readonly aircraftById = new Map<string, Aircraft>();
  private readonly structuresById = new Map<string, Structure>();
  private readonly starts = new Map<number, FlightState>();

  constructor(
    readonly terrain: Terrain,
    /** A closed layer of cloud, as in a storm. */
    readonly overcast = false,
  ) {
    const { x, z, height } = terrain.map.runway;
    this.runway = vec3(x, height, z);
  }

  get aircraft(): Iterable<Aircraft> {
    return this.aircraftById.values();
  }
  get structures(): Iterable<Structure> {
    return this.structuresById.values();
  }

  findAircraft(id: string): Aircraft | undefined {
    return this.aircraftById.get(id);
  }
  findStructure(id: string): Structure | undefined {
    return this.structuresById.get(id);
  }

  /** Side of an aircraft or structure. */
  factionOf(id: string): Faction | undefined {
    return (this.findAircraft(id) ?? this.findStructure(id))?.faction;
  }

  addAircraft(aircraft: Aircraft): void {
    this.aircraftById.set(aircraft.id, aircraft);
  }
  removeAircraft(id: string): void {
    this.aircraftById.delete(id);
  }
  addStructure(placement: StructurePlacement): Structure {
    const structure = new Structure(placement);
    this.structuresById.set(structure.id, structure);
    return structure;
  }
  structuresIn(group: string): Structure[] {
    return [...this.structures].filter((s) => s.placement.group === group);
  }

  /** Who flies through the clouds, and how much ice that brings. */
  stepWeather(dt: number): void {
    if (!this.overcast) return;
    for (const aircraft of this.aircraft) aircraft.weather(isInCloud(aircraft.position), dt);
  }

  /** `inSight` leaves out aircraft that hide in smoke or clouds. */
  nearestHostile(from: Vec3, faction: Faction, range: number, inSight = false): Aircraft | null {
    let nearest: Aircraft | null = null;
    let nearestDistance = range;
    for (const candidate of this.aircraft) {
      if (!candidate.alive || candidate.faction === faction || (inSight && candidate.hidden)) continue;
      const d = distance(from, candidate.position);
      if (d < nearestDistance) {
        nearest = candidate;
        nearestDistance = d;
      }
    }
    return nearest;
  }

  /** Where a rocket fired straight ahead would hit the ground, and the hostile structure it would damage there. */
  rocketImpact(from: Vec3, direction: Vec3, faction: Faction): { readonly point: Vec3; readonly target: Structure | null } | null {
    const targets = [...this.structures].filter((s) => s.standing && s.faction !== faction);
    for (let along = 0; along < ROCKET_REACH; along += 10) {
      const point = addScaled(from, direction, along);
      const grounded = point.y <= this.terrain.surfaceAt(point.x, point.z);
      const target = targets.find((s) => (grounded ? s.gapTo(point) < ROCKET_SPLASH : s.contains(point)));
      if (target || grounded) return { point, target: target ?? null };
    }
    return null;
  }

  /** No hill and no cloud in between. Aircraft full of ice cannot hide in the cloud. */
  canSee(from: Vec3, target: Aircraft): boolean {
    if (this.overcast && !target.betrayed && cloudBetween(from, target.position) > SIGHT_IN_CLOUD) return false;
    return this.hasClearView(from, target.position);
  }

  /** No hill between two places. The last metres do not count, because buildings stand on the ground. */
  hasClearView(from: Vec3, to: Vec3): boolean {
    const range = distance(from, to);
    for (let along = SIGHT_STEP; along < range - SIGHT_STEP; along += SIGHT_STEP) {
      const { x, y, z } = lerpVec(from, to, along / range);
      if (y < this.terrain.heightAt(x, z)) return false;
    }
    return true;
  }

  /** Low over the runway: where aircraft are serviced and missions end. */
  isOverBase(position: Vec3): boolean {
    return (
      horizontalDistance(position, this.runway) < SERVICE_RADIUS &&
      position.y - this.runway.y < SERVICE_HEIGHT
    );
  }

  /** Climbing out above the runway. `slot` staggers pilots who launch together. */
  runwayLaunch(slot: number): FlightState {
    const { yaw } = this.terrain.map.runway;
    const along = forwardOf({ yaw, pitch: 0, bank: 0 });
    const side = vec3(-along.z, 0, along.x);
    const offset = (slot % 2 === 0 ? 1 : -1) * Math.ceil(slot / 2) * 28;
    const position = addScaled(addScaled(this.runway, along, -200 - slot * 14), side, offset);
    return FlightController.launch({ ...position, y: this.runway.y + 38 }, yaw, 72, 0.12);
  }

  /** The place on that circle where the nearest hostile is farthest away, so nobody can wait there for a new aircraft. */
  safeArenaLaunch(faction: Faction): FlightState {
    const places = Array.from({ length: SAFE_PLACES }, (_, i) => {
      const start = this.arenaLaunch((i / SAFE_PLACES) * Math.PI * 2);
      const hostile = this.nearestHostile(start.position, faction, Infinity);
      return { start, gap: hostile ? distance(start.position, hostile.position) : 0 };
    });
    return places.reduce((best, place) => (place.gap > best.gap ? place : best)).start;
  }

  /** On a circle around the middle of the map, facing inwards. Among high mountains in the nearest valley instead. */
  arenaLaunch(angle: number): FlightState {
    const known = this.starts.get(angle);
    if (known) return known;
    const start = this.findStart(angle);
    this.starts.set(angle, start);
    return start;
  }

  private findStart(angle: number): FlightState {
    let best = { height: Infinity, position: ZERO, yaw: 0 };
    // First only a little aside, so that friends do not start on top of each other. Farther only if there is a mountain in the way.
    for (const aside of [0, 0.03, -0.03, 0.25, -0.25, 0.4, -0.4]) {
      if (Math.abs(aside) > 0.03 && best.height < GOOD_START) break;
      for (const radius of [1300, 1450, 1600, 1750, 1900, 2050]) {
        const [x, z] = [Math.sin(angle + aside) * radius, Math.cos(angle + aside) * radius];
        for (const turn of [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.2, -1.2]) {
          const yaw = angle + aside + turn;
          const height = this.heightToClear(x, z, yaw);
          if (height < best.height) best = { height, position: vec3(x, Math.max(START_HEIGHT, height), z), yaw };
          if (height <= START_HEIGHT) return FlightController.launch(best.position, best.yaw, 90);
        }
      }
    }
    return FlightController.launch(best.position, best.yaw, 90);
  }

  /** How high one has to be to fly straight on for a while without touching anything. */
  private heightToClear(x: number, z: number, yaw: number): number {
    let highest = 0;
    for (let ahead = -START_ROOM; ahead <= START_RUN; ahead += SIGHT_STEP) {
      // Room for the wings and for a first turn.
      for (const side of [-START_ROOM, 0, START_ROOM]) {
        const px = x - Math.sin(yaw) * ahead + Math.cos(yaw) * side;
        const pz = z - Math.cos(yaw) * ahead - Math.sin(yaw) * side;
        highest = Math.max(highest, this.terrain.skylineAt(px, pz, START_HEIGHT + START_ROOM));
      }
    }
    return highest + START_ROOM;
  }
}
