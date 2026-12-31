import type { Reward } from '../domain/mission/rewards';
import { t } from './language/language';

/** What a kill has given back, for example "+25% hull, +150 rounds, +2 rockets". */
export const describeReward = ({ hull, rounds, rockets, smoke, streak }: Reward): string => {
  if (streak !== null) return t('{0} kills: everything full', streak);
  const gains = [hull > 0 && t('+{0}% hull', hull), rounds > 0 && t('+{0} rounds', rounds), rockets > 0 && t(rockets === 1 ? '+{0} rocket' : '+{0} rockets', rockets), smoke > 0 && t('+{0} smoke', smoke)];
  return gains.filter(Boolean).join(', ');
};
