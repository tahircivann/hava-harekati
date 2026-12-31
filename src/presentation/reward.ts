import type { Reward } from '../domain/mission/rewards';

/** What a kill has given back, for example "+25% hull, +150 rounds, +2 rockets". */
export const describeReward = ({ hull, rounds, rockets, smoke, streak }: Reward): string => {
  if (streak !== null) return `${streak} kills: everything full`;
  const gains = [hull > 0 && `+${hull}% hull`, rounds > 0 && `+${rounds} rounds`, rockets > 0 && `+${rockets} ${rockets === 1 ? 'rocket' : 'rockets'}`, smoke > 0 && `+${smoke} smoke`];
  return gains.filter(Boolean).join(', ');
};
