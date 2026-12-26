/** Connection of the host to all guests. Implemented with WebRTC in the infrastructure layer. */
export interface HostNetwork {
  /** What friends type in, or receive as part of a link, to join. */
  readonly roomCode: string;
  onMessage: (guestId: string, text: string) => void;
  onDisconnect: (guestId: string) => void;
  send(guestId: string, text: string): void;
  close(): void;
}

/** Connection of a guest to the host. */
export interface GuestNetwork {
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
