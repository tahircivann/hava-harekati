import { NEUTRAL_INPUT, type ControlInput } from '../domain/flight/ControlInput';
import { Vector3 } from 'three';
import type { GameSession } from '../application/GameSession';
import { GuestRoom } from '../application/GuestRoom';
import { GuestSession } from '../application/GuestSession';
import { HostRoom } from '../application/HostRoom';
import { HostSession } from '../application/HostSession';
import { HOST_ID, normalizeCode, type ConnectionCheck, type ConnectionError, type Matchmaking } from '../application/network';
import type { Pilot } from '../application/GameSimulation';
import { NO_NAME } from '../application/protocol';
import type { CollisionWorld } from '../domain/combat/CollisionWorld';
import type { MissionDefinition } from '../domain/mission/MissionDefinition';
import { campaignIndex, createDemo, DEMO_ID, withRules } from '../domain/mission/missions';
import type { BotPlan } from '../domain/mission/teams';
import type { Team } from '../domain/shared/Faction';
import type { Vec3 } from '../domain/shared/math';
import { WORLD_MAPS } from '../domain/world/maps';
import type { MapId } from '../domain/world/maps/WorldMap';
import { Terrain } from '../domain/world/Terrain';
import { SoundSystem } from './audio/SoundSystem';
import { CameraController } from './camera/CameraController';
import { GameHUD } from './hud/GameHUD';
import type { ScreenPoint } from './hud/MarkerLayer';
import { InputController } from './input/InputController';
import type { Invitation } from './menu/Lobby';
import { Menu, type FlightContext, type MenuActions } from './menu/Menu';
import { Diagnostics } from './Diagnostics';
import { Downfall } from './Downfall';
import { FullScreen } from './FullScreen';
import { Radio } from './Radio';
import { setLanguage } from './language/language';
import { RivalBook, type Tally } from './RivalBook';
import { GameRenderer } from './rendering/GameRenderer';
import type { ModelLibrary } from './rendering/ModelLibrary';
import { DEFAULTS, saveSettings, type Settings } from './settings';

type Company =
  | { readonly role: 'solo' }
  | { readonly role: 'host'; readonly room: HostRoom }
  | { readonly role: 'guest'; readonly room: GuestRoom; readonly code: string };

const SOLO: Company = { role: 'solo' };
/** Everybody in the room can pass it on. */
const invitationTo = (code: string): Invitation => {
  const link = new URL(location.href);
  link.search = `?join=${code}`;
  link.hash = '';
  return { code, link: link.href };
};

const DEBRIEF_DELAY = 2800;
/** How long friends wait for a room, and the pause between two tries, in milliseconds. */
const JOIN_PATIENCE = 180_000;
const JOIN_AGAIN = 4000;
/** Milliseconds from a choice to the rehearsal of it, so that the menu answers first. */
const REHEARSAL_DELAY = 350;
/** Frames that are drawn behind the menu, after which everything is ready for the next flight. */
const REHEARSAL_FRAMES = 2;

/** Connects menu, sessions and everything that presents them. */
export class App implements MenuActions {
  private readonly renderer: GameRenderer;
  private readonly camera: CameraController;
  private readonly input: InputController;
  private readonly sound: SoundSystem;
  private readonly hud = new GameHUD();
  private readonly downfall = new Downfall();
  private readonly menu: Menu;
  private readonly radio: Radio;
  private readonly diagnostics: Diagnostics;
  private readonly fullScreen = new FullScreen();
  /** What the player's hands did last. */
  private hands: ControlInput = NEUTRAL_INPUT;

  private session: GameSession;
  private ownsSession = true;
  private company: Company = SOLO;
  private flying = false;
  private paused = false;
  private muted = false;
  /** Shows the result again when a friend gets ready meanwhile. Null while it is not on the screen. */
  private redrawDebrief: (() => void) | null = null;
  /** How many frames of the rehearsal are still to be drawn. */
  private rehearsing = 0;
  private rehearsal: ReturnType<typeof setTimeout> | undefined;
  private readonly rivals = new RivalBook();
  /** Everybody in the room, this player included. */
  private roommates: readonly Pilot[] = [];
  /** The result stands. What happens afterwards does not count. */
  private decided = false;
  /** Counts attempts to connect, so an answer that arrives after "Cancel" is ignored. */
  private attempt = 0;
  /** Building the ground of a map takes a moment, so it is done once, when somebody flies there. */
  private readonly terrains = new Map<MapId, Terrain>();

