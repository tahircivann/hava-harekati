/**
 * Side an entity fights for. 'guard' defends the bay, 'raiders' attack it. In a dogfight every
 * pilot is a faction of their own, named after the pilot's id. In a team battle it is the team.
 */
export type Faction = string;

export const GUARD: Faction = 'guard';
export const RAIDERS: Faction = 'raiders';

export const TEAMS = ['gold', 'blue'] as const;
export type Team = (typeof TEAMS)[number];

export const isTeam = (value: unknown): value is Team => TEAMS.some((team) => team === value);
