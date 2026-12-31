import type { DataConnection } from 'peerjs';

/** Both sides open the channel under this number, so it needs no negotiation. Far away from those of PeerJS. */
const CHANNEL = 64;
/** Bytes that may wait. More would only make everything behind them older. */
const MOST_WAITING = 4000;
const MOST_WAITING_RELIABLE = 16_000;

/**
 * A second channel in the same connection for what is outdated a moment later. A normal channel
 * holds back everything until a lost packet has come again, and that is when a game freezes.
 *
 * Until the other side has been heard on it, everything takes the normal channel (as well), so
 * nobody depends on the fast one.
 */
export class FastLane {
  private readonly channel: RTCDataChannel | null;
  private heard = false;

  /** With `eager` it is used from the start, next to the normal channel. One side has to begin. */
  constructor(
    private readonly connection: DataConnection,
    private readonly eager: boolean,
    receive: (text: string) => void,
  ) {
    this.channel = open(connection);
    this.channel?.addEventListener('message', ({ data }) => {
      this.heard = true;
      if (typeof data === 'string') receive(data);
    });
  }

  send(text: string): void {
    const { channel, connection } = this;
    const ready = channel?.readyState === 'open' && (this.heard || this.eager);
    if (ready && channel.bufferedAmount < MOST_WAITING) {
      try {
        channel.send(text);
      } catch {
        // It is closing. The connection reports that itself.
      }
    }
    if (ready && this.heard) return;
    if (connection.open && (connection.dataChannel?.bufferedAmount ?? 0) < MOST_WAITING_RELIABLE) connection.send(text);
  }
}

const open = ({ peerConnection }: DataConnection): RTCDataChannel | null => {
  try {
    return peerConnection.createDataChannel('fast', { negotiated: true, id: CHANNEL, ordered: false, maxRetransmits: 0 });
  } catch {
    return null;
  }
};
