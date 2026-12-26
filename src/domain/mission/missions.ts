import type { PlayerModel } from '../aircraft/AircraftSpec';
import { GUARD } from '../shared/Faction';
import { vec3, type Vec3 } from '../shared/math';
import type { MissionDefinition, SquadronOrder } from './MissionDefinition';

const circuit = (x: number, z: number, radius: number, height: number): Vec3[] =>
  [0, 1, 2, 3].map((i) => {
    const angle = (i * Math.PI) / 2;
    return vec3(x + Math.cos(angle) * radius, height, z + Math.sin(angle) * radius);
  });

const overMiddleRock = circuit(-150, 250, 480, 330);
const overGannet = circuit(1750, -1650, 900, 520);
const overHarbour = circuit(1700, -100, 600, 380);
const towardsHome = [vec3(-1500, 300, 1400), ...circuit(-1500, 1400, 700, 300)];

const escort = (group: string, count: number, start: Vec3, skill: SquadronOrder['skill']): SquadronOrder => ({
  group,
  model: 'shrike',
  count,
  extraPerPilot: 1,
  skill,
  start,
  route: towardsHome,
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
      'The raiders keep their fuel in four depots around Gannet Island. Bomb all of them. The flak is worst when you come in high and slow.',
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
      { kind: 'destroy', label: 'Bomb the fuel depots on Gannet Island', group: 'fuel' },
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

export const DOGFIGHT: MissionDefinition = {
  id: 'dogfight',
  title: 'Dogfight',
  briefing: 'Everyone for themselves over the bay. The first pilot to score ten kills wins. Rearm low over the runway.',
  timeOfDay: 'dusk',
  mode: 'versus',
  spares: null,
  raiderSites: [],
  garrison: [],
  objectives: [{ kind: 'duel', label: 'First to ten kills wins', kills: 10 }],
};

export const DEMO_ID = 'demo';

const ALL_MISSIONS: readonly MissionDefinition[] = [...CAMPAIGN, DOGFIGHT];

/** AI pilots fighting each other behind the main menu. Never ends by itself. */
export const createDemo = (model: PlayerModel): MissionDefinition => ({
  id: DEMO_ID,
  title: 'Demo',
  briefing: '',
  timeOfDay: 'dawn',
  mode: 'coop',
  spares: null,
  raiderSites: [],
  garrison: [
    {
      group: 'guard',
      model,
      count: 3,
      extraPerPilot: 0,
      skill: 'regular',
      start: vec3(-1000, 230, 1000),
      route: overMiddleRock,
      faction: GUARD,
    },
    escort('raiders', 3, vec3(400, 300, -100), 'regular'),
  ],
  objectives: [{ kind: 'duel', label: '', kills: Number.MAX_SAFE_INTEGER }],
});

export const findMission = (id: string): MissionDefinition | undefined =>
  ALL_MISSIONS.find((mission) => mission.id === id);

/** Place in the campaign, or -1. By id, because a room may fly a mission at another time of day. */
export const campaignIndex = (mission: MissionDefinition): number => CAMPAIGN.findIndex(({ id }) => id === mission.id);
