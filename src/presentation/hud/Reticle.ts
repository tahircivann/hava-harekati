import type { AircraftFrame, OwnFrame } from '../../application/Frame';
import { AIRCRAFT_SPECS } from '../../domain/aircraft/AircraftSpec';
import { clamp, distance, lerp, type Vec3 } from '../../domain/shared/math';
import { sightOf, solveGunsight, type Solution } from './gunsight';
import { circle, IVORY, RED, slashes, YELLOW, type Pen } from './Pen';
import type { ScreenPoint, ViewProjection } from './MarkerLayer';

/** Radius of the sight without a target, px. */
const REST = 18;
/** Seconds to move over to another target. */
const GLIDE = 0.18;
const HIT_SECONDS = 0.14;
const KILL_SECONDS = 0.6;

interface Place {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

/** The sight of the guns: rests on the nose, and frames the target once it is in range. */
export class Reticle {
  private targetId: string | null = null;
  /** Relative to the nose. */
  private shown: Place = { x: 0, y: 0, r: REST };
  private from = this.shown;
  private glide = 0;
  private hit = 0;
  private kill = 0;
  /** Where the last victim was. */
  private grave: Vec3 | null = null;

  confirmHit(): void {
    this.hit = HIT_SECONDS;
  }

  confirmKill(at: Vec3): void {
    this.kill = KILL_SECONDS;
    this.grave = at;
  }

  /** From its middle to its outer edge, px. */
  get reach(): number {
    return this.shown.r * 1.1 + 16;
  }

  /** Finds what the guns are aimed at. */
  aim(own: OwnFrame, enemies: readonly AircraftFrame[]): Solution | null {
    const solution = solveGunsight(own, enemies, this.targetId);
    const id = solution?.target.id ?? null;
    if (id !== this.targetId) {
      this.targetId = id;
      this.from = this.shown;
      this.glide = 1;
    }
    return solution;
  }

  draw(pen: Pen, own: OwnFrame, nose: ScreenPoint, solution: Solution | null, view: ViewProjection, size: number, dt: number): void {
    this.hit = Math.max(0, this.hit - dt);
    this.kill = Math.max(0, this.kill - dt);
    this.glide = Math.max(0, this.glide - dt / GLIDE);
    const kind = sightOf(own.aircraft.model);
    const mark = solution && view(solution.mark);
    const wanted = mark ? { x: mark.x - nose.x, y: mark.y - nose.y, r: clamp(reachOf(solution.target, own, view) + 5 * size, REST * size, 92 * size) } : { x: 0, y: 0, r: REST * size };
    const left = this.glide * this.glide;
    this.shown = { x: lerp(wanted.x, this.from.x, left), y: lerp(wanted.y, this.from.y, left), r: lerp(wanted.r, this.from.r, left) };
    const at: Place = { x: nose.x + this.shown.x, y: nose.y + this.shown.y, r: this.shown.r };

    const colour = solution ? YELLOW : IVORY;
    const firm = solution?.onTarget === true;
    if (kind === 'jet') {
      if (solution) this.drawPipper(pen, at, solution.range / own.gunRange, firm, size);
    } else {
      pen.faded(solution ? 1 : 0.8, () => {
        if (kind === 'gyro') drawGems(pen, at, colour, firm, size);
        else drawRing(pen, at, colour, firm, size);
        pen.shape(colour, circle(at.x, at.y, (firm ? 3.4 : 2.2) * size));
      });
      // The plain rockets still go to where the nose points.
      const apart = Math.hypot(this.shown.x, this.shown.y);
      pen.faded(clamp((apart - 12) / 14, 0, 0.85), () => drawNose(pen, nose, size));
    }

    const grave = this.kill > 0 && this.grave && view(this.grave);
    if (grave && grave.inFront) {
      const gone = 1 - this.kill / KILL_SECONDS;
      const { x, y } = grave;
      pen.faded(1 - gone * gone, () => {
        if (kind === 'gyro') drawGems(pen, { x, y, r: (40 + gone * 130) * size }, IVORY, false, size);
        pen.line(RED, 5 * size, slashes(x, y, (10 + gone * 14) * size, (30 + gone * 24) * size));
      });
    } else if (this.hit > 0) {
      pen.line(IVORY, 3 * size, slashes(at.x, at.y, 8 * size, 17 * size));
    }
  }

