import type { Pilot } from '../../application/GameSimulation';
import { cleanCallsign } from '../../application/protocol';
import type { MissionDefinition } from '../../domain/mission/MissionDefinition';
import type { MissionStatus } from '../../domain/mission/MissionManager';
import { CAMPAIGN, DOGFIGHT } from '../../domain/mission/missions';
import { h } from '../dom';
import { liveryOf } from '../liveries';
import type { Settings } from '../settings';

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
  settingsChanged(): void;
}

export interface LobbyView {
  readonly code: string;
  readonly inviteLink: string;
  readonly pilots: readonly Pilot[];
  readonly isHost: boolean;
}

export interface FlightContext {
  readonly mission: MissionDefinition;
  readonly role: 'solo' | 'host' | 'guest';
  readonly pilotId: string;
}

const KEYS: readonly (readonly [string, string])[] = [
  ['Mouse', 'Steer'],
  ['Left button', 'Machine gun'],
  ['Right button', 'Drop bomb'],
  ['W / S', 'Throttle'],
  ['Space', 'Boost'],
  ['C', 'Look back'],
  ['M', 'Sound on or off'],
  ['Esc', 'Pause'],
];

/** All screens outside the cockpit. */
export class Menu {
  readonly root = h('div', { className: 'menu' });
  private lobbyChoice: MissionDefinition = CAMPAIGN[0]!;

  constructor(
    private readonly settings: Settings,
    private readonly actions: MenuActions,
  ) {}

  hide(): void {
    this.root.hidden = true;
  }

  showTitle(): void {
    this.show(
      h('h1', {}, 'Hava', h('br'), 'Harekatı'),
      this.callsignField(),
      button('Fly the campaign', () => this.showCampaign(), 'primary'),
      button('Fly with friends', () => this.showFriends()),
      button('Controls and settings', () => this.showSettings(() => this.showTitle())),
    );
  }

