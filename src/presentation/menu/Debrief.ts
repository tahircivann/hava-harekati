import type { MissionStatus } from '../../domain/mission/MissionManager';
import type { MissionDefinition } from '../../domain/mission/MissionDefinition';
import type { PilotRecord } from '../../domain/mission/PilotRoster';
import { h } from '../dom';
import { shortRung } from '../ladder';
import { t, tell } from '../language/language';
import { liveryOf, teamName } from '../liveries';
import { describeTally, HONOURS } from '../rivalry';
import type { Tally } from '../RivalBook';
import { scrolling } from './parts';

export interface Result {
  readonly title: string;
  /** What the player hoped for. */
  readonly good: boolean;
  readonly report: HTMLElement;
}

/** Who has won, and how everybody did. */
export const resultOf = (mission: MissionDefinition, pilotId: string, tallies: ReadonlyMap<string, Tally>, status: MissionStatus): Result => {
  const won = status.phase === 'completed';
  const versus = mission.mode !== 'coop';
  const scoreOf = (p: PilotRecord): number => (versus ? p.points : p.kills + p.structures);
  const ranked = [...status.pilots].sort((a, b) => scoreOf(b) - scoreOf(a));
  const teams = [...status.teams].sort((a, b) => b.points - a.points);
  const winners = teams[0]?.team ?? null;
  const { ladder } = status;
  if (winners) ranked.sort((a, b) => Number(b.team === winners) - Number(a.team === winners));
  const best = winners ? ranked.some((p) => p.id === pilotId && p.team === winners) : ranked[0]?.id === pilotId;
  const winner = winners ? t('{0} team', teamName(winners)) : (ranked[0]?.callsign ?? t('Nobody'));
  const title = versus ? (best ? (winners ? t('Your team wins') : ladder ? t('You win the tournament') : t('You win')) : t('{0} wins', winner)) : won ? t('Mission complete') : t('Mission failed');
  const minutes = Math.floor(status.elapsed / 60);
  const seconds = String(Math.floor(status.elapsed % 60)).padStart(2, '0');
  const report = scrolling(
    'report',
    h('p', {}, t('{0}, {1} in the air', tell(mission.title), `${minutes}:${seconds}`), winners && h('b', {}, teams.map(({ team, points }) => `${teamName(team)} ${points}`).join(', '))),
    h(
      'table',
      {},
      h('thead', {}, h('tr', {}, h('th', {}, t('Pilot')), versus && h('th', {}, ladder ? t('Reached') : t('Points')), h('th', {}, ladder ? t('Kills') : t('Aircraft')), !versus && h('th', {}, t('Targets')), h('th', {}, t('Lost')))),
      h(
        'tbody',
        {},
        ...ranked.map((p) =>
          h(
            'tr',
            { className: p.id === pilotId ? 'own' : '', style: `--livery:${liveryOf(p.id, status.pilots)}` },
            h('th', {}, p.callsign),
            versus && h('td', {}, ladder ? shortRung(ladder, p.points) : String(p.points)),
            h('td', {}, String(p.kills)),
            !versus && h('td', {}, String(p.structures)),
            h('td', {}, String(p.losses)),
          ),
        ),
      ),
    ),
    ...honours(pilotId, tallies, status),
  );
  return { title, good: versus ? best : won, report };
};

/** Titles of this battle, and the score of all evenings. */
const honours = (pilotId: string, tallies: ReadonlyMap<string, Tally>, { rivalry, pilots }: MissionStatus): HTMLElement[] => {
  if (!rivalry) return [];
  const nameOf = (id: string): string => (id === pilotId ? t('You') : (pilots.find((p) => p.id === id)?.callsign ?? ''));
  const awards = rivalry.awards.filter(({ id }) => nameOf(id));
  const history = pilots.flatMap(({ id, callsign }) => {
    const tally = tallies.get(id);
    return tally ? [describeTally(tally, callsign)] : [];
  });
  return [
    ...(awards.length > 0
      ? [h('ul', { className: 'awards' }, ...awards.map(({ honour, id, value }) => h('li', { style: `--livery:${liveryOf(id, pilots)}` }, h('b', {}, t(HONOURS[honour].title)), h('span', {}, nameOf(id)), h('small', {}, HONOURS[honour].describe(value)))))]
      : []),
    ...(history.length > 0 ? [h('p', {}, t('All evenings so far: {0}.', history.join(', ')))] : []),
  ];
};
