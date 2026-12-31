import type { AircraftFrame, Frame, OwnFrame } from '../../application/Frame';
import type { AimPoint } from '../../domain/flight/ControlInput';
import { interceptPoint } from '../../domain/shared/ballistics';
import { addScaled, distance, forwardOf, type Vec3 } from '../../domain/shared/math';
import { h } from '../dom';
import { liveryOf } from '../liveries';
import { t } from '../language/language';
import { isNemesis, tagOf } from '../rivalry';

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

const IVORY = '#f6eeda';
const YELLOW = '#ffc94a';
const RED = '#ff6a4d';
const PINK = '#ffb3e2';
const INK = 'rgba(8, 24, 30, 0.6)';
const GUN_RANGE = 700;
const BRACKET_RANGE = 2600;

/** Markers that belong to places in the world, drawn on one canvas over the 3D view. */
export class MarkerLayer {
  readonly canvas = h('canvas', { className: 'markers' });
  private readonly g = this.canvas.getContext('2d')!;
  private width = 0;
  private height = 0;
  private hitTime = 0;
  private hitWasKill = false;
  /** Where this frame's distance labels are, so that a formation does not print them on top of each other. */
  private readonly labels: { x: number; y: number }[] = [];

  /** Flashes the crosshair. */
  confirmHit(kill: boolean): void {
    if (this.hitTime > 0 && this.hitWasKill && !kill) return;
    this.hitTime = kill ? 0.5 : 0.14;
    this.hitWasKill = kill;
  }

  draw(frame: Frame, view: ViewProjection, steering: Steering, dt: number): void {
    this.fit();
    this.hitTime = Math.max(0, this.hitTime - dt);
    const { g } = this;
    g.clearRect(0, 0, this.width, this.height);
    const { own } = frame;
    if (!own?.aircraft.alive) return;
    g.lineWidth = 1.6;
    g.font = '600 13px "Saira Semi Condensed", sans-serif';
    g.textAlign = 'center';
    g.shadowColor = 'rgba(8, 24, 30, 0.75)';
    g.shadowBlur = 3;

    const markers = [...frame.mission.markers].sort(
      (a, b) => distance(a, own.aircraft.position) - distance(b, own.aircraft.position),
    );
    // Only the nearest one gets a label or an arrow, the rest would pile up on top of each other.
    markers.forEach((marker, i) => {
      const bracketed = frame.aircraft.some((a) => a.alive && distance(a.position, marker) < 25);
      this.drawObjective(marker, own, view, i === 0, bracketed);
    });
    this.labels.length = 0;
    const others = frame.aircraft
      .filter((other) => other.alive && other.id !== own.aircraft.id)
      .map((other) => ({ other, range: distance(other.position, own.aircraft.position) }))
      .sort((a, b) => a.range - b.range);
    for (const { other, range } of others) {
      if (other.faction === own.aircraft.faction) this.drawFriend(other, frame, view);
      else if (!other.smoking && !other.concealed) this.drawHostile(other, range, frame, own, view);
    }
    this.drawLead(frame, own, view);
    this.drawRocketSight(own, view);
    this.drawLock(frame, own, view);
    this.drawRockets(frame, own, view);
    this.drawCrosshair(own, view);
    if (steering.aim) this.drawAim(steering.aim, own, view);
    else this.drawStick(steering.stick);
  }

  private fit(): void {
    const ratio = Math.min(window.devicePixelRatio, 2);
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    const [w, hgt] = [Math.round(this.width * ratio), Math.round(this.height * ratio)];
    if (this.canvas.width !== w || this.canvas.height !== hgt) {
      this.canvas.width = w;
      this.canvas.height = hgt;
    }
    this.g.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  private drawHostile(target: AircraftFrame, range: number, { mission }: Frame, own: OwnFrame, view: ViewProjection): void {
    const { g } = this;
    const colour = isNemesis(mission.rivalry, target.id, own.aircraft.id) ? PINK : RED;
    const p = view(target.position);
    if (!p.inFront || range > BRACKET_RANGE) return;
    const s = Math.max(9, Math.min(46, 5200 / range));
    const c = s * 0.45;
    g.globalAlpha = range < 1200 ? 1 : 0.8;
    g.beginPath();
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      g.moveTo(p.x + sx * s, p.y + sy * (s - c));
      g.lineTo(p.x + sx * s, p.y + sy * s);
      g.lineTo(p.x + sx * (s - c), p.y + sy * s);
    }
    // The dark line underneath keeps the red readable against a sunset.
    g.strokeStyle = INK;
    g.lineWidth = 4;
    g.stroke();
    g.strokeStyle = colour;
    g.lineWidth = 1.8;
    g.stroke();
    g.lineWidth = 1.6;
    const label = { x: p.x, y: p.y + s + 16 };
    if (!this.labels.some((l) => Math.abs(l.x - label.x) < 52 && Math.abs(l.y - label.y) < 16)) {
      this.labels.push(label);
      g.fillStyle = IVORY;
      g.fillText(`${target.callsign} ${formatRange(range)}`.trim(), label.x, label.y);
    }
    const tag = tagOf(mission.rivalry, target.id, own.aircraft.id);
    g.fillStyle = colour;
    if (tag) g.fillText(tag, p.x, p.y - s - 13);
    g.fillStyle = RED;
    if (target.health < 1) {
      g.globalAlpha = 0.9;
      g.fillRect(p.x - s, p.y - s - 7, s * 2 * target.health, 3);
    }
    g.globalAlpha = 1;
  }

