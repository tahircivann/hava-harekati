import { cleanCallsign, NO_NAME } from '../application/protocol';
import { toPlayerModel, type PlayerModel } from '../domain/aircraft/AircraftSpec';
import { TIMES_OF_DAY, type TimeOfDay } from '../domain/mission/MissionDefinition';
import { MAP_IDS, type MapId } from '../domain/world/maps/WorldMap';

/** 'auto' follows the frame rate. */
export type Quality = 'auto' | 'high' | 'medium' | 'low';

export interface Settings {
  /** Empty until the player enters a name. */
  callsign: string;
  aircraft: PlayerModel;
  quality: Quality;
  /** Time of day in the player's own rooms. 'mission' leaves it to the mission. */
  sky: TimeOfDay | 'mission';
  /** Where the menus offer missions. */
  map: MapId;
  /** 0.4 .. 2 */
  sensitivity: number;
  invertY: boolean;
  /** 0 .. 1 */
  volume: number;
  /** Number of campaign missions completed in a row from the start. */
  progress: number;
}

const KEY = 'hava-harekati';
const DEFAULTS: Settings = {
  callsign: '',
  aircraft: 'kestrel',
  quality: 'auto',
  sky: 'mission',
  map: 'bay',
  sensitivity: 1,
  invertY: false,
  volume: 0.7,
  progress: 0,
};

/** Player preferences and campaign progress, kept in this browser. */
export const loadSettings = (): Settings => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const settings = { ...DEFAULTS, ...(stored as Partial<Settings>) };
    const callsign = cleanCallsign(settings.callsign);
    return {
      ...settings,
      callsign: callsign === NO_NAME ? '' : callsign,
      aircraft: toPlayerModel(settings.aircraft),
      sky: TIMES_OF_DAY.find((time) => time === settings.sky) ?? 'mission',
      map: MAP_IDS.find((map) => map === settings.map) ?? 'bay',
    };
  } catch {
    return { ...DEFAULTS };
  }
};

export const saveSettings = (settings: Settings): void => {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Private windows may refuse storage. The game works without it.
  }
};
