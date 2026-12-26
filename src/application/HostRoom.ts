import type { MissionDefinition } from '../domain/mission/MissionDefinition';
import type { Pilot } from './GameSimulation';
import { HostSession } from './HostSession';
import type { HostNetwork } from './network';
import { decodeGuestMessage, encode, PROTOCOL_VERSION, type HostMessage, type Snapshot } from './protocol';

export const MAX_PILOTS = 4;

export type StartHostSession = (
  definition: MissionDefinition,
  sendSnapshot: (guestId: string, snapshot: Snapshot) => void,
) => HostSession;

/** The host's side of a group of friends: who is in, and which mission they are flying. */
export class HostRoom {
  onRosterChanged: (pilots: readonly Pilot[]) => void = () => {};
  private readonly guests = new Map<string, Pilot>();
  private session: HostSession | null = null;

  constructor(
    private readonly network: HostNetwork,
    private readonly host: Pilot,
    private readonly startSession: StartHostSession,
  ) {
    network.onMessage = (guestId, text) => this.receive(guestId, text);
    network.onDisconnect = (guestId) => this.dismiss(guestId);
  }

  get code(): string {
    return this.network.roomCode;
  }
  get pilots(): readonly Pilot[] {
    return [this.host, ...this.guests.values()];
  }

  start(definition: MissionDefinition): HostSession {
    this.session?.dispose();
    this.session = this.startSession(definition, (guestId, snapshot) => this.send(guestId, snapshot));
    for (const guest of this.guests.values()) this.session.addGuest(guest);
    this.broadcast({ type: 'start', missionId: definition.id });
    return this.session;
  }

  /** Ends the current mission for everyone and goes back to choosing the next one. */
  returnToLobby(): void {
    this.session?.dispose();
    this.session = null;
    this.broadcast({ type: 'lobby' });
  }

  close(): void {
    this.session?.dispose();
    this.session = null;
    this.network.close();
  }

  private receive(guestId: string, text: string): void {
    const message = decodeGuestMessage(text);
    if (message?.type === 'hello') this.admit(guestId, message.version, message.callsign);
    else if (message?.type === 'input') this.session?.receiveInput(guestId, message);
  }

  private admit(guestId: string, version: number, callsign: string): void {
    if (this.guests.has(guestId)) return;
    if (version !== PROTOCOL_VERSION) {
      this.send(guestId, {
        type: 'refused',
        reason: 'You and the host have different versions of the game. Reload the page on both sides.',
      });
      return;
    }
    if (this.pilots.length >= MAX_PILOTS) {
      this.send(guestId, { type: 'refused', reason: `This room is full (${MAX_PILOTS} pilots).` });
      return;
    }
    const pilot: Pilot = { id: guestId, callsign: this.uniqueCallsign(callsign) };
    this.guests.set(guestId, pilot);
    this.send(guestId, { type: 'welcome', pilotId: guestId });
    this.announceRoster();
    if (this.session) {
      this.session.addGuest(pilot);
      this.send(guestId, { type: 'start', missionId: this.session.definition.id });
    }
  }

  private dismiss(guestId: string): void {
    if (!this.guests.delete(guestId)) return;
    this.session?.removeGuest(guestId);
    this.announceRoster();
  }

  private uniqueCallsign(wanted: string): string {
    const taken = new Set(this.pilots.map((p) => p.callsign));
    let callsign = wanted;
    for (let n = 2; taken.has(callsign); n++) callsign = `${wanted} ${n}`;
    return callsign;
  }

  private announceRoster(): void {
    const pilots = this.pilots.map(({ id, callsign }) => ({ id, callsign }));
    this.broadcast({ type: 'roster', pilots });
    this.onRosterChanged(pilots);
  }

  private broadcast(message: HostMessage): void {
    for (const guestId of this.guests.keys()) this.send(guestId, message);
  }

  private send(guestId: string, message: HostMessage): void {
    this.network.send(guestId, encode(message));
  }
}
