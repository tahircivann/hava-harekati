import type { AircraftFrame, Frame, OwnFrame } from '../../application/Frame';
import type { AimPoint } from '../../domain/flight/ControlInput';
import { addScaled, clamp, distance, dot, forwardOf, rotateByAttitude, subtract, vec3, type Vec3 } from '../../domain/shared/math';
import { h } from '../dom';
import { liveryOf } from '../liveries';
import { t } from '../language/language';
import { isNemesis, tagOf } from '../rivalry';
import { isJet } from './gunsight';
import { drawFlightScales, drawSeeker } from './JetDisplay';
import { arrowHead, circle, corners, diamond, IVORY, Pen, PINK, RED, YELLOW } from './Pen';
import { Reticle } from './Reticle';

export interface ScreenPoint {
  readonly x: number;
  readonly y: number;
  /** False when the point is behind the camera. x and y then point the way to turn. */
  readonly inFront: boolean;
}
export type ViewProjection = (point: Vec3) => ScreenPoint;

export interface Steering {
  readonly aim: AimPoint | null;
  /** Position of the flap lever. */
  readonly flaps: boolean;
  readonly usesTouch: boolean;
  /** x right, y up, inside the unit circle. */
  readonly stick: { readonly x: number; readonly y: number };
}

/** Metres. Enemies farther away are left to the radar. */
const BRACKET_RANGE = 2600;
const ARROW_RANGE = 1500;
const MOST_ARROWS = 2;
/** Ellipse on which the arrows stand, in shares of the screen. */
interface ArrowRing {
  readonly middle: number;
  readonly wide: number;
  readonly high: number;
}
const AROUND: ArrowRing = { middle: 0.5, wide: 0.37, high: 0.3 };
/** Above the buttons of a phone that is held sideways. */
const AMONG_BUTTONS: ArrowRing = { middle: 0.36, wide: 0.2, high: 0.18 };
/** How long the red arc shows where a hit came from, s. */
const STING_SECONDS = 1.2;

/** Markers that belong to places in the world, drawn on one canvas over the 3D view. */
export class MarkerLayer {
  readonly canvas = h('canvas', { className: 'markers' });
  private readonly g = this.canvas.getContext('2d')!;
  private readonly pen = new Pen(this.g);
  readonly reticle = new Reticle();
  private width = 0;
  private height = 0;
  /** Of a mark on a screen of 1440 x 810. */
  private size = 1;
  /** Who hit the own aircraft, from where, and how long this is still shown. */
  private readonly stings = new Map<string, { from: Vec3; left: number }>();
  /** Where this frame's names are, so that a formation does not print them on top of each other. */
  private readonly names: { x: number; y: number }[] = [];

  /** Shows from which side the pilot is shot at. */
  sting(by: string, from: Vec3): void {
    this.stings.set(by, { from, left: STING_SECONDS });
  }

  clear(): void {
    this.stings.clear();
  }

  draw(frame: Frame, view: ViewProjection, steering: Steering, size: number, dt: number): void {
    this.fit();
    this.size = size;
    const { g } = this;
    g.clearRect(0, 0, this.width, this.height);
    const { own } = frame;
    if (!own?.aircraft.alive) {
      this.clear();
      return;
    }

    const { position, faction } = own.aircraft;
    const markers = [...frame.mission.markers].sort((a, b) => distance(a, position) - distance(b, position));
    const others = frame.aircraft
      .filter((other) => other.alive && other.id !== own.aircraft.id)
      .map((other) => ({ other, range: distance(other.position, position) }))
      .sort((a, b) => a.range - b.range);
    const enemies = others.filter(({ other }) => other.faction !== faction && !other.hidden && !other.concealed);
    const nose = view(addScaled(position, forwardOf(own.aircraft.attitude), 420));
    const solution = this.reticle.aim(own, enemies.map(({ other }) => other).filter((other) => this.sees(view(other.position), 0)));

    // Only the nearest one gets a distance or an arrow, the rest would pile up on top of each other.
    markers.forEach((marker, i) => {
      const bracketed = others.some(({ other, range }) => range < BRACKET_RANGE && distance(other.position, marker) < 25);
      this.drawObjective(marker, own, view, i === 0, bracketed);
    });
    this.names.length = 0;
    for (const { other } of others) if (other.faction === faction) this.drawFriend(other, frame, view);
    for (const { other, range } of enemies) this.drawHostile(other, range, frame, own, view, solution?.target.id === other.id && isJet(own.aircraft.model));
    this.drawArrows(enemies.filter(({ other }) => !markers.some((marker) => distance(marker, other.position) < 25)), view, steering.usesTouch);
    this.drawRocketSight(own, view);
    this.drawRockets(frame, own, view);
    if (isJet(own.aircraft.model)) {
      // On a touch screen the buttons are in the way. The numbers stand below then.
      if (!steering.usesTouch) drawFlightScales(this.pen, own, nose, size, this.width, this.height);
      if (nose.inFront) drawSeeker(this.pen, g, frame, own, view, nose, size, this.height);
    }
    if (nose.inFront) this.reticle.draw(this.pen, own, nose, solution, view, size, dt);
    if (steering.aim) this.drawAim(steering.aim, own, view, nose);
    else this.drawStick(steering.stick);
    this.drawStings(own, dt);
  }

