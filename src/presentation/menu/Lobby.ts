import type { Pilot } from '../../application/GameSimulation';
import { MAX_PILOTS } from '../../application/HostRoom';
import { AIRCRAFT_SPECS, type PlayerModel } from '../../domain/aircraft/AircraftSpec';
import { lineUp } from '../../domain/mission/ladder';
import type { MissionDefinition } from '../../domain/mission/MissionDefinition';
import { FULL_AFTER } from '../../domain/mission/rewards';
import type { BattleRules } from '../../domain/mission/missions';
import { computerPilots, type BotPlan } from '../../domain/mission/teams';
import { TEAMS, type Team } from '../../domain/shared/Faction';
import { WORLD_MAPS } from '../../domain/world/maps';
import { ICING_SECONDS } from '../../domain/world/weather';
import { h } from '../dom';
import { liveryOf, TEAM_COLOURS, teamName } from '../liveries';
import { t, tell } from '../language/language';
import type { Tally } from '../RivalBook';
import { describeTally } from '../rivalry';
import { BATTLE_MINUTES, BATTLE_POINTS, TOURNAMENT_KILLS, type Settings } from '../settings';
import { aircraftStrip, button, choiceRow, goButton, headline, icon, openRow, scrolling, switchRow } from './parts';
import { SKY_NAMES } from './MissionBoard';
import { heroOf } from './posters';

/** How more friends come into the room. */
export interface Invitation {
  readonly code: string;
  readonly link: string;
}

export interface LobbyView {
  readonly invitation: Invitation;
  readonly pilots: readonly Pilot[];
  readonly bots: BotPlan;
  /** Nemeses, streaks, bounties and awards are on in this room. */
  readonly rivalry: boolean;
  /** Earlier evenings against friends who are here, by pilot id. */
  readonly tallies: ReadonlyMap<string, Tally>;
  /** Names of friends who are not ready. Only the host gets them. */
  readonly waitingFor: readonly string[];
  /** This player has pressed the button. */
  readonly ready: boolean;
  readonly isHost: boolean;
}

export interface LobbyActions {
  aircraftChanged(model: PlayerModel): void;
  setReady(ready: boolean): void;
  assignTeam(pilotId: string, team: Team): void;
  planBots(plan: BotPlan): void;
  skyChanged(): void;
  changeRules(rules: Partial<BattleRules>): void;
  setRivalry(on: boolean): void;
  chooseMission(): void;
  chooseLineUp(): void;
  start(): void;
}

/** Copies the link and says on the button how it went. */
export const copyLink = ({ link }: Invitation, label: string, id: string): HTMLButtonElement => {
  const text = h('span', {}, label);
  const copy = h('button', { type: 'button', id, className: 'plain', onclick: () => {
    void navigator.clipboard.writeText(link).then(
      () => (text.textContent = t('Link copied')),
      () => (text.textContent = t('Copying is blocked. Send the code instead.')),
    );
  } }, icon('copy'), text);
  return copy;
};

export const roomCode = ({ code }: Invitation): HTMLElement => h('p', { className: 'code' }, h('span', {}, t('Room code')), h('b', {}, code));

/** The room before and between battles: everybody at a glance, and what the host has chosen. */
export const lobbyScreen = (view: LobbyView, settings: Settings, mission: MissionDefinition, actions: LobbyActions, voice: HTMLElement): HTMLElement[] => {
  const { isHost, waitingFor, ready } = view;
  const go = isHost
    ? goButton(t('Take off together'), waitingFor.length > 0 ? t('Waiting for {0}', waitingFor.join(', ')) : tell(mission.title), actions.start)
    : goButton(ready ? t('Not ready after all') : t('Ready'), ready ? t('You are ready. Waiting for the host to start.') : t('Press Ready when the host may start.'), () => actions.setReady(!ready));
  go.id = isHost ? 'start' : 'ready';
  go.disabled = isHost && waitingFor.length > 0;
  if (!isHost && ready) go.classList.add('done');
  return [
    isHost && mission.mode === 'teams' ? crews(view, actions) : scrolling('roster', ...tiles(view)),
    scrolling(
      'room',
      roomCode(view.invitation),
      copyLink(view.invitation, t('Copy invite link'), 'copy-link'),
      h('div', { className: 'rows' }, ...(isHost ? rulesOfRoom(settings, mission, actions) : [h('p', {}, view.rivalry ? t('Rivalry is on in battles: {0}.', t('nemeses, streaks, bounties and awards')) : t('The host has turned rivalry off.'))])),
      voice,
    ),
    h(
      'footer',
      {},
      aircraftStrip(settings.aircraft, actions.aircraftChanged),
      h('div', { className: 'start' }, go, go.disabled && button(t('Take off without waiting'), actions.start, 'anyway')),
    ),
  ];
};

const tiles = (view: LobbyView): HTMLElement[] => {
  const pilots = view.pilots.map(({ id }) => ({ id, team: null }));
  const free = Math.max(0, MAX_PILOTS - view.pilots.length);
  return [
    ...view.pilots.map((pilot) => tile(pilot, liveryOf(pilot.id, pilots), view)),
    ...Array.from({ length: free }, (_, i) => h('div', { className: 'free' }, i === 0 ? copyLink(view.invitation, t('Invite a friend'), 'invite') : t('Free place'))),
  ];
};

