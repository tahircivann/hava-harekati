import { beforeAll, describe, expect, it } from 'vitest';
import { TICK, type GameSimulation } from '../src/application/GameSimulation';
import { GuestRoom } from '../src/application/GuestRoom';
import { GuestSession } from '../src/application/GuestSession';
import { HostRoom, MAX_PILOTS } from '../src/application/HostRoom';
import { HostSession } from '../src/application/HostSession';
import type { GuestNetwork, HostNetwork, VoiceLine } from '../src/application/network';
import { decodeGuestMessage, decodeHostMessage, encode, packInput, PROTOCOL_VERSION, unpackInput, type News, type Snapshot } from '../src/application/protocol';
import { NameBook } from '../src/application/shorthand';
import { AIRCRAFT_SPECS, type PlayerModel } from '../src/domain/aircraft/AircraftSpec';
import { NEUTRAL_INPUT, type ControlInput } from '../src/domain/flight/ControlInput';
import { CAMPAIGN, campaignIndex, DOGFIGHT, findMission, STANDARD_RULES, TEAM_BATTLE, TOURNAMENT, withRules, type BattleRules } from '../src/domain/mission/missions';
import type { GameEvent } from '../src/domain/shared/events';
import { addScaled, distance, forwardOf, scale, type Vec3 } from '../src/domain/shared/math';
import { createRandom } from '../src/domain/shared/random';
import type { WorldManager } from '../src/domain/world/WorldManager';
import { loadRapier, RapierCollisionWorld } from '../src/infrastructure/physics/RapierCollisionWorld';
import { terrainOf } from './helpers';

beforeAll(loadRapier);

/** Notes what a room asks of the voices. */
class FakeVoice implements VoiceLine {
  open = async (): Promise<void> => {};
  close = (): void => {};
  talking = false;
  members: readonly string[] = [];
  talk(on: boolean): void {
    this.talking = on;
  }
  listen(): void {}
  reach(pilotIds: readonly string[]): void {
    this.members = pilotIds;
  }
}

/**
 * Delivers after a delay. Like on the real internet, reliable messages stay in order: a lost one comes
 * again after `AGAIN` seconds and holds up all behind it. Fast ones just get lost, or overtake each other.
 */
const AGAIN = 0.3;
class FakeInternet {
  private now = 0;
  private queue: { due: number; deliver: () => void }[] = [];
  private readonly random = createRandom(9);
  private readonly guests = new Map<string, GuestNetwork>();
  private readonly lastDue = new Map<string, number>();
  refreshed = 0;
  readonly host: HostNetwork = {
    roomCode: 'TEST2',
    voice: new FakeVoice(),
    onMessage: () => {},
    onDisconnect: () => {},
    send: (id, text) => this.post(() => this.guests.get(id)?.onMessage(text)),
    sendFast: (id, text) => this.postFast(() => this.guests.get(id)?.onMessage(text)),
    refresh: () => (this.refreshed += 1),
    close: () => this.guests.forEach((guest) => this.post(() => guest.onDisconnect())),
  };

  constructor(
    private readonly delay: number,
    private readonly jitter: number,
    /** Share of the packets that get lost. */
    private readonly loss = 0,
  ) {}

  connect(id: string): GuestNetwork {
    const guest: GuestNetwork = {
      voice: new FakeVoice(),
      onMessage: () => {},
      onDisconnect: () => {},
      send: (text) => this.post(() => this.host.onMessage(id, text), id),
      sendFast: (text) => this.postFast(() => this.host.onMessage(id, text)),
      close: () => this.post(() => this.host.onDisconnect(id)),
    };
    this.guests.set(id, guest);
    return guest;
  }

  pass(seconds: number): void {
    this.now += seconds;
    while (this.queue[0] && this.queue[0].due <= this.now) this.queue.shift()!.deliver();
  }

  /** `way` is one direction of one connection, where the order counts. */
  private post(deliver: () => void, way = ''): void {
    let due = this.now + this.delay + this.random() * this.jitter;
    while (this.random() < this.loss) due += AGAIN;
    due = Math.max(due, this.lastDue.get(way) ?? 0);
    this.lastDue.set(way, due);
    this.enqueue(due, deliver);
  }

