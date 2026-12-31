import { Peer, type DataConnection, type PeerOptions } from 'peerjs';
import { ConnectionError, HOST_ID, normalizeCode, type GuestNetwork, type HostNetwork, type Matchmaking } from '../../application/network';
import { FastLane } from './fastLane';
import { PeerVoice } from './peerVoice';

const ID_PREFIX = 'hava-harekati-';
// No letters or digits that are easy to confuse when read out loud.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 5;
const CONNECT_TIMEOUT = 15_000;
/** Where a browser remembers the room it opens, and how often it tries before it takes another one. */
const ROOM_KEY = 'hava-harekati-room';
const OPEN_TRIES = 4;
const OPEN_TIMEOUT = 8000;
const OPEN_AGAIN = 1500;
/** A page that was away for so long, in milliseconds, may have lost the broker without noticing. */
const LONG_AWAY = 20_000;

/**
 * STUN servers tell a browser its address on the internet. If two networks do not let each other in
 * all the same, only a TURN server helps, which passes everything on. The free public ones of PeerJS come
 * without any promise; set VITE_TURN_URLS (separated by commas), VITE_TURN_USERNAME and VITE_TURN_CREDENTIAL
 * at build time to add your own. They end up in the published page, where everybody can read them.
 */
const iceServers = (): RTCIceServer[] => {
  const { VITE_TURN_URLS: urls, VITE_TURN_USERNAME: username = '', VITE_TURN_CREDENTIAL: credential = '' } = import.meta.env as Record<string, string | undefined>;
  return [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
    ...(urls
      ? [{ urls: urls.split(',').map((url) => url.trim()), username, credential }]
      : [{ urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' }]),
  ];
};

/**
 * Browsers find each other through a PeerJS broker and then talk directly over WebRTC. By default
 * this is the free public broker; set VITE_PEER_HOST (and VITE_PEER_PORT) at build time to use
 * your own.
 */
const brokerOptions = (): PeerOptions => {
  const host: string | undefined = import.meta.env.VITE_PEER_HOST;
  const config = { iceServers: iceServers() };
  if (!host) return { config };
  const port = Number(import.meta.env.VITE_PEER_PORT || 443);
  return { host, port, path: '/', secure: port === 443, config };
};

const randomCode = (): string =>
  Array.from(
    crypto.getRandomValues(new Uint8Array(CODE_LENGTH)),
    (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length],
  ).join('');

const rememberedCode = (): string | null => {
  try {
    const code = normalizeCode(localStorage.getItem(ROOM_KEY) ?? '');
    return code.length === CODE_LENGTH ? code : null;
  } catch {
    return null;
  }
};

const remember = (code: string): void => {
  try {
    localStorage.setItem(ROOM_KEY, code);
  } catch {
    // Private windows may refuse storage. The next room gets a new code then.
  }
};

/** With the technical name at the end, for reports. */
const errorOf = (type: string): ConnectionError => {
  switch (type) {
    case 'peer-unavailable':
      return new ConnectionError('There is no open room with this code. Check the code, and that the host has opened the room.');
    case 'browser-incompatible':
      return new ConnectionError('This browser does not support WebRTC, which playing with friends needs.', true);
    default:
      return new ConnectionError(`The connection service cannot be reached. Check your internet connection. (${type})`);
  }
};

/** Which ways out of the own network the browser has found, for reports: "relay" is a TURN server. */
const waysOut = (connection: RTCPeerConnection): string => {
  const sdp = connection.localDescription?.sdp ?? '';
  return ['host', 'srflx', 'relay'].filter((type) => sdp.includes(`typ ${type}`)).join(' ') || 'none';
};

/** Why nothing came of a connection to a room that exists. */
const failureOf = (connection: RTCPeerConnection): ConnectionError =>
  connection.remoteDescription
    ? new ConnectionError(`Your network and the network of the host do not let each other in. Try another network, such as a mobile hotspot, or let somebody else open the room. (${waysOut(connection)})`)
    : new ConnectionError('The page of the host does not react. Ask the host to look at the game, and to reload the page if that does not help.');

const stayReachable = (peer: Peer): void => {
  setTimeout(() => !peer.destroyed && peer.disconnected && peer.reconnect(), 2000);
};

/**
 * After a change of network or a sleep the browser may believe for minutes in a connection to the
 * broker that is long gone, and nobody finds the room. A new one is quick.
 */
const renew = (peer: Peer): void => {
  if (peer.destroyed || peer.disconnected) return;
  peer.disconnect();
  peer.reconnect();
};

const openRoom = (): Promise<HostNetwork> =>
  new Promise((resolve, reject) => {
    const attempt = (roomCode: string, triesLeft: number): void => {
      const peer = new Peer(ID_PREFIX + roomCode, brokerOptions());
      const connections = new Map<string, DataConnection>();
      const fastLanes = new Map<string, FastLane>();
      const network: HostNetwork = {
        roomCode,
        voice: new PeerVoice(peer, (pilotId) => pilotId),
        onMessage: () => {},
        onDisconnect: () => {},
        send: (guestId, text) => {
          const connection = connections.get(guestId);
          if (connection?.open) connection.send(text);
        },
        sendFast: (guestId, text) => fastLanes.get(guestId)?.send(text),
        refresh: () => {
          // Not while somebody is just coming in.
          if ([...connections.values()].every(({ open }) => open)) renew(peer);
        },
        close: () => peer.destroy(),
      };
      const online = (): void => network.refresh();
      let awaySince = 0;
      // Sending the link to friends on a phone means leaving the page for a while.
      const seen = (): void => {
        if (document.hidden) awaySince = Date.now();
        else if (Date.now() - awaySince > LONG_AWAY) network.refresh();
      };
      window.addEventListener('online', online);
      document.addEventListener('visibilitychange', seen);
      peer.on('close', () => {
        window.removeEventListener('online', online);
        document.removeEventListener('visibilitychange', seen);
      });

      peer.on('connection', (connection) => {
        const id = connection.peer;
        connections.set(id, connection);
        connection.on('open', () => fastLanes.set(id, new FastLane(connection, false, (text) => connections.get(id) === connection && network.onMessage(id, text))));
        connection.on('data', (data) => {
          if (typeof data === 'string') network.onMessage(id, data);
        });
        const drop = (): void => {
          if (connections.get(id) !== connection) return;
          connections.delete(id);
          fastLanes.delete(id);
          network.onDisconnect(id);
        };
        connection.on('close', drop);
        connection.on('error', drop);
        connection.on('iceStateChanged', (state) => {
          if (state === 'failed' || state === 'closed') drop();
        });
      });

      let opened = false;
      let failed = false;
      const fail = (type: string): void => {
        if (opened || failed) return;
        failed = true;
        clearTimeout(timeout);
        peer.destroy();
        const error = errorOf(type);
        if (triesLeft === 0 || error.final) reject(error);
        // A code that stays taken belongs to somebody else.
        else setTimeout(() => attempt(type === 'unavailable-id' && triesLeft < OPEN_TRIES - 1 ? randomCode() : roomCode, triesLeft - 1), OPEN_AGAIN);
      };
      const timeout = setTimeout(() => fail('timeout'), OPEN_TIMEOUT);
      peer.on('open', () => {
        if (opened) return;
        opened = true;
        clearTimeout(timeout);
        remember(roomCode);
        resolve(network);
      });
      // Losing the broker does not affect friends who are already connected. Reconnect so more can join.
      peer.on('disconnected', () => opened && stayReachable(peer));
      peer.on('error', (error) => fail(error.type));
    };
    attempt(rememberedCode() ?? randomCode(), OPEN_TRIES - 1);
  });

const joinRoom = (roomCode: string): Promise<GuestNetwork> =>
  new Promise((resolve, reject) => {
    const peer = new Peer(brokerOptions());
    let connected = false;
    let connection: RTCPeerConnection | null = null;
    const fail = (reason: ConnectionError): void => {
      if (connected) return;
      clearTimeout(timeout);
      peer.destroy();
      reject(reason);
    };
    const timeout = setTimeout(
      () => fail(connection ? failureOf(connection) : errorOf('timeout')),
      CONNECT_TIMEOUT,
    );
    peer.on('error', (error) => fail(errorOf(error.type)));
    // Friends call each other through the broker, so it is needed after joining as well.
    peer.on('disconnected', () => connected && stayReachable(peer));
    peer.on('open', () => {
      // Only once: reconnecting to the broker opens again.
      if (connection) return;
      const hostPeer = ID_PREFIX + normalizeCode(roomCode);
      const line = peer.connect(hostPeer, { reliable: true, serialization: 'raw' });
      // PeerJS forgets it as soon as it fails.
      const attempt = line.peerConnection;
      connection = attempt;
      let fastLane: FastLane | null = null;
      const network: GuestNetwork = {
        voice: new PeerVoice(peer, (pilotId) => (pilotId === HOST_ID ? hostPeer : pilotId)),
        onMessage: () => {},
        onDisconnect: () => {},
        send: (text) => {
          if (line.open) line.send(text);
        },
        sendFast: (text) => fastLane?.send(text),
        close: () => peer.destroy(),
      };
      line.on('open', () => {
        connected = true;
        clearTimeout(timeout);
        fastLane = new FastLane(line, true, (text) => network.onMessage(text));
        resolve(network);
      });
      line.on('data', (data) => {
        if (typeof data === 'string') network.onMessage(data);
      });
      line.on('close', () => network.onDisconnect());
      line.on('iceStateChanged', (state) => {
        if (state !== 'failed') return;
        fail(failureOf(attempt));
        network.onDisconnect();
      });
    });
  });

export const peerMatchmaking: Matchmaking = { openRoom, joinRoom };
