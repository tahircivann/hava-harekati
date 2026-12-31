import type { Pilot } from '../../application/GameSimulation';
import { cleanCallsign } from '../../application/protocol';
import { AIRCRAFT_SPECS, PLAYER_MODELS, type PlayerModel } from '../../domain/aircraft/AircraftSpec';
import type { MissionDefinition } from '../../domain/mission/MissionDefinition';
import type { PilotRecord } from '../../domain/mission/PilotRoster';
import type { MissionStatus } from '../../domain/mission/MissionManager';
import { FULL_AFTER } from '../../domain/mission/rewards';
import { CAMPAIGN, missionsOn, nextMission, withRules, type BattleRules } from '../../domain/mission/missions';
import { WORLD_MAPS } from '../../domain/world/maps';
import { MAP_IDS } from '../../domain/world/maps/WorldMap';
import { h, setText } from '../dom';
import { computerPilots, type BotPlan } from '../../domain/mission/teams';
import { TEAMS, type Team } from '../../domain/shared/Faction';
import { liveryOf, TEAM_COLOURS, TEAM_NAMES } from '../liveries';
import { shortRung } from '../ladder';
import type { RivalBook, Tally } from '../RivalBook';
import { describeTally, HONOURS } from '../rivalry';
import { BATTLE_MINUTES, BATTLE_POINTS, TOURNAMENT_KILLS, type Quality, type Settings } from '../settings';
import { VERSION } from '../version';

/** What the menu can ask the application to do. */
export interface MenuActions {
  flySolo(mission: MissionDefinition): void;
  openRoom(): void;
  joinRoom(code: string): void;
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
  /** Technical notes about this machine and the last flight. */
  report(): string;
}

export interface LobbyView {
  readonly code: string;
  readonly inviteLink: string;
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
  readonly pilotId: string;
  readonly waitingFor: readonly string[];
  readonly ready: boolean;
  /** Against friends in this battle over all evenings, by pilot id. */
  readonly tallies: ReadonlyMap<string, Tally>;
}

const KEYS: readonly (readonly [string, string])[] = [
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
  ['C', 'Look back'],
  ['M', 'Sound on or off'],
  ['I', 'Frames per second on or off'],
  ['Esc', 'Pause'],
];

