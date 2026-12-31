import type { Frame, OwnFrame } from '../../application/Frame';
import type { MissionStatus } from '../../domain/mission/MissionManager';
import type { GameEvent } from '../../domain/shared/events';
import { clamp } from '../../domain/shared/math';
import type { Runway, WorldMap } from '../../domain/world/maps/WorldMap';
import { AIRCRAFT_SPECS } from '../../domain/aircraft/AircraftSpec';
import { h, setText } from '../dom';
import { CRASH_POINTS, KILL_POINTS } from '../../domain/mission/MissionManager';
import type { Reward } from '../../domain/mission/rewards';
import type { PilotRecord } from '../../domain/mission/PilotRoster';
import { rungAt, type Ladder } from '../../domain/mission/ladder';
import { TOURNAMENT_NAME } from '../../domain/mission/missions';
import { shortRung } from '../ladder';
import { describeReward } from '../reward';
import { bonusOf, isNemesis } from '../rivalry';
import { liveryOf, TEAM_COLOURS, TEAM_NAMES } from '../liveries';
import { MarkerLayer, type Steering, type ViewProjection } from './MarkerLayer';
import { Radar } from './Radar';
import { GStrain } from './strain';

const MESSAGE_SECONDS = 4;
const SHORT_LIST = 4;
const SVG = 'http://www.w3.org/2000/svg';
const DIAL_RADIUS = 52;
/** The dials are open at the bottom. */
const DIAL_SWEEP = 0.72;

/** Round instrument: an arc that fills up around a large number. */
class Dial {
  readonly root: HTMLElement;
  private readonly value = h('b');
  private readonly arc: SVGCircleElement;

  constructor(className: string, unit: string) {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 120 120');
    const circle = (name: string): SVGCircleElement => {
      const element = document.createElementNS(SVG, 'circle');
      element.setAttribute('class', name);
      element.setAttribute('cx', '60');
      element.setAttribute('cy', '60');
      element.setAttribute('r', String(DIAL_RADIUS));
      element.setAttribute('pathLength', '1');
      element.setAttribute('transform', `rotate(${90 + (1 - DIAL_SWEEP) * 180} 60 60)`);
      svg.append(element);
      return element;
    };
    circle('track').style.strokeDasharray = `${DIAL_SWEEP} 1`;
    this.arc = circle('fill');
    this.root = h('div', { className: `dial ${className}` }, svg, h('p', {}, this.value, h('span', {}, unit)));
  }

  set(text: string, fraction: number, alarm = false): void {
    setText(this.value, text);
    this.arc.style.strokeDasharray = `${(clamp(fraction, 0, 1) * DIAL_SWEEP).toFixed(3)} 1`;
    this.root.classList.toggle('alarm', alarm);
  }
}

/** Largest angle in degrees, as shown. */
const FLAP_ANGLE = 40;

/** Cross-section of the wing with its flap, and the angle in degrees. */
class FlapGauge {
  readonly root: HTMLElement;
  private readonly flap: SVGPathElement;
  private readonly angle = h('b');

  constructor() {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 64 26');
    const path = (name: string, d: string): SVGPathElement => {
      const element = document.createElementNS(SVG, 'path');
      element.setAttribute('class', name);
      element.setAttribute('d', d);
      svg.append(element);
      return element;
    };
    path('wing', 'M2 9 C6 3 18 2 41 6 L41 11 C22 13 8 13 2 9 Z');
    this.flap = path('flap', 'M43 6.4 L62 9 L43 11 Z');
    this.root = h('span', {}, svg, this.angle);
  }

  set(flaps: number): void {
    const degrees = Math.round(flaps * FLAP_ANGLE);
    this.flap.setAttribute('transform', `rotate(${degrees} 43 8.5)`);
    setText(this.angle, flaps < 0.02 ? 'Up' : `${degrees}°`);
    this.root.classList.toggle('down', flaps >= 0.02);
  }
}

