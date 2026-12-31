import type { ConnectionCheck } from '../../application/network';

/** Free for everybody, published by the Open Relay Project for programs that share a secret with it. */
const OPEN_RELAY = 'staticauth.openrelay.metered.ca';
const OPEN_RELAY_SECRET = 'openrelayprojectsecret';
/** How long a login to it is good for, in seconds: a long evening. */
const LOGIN_LASTS = 24 * 3600;
const CHECK_SECONDS = 8;

const STUN: RTCIceServer = { urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] };

/** The login names the second it ends, and its password proves that the secret is known. */
export const loginFor = async (secret: string, now: number): Promise<{ username: string; credential: string }> => {
  const encoder = new TextEncoder();
  const username = `${Math.floor(now / 1000) + LOGIN_LASTS}:pilot`;
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(username)));
  return { username, credential: btoa(String.fromCharCode(...signature)) };
};

/**
 * TURN servers pass everything on when two networks do not let each other in. The game stays encrypted
 * from browser to browser. The free ones come without any promise, so there are two; the first also works
 * where only web pages get through (ports 80 and 443, over TCP). Set VITE_TURN_URLS (separated by commas),
 * VITE_TURN_USERNAME and VITE_TURN_CREDENTIAL at build time to use your own instead. They end up in the
 * published page, where everybody can read them.
 */
const relays = async (): Promise<RTCIceServer[]> => {
  const { VITE_TURN_URLS: own, VITE_TURN_USERNAME: username = '', VITE_TURN_CREDENTIAL: credential = '' } = import.meta.env as Record<string, string | undefined>;
  if (own) return [{ urls: own.split(',').map((url) => url.trim()), username, credential }];
  const peerJs = { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' };
  // Browsers only sign on safe pages (https or this machine).
  if (!globalThis.crypto?.subtle) return [peerJs];
  const urls = [`turn:${OPEN_RELAY}:80`, `turn:${OPEN_RELAY}:443?transport=tcp`, `turns:${OPEN_RELAY}:443?transport=tcp`];
  return [{ urls, ...(await loginFor(OPEN_RELAY_SECRET, Date.now())) }, peerJs];
};

/** STUN servers tell a browser its address on the internet, which is enough for most networks. */
export const iceServers = async (): Promise<RTCIceServer[]> => [STUN, ...(await relays())];

/** Whether this way out of the own network works, without connecting to anybody. */
const finds = (type: RTCIceCandidateType, server: RTCIceServer): Promise<boolean> =>
  new Promise((resolve) => {
    const connection = new RTCPeerConnection({ iceServers: [server] });
    const end = (found: boolean): void => {
      clearTimeout(timeout);
      connection.close();
      resolve(found);
    };
    const timeout = setTimeout(() => end(false), CHECK_SECONDS * 1000);
    connection.onicecandidate = ({ candidate }) => {
      if (candidate?.type === type) end(true);
      else if (!candidate) end(false);
    };
    connection.createDataChannel('check');
    void connection.setLocalDescription();
  });

/** Asks every server by itself, so that one that works does not hide one that does not. */
export const checkConnection = async (): Promise<ConnectionCheck> => {
  const servers = (await relays()).flatMap(({ urls, ...login }) => [urls].flat().map((url) => ({ urls: url, ...login })));
  const [direct, ...found] = await Promise.all([finds('srflx', STUN), ...servers.map((server) => finds('relay', server))]);
  return { direct: direct ?? false, relays: servers.map(({ urls }, i) => ({ name: urls.replace(/^(turns?):.*?([^.]+\.[^.:]+):/, '$1 $2 '), works: found[i] ?? false })) };
};
