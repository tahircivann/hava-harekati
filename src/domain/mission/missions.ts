import { AIRCRAFT_SPECS, PLAYER_MODELS, type PlayerModel } from '../aircraft/AircraftSpec';
import { GUARD } from '../shared/Faction';
import { vec3, type Vec3 } from '../shared/math';
import type { MapId } from '../world/maps/WorldMap';
import { inOrder, lineUp, topOf, type Ladder } from './ladder';
import type { MissionDefinition, Objective, SquadronOrder, TimeOfDay } from './MissionDefinition';

const circuit = (x: number, z: number, radius: number, height: number): Vec3[] =>
  [0, 1, 2, 3].map((i) => {
    const angle = (i * Math.PI) / 2;
    return vec3(x + Math.cos(angle) * radius, height, z + Math.sin(angle) * radius);
  });

const overMiddleRock = circuit(-150, 250, 480, 330);
const overGannet = circuit(1750, -1650, 900, 520);
const overHarbour = circuit(1700, -100, 600, 380);
const towardsHome = [vec3(-1500, 300, 1400), ...circuit(-1500, 1400, 700, 300)];

const escort = (
  group: string,
  count: number,
  start: Vec3,
  skill: SquadronOrder['skill'],
  route: readonly Vec3[] = towardsHome,
): SquadronOrder => ({
  group,
  model: 'shrike',
  count,
  extraPerPilot: 1,
  skill,
  start,
  route,
});

const bombers = (count: number, start: Vec3): SquadronOrder => ({
  group: 'bombers',
  model: 'pelican',
  count,
  extraPerPilot: 1,
  skill: 'regular',
  start,
  route: [],
  strikeGroup: 'hangars',
});

export const CAMPAIGN: readonly MissionDefinition[] = [
  {
    id: 'morning-patrol',
    title: 'Morning Patrol',
    briefing:
      'Two raider scouts are circling Middle Rock and counting our aircraft. Shoot them down before they report back. Expect company.',
    map: 'bay',
    timeOfDay: 'dawn',
    mode: 'coop',
    spares: 3,
    raiderSites: [],
    garrison: [],
    objectives: [
      {
        kind: 'eliminate',
        label: 'Shoot down the scouts over Middle Rock',
        group: 'scouts',
        squadrons: [
          {
            group: 'scouts',
            model: 'shrike',
            count: 2,
            extraPerPilot: 1,
            skill: 'rookie',
            start: vec3(330, 330, 250),
            route: overMiddleRock,
          },
        ],
      },
      {
        kind: 'eliminate',
        label: 'Turn back the second flight',
        group: 'second-flight',
        squadrons: [escort('second-flight', 3, vec3(1500, 420, -1300), 'rookie')],
      },
      { kind: 'returnToBase', label: 'Return to base: fly low over the runway' },
    ],
  },
  {
    id: 'dry-tanks',
    title: 'Dry Tanks',
    briefing:
      'The raiders keep their fuel in four depots around Gannet Island. Destroy all of them with your rockets. The flak is worst when you come in high and slow.',
    map: 'bay',
    timeOfDay: 'noon',
    mode: 'coop',
    spares: 3,
    raiderSites: ['fuel', 'flak'],
    garrison: [
      {
        group: 'guards',
        model: 'shrike',
        count: 2,
        extraPerPilot: 1,
        skill: 'rookie',
        start: vec3(2650, 520, -1650),
        route: overGannet,
      },
    ],
    objectives: [
      { kind: 'destroy', label: 'Destroy the fuel depots on Gannet Island', group: 'fuel' },
      {
        kind: 'eliminate',
        label: 'Shake off the pursuit',
        group: 'pursuit',
        squadrons: [escort('pursuit', 2, vec3(2600, 480, -2400), 'regular')],
      },
      { kind: 'returnToBase', label: 'Return to base: fly low over the runway' },
    ],
  },
  {
    id: 'hold-the-strip',
    title: 'Hold the Strip',
    briefing:
      'Pelican bombers are on their way to our hangars, in three waves with escort. If all three hangars burn, the squadron is finished.',
    map: 'bay',
    timeOfDay: 'noon',
    mode: 'coop',
    spares: 3,
    raiderSites: [],
    garrison: [
      {
        group: 'wingmen',
        model: 'kestrel',
        count: 1,
        extraPerPilot: 0,
        skill: 'rookie',
        start: vec3(-1300, 260, 1250),
        route: towardsHome,
        faction: GUARD,
      },
    ],
    objectives: [
      {
        kind: 'defend',
        label: 'Stop the bombers before they reach the hangars',
        protect: 'hangars',
        minimumStanding: 1,
        group: 'bombers',
        waves: [
          { delay: 2, squadrons: [bombers(2, vec3(700, 330, -700))] },
          {
            delay: 55,
            squadrons: [
              bombers(2, vec3(-1200, 330, -1900)),
              escort('escort', 2, vec3(-1050, 390, -2000), 'rookie'),
            ],
          },
          {
            delay: 60,
            squadrons: [
              bombers(3, vec3(1400, 330, 900)),
              escort('escort', 2, vec3(1550, 400, 800), 'regular'),
            ],
          },
        ],
      },
      { kind: 'returnToBase', label: 'Return to base: fly low over the runway' },
    ],
  },
  {
    id: 'blind-the-harbour',
    title: 'Blind the Harbour',
    briefing:
      'Three supply ships are at anchor south of Gannet Island. Their flak is guided by one radar on the shore. Take out the radar first, then sink the ships.',
    map: 'bay',
    timeOfDay: 'dusk',
    mode: 'coop',
    spares: 3,
    raiderSites: ['radar', 'flak', 'ships'],
    garrison: [
      {
        group: 'guards',
        model: 'shrike',
        count: 2,
        extraPerPilot: 1,
        skill: 'regular',
        start: vec3(2300, 400, -100),
        route: overHarbour,
      },
    ],
    objectives: [
      { kind: 'destroy', label: 'Destroy the radar station', group: 'radar' },
      { kind: 'destroy', label: 'Sink the supply ships', group: 'ships' },
      {
        kind: 'eliminate',
        label: 'Defeat the raider aces',
        group: 'aces',
        squadrons: [escort('aces', 2, vec3(2500, 520, -900), 'veteran')],
      },
      { kind: 'returnToBase', label: 'Return to base: fly low over the runway' },
    ],
  },
];

