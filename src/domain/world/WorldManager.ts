import type { Aircraft } from '../aircraft/Aircraft';
import { FlightController, type FlightState } from '../flight/FlightController';
import type { Faction } from '../shared/Faction';
import { addScaled, distance, forwardOf, horizontalDistance, vec3, type Vec3 } from '../shared/math';
import { Structure, type StructurePlacement } from './Structure';
import type { Terrain } from './Terrain';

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

  nearestHostile(from: Vec3, faction: Faction, range: number): Aircraft | null {
    let nearest: Aircraft | null = null;
    let nearestDistance = range;
    for (const candidate of this.aircraft) {
      if (!candidate.alive || candidate.faction === faction) continue;
      const d = distance(from, candidate.position);
      if (d < nearestDistance) {
        nearest = candidate;
        nearestDistance = d;
      }
    }
    return nearest;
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
    return {
      ...FlightController.launch({ ...position, y: this.runway.y + 38 }, yaw, 72),
      attitude: { yaw, pitch: 0.12, bank: 0 },
    };
  }

  /** Evenly spaced around the middle of the map, facing inwards. */
  arenaLaunch(slot: number, slots: number): FlightState {
    const angle = (slot / Math.max(1, slots)) * Math.PI * 2;
    const position = vec3(Math.sin(angle) * 1300, 420, Math.cos(angle) * 1300);
    return FlightController.launch(position, angle, 90);
  }
}
