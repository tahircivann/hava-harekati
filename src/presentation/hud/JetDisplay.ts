import type { AircraftFrame, Frame, OwnFrame } from '../../application/Frame';
import { AIRCRAFT_SPECS } from '../../domain/aircraft/AircraftSpec';
import { SEEKER_CONE } from '../../domain/combat/WeaponSystem';
import { addScaled, clamp, distance, dot, forwardOf, normalize, subtract } from '../../domain/shared/math';
import { t } from '../language/language';
import type { ScreenPoint, ViewProjection } from './MarkerLayer';
import { circle, diamond, GREEN, RED, YELLOW, type Pen } from './Pen';

/** Half the height of the scales, px. */
const TALL = 104;
const KMH = 3.6;

/** Speed and height as scales to the left and right of the nose. */
export const drawFlightScales = (pen: Pen, own: OwnFrame, nose: ScreenPoint, size: number, width: number, height: number): void => {
  // The glass moves with the nose, but it stays readable while one looks around.
  const x = clamp(nose.inFront ? nose.x : width / 2, width * 0.4, width * 0.6);
  const y = clamp(nose.inFront ? nose.y : height / 2, height * 0.42, height * 0.58);
  drawScale(pen, x - 246 * size, y, -1, own.aircraft.speed * KMH, 10, 2.3, t('km/h'), size);
  drawScale(pen, x + 246 * size, y, 1, Math.max(0, own.altitude), 20, 1.15, 'm', size);
};

/** The cross of the nose, and what the eye of the rockets sees. */
export const drawSeeker = (pen: Pen, g: CanvasRenderingContext2D, frame: Frame, own: OwnFrame, view: ViewProjection, nose: ScreenPoint, size: number, height: number): void => {
  const { aircraft } = own;
  pen.line(GREEN, 2.4 * size, (at) => {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      at.moveTo(nose.x + dx * 4 * size, nose.y + dy * 4 * size);
      at.lineTo(nose.x + dx * 14 * size, nose.y + dy * 14 * size);
    }
  });
  if (!own.homing || own.rockets < 1) return;

  // Whoever is inside the circle is found by the seeker.
  const { attitude, position } = aircraft;
  const edge = view(addScaled(position, forwardOf({ ...attitude, pitch: attitude.pitch + SEEKER_CONE }), 1000));
  const r = edge.inFront ? clamp(Math.hypot(edge.x - nose.x, edge.y - nose.y), 60 * size, height * 0.4) : 0;
  const { lock } = own;
  if (r > 0) {
    g.setLineDash([13 * size, 7 * size]);
    pen.faded(lock ? 0.95 : 0.55, () => pen.line(GREEN, 1.6 * size, circle(nose.x, nose.y, r)));
    g.setLineDash([]);
  }

  const reach = AIRCRAFT_SPECS[aircraft.model].rocket?.reach ?? 0;
  const ahead = lock ? [...frame.aircraft, ...frame.structures].find(({ id }) => id === lock.targetId) : nearestAhead(frame, own, reach * 1.5);
  if (ahead && reach > 0) drawRange(pen, nose.x + r + 20 * size, nose.y, distance(ahead.position, position), reach, size);

  const target = lock && ahead && view(ahead.position);
  if (!lock || !target?.inFront) return;
  const locked = lock.progress >= 1;
  const turn = (1 - lock.progress) * (Math.PI / 2);
  pen.line(locked ? RED : GREEN, (locked ? 3.4 : 2.4) * size, diamond(target.x, target.y, (58 - lock.progress * 26) * size, turn));
  if (locked) pen.call(t('Locked on'), nose.x, nose.y - r - 32 * size, 32 * size, RED);
};

/** The enemy near the nose that the seeker could find soon. */
const nearestAhead = (frame: Frame, { aircraft }: OwnFrame, most: number): AircraftFrame | undefined => {
  const nose = forwardOf(aircraft.attitude);
  return frame.aircraft
    .filter((a) => a.alive && !a.hidden && !a.concealed && a.faction !== aircraft.faction && distance(a.position, aircraft.position) < most)
    .map((a) => ({ a, straight: dot(normalize(subtract(a.position, aircraft.position)), nose) }))
    .filter(({ straight }) => straight > Math.cos(SEEKER_CONE * 2))
    .sort((p, q) => q.straight - p.straight)[0]?.a;
};

/** A scale that runs past the number in the frame. `side` is where the number stands. */
const drawScale = (pen: Pen, x: number, y: number, side: -1 | 1, value: number, step: number, px: number, unit: string, size: number): void => {
  const tall = TALL * size;
  pen.line(GREEN, 1.8 * size, (g) => {
    g.moveTo(x, y - tall);
    g.lineTo(x, y + tall);
    const first = Math.ceil((value - TALL / px) / step);
    for (let mark = Math.max(0, first); mark * step < value + TALL / px; mark++) {
      const at = y - (mark * step - value) * px * size;
      g.moveTo(x, at);
      g.lineTo(x + side * (mark % 5 === 0 ? 14 : 7) * size, at);
    }
  });
  const middle = x + side * 62 * size;
  pen.plate(String(Math.round(value)), middle, y, 84 * size, 35 * size, GREEN);
  pen.text(unit, middle, y + 37 * size, 15 * size, GREEN);
};

/** How far the target is, and from where the rockets can lock on to it. */
const drawRange = (pen: Pen, x: number, y: number, range: number, reach: number, size: number): void => {
  const most = reach * 1.5;
  const at = (metres: number): number => y + (100 - 200 * clamp(metres / most, 0, 1)) * size;
  pen.line(GREEN, 1.8 * size, (g) => {
    g.moveTo(x, at(most));
    g.lineTo(x, at(0));
  });
  pen.line(YELLOW, 6 * size, (g) => {
    g.moveTo(x, at(reach));
    g.lineTo(x, at(0));
  });
  pen.shape(RED, (g) => {
    g.moveTo(x + 7 * size, at(range));
    g.lineTo(x + 19 * size, at(range) - 7 * size);
    g.lineTo(x + 19 * size, at(range) + 7 * size);
    g.closePath();
  });
  pen.text(String(reach), x + 24 * size, at(reach) + 5 * size, 14 * size, GREEN, 'left');
};
