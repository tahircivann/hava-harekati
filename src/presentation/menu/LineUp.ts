import { AIRCRAFT_SPECS, type PlayerModel } from '../../domain/aircraft/AircraftSpec';
import { inOrder, lineUp } from '../../domain/mission/ladder';
import type { BattleRules } from '../../domain/mission/missions';
import { h } from '../dom';
import { t } from '../language/language';
import { icon, redraw } from './parts';
import { POSTERS, sideOf } from './posters';

/** Which aircraft are in the tournament, one after the other. */
export const lineUpPicker = (rules: BattleRules, changed: (rules: Pick<BattleRules, 'order' | 'leftOut'>) => void): HTMLElement => {
  let order = [...inOrder(rules.order)];
  const inside = new Set(lineUp(rules.order, rules.leftOut));
  const list = h('ol', { className: 'line-up' });
  const choose = (): void => {
    draw();
    changed({ order, leftOut: order.filter((model) => !inside.has(model)) });
  };
  const move = (model: PlayerModel, by: -1 | 1): void => {
    const from = order.indexOf(model);
    const rest = order.filter((each) => each !== model);
    order = [...rest.slice(0, from + by), model, ...rest.slice(from + by)];
    choose();
    // At the end of the list the arrow that was pressed is gone.
    const [pressed, other] = by < 0 ? ['earlier', 'later'] : ['later', 'earlier'];
    const arrow = list.querySelector<HTMLButtonElement>(`#tournament-${model}-${pressed}`);
    (arrow?.disabled ? list.querySelector<HTMLButtonElement>(`#tournament-${model}-${other}`) : arrow)?.focus();
  };
  const arrow = (model: PlayerModel, by: -1 | 1): HTMLButtonElement =>
    h(
      'button',
      {
        type: 'button',
        className: 'tool',
        id: `tournament-${model}-${by < 0 ? 'earlier' : 'later'}`,
        ariaLabel: t(by < 0 ? '{0} earlier' : '{0} later', AIRCRAFT_SPECS[model].name),
        disabled: by < 0 ? order[0] === model : order.at(-1) === model,
        onclick: () => move(model, by),
      },
      icon(by < 0 ? 'back' : 'forward'),
    );
  const draw = (): void => {
    const taking = order.filter((model) => inside.has(model));
    redraw(
      list,
      ...order.map((model) => {
        const { field, ink } = POSTERS[model];
        const flies = inside.has(model);
        return h(
          'li',
          { className: flies ? 'inside' : '', style: `--field:${field};--ink:${ink}` },
          h(
            'label',
            {},
            h('input', {
              id: `tournament-${model}`,
              type: 'checkbox',
              checked: flies,
              // The last aircraft has to stay.
              disabled: flies && taking.length === 1,
              onchange: () => {
                if (flies) inside.delete(model);
                else inside.add(model);
                choose();
              },
            }),
            h('b', {}, flies ? String(taking.indexOf(model) + 1) : '–'),
            h('img', { src: sideOf(model), alt: '' }),
            h('span', {}, AIRCRAFT_SPECS[model].name),
          ),
          h('div', {}, arrow(model, -1), arrow(model, 1)),
        );
      }),
    );
  };
  draw();
  return list;
};
