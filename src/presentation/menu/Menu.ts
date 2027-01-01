import type { ConnectionCheck } from '../../application/network';
import { cleanCallsign } from '../../application/protocol';
import { AIRCRAFT_SPECS, type PlayerModel } from '../../domain/aircraft/AircraftSpec';
import type { MissionDefinition } from '../../domain/mission/MissionDefinition';
import { lineUp } from '../../domain/mission/ladder';
import type { MissionStatus } from '../../domain/mission/MissionManager';
import { missionsOn, nextMission, STANDARD_RULES, withRules, type BattleRules } from '../../domain/mission/missions';
import type { BotPlan } from '../../domain/mission/teams';
import type { Team } from '../../domain/shared/Faction';
import { WORLD_MAPS } from '../../domain/world/maps';
import { h, setText } from '../dom';
import { LANGUAGES, t, tell, type Language, type Phrase } from '../language/language';
import type { RivalBook, Tally } from '../RivalBook';
import type { Settings } from '../settings';
import { version } from '../version';
import { resultOf } from './Debrief';
import { Drawer } from './Drawer';
import { lineUpPicker } from './LineUp';
import { copyLink, killsRow, lobbyScreen, rivalryRow, roomCode, type Invitation, type LobbyView } from './Lobby';
import { MissionBoard, SKY_NAMES, suggestedMission } from './MissionBoard';
import { aircraftStrip, button, capitals, goButton, headline, hero, icon, iconButton, nameField, openRow, redraw, shout, strengths } from './parts';
import { fetchPictures, POSTERS, thumbOf } from './posters';
import { SettingsPages } from './SettingsPages';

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
  toggleSound(): void;
  readonly soundOn: boolean;
  report(): string;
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

type Place = 'home' | 'friends' | 'missions';
type Screen = Place | 'connecting' | 'lobby' | 'pause' | 'hangar' | 'debrief';

/** All screens outside the cockpit. */
export class Menu {
  readonly root = h('div', { className: 'menu' });
  private readonly screen = h('div', { className: 'screen' });
  private readonly drawer = new Drawer();
  private readonly pages: SettingsPages;
  /** What is flown next, alone and in a room. Null until something has been chosen on this map. */
  private soloChoice: MissionDefinition | null = null;
  private roomChoice: MissionDefinition | null = null;
  /** Shows the same screen again, for example in another language. */
  private again: () => void = () => {};

  constructor(
    private readonly settings: Settings,
    private readonly actions: MenuActions,
    /** Microphone and talk button, for rooms with friends. */
    private readonly voice: HTMLElement,
    rivals: RivalBook,
    private readonly fullScreen: HTMLElement,
  ) {
    this.root.append(this.screen, this.drawer.root);
    this.pages = new SettingsPages(this.drawer, settings, rivals, {
      settingsChanged: () => actions.settingsChanged(),
      speak: (language) => this.speak(language),
      report: () => actions.report(),
    });
    // The large aircraft follows the mouse a little.
    this.root.addEventListener('pointermove', ({ pointerType, clientX, clientY }) => {
      if (pointerType !== 'mouse') return;
      this.screen.style.setProperty('--look-x', (clientX / window.innerWidth - 0.5).toFixed(3));
      this.screen.style.setProperty('--look-y', (clientY / window.innerHeight - 0.5).toFixed(3));
    });
  }

  /** True while nothing of the battle can be seen behind the menu. */
  get covers(): boolean {
    return !this.root.hidden && this.screen.dataset.name !== 'pause';
  }

  hide(): void {
    this.drawer.close();
    this.root.hidden = true;
  }

  /** The chosen aircraft on its own poster, and the way into the air. */
  showHome(): void {
    const { aircraft } = this.settings;
    const mission = this.solo;
    this.show(
      'home',
      () => this.showHome(),
      headline('h1', capitals(AIRCRAFT_SPECS[aircraft].name)),
      hero(aircraft),
      this.header('home'),
      this.about(aircraft),
      h(
        'section',
        { className: 'actions' },
        h(
          'button',
          { type: 'button', id: 'next-mission', className: 'next-mission', onclick: () => this.showMissions() },
          h('img', { src: thumbOf(mission.map), alt: '' }),
          h('span', {}, h('b', {}, tell(mission.title)), `${tell(WORLD_MAPS[mission.map].name)}, ${t(SKY_NAMES[mission.timeOfDay]).toLocaleLowerCase(this.settings.language)}`),
          icon('forward'),
        ),
        goButton(t('Take off'), '', () => this.actions.flySolo(this.planned(mission))),
        button(t('Fly with friends'), () => this.showFriends(), 'plain'),
      ),
      this.strip(() => this.showHome()),
    );
    fetchPictures();
  }