const tile = ({ id, callsign, model, ready }: Pilot, livery: string, { pilots, rivalry, tallies }: LobbyView, move?: HTMLElement): HTMLElement => {
  const isHost = pilots[0]?.id === id;
  const tally = rivalry && tallies.get(id);
  return h(
    'article',
    { className: 'pilot', style: `--livery:${livery}` },
    h('img', { src: heroOf(model), alt: '' }),
    headline('h3', callsign),
    h('small', {}, AIRCRAFT_SPECS[model].name),
    tally ? h('small', { className: 'tally' }, describeTally(tally)) : null,
    h('p', {}, h('b', { className: isHost || ready ? 'ready' : '' }, isHost ? t('Host') : ready ? t('Ready') : t('Not ready')), move ?? null),
  );
};

/** The host decides who flies on which side, and with how many computer pilots. */
const crews = (view: LobbyView, { assignTeam, planBots }: LobbyActions): HTMLElement => {
  const { pilots, bots } = view;
  const playersIn = (team: Team): Pilot[] => pilots.filter((pilot) => pilot.team === team);
  const players = { gold: playersIn('gold').length, blue: playersIn('blue').length };
  const counts = computerPilots(players, bots);
  const step = (team: Team, sign: '−' | '+'): HTMLElement => {
    const more = sign === '+';
    const wanted = { ...counts, [team]: counts[team] + (more ? 1 : -1) };
    const press = button(sign, () => planBots(wanted), 'tool');
    press.id = `bots-${team}-${more ? 'more' : 'less'}`;
    press.ariaLabel = t(more ? 'One more computer pilot for {0}' : 'One less computer pilot for {0}', teamName(team));
    press.disabled = computerPilots(players, wanted)[team] !== wanted[team];
    return press;
  };
  const crew = (team: Team): HTMLElement => {
    const other: Team = team === 'gold' ? 'blue' : 'gold';
    return h(
      'section',
      { style: `--livery:${TEAM_COLOURS[team]}` },
      h('header', {}, headline('h2', t('{0} team', teamName(team))), h('span', {}, t('{0} aircraft', players[team] + counts[team])), h('div', {}, h('span', {}, t('Computer pilots')), step(team, '−'), h('b', {}, String(counts[team])), step(team, '+'))),
      h(
        'div',
        {},
        ...playersIn(team).map((pilot) => {
          const move = button(t('→ {0}', teamName(other)), () => assignTeam(pilot.id, other), 'move');
          move.id = `move-${pilot.id}`;
          move.ariaLabel = t('Move {0} to {1}', pilot.callsign, teamName(other));
          return tile(pilot, TEAM_COLOURS[team], view, move);
        }),
        ...Array.from({ length: counts[team] }, () => h('div', { className: 'free' }, t('Computer pilot'))),
      ),
    );
  };
  const equal = button(t('Make the teams equal'), () => planBots('equal'), 'plain');
  equal.id = 'bots-equal';
  return scrolling('crews', ...TEAMS.map(crew), bots !== 'equal' && equal);
};

const rulesOfRoom = (settings: Settings, mission: MissionDefinition, { chooseMission, chooseLineUp, skyChanged, changeRules, setRivalry }: LobbyActions): HTMLElement[] => {
  const { rules } = settings;
  const battle = mission.mode !== 'coop';
  const { ladder } = mission;
  return [
    openRow('choose-mission', t('Game'), tell(mission.title), chooseMission),
    openRow('choose-map', t('Map'), tell(WORLD_MAPS[mission.map].name), chooseMission),
    choiceRow<Settings['sky']>({
      id: 'sky',
      label: t('Sky'),
      options: [['mission', t('Set by mission')], ['dawn', t(SKY_NAMES.dawn)], ['noon', t(SKY_NAMES.noon)], ['dusk', t(SKY_NAMES.dusk)], ['night', t(SKY_NAMES.night)], ['storm', t(SKY_NAMES.storm)]],
      current: settings.sky,
      hint: t('Storm: rain below the clouds, sun above them. Inside, radar and rockets lose you, but after {0} seconds ice gives you away.', ICING_SECONDS),
      choose: (sky) => {
        settings.sky = sky;
        skyChanged();
      },
    }),
    ...(ladder
      ? [openRow('line-up', t('Aircraft order'), t('{0} aircraft', lineUp(rules.order, rules.leftOut).length), chooseLineUp), killsRow(rules, changeRules)]
      : battle
        ? [
            choiceRow({ id: 'minutes', label: t('Length'), options: BATTLE_MINUTES.map((minutes) => [minutes, t('{0} min', minutes)] as const), current: rules.minutes, choose: (minutes) => changeRules({ minutes }) }),
            choiceRow({ id: 'points', label: t('Ends at'), options: BATTLE_POINTS.map((points) => [points, points === null ? t('Only time counts') : t('{0} points', points)] as const), current: rules.points, choose: (points) => changeRules({ points }) }),
          ]
        : []),
    ...(battle
      ? [
          switchRow('rewards', t('Rewards'), rules.rewards, (rewards) => changeRules({ rewards }), t('Every kill gives back a quarter of the hull, the rounds and the rockets. Every {0} kills in one life, everything is full again.', FULL_AFTER)),
          rivalryRow(settings.rivalry, setRivalry),
        ]
      : []),
  ];
};

export const killsRow = (rules: BattleRules, changeRules: (rules: Partial<BattleRules>) => void): HTMLElement =>
  choiceRow({ id: 'kills', label: t('Kills each'), options: TOURNAMENT_KILLS.map((kills) => [kills, String(kills)] as const), current: rules.killsEach, hint: t('Kills with every aircraft'), choose: (killsEach) => changeRules({ killsEach }) });

export const rivalryRow = (on: boolean, set: (on: boolean) => void): HTMLElement =>
  switchRow('rivalry', t('Rivalry'), on, set, t('Whoever shoots you down three times in a row becomes your nemesis. Revenge scores an extra point, and so does ending a run of three or more. In a tournament only the honour counts.'));
