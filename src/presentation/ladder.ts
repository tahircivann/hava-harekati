import { AIRCRAFT_SPECS } from '../domain/aircraft/AircraftSpec';
import { rungAt, topOf, type Ladder } from '../domain/mission/ladder';
import { t } from './language/language';

/** How far a pilot is in a tournament, for tables. */
export const shortRung = (ladder: Ladder, points: number): string => {
  if (points >= topOf(ladder)) return t('Champion');
  const { model, kills } = rungAt(ladder, points);
  return `${AIRCRAFT_SPECS[model].name} ${kills}/${ladder.killsEach}`;
};
