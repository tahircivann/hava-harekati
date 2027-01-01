import type { AircraftModel, PlayerModel } from '../aircraft/AircraftSpec';
import type { SkillLevel } from '../enemy/EnemyAI';
import type { Faction } from '../shared/Faction';
import type { Vec3 } from '../shared/math';
import type { Ladder } from './ladder';
import type { BotPlan } from './teams';
import type { MapId } from '../world/maps/WorldMap';

/** A storm is a day of its own: dark below the clouds and bright above them. */
export const TIMES_OF_DAY = ['dawn', 'noon', 'dusk', 'night', 'storm'] as const;
export type TimeOfDay = (typeof TIMES_OF_DAY)[number];
/** Which raider installations exist in a mission. */
export type RaiderGroup = 'fuel' | 'radar' | 'flak' | 'ships';

export interface SquadronOrder {
  /** Objectives refer to aircraft by group. */
  readonly group: string;
  readonly model: AircraftModel;
  readonly count: number;
  /** Additional aircraft for every human pilot beyond the first. */
  readonly extraPerPilot: number;
  readonly skill: SkillLevel;
  readonly start: Vec3;
  readonly route: readonly Vec3[];
  readonly strikeGroup?: string;
  /** Raiders unless stated otherwise. */
  readonly faction?: Faction;
}

/** AI pilot who takes part in a dogfight or team battle like a player: with a name, a score and new aircraft. */
export interface Rival {
  readonly callsign: string;
  readonly model: PlayerModel;
  readonly skill: SkillLevel;
}

export interface Wave {
  /** Seconds after the previous wave. */
  readonly delay: number;
  readonly squadrons: readonly SquadronOrder[];
}

export type Objective =
  | {
      readonly kind: 'eliminate';
      readonly label: string;
      readonly group: string;
      readonly squadrons: readonly SquadronOrder[];
    }
  | {
      readonly kind: 'destroy';
      readonly label: string;
      readonly group: RaiderGroup;
      readonly reinforcements?: readonly SquadronOrder[];
    }
  | {
      readonly kind: 'defend';
      readonly label: string;
      /** Structures that must survive. */
      readonly protect: string;
      readonly minimumStanding: number;
      /** Aircraft group that has to be stopped. */
      readonly group: string;
      readonly waves: readonly Wave[];
    }
  | { readonly kind: 'returnToBase'; readonly label: string }
  /** Ends at this many points, or after this time with the best score. */
  | { readonly kind: 'duel'; readonly label: string; readonly points: number; readonly seconds: number };

export interface MissionDefinition {
  readonly id: string;
  readonly title: string;
  readonly briefing: string;
  readonly map: MapId;
  readonly timeOfDay: TimeOfDay;
  /** 'coop': pilots share a side. 'versus': every pilot for themselves. 'teams': two teams. */
  readonly mode: 'coop' | 'versus' | 'teams';
  /** Aircraft in reserve, shared by all pilots. Null means unlimited. */
  readonly spares: number | null;
  readonly raiderSites: readonly RaiderGroup[];
  /** Aircraft in the air from the start that are not an objective themselves. */
  readonly garrison: readonly SquadronOrder[];
  readonly objectives: readonly Objective[];
  /**
   * AI pilots. In a dogfight they are opponents for somebody who starts alone, and friends who join
   * take their places. In a team battle `bots` says how many of them fly.
   */
  readonly rivals?: readonly Rival[];
  /** Only for team battles. Equal teams if left out. */
  readonly bots?: BotPlan;
  /** Only for battles between players: nemeses, streaks, bounties and awards. Off if left out. */
  readonly rivalry?: boolean;
  /** Only for battles between players: a kill repairs and rearms. Off if left out. */
  readonly rewards?: boolean;
  /** Only for tournaments: the aircraft everybody works through. */
  readonly ladder?: Ladder;
}