const TOUCH_KEYS: readonly (readonly [string, string])[] = [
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

const CHARACTER: Readonly<Record<PlayerModel, string>> = {
  kestrel: 'Good at everything',
  swift: 'Fast and nimble, but fragile',
  heron: 'Tough, with sixteen rockets, but it turns slowly',
  f16: 'Jet with four homing rockets, one hit each, but it turns wide',
  spitfire: 'Turns tightest of all with hard-hitting cannon, but little ammunition',
  bf109: 'Gains speed quickly, with one precise cannon in the nose, but it turns wider than a Spitfire',
  kaan: 'Fastest of all, and homing rockets need twice as long to lock on to it. Four of its own, but it is a large target',
};

const SKIES: readonly (readonly [Settings['sky'], string])[] = [
  ['mission', 'Set by mission'],
  ['dawn', 'Dawn'],
  ['noon', 'Day'],
  ['dusk', 'Sunset'],
  ['night', 'Night'],
];

const QUALITIES: readonly (readonly [Quality, string])[] = [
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
      button('Fly solo', () => this.showMissions(), 'primary'),
      button('Fly with friends', () => this.showFriends()),
      button('Controls and settings', () => this.showSettings(() => this.showTitle())),
    );
  }

  showMissions(): void {
    const { map, progress } = this.settings;
    const missions = missionsOn(map);
    // The campaign over the bay opens up mission by mission, the cities and battles between players are open to everybody.
    const open = (index: number): boolean => map !== 'bay' || index <= progress || missions[index]?.mode !== 'coop';
    const next = map === 'bay' ? Math.min(progress, CAMPAIGN.length - 1) : 0;
    const done = map === 'bay' ? progress : 0;
    let chosen = missions[next]!;
    const briefing = h('p', { className: 'briefing' }, chosen.briefing);
    const rivalry = this.rivalryCheck();
    rivalry.hidden = chosen.mode === 'coop';
    this.show(
      h('h2', {}, 'Choose a mission'),
      this.mapPicker(() => this.showMissions()),
      missionList(missions, chosen, open, (index) => index < done, (mission) => {
        chosen = mission;
        briefing.textContent = mission.briefing;
        rivalry.hidden = mission.mode === 'coop';
      }),
      briefing,
      rivalry,
      this.aircraftPicker(),
      button('Take off', () => this.actions.flySolo(chosen), 'primary'),
      this.back(() => this.showTitle()),
    );
  }

  showFriends(code = '', message = ''): void {
    const input = h('input', {
      id: 'room-code',
      value: code,
      maxLength: 12,
      autocomplete: 'off',
      spellcheck: false,
      placeholder: 'Room code',
    });
    const problem = h('p', { className: 'problem', role: 'alert', hidden: !message }, message);
    const name = this.nameField();
    /** Friends tell each other apart by name, so nobody flies online without one. */
    const named = (): boolean => {
      if (this.settings.callsign) return true;
      setText(problem, 'Enter your name first. Your friends will see it above your aircraft.');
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
      h('h2', {}, 'Fly with friends'),
      problem,
      name,
      h('p', {}, 'Open a room and send the link to up to seven friends. You choose the missions, and the game runs in your browser, so keep this tab open.'),
      button('Open a room', () => named() && this.actions.openRoom(), code ? '' : 'primary'),
      h('p', {}, 'Got a code from a friend?'),
      h(
        'form',
        { className: 'join', onsubmit: join },
        h('label', { htmlFor: 'room-code', className: 'sr-only' }, 'Room code'),
        input,
        h('button', { type: 'submit', className: code ? 'primary' : '' }, 'Join'),
      ),
      this.back(() => this.showTitle()),
    );
  }

  /** `problem` is what went wrong before this try. */
  showConnecting(text: string, problem = ''): void {
    this.show(
      h('h2', {}, text),
      problem ? h('p', { className: 'problem', role: 'alert' }, problem) : null,
      h('p', { className: 'wait' }, problem ? 'Trying again by itself. You can leave this open.' : 'This takes a few seconds.'),
      button('Cancel', () => this.actions.leave()),
    );
  }

  showLobby(lobby: LobbyView): void {
    const roster = h(
      'ul',
      { className: 'roster' },
      ...lobby.pilots.map((pilot, i) => {
        const pilots = lobby.pilots.map((p) => ({ id: p.id, team: null }));
        const tally = lobby.rivalry && lobby.tallies.get(pilot.id);
        const details = [AIRCRAFT_SPECS[pilot.model].name, pilot.team ? `${TEAM_NAMES[pilot.team]} team` : '', i === 0 ? 'host' : '', tally ? describeTally(tally) : ''];
        const state = i === 0 ? null : h('b', { className: pilot.ready ? 'ready' : '' }, pilot.ready ? 'Ready' : 'Not ready');
        return h('li', { style: `--livery:${liveryOf(pilot.id, pilots)}` }, pilot.callsign, h('small', {}, details.filter(Boolean).join(', ')), state);
      }),
    );
    if (!lobby.isHost) {
      this.show(
        h('h2', {}, 'On the airfield'),
        roster,
        h('p', {}, lobby.rivalry ? `Rivalry is on in battles: ${RIVALRY}.` : 'The host has turned rivalry off.'),
        this.voice,
        this.aircraftPicker(),
        ...this.readyButton(lobby.ready),
        button('Leave', () => this.actions.leave()),
      );
      return;
    }
    const choices = missionsOn(this.settings.map);
    if (!choices.includes(this.lobbyChoice)) this.lobbyChoice = choices[0]!;
    const briefing = h('p', { className: 'briefing' }, withRules(this.lobbyChoice, this.settings.rules).briefing);
    const teams = this.teamSetup(lobby);
    teams.hidden = this.lobbyChoice.mode !== 'teams';
    const rules = this.rulesPicker(() => (briefing.textContent = withRules(this.lobbyChoice, this.settings.rules).briefing));
    rules.show(this.lobbyChoice);
    const copy = button('Copy invite link', () => {
      void navigator.clipboard.writeText(lobby.inviteLink).then(
        () => (copy.textContent = 'Link copied'),
        () => (copy.textContent = 'Copying is blocked. Send the code instead.'),
      );
    });
    this.show(
      h('h2', {}, 'Your room'),
      h('p', { className: 'code' }, h('span', {}, 'Code'), h('b', {}, lobby.code)),
      copy,
      roster,
      this.voice,
      this.aircraftPicker(),
      this.mapPicker(() => this.showLobby(lobby)),
      missionList(choices, this.lobbyChoice, () => true, () => false, (mission) => {
        this.lobbyChoice = mission;
        briefing.textContent = withRules(mission, this.settings.rules).briefing;
        teams.hidden = mission.mode !== 'teams';
        rules.show(mission);
      }),
      briefing,
      rules.root,
      teams,
      this.skyPicker(),
      ...this.takeOffButtons(lobby.waitingFor),
      button('Close the room', () => this.actions.leave()),
    );
  }

  private readyButton(ready: boolean): HTMLElement[] {
    const toggle = button(ready ? 'Not ready after all' : 'Ready', () => this.actions.setReady(!ready), ready ? '' : 'primary');
    toggle.id = 'ready';
    return [toggle, h('p', { className: ready ? 'wait' : '' }, ready ? 'You are ready. Waiting for the host to start.' : 'Press Ready when the host may start.')];
  }

  private takeOffButtons(waitingFor: readonly string[]): HTMLElement[] {
    const start = (): void => this.actions.startInRoom(this.lobbyChoice);
    if (waitingFor.length === 0) return [button('Take off together', start, 'primary')];
    const wait = button(`Waiting for ${waitingFor.join(', ')}`, start, 'primary');
    wait.disabled = true;
    return [wait, button('Take off without waiting', start)];
  }

  /** The host decides who flies on which side, and with how many computer pilots. */
  private teamSetup({ pilots, bots }: LobbyView): HTMLElement {
    const playersIn = (team: Team): Pilot[] => pilots.filter((pilot) => pilot.team === team);
    const players = { gold: playersIn('gold').length, blue: playersIn('blue').length };
    const counts = computerPilots(players, bots);
    const stepper = (team: Team, id: string, label: string, sign: string, change: number): HTMLElement => {
      const wanted = { ...counts, [team]: counts[team] + change };
      const step = button(sign, () => this.actions.planBots(wanted));
      step.id = `bots-${team}-${id}`;
      step.ariaLabel = `${label} computer pilot for ${TEAM_NAMES[team]}`;
      step.disabled = computerPilots(players, wanted)[team] !== wanted[team];
      return step;
    };
    const crew = (team: Team): HTMLElement => {
      const other = TEAM_NAMES[team === 'gold' ? 'blue' : 'gold'];
      return h(
        'section',
        { style: `--livery:${TEAM_COLOURS[team]}` },
        h('h3', {}, `${TEAM_NAMES[team]} team`, h('small', {}, `${players[team] + counts[team]} aircraft`)),
        ...playersIn(team).map(({ id, callsign }) => {
          const move = button(`To ${other}`, () => this.actions.assignTeam(id, team === 'gold' ? 'blue' : 'gold'));
          move.id = `move-${id}`;
          move.ariaLabel = `Move ${callsign} to ${other}`;
          return h('div', {}, h('span', {}, callsign), move);
        }),
        h(
          'div',
          {},
          h('span', {}, 'Computer pilots'),
          stepper(team, 'less', 'One less', '−', -1),
          h('b', {}, String(counts[team])),
          stepper(team, 'more', 'One more', '+', 1),
        ),
      );
    };
    return h(
      'fieldset',
      { className: 'crews' },
      h('legend', {}, 'Teams'),
      ...TEAMS.map(crew),
      bots === 'equal'
        ? h('p', {}, 'Computer pilots keep the teams equal until you change a number.')
        : button('Make the teams equal', () => this.actions.planBots('equal')),
    );
  }

  showPause(context: FlightContext): void {
    const back = (): void => this.showPause(context);
    this.show(
      h('h2', {}, context.role === 'solo' ? 'Paused' : 'Menu'),
      context.role === 'solo' ? h('p', {}, context.mission.title) : h('p', {}, 'The battle goes on while this menu is open.'),
      button('Back to the cockpit', () => this.actions.resume(), 'primary'),
      context.role === 'solo' ? button('Restart mission', () => this.actions.restart()) : null,
      // A tournament hands out the aircraft itself.
      context.mission.ladder ? null : button('Change aircraft', () => this.showHangar(back)),
      context.role === 'solo' ? null : this.voice,
      context.role === 'guest' || context.mission.mode === 'coop'
        ? null
        : button(this.settings.rivalry ? 'Turn rivalry off' : 'Turn rivalry on', () => {
            this.settings.rivalry = !this.settings.rivalry;
            this.actions.rivalryChanged();
            this.showPause(context);
          }),
      button('Controls and settings', () => this.showSettings(back)),
      button('Not turning, or stuttering?', () => this.showReport(back)),
      context.role === 'host' ? button('Return everyone to the lobby', () => this.actions.returnToLobby()) : null,
      button(context.role === 'solo' ? 'Quit to menu' : 'Leave the room', () => this.actions.leave()),
    );
  }

  /** Another aircraft without leaving the battle. */
  private showHangar(back: () => void): void {
    this.show(
      h('h2', {}, 'Change aircraft'),
      h('p', {}, 'You get it at once when you fly low over the runway, with the damage of the old one. Otherwise you get it after your next loss, as good as new.'),
      this.aircraftPicker(),
      button('Back to the cockpit', () => this.actions.resume(), 'primary'),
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
    const winner = winners ? `${TEAM_NAMES[winners]} team` : (ranked[0]?.callsign ?? 'Nobody');
    const title = versus ? (best ? (winners ? 'Your team wins' : ladder ? 'You win the tournament' : 'You win') : `${winner} wins`) : won ? 'Mission complete' : 'Mission failed';
    const minutes = Math.floor(status.elapsed / 60);
    const seconds = String(Math.floor(status.elapsed % 60)).padStart(2, '0');
    this.show(
      h('h2', { className: (versus ? best : won) ? 'won' : 'lost' }, title),
      h('p', {}, `${context.mission.title}, ${minutes}:${seconds} in the air`),
      winners ? h('p', { className: 'result' }, teams.map(({ team, points }) => `${TEAM_NAMES[team]} ${points}`).join(', ')) : null,
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Pilot'), versus ? h('th', {}, ladder ? 'Reached' : 'Points') : null, h('th', {}, ladder ? 'Kills' : 'Aircraft'), versus ? null : h('th', {}, 'Targets'), h('th', {}, 'Lost'))),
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
    const nameOf = (id: string): string => (id === pilotId ? 'You' : (pilots.find((p) => p.id === id)?.callsign ?? ''));
    const awards = rivalry.awards.filter(({ id }) => nameOf(id));
    const history = pilots.flatMap(({ id, callsign }) => {
      const tally = tallies.get(id);
      return tally ? [describeTally(tally, callsign)] : [];
    });
    return [
      awards.length > 0
        ? h('ul', { className: 'awards' }, ...awards.map(({ honour, id, value }) => h('li', { style: `--livery:${liveryOf(id, pilots)}` }, h('b', {}, HONOURS[honour].title), h('span', {}, nameOf(id)), h('small', {}, HONOURS[honour].describe(value)))))
        : null,
      history.length > 0 ? h('p', { className: 'history' }, `All evenings so far: ${history.join(', ')}.`) : null,
    ];
  }

  private debriefButtons(context: FlightContext, won: boolean, next: MissionDefinition | undefined): (HTMLElement | null)[] {
    if (context.role === 'guest') {
      return [
        ...this.readyButton(context.ready),
        button('Leave the room', () => this.actions.leave()),
      ];
    }
    const goOn = context.role === 'solo' ? this.actions.flySolo : this.actions.startInRoom;
    const canGoOn = won && next !== undefined && context.mission.mode === 'coop';
    const { waitingFor } = context;
    return [
      waitingFor.length > 0 ? h('p', {}, `Not ready yet: ${waitingFor.join(', ')}`) : null,
      canGoOn ? button(`Next: ${next.title}`, () => goOn(next), 'primary') : null,
      won && !next && context.mission.mode === 'coop' ? h('p', {}, 'The sky is clear. That was the last mission on this map, so try another one.') : null,
      button('Fly again', () => goOn(context.mission), canGoOn ? '' : 'primary'),
      context.role === 'host'
        ? button('Back to the lobby', () => this.actions.returnToLobby())
        : button('Quit to menu', () => this.actions.leave()),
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
      h('h2', {}, 'Controls and settings'),
      h('dl', { className: 'keys' }, ...(touch ? TOUCH_KEYS : KEYS).flatMap(([key, action]) => [h('dt', {}, key), h('dd', {}, action)])),
      h(
        'div',
        { className: 'field' },
        h('label', { htmlFor: 'quality' }, 'Graphics'),
        h(
          'select',
          {
            id: 'quality',
            onchange: (e) => {
              settings.quality = (e.target as HTMLSelectElement).value as Quality;
              this.actions.settingsChanged();
            },
          },
          ...QUALITIES.map(([value, label]) => h('option', { value, selected: value === settings.quality }, label)),
        ),
      ),
      slider('sensitivity', 'Mouse sensitivity', 0.4, 2, settings.sensitivity, (v) => (settings.sensitivity = v)),
      slider('volume', 'Volume', 0, 1, settings.volume, (v) => (settings.volume = v)),
      check(touch ? 'Pulling the stick down raises the nose' : 'Mouse down raises the nose', settings.invertY, (on) => (settings.invertY = on)),
      touch ? null : check('A and D turn the aircraft instead of rolling it', settings.keysTurn, (on) => (settings.keysTurn = on)),
      check('Bright flash when something explodes', settings.flashes, (on) => (settings.flashes = on)),
      check('Show frames per second (FPS) while flying', settings.showSpeed, (on) => (settings.showSpeed = on)),
      button('Your rivals', () => this.showRivals(() => this.showSettings(back))),
      button('Report a problem', () => this.showReport(() => this.showSettings(back))),
      this.back(back),
    );
  }

  /** The score against every friend, and how to take it to another browser. */
  private showRivals(back: () => void, message = ''): void {
    const { rivals } = this;
    const backup = h('textarea', { className: 'report', readOnly: true, rows: 3, value: rivals.backup(), ariaLabel: 'Backup code' });
    const code = h('textarea', { id: 'restore', className: 'report', rows: 3, placeholder: 'Paste a backup code here', ariaLabel: 'Backup code from another browser' });
    let sure = false;
    const forget = button('Forget all rivals', () => {
      if (sure) {
        rivals.forget();
        this.showRivals(back, 'All forgotten.');
      } else {
        sure = true;
        setText(forget, 'Really forget all? This cannot be undone');
      }
    });
    this.show(
      h('h2', {}, 'Your rivals'),
      message ? h('p', { className: 'result', role: 'status' }, message) : null,
      rivals.rivals.length > 0
        ? h(
            'table',
            {},
            h('thead', {}, h('tr', {}, h('th', {}, 'Friend'), h('th', {}, 'You shot down'), h('th', {}, 'Shot you down'))),
            h('tbody', {}, ...rivals.rivals.map(({ name, won, lost }) => h('tr', { style: '--livery:transparent' }, h('th', {}, name), h('td', {}, String(won)), h('td', {}, String(lost))))),
          )
        : h('p', {}, 'Nobody yet. Fly a battle with friends while rivalry is on.'),
      h('p', {}, 'This score is kept in this browser only. To move it to another device, or to be safe, copy the code and keep it.'),
      backup,
      copyButton('Copy the backup code', backup),
      code,
      button('Restore from the code', () => this.showRivals(back, rivals.restore(code.value) ? 'Restored.' : 'This is not a backup code.')),
      rivals.rivals.length > 0 ? forget : null,
      this.back(back),
    );
  }

  /** What the game noticed about this machine and the last minute of flight, for the player to send on. */
  private showReport(back: () => void): void {
    const text = h('textarea', { className: 'report', readOnly: true, rows: 9, value: this.actions.report(), ariaLabel: 'Report' });
    this.show(
      h('h2', {}, 'Report a problem'),
      h('p', {}, 'If the aircraft does not turn or the game stutters: fly until it happens, open this page at once and send the report to the friend who runs the game.'),
      h('p', {}, 'It covers the last minute of flight, your browser and your graphics card. It is only sent if you send it.'),
      text,
      copyButton('Copy the report', text, 'primary'),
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
      h('legend', {}, 'Your aircraft'),
      ...PLAYER_MODELS.map((model) => {
        const { name, flight, maxHealth, maxRockets } = AIRCRAFT_SPECS[model];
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
          h('small', {}, CHARACTER[model]),
          h(
            'span',
            { className: 'stats' },
            bar('Speed', (flight.boostSpeed - 90) / 82),
            bar('Turning', (flight.maxLoad / flight.cornerSpeed - 0.06) / 0.055),
            bar('Armour', maxHealth / 165),
            bar('Rockets', maxRockets / 16),
          ),
        );
      }),
    );
  }

  private skyPicker(): HTMLElement {
    const { settings } = this;
    return chips('sky', 'Time of day', SKIES, settings.sky, (sky) => {
      settings.sky = sky;
      this.actions.skyChanged();
    });
  }

  /** How long a battle in the host's room lasts. A tournament has another choice than the other battles. */
  private rulesPicker(changed: () => void): { root: HTMLElement; show: (mission: MissionDefinition) => void } {
    const { settings } = this;
    const change = (rules: Partial<BattleRules>): void => {
      settings.rules = { ...settings.rules, ...rules };
      this.actions.rulesChanged();
      changed();
    };
    const battle = h(
      'div',
      { className: 'rules' },
      chips('minutes', 'Length of the battle', BATTLE_MINUTES.map((minutes) => [String(minutes), `${minutes} min`] as const), String(settings.rules.minutes), (choice) => change({ minutes: Number(choice) })),
      chips('points', 'Points to win', BATTLE_POINTS.map((points) => [String(points), points === null ? 'Only time counts' : String(points)] as const), String(settings.rules.points), (choice) =>
        change({ points: choice === 'null' ? null : Number(choice) }),
      ),
    );
    const tournament = h(
      'div',
      { className: 'rules' },
      chips('kills', 'Kills with every aircraft', TOURNAMENT_KILLS.map((kills) => [String(kills), String(kills)] as const), String(settings.rules.killsEach), (choice) => change({ killsEach: Number(choice) })),
    );
    const rewards = h(
      'div',
      { className: 'rivalry' },
      h(
        'label',
        { className: 'check' },
        h('input', { id: 'rewards', type: 'checkbox', checked: settings.rules.rewards, onchange: (e) => change({ rewards: (e.target as HTMLInputElement).checked }) }),
        'Rewards: kills repair and rearm',
      ),
      h('p', {}, `Every kill gives back a quarter of the hull, the rounds and the rockets. Every ${FULL_AFTER} kills in one life, everything is full again.`),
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
        `Rivalry: ${RIVALRY}`,
      ),
      h('p', {}, 'Whoever shoots you down three times in a row becomes your nemesis. Revenge scores an extra point, and so does ending a run of three or more. In a tournament only the honour counts.'),
    );
  }

  /** Other maps have other missions, so `refresh` has to show the screen again. */
  private mapPicker(refresh: () => void): HTMLElement {
    const { settings } = this;
    const maps = MAP_IDS.map((id) => [id, WORLD_MAPS[id].name] as const);
    return chips('map', 'Map', maps, settings.map, (map) => {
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
      h('label', { htmlFor: 'callsign' }, 'Your name'),
      h('input', {
        id: 'callsign',
        value: this.settings.callsign,
        maxLength: 14,
        autocomplete: 'off',
        spellcheck: false,
        placeholder: 'Shown to other players',
        oninput: (e) => {
          const { value } = e.target as HTMLInputElement;
          this.settings.callsign = value.trim() ? cleanCallsign(value) : '';
          this.actions.settingsChanged();
        },
      }),
    );
  }

  private back(action: () => void): HTMLButtonElement {
    return button('Back', action, 'quiet');
  }

  private show(...content: (Node | null)[]): void {
    // A roster that changes redraws the lobby. Keep the place of someone who is choosing right now.
    const focused = this.root.contains(document.activeElement) ? document.activeElement?.id : '';
    const { scrollTop } = this.root;
    const titleOf = (): string => this.root.querySelector('h1, h2')?.textContent ?? '';
    const before = this.root.hidden ? '' : titleOf();
    this.root.hidden = false;
    this.root.replaceChildren(h('div', { className: 'sheet' }, ...content, h('p', { className: 'version' }, VERSION)));
    const again = focused ? document.getElementById(focused) : null;
    again?.focus({ preventScroll: true });
    // Not every browser focuses a button that is tapped, so the title tells whether this is the same screen.
    this.root.scrollTop = titleOf() === before ? scrollTop : 0;
  }
}

const button = (label: string, action: () => void, className = ''): HTMLButtonElement =>
  h('button', { type: 'button', className, onclick: action }, label);

/** Copies what is in the field, or says how to do it by hand. */
const copyButton = (label: string, text: HTMLTextAreaElement, className = ''): HTMLButtonElement => {
  const copy = button(label, () => {
    const copied = (): void => setText(copy, 'Copied. Now paste it into a message');
    const byHand = (): void => {
      text.select();
      setText(copy, document.execCommand('copy') ? 'Copied. Now paste it into a message' : 'Select the text above and copy it');
    };
    if (navigator.clipboard) navigator.clipboard.writeText(text.value).then(copied, byHand);
    else byHand();
  }, className);
  return copy;
};

const RIVALRY = 'nemeses, streaks, bounties and awards';

const MODE_NOTES: Readonly<Record<MissionDefinition['mode'], string>> = {
  coop: '',
  versus: 'Everyone against everyone',
  teams: 'Gold against Blue',
};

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
    h('legend', { className: 'sr-only' }, 'Mission'),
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
        h('span', {}, mission.title),
        h('small', {}, unlocked(i) ? (done(i) ? 'Completed' : MODE_NOTES[mission.mode]) : 'Locked'),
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
