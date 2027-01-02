export const IVORY = '#fbf7ee';
export const YELLOW = '#ffc53d';
export const RED = '#ff6a4d';
export const PINK = '#ffb3e2';
export const GREEN = '#a6ff8f';
const INK = 'rgba(20, 18, 15, 0.66)';
const PLATE = 'rgba(20, 18, 15, 0.86)';

const TEXT = '800 {}px "Sofia Sans", sans-serif';
const DISPLAY = '900 {}px "Sofia Sans Extra Condensed", "Arial Narrow", sans-serif';

/** px. Smaller ones cannot be read on a phone. */
const SMALLEST_TEXT = 12;

type Trace = (g: CanvasRenderingContext2D) => void;

/** Draws marks that can be read against any sky: each of them lies on a dark one that is a little larger. */
export class Pen {
  constructor(private readonly g: CanvasRenderingContext2D) {
    g.lineJoin = 'round';
  }

  line(colour: string, width: number, trace: Trace): void {
    const { g } = this;
    g.beginPath();
    trace(g);
    g.strokeStyle = INK;
    g.lineWidth = width + 2.4;
    g.stroke();
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.stroke();
  }

  shape(colour: string, trace: Trace): void {
    const { g } = this;
    g.beginPath();
    trace(g);
    g.strokeStyle = INK;
    g.lineWidth = 2.6;
    g.stroke();
    g.fillStyle = colour;
    g.fill();
  }

  /** A fine line that fades out on its way. */
  trail(colour: string, width: number, [ax, ay]: readonly [number, number], [bx, by]: readonly [number, number]): void {
    const { g } = this;
    g.beginPath();
    g.moveTo(ax, ay);
    g.lineTo(bx, by);
    for (const [from, to, wide] of [['rgba(20, 18, 15, 0.3)', 'rgba(20, 18, 15, 0)', width + 1.4], [colour, `${colour}00`, width]] as const) {
      const fading = g.createLinearGradient(ax, ay, bx, by);
      fading.addColorStop(0, from);
      fading.addColorStop(1, to);
      g.strokeStyle = fading;
      g.lineWidth = wide;
      g.stroke();
    }
  }

  text(text: string, x: number, y: number, size: number, colour: string, align: CanvasTextAlign = 'center'): void {
    const { g } = this;
    g.font = TEXT.replace('{}', Math.max(size, SMALLEST_TEXT).toFixed(1));
    g.textAlign = align;
    g.strokeStyle = INK;
    g.lineWidth = 3.2;
    g.strokeText(text, x, y);
    g.fillStyle = colour;
    g.fillText(text, x, y);
  }

  /** A number in a frame, on a dark ground. `x` and `y` are its middle. */
  plate(text: string, x: number, y: number, width: number, height: number, colour: string): void {
    const { g } = this;
    g.fillStyle = PLATE;
    g.fillRect(x - width / 2, y - height / 2, width, height);
    g.strokeStyle = colour;
    g.lineWidth = 2;
    g.strokeRect(x - width / 2, y - height / 2, width, height);
    g.font = DISPLAY.replace('{}', (height * 0.88).toFixed(1));
    g.textAlign = 'center';
    g.fillStyle = colour;
    g.fillText(text, x, y + height * 0.3);
  }

  /** Dark words on a block of colour, for what must not be missed. `y` is its middle. */
  call(text: string, x: number, y: number, height: number, colour: string): void {
    const { g } = this;
    const words = text.toLocaleUpperCase(document.documentElement.lang);
    g.font = DISPLAY.replace('{}', (height * 0.84).toFixed(1));
    g.textAlign = 'center';
    const width = g.measureText(words).width + height * 0.7;
    g.fillStyle = colour;
    g.fillRect(x - width / 2, y - height / 2, width, height);
    g.fillStyle = '#14120f';
    g.fillText(words, x, y + height * 0.29);
  }

  faded(alpha: number, draw: () => void): void {
    if (alpha < 0.02) return;
    const { g } = this;
    const before = g.globalAlpha;
    g.globalAlpha = before * alpha;
    draw();
    g.globalAlpha = before;
  }
}

export const circle = (x: number, y: number, r: number): Trace => (g) => {
  g.moveTo(x + r, y);
  g.arc(x, y, r, 0, Math.PI * 2);
};

/** A triangle that points down at something. Its tip is at `y`. */
export const pointer = (x: number, y: number, size: number): Trace => (g) => {
  g.moveTo(x, y);
  g.lineTo(x + size * 0.68, y - size);
  g.lineTo(x - size * 0.68, y - size);
  g.closePath();
};

/** A diamond turned by `angle`. */
export const diamond = (x: number, y: number, r: number, angle = 0): Trace => (g) => {
  for (let i = 0; i < 4; i++) {
    const a = angle + (i * Math.PI) / 2;
    g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  g.closePath();
};

/** An arrow head that points along `angle`. */
export const arrowHead = (x: number, y: number, angle: number, size: number): Trace => (g) => {
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  for (const [u, v] of [[1, 0], [-0.55, -0.85], [-0.2, 0], [-0.55, 0.85]] as const) {
    g.lineTo(x + (u * cos - v * sin) * size, y + (u * sin + v * cos) * size);
  }
  g.closePath();
};

/** Four strokes away from the middle, as a hit shows. */
export const slashes = (x: number, y: number, from: number, to: number): Trace => (g) => {
  for (const [dx, dy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
    g.moveTo(x + dx * from * Math.SQRT1_2, y + dy * from * Math.SQRT1_2);
    g.lineTo(x + dx * to * Math.SQRT1_2, y + dy * to * Math.SQRT1_2);
  }
};
