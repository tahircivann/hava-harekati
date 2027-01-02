import type { PlayerModel } from '../domain/aircraft/AircraftSpec';
import { rulesOf } from '../domain/mission/missions';
import type { MissionDefinition, TimeOfDay } from '../domain/mission/MissionDefinition';
import type { BotPlan } from '../domain/mission/teams';
import { TEAMS, type Team } from '../domain/shared/Faction';
import type { Pilot } from './GameSimulation';
import type { GuestLine, HostSession } from './HostSession';
import type { HostNetwork, VoiceLine } from './network';
import { decodeGuestMessage, encode, PROTOCOL_VERSION, type GuestMessage, type HostMessage } from './protocol';

export const MAX_PILOTS = 8;

type Hello = Extract<GuestMessage, { type: 'hello' }>;

const announcementOf = (mission: MissionDefinition, round: number): HostMessage => ({
  type: 'start',
  round,
  missionId: mission.id,
  timeOfDay: mission.timeOfDay,
  rules: rulesOf(mission),
});

export type StartHostSession = (
  definition: MissionDefinition,
  host: Pilot,
  line: GuestLine,
) => HostSession;

/** The host's side of a group of friends: who is in, and which mission they are flying. */
export class HostRoom {
  onRosterChanged: (pilots: readonly Pilot[]) => void = () => {};
  onTalking: (pilotIds: readonly string[]) => void = () => {};
  private readonly guests = new Map<string, Pilot>();
  private host: Pilot;
  private session: HostSession | null = null;
  private botPlan: BotPlan = 'equal';
  private withRivalry = false;
  private readonly talking = new Set<string>();
  /** Counts the battles of this room. */
  private round = 0;

  constructor(
    private readonly network: HostNetwork,
    host: Pilot,
    private readonly startSession: StartHostSession,
  ) {
    this.host = { ...host, team: host.team ?? 'gold', ready: true };
    network.onMessage = (guestId, text) => this.receive(guestId, text);
    network.onDisconnect = (guestId) => this.dismiss(guestId);
  }

  get selfId(): string {
    return this.host.id;
  }
  get voice(): VoiceLine {
    return this.network.voice;
  }
  get code(): string {
    return this.network.roomCode;
  }
  get pilots(): readonly Pilot[] {
    return [this.host, ...this.guests.values()];
  }

  /** Names of the friends who have not pressed the button yet. */
  get waitingFor(): readonly string[] {
    return this.pilots.filter((pilot) => !pilot.ready).map((pilot) => pilot.callsign);
  }
  /** Computer pilots in team battles. */
  get bots(): BotPlan {
    return this.botPlan;
  }

  /** Nemeses, streaks, bounties and awards in battles. */
  get rivalry(): boolean {
    return this.withRivalry;
  }

  /** Everyone flies under the same sky: the mission's own, unless the host picked another. */
  start(mission: MissionDefinition, timeOfDay: TimeOfDay = mission.timeOfDay): HostSession {
    const definition = { ...mission, timeOfDay, bots: this.botPlan, rivalry: this.withRivalry };
    this.session?.dispose();
    const round = ++this.round;
    this.session = this.startSession(definition, this.host, {
      snapshot: (guestId, snapshot) => this.network.sendFast(guestId, encode({ ...snapshot, round })),
      news: (news) => this.broadcast({ ...news, round }),
    });
    for (const guest of this.guests.values()) this.session.addGuest(guest);
    this.broadcast(announcementOf(definition, round));
    // Everybody is asked again before the next one.
    for (const id of this.guests.keys()) this.update(id, { ready: false });
    this.announceRoster();
    return this.session;
  }

  /** Opens or closes the host's own microphone. */
  talk(on: boolean): void {
    this.network.voice.talk(on);
    this.showTalking(on);
  }

  /** Tells the others who speaks, and leaves the microphone alone. */
  showTalking(on: boolean): void {
    this.markTalking(this.host.id, on);
  }

  /** Another aircraft for the host. In a mission it comes with the next launch or over the base. */
  chooseAircraft(model: PlayerModel): void {
    this.host = { ...this.host, model };
    this.session?.changeAircraft(this.host.id, model);
    this.announceRoster();
  }

  /** Puts a pilot on a side, from the next team battle on. */
  assignTeam(pilotId: string, team: Team): void {
    if (pilotId === this.host.id) this.host = { ...this.host, team };
    else this.update(pilotId, { team });
    this.announceRoster();
  }

