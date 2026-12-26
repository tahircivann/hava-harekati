/**
 * Side an entity fights for. 'guard' defends the bay, 'raiders' attack it. In a dogfight every
 * pilot is a faction of their own, named after the pilot's id.
 */
export type Faction = string;

export const GUARD: Faction = 'guard';
export const RAIDERS: Faction = 'raiders';
