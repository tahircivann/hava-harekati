import type { Feud, Honour, RivalryStatus } from '../domain/mission/rivalry';
import type { Tally } from './RivalBook';

export const HONOURS: Readonly<Record<Honour, { readonly title: string; readonly describe: (value: number) => string }>> = {
  sharpshooter: { title: 'Sharpshooter', describe: (value) => `${value}% of shots hit` },
  streak: { title: 'Longest run', describe: (value) => `${value} in a row` },
  avenger: { title: 'Sweetest revenge', describe: (value) => (value === 1 ? 'one score settled' : `${value} scores settled`) },
  hunter: { title: 'Bounty hunter', describe: (value) => (value === 1 ? 'ended one run' : `ended ${value} runs`) },
  diver: { title: 'Lawn dart', describe: (value) => `crashed ${value} times` },
};

/** The score of many evenings, from this player's side. `name` goes in where the friend is not named already. */
export const describeTally = ({ won, lost }: Tally, name = ''): string => {
  const who = name && ` ${name}`;
  if (won === lost) return name ? `you and ${name} are level at ${won}–${lost}` : `level at ${won}–${lost}`;
  return won > lost ? `you lead${who} ${won}–${lost}` : `you trail${who} ${won}–${lost}`;
};

/** ' +1', or nothing where only honour counts. */
export const bonusOf = (points: number): string => (points > 0 ? ` +${points}` : '');

/** What makes a pilot worth chasing for this player. Empty for everybody else. */
export const tagOf = (rivalry: RivalryStatus | null, id: string, ownId: string): string => {
  if (!rivalry) return '';
  const streak = rivalry.streaks.find((s) => s.id === id);
  return [isNemesis(rivalry, id, ownId) ? 'Nemesis' : '', streak ? `${streak.kills} in a row` : ''].filter(Boolean).join(', ');
};

export const isNemesis = (rivalry: RivalryStatus | null, id: string, ownId: string): boolean =>
  rivalry?.feuds.some(({ nemesis, victim }: Feud) => nemesis === id && victim === ownId) ?? false;
