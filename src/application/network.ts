/** Id of the host among the pilots of a room. */
export const HOST_ID = 'host';

/** Voices of the friends in a room. They travel directly between any two of them, not through the host. */
export interface VoiceLine {
  /** Asks for the microphone. Rejects with a reason that can be shown to the player. Listening works without it. */
  open(): Promise<void>;
  /** Lets go of the microphone. */
  close(): void;
  /** Only while this is on can the others hear anything. */
  talk(on: boolean): void;
  /** Who else is in the room, by pilot id. */
  reach(pilotIds: readonly string[]): void;
}

/** Connection of the host to all guests. Implemented with WebRTC in the infrastructure layer. */
export interface HostNetwork {
  /** What friends type in, or receive as part of a link, to join. */
  readonly roomCode: string;
  readonly voice: VoiceLine;
  onMessage: (guestId: string, text: string) => void;
  onDisconnect: (guestId: string) => void;
  send(guestId: string, text: string): void;
  close(): void;
}

/** Connection of a guest to the host. */
export interface GuestNetwork {
  readonly voice: VoiceLine;
  onMessage: (text: string) => void;
  onDisconnect: () => void;
  send(text: string): void;
  close(): void;
}

/** Brings players into one room. */
export interface Matchmaking {
  /** Opens a room that friends can join. */
  openRoom(): Promise<HostNetwork>;
  /** Connects to a friend's room. */
  joinRoom(roomCode: string): Promise<GuestNetwork>;
}

/** Room codes are typed by hand, so case, spaces and dashes do not matter. */
export const normalizeCode = (raw: string): string => raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