/** Everything drawn over the battle: instruments, objective, messages, radar and target markers. */
export class GameHUD {
  readonly root: HTMLElement;
  private readonly markers = new MarkerLayer();
  private readonly radar = new Radar();
  private base: Runway | null = null;
  private readonly speed = new Dial('speed', 'km/h');
  private readonly ammo = new Dial('ammo', 'rounds');
  private readonly throttle = h('i');
  private readonly boost = h('i');
  private readonly altitude = h('b');
  private readonly flaps = new FlapGauge();
  private readonly load = h('b');
  private readonly rockets = h('div', { className: 'pips rockets' });
  private readonly smoke = h('div', { className: 'pips' });
  private readonly hull = h('i');
  private readonly spares = h('span', { className: 'spares' });
  private readonly step = h('span');
  private readonly objective = h('strong');
  private readonly progress = h('em');
  private readonly note = h('small');
  private readonly alert = h('p', { className: 'alert' });
  private readonly messages = h('div', { className: 'messages' });
  private readonly feed = h('ul', { className: 'feed' });
  private readonly scores = h('ol', { className: 'scores' });
  private readonly hurt = h('div', { className: 'hurt' });
  private hurtLevel = 0;
  private readonly dim = h('div', { className: 'strain', hidden: true });
  private readonly strain = new GStrain();
  private scoreText = '';
  /** Null until the battle has told. */
  private rivalry: boolean | null = null;

  constructor() {
    this.root = h(
      'div',
      { className: 'hud', hidden: true },
      this.dim,
      this.hurt,
      this.markers.canvas,
      h('div', { className: 'corner' }, this.radar.canvas),
      h('div', { className: 'objective' }, this.step, h('p', {}, this.objective, this.progress), this.note),
      this.messages,
      this.alert,
      h('div', { className: 'side' }, this.scores, this.feed),
      h(
        'div',
        { className: 'panel left' },
        this.speed.root,
        h(
          'dl',
          {},
          h('dt', {}, 'Altitude'),
          h('dd', {}, this.altitude, ' m'),
          h('dt', {}, 'Load'),
          h('dd', {}, this.load, ' g'),
          h('dt', {}, 'Throttle'),
          h('dd', { className: 'bar' }, this.throttle),
          h('dt', {}, 'Boost'),
          h('dd', { className: 'bar boost' }, this.boost),
          h('dt', {}, 'Flaps'),
          h('dd', { className: 'flaps' }, this.flaps.root),
        ),
      ),
      h('div', { className: 'panel middle' }, h('span', {}, 'Hull'), h('div', { className: 'bar hull' }, this.hull), this.spares),
      h('div', { className: 'panel right' }, h('div', { className: 'load' }, h('span', {}, 'Rockets'), this.rockets, h('span', {}, 'Smoke'), this.smoke), this.ammo.root),
    );
  }

  begin(map: WorldMap): void {
    this.base = map.runway;
    this.messages.replaceChildren();
    this.feed.replaceChildren();
    this.hurtLevel = 0;
    this.rivalry = null;
    this.strain.reset();
  }

