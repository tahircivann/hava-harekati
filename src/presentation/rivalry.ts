import type { Feud, Honour, RivalryStatus } from '../domain/mission/rivalry';
import { t, type Phrase } from './language/language';
import type { Tally } from './RivalBook';

export const HONOURS: Readonly<Record<Honour, { readonly title: Phrase; readonly describe: (value: number) => string }>> = {
  sharpshooter: { title: 'Sharpshooter', describe: (value) => t('{0}% of shots hit', value) },
  streak: { title: 'Longest run', describe: (value) => t('{0} in a row', value) },
  avenger: { title: 'Sweetest revenge', describe: (value) => t(value === 1 ? 'one score settled' : '{0} scores settled', value) },
  hunter: { title: 'Bounty hunter', describe: (value) => t(value === 1 ? 'ended one run' : 'ended {0} runs', value) },
  diver: { title: 'Lawn dart', describe: (value) => t('crashed {0} times', value) },
};

/** The score of many evenings, from this player's side. `name` goes in where the friend is not named already. */
export const describeTally = ({ won, lost }: Tally, name = ''): string => {
  if (!name) return t(won === lost ? 'level at {0}–{1}' : won > lost ? 'you lead {0}–{1}' : 'you trail {0}–{1}', won, lost);
  return t(won === lost ? 'you and {0} are level at {1}–{2}' : won > lost ? 'you lead {0} {1}–{2}' : 'you trail {0} {1}–{2}', name, won, lost);
};

/** ' +1', or nothing where only honour counts. */
export const bonusOf = (points: number): string => (points > 0 ? ` +${points}` : '');

/** What makes a pilot worth chasing for this player. Empty for everybody else. */
export const tagOf = (rivalry: RivalryStatus | null, id: string, ownId: string): string => {
  if (!rivalry) return '';
  const streak = rivalry.streaks.find((s) => s.id === id);
  return [isNemesis(rivalry, id, ownId) ? t('Nemesis') : '', streak ? t('{0} in a row', streak.kills) : ''].filter(Boolean).join(', ');
};

export const isNemesis = (rivalry: RivalryStatus | null, id: string, ownId: string): boolean =>
  rivalry?.feuds.some(({ nemesis, victim }: Feud) => nemesis === id && victim === ownId) ?? false;
