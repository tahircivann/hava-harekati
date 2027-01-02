import { cleanCallsign, NO_NAME } from '../application/protocol';
import { PLAYER_MODELS, toPlayerModel, type PlayerModel } from '../domain/aircraft/AircraftSpec';
import { TIMES_OF_DAY, type TimeOfDay } from '../domain/mission/MissionDefinition';
import { inOrder } from '../domain/mission/ladder';
import { STANDARD_RULES, type BattleRules } from '../domain/mission/missions';
import { MAP_IDS, type MapId } from '../domain/world/maps/WorldMap';
import { LANGUAGES, type Language } from './language/language';

/** 'auto' follows the frame rate. */
export type Quality = 'auto' | 'high' | 'medium' | 'low';

/** How friends hear the player. */
export const VOICE_MODES = ['hold', 'open', 'off'] as const;
export type VoiceMode = (typeof VOICE_MODES)[number];

export interface Settings {
  language: Language;
  /** Empty until the player enters a name. */
  callsign: string;
  aircraft: PlayerModel;
  quality: Quality;
  /** Time of day in the player's own rooms. 'mission' leaves it to the mission. */
  sky: TimeOfDay | 'mission';
  /** Rules of battles in the player's own rooms. */
  rules: BattleRules;
  /** Nemeses, streaks, bounties and awards, in battles alone and in the player's own rooms. */
  rivalry: boolean;
  /** Where the menus offer missions. */
  map: MapId;
  /** 0.4 .. 2 */
  sensitivity: number;
  invertY: boolean;
  /** A and D turn the aircraft like the arrow keys instead of rolling it around its nose. */
  keysTurn: boolean;
  /** The aircraft goes back to level flight by itself. */
  levelling: boolean;
  voice: VoiceMode;
  /** Shows frames per second and the delay to the host. */
  showSpeed: boolean;
  /** Explosions light up the whole picture for a moment. */
  flashes: boolean;
  /** After being shot down, the camera goes to whoever did it. */
  showCulprit: boolean;
  /** 0 .. 1 */
  volume: number;
  /** Number of campaign missions completed in a row from the start. */
  progress: number;
}

/** What a host can choose from. Without points only the time counts. */
export const BATTLE_MINUTES = [3, 5, 8, 12, 20] as const;
export const BATTLE_POINTS = [5, 10, 20, null] as const;
export const TOURNAMENT_KILLS = [1, 2, 3, 5] as const;

const KEY = 'hava-harekati';
/** Until the player chooses: that of the browser. */
const languageOfBrowser = (): Language => (navigator.language.toLowerCase().startsWith('tr') ? 'tr' : 'en');

export const DEFAULTS: Omit<Settings, 'language'> = {
  callsign: '',
  aircraft: 'kestrel',
  quality: 'auto',
  sky: 'mission',
  rules: STANDARD_RULES,
  rivalry: true,
  map: 'bay',
  sensitivity: 1,
  invertY: false,
  keysTurn: false,
  levelling: true,
  voice: 'hold',
  showSpeed: false,
  flashes: true,
  showCulprit: true,
  volume: 0.7,
  progress: 0,
};

/** Player preferences and campaign progress, kept in this browser. */
export const loadSettings = (): Settings => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const settings = { ...DEFAULTS, ...(stored as Partial<Settings>) };
    // Older versions knew fewer rules.
    const rules: BattleRules = { ...STANDARD_RULES, ...settings.rules };
    const callsign = cleanCallsign(settings.callsign);
    return {
      ...settings,
      language: LANGUAGES.find(([language]) => language === settings.language)?.[0] ?? languageOfBrowser(),
      callsign: callsign === NO_NAME ? '' : callsign,
      aircraft: toPlayerModel(settings.aircraft),
      sky: TIMES_OF_DAY.find((time) => time === settings.sky) ?? 'mission',
      rules: {
        minutes: BATTLE_MINUTES.find((minutes) => minutes === rules.minutes) ?? STANDARD_RULES.minutes,
        points: BATTLE_POINTS.find((points) => points === rules.points) ?? null,
        killsEach: TOURNAMENT_KILLS.find((kills) => kills === rules.killsEach) ?? STANDARD_RULES.killsEach,
        order: inOrder(rules.order.filter((model) => PLAYER_MODELS.includes(model))),
        leftOut: PLAYER_MODELS.filter((model) => rules.leftOut.includes(model)),
        rewards: rules.rewards !== false,
      },
      rivalry: settings.rivalry !== false,
      flashes: settings.flashes !== false,
      levelling: settings.levelling !== false,
      voice: VOICE_MODES.find((mode) => mode === settings.voice) ?? 'hold',
      showCulprit: settings.showCulprit !== false,
      map: MAP_IDS.find((map) => map === settings.map) ?? 'bay',
    };
  } catch {
    return { ...DEFAULTS, language: languageOfBrowser() };
  }
};

export const saveSettings = (settings: Settings): void => {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Private windows may refuse storage. The game works without it.
  }
};
