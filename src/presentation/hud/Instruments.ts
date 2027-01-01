import type { OwnFrame } from '../../application/Frame';
import { clamp } from '../../domain/shared/math';
import { h, setText } from '../dom';
import { label, t } from '../language/language';
import { sightOf } from './gunsight';

const SVG = 'http://www.w3.org/2000/svg';
/** The dial goes three quarters round, from the lower left to this speed in km/h. */
const DIAL_END = 650;
const DIAL_TURN = 270;
const DIAL_STEP = 50;
/** Largest angle of the flaps in degrees, as shown. */
const FLAP_ANGLE = 40;
/** From this pull on it is shown, in g. */
const NOTABLE_LOAD = 4;
const HARD_LOAD = 6;
const BELT = 24;
const FEW_ROUNDS = 80;
const WEAK_HULL = 0.35;

const draw = (parent: Element, name: 'path' | 'circle', attributes: Record<string, string | number>): SVGElement => {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  parent.append(element);
  return element;
};
const picture = (size: string, className: string): SVGSVGElement => {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', size);
  svg.setAttribute('class', className);
  return svg;
};

/** Writes only what has changed, because everything written has to be painted again. */
class Gauge {
  private last = '';

  constructor(private readonly write: (value: string) => void) {}

  set(value: string): void {
    if (value === this.last) return;
    this.last = value;
    this.write(value);
  }
}

/** The speed on a round instrument, with the charge of the boost around it. */
class SpeedDial {
  readonly root: HTMLElement;
  private readonly speed = h('b');
  private readonly needle: Gauge;
  private readonly boost: Gauge;

  constructor() {
    const svg = picture('0 0 176 176', 'face');
    const along = (degrees: number, r: number): string => {
      const a = ((135 + degrees) * Math.PI) / 180;
      return `${(88 + Math.cos(a) * r).toFixed(1)} ${(88 + Math.sin(a) * r).toFixed(1)}`;
    };
    const rim = `M${along(0, 81)} A81 81 0 1 1 ${along(DIAL_TURN, 81)}`;
    draw(svg, 'circle', { cx: 88, cy: 88, r: 88, class: 'ground' });
    draw(svg, 'path', { d: rim, class: 'rim' });
    const arc = draw(svg, 'path', { d: rim, class: 'charge', pathLength: 100 });
    let ticks = '';
    for (let v = 0; v <= DIAL_END; v += DIAL_STEP) {
      const turn = (v / DIAL_END) * DIAL_TURN;
      ticks += `M${along(turn, 70)} L${along(turn, v % 100 === 0 ? 58 : 64)} `;
    }
    draw(svg, 'path', { d: ticks, class: 'ticks' });
    const needle = draw(svg, 'path', { d: 'M88 26 l4 42 h-8 z', class: 'needle' });
    this.needle = new Gauge((value) => needle.setAttribute('transform', `rotate(${value} 88 88)`));
    this.boost = new Gauge((value) => arc.setAttribute('stroke-dasharray', `${value} 200`));
    this.root = h('div', { className: 'dial' }, svg, h('p', {}, this.speed, h('span', {}, label('km/h'))), h('small', {}, label('Boost')));
  }

  set(kmh: number, boost: number): void {
    setText(this.speed, String(Math.round(kmh)));
    this.needle.set((clamp(kmh / DIAL_END, 0, 1) * DIAL_TURN - DIAL_TURN / 2).toFixed(1));
    this.boost.set(String(Math.round(boost * 100)));
  }
}

/** Cross-section of the wing with its flap, and the angle in degrees. */
class FlapGauge {
  readonly root: HTMLElement;
  private readonly angle = h('b');
  private readonly flap: SVGElement;

  constructor() {
    const svg = picture('0 0 64 26', 'wing');
    draw(svg, 'path', { d: 'M2 9 C6 3 18 2 41 6 L41 11 C22 13 8 13 2 9 Z' });
    this.flap = draw(svg, 'path', { d: 'M43 6.4 L62 9 L43 11 Z', class: 'flap' });
    this.root = h('p', { className: 'extra', hidden: true }, label('Flaps'), svg, this.angle);
  }

  set(flaps: number): void {
    const degrees = Math.round(flaps * FLAP_ANGLE);
    this.root.hidden = degrees < 1;
    if (this.root.hidden) return;
    this.flap.setAttribute('transform', `rotate(${degrees} 43 8.5)`);
    setText(this.angle, `${degrees}°`);
  }
}

/** A lever or a charge: its name, and how far it is open. */
class Lever {
  readonly root: HTMLElement;
  private readonly width: Gauge;

  constructor(name: 'Throttle' | 'Boost', className: string) {
    const fill = h('i');
    this.width = new Gauge((value) => (fill.style.width = `${value}%`));
    this.root = h('div', { className: `lever ${className}` }, h('span', {}, label(name)), h('div', { className: 'bar' }, fill));
  }