  notice(events: readonly GameEvent[], frame: Frame, ownId: string): void {
    const nameOf = (id: string): string =>
      frame.mission.pilots.find((p) => p.id === id)?.callsign ?? (frame.structures.some((s) => s.id === id) ? 'Flak' : 'Raider');
    const battle = frame.mission.kind === 'duel';
    const won = battle ? ` +${KILL_POINTS}` : '';
    const lost = battle ? ` −${-CRASH_POINTS}` : '';
    for (const event of events) {
      switch (event.type) {
        case 'aircraftHit':
          if (event.id === ownId) this.hurtLevel = Math.min(1, this.hurtLevel + 0.4);
          else if (event.by === ownId) this.markers.confirmHit(false);
          break;
        case 'structureHit':
          if (event.by === ownId) this.markers.confirmHit(false);
          break;
        case 'aircraftDestroyed': {
          if (event.by === ownId) this.markers.confirmHit(true);
          if (event.id === ownId) this.report(event.by === null ? `You crashed${lost}` : `${nameOf(event.by)} shot you down`, true);
          else if (event.by === ownId) this.report(`You shot down ${withArticle(nameOf(event.id))}${won}`, true);
          else this.report(event.by === null ? `${nameOf(event.id)} crashed` : `${nameOf(event.by)} shot down ${withArticle(nameOf(event.id))}`, false);
          break;
        }
        case 'nemesisFound': {
          const { nemesis, victim } = event;
          if (victim === ownId) this.say(`${nameOf(nemesis)} is now your nemesis. Take revenge!`);
          else if (nemesis === ownId) this.say(`You are now the nemesis of ${nameOf(victim)}`, true);
          else this.report(`${nameOf(nemesis)} is now the nemesis of ${nameOf(victim)}`, false);
          break;
        }
        case 'revengeTaken':
          if (event.by === ownId) this.say(`Revenge on ${nameOf(event.on)}!${bonusOf(event.points)}`, true);
          else if (event.on === ownId) this.say(`${nameOf(event.by)} took revenge on you`);
          else this.report(`${nameOf(event.by)} took revenge on ${nameOf(event.on)}`, false);
          break;
        case 'streakReached': {
          const bonus = bonusOf(frame.mission.rivalry?.bonus ?? 0);
          if (event.by === ownId) this.say(`${event.kills} in a row! Now everybody is after you`, true);
          else this.say(`${nameOf(event.by)}: ${event.kills} in a row. Stop them${bonus && ` for${bonus}`}!`);
          break;
        }
        case 'bountyClaimed':
          if (event.by === ownId) this.say(`You ended the run of ${nameOf(event.on)}!${bonusOf(event.points)}`, true);
          else this.report(`${nameOf(event.by)} ended ${event.on === ownId ? 'your run' : `the run of ${nameOf(event.on)}`}`, event.on === ownId);
          break;
        case 'killRewarded':
          if (event.id === ownId) this.reward(event);
          break;
        case 'structureDestroyed':
          if (event.by === ownId) this.markers.confirmHit(true);
          break;
        case 'objectiveCompleted':
          this.say('Objective complete', true);
          break;
        case 'reinforcements':
          this.say(event.text);
          break;
        case 'resupplied':
          if (event.id === ownId) this.say('Repaired and rearmed', true);
          break;
        case 'aircraftChanged':
          this.announceAircraft(event.id, frame);
          break;
        case 'missionEnded':
          if (frame.mission.kind === 'duel') this.say(frame.mission.ladder ? 'The tournament is over' : frame.mission.teams.length > 0 ? 'The battle is over' : 'The dogfight is over', true);
          else this.say(event.outcome === 'completed' ? 'Mission complete' : 'Mission failed', event.outcome === 'completed');
          break;
        default:
          break;
      }
    }
  }

  /** Says what a kill has given back, and lets the instruments light up that show it. */
  private reward(reward: Reward): void {
    this.say(describeReward(reward), true);
    const lit = [reward.hull > 0 && this.hull.parentElement, reward.rounds > 0 && this.ammo.root, reward.rockets > 0 && this.rockets];
    for (const instrument of lit) {
      if (instrument) instrument.animate([{ filter: 'brightness(2.4)', scale: 1.12 }, { filter: 'none', scale: 1 }], { duration: 900, easing: 'ease-out' });
    }
  }

  /** 0..1, how far the pilot's sight has gone in a hard turn. */
  get dimming(): number {
    return this.strain.dimming;
  }

  update(frame: Frame, view: ViewProjection, steering: Steering, dt: number): void {
    this.hurtLevel = Math.max(0, this.hurtLevel - dt * 1.6);
    this.hurt.style.opacity = this.hurtLevel.toFixed(2);
    this.strain.step(frame.own?.aircraft.alive ? frame.own.aircraft.load : 0, dt);
    // Hidden, it costs nothing.
    this.dim.hidden = this.strain.dimming < 0.01;
    this.dim.style.opacity = this.strain.dimming.toFixed(2);
    // The dark ring closes in. Scaling needs no new painting.
    this.dim.style.scale = (2.1 - 1.1 * this.strain.dimming).toFixed(3);
    this.markers.draw(frame, view, steering, dt);
    if (this.base) this.radar.draw(frame, this.base, dt);
    this.updateMission(frame.mission, frame.own?.aircraft.id);
    if (frame.own) this.updateInstruments(frame.own);
    this.alert.classList.toggle('danger', frame.own?.threat != null && !frame.own.aircraft.smoking);
    setText(this.alert, this.alertFor(frame, steering) || (steering.flaps && frame.own?.flapsHeldUp ? 'Too fast for flaps' : ''));
  }