  showCampaign(): void {
    const unlocked = Math.min(this.settings.progress, CAMPAIGN.length - 1);
    let chosen = CAMPAIGN[unlocked]!;
    const briefing = h('p', { className: 'briefing' }, chosen.briefing);
    const list = missionList(CAMPAIGN, chosen, (index) => index <= unlocked, (index) => index < this.settings.progress, (mission) => {
      chosen = mission;
      briefing.textContent = mission.briefing;
    });
    this.show(
      h('h2', {}, 'Campaign'),
      list,
      briefing,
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
    const join = (event: Event): void => {
      event.preventDefault();
      if (input.value.trim()) this.actions.joinRoom(input.value);
      else input.focus();
    };
    this.show(
      h('h2', {}, 'Fly with friends'),
      message ? h('p', { className: 'problem', role: 'alert' }, message) : null,
      this.callsignField(),
      h('p', {}, 'Open a room and send the link to up to three friends. You choose the missions, and the game runs in your browser, so keep this tab open.'),
      button('Open a room', () => this.actions.openRoom(), code ? '' : 'primary'),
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

  showConnecting(text: string): void {
    this.show(h('h2', {}, text), h('p', { className: 'wait' }, 'This takes a few seconds.'), button('Cancel', () => this.actions.leave()));
  }

  showLobby(lobby: LobbyView): void {
    const roster = h(
      'ul',
      { className: 'roster' },
      ...lobby.pilots.map((pilot, i) => {
        const pilots = lobby.pilots.map((p) => ({ ...p, kills: 0, structures: 0, losses: 0, relaunchIn: null, grounded: false }));
        return h('li', { style: `--livery:${liveryOf(pilot.id, pilots)}` }, pilot.callsign, i === 0 ? h('small', {}, 'Host') : null);
      }),
    );
    if (!lobby.isHost) {
      this.show(
        h('h2', {}, 'On the airfield'),
        roster,
        h('p', { className: 'wait' }, 'Waiting for the host to start a mission.'),
        button('Leave', () => this.actions.leave()),
      );
      return;
    }
    const briefing = h('p', { className: 'briefing' }, this.lobbyChoice.briefing);
    const choices = [...CAMPAIGN, DOGFIGHT];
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
      missionList(choices, this.lobbyChoice, () => true, () => false, (mission) => {
        this.lobbyChoice = mission;
        briefing.textContent = mission.briefing;
      }),
      briefing,
      button('Take off together', () => this.actions.startInRoom(this.lobbyChoice), 'primary'),
      button('Close the room', () => this.actions.leave()),
    );
  }

  showPause(context: FlightContext): void {
    const back = (): void => this.showPause(context);
    this.show(
      h('h2', {}, context.role === 'solo' ? 'Paused' : 'Menu'),
      context.role === 'solo' ? h('p', {}, context.mission.title) : h('p', {}, 'The battle goes on while this menu is open.'),
      button('Back to the cockpit', () => this.actions.resume(), 'primary'),
      context.role === 'solo' ? button('Restart mission', () => this.actions.restart()) : null,
      button('Controls and settings', () => this.showSettings(back)),
      context.role === 'host' ? button('Return everyone to the lobby', () => this.actions.returnToLobby()) : null,
      button(context.role === 'solo' ? 'Quit to menu' : 'Leave the room', () => this.actions.leave()),
    );
  }

  showDebrief(context: FlightContext, status: MissionStatus): void {
    const won = status.phase === 'completed';
    const index = CAMPAIGN.indexOf(context.mission);
    const next = CAMPAIGN[index + 1];
    const ranked = [...status.pilots].sort((a, b) => b.kills + b.structures - (a.kills + a.structures));
    const winner = ranked[0];
    const versus = context.mission.mode === 'versus';
    const title = versus ? `${winner?.id === context.pilotId ? 'You win' : `${winner?.callsign ?? 'Nobody'} wins`}` : won ? 'Mission complete' : 'Mission failed';
    const minutes = Math.floor(status.elapsed / 60);
    const seconds = String(Math.floor(status.elapsed % 60)).padStart(2, '0');
    this.show(
      h('h2', { className: won ? 'won' : 'lost' }, title),
      h('p', {}, `${context.mission.title}, ${minutes}:${seconds} in the air`),
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Pilot'), h('th', {}, 'Aircraft'), h('th', {}, 'Targets'), h('th', {}, 'Lost'))),
        h(
          'tbody',
          {},
          ...ranked.map((p) =>
            h(
              'tr',
              { style: `--livery:${liveryOf(p.id, status.pilots)}` },
              h('th', {}, p.callsign),
              h('td', {}, String(p.kills)),
              h('td', {}, String(p.structures)),
              h('td', {}, String(p.losses)),
            ),
          ),
        ),
      ),
      ...this.debriefButtons(context, won, next),
    );
  }

  private debriefButtons(context: FlightContext, won: boolean, next: MissionDefinition | undefined): (HTMLElement | null)[] {
    if (context.role === 'guest') {
      return [
        h('p', { className: 'wait' }, 'The host chooses what happens next.'),
        button('Leave the room', () => this.actions.leave()),
      ];
    }
    const goOn = context.role === 'solo' ? this.actions.flySolo : this.actions.startInRoom;
    const canGoOn = won && next !== undefined && context.mission.mode === 'coop';
    return [
      canGoOn ? button(`Next: ${next.title}`, () => goOn(next), 'primary') : null,
      won && !next && context.mission.mode === 'coop' ? h('p', {}, 'The bay is safe. That was the last mission of the campaign.') : null,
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
    this.show(
      h('h2', {}, 'Controls and settings'),
      h('dl', { className: 'keys' }, ...KEYS.flatMap(([key, action]) => [h('dt', {}, key), h('dd', {}, action)])),
      slider('sensitivity', 'Mouse sensitivity', 0.4, 2, settings.sensitivity, (v) => (settings.sensitivity = v)),
      slider('volume', 'Volume', 0, 1, settings.volume, (v) => (settings.volume = v)),
      h(
        'label',
        { className: 'check' },
        h('input', {
          type: 'checkbox',
          checked: settings.invertY,
          onchange: (e) => {
            settings.invertY = (e.target as HTMLInputElement).checked;
            this.actions.settingsChanged();
          },
        }),
        'Mouse down raises the nose',
      ),
      this.back(back),
    );
  }

  private callsignField(): HTMLElement {
    return h(
      'div',
      { className: 'field' },
      h('label', { htmlFor: 'callsign' }, 'Callsign'),
      h('input', {
        id: 'callsign',
        value: this.settings.callsign,
        maxLength: 14,
        autocomplete: 'off',
        spellcheck: false,
        onchange: (e) => {
          const input = e.target as HTMLInputElement;
          this.settings.callsign = cleanCallsign(input.value);
          input.value = this.settings.callsign;
          this.actions.settingsChanged();
        },
      }),
    );
  }

  private back(action: () => void): HTMLButtonElement {
    return button('Back', action, 'quiet');
  }

  private show(...content: (Node | null)[]): void {
    this.root.hidden = false;
    this.root.replaceChildren(h('div', { className: 'sheet' }, ...content));
    this.root.scrollTop = 0;
  }
}

const button = (label: string, action: () => void, className = ''): HTMLButtonElement =>
  h('button', { type: 'button', className, onclick: action }, label);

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
        h('small', {}, unlocked(i) ? (done(i) ? 'Completed' : mission.mode === 'versus' ? 'Everyone against everyone' : '') : 'Locked'),
      ),
    ),
  );
