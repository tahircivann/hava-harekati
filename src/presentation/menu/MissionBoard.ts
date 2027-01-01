import type { MissionDefinition, TimeOfDay } from '../../domain/mission/MissionDefinition';
import { CAMPAIGN, missionsOn } from '../../domain/mission/missions';
import { WORLD_MAPS } from '../../domain/world/maps';
import { MAP_IDS, MAP_SIZE, type Site } from '../../domain/world/maps/WorldMap';
import { h } from '../dom';
import { t, tell, type Phrase } from '../language/language';
import type { Settings } from '../settings';
import { goButton, headline, redraw, scrolling, shout } from './parts';
import { mapOf, thumbOf } from './posters';

export const SKY_NAMES: Readonly<Record<TimeOfDay, Phrase>> = { dawn: 'Dawn', noon: 'Day', dusk: 'Sunset', night: 'Night', storm: 'Storm' };

interface Board {
  readonly settings: Settings;
  /** Alone, the campaign over the bay opens up mission by mission. */
  readonly alone: boolean;
  readonly chosen: MissionDefinition;
  /** The mission by the rules of this player. */
  readonly plan: (mission: MissionDefinition) => MissionDefinition;
  readonly choose: (mission: MissionDefinition) => void;
  readonly mapChanged: () => void;
  /** More to set for this mission. */
  readonly options: (mission: MissionDefinition) => readonly HTMLElement[];
  readonly go: { readonly text: string; readonly note: string; readonly action: () => void };
}

/** The next mission of the campaign over the bay, elsewhere the first one. */
export const suggestedMission = ({ map, progress }: Settings): MissionDefinition => missionsOn(map)[map === 'bay' ? Math.min(progress, CAMPAIGN.length - 1) : 0]!;

/** A map from above with everything that can be flown there. */
export class MissionBoard {
  readonly root = h('div', { className: 'board' });
  private chosen: MissionDefinition;

  constructor(private readonly board: Board) {
    this.chosen = board.chosen;
    this.draw();
  }

  /** Call when the rules have changed. */
  draw(): void {
    const { settings, alone, plan, options, go } = this.board;
    const missions = missionsOn(settings.map);
    const campaign = missions.filter(({ mode }) => mode === 'coop');
    const battles = missions.filter(({ mode }) => mode !== 'coop');
    redraw(
      this.root,
      chart(this.chosen),
      h(
        'section',
        {},
        scrolling(
          'choices',
          this.maps(),
          campaign.length > 0 && this.campaign(campaign, alone && settings.map === 'bay' ? settings.progress : null),
          this.battles(battles),
          h('p', {}, tell(plan(this.chosen).briefing)),
          h('div', { className: 'rows' }, ...options(this.chosen)),
        ),
        goButton(go.text, go.note, go.action),
      ),
    );
  }

  private pick(mission: MissionDefinition): void {
    this.chosen = mission;
    this.board.choose(mission);
    this.draw();
  }

  private maps(): HTMLElement {
    const { settings, mapChanged } = this.board;
    return h(
      'fieldset',
      { className: 'maps' },
      h('legend', { className: 'sr-only' }, t('Map')),
      ...MAP_IDS.map((map) =>
        h(
          'label',
          {},
          h('input', {
            id: `map-${map}`,
            type: 'radio',
            name: 'map',
            checked: map === settings.map,
            onchange: () => {
              // A battle stays a battle of the same kind.
              const { mode, ladder } = this.chosen;
              settings.map = map;
              mapChanged();
              const same = missionsOn(map).find((mission) => mode !== 'coop' && mission.mode === mode && !mission.ladder === !ladder);
              this.pick(same ?? suggestedMission(settings));
            },
          }),
          h('img', { src: thumbOf(map), alt: '' }),
          h('span', {}, tell(WORLD_MAPS[map].name)),
        ),
      ),
    );
  }

