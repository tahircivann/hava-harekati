import type { Aircraft } from '../aircraft/Aircraft';
import { FlightController, type FlightState } from '../flight/FlightController';
import type { Faction } from '../shared/Faction';
import { addScaled, distance, forwardOf, horizontalDistance, lerpVec, vec3, type Vec3 } from '../shared/math';
import { Structure, type StructurePlacement } from './Structure';
import type { Terrain } from './Terrain';

const SAFE_PLACES = 8;
const SIGHT_STEP = 25;
/** A rocket that hits the ground this close (m) to a building still damages it. */
export const ROCKET_SPLASH = 12;
/** Rockets burn out not far beyond this. */
const ROCKET_REACH = 1400;
export const SERVICE_RADIUS = 380;
export const SERVICE_HEIGHT = 130;

/** Owns everything that exists on the map and answers questions about where things are. */
export class WorldManager {
  /** Middle of the runway. */
  readonly runway: Vec3;
  private readonly aircraftById = new Map<string, Aircraft>();
  private readonly structuresById = new Map<string, Structure>();

  constructor(readonly terrain: Terrain) {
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

  /** `inSight` leaves out aircraft that hide in smoke. */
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

  /** On a circle around the middle of the map, facing inwards. */
  arenaLaunch(angle: number): FlightState {
    const position = vec3(Math.sin(angle) * 1300, 420, Math.cos(angle) * 1300);
    return FlightController.launch(position, angle, 90);
  }
}
