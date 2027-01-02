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
  /** Reports whether the player speaks into the open microphone. Null stops that. */
  listen(heard: ((speaking: boolean) => void) | null): void;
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
  /** Always arrives, and in order. */
  send(guestId: string, text: string): void;
  /** Never waits for anything: it may get lost or be overtaken, and is left out while the line is busy. */
  sendFast(guestId: string, text: string): void;
  /** Makes sure that friends can find the room. Those who are in do not notice. */
  refresh(): void;
  close(): void;
}

/** Connection of a guest to the host. */
export interface GuestNetwork {
  readonly voice: VoiceLine;
  onMessage: (text: string) => void;
  onDisconnect: () => void;
  /** Both as for the host. */
  send(text: string): void;
  sendFast(text: string): void;
  close(): void;
}

/** Why there is no connection, in words for the player. */
export class ConnectionError extends Error {
  constructor(
    message: string,
    /** Trying again cannot help. */
    readonly final = false,
  ) {
    super(message);
  }
}

/** What the network of this player lets through. */
export interface ConnectionCheck {
  /** Friends can probably connect to this browser without help. */
  readonly direct: boolean;
  /** Servers that pass the game on where there is no direct way. */
  readonly relays: readonly { readonly name: string; readonly works: boolean }[];
}

/** Brings players into one room. Opening and joining reject with a `ConnectionError`. */
export interface Matchmaking {
  /** Opens a room that friends can join. The same host gets the same code again if possible, so that old links go on working. */
  openRoom(): Promise<HostNetwork>;
  /** Connects to a friend's room. */
  joinRoom(roomCode: string): Promise<GuestNetwork>;
  /** Takes a few seconds. */
  checkConnection(): Promise<ConnectionCheck>;
}

/** Room codes are typed by hand, so case, spaces and dashes do not matter. */
export const normalizeCode = (raw: string): string => raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
