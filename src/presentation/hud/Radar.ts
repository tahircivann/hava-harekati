import type { Frame } from '../../application/Frame';
import type { Vec3 } from '../../domain/shared/math';
import type { Runway } from '../../domain/world/maps/WorldMap';
import { h } from '../dom';
import { liveryOf } from '../liveries';
import { Sightings } from './Sightings';

const SIZE = 164;
const RANGE = 2200;

/** Round map with the own aircraft in the centre and its nose pointing up. */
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

    g.fillStyle = 'rgba(9, 38, 47, 0.72)';
    g.beginPath();
    g.arc(0, 0, radius, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(246, 238, 218, 0.22)';
    g.lineWidth = 1;
    for (const r of [0.33, 0.66]) {
      g.beginPath();
      g.arc(0, 0, radius * r, 0, Math.PI * 2);
      g.stroke();
    }

    const runway = place({ x: base.x, y: 0, z: base.z });
    g.save();
    g.translate(runway.x, runway.y);
    g.rotate(yaw - base.yaw);
    g.fillStyle = '#f6eeda';
    g.fillRect(-2, -7, 4, 14);
    g.restore();

    for (const structure of frame.structures) {
      if (structure.health <= 0) continue;
      const p = place(structure.position);
      if (p.outside) continue;
      g.fillStyle = structure.faction === own.faction ? '#f6eeda' : '#ff6a4d';
      g.fillRect(p.x - 2, p.y - 2, 4, 4);
    }
    for (const marker of frame.mission.markers) {
      const p = place(marker);
      g.strokeStyle = '#ffc94a';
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
      const sighting = other.smoking ? null : this.sightings.of(other);
      const p = sighting && place(sighting.position);
      if (!sighting || !p || p.outside) continue;
      g.fillStyle = '#ff6a4d';
      g.globalAlpha = sighting.strength;
      this.arrow(p.x, p.y, yaw - sighting.yaw, 4.5);
      g.globalAlpha = 1;
    }
    g.fillStyle = liveryOf(own.id, frame.mission.pilots);
    this.arrow(0, 0, 0, 6);

    g.strokeStyle = 'rgba(246, 238, 218, 0.75)';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(0, 0, radius, 0, Math.PI * 2);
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
