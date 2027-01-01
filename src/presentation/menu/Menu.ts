import type { Pilot } from '../../application/GameSimulation';
import type { ConnectionCheck } from '../../application/network';
import { cleanCallsign } from '../../application/protocol';
import { AIRCRAFT_SPECS, PLAYER_MODELS, type PlayerModel } from '../../domain/aircraft/AircraftSpec';
import type { MissionDefinition } from '../../domain/mission/MissionDefinition';
import type { PilotRecord } from '../../domain/mission/PilotRoster';
import type { MissionStatus } from '../../domain/mission/MissionManager';
import { inOrder, lineUp } from '../../domain/mission/ladder';
import { FULL_AFTER } from '../../domain/mission/rewards';
import { CAMPAIGN, missionsOn, nextMission, STANDARD_RULES, withRules, type BattleRules } from '../../domain/mission/missions';
import { WORLD_MAPS } from '../../domain/world/maps';
import { MAP_IDS } from '../../domain/world/maps/WorldMap';
import { h, setText } from '../dom';
import { computerPilots, type BotPlan } from '../../domain/mission/teams';
import { TEAMS, type Team } from '../../domain/shared/Faction';
import { ICING_SECONDS } from '../../domain/world/weather';
import { liveryOf, TEAM_COLOURS, teamName } from '../liveries';
import { LANGUAGES, t, tell, type Language, type Phrase } from '../language/language';
import { shortRung } from '../ladder';
import type { RivalBook, Tally } from '../RivalBook';
import { describeTally, HONOURS } from '../rivalry';
import { BATTLE_MINUTES, BATTLE_POINTS, TOURNAMENT_KILLS, type Quality, type Settings } from '../settings';
import { version } from '../version';

/** What the menu can ask the application to do. */
export interface MenuActions {
  flySolo(mission: MissionDefinition): void;
  openRoom(): void;
  joinRoom(code: string): void;
  checkConnection(): Promise<ConnectionCheck>;
  startInRoom(mission: MissionDefinition): void;
  returnToLobby(): void;
  resume(): void;
  restart(): void;
  leave(): void;
  aircraftChanged(): void;
  setReady(ready: boolean): void;
  assignTeam(pilotId: string, team: Team): void;
  planBots(plan: BotPlan): void;
  skyChanged(): void;
  mapChanged(): void;
  rulesChanged(): void;
  rivalryChanged(): void;
  settingsChanged(): void;
  languageChanged(): void;
  /** Technical notes about this machine and the last flight. */
  report(): string;
}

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

export interface FlightContext {
  readonly mission: MissionDefinition;
  readonly role: 'solo' | 'host' | 'guest';
  /** Null without a room. */
  readonly invitation: Invitation | null;
  readonly pilotId: string;
  readonly waitingFor: readonly string[];
  readonly ready: boolean;
  /** Against friends in this battle over all evenings, by pilot id. */
  readonly tallies: ReadonlyMap<string, Tally>;
}

const KEYS: readonly (readonly [Phrase, Phrase])[] = [
  ['Mouse', 'Aim: the aircraft flies to the yellow ring'],
  ['A / D', 'Roll left or right: hold to spin right round'],
  ['Arrows', 'Stick: turn, climb, dive, loop'],
  ['Left button or F', 'Machine gun'],
  ['Right button or B', 'Rocket: flies to the white crosshair, or to a locked target from the F-16 and the KAAN'],
  ['R', 'Smoke: hides you and shakes off rockets'],
  ['W / S', 'Throttle'],
  ['Q / E', 'Rudder: swing the nose left or right'],
  ['Shift', 'Boost. When you fly alone, also Space'],
  ['Space', 'With friends: hold to talk'],
  ['X', 'Airbrake'],
  ['G', 'Flaps down or up: tighter turns when slow'],
  ['V', 'Change view'],
  ['Middle button', 'Hold to look around. The aircraft flies on'],
  ['C', 'Look back'],
  ['M', 'Sound on or off'],
  ['I', 'Frames per second on or off'],
  ['Esc', 'Pause'],
];

const TOUCH_KEYS: readonly (readonly [Phrase, Phrase])[] = [
  ['Left thumb', 'Stick, anywhere on the left half. Hold it up for a loop'],
  ['Fire, Rocket', 'Hold to shoot. Rockets fly to the white crosshair, those of the F-16 and the KAAN to a locked target'],
  ['Smoke', 'Hides you and shakes off rockets'],
  ['Boost, Brake', 'Hold. Otherwise you fly at full power'],
  ['← →', 'Rudder: swing the nose left or right, for small corrections'],
  ['Flaps', 'Down for tighter turns, but slower. Tap again to raise them'],
  ['Talk', 'With friends and voice chat on: tap to start, tap to stop'],
  ['View', 'Change view'],
  ['Menu', 'Pause'],
];

const CHARACTER: Readonly<Record<PlayerModel, Phrase>> = {
  kestrel: 'Good at everything',
  swift: 'Fast and nimble, but fragile',
  heron: 'Tough, with sixteen rockets, but it turns slowly',
  f16: 'Jet with four homing rockets, one hit each, but it turns wide',
  spitfire: 'Turns tightest of all with hard-hitting cannon, but little ammunition',
  bf109: 'Gains speed quickly, with one precise cannon in the nose, but it turns wider than a Spitfire',
  kaan: 'Fastest of all, and homing rockets need twice as long to lock on to it. Four of its own, but it is a large target',
};

