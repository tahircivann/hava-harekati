import type { OwnFrame } from '../application/Frame';
import type { Link } from '../application/GameSession';
import type { ControlInput } from '../domain/flight/ControlInput';
import { clamp, dot, forwardOf, wrapAngle } from '../domain/shared/math';
import { h, setText } from './dom';
import { t } from './language/language';
import { version } from './version';

/** Seconds the report looks back. */
const MEMORY = 60;
/** Frames per second below which the game is hard to fly, and for how many seconds in a row. */
const SLOW = 24;
const SLOW_FOR = 8;
/** Seconds without a word from the host until the player is told. */
const SILENCE = 2;
/** Graphics "cards" that are really the processor. */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;
const DEGREES = 180 / Math.PI;

interface Second {
  readonly fps: number;
  /** Longest frame in ms. */
  readonly worst: number;
  readonly delay: number | null;
  readonly steering: string;
  /** How far the player wants to turn: degrees to the aim point, or per cent of the stick. */
  readonly wanted: string;
  /** Km/h, and degrees per second to the right. */
  readonly speed: number;
  readonly turn: number;
  /** The player wants to turn and the aircraft does not. */
  readonly stuck: boolean;
}

export interface Moment {
  readonly seconds: number;
  /** Null while there is no aircraft to fly. */
  readonly own: OwnFrame | null;
  readonly input: ControlInput;
  readonly steering: string;
  readonly link: Link | null;
}

/**
 * Watches how smoothly the game runs and whether the aircraft does what the player wants. Everything
 * stays on this machine until the player copies the report.
 */
export class Diagnostics {
  readonly root = h('p', { className: 'frame-rate', hidden: true });
  private seconds: Second[] = [];
  private elapsed = 0;
  private frames = 0;
  private worst = 0;
  private turned = 0;
  private lastYaw: number | null = null;
  private wantedBefore = false;
  private slowFor = 0;
  private toldSlow = false;
  private toldSilence = false;
  private readonly card: string;

  constructor(
    gl: WebGLRenderingContext | WebGL2RenderingContext,
    private readonly tell: (text: string) => void,
  ) {
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    this.card = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  }

  begin(): void {
    this.seconds = [];
    this.lastYaw = null;
    this.wantedBefore = false;
    this.slowFor = 0;
  }

  /** Call once per drawn frame of a flight. */
  observe({ seconds, own, input, steering, link }: Moment): void {
    this.elapsed += seconds;
    this.frames += 1;
    this.worst = Math.max(this.worst, seconds);
    const flying = own?.aircraft.alive === true;
    if (flying) {
      const { yaw } = own.aircraft.attitude;
      if (this.lastYaw !== null) this.turned -= wrapAngle(yaw - this.lastYaw);
      this.lastYaw = yaw;
    } else this.lastYaw = null;
    this.watchHost(link);
    if (this.elapsed < 1) return;

    const fps = this.frames / this.elapsed;
    const delay = link ? Math.round(link.delay * 1000) : null;
    if (flying) {
      const turn = (this.turned / this.elapsed) * DEGREES;
      const { text, much } = wantedTurn(input, own);
      this.seconds.push({
        fps,
        worst: this.worst * 1000,
        delay,
        steering,
        wanted: text,
        speed: own.aircraft.speed * 3.6,
        turn,
        // Rolling into a turn takes a moment.
        stuck: much && this.wantedBefore && Math.abs(turn) < 4,
      });
      this.wantedBefore = much;
      if (this.seconds.length > MEMORY) this.seconds.shift();
    }
    setText(this.root, delay === null ? t('{0} FPS', Math.round(fps)) : t('{0} FPS, {1} ms to the host', Math.round(fps), delay));
    this.watchPace(fps);
    this.elapsed = 0;
    this.frames = 0;
    this.worst = 0;
    this.turned = 0;
  }

  private watchPace(fps: number): void {
    this.slowFor = fps < SLOW ? this.slowFor + 1 : 0;
    if (this.slowFor < SLOW_FOR || this.toldSlow) return;
    this.toldSlow = true;
    this.tell(t(SOFTWARE.test(this.card) ? 'Turn on hardware acceleration in your browser' : 'The game runs slowly here: close other tabs'));
  }

  private watchHost(link: Link | null): void {
    const silent = (link?.silence ?? 0) > SILENCE;
    if (silent && !this.toldSilence) this.tell(t('No word from the host: the connection is slow'));
    this.toldSilence = silent;
  }

  /** Plain text for the person who takes care of the game. No names, no room codes. `facts` are settings and the like. */
  report(facts: Readonly<Record<string, string | number | boolean>>): string {
    const { seconds } = this;
    const all = seconds.map(({ fps }) => fps);
    const average = all.reduce((sum, fps) => sum + fps, 0) / Math.max(1, all.length);
    const row = (s: Second, i: number): string =>
      [
        `${i - seconds.length + 1}s`.padStart(4),
        `${Math.round(s.fps)}fps`.padStart(6),
        `${Math.round(s.worst)}ms`.padStart(6),
        s.delay === null ? '' : `net ${s.delay}ms`,
        s.steering,
        s.wanted,
        `${Math.round(s.speed)}km/h`,
        `turn ${Math.round(s.turn)}/s`,
        s.stuck ? 'NOT TURNING' : '',
      ]
        .filter(Boolean)
        .join(' ');
    return [
      'Hava Harekati report',
      version(),
      ...Object.entries(facts).map(([name, value]) => `${name}: ${value}`),
      `graphics: ${this.card}`,
      `browser: ${navigator.userAgent}`,
      `window: ${window.innerWidth}x${window.innerHeight} at ${window.devicePixelRatio}, touch points ${navigator.maxTouchPoints}`,
      seconds.length > 0
        ? `last ${seconds.length}s of flight: ${Math.round(average)} fps on average, ${Math.round(Math.min(...all))} at worst, not turning ${seconds.filter(({ stuck }) => stuck).length}s`
        : 'no flight yet',
      ...seconds.map(row),
    ].join('\n');
  }
}

const wantedTurn = ({ aim, steerX, steerY, roll, rudder }: ControlInput, { aircraft }: OwnFrame): { text: string; much: boolean } => {
  const extra = `${roll ? ' roll' : ''}${rudder ? ' rudder' : ''}`;
  if (!aim) return { text: `stick ${Math.round(steerX * 100)}/${Math.round(steerY * 100)}${extra}`, much: Math.abs(steerX) > 0.5 };
  const off = Math.acos(clamp(dot(forwardOf({ ...aim, bank: 0 }), forwardOf(aircraft.attitude)), -1, 1)) * DEGREES;
  const sideways = Math.abs(wrapAngle(aim.yaw - aircraft.attitude.yaw)) * DEGREES;
  return { text: `aim ${Math.round(off)}deg${extra}`, much: sideways > 25 };
};