  /** Decides about the computer pilots, from the next team battle on. */
  planBots(plan: BotPlan): void {
    this.botPlan = plan;
  }

  /** At once, also in the middle of a battle. */
  setRivalry(on: boolean): void {
    if (on === this.withRivalry) return;
    this.withRivalry = on;
    this.session?.setRivalry(on);
    this.announceRoster();
  }

  /** Ends the current mission for everyone and goes back to choosing the next one. */
  returnToLobby(): void {
    this.session?.dispose();
    this.session = null;
    this.broadcast({ type: 'lobby' });
    // The battle may have been long, and now is the time when friends come and go.
    this.network.refresh();
  }

  close(): void {
    this.session?.dispose();
    this.session = null;
    this.network.close();
  }

  private receive(guestId: string, text: string): void {
    const message = decodeGuestMessage(text);
    if (message?.type === 'hello') this.admit(guestId, message);
    else if (message?.type === 'choose') this.reequip(guestId, message.model);
    else if (message?.type === 'talk') this.markTalking(guestId, message.on);
    else if (message?.type === 'ready') {
      this.update(guestId, { ready: message.ready });
      this.announceRoster();
    }
    else if (message?.type === 'input' && message.round === this.round) this.session?.receiveInput(guestId, message);
  }

  private reequip(guestId: string, model: PlayerModel): void {
    if (this.guests.get(guestId)?.model === model) return;
    this.update(guestId, { model });
    this.session?.changeAircraft(guestId, model);
    this.announceRoster();
  }

  private admit(guestId: string, { version, callsign, model, key }: Hello): void {
    if (this.guests.has(guestId)) return;
    if (version !== PROTOCOL_VERSION) {
      this.send(guestId, {
        type: 'refused',
        reason: 'You and the host have different versions of the game. Reload the page on both sides, until the menu shows the same version.',
      });
      return;
    }
    if (this.pilots.length >= MAX_PILOTS) {
      this.send(guestId, { type: 'refused', reason: `This room is full (${MAX_PILOTS} pilots).` });
      return;
    }
    const pilot: Pilot = { id: guestId, callsign: this.uniqueCallsign(callsign), model, team: this.smallerTeam(), ready: false, key };
    this.guests.set(guestId, pilot);
    this.send(guestId, { type: 'welcome', pilotId: guestId });
    this.announceRoster();
    if (this.session) {
      this.session.addGuest(pilot);
      this.send(guestId, announcementOf(this.session.definition, this.round));
    }
  }

  private dismiss(guestId: string): void {
    if (!this.guests.delete(guestId)) return;
    this.session?.removeGuest(guestId);
    this.markTalking(guestId, false);
    this.announceRoster();
  }

  private markTalking(pilotId: string, on: boolean): void {
    if (this.talking.has(pilotId) === on || (on && !this.pilots.some(({ id }) => id === pilotId))) return;
    if (on) this.talking.add(pilotId);
    else this.talking.delete(pilotId);
    const pilotIds = [...this.talking];
    this.broadcast({ type: 'talking', pilotIds });
    this.onTalking(pilotIds);
  }

  private update(guestId: string, change: Partial<Pick<Pilot, 'model' | 'team' | 'ready'>>): void {
    const pilot = this.guests.get(guestId);
    if (pilot) this.guests.set(guestId, { ...pilot, ...change });
  }

  private smallerTeam(): Team {
    const sizeOf = (team: Team): number => this.pilots.filter((pilot) => pilot.team === team).length;
    return sizeOf(TEAMS[1]) < sizeOf(TEAMS[0]) ? TEAMS[1] : TEAMS[0];
  }

  private uniqueCallsign(wanted: string): string {
    const taken = new Set(this.pilots.map((p) => p.callsign));
    let callsign = wanted;
    for (let n = 2; taken.has(callsign); n++) callsign = `${wanted} ${n}`;
    return callsign;
  }

  private announceRoster(): void {
    const pilots = this.pilots.map(({ id, callsign, model, team, ready, key }) => ({ id, callsign, model, team, ready, key }));
    this.broadcast({ type: 'roster', pilots, rivalry: this.withRivalry });
    this.network.voice.reach([...this.guests.keys()]);
    this.onRosterChanged(pilots);
  }

  private broadcast(message: HostMessage): void {
    const text = encode(message);
    for (const guestId of this.guests.keys()) this.network.send(guestId, text);
  }

  private send(guestId: string, message: HostMessage): void {
    this.network.send(guestId, encode(message));
  }
}