  constructor(
    stage: HTMLElement,
    models: ModelLibrary,
    private readonly createCollision: (terrain: Terrain) => CollisionWorld,
    private readonly matchmaking: Matchmaking,
    private readonly settings: Settings,
  ) {
    const canvas = document.createElement('canvas');
    canvas.className = 'view';
    const terrain = this.terrainOf(settings.map);
    this.camera = new CameraController(terrain);
    this.input = new InputController(canvas, settings);
    this.renderer = new GameRenderer(canvas, models, terrain, this.input.usesTouch);
    this.renderer.chooseQuality(settings.quality);
    this.renderer.flashes = settings.flashes;
    this.diagnostics = new Diagnostics(this.renderer.context, (text) => this.hud.say(text));
    this.sound = new SoundSystem(settings.volume);
    this.radio = new Radio({
      inCockpit: () => this.flying && !this.paused,
      usesTouch: () => this.input.usesTouch,
      hint: (text) => this.hud.say(text),
      duck: (on) => this.sound.duck(on),
      showButton: (talking) => this.input.touch.showTalk(talking),
    }, settings.voice);
    this.input.touch.onTalk = () => this.radio.toggle();
    this.menu = new Menu(settings, this, this.radio.panel, this.rivals, this.fullScreen.button);
    stage.replaceChildren(canvas, this.hud.root, this.input.touch.root, this.menu.root, this.radio.talkers, this.diagnostics.root);

    this.input.onPause = () => this.pause();
    this.input.onSpeed = () => {
      settings.showSpeed = !settings.showSpeed;
      this.settingsChanged();
    };
    this.input.onView = () => this.camera.nextView();
    this.input.onToggleSound = () => this.toggleSound();
    for (const gesture of ['pointerdown', 'click', 'touchend'] as const) {
      window.addEventListener(gesture, () => this.sound.unlock());
    }
    window.addEventListener('beforeunload', (event) => {
      if (this.company.role === 'host' && this.flying) event.preventDefault();
    });

    this.session = this.createDemo();
    this.present(this.session);
  }

  /** `inviteCode` comes from a link a friend sent. */
  open(inviteCode: string | null): void {
    if (inviteCode) this.menu.showFriends(normalizeCode(inviteCode));
    else this.menu.showHome();
  }

  advance(seconds: number): void {
    if (!this.flying) return;
    const { own } = this.session.frame();
    const flight = own?.aircraft.alive ? { attitude: own.aircraft.attitude, swing: own.swing } : null;
    this.input.follow(flight, this.camera.hidesOwnAircraft, seconds);
    const input = this.input.sample();
    this.hands = input;
    if (this.paused && this.company.role === 'solo') return;
    this.session.advance(seconds, input);
    this.downfall.step(seconds);
    // Nobody sees or hears a background tab. Without this, events would pile up until it returns.
    if (document.hidden) {
      const events = this.session.drainEvents();
      this.downfall.observe(events, this.session.pilotId);
      this.follow(events);
    }
  }

  draw(seconds: number): void {
    // The menu covers everything, so there is nothing to draw once the next flight is prepared
    // and the level of detail suits the device. Otherwise the first battle would stutter.
    if (!this.flying && this.rehearsing === 0 && this.renderer.proven) return;
    this.rehearsing = Math.max(0, this.rehearsing - 1);
    const { session } = this;
    const frame = session.frame();
    const events = session.drainEvents();
    // In a paused battle nothing shakes or falls. With friends it goes on behind the menu.
    const still = this.paused && this.company.role === 'solo';
    this.downfall.observe(events, session.pilotId);
    const culprit = this.settings.showCulprit && !frame.own?.aircraft.alive ? this.downfall.culprit : null;
    this.camera.feel(events, session.pilotId);
    this.camera.update(frame, this.input.aim, this.input.takeGlance(), this.input.lookBack, (id) => this.renderer.wreckOf(id), culprit, still ? 0 : seconds);
    if (!this.flying || !this.menu.covers) this.renderer.render(frame, events, this.camera.camera, this.camera.hidesOwnAircraft, seconds, still);
    const strikes = this.renderer.takeStrikes();
    if (this.flying) {
      this.hud.notice(events, frame, session.pilotId);
      this.hud.update(frame, this.project, this.input, culprit, still ? 0 : seconds);
      if (frame.own && this.input.usesTouch) this.input.touch.showLeft(frame.own);
      if (!this.paused) {
        const { steering } = this.input;
        this.diagnostics.observe({ seconds, own: frame.own, input: this.hands, steering, link: session.link ?? null });
      }
      this.sound.play(events, session.pilotId, this.camera.ears);
      this.sound.thunder(strikes, this.camera.ears);
      this.follow(events);
    }
    this.sound.hum(frame, !this.flying || this.paused, this.camera.ears, this.hud.dimming, this.renderer.rainfall);
  }