  private drawFriend(friend: AircraftFrame, frame: Frame, view: ViewProjection): void {
    const p = view(friend.position);
    if (!p.inFront) return;
    this.g.fillStyle = liveryOf(friend.id, frame.mission.pilots);
    this.g.fillText(friend.callsign || t('Wingman'), p.x, p.y - 20);
  }

  /** Where to shoot so that the bullets meet the closest target ahead. */
  private drawLead(frame: Frame, own: OwnFrame, view: ViewProjection): void {
    const nearest = frame.aircraft
      .filter((a) => a.alive && !a.smoking && !a.concealed && a.faction !== own.aircraft.faction)
      .map((a) => ({ a, range: distance(a.position, own.aircraft.position) }))
      .filter(({ a, range }) => range < GUN_RANGE && view(a.position).inFront)
      .sort((x, y) => x.range - y.range)[0];
    if (!nearest) return;
    const lead = interceptPoint(own.aircraft.position, own.shotSpeed, nearest.a.position, nearest.a.velocity);
    if (!lead) return;
    const p = view(lead.point);
    if (!p.inFront) return;
    const { g } = this;
    const t = view(nearest.a.position);
    g.strokeStyle = YELLOW;
    g.globalAlpha = 0.45;
    g.beginPath();
    g.moveTo(t.x, t.y);
    g.lineTo(p.x, p.y);
    g.stroke();
    g.globalAlpha = 1;
    this.ring(p.x, p.y, 8);
    g.fillStyle = YELLOW;
    this.dot(p.x, p.y, 2);
  }

  private drawRocketSight(own: OwnFrame, view: ViewProjection): void {
    if (!own.rocketImpact) return;
    const { g } = this;
    const { point: impact, onTarget } = own.rocketImpact;
    const p = view(impact);
    if (!p.inFront) return;
    g.strokeStyle = onTarget ? YELLOW : IVORY;
    g.globalAlpha = onTarget ? 1 : 0.7;
    g.lineWidth = onTarget ? 2.6 : 1.4;
    const r = Math.max(7, Math.min(34, 9000 / distance(impact, own.aircraft.position)));
    g.beginPath();
    g.ellipse(p.x, p.y, r, r * 0.5, 0, 0, Math.PI * 2);
    g.moveTo(p.x - r * 1.5, p.y);
    g.lineTo(p.x + r * 1.5, p.y);
    g.moveTo(p.x, p.y - r * 0.85);
    g.lineTo(p.x, p.y + r * 0.85);
    g.stroke();
    if (onTarget) {
      g.fillStyle = YELLOW;
      g.fillText(t('Fire rockets'), p.x, p.y + r + 30);
    }
    g.lineWidth = 1.6;
    g.globalAlpha = 1;
  }

  private drawObjective(point: Vec3, own: OwnFrame, view: ViewProjection, nearest: boolean, bracketed: boolean): void {
    const { g } = this;
    const range = distance(point, own.aircraft.position);
    const p = view({ ...point, y: point.y + 16 });
    const margin = 70;
    const [cx, cy] = [this.width / 2, this.height / 2];
    const onScreen =
      p.inFront && p.x > margin && p.x < this.width - margin && p.y > margin && p.y < this.height - margin * 2;
    g.fillStyle = YELLOW;
    if (onScreen) {
      if (range < 120) return;
      g.beginPath();
      g.moveTo(p.x, p.y - 34);
      g.lineTo(p.x + 6, p.y - 27);
      g.lineTo(p.x, p.y - 20);
      g.lineTo(p.x - 6, p.y - 27);
      g.fill();
      if (nearest && !(bracketed && range < BRACKET_RANGE)) g.fillText(formatRange(range), p.x, p.y - 40);
      return;
    }
    if (!nearest) return;
    // An arrow on an ellipse around the centre shows which way to turn.
    const angle = Math.atan2(p.y - cy, p.x - cx);
    const ax = cx + Math.cos(angle) * this.width * 0.3;
    const ay = cy + Math.sin(angle) * this.height * 0.3;
    g.save();
    g.translate(ax, ay);
    g.rotate(angle);
    g.beginPath();
    g.moveTo(13, 0);
    g.lineTo(-5, -8);
    g.lineTo(-1, 0);
    g.lineTo(-5, 8);
    g.fill();
    g.restore();
    g.fillText(formatRange(range), ax - Math.cos(angle) * 24, ay - Math.sin(angle) * 20 + 4);
  }

