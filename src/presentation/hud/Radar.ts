import type { Frame } from '../../application/Frame';
import type { Vec3 } from '../../domain/shared/math';
import type { Runway } from '../../domain/world/maps/WorldMap';
import { h } from '../dom';
import { t } from '../language/language';
import { liveryOf } from '../liveries';
import { sightOf } from './gunsight';
import { GREEN, IVORY, RED, YELLOW } from './Pen';
import { Sightings } from './Sightings';

const SIZE = 164;
const RANGE = 2200;
/** Half of what the camera sees to the side, radians. */
const VIEW = 0.72;

/** Map with the own aircraft in the centre and its nose pointing up: round, or the square screen of a jet. */
export class Radar {
  readonly canvas = h('canvas', { className: 'radar', width: SIZE * 2, height: SIZE * 2 });
  private readonly g = this.canvas.getContext('2d')!;

  private readonly sightings = new Sightings();

  draw(frame: Frame, base: Runway, dt: number): void {
    this.sightings.update(frame, dt);
    const { g } = this;
    const own = frame.own?.aircraft;
    g.setTransform(2, 0, 0, 2, SIZE, SIZE);
    g.clearRect(-SIZE / 2, -SIZE / 2, SIZE, SIZE);
    if (!own) return;
    const radius = SIZE / 2 - 4;
    const { yaw } = own.attitude;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    /** Map position, and whether it had to be moved to the rim. */
    const place = (point: Vec3): { x: number; y: number; outside: boolean } => {
      const dx = ((point.x - own.position.x) / RANGE) * radius;
      const dz = ((point.z - own.position.z) / RANGE) * radius;
      const x = dx * cos - dz * sin;
      const y = dx * sin + dz * cos;
      const reach = Math.hypot(x, y);
      const limit = radius - 5;
      return reach > limit ? { x: (x / reach) * limit, y: (y / reach) * limit, outside: true } : { x, y, outside: false };
    };

    const jet = sightOf(own.model) === 'jet';
    const frameColour = jet ? GREEN : IVORY;
    const rim = (): void => {
      g.beginPath();
      if (jet) g.rect(-radius, -radius, radius * 2, radius * 2);
      else g.arc(0, 0, radius, 0, Math.PI * 2);
    };
    g.fillStyle = 'rgba(20, 18, 15, 0.76)';
    rim();
    g.fill();
    // What lies ahead, in front of the camera.
    g.globalAlpha = 0.13;
    g.fillStyle = frameColour;
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, radius, -Math.PI / 2 - VIEW, -Math.PI / 2 + VIEW);
    g.fill();
    g.globalAlpha = 0.35;
    g.strokeStyle = frameColour;
    g.lineWidth = 1.2;
    g.beginPath();
    g.arc(0, 0, radius / 2, 0, Math.PI * 2);
    g.stroke();
    g.globalAlpha = 1;
    g.fillStyle = frameColour;
    g.font = '800 13px "Sofia Sans", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(t('N'), sin * (radius - 11), -cos * (radius - 11));

    const runway = place({ x: base.x, y: 0, z: base.z });
    g.save();
    g.translate(runway.x, runway.y);
    g.rotate(yaw - base.yaw);
    g.fillStyle = IVORY;
    g.fillRect(-2, -7, 4, 14);
    g.restore();

    for (const structure of frame.structures) {
      if (structure.health <= 0) continue;
      const p = place(structure.position);
      if (p.outside) continue;
      g.fillStyle = structure.faction === own.faction ? IVORY : RED;
      g.fillRect(p.x - 2, p.y - 2, 4, 4);
    }
    for (const marker of frame.mission.markers) {
      const p = place(marker);
      g.strokeStyle = YELLOW;
      g.lineWidth = 1.6;
      g.beginPath();
      g.arc(p.x, p.y, 5.5, 0, Math.PI * 2);
      g.stroke();
    }
    for (const other of frame.aircraft) {
      if (other.id === own.id || !other.alive) continue;
      if (other.faction === own.faction) {
        const p = place(other.position);
        g.fillStyle = liveryOf(other.id, frame.mission.pilots);
        this.arrow(p.x, p.y, yaw - other.attitude.yaw, 4.5);
        continue;
      }
      const sighting = other.hidden ? null : this.sightings.of(other);
      const p = sighting && place(sighting.position);
      if (!sighting || !p || p.outside) continue;
      g.fillStyle = RED;
      g.globalAlpha = sighting.strength;
      this.arrow(p.x, p.y, yaw - sighting.yaw, 5.5);
      g.globalAlpha = 1;
    }
    g.fillStyle = liveryOf(own.id, frame.mission.pilots);
    this.arrow(0, 0, 0, 7);

    g.strokeStyle = frameColour;
    g.lineWidth = 2.4;
    rim();
    g.stroke();
  }

  private arrow(x: number, y: number, angle: number, size: number): void {
    const { g } = this;
    g.save();
    g.translate(x, y);
    g.rotate(angle);
    g.beginPath();
    g.moveTo(0, -size * 1.2);
    g.lineTo(size * 0.8, size);
    g.lineTo(0, size * 0.45);
    g.lineTo(-size * 0.8, size);
    g.fill();
    g.restore();
  }
}