  /** The dot of a jet, with a ring that runs out as the target comes closer. */
  private drawPipper(pen: Pen, { x, y }: Place, range: number, firm: boolean, size: number): void {
    const r = 21 * size;
    pen.faded(0.5, () => pen.line(YELLOW, 1.4 * size, circle(x, y, r)));
    pen.line(YELLOW, (firm ? 4.4 : 3) * size, (g) => g.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + clamp(range, 0.02, 1) * Math.PI * 2));
    pen.shape(YELLOW, circle(x, y, (firm ? 3.6 : 2.4) * size));
  }
}

/** Half the span of the target on the screen. */
const reachOf = (target: AircraftFrame, own: OwnFrame, view: ViewProjection): number => {
  const { position } = target;
  const range = Math.max(1, distance(position, own.aircraft.position));
  const half = AIRCRAFT_SPECS[target.model].hull.x / range;
  const [dx, dz] = [position.x - own.aircraft.position.x, position.z - own.aircraft.position.z];
  const middle = view(position);
  // Seen from the side it takes up as much room as from behind, so any direction across the view will do.
  const tip = Math.hypot(dx, dz) > range * 0.2 ? view({ x: position.x - dz * half, y: position.y, z: position.z + dx * half }) : view({ ...position, x: position.x + half * range });
  return tip.inFront ? Math.hypot(tip.x - middle.x, tip.y - middle.y) : 0;
};

const drawGems = (pen: Pen, { x, y, r }: Place, colour: string, firm: boolean, size: number): void => {
  const long = (firm ? 16 : 10) * size;
  const wide = (firm ? 4 : 3) * size;
  const trace = (g: CanvasRenderingContext2D): void => {
    for (let i = 0; i < 6; i++) {
      const [cos, sin] = [Math.cos((i * Math.PI) / 3), Math.sin((i * Math.PI) / 3)];
      const point = (along: number, across: number): [number, number] => [x + along * cos - across * sin, y + along * sin + across * cos];
      g.moveTo(...point(r, 0));
      g.lineTo(...point(r + long / 2, wide));
      g.lineTo(...point(r + long, 0));
      g.lineTo(...point(r + long / 2, -wide));
      g.closePath();
    }
  };
  pen.glow(colour, trace);
  pen.shape(colour, trace);
};

const drawRing = (pen: Pen, { x, y, r }: Place, colour: string, firm: boolean, size: number): void => {
  const out = 14 * size;
  const trace = (g: CanvasRenderingContext2D): void => {
    for (let i = 0; i < 4; i++) {
      const start = (i * Math.PI) / 2 + 0.2;
      g.moveTo(x + Math.cos(start) * r, y + Math.sin(start) * r);
      g.arc(x, y, r, start, start + Math.PI / 2 - 0.4);
    }
    g.moveTo(x - r - out, y);
    g.lineTo(x - r + 5 * size, y);
    g.moveTo(x + r + out, y);
    g.lineTo(x + r - 5 * size, y);
    g.moveTo(x, y + r + out);
    g.lineTo(x, y + r - 5 * size);
    g.moveTo(x, y - r - 7 * size);
    g.lineTo(x, y - r + 5 * size);
  };
  pen.glow(colour, trace);
  pen.line(colour, (firm ? 3.4 : 2) * size, trace);
};

const drawNose = (pen: Pen, { x, y }: ScreenPoint, size: number): void =>
  pen.line(IVORY, 2 * size, (g) => {
    for (const side of [-1, 1]) {
      g.moveTo(x + side * 15 * size, y);
      g.lineTo(x + side * 6 * size, y);
    }
    g.moveTo(x, y + 6 * size);
    g.lineTo(x, y + 13 * size);
  });