  private drawCrosshair(own: OwnFrame, view: ViewProjection): void {
    const { g } = this;
    const p = view(addScaled(own.aircraft.position, forwardOf(own.aircraft.attitude), 420));
    if (!p.inFront) return;
    g.strokeStyle = IVORY;
    g.lineWidth = 2;
    this.ring(p.x, p.y, 15);
    g.beginPath();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      g.moveTo(p.x + dx * 15, p.y + dy * 15);
      g.lineTo(p.x + dx * 23, p.y + dy * 23);
    }
    g.stroke();
    g.fillStyle = IVORY;
    this.dot(p.x, p.y, 1.8);
    if (this.hitTime > 0) {
      const s = this.hitWasKill ? 15 : 10;
      g.strokeStyle = this.hitWasKill ? RED : IVORY;
      g.lineWidth = this.hitWasKill ? 3.4 : 2.4;
      g.beginPath();
      for (const [dx, dy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
        g.moveTo(p.x + dx * 5, p.y + dy * 5);
        g.lineTo(p.x + dx * s, p.y + dy * s);
      }
      g.stroke();
    }
    g.lineWidth = 1.6;
  }

  /** A diamond that closes in on the target of the rockets, and turns red when they are ready. */
  private drawLock(frame: Frame, own: OwnFrame, view: ViewProjection): void {
    const { lock } = own;
    if (!lock) return;
    const target = [...frame.aircraft, ...frame.structures].find(({ id }) => id === lock.targetId);
    const p = target && view(target.position);
    if (!p?.inFront) return;
    const { g } = this;
    const locked = lock.progress >= 1;
    const r = 30 + (1 - lock.progress) * 46;
    g.strokeStyle = locked ? RED : YELLOW;
    g.lineWidth = locked ? 3 : 1.8;
    this.diamond(p.x, p.y, r);
    g.lineWidth = 1.6;
    if (!locked) return;
    g.fillStyle = RED;
    g.fillText(t('Locked on'), p.x, p.y - r - 8);
  }

  /** Rockets that follow the own aircraft. */
  private drawRockets(frame: Frame, own: OwnFrame, view: ViewProjection): void {
    const { g } = this;
    for (const { targetId, position } of frame.projectiles) {
      const p = targetId === own.aircraft.id ? view(position) : null;
      if (!p?.inFront) continue;
      g.strokeStyle = RED;
      g.lineWidth = 2.4;
      this.diamond(p.x, p.y, 11);
      g.lineWidth = 1.6;
    }
  }

  private diamond(x: number, y: number, r: number): void {
    const { g } = this;
    g.beginPath();
    g.moveTo(x, y - r);
    g.lineTo(x + r, y);
    g.lineTo(x, y + r);
    g.lineTo(x - r, y);
    g.closePath();
    g.stroke();
  }

  /** Where the mouse points and the aircraft is heading. The crosshair of the guns follows it. */
  private drawAim(aim: AimPoint, own: OwnFrame, view: ViewProjection): void {
    const p = view(addScaled(own.aircraft.position, forwardOf({ ...aim, bank: 0 }), 420));
    if (!p.inFront) return;
    const { g } = this;
    g.strokeStyle = YELLOW;
    g.globalAlpha = 0.9;
    this.ring(p.x, p.y, 24);
    g.globalAlpha = 1;
  }

  /** Where the thumb or the arrow keys hold the stick. */
  private drawStick(stick: { x: number; y: number }): void {
    const { g } = this;
    const reach = Math.min(this.width, this.height) * 0.4;
    const [cx, cy] = [this.width / 2, this.height / 2];
    const [x, y] = [cx + stick.x * reach, cy - stick.y * reach];
    g.globalAlpha = 0.28;
    g.strokeStyle = IVORY;
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(x, y);
    g.stroke();
    g.globalAlpha = 0.9;
    g.fillStyle = IVORY;
    this.dot(x, y, 4);
    g.globalAlpha = 1;
  }

  private ring(x: number, y: number, r: number): void {
    this.g.beginPath();
    this.g.arc(x, y, r, 0, Math.PI * 2);
    this.g.stroke();
  }

  private dot(x: number, y: number, r: number): void {
    this.g.beginPath();
    this.g.arc(x, y, r, 0, Math.PI * 2);
    this.g.fill();
  }
}

const formatRange = (metres: number): string =>
  metres < 1000 ? `${Math.round(metres / 10) * 10} m` : `${(metres / 1000).toFixed(1)} km`;
