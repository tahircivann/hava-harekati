import { BufferAttribute, BufferGeometry } from 'three';

/** Shades of a colour channel that still count as different. */
const SHADES = 12;

/**
 * A copy for the distance: corners closer together than about `cell` metres become one, and faces
 * that vanish that way are left out. Edges between colours and between flat faces stay sharp.
 */
export const simplify = (source: BufferGeometry, cell: number): BufferGeometry => {
  const position = source.getAttribute('position');
  const normal = source.getAttribute('normal');
  const colour = source.getAttribute('color');
  const corners = source.index ? Array.from(source.index.array) : Array.from({ length: position.count }, (_, i) => i);

  const cells = new Map<number, number>();
  const cellOf = new Uint32Array(position.count);
  const sums: number[] = [];
  const place = (v: number): number => Math.round(v / cell) + 512;
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    const key = (place(x) * 1024 + place(y)) * 1024 + place(z);
    let id = cells.get(key);
    if (id === undefined) {
      id = cells.size;
      cells.set(key, id);
      sums.push(0, 0, 0, 0);
    }
    cellOf[i] = id;
    sums[id * 4]! += x;
    sums[id * 4 + 1]! += y;
    sums[id * 4 + 2]! += z;
    sums[id * 4 + 3]! += 1;
  }

  // Corners in one cell that also look alike share one vertex.
  const kept: number[] = [];
  const vertices = new Map<number, number>();
  const facing = (v: number): number => Math.round(v) + 1;
  const shade = (v: number): number => Math.round(Math.min(1, v) * SHADES);
  const vertexOf = (i: number): number => {
    const look = (facing(normal.getX(i)) * 3 + facing(normal.getY(i))) * 3 + facing(normal.getZ(i));
    const paint = (shade(colour.getX(i)) * 13 + shade(colour.getY(i))) * 13 + shade(colour.getZ(i));
    const key = (cellOf[i]! * 27 + look) * 2197 + paint;
    let vertex = vertices.get(key);
    if (vertex === undefined) {
      vertex = kept.length;
      kept.push(i);
      vertices.set(key, vertex);
    }
    return vertex;
  };
  const index: number[] = [];
  for (let i = 0; i < corners.length; i += 3) {
    const [a, b, c] = [corners[i]!, corners[i + 1]!, corners[i + 2]!];
    if (cellOf[a] === cellOf[b] || cellOf[b] === cellOf[c] || cellOf[a] === cellOf[c]) continue;
    index.push(vertexOf(a), vertexOf(b), vertexOf(c));
  }

  const simple = new BufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes)) {
    const { itemSize } = attribute;
    const values = new Float32Array(kept.length * itemSize);
    kept.forEach((i, vertex) => {
      for (let k = 0; k < itemSize; k++) values[vertex * itemSize + k] = name === 'position' ? sums[cellOf[i]! * 4 + k]! / sums[cellOf[i]! * 4 + 3]! : attribute.getComponent(i, k);
    });
    simple.setAttribute(name, new BufferAttribute(values, itemSize));
  }
  simple.setIndex(index);
  return simple;
};
