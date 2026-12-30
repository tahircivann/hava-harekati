import { Peer, type DataConnection, type PeerOptions } from 'peerjs';
import { HOST_ID, normalizeCode, type GuestNetwork, type HostNetwork, type Matchmaking } from '../../application/network';
import { PeerVoice } from './peerVoice';

const ID_PREFIX = 'hava-harekati-';
// No letters or digits that are easy to confuse when read out loud.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 5;
const CONNECT_TIMEOUT = 15_000;

/**
 * Browsers find each other through a PeerJS broker and then talk directly over WebRTC. By default
 * this is the free public broker; set VITE_PEER_HOST (and VITE_PEER_PORT) at build time to use
 * your own.
 */
const brokerOptions = (): PeerOptions => {
  const host: string | undefined = import.meta.env.VITE_PEER_HOST;
  if (!host) return {};
  const port = Number(import.meta.env.VITE_PEER_PORT || 443);
  return { host, port, path: '/', secure: port === 443 };
};

const randomCode = (): string =>
  Array.from(
    crypto.getRandomValues(new Uint8Array(CODE_LENGTH)),
    (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length],
  ).join('');

const describeError = (type: string): string => {
  switch (type) {
    case 'peer-unavailable':
      return 'No room with this code. Check the code, and that the host still has the game open.';
    case 'browser-incompatible':
      return 'This browser does not support WebRTC, which playing with friends needs.';
    default:
      return 'The connection service cannot be reached. Check your internet connection and try again.';
  }
};

const stayReachable = (peer: Peer): void => {
  setTimeout(() => !peer.destroyed && peer.disconnected && peer.reconnect(), 2000);
};

const openRoom = (): Promise<HostNetwork> =>
  new Promise((resolve, reject) => {
    const attempt = (triesLeft: number): void => {
      const roomCode = randomCode();
      const peer = new Peer(ID_PREFIX + roomCode, brokerOptions());
      const connections = new Map<string, DataConnection>();
      const network: HostNetwork = {
        roomCode,
        voice: new PeerVoice(peer, (pilotId) => pilotId),
        onMessage: () => {},
        onDisconnect: () => {},
        send: (guestId, text) => {
          const connection = connections.get(guestId);
          if (connection?.open) connection.send(text);
        },
        close: () => peer.destroy(),
      };

      peer.on('connection', (connection) => {
        const id = connection.peer;
        connections.set(id, connection);
        connection.on('data', (data) => {
          if (typeof data === 'string') network.onMessage(id, data);
        });
        const drop = (): void => {
          if (connections.get(id) !== connection) return;
          connections.delete(id);
          network.onDisconnect(id);
        };
        connection.on('close', drop);
        connection.on('error', drop);
        connection.on('iceStateChanged', (state) => {
          if (state === 'failed' || state === 'closed') drop();
        });
      });

      let opened = false;
      const timeout = setTimeout(() => {
        peer.destroy();
        reject(new Error(describeError('timeout')));
      }, CONNECT_TIMEOUT);
      peer.on('open', () => {
        opened = true;
        clearTimeout(timeout);
        resolve(network);
      });
      // Losing the broker does not affect friends who are already connected. Reconnect so more can join.
      peer.on('disconnected', () => opened && stayReachable(peer));
      peer.on('error', (error) => {
        if (opened) return;
        clearTimeout(timeout);
        peer.destroy();
        if (error.type === 'unavailable-id' && triesLeft > 0) attempt(triesLeft - 1);
        else reject(new Error(describeError(error.type)));
      });
    };
    attempt(3);
  });

const joinRoom = (roomCode: string): Promise<GuestNetwork> =>
  new Promise((resolve, reject) => {
    const peer = new Peer(brokerOptions());
    let connected = false;
    const fail = (reason: string): void => {
      if (connected) return;
      clearTimeout(timeout);
      peer.destroy();
      reject(new Error(reason));
    };
    const timeout = setTimeout(
      () => fail('The host did not answer. A strict firewall or mobile network can block direct connections.'),
      CONNECT_TIMEOUT,
    );
    peer.on('error', (error) => fail(describeError(error.type)));
    // Friends call each other through the broker, so it is needed after joining as well.
    peer.on('disconnected', () => connected && stayReachable(peer));
    peer.on('open', () => {
      // Only once: reconnecting to the broker opens again.
      if (connected) return;
      const hostPeer = ID_PREFIX + normalizeCode(roomCode);
      const connection = peer.connect(hostPeer, { reliable: true, serialization: 'raw' });
      const network: GuestNetwork = {
        voice: new PeerVoice(peer, (pilotId) => (pilotId === HOST_ID ? hostPeer : pilotId)),
        onMessage: () => {},
        onDisconnect: () => {},
        send: (text) => {
          if (connection.open) connection.send(text);
        },
        close: () => peer.destroy(),
      };
      connection.on('open', () => {
        connected = true;
        clearTimeout(timeout);
        resolve(network);
      });
      connection.on('data', (data) => {
        if (typeof data === 'string') network.onMessage(data);
      });
      connection.on('close', () => network.onDisconnect());
      connection.on('iceStateChanged', (state) => {
        if (state === 'failed') network.onDisconnect();
      });
    });
  });

export const peerMatchmaking: Matchmaking = { openRoom, joinRoom };