/** Metres that fill the bar. */
const LONGEST_REACH = Math.max(...PLAYER_MODELS.map((model) => AIRCRAFT_SPECS[model].rocket?.reach ?? 0));

const SKIES: readonly (readonly [Settings['sky'], Phrase])[] = [
  ['mission', 'Set by mission'],
  ['dawn', 'Dawn'],
  ['noon', 'Day'],
  ['dusk', 'Sunset'],
  ['night', 'Night'],
  ['storm', 'Storm'],
];

const QUALITIES: readonly (readonly [Quality, Phrase])[] = [
  ['auto', 'Automatic: follows your device'],
  ['high', 'High'],
  ['medium', 'Medium'],
  ['low', 'Low: smoothest'],
];

/** All screens outside the cockpit. */
export class Menu {
  readonly root = h('div', { className: 'menu' });
  private lobbyChoice: MissionDefinition = CAMPAIGN[0]!;

  constructor(
    private readonly settings: Settings,
    private readonly actions: MenuActions,
    /** Microphone and talk button, for rooms with friends. */
    private readonly voice: HTMLElement,
    private readonly rivals: RivalBook,
  ) {}

  hide(): void {
    this.root.hidden = true;
  }

  showTitle(): void {
    this.show(
      h('h1', {}, 'Hava', h('br'), 'Harekatı'),
      this.nameField(),
      button(t('Fly solo'), () => this.showMissions(), 'primary'),
      button(t('Fly with friends'), () => this.showFriends()),
      button(t('Controls and settings'), () => this.showSettings(() => this.showTitle())),
      ...LANGUAGES.filter(([language]) => language !== this.settings.language).map(([language, name]) => {
        const change = button(name, () => this.speak(language, () => this.showTitle()), 'quiet language');
        change.lang = language;
        return change;
      }),
    );
  }

  /** `refresh` shows the same screen again, now in the other language. */
  private speak(language: Language, refresh: () => void): void {
    this.settings.language = language;
    this.actions.languageChanged();
    refresh();
  }

  showMissions(): void {
    const { map, progress } = this.settings;
    const missions = missionsOn(map);
    // The campaign over the bay opens up mission by mission, the cities and battles between players are open to everybody.
    const open = (index: number): boolean => map !== 'bay' || index <= progress || missions[index]?.mode !== 'coop';
    const next = map === 'bay' ? Math.min(progress, CAMPAIGN.length - 1) : 0;
    const done = map === 'bay' ? progress : 0;
    let chosen = missions[next]!;
    /** Alone, the player only sets up tournaments. */
    const planned = (): MissionDefinition => {
      const { killsEach, order, leftOut } = this.settings.rules;
      return chosen.ladder ? withRules(chosen, { ...STANDARD_RULES, killsEach, order, leftOut }) : chosen;
    };
    const briefing = h('p', { className: 'briefing' }, tell(planned().briefing));
    const tournament = this.tournamentPicker(() => (briefing.textContent = tell(planned().briefing)));
    tournament.hidden = !chosen.ladder;
    const rivalry = this.rivalryCheck();
    rivalry.hidden = chosen.mode === 'coop';
    this.show(
      h('h2', {}, t('Choose a mission')),
      this.mapPicker(() => this.showMissions()),
      missionList(missions, chosen, open, (index) => index < done, (mission) => {
        chosen = mission;
        briefing.textContent = tell(planned().briefing);
        tournament.hidden = !mission.ladder;
        rivalry.hidden = mission.mode === 'coop';
      }),
      briefing,
      tournament,
      rivalry,
      this.aircraftPicker(),
      button(t('Take off'), () => this.actions.flySolo(planned()), 'primary'),
      this.back(() => this.showTitle()),
    );
  }

  showFriends(code = '', message = ''): void {
    const input = h('input', {
      id: 'room-code',
      // Turkish would make a capital İ of an i.
      lang: 'en',
      value: code,
      maxLength: 12,
      autocomplete: 'off',
      spellcheck: false,
      placeholder: t('Room code'),
    });
    const problem = h('p', { className: 'problem', role: 'alert', hidden: !message }, tell(message));
    const name = this.nameField();
    /** Friends tell each other apart by name, so nobody flies online without one. */
    const named = (): boolean => {
      if (this.settings.callsign) return true;
      setText(problem, t('Enter your name first. Your friends will see it above your aircraft.'));
      problem.hidden = false;
      name.querySelector('input')?.focus();
      return false;
    };
    const join = (event: Event): void => {
      event.preventDefault();
      if (!named()) return;
      if (input.value.trim()) this.actions.joinRoom(input.value);
      else input.focus();
    };
    this.show(
      h('h2', {}, t('Fly with friends')),
      problem,
      name,
      h('p', {}, t('Open a room and send the link to up to seven friends. You choose the missions, and the game runs in your browser, so keep this tab open.')),
      button(t('Open a room'), () => named() && this.actions.openRoom(), code ? '' : 'primary'),
      h('p', {}, t('Got a code from a friend?')),
      h(
        'form',
        { className: 'join', onsubmit: join },
        h('label', { htmlFor: 'room-code', className: 'sr-only' }, t('Room code')),
        input,
        h('button', { type: 'submit', className: code ? 'primary' : '' }, t('Join')),
      ),
      ...this.connectionTest(),
      this.back(() => this.showTitle()),
    );
  }

