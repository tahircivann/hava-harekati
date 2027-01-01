import { describe, expect, it } from 'vitest';
import { shadeHeights } from '../src/presentation/rendering/relief';

const SIDE = 41;
const CELL = 25;
/** A wall 200 m high across the middle of a plain, along z or along x. */
const wall = (alongZ: boolean): Float32Array =>
  Float32Array.from({ length: SIDE * SIDE }, (_, i) => ((alongZ ? i % SIDE : Math.floor(i / SIDE)) === 20 ? 200 : 0));
const at = (heights: Float32Array, column: number, row: number): number => heights[row * SIDE + column]!;

describe('shadows of mountains', () => {
  it('fall away from the sun and sink with the distance', () => {
    // The sun stands 45° high in the east.
    const shade = shadeHeights(wall(true), SIDE, CELL, { x: 1, y: 1, z: 0 });
    expect(at(shade, 18, 20)).toBeCloseTo(150);
    expect(at(shade, 14, 20)).toBeCloseTo(50);
    expect(at(shade, 10, 20)).toBeLessThan(0);
    expect(at(shade, 24, 20)).toBeLessThan(0);
  });

  it('are longer when the sun is low', () => {
    const shade = shadeHeights(wall(true), SIDE, CELL, { x: -4, y: 1, z: 0 });
    expect(at(shade, 36, 20)).toBeCloseTo(100);
    expect(at(shade, 16, 20)).toBeLessThan(0);
  });

  it('follow a sun in the north or south just as well, and one at an angle', () => {
    expect(at(shadeHeights(wall(false), SIDE, CELL, { x: 0, y: 1, z: 1 }), 20, 18)).toBeCloseTo(150);
    // Aside by half a cell per row, which changes nothing behind a straight wall.
    expect(at(shadeHeights(wall(false), SIDE, CELL, { x: 0.5, y: 1, z: 1 }), 20, 18)).toBeCloseTo(150);
  });

  it('never cover the peak itself', () => {
    expect(at(shadeHeights(wall(true), SIDE, CELL, { x: 1, y: 0.3, z: 0.2 }), 20, 20)).toBeLessThan(200);
  });
});
