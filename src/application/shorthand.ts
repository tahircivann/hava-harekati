import type { AircraftModel } from '../domain/aircraft/AircraftSpec';
import type { Aircraft, Loadout } from '../domain/aircraft/Aircraft';
import type { RocketState } from '../domain/combat/ProjectileSystem';
import type { FlightState } from '../domain/flight/FlightController';
import type { GameEvent } from '../domain/shared/events';
import type { Faction } from '../domain/shared/Faction';
import type { Vec3 } from '../domain/shared/math';

/** What never changes about an aircraft. Sent once, and from then on it is only a number. */
export type Name = readonly [number: number, id: string, callsign: string, faction: Faction, model: AircraftModel];

/** Number of an aircraft, or the id of anything else. */
type Ref = number | string;
type Triple = readonly [number, number, number];

export interface AircraftState {
  readonly id: string;
  readonly callsign: string;
  readonly faction: Faction;
  readonly model: AircraftModel;
  readonly flight: FlightState;
  readonly loadout: Loadout;
}

/** Everything that moves, at one moment. */
export interface Scene {
  readonly aircraft: readonly AircraftState[];
  readonly rockets: readonly RocketState[];
  readonly markers: readonly Vec3[];
  /** Shots and hits only. */
  readonly events: readonly GameEvent[];
}

export interface PackedScene {
  /** The aircraft of the one who gets this, in full: they go on calculating from it. */
  readonly own: readonly number[] | null;
  /** What can be seen of the others. */
  readonly others: readonly (readonly number[])[];
  readonly rockets: readonly (readonly [id: number, owner: Ref, faction: string, target: Ref | null, homing: 0 | 1, position: Triple, velocity: Triple])[];
  readonly markers: readonly Triple[];
  readonly shots: readonly (readonly [by: Ref, origin: Triple, velocity: Triple, gunner?: 1])[];
  readonly hits: readonly (readonly [id: Ref, by: Ref])[];
}

type ShotEvent = Extract<GameEvent, { type: 'gunFired' | 'aircraftHit' }>;
/** Nothing is lost for good if one of these does not arrive. */
export const isPassing = (event: GameEvent): event is ShotEvent => event.type === 'gunFired' || event.type === 'aircraftHit';

/** Centimetres, half milliradians and tenths, as whole numbers: they are the shortest in JSON. */
const [CM, ANGLE, TENTH, RATE] = [100, 2000, 10, 50];

const tripleOf = ({ x, y, z }: Vec3, steps: number): Triple => [Math.round(x * steps), Math.round(y * steps), Math.round(z * steps)];
const vecOf = ([x, y, z]: Triple, steps: number): Vec3 => ({ x: x / steps, y: y / steps, z: z / steps });

/** Numbers for aircraft. The host hands them out, guests learn them. A pilot in another model gets a new one. */
export class NameBook {
  private readonly names = new Map<number, Name>();
  private readonly current = new Map<string, Name>();

  /** Names that nobody has heard of yet. */
  enter(aircraft: Iterable<Aircraft>): Name[] {
    const fresh: Name[] = [];
    for (const { id, callsign, faction, spec } of aircraft) {
      const known = this.current.get(id);
      if (known && known[2] === callsign && known[3] === faction && known[4] === spec.model) continue;
      const name: Name = [this.names.size, id, callsign, faction, spec.model];
      this.learn([name]);
      fresh.push(name);
    }
    return fresh;
  }

  learn(names: readonly Name[]): void {
    for (const name of names) {
      this.names.set(name[0], name);
      this.current.set(name[1], name);
    }
  }

  get all(): Name[] {
    return [...this.names.values()];
  }

  /** `reader` is the pilot who gets this. */
  pack(scene: Scene, reader: string): PackedScene {
    const own = scene.aircraft.find(({ id }) => id === reader);
    return {
      own: own ? this.inFull(own) : null,
      others: scene.aircraft.filter((a) => a !== own).map((a) => this.asSeen(a)),
      rockets: scene.rockets.map(({ id, ownerId, faction, targetId, homing, position, velocity }) => [
        id,
        this.refer(ownerId),
        this.current.get(ownerId)?.[3] === faction ? '' : faction,
        targetId === null ? null : this.refer(targetId),
        homing ? 1 : 0,
        tripleOf(position, CM),
        tripleOf(velocity, TENTH),
      ]),
      markers: scene.markers.map((marker) => tripleOf(marker, 1)),
      // The reader has already seen the own shots, but not those of the own gunner.
      shots: scene.events.flatMap((e): PackedScene['shots'] => {
        if (e.type !== 'gunFired' || (e.by === reader && !e.gunner)) return [];
        const [by, origin, velocity] = [this.refer(e.by), tripleOf(e.origin, TENTH), tripleOf(e.velocity, TENTH)];
        return [e.gunner ? [by, origin, velocity, 1] : [by, origin, velocity]];
      }),
      hits: scene.events.flatMap((e) => (e.type === 'aircraftHit' ? [[this.refer(e.id), this.refer(e.by)] as const] : [])),
    };
  }

