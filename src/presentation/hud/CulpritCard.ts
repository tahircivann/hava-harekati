import type { Frame } from '../../application/Frame';
import { AIRCRAFT_SPECS } from '../../domain/aircraft/AircraftSpec';
import type { GameEvent } from '../../domain/shared/events';
import { h, setText } from '../dom';
import { label, t } from '../language/language';
import { liveryOf } from '../liveries';

/** The name of whoever shot the player down, as large as on a poster, with what there is to take revenge for. */
export class CulpritCard {
  private readonly name = h('b');
  private readonly state = h('p');
  private readonly score = h('p');
  readonly root = h('div', { className: 'culprit', hidden: true }, h('small', {}, label('Shot down by')), this.name, this.state, this.score);
  /** Who it is about. What is known stays on the card even if they leave the battle. */
  private id: string | null = null;
  /** How often the player shot others down in this battle, and the other way round. */
  private readonly scores = new Map<string, { won: number; lost: number }>();

  reset(): void {
    this.scores.clear();
    this.show(null);
  }

  observe(events: readonly GameEvent[], ownId: string): void {
    for (const event of events) {
      if (event.type !== 'aircraftDestroyed' || event.by === null || event.by === event.id) continue;
      if (event.by === ownId) this.scoreOf(event.id).won += 1;
      else if (event.id === ownId) this.scoreOf(event.by).lost += 1;
    }
  }

  /** `culprit` is whom the camera shows, or null. */
  update(frame: Frame, culprit: string | null): void {
    this.show(culprit);
    if (culprit === null) return;
    const pilot = frame.mission.pilots.find(({ id }) => id === culprit);
    const aircraft = frame.aircraft.find(({ id }) => id === culprit);
    if (pilot || aircraft) setText(this.name, pilot?.callsign ?? (aircraft?.callsign || t('Raider')));
    else if (frame.structures.some(({ id }) => id === culprit)) setText(this.name, t('Flak'));
    this.root.style.setProperty('--livery', pilot ? liveryOf(culprit, frame.mission.pilots) : 'var(--red)');

    if (aircraft?.alive) {
      const { name } = AIRCRAFT_SPECS[aircraft.model];
      const health = Math.ceil(aircraft.health * 100);
      setText(this.state, health >= 100 ? t('{0}, not a scratch on it', name) : t('{0}, {1}% hull left', name, health));
    } else if (pilot) setText(this.state, t('Shot down as well'));
    const { won, lost } = this.scoreOf(culprit);
    setText(this.score, pilot ? t('This battle: you {0}, {1} {2}', won, pilot.callsign, lost) : '');
  }

  private show(culprit: string | null): void {
    if (culprit === this.id) return;
    this.id = culprit;
    this.root.hidden = culprit === null;
    for (const part of [this.name, this.state, this.score]) setText(part, '');
  }

  private scoreOf(id: string): { won: number; lost: number } {
    const score = this.scores.get(id) ?? { won: 0, lost: 0 };
    this.scores.set(id, score);
    return score;
  }
}
