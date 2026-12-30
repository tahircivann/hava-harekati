import { BufferAttribute, SphereGeometry, type BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { simplify } from '../src/presentation/rendering/simplify';

const ball = (radius: number): BufferGeometry => {
  const geometry = new SphereGeometry(radius, 32, 24);
  geometry.deleteAttribute('uv');
  const { count } = geometry.getAttribute('position');
  // Red above, blue below.
  const colours = Float32Array.from({ length: count * 3 }, (_, i) => (i % 3 === (geometry.getAttribute('position').getY(Math.floor(i / 3)) > 0 ? 0 : 2) ? 1 : 0));
  return geometry.setAttribute('color', new BufferAttribute(colours, 3));
};
const faces = (geometry: BufferGeometry): number => geometry.index!.count / 3;

describe('simplified shapes for the distance', () => {
  it('have far fewer faces but nearly the same size and the same colours', () => {
    const full = ball(3);
    const simple = simplify(full, 1.5);
    expect(faces(simple)).toBeLessThan(faces(full) / 5);
    expect(faces(simple)).toBeGreaterThan(20);
    simple.computeBoundingSphere();
    expect(simple.boundingSphere!.radius).toBeGreaterThan(2.5);
    expect(simple.boundingSphere!.radius).toBeLessThan(3.3);
    const colour = simple.getAttribute('color');
    const seen = new Set(Array.from({ length: colour.count }, (_, i) => [colour.getX(i), colour.getY(i), colour.getZ(i)].join()));
    expect([...seen].sort()).toEqual(['0,0,1', '1,0,0']);
  });

  it('are closed: every edge belongs to an even number of faces', () => {
    const simple = simplify(ball(3), 1);
    const position = simple.getAttribute('position');
    const corner = (i: number): string => [position.getX(i), position.getY(i), position.getZ(i)].map((v) => v.toFixed(4)).join();
    const edges = new Map<string, number>();
    const index = simple.index!.array;
    for (let i = 0; i < index.length; i += 3) {
      for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) {
        const edge = [corner(index[i + a]!), corner(index[i + b]!)].sort().join('|');
        edges.set(edge, (edges.get(edge) ?? 0) + 1);
      }
    }
    expect([...edges.values()].every((faces) => faces % 2 === 0)).toBe(true);
  });

  it('keep what is larger than a cell, and leave the original alone', () => {
    const full = ball(3);
    const before = full.getAttribute('position').array.slice();
    expect(faces(simplify(full, 0.001))).toBeGreaterThan(faces(full) * 0.95);
    expect(full.getAttribute('position').array).toEqual(before);
  });
});
