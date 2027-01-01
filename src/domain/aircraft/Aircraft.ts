import type { ControlInput } from '../flight/ControlInput';
import { FlightController, type FlightState } from '../flight/FlightController';
import type { Faction } from '../shared/Faction';
import { clamp, forwardOf, scale, type Vec3 } from '../shared/math';
import { AIRCRAFT_SPECS, type AircraftModel, type AircraftSpec } from './AircraftSpec';
import { ICING_SECONDS, THAW_SECONDS } from '../world/weather';

const BOMB_INTERVAL = 0.45;
export const SMOKE_SECONDS = 4;

export interface AircraftIdentity {
  readonly id: string;
  readonly callsign: string;
  readonly faction: Faction;
  readonly model: AircraftModel;
}

export interface Loadout {
  readonly health: number;
  readonly ammo: number;
  readonly bombs: number;
  readonly rockets: number;
  readonly smoke: number;
  /** Seconds the current smoke screen still lasts. */
  readonly smokeTime: number;
}

/** What the seeker of the rockets looks at. It can be fired at when `progress` reaches 1. */
export interface Lock {
  readonly targetId: string;
  readonly progress: number;
}

/**
 * Aggregate root for one aircraft: airframe, health and ordnance. Everything that changes them
 * goes through here, so an aircraft can never fire without rounds or come back from the dead.
 */
export class Aircraft {
  readonly id: string;
  readonly callsign: string;
  readonly faction: Faction;
  readonly spec: AircraftSpec;

  private readonly controller: FlightController;
  private flightState: FlightState;
  private healthLeft: number;
  private ammoLeft: number;
  private bombsLeft: number;
  private rocketsLeft: number;
  private smokeLeft: number;
  private smokeTime = 0;
  private inCloud = false;
  private iceShare = 0;
  private iced = false;
  private rocketCooldown = 0;
  lock: Lock | null = null;
  private gunCooldown = 0;
  private bombCooldown = 0;
  private nextMuzzle = 0;

  constructor(identity: AircraftIdentity, start: FlightState) {
    this.id = identity.id;
    this.callsign = identity.callsign;
    this.faction = identity.faction;
    this.spec = AIRCRAFT_SPECS[identity.model];
    this.controller = new FlightController(this.spec.flight);
    this.flightState = start;
    this.healthLeft = this.spec.maxHealth;
    this.ammoLeft = this.spec.maxAmmo;
    this.bombsLeft = this.spec.maxBombs;
    this.rocketsLeft = this.spec.maxRockets;
    this.smokeLeft = this.spec.maxSmoke;
  }

  get flight(): FlightState {
    return this.flightState;
  }
  get position(): Vec3 {
    return this.flightState.position;
  }
  get velocity(): Vec3 {
    return scale(forwardOf(this.flightState.attitude), this.flightState.speed);
  }
  get alive(): boolean {
    return this.healthLeft > 0;
  }
  /** Inside its own smoke screen or a cloud, where nobody can aim at it. */
  get hidden(): boolean {
    return this.smokeTime > 0 || this.clouded;
  }
  /** Inside a cloud, and not there for too long. */
  get clouded(): boolean {
    return this.inCloud && !this.iced;
  }
  /** Inside a cloud with so much ice that radar finds it. */
  get betrayed(): boolean {
    return this.inCloud && this.iced;
  }
  /** 0..1 */
  get ice(): number {
    return this.iceShare;
  }
  get loadout(): Loadout {
    return {
      health: this.healthLeft,
      ammo: this.ammoLeft,
      bombs: this.bombsLeft,
      rockets: this.rocketsLeft,
      smoke: this.smokeLeft,
      smokeTime: this.smokeTime,
    };
  }
  get fullyServiced(): boolean {
    return (
      this.healthLeft === this.spec.maxHealth &&
      this.ammoLeft === this.spec.maxAmmo &&
      this.bombsLeft === this.spec.maxBombs &&
      this.rocketsLeft === this.spec.maxRockets &&
      this.smokeLeft === this.spec.maxSmoke
    );
  }

  fly(input: ControlInput, dt: number): void {
    if (this.alive) this.flightState = this.controller.step(this.flightState, input, dt);
  }

  cool(dt: number): void {
    this.gunCooldown = Math.max(0, this.gunCooldown - dt);
    this.bombCooldown = Math.max(0, this.bombCooldown - dt);
    this.rocketCooldown = Math.max(0, this.rocketCooldown - dt);
    this.smokeTime = Math.max(0, this.smokeTime - dt);
  }