  /** Says before the game whether friends can get through, and if not, on whose side it is. */
  private connectionTest(): HTMLElement[] {
    const result = h('p', { id: 'connection-result', role: 'status', hidden: true });
    const test = button(t('Test my connection'), () => {
      test.disabled = true;
      result.hidden = false;
      setText(result, t('This takes a few seconds.'));
      void this.actions.checkConnection().then(({ direct, relays }) => {
        const verdict = relays.some(({ works }) => works)
          ? t('All good: if there is no direct way to a friend, a relay passes the game on.')
          : direct
            ? t('You can connect directly, but no relay answers. With friends on a strict or mobile network it may fail.')
            : t('Your network blocks games between browsers. Try another one, such as a mobile hotspot, or switch off your VPN.');
        setText(result, `${verdict} (${[`direct ${direct ? '+' : '-'}`, ...relays.map(({ name, works }) => `${name} ${works ? '+' : '-'}`)].join(', ')})`);
        test.disabled = false;
      });
    });
    return [test, result];
  }

  /** `problem` is what went wrong before this try. */
  showConnecting(text: Phrase, problem = ''): void {
    this.show(
      h('h2', {}, t(text)),
      problem ? h('p', { className: 'problem', role: 'alert' }, tell(problem)) : null,
      h('p', { className: 'wait' }, problem ? t('Trying again by itself. You can leave this open.') : t('This takes a few seconds.')),
      button(t('Cancel'), () => this.actions.leave()),
    );
  }

  showLobby(lobby: LobbyView): void {
    const roster = h(
      'ul',
      { className: 'roster' },
      ...lobby.pilots.map((pilot, i) => {
        const pilots = lobby.pilots.map((p) => ({ id: p.id, team: null }));
        const tally = lobby.rivalry && lobby.tallies.get(pilot.id);
        const details = [AIRCRAFT_SPECS[pilot.model].name, pilot.team ? t('{0} team', teamName(pilot.team)) : '', i === 0 ? t('host') : '', tally ? describeTally(tally) : ''];
        const state = i === 0 ? null : h('b', { className: pilot.ready ? 'ready' : '' }, pilot.ready ? t('Ready') : t('Not ready'));
        return h('li', { style: `--livery:${liveryOf(pilot.id, pilots)}` }, pilot.callsign, h('small', {}, details.filter(Boolean).join(', ')), state);
      }),
    );
    if (!lobby.isHost) {
      this.show(
        h('h2', {}, t('On the airfield')),
        ...invite(lobby.invitation),
        roster,
        h('p', {}, lobby.rivalry ? t('Rivalry is on in battles: {0}.', t(RIVALRY)) : t('The host has turned rivalry off.')),
        this.voice,
        this.aircraftPicker(),
        ...this.readyButton(lobby.ready),
        button(t('Leave'), () => this.actions.leave()),
      );
      return;
    }
    const choices = missionsOn(this.settings.map);
    if (!choices.includes(this.lobbyChoice)) this.lobbyChoice = choices[0]!;
    const briefing = h('p', { className: 'briefing' }, tell(withRules(this.lobbyChoice, this.settings.rules).briefing));
    const teams = this.teamSetup(lobby);
    teams.hidden = this.lobbyChoice.mode !== 'teams';
    const rules = this.rulesPicker(() => (briefing.textContent = tell(withRules(this.lobbyChoice, this.settings.rules).briefing)));
    rules.show(this.lobbyChoice);
    this.show(
      h('h2', {}, t('Your room')),
      ...invite(lobby.invitation),
      roster,
      this.voice,
      this.aircraftPicker(),
      this.mapPicker(() => this.showLobby(lobby)),
      missionList(choices, this.lobbyChoice, () => true, () => false, (mission) => {
        this.lobbyChoice = mission;
        briefing.textContent = tell(withRules(mission, this.settings.rules).briefing);
        teams.hidden = mission.mode !== 'teams';
        rules.show(mission);
      }),
      briefing,
      rules.root,
      teams,
      this.skyPicker(),
      ...this.takeOffButtons(lobby.waitingFor),
      button(t('Close the room'), () => this.actions.leave()),
    );
  }

  private readyButton(ready: boolean): HTMLElement[] {
    const toggle = button(ready ? t('Not ready after all') : t('Ready'), () => this.actions.setReady(!ready), ready ? '' : 'primary');
    toggle.id = 'ready';
    return [toggle, h('p', { className: ready ? 'wait' : '' }, ready ? t('You are ready. Waiting for the host to start.') : t('Press Ready when the host may start.'))];
  }

  private takeOffButtons(waitingFor: readonly string[]): HTMLElement[] {
    const start = (): void => this.actions.startInRoom(this.lobbyChoice);
    if (waitingFor.length === 0) return [button(t('Take off together'), start, 'primary')];
    const wait = button(t('Waiting for {0}', waitingFor.join(', ')), start, 'primary');
    wait.disabled = true;
    return [wait, button(t('Take off without waiting'), start)];
  }

