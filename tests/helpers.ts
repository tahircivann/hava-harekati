import { Aircraft } from '../src/domain/aircraft/Aircraft';
import type { AircraftModel } from '../src/domain/aircraft/AircraftSpec';
import { FlightController } from '../src/domain/flight/FlightController';
import type { Faction } from '../src/domain/shared/Faction';
import type { Vec3 } from '../src/domain/shared/math';
import { Terrain } from '../src/domain/world/Terrain';

/** Building the terrain takes a moment, so all tests in a file share one. */
export const terrain = new Terrain();

export const makeAircraft = (
  id: string,
  faction: Faction,
  position: Vec3,
  yaw = 0,
  model: AircraftModel = 'kestrel',
): Aircraft =>
  new Aircraft({ id, callsign: id, faction, model }, FlightController.launch(position, yaw, 80));
