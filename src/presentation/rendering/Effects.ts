import { Color, type Object3D } from 'three';
import type { Vec3 } from '../../domain/shared/math';
import { Sprites } from './Sprites';

const CAPACITY = 2600;

const WHITE = new Color('#ffffff');
const FLASH = new Color('#fff0b8');
const FIRE = new Color('#ff8a2a');
const EMBER = new Color('#d8401c');
const SMOKE = new Color('#4a4644');
const PALE_SMOKE = new Color('#a39c94');
const DUST = new Color('#b99f74');
const SPRAY = new Color('#eef7f6');

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  growth: number;
  drag: number;
  gravity: number;
  opacity: number;
  glow: number;
  rotation: number;
  spin: number;
  from: Color;
  to: Color;
}

type Burst = Partial<Omit<Particle, 'x' | 'y' | 'z' | 'vx' | 'vy' | 'vz' | 'age'>> & { velocity?: Vec3; scatter?: number };

/** All smoke, fire, spray and sparks. Purely visual, the simulation knows nothing about them. */
export class Effects {
  private readonly sprites = new Sprites(CAPACITY, 9);
  private readonly particles: Particle[] = [];
  private readonly colour = new Color();
  private oldest = 0;

  get object(): Object3D {
    return this.sprites.mesh;
  }

  setFog(colour: Color, near: number, far: number): void {
    this.sprites.setFog(colour, near, far);
  }

  setBrightness(brightness: number): void {
    this.sprites.setBrightness(brightness);
  }

  clear(): void {
    this.particles.length = 0;
    this.oldest = 0;
  }

  update(dt: number): void {
    let count = 0;
    for (const p of this.particles) {
      p.age += dt;
      if (p.age >= p.life) continue;
      const slow = Math.exp(-p.drag * dt);
      p.vx *= slow;
      p.vy = p.vy * slow - p.gravity * dt;
      p.vz *= slow;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const t = p.age / p.life;
      this.colour.copy(p.from).lerp(p.to, Math.min(1, t * 1.8));
      const fade = t < 0.08 ? t / 0.08 : (1 - t) ** 1.3;
      const size = p.size + p.growth * p.age;
      this.sprites.set(count++, p.x, p.y, p.z, size, this.colour, p.opacity * fade, p.glow * (1 - t), p.rotation + p.spin * p.age);
    }
    this.sprites.commit(count);
  }

  explosion(at: Vec3, scale: number): void {
    this.emit(at, 1, { life: 0.22, size: 26 * scale, growth: 80 * scale, glow: 1, opacity: 1, from: FLASH, to: FIRE });
    this.emit(at, 14, { life: 0.75, size: 8 * scale, growth: 12 * scale, glow: 0.9, scatter: 26 * scale, drag: 3, from: FLASH, to: EMBER });
    this.emit(at, 14, {
      life: 2.8,
      size: 9 * scale,
      growth: 9 * scale,
      scatter: 17 * scale,
      drag: 1.8,
      gravity: -3,
      opacity: 0.75,
      from: SMOKE,
      to: PALE_SMOKE,
    });
    this.emit(at, 18, { life: 1.3, size: 1.5 * scale, growth: -0.8, glow: 1, scatter: 62 * scale, drag: 0.7, gravity: 26, from: FLASH, to: FIRE });
  }

  splash(at: Vec3, scale: number): void {
    this.emit(at, Math.ceil(10 * scale), {
      life: 1.1 + scale * 0.35,
      size: 2.2 * scale,
      growth: 5 * scale,
      velocity: { x: 0, y: 17 * Math.sqrt(scale), z: 0 },
      scatter: 6 * scale,
      drag: 0.7,
      gravity: 20,
      opacity: 0.8,
      from: SPRAY,
      to: WHITE,
    });
  }

  dust(at: Vec3, scale: number): void {
    this.emit(at, Math.ceil(4 * scale), {
      life: 1 + scale * 0.4,
      size: 1.8 * scale,
      growth: 5 * scale,
      velocity: { x: 0, y: 6 * scale, z: 0 },
      scatter: 5 * scale,
      drag: 2,
      opacity: 0.55,
      from: DUST,
      to: DUST,
    });
  }

  sparks(at: Vec3): void {
    this.emit(at, 1, { life: 0.12, size: 5, growth: 10, glow: 1, from: FLASH, to: FIRE });
    this.emit(at, 5, { life: 0.4, size: 0.8, growth: -0.8, glow: 1, scatter: 34, drag: 1, gravity: 20, from: FLASH, to: FIRE });
  }

  muzzleFlash(at: Vec3, velocity: Vec3): void {
    this.emit(at, 1, { life: 0.05, size: 1.7, growth: 4, glow: 1, velocity, from: FLASH, to: FIRE });
  }

