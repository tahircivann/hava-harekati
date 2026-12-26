import type { PilotRecord } from '../domain/mission/PilotRoster';

const LIVERIES = ['#f2b632', '#e2613e', '#4aa7dc', '#9ac64f'] as const;
const WINGMAN = '#e8e0cc';

/** Colour of a pilot's aircraft, name tag and score. AI wingmen get a neutral one. */
export const liveryOf = (id: string, pilots: readonly PilotRecord[]): string => {
  const index = pilots.findIndex((pilot) => pilot.id === id);
  return index < 0 ? WINGMAN : (LIVERIES[index % LIVERIES.length] ?? WINGMAN);
};
