import { GUARD, RAIDERS } from '../shared/Faction';
import { vec3 } from '../shared/math';
import type { SiteName } from '../world/maps/WorldMap';
import type { StructureKind } from '../world/Structure';
import type { WorldManager } from '../world/WorldManager';
import type { MissionDefinition } from './MissionDefinition';

/**
 * Sets up all buildings and ships of a mission. Deterministic, ids included, so a remote player
 * who knows the mission can build the same map without being sent it.
 */
export const placeStructures = (definition: MissionDefinition, world: WorldManager): void => {
  const { runway, sites, anchorages } = world.terrain.map;
  const build = (site: SiteName, kind: StructureKind, group: string, faction: string, yaw = 0): void => {
    const place = sites[site];
    if (!place) return;
    const { x, z } = place;
    const position = vec3(x, world.terrain.surfaceAt(x, z), z);
    world.addStructure({ id: site, kind, faction, group, position, yaw });
  };

  const facingRunway = runway.yaw - Math.PI / 2;
  build('hangarWest', 'hangar', 'hangars', GUARD, facingRunway);
  build('hangarMid', 'hangar', 'hangars', GUARD, facingRunway);
  build('hangarEast', 'hangar', 'hangars', GUARD, facingRunway);
  build('tower', 'tower', 'tower', GUARD, facingRunway);

  for (const group of definition.raiderSites) {
    if (group === 'fuel') {
      for (const site of ['fuelNorth', 'fuelEast', 'fuelSouth', 'fuelWest'] as const) {
        build(site, 'fuelTank', 'fuel', RAIDERS);
      }
    } else if (group === 'flak') {
      for (const site of ['flakSouth', 'flakEast', 'flakWest'] as const) {
        build(site, 'flakGun', 'flak', RAIDERS);
      }
    } else if (group === 'radar') {
      build('radar', 'radar', 'radar', RAIDERS);
    } else {
      anchorages.forEach(({ x, z, yaw }, i) => {
        world.addStructure({
          id: `ship-${i + 1}`,
          kind: 'ship',
          faction: RAIDERS,
          group: 'ships',
          position: vec3(x, 0, z),
          yaw,
        });
      });
    }
  }
};
