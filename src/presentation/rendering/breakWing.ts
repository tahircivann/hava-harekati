import { BufferAttribute, BufferGeometry, Vector3 } from 'three';

/** An airframe in two pieces. They share their vertices and differ only in the triangles they draw. */
export interface Breakage {
  readonly wing: BufferGeometry;
  /** The aircraft without that wing. */
  readonly rest: BufferGeometry;
  /** Distance of the break from the middle of the aircraft, metres. */
  readonly cut: number;
  /** Middle of the wing that came off. */
  readonly middle: Vector3;
}

/** Where a wing breaks, as a share of the half span. */
const BREAK = 0.46;
const SOOT = 0.035;

const known = new WeakMap<BufferGeometry, Map<number, Breakage>>();

/**
 * Cuts the right (1) or left (-1) wing off the body of an aircraft, so that no model has to be made
 * for it. Done once for each kind of aircraft, livery and side.
 */
export const breakWing = (body: BufferGeometry, side: 1 | -1): Breakage => {
  const sides = known.get(body) ?? new Map<number, Breakage>();
  known.set(body, sides);
  let breakage = sides.get(side);
  if (!breakage) sides.set(side, (breakage = cutOff(body, side)));
  return breakage;
};

const cutOff = (body: BufferGeometry, side: 1 | -1): Breakage => {
  if (!body.boundingBox) body.computeBoundingBox();
  if (!body.boundingSphere) body.computeBoundingSphere();
  const cut = body.boundingBox!.max.x * BREAK;
  // Only the vertices along the break are new.
  const parts = Object.entries(body.attributes).map(([name, { array, itemSize }]) => ({ name, array, size: itemSize, added: [] as number[] }));
  const position = parts.find(({ name }) => name === 'position')!;
  const before = position.array.length / 3;
  let count = before;
  const at = (vertex: number, axis: number): number =>
    vertex < before ? position.array[vertex * 3 + axis]! : position.added[(vertex - before) * 3 + axis]!;
  const depth = (vertex: number): number => at(vertex, 0) * side - cut;

  /** A new vertex on the edge between two old ones, just where it breaks. */
  const between = (a: number, b: number): number => {
    const t = depth(a) / (depth(a) - depth(b));
    for (const { array, size, added } of parts) {
      for (let i = 0; i < size; i++) added.push(array[a * size + i]! * (1 - t) + array[b * size + i]! * t);
    }
    return count++;
  };
  /** A sooty vertex for the broken end. */
  const burnt = (x: number, y: number, z: number, normal: number): number => {
    for (const { name, size, added } of parts) {
      const values = name === 'position' ? [x, y, z] : name === 'normal' ? [normal, 0, 0] : name === 'color' ? [SOOT, SOOT, SOOT] : [0.9];
      for (let i = 0; i < size; i++) added.push(values[i] ?? 0);
    }
    return count++;
  };

  const wing: number[] = [];
  const rest: number[] = [];
  const edges: number[] = [];
  const { index } = body;
  const corners = index ? index.array : Uint32Array.from({ length: before }, (_, i) => i);
  const outside = Uint8Array.from({ length: before }, (_, i) => (depth(i) > 0 ? 1 : 0));
  for (let i = 0; i < corners.length; i += 3) {
    const [u, v, w] = [corners[i]!, corners[i + 1]!, corners[i + 2]!];
    const beyond = outside[u]! + outside[v]! + outside[w]!;
    if (beyond === 0 || beyond === 3) {
      (beyond ? wing : rest).push(u, v, w);
      continue;
    }
    // Start with the corner that is alone on its side.
    const alone = beyond === 1 ? 1 : 0;
    const [a, b, c] = outside[u] === alone ? [u, v, w] : outside[v] === alone ? [v, w, u] : [w, u, v];
    const [p, q] = [between(a, b), between(a, c)];
    const [tip, trunk] = alone ? [wing, rest] : [rest, wing];
    tip.push(a, p, q);
    trunk.push(p, b, c, p, c, q);
    edges.push(p, q);
  }

  const middle = new Vector3();
  for (const vertex of wing) {
    middle.x += at(vertex, 0);
    middle.y += at(vertex, 1);
    middle.z += at(vertex, 2);
  }
  middle.divideScalar(Math.max(1, wing.length));

  // Close both ends, or one could look into a hollow wing.
  if (edges.length > 0) {
    const mean = (axis: number): number => edges.reduce((sum, vertex) => sum + at(vertex, axis), 0) / edges.length;
    const [y, z] = [mean(1), mean(2)];
    for (const [end, normal] of [[rest, side], [wing, -side]] as const) {
      const hub = burnt(cut * side, y, z, normal);
      for (let i = 0; i < edges.length; i += 2) {
        const [p, q] = [edges[i]!, edges[i + 1]!].map((v) => burnt(at(v, 0), at(v, 1), at(v, 2), normal)) as [number, number];
        end.push(hub, p, q, hub, q, p);
      }
    }
  }

  const attributes = parts.map(({ array, size, added }) => {
    const all = new Float32Array(array.length + added.length);
    all.set(array);
    all.set(added, array.length);
    return new BufferAttribute(all, size);
  });
  const piece = (triangles: number[]): BufferGeometry => {
    const geometry = new BufferGeometry();
    parts.forEach(({ name }, k) => geometry.setAttribute(name, attributes[k]!));
    geometry.setIndex(triangles);
    geometry.boundingSphere = body.boundingSphere;
    return geometry;
  };
  return { wing: piece(wing), rest: piece(rest), cut, middle };
};