  /** Ice grows inside clouds and melts outside. Once there is too much, all of it has to go. */
  weather(inCloud: boolean, dt: number): void {
    this.inCloud = this.alive && inCloud;
    // The next aircraft starts without any.
    this.iceShare = this.alive ? clamp(this.iceShare + (inCloud ? dt / ICING_SECONDS : -dt / THAW_SECONDS), 0, 1) : 0;
    if (this.iceShare === 1) this.iced = true;
    else if (this.iceShare === 0) this.iced = false;
  }

  /** Uses one round and returns the muzzle it leaves from, or null when the gun cannot fire. */
  takeRound(): Vec3 | null {
    if (!this.alive || this.gunCooldown > 0 || this.ammoLeft <= 0) return null;
    this.ammoLeft -= 1;
    this.gunCooldown = 1 / this.spec.gun.roundsPerSecond;
    const muzzles = this.spec.gun.muzzles;
    const muzzle = muzzles[this.nextMuzzle % muzzles.length] ?? null;
    this.nextMuzzle += 1;
    return muzzle;
  }

  /** Uses one bomb. Returns false when none can be released. */
  takeBomb(): boolean {
    if (!this.alive || this.bombCooldown > 0 || this.bombsLeft < 1) return false;
    this.bombsLeft -= 1;
    this.bombCooldown = BOMB_INTERVAL;
    return true;
  }

  /** Uses one rocket and returns its number, counted from 0, or null when none can be fired. */
  takeRocket(): number | null {
    const { rocket } = this.spec;
    if (!this.alive || !rocket || this.rocketCooldown > 0 || this.rocketsLeft < 1) return null;
    this.rocketsLeft -= 1;
    this.rocketCooldown = rocket.interval;
    return Math.floor(this.rocketsLeft);
  }

  /** Starts a smoke screen. Returns false when none is left or one is still running. */
  laySmoke(): boolean {
    if (!this.alive || this.smokeTime > 0 || this.smokeLeft < 1) return false;
    this.smokeLeft -= 1;
    this.smokeTime = SMOKE_SECONDS;
    return true;
  }

  /** Returns true when this damage destroyed the aircraft. */
  takeDamage(amount: number): boolean {
    if (!this.alive || amount <= 0) return false;
    this.healthLeft = Math.max(0, this.healthLeft - amount);
    return !this.alive;
  }

  /** Repairs and rearms a share (0..1) of the full loadout. */
  service(share: number): void {
    if (!this.alive) return;
    const { maxHealth, maxAmmo, maxBombs, maxRockets, maxSmoke } = this.spec;
    this.healthLeft = clamp(this.healthLeft + maxHealth * share, 0, maxHealth);
    this.ammoLeft = Math.min(maxAmmo, Math.ceil(this.ammoLeft + maxAmmo * share));
    this.bombsLeft = refill(this.bombsLeft, maxBombs, share);
    this.rocketsLeft = refill(this.rocketsLeft, maxRockets, share);
    this.smokeLeft = refill(this.smokeLeft, maxSmoke, share);
  }

  /** A share of hull and rounds, and whole rockets, at least one. Smoke only comes from the base. */
  reward(share: number): void {
    if (!this.alive) return;
    const { maxHealth, maxAmmo, maxRockets } = this.spec;
    this.healthLeft = Math.min(maxHealth, this.healthLeft + maxHealth * share);
    this.ammoLeft = Math.min(maxAmmo, this.ammoLeft + Math.ceil(maxAmmo * share));
    this.rocketsLeft = Math.min(maxRockets, this.rocketsLeft + Math.max(1, Math.round(maxRockets * share)));
  }

  /** The next aircraft of this pilot, with a share (0..1) of the full health. */
  relaunch(start: FlightState, health = 1): void {
    this.flightState = start;
    this.healthLeft = this.spec.maxHealth * health;
    this.ammoLeft = this.spec.maxAmmo;
    this.bombsLeft = this.spec.maxBombs;
    this.rocketsLeft = this.spec.maxRockets;
    this.smokeLeft = this.spec.maxSmoke;
    this.smokeTime = 0;
    this.lock = null;
  }

  /** Overwrites state with what the host reports. Used only by network replicas. */
  synchronize(flight: FlightState, loadout: Loadout): void {
    this.flightState = flight;
    this.healthLeft = loadout.health;
    this.ammoLeft = loadout.ammo;
    this.bombsLeft = loadout.bombs;
    this.rocketsLeft = loadout.rockets;
    this.smokeLeft = loadout.smoke;
    this.smokeTime = loadout.smokeTime;
  }
}

/** Bombs are whole, but fractions accumulate while servicing. */
const refill = (left: number, most: number, share: number): number => {
  const filled = left + most * share;
  return filled > most - 1e-6 ? most : filled;
};
