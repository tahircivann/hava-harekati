import type { AircraftFrame, OwnFrame } from '../../application/Frame';
import { distance, type Vec3 } from '../../domain/shared/math';
import { isJet, solveGunsight, wingsAt, type Solution } from './gunsight';
import { circle, GREEN, IVORY, RED, slashes, YELLOW, type Pen } from './Pen';
import type { ScreenPoint, ViewProjection } from './MarkerLayer';

const HIT_SECONDS = 0.14;
const KILL_SECONDS = 0.6;
/** px. Closer together than this, the ring is inside the crosshair. */
const ON_TARGET = 12;

/** The sight of the guns. */
export class Reticle {
  private targetId: string | null = null;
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
    this.targetId = solution?.target.id ?? null;
    return solution;
  }

  draw(pen: Pen, own: OwnFrame, nose: ScreenPoint, solution: Solution | null, view: ViewProjection, size: number, dt: number): void {
    this.hit = Math.max(0, this.hit - dt);
    this.kill = Math.max(0, this.kill - dt);
    const lead = solution && view(solution.lead);
    const scale = sightScale(size);
    let onTarget = false;
    if (solution && lead?.inFront) {
      const range = distance(solution.target.position, own.aircraft.position);
      drawLead(pen, lead, view(solution.target.position), wingsAt(range) * size, scale);
      onTarget = Math.hypot(lead.x - nose.x, lead.y - nose.y) < ON_TARGET * scale;
    }
    // Lights up when it is time to shoot.
    drawCrosshair(pen, nose, onTarget ? YELLOW : isJet(own.aircraft.model) ? GREEN : IVORY, scale);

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

/** The circles to aim with do not shrink on a small screen. */
export const sightScale = (size: number): number => Math.max(size, 1);

/** Shows where the nose and the plain rockets point. */
const drawCrosshair = (pen: Pen, { x, y }: ScreenPoint, colour: string, size: number): void => {
  const r = 15 * size;
  pen.line(colour, 2 * size, (g) => {
    circle(x, y, r)(g);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      g.moveTo(x + dx * r, y + dy * r);
      g.lineTo(x + dx * (r + 8 * size), y + dy * (r + 8 * size));
    }
  });
  pen.shape(colour, circle(x, y, 1.8 * size));
};

/** The fine ring ahead of an enemy. Whoever puts the crosshair on it hits. */
const drawLead = (pen: Pen, { x, y }: ScreenPoint, target: ScreenPoint, wings: number, size: number): void => {
  const r = 6.5 * size;
  const apart = Math.hypot(target.x - x, target.y - y);
  // Tells whose ring it is, and ends before the wings, so that the aircraft can be seen.
  if (apart > r + wings) {
    const towards = (reach: number): [number, number] => [x + ((target.x - x) / apart) * reach, y + ((target.y - y) / apart) * reach];
    pen.faded(0.75, () => pen.trail(YELLOW, 1.3 * size, towards(r), towards(apart - wings)));
  }
  pen.line(YELLOW, 1.5 * size, circle(x, y, r));
};
