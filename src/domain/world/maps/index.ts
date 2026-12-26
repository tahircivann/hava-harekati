import { BAY } from './bay';
import { ISTANBUL } from './istanbul';
import { WARSAW } from './warsaw';
import type { MapId, WorldMap } from './WorldMap';

export const WORLD_MAPS: Readonly<Record<MapId, WorldMap>> = { bay: BAY, istanbul: ISTANBUL, warsaw: WARSAW };
