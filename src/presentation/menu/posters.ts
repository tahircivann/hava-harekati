import { AIRCRAFT_SPECS, PLAYER_MODELS, type PlayerModel } from '../../domain/aircraft/AircraftSpec';
import type { MapId } from '../../domain/world/maps/WorldMap';
import type { Phrase } from '../language/language';

/** Rendered from the models and the ground of the game, see tools/portraits. */
const ART = import.meta.glob<string>('./art/*.webp', { eager: true, query: '?url', import: 'default' });
const art = (name: string): string => ART[`./art/${name}.webp`] ?? '';

export const INK = '#14120f';
export const IVORY = '#fbf7ee';

interface Poster {
  /** Colour of the whole screen while this aircraft is chosen. */
  readonly field: string;
  readonly ink: string;
  readonly line: Phrase;
}

export const POSTERS: Readonly<Record<PlayerModel, Poster>> = {
  kestrel: { field: '#e4572a', ink: INK, line: 'Good at everything. The right one for a first flight.' },
  swift: { field: '#0e7a63', ink: IVORY, line: 'Fast and nimble, but fragile. Get close, hit, get out.' },
  heron: { field: '#efc6a6', ink: INK, line: 'Tough and heavy. Dives with sixteen rockets.' },
  f16: { field: '#2a3fbf', ink: IVORY, line: 'Jet with four homing rockets, one hit each, but it turns wide.' },
  spitfire: { field: '#86bedb', ink: INK, line: 'Turns tightest of all. Its cannon hit hard, but rounds are few.' },
  bf109: { field: '#e9a820', ink: INK, line: 'Gains speed quickly, with one very precise cannon in the nose.' },
  kaan: { field: '#c11f2c', ink: IVORY, line: 'Fastest of all. Homing rockets need twice as long to lock on to it.' },
};

export const heroOf = (model: PlayerModel): string => art(`hero-${model}`);
export const sideOf = (model: PlayerModel): string => art(`side-${model}`);
export const mapOf = (map: MapId): string => art(`map-${map}`);
export const thumbOf = (map: MapId): string => art(`thumb-${map}`);

/** Metres that fill the bar. */
const LONGEST_REACH = Math.max(...PLAYER_MODELS.map((model) => AIRCRAFT_SPECS[model].rocket?.reach ?? 0));

/** What the bars of an aircraft show, 0..1. */
export const strengthsOf = (model: PlayerModel): readonly (readonly [Phrase, number])[] => {
  const { flight, maxHealth, maxRockets, gun, rocket } = AIRCRAFT_SPECS[model];
  return [
    ['Speed', (flight.boostSpeed - 90) / 88],
    ['Turning', (flight.maxLoad / flight.cornerSpeed - 0.06) / 0.055],
    ['Armour', maxHealth / 165],
    ['Rockets', maxRockets / 16],
    ['Range', Math.max(gun.range, rocket?.reach ?? 0) / LONGEST_REACH],
  ];
};

let fetched = false;
/** Gets the large pictures, so that another aircraft appears at once. */
export const fetchPictures = (): void => {
  if (fetched) return;
  fetched = true;
  for (const model of PLAYER_MODELS) new Image().src = heroOf(model);
};