/** Raiders over a real city. The fighting is about the airfield, never about the city itself. */
const overBosphorus = circuit(350, -350, 850, 400);
const overVistula = circuit(950, -250, 800, 400);

const CITY_MISSIONS: readonly MissionDefinition[] = [
  {
    id: 'istanbul-patrol',
    title: 'Over the Bosphorus',
    briefing:
      'Raider scouts are circling over the strait between Dolmabahçe and the bridge. Chase them away. The bridge deck is 62 metres up, if you dare.',
    map: 'istanbul',
    timeOfDay: 'noon',
    mode: 'coop',
    spares: 3,
    raiderSites: [],
    garrison: [],
    objectives: [
      {
        kind: 'eliminate',
        label: 'Shoot down the scouts over the Bosphorus',
        group: 'scouts',
        squadrons: [
          { group: 'scouts', model: 'shrike', count: 2, extraPerPilot: 1, skill: 'rookie', start: vec3(1200, 400, -350), route: overBosphorus },
        ],
      },
      {
        kind: 'eliminate',
        label: 'Turn back the flight from the Marmara',
        group: 'second-flight',
        squadrons: [escort('second-flight', 3, vec3(-900, 420, 3500), 'rookie', circuit(700, 1500, 700, 380))],
      },
      { kind: 'returnToBase', label: 'Return to base: fly low over the runway' },
    ],
  },
  {
    id: 'istanbul-night',
    title: 'Night Over Üsküdar',
    briefing:
      'Pelican bombers come over the water in the dark, in three waves. They want the hangars of our airfield in Üsküdar. Keep at least one standing.',
    map: 'istanbul',
    timeOfDay: 'night',
    mode: 'coop',
    spares: 3,
    raiderSites: [],
    garrison: [],
    objectives: [
      {
        kind: 'defend',
        label: 'Stop the bombers before they reach the hangars',
        protect: 'hangars',
        minimumStanding: 1,
        group: 'bombers',
        waves: [
          { delay: 2, squadrons: [bombers(2, vec3(-700, 380, -300))] },
          {
            delay: 55,
            squadrons: [
              bombers(2, vec3(-1000, 340, 3500)),
              escort('escort', 2, vec3(-900, 420, 3650), 'rookie', circuit(1300, 1600, 700, 380)),
            ],
          },
          {
            delay: 60,
            squadrons: [
              bombers(3, vec3(700, 380, -1100)),
              escort('escort', 2, vec3(600, 460, -1250), 'regular', circuit(1300, 1600, 700, 380)),
            ],
          },
        ],
      },
      { kind: 'returnToBase', label: 'Return to base: fly low over the runway' },
    ],
  },
  {
    id: 'warsaw-patrol',
    title: 'Vistula Patrol',
    briefing:
      'Raider scouts are following the Vistula through Warsaw. Shoot them down over the river, and mind the towers in the centre.',
    map: 'warsaw',
    timeOfDay: 'dawn',
    mode: 'coop',
    spares: 3,
    raiderSites: [],
    garrison: [],
    objectives: [
      {
        kind: 'eliminate',
        label: 'Shoot down the scouts over the Vistula',
        group: 'scouts',
        squadrons: [
          { group: 'scouts', model: 'shrike', count: 2, extraPerPilot: 1, skill: 'rookie', start: vec3(1750, 400, -250), route: overVistula },
        ],
      },
      {
        kind: 'eliminate',
        label: 'Turn back the flight from the east',
        group: 'second-flight',
        squadrons: [escort('second-flight', 3, vec3(3300, 420, 1500), 'rookie', circuit(300, 1900, 700, 380))],
      },
      { kind: 'returnToBase', label: 'Return to base: fly low over the runway' },
    ],
  },
  {
    id: 'warsaw-field',
    title: 'Hold Mokotów Field',
    briefing:
      'Three waves of Pelican bombers are heading for the hangars on our airfield in Mokotów. Meet them over the river and keep at least one hangar standing.',
    map: 'warsaw',
    timeOfDay: 'dusk',
    mode: 'coop',
    spares: 3,
    raiderSites: [],
    garrison: [],
    objectives: [
      {
        kind: 'defend',
        label: 'Stop the bombers before they reach the hangars',
        protect: 'hangars',
        minimumStanding: 1,
        group: 'bombers',
        waves: [
          { delay: 2, squadrons: [bombers(2, vec3(1750, 340, 1200))] },
          {
            delay: 55,
            squadrons: [
              bombers(2, vec3(2050, 340, 2900)),
              escort('escort', 2, vec3(2200, 420, 2800), 'rookie', circuit(-600, 2300, 700, 380)),
            ],
          },
          {
            delay: 60,
            squadrons: [
              bombers(3, vec3(1300, 380, 300)),
              escort('escort', 2, vec3(1450, 460, 200), 'regular', circuit(-600, 2300, 700, 380)),
            ],
          },
        ],
      },
      { kind: 'returnToBase', label: 'Return to base: fly low over the runway' },
    ],
  },
];