  private updateInstruments(own: OwnFrame): void {
    const { aircraft } = own;
    this.speed.set(String(Math.round(aircraft.speed * 3.6)), aircraft.speed / 180);
    this.ammo.set(String(own.ammo), own.ammo / own.maxAmmo, own.ammo < 80);
    setText(this.altitude, String(Math.max(0, Math.round(own.altitude))));
    setText(this.load, aircraft.load.toFixed(1));
    this.load.parentElement?.classList.toggle('alarm', aircraft.load > 6);
    this.throttle.style.width = `${Math.round(own.throttle * 100)}%`;
    this.throttle.parentElement?.classList.toggle('alarm', own.braking);
    this.flaps.set(aircraft.surfaces.flaps);
    this.boost.style.width = `${Math.round(own.boostCharge * 100)}%`;
    this.hull.style.width = `${Math.round(aircraft.health * 100)}%`;
    this.hull.parentElement?.classList.toggle('alarm', aircraft.health < 0.35);
    this.rockets.classList.toggle('homing', own.homing);
    showPips(this.rockets, own.rockets, own.maxRockets);
    showPips(this.smoke, own.smoke, own.maxSmoke);
  }

  /** Somebody flies another aircraft. In a tournament that is news for everybody. */
  private announceAircraft(id: string, { own, mission }: Frame): void {
    const pilot = mission.pilots.find((p) => p.id === id);
    const mine = own?.aircraft.id === id;
    if (!mission.ladder || !pilot) {
      if (mine && own) this.say(`You now fly the ${AIRCRAFT_SPECS[own.aircraft.model].name}`, true);
      return;
    }
    const { model, next } = rungAt(mission.ladder, pilot.points);
    const { name } = AIRCRAFT_SPECS[model];
    if (mine) this.say(next ? `Next aircraft: ${name}` : `Last aircraft: ${name}. Finish it!`, true);
    else if (next) this.report(`${pilot.callsign} moves up to the ${name}`, false);
    else this.say(`${pilot.callsign} is in the last aircraft!`);
  }

  private updateMission(mission: MissionStatus, ownId?: string): void {
    const versus = mission.kind === 'duel';
    const { ladder, rivalry } = mission;
    if (versus && mission.pilots.length > 0) {
      const on = rivalry !== null;
      if (this.rivalry !== null && this.rivalry !== on) this.say(on ? 'Rivalry is on' : 'Rivalry is off', on);
      this.rivalry = on;
    }
    setText(this.step, versus ? (ladder ? TOURNAMENT_NAME : mission.teams.length > 0 ? 'Team battle' : 'Dogfight') : `Objective ${mission.objective + 1} of ${mission.objectiveCount}`);
    if (this.objective.textContent !== mission.label) {
      setText(this.objective, mission.label);
      const banner = this.objective.parentElement;
      banner?.getAnimations().forEach((animation) => animation.cancel());
      banner?.animate([{ scale: 1.35, color: '#ffc94a' }, { scale: 1 }], { duration: 1400, easing: 'ease-out' });
    }
    const counted = mission.total > 1 && !versus && mission.kind !== 'returnToBase';
    setText(this.progress, counted ? `${mission.done}/${mission.total}` : '');
    const self = mission.pilots.find((p) => p.id === ownId);
    setText(this.note, ladder && self ? describeRung(ladder, self.points) : mission.note);
    setText(this.spares, mission.spares === null ? '' : `${mission.spares} spare aircraft`);

    const scoreOf = (p: PilotRecord): number => (versus ? p.points : p.kills);
    const text = mission.pilots.length > 1 ? JSON.stringify([mission.teams, mission.pilots.map((p) => [p.id, scoreOf(p)]), rivalry?.streaks, rivalry?.feuds]) : '';
    if (text !== this.scoreText) {
      this.scoreText = text;
      const ranked = text ? [...mission.pilots].sort((a, b) => scoreOf(b) - scoreOf(a)) : [];
      const row = (name: string, score: number | string, livery: string, className = '', streak = 0): HTMLElement =>
        h('li', { className, style: `--livery:${livery}` }, h('span', {}, name), streak > 0 ? h('em', {}, `${streak} in a row`) : null, h('b', {}, String(score)));
      // Small screens have room for four: the best, and always the own one.
      const place = ranked.findIndex((p) => p.id === ownId);
      const short = (p: PilotRecord): boolean => ranked.indexOf(p) < (place < SHORT_LIST ? SHORT_LIST : SHORT_LIST - 1) || p.id === ownId;
      const rowsOf = (pilots: typeof ranked): HTMLElement[] =>
        pilots.map((p) => row(p.callsign, ladder ? shortRung(ladder, p.points) : scoreOf(p), liveryOf(p.id, mission.pilots), `${short(p) ? '' : 'rest'} ${isNemesis(rivalry, p.id, ownId ?? '') ? 'nemesis' : ''}`, rivalry?.streaks.find(({ id }) => id === p.id)?.kills));
      this.scores.replaceChildren(
        ...mission.teams.flatMap(({ team, points }) => [
          row(TEAM_NAMES[team], points, TEAM_COLOURS[team], 'team'),
          ...rowsOf(ranked.filter((p) => p.team === team)),
        ]),
        ...rowsOf(ranked.filter((p) => p.team === null)),
      );
    }
  }