  /** Trail of a damaged aircraft or a falling wreck. */
  smoke(at: Vec3, burning: boolean): void {
    this.emit(at, 1, {
      life: burning ? 1.9 : 1.3,
      size: 1.6,
      growth: 4.2,
      scatter: 1.5,
      gravity: -2,
      opacity: burning ? 0.7 : 0.4,
      from: burning ? SMOKE : PALE_SMOKE,
      to: PALE_SMOKE,
    });
    if (burning) this.emit(at, 1, { life: 0.3, size: 2.4, growth: 1, glow: 0.95, scatter: 2, from: FLASH, to: EMBER });
  }

  /** Column above something that burns for the rest of the mission. */
  pyre(at: Vec3): void {
    this.emit(at, 1, {
      life: 6.5,
      size: 7,
      growth: 6,
      velocity: { x: 3, y: 13, z: 1.5 },
      scatter: 2.5,
      drag: 0.12,
      opacity: 0.55,
      from: SMOKE,
      to: PALE_SMOKE,
    });
    this.emit(at, 1, { life: 0.7, size: 7, growth: -3, glow: 0.9, velocity: { x: 0, y: 8, z: 0 }, scatter: 5, from: FLASH, to: EMBER });
  }

  vapour(at: Vec3): void {
    this.emit(at, 1, { life: 0.55, size: 0.45, growth: 0.8, opacity: 0.4, from: WHITE, to: WHITE });
  }

  /** One puff of a smoke screen in the pilot's colour. */
  screen(at: Vec3, velocity: Vec3, livery: Color): void {
    this.emit(at, 1, {
      life: 5,
      size: 17,
      growth: 7,
      velocity: { x: velocity.x * 0.12, y: velocity.y * 0.12, z: velocity.z * 0.12 },
      scatter: 5,
      drag: 1.2,
      opacity: 1,
      from: livery,
      to: livery,
    });
  }

  /** Smoke that moves along with the aircraft and covers it. */
  shroud(at: Vec3, velocity: Vec3, livery: Color): void {
    this.emit(at, 1, { life: 0.9, size: 26, growth: 8, velocity, scatter: 9, opacity: 1, from: livery, to: livery });
  }

  /** What the pilot sees of the own screen: thin streams from the wing tips. */
  stream(at: Vec3, livery: Color): void {
    this.emit(at, 1, { life: 0.8, size: 1.6, growth: 5, scatter: 0.8, opacity: 0.8, from: livery, to: livery });
  }

  /** Trail of a rocket. */
  rocketTrail(at: Vec3): void {
    this.emit(at, 1, { life: 1.8, size: 1.7, growth: 2, scatter: 0.8, opacity: 0.75, from: WHITE, to: PALE_SMOKE });
  }

  /** Flame of a rocket or jet, which moves along with it. */
  flame(at: Vec3, velocity: Vec3, size: number): void {
    this.emit(at, 1, { life: 0.07, size, growth: -4, glow: 1, opacity: 0.9, velocity, from: FLASH, to: FIRE });
  }

  exhaust(at: Vec3): void {
    this.emit(at, 1, { life: 0.16, size: 1.1, growth: 2, glow: 1, opacity: 0.8, from: FLASH, to: FIRE });
  }

  private emit(at: Vec3, count: number, burst: Burst): void {
    const { velocity, scatter = 0, ...look } = burst;
    for (let i = 0; i < count; i++) {
      // Random direction inside a sphere.
      const angle = Math.random() * Math.PI * 2;
      const up = Math.random() * 2 - 1;
      const reach = scatter * Math.cbrt(Math.random());
      const flat = Math.sqrt(1 - up * up) * reach;
      const particle: Particle = {
        x: at.x,
        y: at.y,
        z: at.z,
        vx: (velocity?.x ?? 0) + Math.cos(angle) * flat,
        vy: (velocity?.y ?? 0) + up * reach,
        vz: (velocity?.z ?? 0) + Math.sin(angle) * flat,
        age: 0,
        life: 1,
        size: 1,
        growth: 0,
        drag: 0,
        gravity: 0,
        opacity: 1,
        glow: 0,
        rotation: Math.random() * Math.PI * 2,
        spin: Math.random() - 0.5,
        from: WHITE,
        to: WHITE,
        ...look,
      };
      particle.life *= 0.8 + Math.random() * 0.4;
      if (this.particles.length < CAPACITY) {
        this.particles.push(particle);
      } else {
        this.particles[this.oldest] = particle;
        this.oldest = (this.oldest + 1) % CAPACITY;
      }
    }
  }
}