  set(fraction: number, alarm = false): void {
    this.width.set(String(Math.round(fraction * 100)));
    this.root.classList.toggle('alarm', alarm);
  }
}

/** What stands along the lower edge: speed and engine, hull, and what there is to shoot with. */
export class Instruments {
  readonly left: HTMLElement;
  readonly middle: HTMLElement;
  readonly right: HTMLElement;
  private readonly dial = new SpeedDial();
  private readonly altitude = h('b');
  private readonly load = h('b');
  private readonly loadLine = h('p', { className: 'extra', hidden: true }, label('Load'), this.load, 'g');
  private readonly flaps = new FlapGauge();
  private readonly throttle = new Lever('Throttle', '');
  private readonly boost = new Lever('Boost', 'boost');
  private readonly hull = h('b');
  private readonly segments = h('div', { className: 'segments' });
  private readonly spares = h('span', { className: 'spares' });
  private readonly rounds = h('b');
  private readonly belt = h('div', { className: 'pips belt' });
  private readonly rockets = h('div', { className: 'pips rockets' });
  private readonly smoke = h('div', { className: 'pips smoke' });

  constructor() {
    this.left = h(
      'div',
      { className: 'panel left' },
      this.dial.root,
      h('div', { className: 'flight' }, this.loadLine, this.flaps.root, h('p', { className: 'altitude' }, this.altitude, h('span', {}, 'm')), this.throttle.root, this.boost.root),
    );
    this.middle = h('div', { className: 'panel middle' }, h('div', { className: 'hull' }, this.hull, this.segments, h('span', {}, label('Hull'))), this.spares);
    this.right = h(
      'div',
      { className: 'panel right' },
      h('div', { className: 'stores' }, h('div', {}, h('span', {}, label('Rockets')), this.rockets), h('div', {}, h('span', {}, label('Smoke')), this.smoke)),
      h('div', { className: 'ammo' }, h('span', {}, label('rounds')), this.rounds, this.belt),
    );
  }

  update(own: OwnFrame): void {
    const { aircraft } = own;
    const jet = sightOf(aircraft.model) === 'jet';
    // A jet shows its speed and height in front of the pilot, unless the buttons of a touch screen are there.
    this.left.classList.toggle('jet', jet);
    this.boost.set(own.boostCharge);
    this.dial.set(aircraft.speed * 3.6, own.boostCharge);
    setText(this.altitude, String(Math.max(0, Math.round(own.altitude))));
    this.loadLine.hidden = aircraft.load < NOTABLE_LOAD;
    this.loadLine.classList.toggle('alarm', aircraft.load > HARD_LOAD);
    if (!this.loadLine.hidden) setText(this.load, aircraft.load.toFixed(1));
    this.flaps.set(aircraft.surfaces.flaps);
    this.throttle.set(own.throttle, own.braking);

    setText(this.hull, String(Math.ceil(aircraft.health * 100)));
    showPips(this.segments, Math.ceil(aircraft.health * 10), 10);
    this.middle.classList.toggle('alarm', aircraft.health < WEAK_HULL);
    setText(this.rounds, String(own.ammo));
    showPips(this.belt, Math.ceil((own.ammo / own.maxAmmo) * BELT), BELT);
    this.right.classList.toggle('alarm', own.ammo < FEW_ROUNDS);
    this.rockets.classList.toggle('homing', own.homing);
    showPips(this.rockets, own.rockets, own.maxRockets);
    showPips(this.smoke, own.smoke, own.maxSmoke);
  }

  showSpares(spares: number | null): void {
    setText(this.spares, spares === null ? '' : t('{0} spare aircraft', spares));
  }

  /** Lets those light up that have just been filled. */
  lightUp(given: { readonly hull: number; readonly rounds: number; readonly rockets: number }): void {
    for (const instrument of [given.hull > 0 && this.middle, given.rounds > 0 && this.belt, given.rockets > 0 && this.rockets]) {
      if (instrument) instrument.animate([{ filter: 'brightness(2.4)', scale: 1.12 }, { filter: 'none', scale: 1 }], { duration: 900, easing: 'ease-out' });
    }
  }
}

/** One mark for each, dark when used. The last ones are used last. */
const showPips = (box: HTMLElement, left: number, most: number): void => {
  const text = `${left}/${most}`;
  if (box.dataset['shown'] === text) return;
  box.dataset['shown'] = text;
  if (box.childElementCount !== most) {
    box.style.setProperty('--columns', String(most > 8 && most < 20 ? 8 : most));
    box.replaceChildren(...Array.from({ length: most }, () => h('i')));
  }
  [...box.children].forEach((pip, i) => pip.classList.toggle('spent', box.classList.contains('belt') ? i < most - left : i >= left));
};