  // Menu actions

  flySolo = (mission: MissionDefinition): void => {
    this.company = SOLO;
    this.fly(
      new HostSession({ ...mission, rivalry: this.settings.rivalry }, ...this.placeOf(mission), seed(), this.self()),
    );
  };

  startInRoom = (mission: MissionDefinition): void => {
    if (this.company.role !== 'host') return;
    const { sky, rules } = this.settings;
    this.fly(this.company.room.start(withRules(mission, rules), sky === 'mission' ? undefined : sky));
  };

  openRoom(): void {
    const attempt = ++this.attempt;
    this.menu.showConnecting('Opening a room');
    this.matchmaking.openRoom().then(
      (network) => {
        if (attempt !== this.attempt) return network.close();
        const room = new HostRoom(
          network,
          this.self(),
          (definition, host, send) =>
            new HostSession(definition, ...this.placeOf(definition), seed(), host, send),
        );
        room.setRivalry(this.settings.rivalry);
        this.roommates = room.pilots;
        room.onRosterChanged = (pilots) => {
          this.roommates = pilots;
          this.radio.meet(pilots);
          if (!this.flying) this.showLobby();
          else this.redrawDebrief?.();
        };
        this.company = { role: 'host', room };
        this.radio.join(room);
        this.radio.meet(room.pilots);
        if (this.settings.sky !== 'mission') this.skyChanged();
        this.showLobby();
      },
      (error: Error) => attempt === this.attempt && this.menu.showFriends('', error.message),
    );
  }

  joinRoom(rawCode: string): void {
    this.enterRoom(normalizeCode(rawCode), '');
  }

  checkConnection(): Promise<ConnectionCheck> {
    return this.matchmaking.checkConnection();
  }

  /** Goes on trying for a while, so friends may come before the host, and find back after a break. `problem` is why there is no connection yet. */
  private enterRoom(code: string, problem: string, giveUpAt = performance.now() + JOIN_PATIENCE): void {
    const attempt = ++this.attempt;
    this.menu.showConnecting(problem ? 'Waiting for the host' : 'Joining your friend', problem);
    this.matchmaking.joinRoom(code).then(
      (network) => {
        if (attempt !== this.attempt) return network.close();
        const room = new GuestRoom(
          network,
          this.self(),
          (definition, pilotId, send) =>
            new GuestSession(definition, ...this.placeOf(definition), pilotId, send),
        );
        this.company = { role: 'guest', room, code };
        this.radio.join(room);
        const showLobby = (): void =>
          this.menu.showLobby({ invitation: invitationTo(code), bots: 'equal', waitingFor: [], isHost: false, ready: room.ready, pilots: this.roommates, rivalry: room.rivalry, tallies: this.tallies() });
        room.onRosterChanged = (pilots) => {
          this.roommates = pilots;
          this.radio.meet(pilots);
          if (!this.flying) showLobby();
          else this.redrawDebrief?.();
        };
        room.onMissionStarted = (session) => this.fly(session);
        room.onReturnToLobby = () => {
          this.land();
          showLobby();
        };
        room.onClosed = (reason, lost) => {
          this.company = SOLO;
          this.radio.join(null);
          this.land();
          if (lost) this.enterRoom(code, reason);
          else this.menu.showFriends(code, reason);
        };
      },
      (error: ConnectionError) => {
        if (attempt !== this.attempt) return;
        if (error.final || performance.now() > giveUpAt) return this.menu.showFriends(code, error.message);
        this.menu.showConnecting('Waiting for the host', error.message);
        setTimeout(() => attempt === this.attempt && this.enterRoom(code, error.message, giveUpAt), JOIN_AGAIN);
      },
    );
  }

  returnToLobby(): void {
    if (this.company.role !== 'host') return;
    this.land();
    this.company.room.returnToLobby();
    this.showLobby();
  }

  resume(): void {
    this.paused = false;
    this.menu.hide();
    this.fullScreen.resume(this.input.usesTouch);
    this.input.engage();
  }

  restart(): void {
    this.flySolo(this.session.definition);
  }

  leave(): void {
    this.attempt += 1;
    const { company } = this;
    this.company = SOLO;
    this.radio.join(null);
    if (this.flying) this.land();
    if (company.role === 'host') company.room.close();
    else if (company.role === 'guest') company.room.leave();
    this.menu.showHome();
  }

  aircraftChanged(): void {
    saveSettings(this.settings);
    if (this.company.role !== 'solo') this.company.room.chooseAircraft(this.settings.aircraft);
    else if (this.flying && this.session instanceof HostSession) this.session.changeAircraft(this.session.pilotId, this.settings.aircraft);
  }

