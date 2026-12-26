import { cleanCallsign } from '../application/protocol';

export interface Settings {
  callsign: string;
  /** 0.4 .. 2 */
  sensitivity: number;
  invertY: boolean;
  /** 0 .. 1 */
  volume: number;
  /** Number of campaign missions completed in a row from the start. */
  progress: number;
}

const KEY = 'hava-harekati';
const DEFAULTS: Settings = { callsign: 'Pilot', sensitivity: 1, invertY: false, volume: 0.7, progress: 0 };

/** Player preferences and campaign progress, kept in this browser. */
export const loadSettings = (): Settings => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const settings = { ...DEFAULTS, ...(stored as Partial<Settings>) };
    return { ...settings, callsign: cleanCallsign(settings.callsign) };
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
