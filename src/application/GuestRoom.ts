import type { PlayerModel } from '../domain/aircraft/AircraftSpec';
import type { MissionDefinition } from '../domain/mission/MissionDefinition';
import { findMission } from '../domain/mission/missions';
import type { Team } from '../domain/shared/Faction';
import type { Pilot } from './GameSimulation';
import type { GuestSession } from './GuestSession';
import type { GuestNetwork } from './network';
import { decodeHostMessage, encode, PROTOCOL_VERSION, type HostMessage, type PackedInput } from './protocol';

export type StartGuestSession = (
  definition: MissionDefinition,
  pilotId: string,
  sendInputs: (sequence: number, inputs: readonly PackedInput[]) => void,
) => GuestSession;

/** A friend's side of the room. The host decides when missions start and end. */
export class GuestRoom {
  onRosterChanged: (pilots: readonly Pilot[]) => void = () => {};
  onMissionStarted: (session: GuestSession) => void = () => {};
  onReturnToLobby: () => void = () => {};
  /** The connection is over. `reason` can be shown to the player as it is. */
  onClosed: (reason: string) => void = () => {};
  private ownId = '';
  private session: GuestSession | null = null;
  private closed = false;

  constructor(
    private readonly network: GuestNetwork,
    { callsign, model }: Omit<Pilot, 'id'>,
    private readonly startSession: StartGuestSession,
  ) {
    network.onMessage = (text) => {
      const message = decodeHostMessage(text);
      if (message) this.receive(message);
    };
    network.onDisconnect = () => this.finish('The connection to the host was lost.');
    network.send(encode({ type: 'hello', version: PROTOCOL_VERSION, callsign, model }));
  }

  /** Empty until the host has let this pilot in. */
  get pilotId(): string {
    return this.ownId;
  }

  /** Another aircraft, from the next mission on. */
  chooseAircraft(model: PlayerModel): void {
    this.network.send(encode({ type: 'choose', model }));
  }

  /** The other side, from the next team battle on. */
  changeTeam(team: Team): void {
    this.network.send(encode({ type: 'changeTeam', team }));
  }

  leave(): void {
    this.closed = true;
    this.endSession();
    this.network.close();
  }

  private receive(message: HostMessage): void {
    switch (message.type) {
      case 'welcome':
        this.ownId = message.pilotId;
        break;
      case 'refused':
        this.finish(message.reason);
        break;
      case 'roster':
        this.onRosterChanged(message.pilots);
        break;
      case 'start': {
        const mission = findMission(message.missionId);
        if (!mission) return this.finish('The host started a mission this version does not know.');
        this.endSession();
        const definition = { ...mission, timeOfDay: message.timeOfDay };
        this.session = this.startSession(definition, this.ownId, (sequence, inputs) =>
          this.network.send(encode({ type: 'input', sequence, inputs })),
        );
        this.onMissionStarted(this.session);
        break;
      }
      case 'snapshot':
        this.session?.receive(message);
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

  private finish(reason: string): void {
    if (this.closed) return;
    this.leave();
    this.onClosed(reason);
  }
}