  /** The host decides who flies on which side, and with how many computer pilots. */
  private teamSetup({ pilots, bots }: LobbyView): HTMLElement {
    const playersIn = (team: Team): Pilot[] => pilots.filter((pilot) => pilot.team === team);
    const players = { gold: playersIn('gold').length, blue: playersIn('blue').length };
    const counts = computerPilots(players, bots);
    const stepper = (team: Team, sign: '−' | '+'): HTMLElement => {
      const more = sign === '+';
      const wanted = { ...counts, [team]: counts[team] + (more ? 1 : -1) };
      const step = button(sign, () => this.actions.planBots(wanted));
      step.id = `bots-${team}-${more ? 'more' : 'less'}`;
      step.ariaLabel = t(more ? 'One more computer pilot for {0}' : 'One less computer pilot for {0}', teamName(team));
      step.disabled = computerPilots(players, wanted)[team] !== wanted[team];
      return step;
    };
    const crew = (team: Team): HTMLElement => {
      const other = teamName(team === 'gold' ? 'blue' : 'gold');
      return h(
        'section',
        { style: `--livery:${TEAM_COLOURS[team]}` },
        h('h3', {}, t('{0} team', teamName(team)), h('small', {}, t('{0} aircraft', players[team] + counts[team]))),
        ...playersIn(team).map(({ id, callsign }) => {
          const move = button(t('To {0}', other), () => this.actions.assignTeam(id, team === 'gold' ? 'blue' : 'gold'));
          move.id = `move-${id}`;
          move.ariaLabel = t('Move {0} to {1}', callsign, other);
          return h('div', {}, h('span', {}, callsign), move);
        }),
        h(
          'div',
          {},
          h('span', {}, t('Computer pilots')),
          stepper(team, '−'),
          h('b', {}, String(counts[team])),
          stepper(team, '+'),
        ),
      );
    };
    return h(
      'fieldset',
      { className: 'crews' },
      h('legend', {}, t('Teams')),
      ...TEAMS.map(crew),
      bots === 'equal'
        ? h('p', {}, t('Computer pilots keep the teams equal until you change a number.'))
        : button(t('Make the teams equal'), () => this.actions.planBots('equal')),
    );
  }

  showPause(context: FlightContext): void {
    const back = (): void => this.showPause(context);
    this.show(
      h('h2', {}, context.role === 'solo' ? t('Paused') : t('Menu')),
      context.role === 'solo' ? h('p', {}, tell(context.mission.title)) : h('p', {}, t('The battle goes on while this menu is open.')),
      ...(context.invitation ? invite(context.invitation) : []),
      button(t('Back to the cockpit'), () => this.actions.resume(), 'primary'),
      context.role === 'solo' ? button(t('Restart mission'), () => this.actions.restart()) : null,
      // A tournament hands out the aircraft itself.
      context.mission.ladder ? null : button(t('Change aircraft'), () => this.showHangar(back)),
      context.role === 'solo' ? null : this.voice,
      context.role === 'guest' || context.mission.mode === 'coop'
        ? null
        : button(this.settings.rivalry ? t('Turn rivalry off') : t('Turn rivalry on'), () => {
            this.settings.rivalry = !this.settings.rivalry;
            this.actions.rivalryChanged();
            this.showPause(context);
          }),
      button(t('Controls and settings'), () => this.showSettings(back)),
      button(t('Not turning, or stuttering?'), () => this.showReport(back)),
      context.role === 'host' ? button(t('Return everyone to the lobby'), () => this.actions.returnToLobby()) : null,
      button(context.role === 'solo' ? t('Quit to menu') : t('Leave the room'), () => this.actions.leave()),
    );
  }

  /** Another aircraft without leaving the battle. */
  private showHangar(back: () => void): void {
    this.show(
      h('h2', {}, t('Change aircraft')),
      h('p', {}, t('You get it at once when you fly low over the runway, with the damage of the old one. Otherwise you get it after your next loss, as good as new.')),
      this.aircraftPicker(),
      button(t('Back to the cockpit'), () => this.actions.resume(), 'primary'),
      this.back(back),
    );
  }