  private postFast(deliver: () => void): void {
    if (this.random() >= this.loss) this.enqueue(this.now + this.delay + this.random() * this.jitter, deliver);
  }

  private enqueue(due: number, deliver: () => void): void {
    const at = this.queue.findLastIndex((other) => other.due <= due) + 1;
    this.queue.splice(at, 0, { due, deliver });
  }
}

const openHostRoom = (internet: FakeInternet): HostRoom => {
  const host = { id: 'host', callsign: 'Host', model: 'kestrel' } as const;
  return new HostRoom(
    internet.host,
    host,
    (definition, pilot, line) =>
      new HostSession(definition, terrainOf(definition.map), new RapierCollisionWorld(terrainOf(definition.map)), 3, pilot, line),
  );
};

const joinAs = (internet: FakeInternet, id: string, callsign = id, model: PlayerModel = 'kestrel') => {
  const joined = { session: null as GuestSession | null, roster: [] as string[], closed: '', lost: false, teams: [] as (string | undefined)[] };
  const room = new GuestRoom(
    internet.connect(id),
    { callsign, model },
    (definition, pilotId, send) =>
      new GuestSession(definition, terrainOf(definition.map), new RapierCollisionWorld(terrainOf(definition.map)), pilotId, send),
  );
  room.onMissionStarted = (session) => (joined.session = session);
  room.onRosterChanged = (pilots) => {
    joined.roster = pilots.map((p) => p.callsign);
    joined.teams = pilots.map((p) => p.team);
  };
  room.onReturnToLobby = () => (joined.session = null);
  room.onClosed = (reason, lost) => Object.assign(joined, { closed: reason, lost });
  return { room, joined };
};

describe('protocol', () => {
  it('survives garbage from guests', () => {
    for (const text of ['', '{', 'null', '[]', '{"type":"snapshot"}', '{"type":"input","sequence":"x","inputs":[]}']) {
      expect(decodeGuestMessage(text)).toBeNull();
    }
    expect(decodeGuestMessage('{"type":"input","round":2,"sequence":4,"inputs":[[1,2],"x",[1,2,0,0,0,0,"y",0],[1,2,null,0,0,0,1,1],[100,-999,1,0,0,3,null,null]]}')).toEqual({
      type: 'input',
      round: 2,
      sequence: 4,
      inputs: [[100, -999, 1, 0, 0, 3, null, null]],
    });
    const hello = decodeGuestMessage(encode({ type: 'hello', version: 1, callsign: `  ${'x'.repeat(80)} `, model: 'swift', key: 'k'.repeat(80) }));
    expect(hello).toMatchObject({ callsign: 'x'.repeat(14), model: 'swift', key: 'k'.repeat(24) });
  });

  it('sends the own aircraft in full and of the others what can be seen, and little of it', () => {
    const terrain = terrainOf('bay');
    const sent: Snapshot[] = [];
    const news: News[] = [];
    const session = new HostSession(TEAM_BATTLE, terrain, new RapierCollisionWorld(terrain), 3, { id: 'host', callsign: 'Host', model: 'kaan', team: 'gold' }, { snapshot: (_id, snapshot) => sent.push(snapshot), news: (n) => news.push(n) });
    const id = '01234567-89ab-cdef-0123-456789abcdef';
    session.addGuest({ id, callsign: 'Guest', model: 'f16', team: 'blue' });
    const { world } = (session as unknown as { simulation: GameSimulation }).simulation;
    const names = new NameBook();
    for (let i = 0; i < 90; i++) {
      session.advance(TICK, { ...NEUTRAL_INPUT, steerX: 0.7, steerY: 0.4, boost: true, airbrake: i > 60, flaps: true });
      const packed = sent.pop();
      if (!packed) continue;
      expect(encode({ ...packed, round: 1 }).length).toBeLessThan(620);
      names.learn(news.pop()?.names ?? []);
      const { aircraft } = names.unpack(decodeHostMessage(encode({ ...packed, round: 1 })) as Snapshot & { round: number });
      expect(aircraft.map((a) => a.id).sort()).toEqual([...world.aircraft].map((a) => a.id).sort());
      for (const { id: other, callsign, faction, model, flight, loadout } of aircraft) {
        const actual = world.findAircraft(other)!;
        expect({ callsign, faction, model }).toEqual({ callsign: actual.callsign, faction: actual.faction, model: actual.spec.model });
        expect(distance(flight.position, actual.position)).toBeLessThan(0.02);
        for (const key of ['yaw', 'pitch', 'bank'] as const) expect(flight.attitude[key]).toBeCloseTo(actual.flight.attitude[key], 2);
        expect(flight).toMatchObject({ boosting: actual.flight.boosting, braking: actual.flight.braking });
        if (other === id) expect(loadout.ammo).toBeCloseTo(actual.loadout.ammo, 2);
      }
    }
    expect(news.length).toBeLessThan(5);
  });

  it('packs inputs without losing buttons', () => {
    const input: ControlInput = {
      aim: null,
      steerX: -0.42,
      steerY: 1,
      throttle: -1,
      roll: 1,
      rudder: -1,
      airbrake: true,
      flaps: false,
      boost: true,
      fire: false,
      bomb: true,
      smoke: true,
      manual: true,
    };
    expect(unpackInput(packInput(input))).toEqual(input);
    const aim = unpackInput(packInput({ ...input, aim: { yaw: -2.1234, pitch: 0.5678 } })).aim!;
    expect(aim.yaw).toBeCloseTo(-2.1234, 3);
    expect(aim.pitch).toBeCloseTo(0.5678, 3);
  });
});

