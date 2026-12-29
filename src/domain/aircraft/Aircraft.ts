import type { ControlInput } from '../flight/ControlInput';
import { FlightController, type FlightState } from '../flight/FlightController';
import type { Faction } from '../shared/Faction';
import { clamp, forwardOf, scale, type Vec3 } from '../shared/math';
import { AIRCRAFT_SPECS, type AircraftModel, type AircraftSpec } from './AircraftSpec';

const BOMB_INTERVAL = 0.45;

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
  get loadout(): Loadout {
    return { health: this.healthLeft, ammo: this.ammoLeft, bombs: this.bombsLeft };
  }
  get fullyServiced(): boolean {
    return (
      this.healthLeft === this.spec.maxHealth &&
      this.ammoLeft === this.spec.maxAmmo &&
      this.bombsLeft === this.spec.maxBombs
    );
  }

  fly(input: ControlInput, dt: number): void {
    if (this.alive) this.flightState = this.controller.step(this.flightState, input, dt);
  }

  cool(dt: number): void {
    this.gunCooldown = Math.max(0, this.gunCooldown - dt);
    this.bombCooldown = Math.max(0, this.bombCooldown - dt);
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

  /** Returns true when this damage destroyed the aircraft. */
  takeDamage(amount: number): boolean {
    if (!this.alive || amount <= 0) return false;
    this.healthLeft = Math.max(0, this.healthLeft - amount);
    return !this.alive;
  }

  /** Repairs and rearms a share (0..1) of the full loadout. */
  service(share: number): void {
    if (!this.alive) return;
    const { maxHealth, maxAmmo, maxBombs } = this.spec;
    this.healthLeft = clamp(this.healthLeft + maxHealth * share, 0, maxHealth);
    this.ammoLeft = Math.min(maxAmmo, Math.ceil(this.ammoLeft + maxAmmo * share));
    this.bombsLeft = Math.min(maxBombs, this.bombsLeft + maxBombs * share);
    // Bombs are whole, but fractions accumulate while servicing.
    if (this.bombsLeft > maxBombs - 1e-6) this.bombsLeft = maxBombs;
  }

  /** The next aircraft of this pilot, with a share (0..1) of the full health. */
  relaunch(start: FlightState, health = 1): void {
    this.flightState = start;
    this.healthLeft = this.spec.maxHealth * health;
    this.ammoLeft = this.spec.maxAmmo;
    this.bombsLeft = this.spec.maxBombs;
  }

  /** Overwrites state with what the host reports. Used only by network replicas. */
  synchronize(flight: FlightState, loadout: Loadout): void {
    this.flightState = flight;
    this.healthLeft = loadout.health;
    this.ammoLeft = loadout.ammo;
    this.bombsLeft = loadout.bombs;
  }
}
