import type { Noise } from '../noise';
import type { District } from '../city';
import type { Landmark } from '../landmarks';
import type { BalloonFlock } from '../balloons';
import type { SpireField } from '../spires';

export const MAP_IDS = ['bay', 'istanbul', 'warsaw', 'kackar', 'kapadokya'] as const;
export type MapId = (typeof MAP_IDS)[number];

/** All maps are squares of this size, in metres, around the origin. North is -z, east is +x. */
export const MAP_SIZE = 8000;
export const SEA_FLOOR = -46;

export interface Site {
  readonly x: number;
  readonly z: number;
}

export interface Runway extends Site {
  readonly yaw: number;
  readonly height: number;
  readonly halfLength: number;
  readonly halfWidth: number;
}

/** Places where missions put buildings. A map without raider installations leaves theirs out. */
export type BaseSite = 'hangarWest' | 'hangarMid' | 'hangarEast' | 'tower';
export type RaiderSite =
  | 'fuelNorth'
  | 'fuelEast'
  | 'fuelSouth'
  | 'fuelWest'
  | 'radar'
  | 'flakSouth'
  | 'flakEast'
  | 'flakWest';
export type SiteName = BaseSite | RaiderSite;

export interface Anchorage extends Site {
  readonly yaw: number;
}

export interface WorldMap {
  readonly id: MapId;
  readonly name: string;
  readonly runway: Runway;
  /** The ground is levelled here. */
  readonly sites: Readonly<Record<BaseSite, Site> & Partial<Record<RaiderSite, Site>>>;
  /** Open water where raider ships can anchor. */
  readonly anchorages: readonly Anchorage[];
  /** Natural height of the ground, before the runway and the sites are levelled. */
  readonly createRelief: (noise: Noise) => (x: number, z: number) => number;
  /** Above this height only rock is left. */
  readonly treeLine?: number;
  /** Snow lies from about this height on. Maps without it have none. */
  readonly snowLine?: number;
  /** Pale volcanic rock in coloured layers with little green, instead of grass and grey rock. */
  readonly tuff?: boolean;
  /** Rock towers, each of them solid. */
  readonly spires?: readonly SpireField[];
  readonly balloons?: readonly BalloonFlock[];
  readonly districts: readonly District[];
  readonly landmarks: readonly Landmark[];
}

/** Hangars and tower in the usual arrangement around a runway. */
export const airfieldAround = ({ x, z, yaw }: Runway): Record<BaseSite, Site> => {
  const at = (along: number, side: number): Site => ({
    x: x - Math.sin(yaw) * along + Math.cos(yaw) * side,
    z: z - Math.cos(yaw) * along - Math.sin(yaw) * side,
  });
  return { hangarWest: at(-75, -140), hangarMid: at(35, -140), hangarEast: at(145, -140), tower: at(100, 95) };
};