  showDebrief(context: FlightContext, status: MissionStatus): void {
    const won = status.phase === 'completed';
    const next = nextMission(context.mission);
    const versus = context.mission.mode !== 'coop';
    const scoreOf = (p: PilotRecord): number => (versus ? p.points : p.kills + p.structures);
    const ranked = [...status.pilots].sort((a, b) => scoreOf(b) - scoreOf(a));
    const teams = [...status.teams].sort((a, b) => b.points - a.points);
    const winners = teams[0]?.team ?? null;
    const { ladder } = status;
    if (winners) ranked.sort((a, b) => Number(b.team === winners) - Number(a.team === winners));
    const best = winners ? ranked.some((p) => p.id === context.pilotId && p.team === winners) : ranked[0]?.id === context.pilotId;
    const winner = winners ? t('{0} team', teamName(winners)) : (ranked[0]?.callsign ?? t('Nobody'));
    const title = versus ? (best ? (winners ? t('Your team wins') : ladder ? t('You win the tournament') : t('You win')) : t('{0} wins', winner)) : won ? t('Mission complete') : t('Mission failed');
    const minutes = Math.floor(status.elapsed / 60);
    const seconds = String(Math.floor(status.elapsed % 60)).padStart(2, '0');
    this.show(
      h('h2', { className: (versus ? best : won) ? 'won' : 'lost' }, title),
      h('p', {}, t('{0}, {1} in the air', tell(context.mission.title), `${minutes}:${seconds}`)),
      winners ? h('p', { className: 'result' }, teams.map(({ team, points }) => `${teamName(team)} ${points}`).join(', ')) : null,
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', {}, t('Pilot')), versus ? h('th', {}, ladder ? t('Reached') : t('Points')) : null, h('th', {}, ladder ? t('Kills') : t('Aircraft')), versus ? null : h('th', {}, t('Targets')), h('th', {}, t('Lost')))),
        h(
          'tbody',
          {},
          ...ranked.map((p) =>
            h(
              'tr',
              { style: `--livery:${liveryOf(p.id, status.pilots)}` },
              h('th', {}, p.callsign),
              versus ? h('td', {}, ladder ? shortRung(ladder, p.points) : String(p.points)) : null,
              h('td', {}, String(p.kills)),
              versus ? null : h('td', {}, String(p.structures)),
              h('td', {}, String(p.losses)),
            ),
          ),
        ),
      ),
      ...this.honours(context, status),
      ...this.debriefButtons(context, won, next),
      context.role === 'solo' ? null : this.voice,
      this.aircraftPicker(),
    );
  }

  /** Titles of this battle, and the score of all evenings. */
  private honours({ tallies, pilotId }: FlightContext, { rivalry, pilots }: MissionStatus): (HTMLElement | null)[] {
    if (!rivalry) return [];
    const nameOf = (id: string): string => (id === pilotId ? t('You') : (pilots.find((p) => p.id === id)?.callsign ?? ''));
    const awards = rivalry.awards.filter(({ id }) => nameOf(id));
    const history = pilots.flatMap(({ id, callsign }) => {
      const tally = tallies.get(id);
      return tally ? [describeTally(tally, callsign)] : [];
    });
    return [
      awards.length > 0
        ? h('ul', { className: 'awards' }, ...awards.map(({ honour, id, value }) => h('li', { style: `--livery:${liveryOf(id, pilots)}` }, h('b', {}, t(HONOURS[honour].title)), h('span', {}, nameOf(id)), h('small', {}, HONOURS[honour].describe(value)))))
        : null,
      history.length > 0 ? h('p', { className: 'history' }, t('All evenings so far: {0}.', history.join(', '))) : null,
    ];
  }

  private debriefButtons(context: FlightContext, won: boolean, next: MissionDefinition | undefined): (HTMLElement | null)[] {
    if (context.role === 'guest') {
      return [
        ...this.readyButton(context.ready),
        button(t('Leave the room'), () => this.actions.leave()),
      ];
    }
    const goOn = context.role === 'solo' ? this.actions.flySolo : this.actions.startInRoom;
    const canGoOn = won && next !== undefined && context.mission.mode === 'coop';
    const { waitingFor } = context;
    return [
      waitingFor.length > 0 ? h('p', {}, t('Not ready yet: {0}', waitingFor.join(', '))) : null,
      canGoOn ? button(t('Next: {0}', tell(next.title)), () => goOn(next), 'primary') : null,
      won && !next && context.mission.mode === 'coop' ? h('p', {}, t('The sky is clear. That was the last mission on this map, so try another one.')) : null,
      button(t('Fly again'), () => goOn(context.mission), canGoOn ? '' : 'primary'),
      context.role === 'host'
        ? button(t('Back to the lobby'), () => this.actions.returnToLobby())
        : button(t('Quit to menu'), () => this.actions.leave()),
    ];
  }

  showSettings(back: () => void): void {
    const { settings } = this;
    const slider = (id: string, label: string, min: number, max: number, value: number, set: (v: number) => void): HTMLElement =>
      h(
        'div',
        { className: 'field' },
        h('label', { htmlFor: id }, label),
        h('input', {
          id,
          type: 'range',
          min: String(min),
          max: String(max),
          step: '0.05',
          value: String(value),
          oninput: (e) => {
            set(Number((e.target as HTMLInputElement).value));
            this.actions.settingsChanged();
          },
        }),
      );
    const check = (label: string, checked: boolean, set: (on: boolean) => void): HTMLElement =>
      h(
        'label',
        { className: 'check' },
        h('input', {
          type: 'checkbox',
          checked,
          onchange: (e) => {
            set((e.target as HTMLInputElement).checked);
            this.actions.settingsChanged();
          },
        }),
        label,
      );
    const touch = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
    this.show(
      h('h2', {}, t('Controls and settings')),
      h('dl', { className: 'keys' }, ...(touch ? TOUCH_KEYS : KEYS).flatMap(([key, action]) => [h('dt', {}, t(key)), h('dd', {}, t(action))])),
      h(
        'div',
        { className: 'field' },
        h('label', { htmlFor: 'language' }, t('Language')),
        h(
          'select',
          { id: 'language', onchange: (e) => this.speak((e.target as HTMLSelectElement).value as Language, () => this.showSettings(back)) },
          ...LANGUAGES.map(([language, name]) => h('option', { value: language, lang: language, selected: language === settings.language }, name)),
        ),
      ),
      h(
        'div',
        { className: 'field' },
        h('label', { htmlFor: 'quality' }, t('Graphics')),
        h(
          'select',
          {
            id: 'quality',
            onchange: (e) => {
              settings.quality = (e.target as HTMLSelectElement).value as Quality;
              this.actions.settingsChanged();
            },
          },
          ...QUALITIES.map(([value, label]) => h('option', { value, selected: value === settings.quality }, t(label))),
        ),
      ),
      slider('sensitivity', t('Mouse sensitivity'), 0.4, 2, settings.sensitivity, (v) => (settings.sensitivity = v)),
      slider('volume', t('Volume'), 0, 1, settings.volume, (v) => (settings.volume = v)),
      check(touch ? t('Pulling the stick down raises the nose') : t('Mouse down raises the nose'), settings.invertY, (on) => (settings.invertY = on)),
      touch ? null : check(t('A and D turn the aircraft instead of rolling it'), settings.keysTurn, (on) => (settings.keysTurn = on)),
      check(t('Bright flash of explosions and lightning'), settings.flashes, (on) => (settings.flashes = on)),
      check(t('Show frames per second (FPS) while flying'), settings.showSpeed, (on) => (settings.showSpeed = on)),
      button(t('Your rivals'), () => this.showRivals(() => this.showSettings(back))),
      button(t('Report a problem'), () => this.showReport(() => this.showSettings(back))),
      this.back(back),
    );
  }

  /** The score against every friend, and how to take it to another browser. */
  private showRivals(back: () => void, message = ''): void {
    const { rivals } = this;
    const backup = h('textarea', { className: 'report', readOnly: true, rows: 3, value: rivals.backup(), ariaLabel: t('Backup code') });
    const code = h('textarea', { id: 'restore', className: 'report', rows: 3, placeholder: t('Paste a backup code here'), ariaLabel: t('Backup code from another browser') });
    let sure = false;
    const forget = button(t('Forget all rivals'), () => {
      if (sure) {
        rivals.forget();
        this.showRivals(back, t('All forgotten.'));
      } else {
        sure = true;
        setText(forget, t('Really forget all? This cannot be undone'));
      }
    });
    this.show(
      h('h2', {}, t('Your rivals')),
      message ? h('p', { className: 'result', role: 'status' }, message) : null,
      rivals.rivals.length > 0
        ? h(
            'table',
            {},
            h('thead', {}, h('tr', {}, h('th', {}, t('Friend')), h('th', {}, t('You shot down')), h('th', {}, t('Shot you down')))),
            h('tbody', {}, ...rivals.rivals.map(({ name, won, lost }) => h('tr', { style: '--livery:transparent' }, h('th', {}, name), h('td', {}, String(won)), h('td', {}, String(lost))))),
          )
        : h('p', {}, t('Nobody yet. Fly a battle with friends while rivalry is on.')),
      h('p', {}, t('This score is kept in this browser only. To move it to another device, or to be safe, copy the code and keep it.')),
      backup,
      copyButton(t('Copy the backup code'), backup),
      code,
      button(t('Restore from the code'), () => this.showRivals(back, rivals.restore(code.value) ? t('Restored.') : t('This is not a backup code.'))),
      rivals.rivals.length > 0 ? forget : null,
      this.back(back),
    );
  }

  /** What the game noticed about this machine and the last minute of flight, for the player to send on. */
  private showReport(back: () => void): void {
    const text = h('textarea', { className: 'report', readOnly: true, rows: 9, value: this.actions.report(), ariaLabel: t('Report') });
    this.show(
      h('h2', {}, t('Report a problem')),
      h('p', {}, t('If the aircraft does not turn or the game stutters: fly until it happens, open this page at once and send the report to the friend who runs the game.')),
      h('p', {}, t('It covers the last minute of flight, your browser and your graphics card. It is only sent if you send it.')),
      text,
      copyButton(t('Copy the report'), text, 'primary'),
      this.back(back),
    );
  }

  private aircraftPicker(): HTMLElement {
    const { settings } = this;
    const bar = (label: string, share: number): HTMLElement =>
      h('span', { className: 'stat' }, label, h('span', { className: 'bar' }, h('i', { style: `width:${Math.round(share * 100)}%` })));
    return h(
      'fieldset',
      { className: 'aircraft' },
      h('legend', {}, t('Your aircraft')),
      ...PLAYER_MODELS.map((model) => {
        const { name, flight, maxHealth, maxRockets, gun, rocket } = AIRCRAFT_SPECS[model];
        return h(
          'label',
          {},
          h('input', {
            id: `aircraft-${model}`,
            type: 'radio',
            name: 'aircraft',
            checked: model === settings.aircraft,
            onchange: () => {
              settings.aircraft = model;
              this.actions.aircraftChanged();
            },
          }),
          h('b', {}, name),
          h('small', {}, t(CHARACTER[model])),
          h(
            'span',
            { className: 'stats' },
            bar(t('Speed'), (flight.boostSpeed - 90) / 82),
            bar(t('Turning'), (flight.maxLoad / flight.cornerSpeed - 0.06) / 0.055),
            bar(t('Armour'), maxHealth / 165),
            bar(t('Rockets'), maxRockets / 16),
            bar(t('Range'), Math.max(gun.range, rocket?.reach ?? 0) / LONGEST_REACH),
          ),
        );
      }),
    );
  }

  private skyPicker(): HTMLElement {
    const { settings } = this;
    const note = h('p', {}, t('Rain below the clouds, sun above them. Inside, radar and rockets lose you, but after {0} seconds ice gives you away.', ICING_SECONDS));
    const show = (): void => void (note.hidden = settings.sky !== 'storm');
    show();
    const picker = chips('sky', t('Time of day'), SKIES.map(([sky, name]) => [sky, t(name)] as const), settings.sky, (sky) => {
      settings.sky = sky;
      show();
      this.actions.skyChanged();
    });
    return h('div', { className: 'rivalry' }, picker, note);
  }

  /** How long a battle in the host's room lasts. A tournament has another choice than the other battles. */
  private rulesPicker(changed: () => void): { root: HTMLElement; show: (mission: MissionDefinition) => void } {
    const { settings } = this;
    const change = (rules: Partial<BattleRules>): void => this.changeRules(rules, changed);
    const battle = h(
      'div',
      { className: 'rules' },
      chips('minutes', t('Length of the battle'), BATTLE_MINUTES.map((minutes) => [String(minutes), t('{0} min', minutes)] as const), String(settings.rules.minutes), (choice) => change({ minutes: Number(choice) })),
      chips('points', t('Points to win'), BATTLE_POINTS.map((points) => [String(points), points === null ? t('Only time counts') : String(points)] as const), String(settings.rules.points), (choice) =>
        change({ points: choice === 'null' ? null : Number(choice) }),
      ),
    );
    const tournament = this.tournamentPicker(changed);
    const rewards = h(
      'div',
      { className: 'rivalry' },
      h(
        'label',
        { className: 'check' },
        h('input', { id: 'rewards', type: 'checkbox', checked: settings.rules.rewards, onchange: (e) => change({ rewards: (e.target as HTMLInputElement).checked }) }),
        t('Rewards: kills repair and rearm'),
      ),
      h('p', {}, t('Every kill gives back a quarter of the hull, the rounds and the rockets. Every {0} kills in one life, everything is full again.', FULL_AFTER)),
    );
    const rivalry = this.rivalryCheck();
    return {
      root: h('div', {}, battle, tournament, rewards, rivalry),
      show: ({ mode, ladder }) => {
        battle.hidden = mode === 'coop' || ladder !== undefined;
        tournament.hidden = ladder === undefined;
        rewards.hidden = mode === 'coop';
        rivalry.hidden = mode === 'coop';
      },
    };
  }

  private changeRules(rules: Partial<BattleRules>, changed: () => void): void {
    this.settings.rules = { ...this.settings.rules, ...rules };
    this.actions.rulesChanged();
    changed();
  }

  /** Which aircraft are in the tournament, one after the other, and how many kills each one takes. */
  private tournamentPicker(changed: () => void): HTMLElement {
    const { rules } = this.settings;
    let order = [...inOrder(rules.order)];
    const inside = lineUp(rules.order, rules.leftOut);
    const choose = (): void => {
      number();
      this.changeRules({ order, leftOut: order.filter((model) => !rows.get(model)!.input.checked) }, changed);
    };
    const move = (model: PlayerModel, by: -1 | 1): void => {
      const from = order.indexOf(model);
      const rest = order.filter((each) => each !== model);
      order = [...rest.slice(0, from + by), model, ...rest.slice(from + by)];
      list.append(...order.map((each) => rows.get(each)!.root));
      choose();
      const { earlier, later } = rows.get(model)!;
      const [pressed, other] = by < 0 ? [earlier, later] : [later, earlier];
      (pressed.disabled ? other : pressed).focus();
    };
    const arrow = (model: PlayerModel, by: -1 | 1): HTMLButtonElement => {
      const step = button(by < 0 ? '↑' : '↓', () => move(model, by));
      step.id = `tournament-${model}-${by < 0 ? 'earlier' : 'later'}`;
      step.ariaLabel = t(by < 0 ? '{0} earlier' : '{0} later', AIRCRAFT_SPECS[model].name);
      return step;
    };
    const rows = new Map(
      order.map((model) => {
        const place = h('b', {});
        const input = h('input', { id: `tournament-${model}`, type: 'checkbox', checked: inside.includes(model), onchange: choose });
        const [earlier, later] = [arrow(model, -1), arrow(model, 1)];
        return [model, { root: h('li', {}, h('label', { className: 'check' }, input, place, AIRCRAFT_SPECS[model].name), earlier, later), place, input, earlier, later }];
      }),
    );
    const number = (): void => {
      const taking = order.filter((model) => rows.get(model)!.input.checked);
      for (const [i, model] of order.entries()) {
        const { root, place, input, earlier, later } = rows.get(model)!;
        root.className = input.checked ? 'inside' : '';
        setText(place, input.checked ? String(taking.indexOf(model) + 1) : '');
        // The last aircraft has to stay.
        input.disabled = taking.length === 1 && input.checked;
        earlier.disabled = i === 0;
        later.disabled = i === order.length - 1;
      }
    };
    const list = h('ol', { className: 'line-up' }, ...[...rows.values()].map(({ root }) => root));
    number();
    return h(
      'div',
      { className: 'rules' },
      h('fieldset', { className: 'chips' }, h('legend', {}, t('Aircraft in the tournament, in this order')), list),
      chips('kills', t('Kills with every aircraft'), TOURNAMENT_KILLS.map((kills) => [String(kills), String(kills)] as const), String(rules.killsEach), (choice) => this.changeRules({ killsEach: Number(choice) }, changed)),
    );
  }

  private rivalryCheck(): HTMLElement {
    return h(
      'div',
      { className: 'rivalry' },
      h(
        'label',
        { className: 'check' },
        h('input', {
          id: 'rivalry',
          type: 'checkbox',
          checked: this.settings.rivalry,
          onchange: (e) => {
            this.settings.rivalry = (e.target as HTMLInputElement).checked;
            this.actions.rivalryChanged();
          },
        }),
        t('Rivalry: {0}', t(RIVALRY)),
      ),
      h('p', {}, t('Whoever shoots you down three times in a row becomes your nemesis. Revenge scores an extra point, and so does ending a run of three or more. In a tournament only the honour counts.')),
    );
  }

  /** Other maps have other missions, so `refresh` has to show the screen again. */
  private mapPicker(refresh: () => void): HTMLElement {
    const { settings } = this;
    const maps = MAP_IDS.map((id) => [id, tell(WORLD_MAPS[id].name)] as const);
    return chips('map', t('Map'), maps, settings.map, (map) => {
      settings.map = map;
      this.actions.mapChanged();
      refresh();
      this.root.querySelector<HTMLElement>(`#map-${map}`)?.focus();
    });
  }

  private nameField(): HTMLElement {
    return h(
      'div',
      { className: 'field' },
      h('label', { htmlFor: 'callsign' }, t('Your name')),
      h('input', {
        id: 'callsign',
        value: this.settings.callsign,
        maxLength: 14,
        autocomplete: 'off',
        spellcheck: false,
        placeholder: t('Shown to other players'),
        oninput: (e) => {
          const { value } = e.target as HTMLInputElement;
          this.settings.callsign = value.trim() ? cleanCallsign(value) : '';
          this.actions.settingsChanged();
        },
      }),
    );
  }

  private back(action: () => void): HTMLButtonElement {
    return button(t('Back'), action, 'quiet');
  }

  private show(...content: (Node | null)[]): void {
    // A roster that changes redraws the lobby. Keep the place of someone who is choosing right now.
    const focused = this.root.contains(document.activeElement) ? document.activeElement?.id : '';
    const { scrollTop } = this.root;
    const titleOf = (): string => this.root.querySelector('h1, h2')?.textContent ?? '';
    const before = this.root.hidden ? '' : titleOf();
    this.root.hidden = false;
    this.root.replaceChildren(h('div', { className: 'sheet' }, ...content, h('p', { className: 'version' }, version())));
    const again = focused ? document.getElementById(focused) : null;
    again?.focus({ preventScroll: true });
    // Not every browser focuses a button that is tapped, so the title tells whether this is the same screen.
    this.root.scrollTop = titleOf() === before ? scrollTop : 0;
  }
}