  setReady(ready: boolean): void {
    if (this.company.role === 'guest') this.company.room.setReady(ready);
  }

  assignTeam(pilotId: string, team: Team): void {
    if (this.company.role === 'host') this.company.room.assignTeam(pilotId, team);
  }

  planBots(plan: BotPlan): void {
    if (this.company.role !== 'host') return;
    this.company.room.planBots(plan);
    this.showLobby();
  }

  skyChanged(): void {
    saveSettings(this.settings);
    this.rehearse();
  }

  mapChanged(): void {
    saveSettings(this.settings);
    this.rehearse();
  }

  languageChanged(): void {
    setLanguage(this.settings.language);
    saveSettings(this.settings);
  }

  get soundOn(): boolean {
    return !this.muted && this.settings.volume > 0;
  }

  toggleSound(): void {
    this.muted = this.soundOn;
    // Somebody who has turned the volume right down and now wants to hear something.
    if (!this.muted && this.settings.volume === 0) this.settings.volume = DEFAULTS.volume;
    this.sound.setVolume(this.muted ? 0 : this.settings.volume);
  }

  rulesChanged(): void {
    saveSettings(this.settings);
  }

  rivalryChanged(): void {
    const { rivalry } = this.settings;
    saveSettings(this.settings);
    if (this.company.role === 'host') this.company.room.setRivalry(rivalry);
    else if (this.company.role === 'solo' && this.flying && this.session instanceof HostSession) this.session.setRivalry(rivalry);
  }

  report(): string {
    const { settings, session, renderer, input } = this;
    return this.diagnostics.report({
      version: import.meta.url.split('/').at(-1) ?? '',
      playing: `${this.company.role} on ${session.definition.map} as ${settings.aircraft}`,
      detail: `${settings.quality}, level ${renderer.levelName}`,
      steering: input.steering,
      mouse: `sensitivity ${settings.sensitivity}, inverted ${settings.invertY}, lock refused ${input.lockRefusals}x`,
      'A and D': settings.keysTurn ? 'turn' : 'roll',
    });
  }

  settingsChanged(): void {
    this.muted = false;
    this.showSpeed();
    this.renderer.chooseQuality(this.settings.quality);
    this.renderer.flashes = this.settings.flashes;
    this.sound.setVolume(this.settings.volume);
    this.radio.choose(this.settings.voice);
    this.input.spaceTalks = this.radio.usesSpace;
    saveSettings(this.settings);
  }

  private showSpeed(): void {
    this.diagnostics.root.hidden = !(this.settings.showSpeed && this.flying);
  }

  // Flying

  private fly(session: GameSession): void {
    this.redrawDebrief = null;
    this.replaceSession(session);
    this.flying = true;
    this.decided = false;
    this.paused = false;
    this.menu.hide();
    this.input.spaceTalks = this.radio.usesSpace;
    this.hud.begin(WORLD_MAPS[session.definition.map]);
    this.hud.root.hidden = false;
    this.diagnostics.begin();
    this.fullScreen.resume(this.input.usesTouch);
    this.showSpeed();
    this.input.engage();
  }

  private pause(): void {
    if (!this.flying || this.paused) return;
    this.paused = true;
    this.input.release();
    this.menu.showPause(this.context());
  }

  /** Back to the menu. */
  private land(): void {
    this.redrawDebrief = null;
    this.flying = false;
    this.paused = false;
    this.input.release();
    this.hud.root.hidden = true;
    this.showSpeed();
    this.replaceSession(this.createDemo());
  }

  /** Builds the chosen place and draws it behind the menu, so that nobody has to wait for it at take-off. */
  private rehearse(): void {
    clearTimeout(this.rehearsal);
    this.rehearsal = setTimeout(() => !this.flying && this.replaceSession(this.createDemo()), REHEARSAL_DELAY);
  }

  private replaceSession(session: GameSession): void {
    // Sessions that belong to a room are disposed by the room.
    if (this.ownsSession) this.session.dispose();
    this.ownsSession = session.definition.id === DEMO_ID || this.company.role === 'solo';
    this.session = session;
    this.present(session);
  }

  private present(session: GameSession): void {
    this.rehearsing = REHEARSAL_FRAMES;
    const terrain = this.terrainOf(session.definition.map);
    this.renderer.begin(session.definition, terrain);
    this.camera.reset(terrain);
    this.downfall.reset();
  }

