import type { AircraftFrame, OwnFrame } from '../../application/Frame';
import { lerp, type Vec3 } from '../../domain/shared/math';
import { isJet, solveGunsight, type Solution } from './gunsight';
import { circle, GREEN, IVORY, RED, slashes, YELLOW, type Pen } from './Pen';
import type { ScreenPoint, ViewProjection } from './MarkerLayer';

/** Radius of the ring around the place to aim at: wide open, and closed. */
const OPEN = 80;
const SHUT = 14;
/** Seconds in which the ring closes in on another target. */
const GLIDE = 0.25;
const HIT_SECONDS = 0.14;
const KILL_SECONDS = 0.6;

/** The sight of the guns. */
export class Reticle {
  private targetId: string | null = null;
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

  /** Finds what the guns are aimed at. */
  aim(own: OwnFrame, enemies: readonly AircraftFrame[]): Solution | null {
    const solution = solveGunsight(own, enemies, this.targetId);
    const id = solution?.target.id ?? null;
    if (id !== this.targetId) {
      this.targetId = id;
      this.glide = 1;
    }
    return solution;
  }

  draw(pen: Pen, own: OwnFrame, nose: ScreenPoint, solution: Solution | null, view: ViewProjection, size: number, dt: number): void {
    this.hit = Math.max(0, this.hit - dt);
    this.kill = Math.max(0, this.kill - dt);
    this.glide = Math.max(0, this.glide - dt / GLIDE);
    const firm = solution?.onTarget === true;
    const lead = solution && view(solution.lead);
    if (solution && lead?.inFront) {
      const open = lerp(solution.open, 1, this.glide * this.glide);
      drawRing(pen, lead, view(solution.target.position), open, firm, size);
    }
    drawCrosshair(pen, nose, firm ? YELLOW : isJet(own.aircraft.model) ? GREEN : IVORY, firm, size);

    const grave = this.kill > 0 && this.grave && view(this.grave);
    if (grave && grave.inFront) {
      const gone = 1 - this.kill / KILL_SECONDS;
      const { x, y } = grave;
      pen.faded(1 - gone * gone, () => {
        pen.line(IVORY, 2.4 * size, circle(x, y, (30 + gone * 90) * size));
        pen.line(RED, 5 * size, slashes(x, y, (10 + gone * 14) * size, (30 + gone * 24) * size));
      });
    } else if (this.hit > 0) {
      pen.line(IVORY, 3 * size, slashes(nose.x, nose.y, 8 * size, 17 * size));
    }
  }
}

/** Shows where the nose and the plain rockets point. The ring closes between its strokes. */
const drawCrosshair = (pen: Pen, { x, y }: ScreenPoint, colour: string, firm: boolean, size: number): void => {
  const from = (firm ? 17 : 6) * size;
  const to = (firm ? 27 : 17) * size;
  pen.line(colour, (firm ? 3.6 : 2.8) * size, (g) => {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      g.moveTo(x + dx * from, y + dy * from);
      g.lineTo(x + dx * to, y + dy * to);
    }
  });
};

/** The yellow ring around the place ahead of an enemy. It closes as the nose comes nearer. Once it is shut, the guns hit. */
const drawRing = (pen: Pen, { x, y }: ScreenPoint, target: ScreenPoint, open: number, firm: boolean, size: number): void => {
  const apart = Math.hypot(target.x - x, target.y - y);
  // Tells whose ring it is.
  if (apart > 24 * size) {
    const gap = (10 * size) / apart;
    pen.faded(0.55, () =>
      pen.line(YELLOW, 1.6 * size, (g) => {
        g.moveTo(target.x, target.y);
        g.lineTo(x + (target.x - x) * gap, y + (target.y - y) * gap);
      }),
    );
  }
  const ring = circle(x, y, lerp(SHUT, OPEN, open) * size);
  if (firm) pen.glow(YELLOW, ring);
  // Far from the nose it only shows the way.
  pen.faded(1 - open * 0.25, () => pen.line(YELLOW, (firm ? 6 : 3.2) * size, ring));
  pen.shape(YELLOW, circle(x, y, (firm ? 5 : 3) * size));
};