const button = (label: string, action: () => void, className = ''): HTMLButtonElement =>
  h('button', { type: 'button', className, onclick: action }, label);

const invite = ({ code, link }: Invitation): HTMLElement[] => {
  const copy = button(t('Copy invite link'), () => {
    void navigator.clipboard.writeText(link).then(
      () => (copy.textContent = t('Link copied')),
      () => (copy.textContent = t('Copying is blocked. Send the code instead.')),
    );
  });
  return [h('p', { className: 'code' }, h('span', {}, t('Room code')), h('b', {}, code)), copy];
};

/** Copies what is in the field, or says how to do it by hand. */
const copyButton = (label: string, text: HTMLTextAreaElement, className = ''): HTMLButtonElement => {
  const copy = button(label, () => {
    const copied = (): void => setText(copy, t('Copied. Now paste it into a message'));
    const byHand = (): void => {
      text.select();
      setText(copy, document.execCommand('copy') ? t('Copied. Now paste it into a message') : t('Select the text above and copy it'));
    };
    if (navigator.clipboard) navigator.clipboard.writeText(text.value).then(copied, byHand);
    else byHand();
  }, className);
  return copy;
};

const RIVALRY: Phrase = 'nemeses, streaks, bounties and awards';

const modeNote = (mode: MissionDefinition['mode']): string => (mode === 'coop' ? '' : t(mode === 'versus' ? 'Everyone against everyone' : 'Gold against Blue'));

