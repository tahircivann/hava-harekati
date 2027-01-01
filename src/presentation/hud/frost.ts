import { createRandom } from '../../domain/shared/random';
import { h } from '../dom';

const [WIDTH, HEIGHT] = [960, 540];
const CRYSTALS = 150;

/** Ice that grows from the edges of the windscreen. Painted once, and after that only its opacity changes. */
export const createFrost = (): HTMLCanvasElement => {
  const canvas = h('canvas', { className: 'frost', width: WIDTH, height: HEIGHT, hidden: true });
  const g = canvas.getContext('2d');
  if (!g) return canvas;
  const random = createRandom(77);
  const [cx, cy] = [WIDTH / 2, HEIGHT / 2];
  g.scale(1, HEIGHT / WIDTH);
  const rim = g.createRadialGradient(cx, cx, WIDTH * 0.24, cx, cx, WIDTH * 0.66);
  rim.addColorStop(0, 'rgb(226 240 248 / 0)');
  rim.addColorStop(0.55, 'rgb(226 240 248 / 0.34)');
  rim.addColorStop(1, 'rgb(236 246 252 / 0.92)');
  g.fillStyle = rim;
  g.fillRect(0, 0, WIDTH, WIDTH);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.lineCap = 'round';
  const grow = (x: number, y: number, angle: number, long: number, width: number): void => {
    const [ex, ey] = [x + Math.cos(angle) * long, y + Math.sin(angle) * long];
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(ex, ey);
    g.stroke();
    if (long < 9) return;
    // Ice branches at sixty degrees.
    for (const t of [0.35, 0.6, 0.85]) {
      for (const side of [-1, 1]) grow(x + (ex - x) * t, y + (ey - y) * t, angle + (side * Math.PI) / 3, long * (0.42 - t * 0.2), width * 0.6);
    }
  };
  for (let i = 0; i < CRYSTALS; i++) {
    const around = random() * (WIDTH + HEIGHT) * 2;
    const [x, y] =
      around < WIDTH ? [around, 0] : around < WIDTH * 2 ? [around - WIDTH, HEIGHT] : around < WIDTH * 2 + HEIGHT ? [0, around - WIDTH * 2] : [WIDTH, around - WIDTH * 2 - HEIGHT];
    g.strokeStyle = `rgb(255 255 255 / ${(0.25 + random() * 0.45).toFixed(2)})`;
    grow(x, y, Math.atan2(cy - y, cx - x) + (random() - 0.5) * 0.9, 40 + random() * 110, 1.6);
  }
  return canvas;
};