/** How long a battle between players goes on. */
export interface BattleRules {
  readonly minutes: number;
  /** Null: only the time counts. */
  readonly points: number | null;
  /** Only for tournaments: kills with every aircraft. */
  readonly killsEach: number;
  /** Only for tournaments: one aircraft after the other. Those that are missing come last. */
  readonly order: readonly PlayerModel[];
  /** Only for tournaments: aircraft that nobody flies. This way new aircraft take part by themselves. */
  readonly leftOut: readonly PlayerModel[];
  /** Every kill repairs and rearms the pilot. */
  readonly rewards: boolean;
}
export const STANDARD_RULES: BattleRules = { minutes: 8, points: 10, killsEach: 5, order: PLAYER_MODELS, leftOut: [], rewards: true };

const endOf = (winner: string, better: string, { minutes, points }: BattleRules): string =>
  points === null ? `Whoever has the most points after ${minutes} minutes wins.` : `The first ${winner} with ${points} points wins, or ${better} after ${minutes} minutes.`;

const duel = (first: string, { minutes, points }: BattleRules): Objective => ({
  kind: 'duel',
  label: points === null ? 'Most points when the time is up wins' : `${first} to ${points} points wins`,
  points: points ?? Infinity,
  seconds: minutes * 60,
});

const SCORING = 'A kill scores 1 point, and crashing on your own costs 1. Repair and rearm low over the runway.';
const rewardOf = ({ rewards }: BattleRules): string => (rewards ? ' A kill also repairs and rearms you a little, and every third in one life completely.' : '');

