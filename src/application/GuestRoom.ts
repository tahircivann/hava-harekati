import type { PlayerModel } from '../domain/aircraft/AircraftSpec';
import type { MissionDefinition } from '../domain/mission/MissionDefinition';
import { findMission, withRules } from '../domain/mission/missions';
import type { Pilot } from './GameSimulation';
import type { GuestSession } from './GuestSession';
import type { GuestNetwork, VoiceLine } from './network';
import { decodeHostMessage, encode, PROTOCOL_VERSION, type HostMessage, type PackedInput } from './protocol';

export type StartGuestSession = (
  definition: MissionDefinition,
  pilotId: string,
  sendInputs: (sequence: number, inputs: readonly PackedInput[]) => void,
) => GuestSession;

/** A friend's side of the room. The host decides when missions start and end. */
export class GuestRoom {
  onRosterChanged: (pilots: readonly Pilot[]) => void = () => {};
  onTalking: (pilotIds: readonly string[]) => void = () => {};
  onMissionStarted: (session: GuestSession) => void = () => {};
  onReturnToLobby: () => void = () => {};
  /** The connection is over. `reason` can be shown to the player as it is. If it was `lost`, the room may come back. */
  onClosed: (reason: string, lost: boolean) => void = () => {};
  private pilotId = '';
  private session: GuestSession | null = null;
  private isReady = false;
  private closed = false;
  private isTalking = false;
  private withRivalry = false;
  private round = 0;
  private others: readonly string[] = [];

  constructor(
    private readonly network: GuestNetwork,
    { callsign, model, key = '' }: Omit<Pilot, 'id'>,
    private readonly startSession: StartGuestSession,
  ) {
    network.onMessage = (text) => {
      const message = decodeHostMessage(text);
      if (message) this.receive(message);
    };
    network.onDisconnect = () => this.finish('The connection to the host was lost.', true);
    network.send(encode({ type: 'hello', version: PROTOCOL_VERSION, callsign, model, key }));
  }

  /** Whether the host wants nemeses, streaks, bounties and awards in battles. */
  get rivalry(): boolean {
    return this.withRivalry;
  }
  get selfId(): string {
    return this.pilotId;
  }
  get voice(): VoiceLine {
    return this.network.voice;
  }

  /** Opens or closes the own microphone. */
  talk(on: boolean): void {
    this.network.voice.talk(on);
    this.showTalking(on);
  }

  /** Tells the others who speaks, and leaves the microphone alone. */
  showTalking(on: boolean): void {
    if (on === this.isTalking) return;
    this.isTalking = on;
    this.network.send(encode({ type: 'talk', on }));
    this.announceTalking();
  }

  /** The own light does not wait for the host. */
  private announceTalking(): void {
    this.onTalking(this.isTalking ? [...this.others, this.pilotId] : this.others);
  }

  /** Another aircraft. In a mission it comes with the next launch or over the base. */
  chooseAircraft(model: PlayerModel): void {
    this.network.send(encode({ type: 'choose', model }));
  }

  get ready(): boolean {
    return this.isReady;
  }

  /** Tells the host whether the next mission may start. */
  setReady(ready: boolean): void {
    this.isReady = ready;
    this.network.send(encode({ type: 'ready', ready }));
  }

  leave(): void {
    this.closed = true;
    this.endSession();
    this.network.close();
  }

  private receive(message: HostMessage): void {
    switch (message.type) {
      case 'welcome':
        this.pilotId = message.pilotId;
        break;
      case 'refused':
        this.finish(message.reason);
        break;
      case 'roster':
        this.withRivalry = message.rivalry;
        this.network.voice.reach(message.pilots.map(({ id }) => id).filter((id) => id !== this.pilotId));
        this.onRosterChanged(message.pilots);
        break;
      case 'start': {
        const mission = findMission(message.missionId);
        if (!mission) return this.finish('The host started a mission this version does not know.');
        this.endSession();
        this.isReady = false;
        const { rules, timeOfDay, round } = message;
        this.round = round;
        const definition = { ...(rules ? withRules(mission, rules) : mission), timeOfDay };
        this.session = this.startSession(definition, this.pilotId, (sequence, inputs) =>
          this.network.sendFast(encode({ type: 'input', round, sequence, inputs })),
        );
        this.onMissionStarted(this.session);
        break;
      }
      case 'snapshot':
        if (message.round === this.round) this.session?.receive(message);
        break;
      case 'news':
        if (message.round === this.round) this.session?.hear(message);
        break;
      case 'talking':
        this.others = message.pilotIds.filter((id) => id !== this.pilotId);
        this.announceTalking();
        break;
      case 'lobby':
        this.endSession();
        this.onReturnToLobby();
        break;
    }
  }

  private endSession(): void {
    this.session?.dispose();
    this.session = null;
  }

  private finish(reason: string, lost = false): void {
    if (this.closed) return;
    this.leave();
    this.onClosed(reason, lost);
  }
}