  /** `progress`: how many are done, where one opens the next. Null: all of them are open. */
  private campaign(missions: readonly MissionDefinition[], progress: number | null): HTMLElement {
    return h(
      'fieldset',
      { className: 'missions' },
      h('legend', { className: 'sr-only' }, t('Mission')),
      ...missions.map((mission, i) => {
        const locked = progress !== null && i > progress;
        const state = progress === null ? t(SKY_NAMES[mission.timeOfDay]) : locked ? t('Locked') : t(i < progress ? 'Completed' : 'Up next');
        return h('label', { className: locked ? 'locked' : '' }, this.radio(mission, locked), h('i', {}, String(i + 1)), h('span', {}, tell(mission.title)), h('small', {}, state));
      }),
    );
  }

  private battles(missions: readonly MissionDefinition[]): HTMLElement {
    return h('fieldset', { className: 'battles' }, h('legend', { className: 'sr-only' }, t('Battles')), ...missions.map((mission) => h('label', {}, this.radio(mission, false), h('span', {}, tell(mission.title)))));
  }

  private radio(mission: MissionDefinition, disabled: boolean): HTMLInputElement {
    return h('input', { id: `mission-${mission.id}`, type: 'radio', name: 'mission', checked: mission === this.chosen, disabled, onchange: () => this.pick(mission) });
  }
}

const chart = (mission: MissionDefinition): HTMLElement => {
  const { name, runway } = WORLD_MAPS[mission.map];
  const target = targetOf(mission);
  const half = MAP_SIZE / 2;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `${-half} ${-half} ${MAP_SIZE} ${MAP_SIZE}`);
  svg.setAttribute('aria-hidden', 'true');
  if (target) {
    // A little to the side, as nobody flies straight at the enemy.
    const bend = { x: (runway.x + target.x) / 2 - (target.z - runway.z) * 0.14, z: (runway.z + target.z) / 2 + (target.x - runway.x) * 0.14 };
    const path = document.createElementNS(svg.namespaceURI, 'path') as SVGPathElement;
    path.setAttribute('d', `M${runway.x} ${runway.z}Q${bend.x} ${bend.z} ${target.x} ${target.z}`);
    path.setAttribute('class', 'route');
    const mark = document.createElementNS(svg.namespaceURI, 'path') as SVGPathElement;
    mark.setAttribute('d', `M${target.x - 260} ${target.z}a260 260 0 1 0 520 0a260 260 0 1 0 -520 0M${target.x} ${target.z - 420}v260m0 320v260M${target.x - 420} ${target.z}h260m320 0h260`);
    svg.append(path, mark);
  }
  const at = (metres: number): string => `${((metres / MAP_SIZE + 0.5) * 100).toFixed(1)}%`;
  return h(
    'figure',
    { className: 'chart' },
    h('div', {}, h('img', { src: mapOf(mission.map), alt: '' }), svg, h('span', { className: 'own-runway', style: `left:${at(runway.x)};top:${at(runway.z)}` }, t('Your runway'))),
    headline('h1', shout(tell(name))),
  );
};

const middleOf = (places: readonly Site[]): Site => ({ x: places.reduce((sum, { x }) => sum + x, 0) / places.length, z: places.reduce((sum, { z }) => sum + z, 0) / places.length });

/** Where the mission first leads to. Battles between players have no such place. */
const targetOf = ({ map, raiderSites: [group], objectives: [first] }: MissionDefinition): Site | null => {
  const { sites } = WORLD_MAPS[map];
  if (group === 'fuel') return middleOf([sites.fuelNorth, sites.fuelEast, sites.fuelSouth, sites.fuelWest].filter((site) => site !== undefined));
  if (group === 'radar' && sites.radar) return sites.radar;
  if (first?.kind === 'eliminate' && first.squadrons[0]) return middleOf(first.squadrons[0].route);
  if (first?.kind === 'defend') return first.waves[0]?.squadrons[0]?.start ?? null;
  return null;
};