const createDogfight = (map: MapId, id: string, place: string, rules = STANDARD_RULES): MissionDefinition => ({
  id,
  title: 'Dogfight',
  briefing: `Everyone for themselves over ${place}. ${endOf('pilot', 'the best', rules)} ${SCORING}${rewardOf(rules)} Alone you fight three computer pilots.`,
  map,
  timeOfDay: skyOver(map, 'dusk'),
  mode: 'versus',
  spares: null,
  raiderSites: [],
  garrison: [],
  objectives: [duel('First', rules)],
  rewards: rules.rewards,
  rivals: [
    { callsign: 'Poyraz', model: 'kestrel', skill: 'regular' },
    { callsign: 'Lodos', model: 'swift', skill: 'rookie' },
    { callsign: 'Karayel', model: 'heron', skill: 'regular' },
  ],
});

/** Hot-air balloons fly at sunrise. */
const skyOver = (map: MapId, usual: TimeOfDay): TimeOfDay => (map === 'kapadokya' ? 'dawn' : usual);

const PLACES: readonly (readonly [map: MapId, suffix: string, place: string])[] = [
  ['bay', '', 'the bay'],
  ['istanbul', '-istanbul', 'the Bosphorus'],
  ['warsaw', '-warsaw', 'the Vistula'],
  ['kackar', '-kackar', 'the Kaçkar mountains, where valleys and gorges give cover from homing rockets'],
  ['kapadokya', '-kapadokya', 'Cappadocia, where fairy chimneys and hot-air balloons stand in everybody’s way'],
];

export const TOURNAMENT_NAME = 'Kartal Turnuvası';

const createTournament = (map: MapId, id: string, place: string, rules = STANDARD_RULES): MissionDefinition => {
  const { killsEach } = rules;
  const ladder: Ladder = { models: lineUp(rules.order, rules.leftOut), killsEach };
  const kills = countOf(killsEach);
  const alone = ladder.models.length === 1;
  const first = AIRCRAFT_SPECS[ladder.models[0]!].name;
  const last = AIRCRAFT_SPECS[ladder.models.at(-1)!].name;
  return {
    ...createDogfight(map, id, place, rules),
    title: TOURNAMENT_NAME,
    briefing: `${
      alone
        ? `The same aircraft for everybody over ${place}. Everybody flies the ${first}. Whoever first gets ${kills} wins. Crashing on your own costs one kill.`
        : `Master ${ladder.models.length === PLAYER_MODELS.length ? 'every aircraft' : 'the chosen aircraft'} over ${place}. Everybody starts in the ${first}. After ${kills} you change to the next aircraft in the middle of the fight, as good as new. Whoever first gets ${kills} in the last one, the ${last}, wins. Crashing on your own costs one kill, but never an aircraft.`
    }${rewardOf(rules)} There is no time limit. Alone you fight three computer pilots.`,
    objectives: [{ kind: 'duel', label: alone ? `First with ${kills} wins` : `${kills} with every aircraft`, points: topOf(ladder), seconds: Infinity }],
    ladder,
  };
};

const countOf = (kills: number): string => (kills === 1 ? '1 kill' : `${kills} kills`);

const createTeamBattle = (map: MapId, id: string, place: string, rules = STANDARD_RULES): MissionDefinition => ({
  id,
  title: 'Team battle',
  briefing: `Gold against Blue over ${place}. ${endOf('team', 'the better one', rules)} You cannot hurt your own team. ${SCORING}${rewardOf(rules)} Computer pilots fill the teams.`,
  map,
  timeOfDay: skyOver(map, 'noon'),
  mode: 'teams',
  spares: null,
  raiderSites: [],
  garrison: [],
  objectives: [duel('First team', rules)],
  rewards: rules.rewards,
  rivals: [
    { callsign: 'Poyraz', model: 'kestrel', skill: 'regular' },
    { callsign: 'Lodos', model: 'f16', skill: 'regular' },
    { callsign: 'Karayel', model: 'heron', skill: 'regular' },
    { callsign: 'Meltem', model: 'bf109', skill: 'rookie' },
    { callsign: 'Bora', model: 'kaan', skill: 'rookie' },
    { callsign: 'Samyeli', model: 'spitfire', skill: 'regular' },
    { callsign: 'Tayfun', model: 'heron', skill: 'rookie' },
  ],
});

