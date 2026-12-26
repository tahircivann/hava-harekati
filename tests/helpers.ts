import { Aircraft } from '../src/domain/aircraft/Aircraft';
import type { AircraftModel } from '../src/domain/aircraft/AircraftSpec';
import { FlightController } from '../src/domain/flight/FlightController';
import type { Faction } from '../src/domain/shared/Faction';
import type { Vec3 } from '../src/domain/shared/math';
import { WORLD_MAPS } from '../src/domain/world/maps';
import type { MapId } from '../src/domain/world/maps/WorldMap';
import { Terrain } from '../src/domain/world/Terrain';

/** Building the terrain takes a moment, so all tests in a file share one. */
export const terrain = new Terrain();
const terrains = new Map<MapId, Terrain>([['bay', terrain]]);

export const terrainOf = (map: MapId): Terrain => {
  const known = terrains.get(map) ?? new Terrain(WORLD_MAPS[map]);
  terrains.set(map, known);
  return known;
};

export const makeAircraft = (
  id: string,
  faction: Faction,
  position: Vec3,
  yaw = 0,
  model: AircraftModel = 'kestrel',
): Aircraft =>
  new Aircraft({ id, callsign: id, faction, model }, FlightController.launch(position, yaw, 80));