const missionList = (
  missions: readonly MissionDefinition[],
  chosen: MissionDefinition,
  unlocked: (index: number) => boolean,
  done: (index: number) => boolean,
  choose: (mission: MissionDefinition) => void,
): HTMLElement =>
  h(
    'fieldset',
    { className: 'missions' },
    h('legend', { className: 'sr-only' }, t('Mission')),
    ...missions.map((mission, i) =>
      h(
        'label',
        { className: unlocked(i) ? '' : 'locked' },
        h('input', {
          type: 'radio',
          name: 'mission',
          checked: mission === chosen,
          disabled: !unlocked(i),
          onchange: () => choose(mission),
        }),
        h('span', {}, tell(mission.title)),
        h('small', {}, unlocked(i) ? (done(i) ? t('Completed') : modeNote(mission.mode)) : t('Locked')),
      ),
    ),
  );

/** A few short choices in a row. */
const chips = <T extends string>(
  name: string,
  title: string,
  options: readonly (readonly [T, string])[],
  current: T,
  onChoose: (choice: T) => void,
): HTMLElement =>
  h(
    'fieldset',
    { className: 'chips' },
    h('legend', {}, title),
    ...options.map(([value, label]) =>
      h(
        'label',
        {},
        h('input', { id: `${name}-${value}`, type: 'radio', name, checked: value === current, onchange: () => onChoose(value) }),
        label,
      ),
    ),
  );