describe('rooms', () => {
  it('admits friends, announces them and turns away whoever comes when it is full', () => {
    const internet = new FakeInternet(0.05, 0);
    const room = openHostRoom(internet);
    const guests = Array.from({ length: MAX_PILOTS }, (_, i) => joinAs(internet, `g${i}`, 'Ace'));
    internet.pass(1);
    internet.pass(1);
    expect(room.pilots).toHaveLength(MAX_PILOTS);
    expect(guests[0]!.joined.roster).toEqual(['Host', 'Ace', ...Array.from({ length: MAX_PILOTS - 2 }, (_, i) => `Ace ${i + 2}`)]);
    for (const team of ['gold', 'blue']) expect(room.pilots.filter((p) => p.team === team)).toHaveLength(MAX_PILOTS / 2);
    expect(guests.at(-1)!.joined.closed).toContain('full');
  });

  it('refuses a different version of the game', () => {
    const internet = new FakeInternet(0, 0);
    const room = openHostRoom(internet);
    let answer = '';
    const network = internet.connect('old');
    network.onMessage = (text) => (answer = text);
    network.send(encode({ type: 'hello', version: PROTOCOL_VERSION + 1, callsign: 'Old', model: 'kestrel', key: '' }));
    internet.pass(0.1);
    internet.pass(0.1);
    expect(answer).toContain('refused');
    expect(room.pilots).toHaveLength(1);
  });

  it('gives every pilot the aircraft they chose', () => {
    const internet = new FakeInternet(0.02, 0);
    const room = openHostRoom(internet);
    const guest = joinAs(internet, 'guest', 'Guest', 'swift');
    internet.pass(1);
    internet.pass(1);
    expect(room.pilots.map((p) => p.model)).toEqual(['kestrel', 'swift']);
    room.chooseAircraft('swift');
    guest.room.chooseAircraft('spitfire');
    internet.pass(1);
    const session = room.start(CAMPAIGN[0]!);
    expect(session.frame().aircraft.map((a) => a.model)).toEqual(expect.arrayContaining(['swift', 'spitfire']));
    // Unknown aircraft and enemy aircraft are not for players.
    expect(decodeGuestMessage('{"type":"choose","model":"pelican"}')).toEqual({ type: 'choose', model: 'kestrel' });
  });

  it('shows everyone the sky the host picked, also those who join late', () => {
    const internet = new FakeInternet(0.02, 0);
    const room = openHostRoom(internet);
    const early = joinAs(internet, 'early');
    internet.pass(1);
    expect(room.start(CAMPAIGN[0]!, 'night').definition.timeOfDay).toBe('night');
    const late = joinAs(internet, 'late');
    internet.pass(1);
    internet.pass(1);
    for (const { joined } of [early, late]) expect(joined.session?.definition.timeOfDay).toBe('night');
    // Campaign progress must still recognise the mission.
    expect(campaignIndex(early.joined.session!.definition)).toBe(0);
    room.start(CAMPAIGN[1]!);
    internet.pass(1);
    expect(early.joined.session?.definition.timeOfDay).toBe(CAMPAIGN[1]!.timeOfDay);
  });

  it('puts friends on the smaller team and lets the host decide about sides and computer pilots', () => {
    const internet = new FakeInternet(0.02, 0);
    const room = openHostRoom(internet);
    const guests = ['a', 'b', 'c'].map((id) => joinAs(internet, id));
    internet.pass(1);
    internet.pass(1);
    expect(room.pilots.map((p) => p.team)).toEqual(['gold', 'blue', 'gold', 'blue']);
    room.assignTeam('host', 'blue');
    room.assignTeam('a', 'gold');
    internet.pass(1);
    expect(guests[0]!.joined.teams).toEqual(['blue', 'gold', 'gold', 'blue']);
    expect(room.pilots.map((p) => p.team)).toEqual(['blue', 'gold', 'gold', 'blue']);
    const fly = () => {
      const session = room.start(TEAM_BATTLE);
      session.advance(TICK, NEUTRAL_INPUT);
      return session.frame().aircraft.map((a) => a.faction);
    };
    expect(fly()).toEqual(['blue', 'gold', 'gold', 'blue']);
    room.planBots({ gold: 0, blue: 2 });
    expect(fly()).toEqual(['blue', 'gold', 'gold', 'blue', 'blue', 'blue']);
  });

  it('knows who is ready, and asks again after every start', () => {
    const internet = new FakeInternet(0.02, 0);
    const room = openHostRoom(internet);
    const [a, b] = ['a', 'b'].map((id) => joinAs(internet, id));
    const settle = () => [1, 1].forEach((seconds) => internet.pass(seconds));
    settle();
    expect(room.waitingFor).toEqual(['a', 'b']);
    a!.room.setReady(true);
    b!.room.setReady(true);
    settle();
    expect(room.waitingFor).toEqual([]);
    b!.room.setReady(false);
    settle();
    expect(room.waitingFor).toEqual(['b']);
    room.start(TEAM_BATTLE);
    settle();
    expect(room.waitingFor).toEqual(['a', 'b']);
    expect(a!.room.ready).toBe(false);
  });

  it('takes everyone to the same city', () => {
    const internet = new FakeInternet(0.02, 0);
    const room = openHostRoom(internet);
    const { joined } = joinAs(internet, 'guest');
    internet.pass(1);
    for (const id of ['istanbul-patrol', 'warsaw-field', 'dogfight-istanbul']) {
      const { map } = room.start(findMission(id)!).definition;
      internet.pass(1);
      expect(joined.session?.definition).toMatchObject({ id, map });
    }
  });

  it('lets friends join a mission in progress, leave, and return to the lobby together', () => {
    const internet = new FakeInternet(0.02, 0);
    const room = openHostRoom(internet);
    const session = room.start(CAMPAIGN[0]!);
    const early = joinAs(internet, 'early');
    const late = joinAs(internet, 'late');
    const settle = () => {
      for (let i = 0; i < 30; i++) {
        internet.pass(TICK);
        session.advance(TICK, NEUTRAL_INPUT);
      }
    };
    settle();
    expect(session.frame().aircraft.map((a) => a.id)).toEqual(expect.arrayContaining(['host', 'early', 'late']));
    late.room.leave();
    settle();
    expect(session.frame().aircraft.map((a) => a.id)).not.toContain('late');
    expect(early.joined.roster).toEqual(['Host', 'early']);
    expect(early.joined.session).not.toBeNull();
    room.returnToLobby();
    internet.pass(1);
    expect(early.joined.session).toBeNull();
    // Friends must find the room after a long battle.
    expect(internet.refreshed).toBe(1);
  });

  it('is not confused by stragglers of the last battle', () => {
    const internet = new FakeInternet(0.02, 0);
    const room = openHostRoom(internet);
    const { joined } = joinAs(internet, 'ann');
    internet.pass(1);
    const play = (session: HostSession, seconds: number): void => {
      for (let t = 0; t < seconds; t += TICK) {
        internet.pass(TICK);
        session.advance(TICK, NEUTRAL_INPUT);
        joined.session?.advance(TICK, NEUTRAL_INPUT);
      }
    };
    play(room.start(DOGFIGHT) as HostSession, 6);
    const second = room.start(DOGFIGHT) as HostSession;
    play(second, 2);
    expect(joined.session!.link.delay).toBeLessThan(0.2);
    expect(joined.session!.frame().aircraft).toHaveLength(second.frame().aircraft.length);
  });

  it('lets the host switch rivalry for everybody, also during a battle', () => {
    const internet = new FakeInternet(0.02, 0);
    const room = openHostRoom(internet);
    room.setRivalry(true);
    const { room: friend, joined } = joinAs(internet, 'guest');
    internet.pass(1);
    internet.pass(1);
    expect(friend.rivalry).toBe(true);
    const session = room.start(TEAM_BATTLE);
    const play = () => {
      for (let i = 0; i < 40; i++) {
        session.advance(TICK, NEUTRAL_INPUT);
        internet.pass(TICK);
      }
      return joined.session!.frame().mission.rivalry;
    };
    expect(play()).toEqual({ bonus: 1, feuds: [], streaks: [], awards: [] });
    room.setRivalry(false);
    expect(play()).toBeNull();
    expect(friend.rivalry).toBe(false);
  });

  it('tells friends whether a closed room may come back', () => {
    const internet = new FakeInternet(0.02, 0);
    const room = openHostRoom(internet);
    const friends = Array.from({ length: MAX_PILOTS }, (_, i) => joinAs(internet, `friend-${i}`));
    internet.pass(1);
    internet.pass(1);
    expect(friends.at(-1)!.joined).toMatchObject({ closed: expect.stringContaining('full'), lost: false });
    expect(friends[0]!.joined.closed).toBe('');
    room.close();
    internet.pass(1);
    expect(friends[0]!.joined).toMatchObject({ closed: expect.stringContaining('lost'), lost: true });
  });
});

