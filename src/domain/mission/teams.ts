import { clamp } from '../shared/math';
import type { Team } from '../shared/Faction';

export type PerTeam = Readonly<Record<Team, number>>;

/** Computer pilots in a team battle: as many as it takes to make the teams equal, or fixed numbers. */
export type BotPlan = 'equal' | PerTeam;

/** Computer pilots fill a team up to this. Players may be more. */
const MAX_FILLED = 4;
const USUAL_TEAM_SIZE = 2;

/** How many computer pilots fly in each team next to these players. No team is ever empty. */
export const computerPilots = (players: PerTeam, plan: BotPlan): PerTeam => {
  const size = Math.max(USUAL_TEAM_SIZE, players.gold, players.blue);
  const botsIn = (team: Team): number =>
    plan === 'equal'
      ? size - players[team]
      : clamp(plan[team], players[team] === 0 ? 1 : 0, Math.max(0, MAX_FILLED - players[team]));
  return { gold: botsIn('gold'), blue: botsIn('blue') };
};
