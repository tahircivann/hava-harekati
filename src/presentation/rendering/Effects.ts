import { Color, Object3D, Vector3, type Texture } from 'three';
import { add, clamp, vec3, type Vec3 } from '../../domain/shared/math';
import { Blaze, KIND, type Puff } from './Blaze';
import { Dazzle } from './Dazzle';
import { Sprites } from './Sprites';

const CAPACITY = 2600;

const WHITE = new Color('#ffffff');
const FLASH = new Color('#fff0b8');
const FIRE = new Color('#ff8a2a');
const SOOT = new Color('#77736e');
const PALE_SMOKE = new Color('#a39c94');
const DUST = new Color('#b99f74');
const SPRAY = new Color('#eef7f6');

const STILL = vec3(0, 0, 0);

/** The light of an explosion looks no smaller beyond this distance, m, up to the given factor. */
const GLARE_DISTANCE = 170;
const GLARE_MOST = 3;

/** What a blast has around it. */
export type Where = 'air' | 'ground' | 'water';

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
  readonly object = new Object3D();
  /** Share of the pieces of an explosion that are drawn, for weak machines. */
  detail = 1;
  readonly dazzle = new Dazzle();
  private readonly eye = new Vector3();
  private readonly look = new Vector3(0, 0, -1);
  /** Everything that burns or was thrown up by something heavy. */
  private readonly blaze: Blaze;
  /** Small and short-lived things. */
  private readonly sprites = new Sprites(CAPACITY, 9);
  private readonly particles: Particle[] = [];
  private readonly colour = new Color();
  /** Next one to give way when all are in use. */
  private oldest = 0;

  constructor(detail: Texture, sunDirection: Vector3) {
    this.blaze = new Blaze(detail, sunDirection, 9);
    for (const mesh of [this.blaze.mesh, this.sprites.mesh]) {
      mesh.renderOrder = 6;
      this.object.add(mesh);
    }
  }

  /** From where the player looks where to. Call before anything explodes. */
  watch(eye: Vector3, look: Vector3): void {
    this.eye.copy(eye);
    this.look.copy(look);
  }

  /** Gunfire then does without, or it would push out the smoke of burning things. */
  private get crowded(): boolean {
    return this.particles.length > CAPACITY * 0.8;
  }

  setFog(colour: Color, near: number, far: number): void {
    this.sprites.setFog(colour, near, far);
    this.blaze.setFog(colour, near, far);
  }

  setBrightness(brightness: number): void {
    this.sprites.setBrightness(brightness);
    this.blaze.setBrightness(brightness);
  }

  clear(): void {
    this.blaze.clear();
    this.dazzle.clear();
    this.particles.length = 0;
    this.oldest = 0;
  }

  update(dt: number): void {
    this.blaze.update(dt);
    this.dazzle.step(dt);
    let count = 0;
    const { particles } = this;
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i]!;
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
      // Burnt out ones drop out here, the rest stays in order of age.
      particles[count] = p;
      this.sprites.set(count++, p.x, p.y, p.z, size, this.colour, p.opacity * fade, p.glow * (1 - t), p.rotation + p.spin * p.age);
    }
    particles.length = count;
    this.oldest = 0;
    this.sprites.commit(count);
  }

  /**
   * `drift` is how fast the thing moved that blew up: its fire keeps going that way for a moment.
   * Everything is written at once, later stages with a delay, so an explosion costs nothing after its first frame.
   */
  explosion(at: Vec3, scale: number, where: Where = 'air', drift: Vec3 = STILL, delay = 0): void {
    const reach = Math.sqrt(scale);
    const high = where !== 'air';
    const start = { at: high ? vec3(at.x, at.y + 3 * scale, at.z) : at, delay };
    const way = new Vector3(at.x, at.y, at.z).sub(this.eye);
    const gap = way.length();
    if (delay === 0) this.dazzle.flash(scale, gap, gap > 1 ? way.dot(this.look) / gap : 1);
    /** The ground would cut a large glow in half. */
    const glare = (high ? 0.6 * scale : scale) * clamp(gap / GLARE_DISTANCE, 1, GLARE_MOST) * (this.dazzle.enabled ? 1 : 0.5);
    /** Hot air has only one way to go there. */
    const lift = high ? 13 : 6;
    this.puff({ ...start, kind: KIND.flash, life: 0.2, from: 34 * glare, to: 46 * glare, heat: 1.7 });
    this.puff({ ...start, kind: KIND.flash, life: 0.32, from: 80 * glare, to: 104 * glare, heat: 1.2 });
    this.puff({ ...start, kind: KIND.flash, life: 0.8, from: 84 * glare, to: 100 * glare, heat: 0.5, opacity: 0.45 });
    if (delay === 0) this.puff({ ...start, kind: KIND.ring, life: 0.32, from: 12 * scale, to: 95 * scale, opacity: 0.13 });

    /** Off the ground, a blast has only one half to go to. */
    const away = (speed: number): Vec3 => {
      const way = direction();
      return vec3(way.x * speed + drift.x, (high ? Math.abs(way.y) * 1.1 : way.y) * speed + drift.y, way.z * speed + drift.z);
    };
    if (where === 'ground') {
      for (let i = this.share(10); i > 0; i--) {
        this.puff({ ...start, kind: KIND.dust, velocity: flat(between(25, 55) * scale, 3), drag: 2.6, life: between(2, 3.6), from: 5 * scale, to: between(16, 26) * scale, lift: 1.5, opacity: 0.55 });
      }
      for (let i = this.share(9); i > 0; i--) {
        this.puff({ ...start, kind: KIND.dust, velocity: flat(between(0, 14) * scale, between(30, 75) * reach), drag: 2.4, life: between(1.2, 2.2), from: 3 * scale, to: 11 * scale, heat: 0.3, lift: -16, opacity: 0.85 });
      }
    } else if (where === 'water') {
      this.splash(at, 3 * scale);
      for (let i = this.share(10); i > 0; i--) {
        this.puff({ ...start, kind: KIND.foam, velocity: flat(between(20, 42) * scale, 5), drag: 2.4, life: between(1.4, 2.4), from: 4 * scale, to: between(12, 18) * scale, lift: -1, opacity: 0.7 });
      }
    }
    for (let i = this.share(3); i > 0; i--) {
      this.puff({ ...start, velocity: away(12 * scale), drag: 3.5, life: between(1, 1.5), from: 13 * scale, to: 25 * scale, heat: 1.25, lift });
    }
    for (let i = this.share(12); i > 0; i--) {
      this.puff({ ...start, velocity: away(between(26, 62) * scale), drag: 4, life: between(1.5, 2.9), from: 6 * scale, to: between(15, 23) * scale, heat: between(0.85, 1.2), lift });
    }
    // The smoke that is left over drifts up when the fire is gone.
    for (let i = this.share(4); i > 0; i--) {
      this.puff({ ...start, delay: delay + between(0.15, 0.4), velocity: away(between(8, 24) * scale), drag: 2, life: between(3.5, 5.5), from: 11 * scale, to: between(26, 38) * scale, heat: 0.3, lift, opacity: 0.8 });
    }
    for (let i = this.share(34); i > 0; i--) {
      this.puff({ ...start, kind: KIND.spark, velocity: away(between(45, 150) * reach), drag: 0.9, life: between(0.5, 1.7), from: between(0.3, 0.7) * reach, to: 0.1, heat: between(0.6, 1), lift: -24 });
    }
    for (let i = this.share(4); i > 0; i--) this.finger(start.at, away(between(38, 78) * reach), scale, delay);
  }

  /** A burning piece that flies out in an arc and leaves smoke behind. */
  private finger(at: Vec3, velocity: Vec3, scale: number, delay: number): void {
    const [drag, fall, steps, gap] = [1.3, -20, 14, 0.036];
    this.puff({ at, delay, velocity, drag, kind: KIND.spark, life: steps * gap * 1.7, from: 1.3 * Math.sqrt(scale), to: 0.4, heat: 1, lift: fall });
    for (let i = 1; i <= steps; i++) {
      const age = i * gap;
      const glide = (1 - Math.exp(-drag * age)) / drag;
      const place = vec3(at.x + velocity.x * glide, at.y + velocity.y * glide + 0.5 * fall * age * age, at.z + velocity.z * glide);
      const left = 1 - i / (steps * 1.5);
      this.puff({ at: place, delay: delay + age, life: between(1.3, 2.2), from: 6 * scale * left, to: 10 * scale * left, heat: 0.95 * left, lift: 1.5, opacity: 0.55 });
    }
  }

  /** Bits of skin and frame that glitter as they rain down. */
  scraps(at: Vec3, drift: Vec3): void {
    for (let i = this.share(36); i > 0; i--) {
      const way = direction();
      const speed = between(12, 60);
      const velocity = vec3(way.x * speed + drift.x, way.y * speed + drift.y, way.z * speed + drift.z);
      this.puff({ at, kind: KIND.scrap, velocity, drag: between(0.8, 1.8), life: between(2, 4.5), from: between(0.4, 1.5), to: 0.4, heat: Math.random() < 0.3 ? 1 : 0, lift: -13 });
    }
  }

  splash(at: Vec3, scale: number): void {
    const reach = Math.sqrt(scale);
    for (let i = this.share(8 * scale); i > 0; i--) {
      this.puff({ at, kind: KIND.foam, velocity: flat(between(0, 6) * scale, between(14, 40) * reach), drag: 1.7, life: (1.1 + scale * 0.3) * between(0.7, 1.2), from: 2 * scale, to: 6.5 * scale, lift: -17, opacity: 0.85 });
    }
  }

  dust(at: Vec3, scale: number): void {
    for (let i = this.share(4 * scale); i > 0; i--) {
      this.puff({ at, kind: KIND.dust, velocity: flat(between(2, 8) * scale, between(2, 8) * scale), drag: 2, life: (1 + scale * 0.4) * between(0.8, 1.2), from: 1.8 * scale, to: 7 * scale, opacity: 0.6 });
    }
  }

  /** Around the column that a bullet throws up from the sea. */
  spray(at: Vec3): void {
    if (this.crowded) return;
    this.emit(at, 1, { life: 0.8, size: 0.7, growth: 3.2, opacity: 0.5, from: SPRAY, to: WHITE });
    this.emit(at, 2, { life: 0.8, size: 0.5, growth: 1.5, velocity: { x: 0, y: 9, z: 0 }, scatter: 2.4, drag: 0.6, gravity: 22, opacity: 0.6, from: SPRAY, to: WHITE });
  }

  /** Dust around the spurt of earth that a bullet throws up. */
  earth(at: Vec3): void {
    if (this.crowded) return;
    this.emit(at, 1, { life: 1.1, size: 0.9, growth: 2.6, velocity: { x: 0, y: 1.5, z: 0 }, scatter: 1, opacity: 0.45, from: DUST, to: DUST });
    this.emit(at, 2, { life: 0.9, size: 0.6, growth: 2.2, velocity: { x: 0, y: 9, z: 0 }, scatter: 2.5, drag: 1.6, gravity: 8, opacity: 0.5, from: DUST, to: DUST });
  }

  /** Paint and splinters that a bullet knocks off. */
  chips(at: Vec3, velocity: Vec3): void {
    if (this.crowded) return;
    this.emit(at, 2, { life: 0.5, size: 0.4, growth: 2.2, velocity, scatter: 5, drag: 2.5, opacity: 0.36, from: SOOT, to: PALE_SMOKE });
  }

  /** Thin smoke that stays behind where a gun was fired. */
  gunSmoke(at: Vec3, velocity: Vec3): void {
    if (this.crowded) return;
    this.emit(at, 1, { life: 0.45, size: 0.35, growth: 2, velocity, scatter: 0.8, drag: 3, opacity: 0.24, from: PALE_SMOKE, to: PALE_SMOKE });
  }

  /** Trail of a damaged aircraft or a falling wreck. */
  smoke(at: Vec3, burning: boolean): void {
    const velocity = flat(between(0, 1.2), between(-1, 1));
    if (burning) this.puff({ at, velocity, life: between(1.5, 2.6), from: 4.2, to: 13, heat: between(0.5, 1), lift: 3, opacity: 0.5 });
    else this.puff({ at, velocity, kind: KIND.haze, life: between(1, 1.6), from: 1.6, to: 6, lift: 2, opacity: 0.35 });
  }

  /** Column above something that burns for the rest of the mission. */
  pyre(at: Vec3): void {
    this.puff({ at, velocity: add(flat(2, 13), vec3(3, 0, 1.5)), drag: 0.12, life: between(5.5, 7.5), from: 7, to: 38, heat: 0.35, opacity: 0.75 });
    this.puff({ at: add(at, flat(2.5, 0)), velocity: vec3(1, 9, 0.5), life: between(0.7, 1.2), from: 7, to: 9, heat: 1.15 });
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
    this.puff({ at, velocity: flat(0.5, 0), kind: KIND.haze, life: between(1.6, 2.6), from: 2.4, to: 7, heat: 0.4, opacity: 0.5 });
  }

  /** Flame of a rocket or jet, which moves along with it. */
  flame(at: Vec3, velocity: Vec3, size: number): void {
    this.emit(at, 1, { life: 0.07, size, growth: -4, glow: 1, opacity: 0.9, velocity, from: FLASH, to: FIRE });
  }

  /** Thin sooty breath of an engine that is pushed to its limit. */
  strainedExhaust(at: Vec3, velocity: Vec3): void {
    if (this.crowded) return;
    const drift = { x: velocity.x * 0.25, y: velocity.y * 0.25, z: velocity.z * 0.25 };
    this.emit(at, 1, { life: 0.6, size: 0.55, growth: 2.4, velocity: drift, scatter: 0.4, drag: 2, opacity: 0.32, from: SOOT, to: PALE_SMOKE });
  }

  /** How many of `count` things are worth drawing on this machine. */
  private share(count: number): number {
    return Math.ceil(count * this.detail);
  }

  private puff(puff: Partial<Puff> & Pick<Puff, 'at' | 'life' | 'from' | 'to'>): void {
    this.blaze.add({ kind: KIND.soot, velocity: STILL, delay: 0, drag: 0, heat: 0, lift: 0, opacity: 1, ...puff });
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

const direction = (): Vec3 => {
  const angle = Math.random() * Math.PI * 2;
  const up = Math.random() * 2 - 1;
  const across = Math.sqrt(1 - up * up);
  return vec3(Math.cos(angle) * across, up, Math.sin(angle) * across);
};

/** Any way along the ground, with some speed upwards. */
const flat = (speed: number, up: number): Vec3 => {
  const angle = Math.random() * Math.PI * 2;
  return vec3(Math.cos(angle) * speed, up, Math.sin(angle) * speed);
};

const between = (least: number, most: number): number => least + Math.random() * (most - least);