describe('flying together over a slow connection', () => {
  const fly = (seconds: number, pilot: (t: number) => ControlInput, definition = CAMPAIGN[0]!, watch: (t: number, host: HostSession, guest: GuestSession) => void = () => {}, loss = 0) => {
    // 80 ms each way with up to 40 ms jitter.
    const internet = new FakeInternet(0.08, 0.04, loss);
    const room = openHostRoom(internet);
    const { joined } = joinAs(internet, 'guest');
    internet.pass(1);
    const host = room.start(definition);
    let largestJump = 0;
    let previous: { x: number; y: number; z: number } | null = null;
    const guestEvents: GameEvent[] = [];
    const hostEvents: GameEvent[] = [];
    for (let t = 0; t < seconds; t += TICK) {
      internet.pass(TICK);
      host.advance(TICK, { ...NEUTRAL_INPUT, steerX: 0.2 });
      hostEvents.push(...host.drainEvents());
      const guest = joined.session;
      if (!guest) continue;
      guest.advance(TICK, pilot(t));
      watch(t, host, guest);
      guestEvents.push(...guest.drainEvents());
      const own = guest.frame().own?.aircraft;
      if (own && previous && t > 1.5) largestJump = Math.max(largestJump, distance(previous, own.position));
      previous = own?.position ?? null;
    }
    return { host, guest: joined.session!, largestJump, guestEvents, hostEvents };
  };

  const weave = (t: number): ControlInput => ({
    ...NEUTRAL_INPUT,
    steerX: Math.sin(t * 1.7),
    steerY: 0.15 + Math.sin(t) * 0.2,
    boost: t > 4 && t < 6,
  });

  it('shows the guest their own aircraft smoothly and close to where the host has it', () => {
    const { host, guest, largestJump } = fly(12, weave);
    // At 140 m/s one step is 2.3 m. Anything much larger would be visible as a stutter.
    expect(largestJump).toBeLessThan(3.2);
    const shown = guest.frame().own!.aircraft;
    const actual = host.frame().aircraft.find((a) => a.id === 'guest')!;
    // The guest is ahead by one trip through the network, not more.
    expect(distance(shown.position, actual.position)).toBeLessThan(35);
  });

  it('keeps everybody moving when packets get lost', () => {
    const before = new Map<string, Vec3>();
    let frozen = 0;
    let shown = 0;
    const { largestJump, host, guest } = fly(
      20,
      weave,
      DOGFIGHT,
      (t, _host, session) => {
        for (const { id, alive, position, speed } of session.frame().aircraft) {
          const last = before.get(id);
          before.set(id, position);
          if (!last || !alive || t < 3 || id === 'guest') continue;
          shown += 1;
          if (distance(last, position) < speed * TICK * 0.2) frozen += 1;
        }
      },
      0.05,
    );
    expect(shown).toBeGreaterThan(500);
    expect(frozen / shown).toBeLessThan(0.005);
    expect(largestJump).toBeLessThan(4);
    // What counts arrives all the same.
    expect(guest.frame().mission.pilots).toHaveLength(host.frame().mission.pilots.length);
  });

  it('stops a guest at the mountain, although the host says so only later', () => {
    let deepest = 0;
    const { hostEvents } = fly(40, () => ({ ...NEUTRAL_INPUT, steerY: 0 }), findMission('dogfight-kackar')!, (_t, _host, guest) => {
      const own = guest.frame().own?.aircraft;
      const terrain = terrainOf('kackar');
      if (own?.alive) deepest = Math.max(deepest, terrain.surfaceAt(own.position.x, own.position.z) - own.position.y);
    });
    expect(hostEvents.some((e) => e.type === 'aircraftDestroyed' && e.id === 'guest')).toBe(true);
    expect(deepest).toBeLessThan(12);
  });

  it('shows the same aircraft, mission and score on both sides', () => {
    const { host, guest } = fly(8, weave);
    const hostFrame = host.frame();
    const guestFrame = guest.frame();
    expect(guestFrame.aircraft.map((a) => a.id).sort()).toEqual(hostFrame.aircraft.map((a) => a.id).sort());
    expect(guestFrame.mission.label).toBe(hostFrame.mission.label);
    expect(guestFrame.mission.pilots.map((p) => p.callsign)).toEqual(['Host', 'guest']);
    for (const aircraft of guestFrame.aircraft) {
      const actual = hostFrame.aircraft.find((a) => a.id === aircraft.id)!;
      expect(distance(aircraft.position, actual.position)).toBeLessThan(40);
    }
  });

  it('counts what the guest shoots on the host', () => {
    // Long enough to leave the runway, where the ammunition is topped up all the time.
    const seconds = 14;
    const { guest, hostEvents, guestEvents } = fly(seconds, () => ({ ...NEUTRAL_INPUT, fire: true, bomb: true }));
    expect(hostEvents.filter((e) => e.type === 'gunFired' && e.by === 'guest').length).toBeGreaterThan(150);
    // Fired once locally, not a second time when the host reports it.
    const ownShots = guestEvents.filter((e) => e.type === 'gunFired' && e.by === 'guest').length;
    expect(ownShots).toBeLessThan(seconds * 14 + 2);
    expect(guest.frame().own!.ammo).toBeLessThan(540);
    expect(guestEvents.some((e) => e.type === 'rocketExploded')).toBe(true);
  });

  it('shows a guest the teams and their score', () => {
    const { guest } = fly(2, () => NEUTRAL_INPUT, TEAM_BATTLE);
    const { aircraft, own, mission } = guest.frame();
    expect(own!.aircraft.faction).toBe('blue');
    expect(aircraft.filter((a) => a.faction === 'gold')).toHaveLength(2);
    expect(aircraft.filter((a) => a.faction === 'blue')).toHaveLength(2);
    expect(mission.teams).toEqual([{ team: 'gold', points: 0 }, { team: 'blue', points: 0 }]);
  });

  it('warns a guest of a rocket, and their smoke shakes it off', () => {
    const attack = (smoke: boolean) => {
      let fired = false;
      let warned = false;
      const { guest, guestEvents } = fly(
        9,
        (t) => ({ ...NEUTRAL_INPUT, smoke: smoke && t > 3.6 }),
        TEAM_BATTLE,
        (t, host, guest) => {
          const { simulation } = host as unknown as { simulation: GameSimulation };
          const target = simulation.world.findAircraft('guest')!;
          if (t > 3 && !fired) {
            fired = true;
            const behind = forwardOf(target.flight.attitude);
            simulation.projectiles.addRocket('host', 'gold', addScaled(target.position, behind, -500), scale(behind, 130), AIRCRAFT_SPECS.f16.rocket!, 'guest');
          }
          warned ||= guest.frame().own?.threat != null;
        },
      );
      const hit = guestEvents.some((e) => e.type === 'rocketExploded' && e.surface === 'aircraft');
      return { warned, hit, smokeLeft: guest.frame().own!.smoke };
    };
    expect(attack(false)).toMatchObject({ warned: true, hit: true });
    expect(attack(true)).toMatchObject({ warned: true, hit: false, smokeLeft: 1 });
  });

  it('puts friends on different sides in a dogfight', () => {
    const { guest } = fly(2, () => NEUTRAL_INPUT, DOGFIGHT);
    const factions = guest.frame().aircraft.map((a) => a.faction);
    expect(new Set(factions).size).toBe(2);
  });
});