  private alertFor(frame: Frame, steering: Steering): string {
    const { own, mission } = frame;
    if (!own || mission.phase !== 'active') return '';
    if (!own.aircraft.alive) {
      const record = mission.pilots.find((p) => p.id === own.aircraft.id);
      if (record?.grounded) return 'No spare aircraft left. Your friends are still flying.';
      return `New aircraft in ${Math.ceil(record?.relaunchIn ?? 0)}`;
    }
    if (own.aircraft.smoking) return 'Hidden in smoke';
    if (own.threat !== null) {
      return own.smoke > 0 ? `Rocket! Lay smoke${steering.usesTouch ? '' : ' with R'}` : 'Rocket! Turn hard';
    }
    if (own.outsideAirspace) return 'Turning back to the battle';
    if (own.stalling) return 'Too slow: lower the nose';
    const needsService = own.ammo < own.maxAmmo * 0.95 || own.rockets < own.maxRockets || own.smoke < own.maxSmoke || own.aircraft.health < 1;
    if (own.overBase && needsService) return 'Repairing and rearming';
    if (own.ammo === 0) return 'Out of ammunition. Rearm low over the runway.';
    return '';
  }

  say(text: string, good = false): void {
    const line = h('p', { className: good ? 'good' : '' }, text);
    this.messages.append(line);
    while (this.messages.childElementCount > 3) this.messages.firstElementChild?.remove();
    setTimeout(() => line.remove(), MESSAGE_SECONDS * 1000);
  }

  private report(text: string, own: boolean): void {
    const line = h('li', { className: own ? 'own' : '' }, text);
    this.feed.append(line);
    while (this.feed.childElementCount > 5) this.feed.firstElementChild?.remove();
    setTimeout(() => line.remove(), 6000);
  }
}

/** Of the pilot at the screen. */
const describeRung = (ladder: Ladder, points: number): string => {
  const { model, next, kills } = rungAt(ladder, points);
  const after = next ? `then ${AIRCRAFT_SPECS[next].name}` : 'last aircraft';
  return `${AIRCRAFT_SPECS[model].name} ${kills} of ${ladder.killsEach}, ${after}`;
};

const withArticle = (name: string): string => (name === 'Raider' ? 'a raider' : name);

/** One mark for each rocket or smoke screen, faded when used. */
const showPips = (box: HTMLElement, left: number, most: number): void => {
  if (box.childElementCount !== most) {
    box.style.setProperty('--columns', String(most > 8 ? 8 : Math.min(4, most)));
    box.replaceChildren(...Array.from({ length: most }, () => h('i')));
  }
  [...box.children].forEach((pip, i) => pip.classList.toggle('spent', i >= left));
};