  /** Leaves out aircraft whose names are still on their way. */
  unpack(packed: PackedScene): Scene {
    const own = packed.own && this.fromFull(packed.own);
    const others = packed.others.map((numbers) => this.fromSeen(numbers));
    return {
      aircraft: [own, ...others].filter((a) => a !== null),
      rockets: packed.rockets.map(([id, owner, faction, target, homing, position, velocity]) => ({
        id,
        ownerId: this.lookUp(owner),
        faction: faction || (this.names.get(Number(owner))?.[3] ?? ''),
        targetId: target === null ? null : this.lookUp(target),
        homing: homing === 1,
        position: vecOf(position, CM),
        velocity: vecOf(velocity, TENTH),
      })),
      markers: packed.markers.map((marker) => vecOf(marker, 1)),
      events: [
        ...packed.shots.map(([by, origin, velocity, gunner]) => ({ type: 'gunFired', by: this.lookUp(by), origin: vecOf(origin, TENTH), velocity: vecOf(velocity, TENTH), ...(gunner ? { gunner: true } : {}) }) as const),
        ...packed.hits.map(([id, by]) => ({ type: 'aircraftHit', id: this.lookUp(id), by: this.lookUp(by) }) as const),
      ],
    };
  }

  private refer(id: string): Ref {
    return this.current.get(id)?.[0] ?? id;
  }

  private lookUp(ref: Ref): string {
    return typeof ref === 'string' ? ref : (this.names.get(ref)?.[1] ?? '');
  }

  private inFull({ id, flight: f, loadout: l }: AircraftState): number[] {
    const { position: p, attitude: a } = f;
    return [
      this.current.get(id)![0],
      p.x, p.y, p.z, a.yaw, a.pitch, a.bank, f.speed, f.load, f.rollRate, f.swing, f.throttle, f.boostCharge, Number(f.boosting), f.flaps, Number(f.braking),
      l.health, l.ammo, l.bombs, l.rockets, l.smoke, l.smokeTime,
    ];
  }

  private fromFull(numbers: readonly number[]): AircraftState | null {
    const [n, x, y, z, yaw, pitch, bank, speed, load, rollRate, swing, throttle, boostCharge, boosting, flaps, braking, health, ammo, bombs, rockets, smoke, smokeTime] = numbers as FullNumbers;
    return this.named(
      n,
      { position: { x, y, z }, attitude: { yaw, pitch, bank }, speed, load, rollRate, swing, throttle, boostCharge, boosting: boosting === 1, flaps, braking: braking === 1 },
      { health, ammo, bombs, rockets, smoke, smokeTime },
    );
  }

  private asSeen({ id, flight: f, loadout: l }: AircraftState): number[] {
    const { yaw, pitch, bank } = f.attitude;
    return [
      this.current.get(id)![0],
      ...tripleOf(f.position, CM),
      ...tripleOf({ x: yaw, y: pitch, z: bank }, ANGLE),
      Math.round(f.speed * TENTH),
      Math.round(f.load * TENTH),
      Math.round(f.rollRate * RATE),
      Math.round(f.swing * RATE),
      Math.round(f.flaps * TENTH),
      // Rounded up, or somebody with a last splinter of health would look dead.
      Math.ceil(l.health),
      Math.floor(l.rockets),
      Number(f.boosting) | (Number(f.braking) << 1) | (Number(l.smokeTime > 0) << 2),
    ];
  }

  private fromSeen(numbers: readonly number[]): AircraftState | null {
    const [n, x, y, z, yaw, pitch, bank, speed, load, rollRate, swing, flaps, health, rockets, bits] = numbers as SeenNumbers;
    const turn = vecOf([yaw, pitch, bank], ANGLE);
    return this.named(
      n,
      {
        position: vecOf([x, y, z], CM),
        attitude: { yaw: turn.x, pitch: turn.y, bank: turn.z },
        speed: speed / TENTH,
        load: load / TENTH,
        rollRate: rollRate / RATE,
        swing: swing / RATE,
        throttle: 1,
        boostCharge: 0,
        boosting: (bits & 1) !== 0,
        flaps: flaps / TENTH,
        braking: (bits & 2) !== 0,
      },
      { health, ammo: 0, bombs: 0, rockets, smoke: 0, smokeTime: (bits & 4) !== 0 ? 1 : 0 },
    );
  }

  private named(number: number, flight: FlightState, loadout: Loadout): AircraftState | null {
    const name = this.names.get(number);
    return name ? { id: name[1], callsign: name[2], faction: name[3], model: name[4], flight, loadout } : null;
  }
}

type N = number;
type FullNumbers = readonly [N, N, N, N, N, N, N, N, N, N, N, N, N, N, N, N, N, N, N, N, N, N];
type SeenNumbers = readonly [N, N, N, N, N, N, N, N, N, N, N, N, N, N, N];
