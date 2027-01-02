import type { MediaConnection, Peer } from 'peerjs';
import type { VoiceLine } from '../../application/network';
import { createSpeechGate, loudnessOf } from './speechGate';

/** Lets the end of a word through after the button is released. */
const TAIL = 180;
const RETRY_AFTER = 4000;
const MOST_TRIES = 6;
/** ms between two looks at how loud the microphone is. */
const LISTEN_EVERY = 80;

const reasonFor = (error: unknown): string => {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError') return 'The browser does not allow the microphone. Allow it next to the address bar, then try again.';
  if (name === 'NotFoundError') return 'No microphone was found.';
  return 'The microphone cannot be used. Another program may be using it.';
};

/**
 * Everybody with a microphone calls everybody else, and nobody sends a voice back on a call they
 * receive. So friends without a microphone can still listen.
 */
export class PeerVoice implements VoiceLine {
  private microphone: MediaStream | null = null;
  private members: readonly string[] = [];
  private readonly calls = new Map<string, MediaConnection>();
  private readonly heard = new Map<string, HTMLAudioElement>();
  /** Calls from somebody the host has not told us about yet. */
  private readonly unknown = new Map<string, MediaConnection>();
  private readonly tries = new Map<string, number>();
  private closing: ReturnType<typeof setTimeout> | undefined;
  private stopListening: () => void = () => {};

  constructor(
    private readonly peer: Peer,
    private readonly peerIdOf: (pilotId: string) => string,
  ) {
    peer.on('call', (call) => {
      if (this.members.includes(call.peer)) this.answer(call);
      else this.unknown.set(call.peer, call);
    });
    peer.on('close', () => this.hangUp());
  }

  async open(): Promise<void> {
    if (this.microphone) return;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot use a microphone here.');
    try {
      const microphone = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (this.peer.destroyed) {
        for (const track of microphone.getTracks()) track.stop();
        return;
      }
      this.microphone = microphone;
    } catch (error) {
      throw new Error(reasonFor(error));
    }
    this.setOpen(false);
    this.tries.clear();
    for (const id of this.members) this.call(id);
  }

  close(): void {
    this.listen(null);
    for (const track of this.microphone?.getTracks() ?? []) track.stop();
    this.microphone = null;
    const calls = [...this.calls.values()];
    this.calls.clear();
    for (const call of calls) call.close();
  }

  talk(on: boolean): void {
    clearTimeout(this.closing);
    if (on) this.setOpen(true);
    else this.closing = setTimeout(() => this.setOpen(false), TAIL);
  }

  listen(heard: ((speaking: boolean) => void) | null): void {
    this.stopListening();
    this.stopListening = () => {};
    if (!heard || !this.microphone) return;
    const context = new AudioContext();
    void context.resume();
    const ear = context.createAnalyser();
    const samples = new Float32Array(ear.fftSize);
    context.createMediaStreamSource(this.microphone).connect(ear);
    const speaks = createSpeechGate();
    const timer = setInterval(() => {
      ear.getFloatTimeDomainData(samples);
      heard(speaks(loudnessOf(samples), performance.now()));
    }, LISTEN_EVERY);
    this.stopListening = () => {
      clearInterval(timer);
      void context.close();
      heard(false);
    };
  }

  reach(pilotIds: readonly string[]): void {
    this.members = pilotIds.map(this.peerIdOf);
    for (const [id, call] of [...this.calls]) {
      if (this.members.includes(id)) continue;
      this.calls.delete(id);
      call.close();
    }
    for (const id of [...this.heard.keys()]) if (!this.members.includes(id)) this.silence(id);
    for (const id of this.members) {
      const waiting = this.unknown.get(id);
      this.unknown.delete(id);
      if (waiting) this.answer(waiting);
      this.call(id);
    }
  }

  private setOpen(open: boolean): void {
    for (const track of this.microphone?.getAudioTracks() ?? []) track.enabled = open;
  }

  private call(id: string): void {
    if (!this.microphone || this.calls.has(id) || this.peer.destroyed) return;
    const tried = this.tries.get(id) ?? 0;
    if (tried >= MOST_TRIES) return;
    this.tries.set(id, tried + 1);
    // Undefined while the connection to the broker is down.
    const call = this.peer.call(id, this.microphone) as MediaConnection | undefined;
    const again = (): void => {
      if (call && this.calls.get(id) !== call) return;
      this.calls.delete(id);
      setTimeout(() => this.members.includes(id) && this.call(id), RETRY_AFTER);
    };
    if (!call) return again();
    this.calls.set(id, call);
    call.on('close', again);
    call.on('error', again);
    call.on('iceStateChanged', (state) => {
      if (state === 'connected') this.tries.delete(id);
      else if (state === 'failed') call.close();
    });
  }

  private answer(call: MediaConnection): void {
    const id = call.peer;
    call.on('stream', (stream) => {
      this.silence(id);
      const audio = new Audio();
      audio.srcObject = stream;
      this.heard.set(id, audio);
      this.play(id, audio);
      call.on('close', () => this.heard.get(id) === audio && this.silence(id));
    });
    call.answer();
  }

  /** Some phones only start a sound during a touch, so a refused one waits for the next. */
  private play(id: string, audio: HTMLAudioElement): void {
    audio.play().catch(() => {
      const again = (): void => {
        if (this.heard.get(id) === audio) this.play(id, audio);
      };
      window.addEventListener('pointerup', again, { once: true });
    });
  }

  private silence(id: string): void {
    const audio = this.heard.get(id);
    if (!audio) return;
    audio.pause();
    audio.srcObject = null;
    this.heard.delete(id);
  }

  private hangUp(): void {
    clearTimeout(this.closing);
    this.close();
    for (const id of [...this.heard.keys()]) this.silence(id);
    this.members = [];
    this.unknown.clear();
  }
}