describe('friends in one battle', () => {
  const SHORT = { ...STANDARD_RULES, minutes: 3, points: null };

  const battle = (rules: BattleRules = STANDARD_RULES, mission = DOGFIGHT) => {
    const internet = new FakeInternet(0.04, 0);
    const room = openHostRoom(internet);
    const { room: guestRoom, joined } = joinAs(internet, 'ann');
    internet.pass(0.2);
    const session = room.start(withRules(mission, rules), 'noon') as HostSession;
    internet.pass(0.2);
    const fly = (seconds: number): void => {
      for (let i = 0; i < seconds / TICK; i++) {
        session.advance(TICK, NEUTRAL_INPUT);
        joined.session!.advance(TICK, NEUTRAL_INPUT);
        internet.pass(TICK);
      }
    };
    const simulation = (session as unknown as { simulation: GameSimulation }).simulation;
    const world = (simulation as unknown as { world: WorldManager }).world;
    return { internet, room, guestRoom, joined, session, fly, world, simulation };
  };

  it('lasts as long as the host wants, for everybody', () => {
    const { joined, session, fly } = battle(SHORT);
    fly(3);
    expect(session.frame().mission.note).toMatch(/^2:5\d left$/);
    expect(joined.session!.frame().mission.note).toMatch(/^2:5\d left$/);
    expect(joined.session!.frame().mission.label).toBe('Most points when the time is up wins');
    expect(withRules(DOGFIGHT, SHORT).briefing).toContain('after 3 minutes');
    expect(withRules(CAMPAIGN[0]!, SHORT)).toBe(CAMPAIGN[0]);
  });

  it('gives a guest the next aircraft of a tournament in the middle of the fight, by the rules of the host', () => {
    const { joined, guestRoom, fly, world, simulation } = battle({ ...STANDARD_RULES, killsEach: 2, order: ['kestrel', 'f16', 'kaan'], leftOut: ['swift', 'heron'] }, TOURNAMENT);
    guestRoom.chooseAircraft('heron');
    fly(1);
    const seen = () => joined.session!.frame();
    expect(seen().own!.aircraft.model).toBe('kestrel');
    expect(seen().mission.ladder).toEqual({ killsEach: 2, models: ['kestrel', 'f16', 'kaan', 'spitfire', 'bf109'] });
    const { id } = [...world.aircraft].find((a) => a.id !== 'ann')!;
    for (let i = 0; i < 2; i++) simulation.mission.observe({ type: 'aircraftDestroyed', id, by: 'ann', position: { x: 0, y: 0, z: 0 } });
    fly(0.5);
    expect(world.findAircraft('ann')!.spec.model).toBe('f16');
    expect(seen().own!.aircraft.model).toBe('f16');
    expect(seen().aircraft.find((a) => a.id === 'ann')!.model).toBe('f16');
  });

  it('gives a guest another aircraft with the next launch, not in the middle of the fight', () => {
    const { joined, guestRoom, session, fly, world } = battle();
    fly(0.5);
    const ann = world.findAircraft('ann')!;
    ann.relaunch({ ...ann.flight, position: { x: 2500, y: 900, z: 2500 } }, 0.4);
    guestRoom.chooseAircraft('spitfire');
    fly(1);
    expect(world.findAircraft('ann')!.spec.model).toBe('kestrel');
    // Into the sea.
    ann.relaunch({ ...ann.flight, position: { x: 2500, y: 0, z: 2500 }, attitude: { yaw: 0, pitch: -1, bank: 0 } }, 0.4);
    fly(12);
    expect(world.findAircraft('ann')!.spec.model).toBe('spitfire');
    expect(world.findAircraft('ann')!.loadout.health).toBe(world.findAircraft('ann')!.spec.maxHealth);
    expect(joined.session!.frame().own!.aircraft.model).toBe('spitfire');
    expect(session.frame().aircraft.find(({ id }) => id === 'ann')!.model).toBe('spitfire');
  });

  it('repairs and rearms a guest for a kill, unless the host has switched that off', () => {
    const healthAfterKill = (rewards: boolean) => {
      const { joined, fly, world, simulation } = battle({ ...STANDARD_RULES, rewards });
      fly(0.5);
      const ann = world.findAircraft('ann')!;
      ann.relaunch({ ...ann.flight, position: { x: 2500, y: 900, z: 2500 } }, 0.4);
      const { damage } = simulation as unknown as { damage: { damageAircraft: (...args: unknown[]) => void } };
      const { id } = [...world.aircraft].find((a) => a.id !== 'ann')!;
      damage.damageAircraft(world.findAircraft(id)!, Infinity, 'ann', ann.faction);
      fly(0.5);
      const news = joined.session!.drainEvents().filter(({ type }) => type === 'killRewarded');
      return { health: joined.session!.frame().own!.aircraft.health, news };
    };
    const rewarded = healthAfterKill(true);
    expect(rewarded.health).toBeCloseTo(0.65, 2);
    expect(rewarded.news).toEqual([{ type: 'killRewarded', id: 'ann', hull: 25, rounds: 0, rockets: 0, smoke: 0, streak: null }]);
    expect(healthAfterKill(false)).toMatchObject({ health: 0.4, news: [] });
  });

  it('changes the aircraft at once over the runway, and the damage stays', () => {
    const { joined, room, guestRoom, fly, world } = battle();
    fly(0.5);
    ['host', 'ann'].forEach((id, i) => {
      const aircraft = world.findAircraft(id)!;
      const over = { ...world.runway, x: world.runway.x + i * 150, y: world.runway.y + 110 };
      aircraft.relaunch({ ...aircraft.flight, position: over }, 0.3);
    });
    room.chooseAircraft('heron');
    guestRoom.chooseAircraft('f16');
    fly(0.4);
    expect(world.findAircraft('host')!.spec.model).toBe('heron');
    const jet = world.findAircraft('ann')!;
    expect(jet.spec.model).toBe('f16');
    expect(jet.loadout.health / jet.spec.maxHealth).toBeLessThan(0.5);
    expect(joined.session!.frame().own!.aircraft.model).toBe('f16');
    expect(joined.session!.frame().aircraft.find(({ id }) => id === 'host')!.model).toBe('heron');
  });

  it('tells everybody who is talking and whom to call', () => {
    const { internet, room, guestRoom } = battle();
    const heard: (readonly string[])[] = [];
    const seen: (readonly string[])[] = [];
    room.onTalking = (ids) => heard.push(ids);
    guestRoom.onTalking = (ids) => seen.push(ids);
    expect((room.voice as FakeVoice).members).toEqual(['ann']);
    expect((guestRoom.voice as FakeVoice).members).toEqual(['host']);
    guestRoom.talk(true);
    expect(seen.at(-1)).toEqual(['ann']);
    expect((guestRoom.voice as FakeVoice).talking).toBe(true);
    internet.pass(0.1);
    expect(heard.at(-1)).toEqual(['ann']);
    room.talk(true);
    internet.pass(0.1);
    expect([...seen.at(-1)!].sort()).toEqual(['ann', 'host']);
    // With an open microphone only the sign for the others goes on and off.
    guestRoom.showTalking(false);
    expect((guestRoom.voice as FakeVoice).talking).toBe(true);
    internet.pass(0.1);
    expect(heard.at(-1)).toEqual(['host']);
    guestRoom.showTalking(true);
    internet.pass(0.1);
    // Somebody who drops out while talking does not stay in the list.
    guestRoom.leave();
    internet.pass(0.1);
    expect(heard.at(-1)).toEqual(['host']);
    expect((room.voice as FakeVoice).members).toEqual([]);
  });
});