  showMissions(): void {
    const { settings } = this;
    const board = new MissionBoard({
      settings,
      alone: true,
      chosen: this.solo,
      plan: (mission) => this.planned(mission),
      choose: (mission) => (this.soloChoice = mission),
      mapChanged: () => this.actions.mapChanged(),
      options: ({ mode, ladder }) => [
        // Alone, the player only sets up tournaments.
        ...(ladder ? [this.lineUpRow(() => board.draw()), killsRow(settings.rules, (rules) => this.changeRules(rules, () => board.draw()))] : []),
        ...(mode === 'coop' ? [] : [rivalryRow(settings.rivalry, (on) => this.setRivalry(on))]),
      ],
      go: { text: t('Take off'), note: t('In the {0}', AIRCRAFT_SPECS[settings.aircraft].name), action: () => this.actions.flySolo(this.planned(this.solo)) },
    });
    this.show('missions', () => this.showMissions(), this.header('missions'), board.root);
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
      placeholder: 'ABCDE',
      ariaLabel: t('Room code'),
    });
    const problem = h('p', { className: 'problem', role: 'alert', hidden: !message }, tell(message));
    const name = this.nameField();
    name.placeholder = t('Shown to other players');
    /** Friends tell each other apart by name, so nobody flies online without one. */
    const named = (): boolean => {
      if (this.settings.callsign) return true;
      setText(problem, t('Enter your name first. Your friends will see it above your aircraft.'));
      problem.hidden = false;
      name.focus();
      return false;
    };
    const join = (event: Event): void => {
      event.preventDefault();
      if (!named()) return;
      if (input.value.trim()) this.actions.joinRoom(input.value);
      else input.focus();
    };
    this.show(
      'friends',
      () => this.showFriends(input.value),
      this.header('friends'),
      h('div', { className: 'identity' }, h('label', { htmlFor: 'callsign' }, t('Your name')), name, problem, ...this.connectionTest()),
      h(
        'section',
        { className: 'host' },
        headline('h2', shout(t('Open a room'))),
        h('p', {}, t('Open a room and send the link to up to seven friends. You choose the missions, and the game runs in your browser, so keep this tab open.')),
        goButton(t('Open a room'), '', () => named() && this.actions.openRoom()),
      ),
      h(
        'form',
        { className: 'join', onsubmit: join },
        headline('h2', shout(t('Join'))),
        h('p', {}, t('Got a code from a friend?')),
        input,
        h('button', { type: 'submit', className: 'go' }, headline('span', shout(t('Join')))),
      ),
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
    }, 'plain');
    return [test, result];
  }

  /** `problem` is what went wrong before this try. */
  showConnecting(text: Phrase, problem = ''): void {
    this.show(
      'connecting',
      () => this.showConnecting(text, problem),
      headline('h1', shout(t(text))),
      problem ? h('p', { className: 'problem', role: 'alert' }, tell(problem)) : null,
      h('p', { className: 'wait' }, problem ? t('Trying again by itself. You can leave this open.') : t('This takes a few seconds.')),
      button(t('Cancel'), () => this.actions.leave(), 'plain'),
    );
  }

  showLobby(lobby: LobbyView): void {
    const { settings, actions } = this;
    const again = (): void => this.showLobby(lobby);
    const mission = this.room;
    this.show(
      'lobby',
      again,
      this.header(lobby.isHost ? 'host' : 'guest'),
      ...lobbyScreen(
        lobby,
        settings,
        mission,
        {
          aircraftChanged: (model) => this.changeAircraft(model),
          setReady: (ready) => actions.setReady(ready),
          assignTeam: (id, team) => actions.assignTeam(id, team),
          planBots: (plan) => actions.planBots(plan),
          skyChanged: () => actions.skyChanged(),
          changeRules: (rules) => this.changeRules(rules),
          setRivalry: (on) => this.setRivalry(on),
          chooseMission: () => this.chooseForRoom(),
          chooseLineUp: () => this.chooseLineUp(() => this.again()),
          start: () => actions.startInRoom(this.room),
        },
        this.voice,
      ),
    );
  }

  /** Over the room, because friends may come and go meanwhile. */
  private chooseForRoom(): void {
    const { settings } = this;
    const board = new MissionBoard({
      settings,
      alone: false,
      chosen: this.room,
      plan: (mission) => withRules(mission, settings.rules),
      choose: (mission) => {
        this.roomChoice = mission;
        this.again();
      },
      mapChanged: () => this.actions.mapChanged(),
      options: () => [],
      go: { text: t('Done'), note: '', action: () => this.drawer.close() },
    });
    this.drawer.open('missions', t('Game'), board.root);
  }

  private lineUpRow(changed: () => void): HTMLElement {
    const { order, leftOut } = this.settings.rules;
    return openRow('line-up', t('Aircraft order'), t('{0} aircraft', lineUp(order, leftOut).length), () => this.chooseLineUp(changed));
  }

  private chooseLineUp(changed: () => void): void {
    this.drawer.open('line-up', t('Aircraft order'), h('p', {}, t('Aircraft in the tournament, in this order')), lineUpPicker(this.settings.rules, (rules) => this.changeRules(rules, changed)));
  }

  showPause(context: FlightContext): void {
    const { actions } = this;
    const again = (): void => this.showPause(context);
    const alone = context.role === 'solo';
    this.show(
      'pause',
      again,
      this.header('flight'),
      headline('h1', shout(alone ? t('Paused') : t('Menu'))),
      h(
        'nav',
        {},
        h('p', {}, alone ? tell(context.mission.title) : t('The battle goes on while this menu is open.')),
        goButton(t('Back to the cockpit'), '', () => actions.resume()),
        alone ? button(t('Restart mission'), () => actions.restart(), 'plain') : null,
        // A tournament hands out the aircraft itself.
        context.mission.ladder ? null : button(t('Change aircraft'), () => this.showHangar(again), 'plain'),
        button(t('Not turning, or stuttering?'), () => this.pages.openReport(), 'plain'),
        context.role === 'host' ? button(t('Return everyone to the lobby'), () => actions.returnToLobby(), 'plain') : null,
        button(alone ? t('Quit to menu') : t('Leave the room'), () => actions.leave(), 'plain'),
      ),
      h(
        'aside',
        {},
        ...(context.invitation ? [roomCode(context.invitation), copyLink(context.invitation, t('Copy invite link'), 'copy-link')] : []),
        context.role === 'guest' || context.mission.mode === 'coop' ? null : rivalryRow(this.settings.rivalry, (on) => this.setRivalry(on)),
        alone ? null : this.voice,
      ),
    );
  }

  /** Another aircraft without leaving the battle. */
  private showHangar(back: () => void): void {
    const { aircraft } = this.settings;
    const again = (): void => this.showHangar(back);
    this.show(
      'hangar',
      again,
      headline('h1', capitals(AIRCRAFT_SPECS[aircraft].name)),
      hero(aircraft),
      this.header('flight'),
      this.about(aircraft),
      h(
        'section',
        { className: 'actions' },
        h('p', {}, t('You get it at once when you fly low over the runway, with the damage of the old one. Otherwise you get it after your next loss, as good as new.')),
        goButton(t('Back to the cockpit'), '', () => this.actions.resume()),
        button(t('Back'), back, 'plain'),
      ),
      this.strip(again),
    );
  }

  showDebrief(context: FlightContext, status: MissionStatus): void {
    const again = (): void => this.showDebrief(context, status);
    const { title, good, report } = resultOf(context.mission, context.pilotId, context.tallies, status);
    this.show(
      'debrief',
      again,
      this.header('flight'),
      hero(this.settings.aircraft),
      headline('h1', shout(title)),
      report,
      h('section', { className: 'actions' }, ...this.afterwards(context, status.phase === 'completed'), context.role === 'solo' ? null : this.voice),
      this.strip(again),
    );
    this.screen.classList.toggle('lost', !good);
  }

  private afterwards(context: FlightContext, won: boolean): (HTMLElement | null)[] {
    const { actions } = this;
    const { mission, role, waitingFor, ready } = context;
    if (role === 'guest') {
      const toggle = goButton(ready ? t('Not ready after all') : t('Ready'), ready ? t('You are ready. Waiting for the host to start.') : t('Press Ready when the host may start.'), () => actions.setReady(!ready));
      toggle.id = 'ready';
      if (ready) toggle.classList.add('done');
      return [toggle, button(t('Leave the room'), () => actions.leave(), 'plain')];
    }
    const goOn = role === 'solo' ? actions.flySolo : actions.startInRoom;
    const next = mission.mode === 'coop' ? nextMission(mission) : undefined;
    const waiting = waitingFor.length > 0 ? t('Not ready yet: {0}', waitingFor.join(', ')) : '';
    return [
      won && !next && mission.mode === 'coop' ? h('p', {}, t('The sky is clear. That was the last mission on this map, so try another one.')) : null,
      won && next ? goButton(t('Next mission'), waiting || tell(next.title), () => goOn(next)) : goButton(t('Fly again'), waiting, () => goOn(mission)),
      won && next ? button(t('Fly again'), () => goOn(mission), 'plain') : null,
      role === 'host' ? button(t('Back to the lobby'), () => actions.returnToLobby(), 'plain') : button(t('Quit to menu'), () => actions.leave(), 'plain'),
    ];
  }

  // Parts of several screens

  /** Name of the game, the ways through the menu, and what is always at hand. */
  private header(place: Place | 'host' | 'guest' | 'flight'): HTMLElement {
    const { settings, actions } = this;
    const ways: readonly (readonly [Place, Phrase, () => void])[] = [
      ['home', 'Flight', () => this.showHome()],
      ['friends', 'Friends', () => this.showFriends()],
      ['missions', 'Missions', () => this.showMissions()],
    ];
    const inMenu = ways.some(([way]) => way === place);
    const sound = iconButton(actions.soundOn ? 'sound' : 'silent', t(actions.soundOn ? 'Turn the sound off' : 'Turn the sound on'), () => {
      actions.toggleSound();
      this.again();
    });
    sound.id = 'sound';
    return h(
      'header',
      { className: 'top' },
      h('p', { className: 'logo' }, 'HAVA HAREKATI', h('small', {}, version())),
      h(
        'nav',
        {},
        ...(inMenu
          ? ways.map(([way, label, go]) => {
              const tab = button(t(label), go);
              if (way === place) tab.ariaCurrent = 'page';
              return tab;
            })
          : place === 'flight'
            ? []
            : [button(t(place === 'host' ? 'Close the room' : 'Leave the room'), () => actions.leave())]),
      ),
      h(
        'div',
        {},
        inMenu && place !== 'friends' && this.nameField(),
        button(t('Settings'), () => this.pages.open()),
        ...LANGUAGES.filter(([language]) => inMenu && language !== settings.language).map(([language, name]) => {
          const change = button(language.toUpperCase(), () => this.speak(language), 'language');
          change.lang = language;
          change.title = change.ariaLabel = name;
          return change;
        }),
        sound,
        this.fullScreen,
      ),
    );
  }

  private about(model: PlayerModel): HTMLElement {
    return h('section', { className: 'about' }, h('p', {}, t(POSTERS[model].line)), strengths(model));
  }

  private strip(again: () => void): HTMLElement {
    return aircraftStrip(this.settings.aircraft, (model) => {
      this.changeAircraft(model);
      again();
    });
  }

  private nameField(): HTMLInputElement {
    return nameField(this.settings, () => this.actions.settingsChanged(), cleanCallsign);
  }

  private changeAircraft(model: PlayerModel): void {
    this.settings.aircraft = model;
    this.actions.aircraftChanged();
  }

  private changeRules(rules: Partial<BattleRules>, changed?: () => void): void {
    this.settings.rules = { ...this.settings.rules, ...rules };
    this.actions.rulesChanged();
    changed?.();
  }

  private setRivalry(on: boolean): void {
    this.settings.rivalry = on;
    this.actions.rivalryChanged();
  }

  private speak(language: Language): void {
    this.settings.language = language;
    this.actions.languageChanged();
    this.again();
  }

  private get solo(): MissionDefinition {
    if (this.soloChoice?.map !== this.settings.map) this.soloChoice = null;
    return this.soloChoice ?? suggestedMission(this.settings);
  }

  /** Friends usually come to fight each other. */
  private get room(): MissionDefinition {
    const { map } = this.settings;
    if (this.roomChoice?.map !== map) this.roomChoice = null;
    return this.roomChoice ?? missionsOn(map).find(({ mode }) => mode === 'versus')!;
  }

  /** Alone, only the aircraft and the kills of a tournament follow the settings. */
  private planned(mission: MissionDefinition): MissionDefinition {
    const { killsEach, order, leftOut } = this.settings.rules;
    return mission.ladder ? withRules(mission, { ...STANDARD_RULES, killsEach, order, leftOut }) : mission;
  }

  private show(name: Screen, again: () => void, ...content: (Node | null)[]): void {
    this.again = again;
    const { screen } = this;
    const { field, ink } = POSTERS[this.settings.aircraft];
    const moved = this.root.hidden || screen.dataset.name !== name;
    if (moved) this.drawer.close();
    screen.dataset.name = name;
    screen.classList.remove('lost');
    screen.style.setProperty('--field', field);
    screen.style.setProperty('--ink', ink);
    this.root.hidden = false;
    redraw(screen, ...content);
    if (moved) screen.scrollTop = 0;
    // On narrow screens the row of aircraft scrolls sideways: the chosen one has to be in sight.
    const strip = screen.querySelector('.strip');
    const chosen = strip?.querySelector(':checked')?.parentElement;
    if (strip && chosen) strip.scrollLeft = Math.max(strip.scrollLeft, chosen.offsetLeft + chosen.offsetWidth * 1.5 - strip.clientWidth);
  }
}
