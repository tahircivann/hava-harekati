import type { AircraftFrame, OwnFrame } from '../../application/Frame';
import { clamp, lerp, type Vec3 } from '../../domain/shared/math';
import { isJet, solveGunsight, type Solution } from './gunsight';
import { circle, IVORY, RED, slashes, YELLOW, type Pen } from './Pen';
import type { ScreenPoint, ViewProjection } from './MarkerLayer';

/** Seconds to move over to another target. */
const GLIDE = 0.18;
const HIT_SECONDS = 0.14;
const KILL_SECONDS = 0.6;

interface Place {
  readonly x: number;
  readonly y: number;
}

/** The sight of the guns. */
export class Reticle {
  private targetId: string | null = null;
  /** The pipper of a jet, relative to the nose. */
  private shown: Place = { x: 0, y: 0 };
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
    const firm = solution?.onTarget === true;
    let at: Place = nose;
    if (isJet(own.aircraft.model)) at = this.drawPipper(pen, own, nose, solution, view, size);
    else {
      const lead = solution && view(solution.lead);
      if (solution && lead?.inFront) drawLead(pen, lead, view(solution.target.position), firm, size);
      drawCrosshair(pen, nose, firm, size);
    }

    const grave = this.kill > 0 && this.grave && view(this.grave);
    if (grave && grave.inFront) {
      const gone = 1 - this.kill / KILL_SECONDS;
      const { x, y } = grave;
      pen.faded(1 - gone * gone, () => {
        pen.line(IVORY, 2.4 * size, circle(x, y, (30 + gone * 90) * size));
        pen.line(RED, 5 * size, slashes(x, y, (10 + gone * 14) * size, (30 + gone * 24) * size));
      });
    } else if (this.hit > 0) {
      pen.line(IVORY, 3 * size, slashes(at.x, at.y, 8 * size, 17 * size));
    }
  }

  /** The dot of a jet, with a ring that runs out as the target comes closer. It belongs on the target. */
  private drawPipper(pen: Pen, own: OwnFrame, nose: ScreenPoint, solution: Solution | null, view: ViewProjection, size: number): Place {
    const mark = solution && view(solution.mark);
    const wanted = mark ? { x: mark.x - nose.x, y: mark.y - nose.y } : { x: 0, y: 0 };
    const left = this.glide * this.glide;
    this.shown = { x: lerp(wanted.x, this.from.x, left), y: lerp(wanted.y, this.from.y, left) };
    const [x, y] = [nose.x + this.shown.x, nose.y + this.shown.y];
    if (!solution) return { x, y };
    const r = 21 * size;
    const range = clamp(solution.range / own.gunRange, 0.02, 1);
    pen.faded(0.5, () => pen.line(YELLOW, 1.4 * size, circle(x, y, r)));
    pen.line(YELLOW, (solution.onTarget ? 4.4 : 3) * size, (g) => g.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + range * Math.PI * 2));
    pen.shape(YELLOW, circle(x, y, (solution.onTarget ? 3.6 : 2.4) * size));
    return { x, y };
  }
}

/** Shows where the nose and the plain rockets point. */
const drawCrosshair = (pen: Pen, { x, y }: ScreenPoint, firm: boolean, size: number): void => {
  const r = 15 * size;
  const colour = firm ? YELLOW : IVORY;
  pen.line(colour, (firm ? 3.4 : 2.2) * size, (g) => {
    circle(x, y, r)(g);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      g.moveTo(x + dx * r, y + dy * r);
      g.lineTo(x + dx * (r + 9 * size), y + dy * (r + 9 * size));
    }
  });
  if (!firm) pen.shape(colour, circle(x, y, 2 * size));
};

/** The yellow circle ahead of an enemy. Whoever puts the crosshair on it hits. */
const drawLead = (pen: Pen, { x, y }: ScreenPoint, target: ScreenPoint, firm: boolean, size: number): void => {
  // Inside the crosshair it closes to a disc, otherwise the two rings could not be told apart.
  const r = (firm ? 6 : 12) * size;
  const apart = Math.hypot(target.x - x, target.y - y);
  // Tells whose circle it is.
  if (apart > r + 6) {
    pen.faded(0.55, () =>
      pen.line(YELLOW, 1.5 * size, (g) => {
        g.moveTo(target.x, target.y);
        g.lineTo(x + ((target.x - x) / apart) * r, y + ((target.y - y) / apart) * r);
      }),
    );
  }
  const ring = circle(x, y, r);
  pen.glow(YELLOW, ring);
  if (firm) {
    pen.shape(YELLOW, ring);
    return;
  }
  pen.line(YELLOW, 3 * size, ring);
  pen.shape(YELLOW, circle(x, y, 2.6 * size));
};