  private terrainOf(map: MapId): Terrain {
    const terrain = this.terrains.get(map) ?? new Terrain(WORLD_MAPS[map]);
    this.terrains.set(map, terrain);
    return terrain;
  }

  /** Ground and collision world for a new session. */
  private placeOf({ map }: MissionDefinition): [Terrain, CollisionWorld] {
    const terrain = this.terrainOf(map);
    return [terrain, this.createCollision(terrain)];
  }

  private context(): FlightContext {
    const { company } = this;
    return {
      mission: this.session.definition,
      role: company.role,
      invitation: company.role === 'solo' ? null : invitationTo(company.role === 'host' ? company.room.code : company.code),
      pilotId: this.session.pilotId,
      waitingFor: company.role === 'host' ? company.room.waitingFor : [],
      ready: company.role === 'guest' && company.room.ready,
      tallies: this.tallies(),
    };
  }

  /** Friends who are here and have been shot down, or have shot this player down, on any evening. */
  private tallies(): ReadonlyMap<string, Tally> {
    if (this.company.role === 'solo') return new Map();
    return new Map(
      this.roommates.flatMap(({ id, key }) => {
        const tally = this.rivals.against(key);
        return tally ? [[id, tally] as const] : [];
      }),
    );
  }

  /** What outlasts the moment: the score against friends, and the end of the mission. */
  private follow(events: ReturnType<GameSession['drainEvents']>): void {
    if (this.company.role !== 'solo') this.keepScore(events);
    this.watchForEnd(events);
  }

  private keepScore(events: ReturnType<GameSession['drainEvents']>): void {
    const { pilotId } = this.session;
    for (const event of events) {
      if (event.type === 'missionEnded') this.decided = true;
      if (this.decided || event.type !== 'aircraftDestroyed' || event.by === event.id) continue;
      if (event.by !== pilotId && event.id !== pilotId) continue;
      const other = this.roommates.find(({ id }) => id === (event.by === pilotId ? event.id : event.by));
      if (other?.key && this.session.frame().mission.rivalry) this.rivals.record(other.key, other.callsign, event.by === pilotId);
    }
  }

  private watchForEnd(events: ReturnType<GameSession['drainEvents']>): void {
    const end = events.find((e) => e.type === 'missionEnded');
    if (!end || !this.flying) return;
    const { session } = this;
    if (end.type === 'missionEnded' && end.outcome === 'completed') this.recordProgress(session.definition);
    setTimeout(() => {
      if (this.session !== session || !this.flying) return;
      this.paused = true;
      this.input.release();
      const { mission } = session.frame();
      this.redrawDebrief = () => this.menu.showDebrief(this.context(), mission);
      this.redrawDebrief();
    }, DEBRIEF_DELAY);
  }

  private recordProgress(mission: MissionDefinition): void {
    const index = campaignIndex(mission);
    if (index < 0 || index !== this.settings.progress) return;
    this.settings.progress = index + 1;
    saveSettings(this.settings);
  }

  private self(): Pilot {
    return { id: HOST_ID, callsign: this.settings.callsign || NO_NAME, model: this.settings.aircraft, key: this.rivals.ownKey };
  }

  private createDemo(): GameSession {
    const { aircraft, sky, map } = this.settings;
    const demo = createDemo(aircraft, map);
    const timeOfDay = this.company.role === 'host' && sky !== 'mission' ? sky : demo.timeOfDay;
    return new HostSession({ ...demo, timeOfDay }, ...this.placeOf(demo), seed(), null);
  }

  private showLobby(): void {
    if (this.company.role !== 'host') return;
    const { code, pilots, bots, waitingFor, rivalry } = this.company.room;
    this.menu.showLobby({ invitation: invitationTo(code), pilots, bots, waitingFor, rivalry, tallies: this.tallies(), ready: true, isHost: true });
  }

  private readonly project = (point: Vec3): ScreenPoint => {
    const { camera } = this.camera;
    const view = new Vector3(point.x, point.y, point.z).applyMatrix4(camera.matrixWorldInverse);
    const inFront = view.z < -0.5;
    if (!inFront) {
      // Behind the camera: far out in the direction to turn.
      const reach = Math.max(1e-3, Math.hypot(view.x, view.y));
      return {
        x: window.innerWidth / 2 + (view.x / reach) * 5000,
        y: window.innerHeight / 2 - (view.y / reach) * 5000,
        inFront,
      };
    }
    view.applyMatrix4(camera.projectionMatrix);
    return { x: ((view.x + 1) / 2) * window.innerWidth, y: ((1 - view.y) / 2) * window.innerHeight, inFront };
  };
}

const seed = (): number => Math.floor(Math.random() * 2 ** 31);
