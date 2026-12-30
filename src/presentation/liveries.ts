import type { Team } from '../domain/shared/Faction';

/** One for every pilot in a full room. */
const LIVERIES = ['#f2b632', '#e2613e', '#4aa7dc', '#9ac64f', '#b58af0', '#f58fbf', '#3fd0b6', '#f6f3ea'] as const;
const WINGMAN = '#e8e0cc';

export const TEAM_COLOURS: Readonly<Record<Team, string>> = { gold: LIVERIES[0], blue: LIVERIES[2] };
export const TEAM_NAMES: Readonly<Record<Team, string>> = { gold: 'Gold', blue: 'Blue' };

/** Colour of a pilot's aircraft, name tag and score. Teams share one, AI wingmen get a neutral one. */
export const liveryOf = (id: string, pilots: readonly { readonly id: string; readonly team: Team | null }[]): string => {
  const index = pilots.findIndex((pilot) => pilot.id === id);
  const team = pilots[index]?.team;
  if (team) return TEAM_COLOURS[team];
  return index < 0 ? WINGMAN : (LIVERIES[index % LIVERIES.length] ?? WINGMAN);
};