  private fit(): void {
    const ratio = Math.min(window.devicePixelRatio, 2);
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    const [w, hgt] = [Math.round(this.width * ratio), Math.round(this.height * ratio)];
    if (this.canvas.width !== w || this.canvas.height !== hgt) {
      this.canvas.width = w;
      this.canvas.height = hgt;
      this.g.lineJoin = 'round';
    }
    this.g.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  /** `framed`: the sight of a jet is on it, so it needs no corners of its own. */
  private drawHostile(target: AircraftFrame, range: number, { mission }: Frame, own: OwnFrame, view: ViewProjection, framed: boolean): void {
    const { pen, size } = this;
    const p = view(target.position);
    if (!p.inFront || range > BRACKET_RANGE) return;
    const colour = isNemesis(mission.rivalry, target.id, own.aircraft.id) ? PINK : RED;
    const s = clamp(5200 / range, 10, 46) * size;
    // The diamond of the seeker goes around it.
    const sought = own.lock?.targetId === target.id;
    pen.faded(range < 1200 || framed ? 1 : 0.8, () => {
      if (!framed && !sought) pen.line(colour, 2.2 * size, corners(p.x, p.y, s, s * 0.45));
      let y = p.y - Math.max(framed ? 26 * size : 0, s, sought ? 48 * size : 0) - 12 * size;
      if (target.health < 1 || framed) {
        const half = 21 * size;
        pen.line(colour, 3.4 * size, (g) => {
          g.moveTo(p.x - half, y);
          g.lineTo(p.x - half + half * 2 * clamp(target.health, 0.03, 1), y);
        });
        y -= 9 * size;
      }
      if (this.names.some((name) => Math.abs(name.x - p.x) < 62 * size && Math.abs(name.y - y) < 17 * size)) return;
      this.names.push({ x: p.x, y });
      pen.text(`${target.callsign} ${formatRange(range)}`.trim(), p.x, y, 14.5 * size, IVORY);
      const tag = tagOf(mission.rivalry, target.id, own.aircraft.id);
      if (tag) pen.text(tag, p.x, y - 18 * size, 14.5 * size, colour);
    });
  }

  private drawFriend(friend: AircraftFrame, frame: Frame, view: ViewProjection): void {
    const p = view(friend.position);
    if (p.inFront) this.pen.text(friend.callsign || t('Wingman'), p.x, p.y - 20 * this.size, 14 * this.size, liveryOf(friend.id, frame.mission.pilots));
  }

  /** The nearest enemies that are out of sight. */
  private drawArrows(enemies: readonly { other: AircraftFrame; range: number }[], view: ViewProjection, usesTouch: boolean): void {
    const taken: number[] = [];
    for (const { other, range } of enemies) {
      if (range > ARROW_RANGE || taken.length >= MOST_ARROWS) return;
      const p = view(other.position);
      if (this.sees(p, 30)) continue;
      const angle = Math.atan2(p.y - this.height / 2, p.x - this.width / 2);
      if (taken.some((a) => Math.cos(a - angle) > 0.94)) continue;
      taken.push(angle);
      this.drawArrow(angle, RED, [other.callsign, formatRange(range)], usesTouch && this.width > this.height ? AMONG_BUTTONS : AROUND);
    }
  }

  /** On an ellipse around the middle, pointing the way to turn. */
  private drawArrow(angle: number, colour: string, lines: readonly string[], { middle, wide, high }: ArrowRing): void {
    const { pen, size } = this;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const x = this.width / 2 + cos * this.width * wide;
    const y = this.height * middle + sin * this.height * high;
    pen.shape(colour, arrowHead(x, y, angle, 17 * size));
    const side = cos >= 0 ? -1 : 1;
    const shown = lines.filter(Boolean);
    shown.forEach((line, i) => pen.text(line, x + side * 20 * size, y + (i - (shown.length - 1) / 2) * 17 * size + 5 * size, 14.5 * size, IVORY, side < 0 ? 'right' : 'left'));
  }

  private sees(p: ScreenPoint, margin: number): boolean {
    return p.inFront && p.x > margin && p.x < this.width - margin && p.y > margin && p.y < this.height - margin * 2;
  }

  private drawRocketSight(own: OwnFrame, view: ViewProjection): void {
    if (!own.rocketImpact) return;
    const { pen, size } = this;
    const { point: impact, onTarget } = own.rocketImpact;
    const p = view(impact);
    if (!p.inFront) return;
    const r = clamp(9000 / distance(impact, own.aircraft.position), 9, 36) * size;
    const colour = onTarget ? YELLOW : IVORY;
    pen.faded(onTarget ? 1 : 0.75, () =>
      pen.line(colour, (onTarget ? 3.2 : 1.8) * size, (g) => {
        for (let i = 0; i < 4; i++) {
          const start = (i * Math.PI) / 2 + 0.25;
          g.moveTo(p.x + Math.cos(start) * r * 1.4, p.y + Math.sin(start) * r * 0.7);
          g.ellipse(p.x, p.y, r * 1.4, r * 0.7, 0, start, start + Math.PI / 2 - 0.5);
        }
      }),
    );
    if (onTarget) pen.call(t('Fire rockets'), p.x, p.y + r + 30 * size, 30 * size, YELLOW);
  }

  private drawObjective(point: Vec3, own: OwnFrame, view: ViewProjection, nearest: boolean, bracketed: boolean): void {
    const { pen, size } = this;
    const range = distance(point, own.aircraft.position);
    const p = view({ ...point, y: point.y + 16 });
    if (this.sees(p, 70)) {
      if (range < 120 || bracketed) return;
      pen.shape(YELLOW, (g) => {
        g.moveTo(p.x, p.y - 18 * size);
        g.lineTo(p.x + 8 * size, p.y - 30 * size);
        g.lineTo(p.x - 8 * size, p.y - 30 * size);
        g.closePath();
      });
      if (nearest) pen.text(formatRange(range), p.x, p.y - 37 * size, 14.5 * size, YELLOW);
    } else if (nearest) {
      this.drawArrow(Math.atan2(p.y - this.height / 2, p.x - this.width / 2), YELLOW, [formatRange(range)], { ...AROUND, wide: 0.3 });
    }
  }

  /** Rockets that follow the own aircraft. */
  private drawRockets(frame: Frame, own: OwnFrame, view: ViewProjection): void {
    for (const { targetId, position } of frame.projectiles) {
      const p = targetId === own.aircraft.id ? view(position) : null;
      if (p?.inFront) this.pen.line(RED, 2.6 * this.size, diamond(p.x, p.y, 13 * this.size));
    }
  }

  /** Where the mouse points and the aircraft is heading. The crosshair follows it. */
  private drawAim(aim: AimPoint, own: OwnFrame, view: ViewProjection, nose: ScreenPoint): void {
    const p = view(addScaled(own.aircraft.position, forwardOf({ ...aim, bank: 0 }), 420));
    if (!p.inFront) return;
    if (!isJet(own.aircraft.model)) {
      // Once the nose has arrived there is nothing more to show.
      const apart = Math.hypot(p.x - nose.x, p.y - nose.y);
      this.pen.faded(clamp(apart / (30 * this.size), 0.3, 0.85), () => this.pen.line(YELLOW, 1.6 * this.size, circle(p.x, p.y, 25 * this.size)));
      return;
    }
    // The display of a jet has enough circles.
    const s = 13 * this.size;
    this.pen.line(IVORY, 2.2 * this.size, (g) => {
      for (const side of [-1, 1]) {
        g.moveTo(p.x + side * (s - 7 * this.size), p.y + side * s);
        g.lineTo(p.x + side * s, p.y + side * s);
        g.lineTo(p.x + side * s, p.y + side * (s - 7 * this.size));
      }
    });
  }

  /** Where the thumb or the arrow keys hold the stick. */
  private drawStick(stick: { x: number; y: number }): void {
    if (Math.hypot(stick.x, stick.y) < 0.02) return;
    const { pen, size } = this;
    const reach = Math.min(this.width, this.height) * 0.4;
    const [cx, cy] = [this.width / 2, this.height / 2];
    const [x, y] = [cx + stick.x * reach, cy - stick.y * reach];
    pen.faded(0.28, () =>
      pen.line(IVORY, 1.6 * size, (g) => {
        g.moveTo(cx, cy);
        g.lineTo(x, y);
      }),
    );
    pen.shape(IVORY, circle(x, y, 4 * size));
  }

  /** A red arc on the side the hits come from: above is ahead, below is behind. */
  private drawStings(own: OwnFrame, dt: number): void {
    const { attitude, position } = own.aircraft;
    for (const [by, sting] of this.stings) {
      sting.left -= dt;
      if (sting.left <= 0) {
        this.stings.delete(by);
        continue;
      }
      const to = subtract(sting.from, position);
      const angle = Math.atan2(dot(to, rotateByAttitude(attitude, vec3(1, 0, 0))), dot(to, forwardOf(attitude))) - Math.PI / 2;
      const r = Math.min(168 * this.size, this.height * 0.3);
      this.pen.faded(clamp(sting.left / (STING_SECONDS * 0.6), 0, 1), () =>
        this.pen.line(RED, 11 * this.size, (g) => g.arc(this.width / 2, this.height / 2, r, angle - 0.34, angle + 0.34)),
      );
    }
  }
}

const formatRange = (metres: number): string =>
  metres < 1000 ? `${Math.round(metres / 10) * 10} m` : `${(metres / 1000).toFixed(1)} km`;
