import type { Faction } from '../shared/Faction';
import { distance, vec3, type Vec3 } from '../shared/math';

export type StructureKind = 'hangar' | 'tower' | 'fuelTank' | 'radar' | 'flakGun' | 'ship';

export interface TurretSpec {
  readonly range: number;
  readonly damage: number;
  readonly roundsPerSecond: number;
  readonly muzzleSpeed: number;
  readonly spread: number;
  readonly muzzleHeight: number;
}

export interface StructureSpec {
  readonly maxHealth: number;
  /** Share of machine gun damage that gets through. Bombs always do full damage. */
  readonly gunVulnerability: number;
  readonly hull: Vec3;
  readonly turret?: TurretSpec;
}

export const STRUCTURE_SPECS: Readonly<Record<StructureKind, StructureSpec>> = {
  hangar: { maxHealth: 420, gunVulnerability: 0.1, hull: vec3(15, 7, 17) },
  tower: { maxHealth: 300, gunVulnerability: 0.1, hull: vec3(5, 12, 5) },
  fuelTank: { maxHealth: 130, gunVulnerability: 0.3, hull: vec3(13, 7, 13) },
  radar: { maxHealth: 120, gunVulnerability: 0.4, hull: vec3(8, 13, 8) },
  flakGun: {
    maxHealth: 70,
    gunVulnerability: 0.8,
    hull: vec3(5, 4, 5),
    turret: { range: 850, damage: 4, roundsPerSecond: 3, muzzleSpeed: 380, spread: 0.022, muzzleHeight: 4 },
  },
  ship: {
    maxHealth: 260,
    gunVulnerability: 0.15,
    hull: vec3(8, 9, 36),
    turret: { range: 780, damage: 4, roundsPerSecond: 2.5, muzzleSpeed: 380, spread: 0.026, muzzleHeight: 12 },
  },
};

export interface StructurePlacement {
  readonly id: string;
  readonly kind: StructureKind;
  readonly faction: Faction;
  /** Mission objectives refer to structures by group. */
  readonly group: string;
  readonly position: Vec3;
  readonly yaw: number;
}

/** Something on the ground or at anchor that can be shot at, bombed or defended. */
export class Structure {
  readonly spec: StructureSpec;
  private healthLeft: number;

  constructor(readonly placement: StructurePlacement) {
    this.spec = STRUCTURE_SPECS[placement.kind];
    this.healthLeft = this.spec.maxHealth;
  }

  get id(): string {
    return this.placement.id;
  }
  get faction(): Faction {
    return this.placement.faction;
  }
  get position(): Vec3 {
    return this.placement.position;
  }
  get health(): number {
    return this.healthLeft;
  }
  /** Half way up, where rockets aim. */
  get middle(): Vec3 {
    return { ...this.position, y: this.position.y + this.spec.hull.y };
  }
  /** Metres from its walls, roughly. */
  gapTo(point: Vec3): number {
    return Math.max(0, distance(point, this.position) - Math.max(this.spec.hull.x, this.spec.hull.z));
  }
  contains({ x, y, z }: Vec3): boolean {
    const { position, spec } = this;
    const wide = Math.max(spec.hull.x, spec.hull.z);
    return Math.hypot(x - position.x, z - position.z) < wide && y > position.y && y < position.y + spec.hull.y * 2;
  }
  get standing(): boolean {
    return this.healthLeft > 0;
  }

  /** Returns true when this damage destroyed the structure. */
  takeDamage(amount: number): boolean {
    if (!this.standing || amount <= 0) return false;
    this.healthLeft = Math.max(0, this.healthLeft - amount);
    return !this.standing;
  }

  /** Overwrites health with what the host reports. Used only by network replicas. */
  synchronize(health: number): void {
    this.healthLeft = health;
  }
}