const battlesBy = (rules?: BattleRules): MissionDefinition[] => [
  ...PLACES.map(([map, suffix, place]) => createDogfight(map, `dogfight${suffix}`, place, rules)),
  ...PLACES.map(([map, suffix, place]) => createTeamBattle(map, `teams${suffix}`, place, rules)),
  ...PLACES.map(([map, suffix, place]) => createTournament(map, `tournament${suffix}`, place, rules)),
];
const BATTLES: readonly MissionDefinition[] = battlesBy();
export const DOGFIGHT = BATTLES[0]!;
export const TEAM_BATTLE = BATTLES[PLACES.length]!;
export const TOURNAMENT = BATTLES[PLACES.length * 2]!;

/** Null for missions against raiders. */
export const rulesOf = ({ objectives, ladder, rewards = false }: MissionDefinition): BattleRules | null => {
  if (ladder) return { ...STANDARD_RULES, killsEach: ladder.killsEach, order: inOrder(ladder.models), leftOut: PLAYER_MODELS.filter((model) => !ladder.models.includes(model)), rewards };
  const [first] = objectives;
  return first?.kind === 'duel' ? { ...STANDARD_RULES, minutes: first.seconds / 60, points: Number.isFinite(first.points) ? first.points : null, rewards } : null;
};

/** The same battle with another length. Missions against raiders have none and stay as they are. */
export const withRules = (mission: MissionDefinition, rules: BattleRules): MissionDefinition =>
  battlesBy(rules).find(({ id }) => id === mission.id) ?? mission;

export const DEMO_ID = 'demo';

export const ALL_MISSIONS: readonly MissionDefinition[] = [...CAMPAIGN, ...CITY_MISSIONS, ...BATTLES];

export const missionsOn = (map: MapId): MissionDefinition[] => ALL_MISSIONS.filter((mission) => mission.map === map);

/** What follows on the same map after this mission has been won. */
export const nextMission = (mission: MissionDefinition): MissionDefinition | undefined => {
  const series = missionsOn(mission.map).filter(({ mode }) => mode === 'coop');
  const index = series.findIndex(({ id }) => id === mission.id);
  return index < 0 ? undefined : series[index + 1];
};

/** Middle of the demo battle on every map, over open water and away from towers. */
const DEMO_CENTRE: Readonly<Record<MapId, Vec3>> = {
  bay: vec3(-150, 330, 250),
  istanbul: vec3(250, 330, -50),
  warsaw: vec3(800, 330, -300),
  kackar: vec3(60, 420, 20),
  kapadokya: vec3(0, 400, -60),
};

/** AI pilots in a fight behind the menu, for a first look at the place before the flight. Never ends by itself. */
export const createDemo = (model: PlayerModel, map: MapId): MissionDefinition => {
  const { x, y, z } = DEMO_CENTRE[map];
  const route = circuit(x, z, 480, y);
  return {
    id: DEMO_ID,
    title: 'Demo',
    briefing: '',
    map,
    timeOfDay: 'dawn',
    mode: 'coop',
    spares: null,
    raiderSites: [],
    garrison: [
      { group: 'guard', model, count: 3, extraPerPilot: 0, skill: 'regular', start: vec3(x - 850, y - 60, z + 750), route, faction: GUARD },
      escort('raiders', 3, vec3(x + 550, y - 30, z - 350), 'regular', route),
    ],
    objectives: [{ kind: 'duel', label: '', points: Number.MAX_SAFE_INTEGER, seconds: Infinity }],
  };
};

export const findMission = (id: string): MissionDefinition | undefined =>
  ALL_MISSIONS.find((mission) => mission.id === id);

/** Place in the campaign, or -1. By id, because a room may fly a mission at another time of day. */
export const campaignIndex = (mission: MissionDefinition): number => CAMPAIGN.findIndex(({ id }) => id === mission.id);
