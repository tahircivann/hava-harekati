import { BufferAttribute, BufferGeometry, Vector3, type Box3 } from 'three';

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

/** One of the pieces of an aircraft that broke apart. */
export interface Section {
  readonly geometry: BufferGeometry;
  readonly middle: Vector3;
}

/** An aircraft in five pieces, with the distances at which it broke. */
export interface Wreckage {
  readonly nose: Section;
  readonly trunk: Section;
  readonly tail: Section;
  readonly right: Section;
  readonly left: Section;
  readonly cut: number;
  readonly noseEnd: number;
  readonly tailStart: number;
}

/** Where a wing breaks, as a share of the half span. */
const BREAK = 0.46;
/** Where the fuselage breaks, as shares of its length from the nose. */
const NOSE_END = 0.3;
const TAIL_START = 0.68;
const SOOT = 0.035;

const known = new WeakMap<BufferGeometry, Map<number, Breakage>>();
const shattered = new WeakMap<BufferGeometry, Wreckage>();

/**
 * Cuts the right (1) or left (-1) wing off the body of an aircraft, so that no model has to be made
 * for it. Done once for each kind of aircraft, livery and side.
 */
export const breakWing = (body: BufferGeometry, side: 1 | -1): Breakage => {
  const sides = known.get(body) ?? new Map<number, Breakage>();
  known.set(body, sides);
  let breakage = sides.get(side);
  if (!breakage) {
    const cut = extent(body).max.x * BREAK;
    const { beyond, rest, middle } = cutOff(body, 0, cut, side);
    sides.set(side, (breakage = { wing: beyond, rest, cut, middle }));
  }
  return breakage;
};

/** Breaks an aircraft into nose, trunk, tail and wings. Also done once for each. */
export const breakApart = (body: BufferGeometry): Wreckage => {
  let wreckage = shattered.get(body);
  if (!wreckage) {
    const { min, max } = extent(body);
    const cut = max.x * BREAK;
    const noseEnd = min.z + (max.z - min.z) * NOSE_END;
    const tailStart = min.z + (max.z - min.z) * TAIL_START;
    const right = cutOff(body, 0, cut, 1);
    const left = cutOff(right.rest, 0, cut, -1);
    const nose = cutOff(left.rest, 2, -noseEnd, -1);
    const tail = cutOff(nose.rest, 2, tailStart, 1);
    const section = (geometry: BufferGeometry): Section => {
      const own = onlyUsed(geometry);
      return { geometry: own, middle: own.boundingSphere!.center.clone() };
    };
    wreckage = {
      nose: section(nose.beyond),
      trunk: section(tail.rest),
      tail: section(tail.beyond),
      right: section(right.beyond),
      left: section(left.beyond),
      cut,
      noseEnd,
      tailStart,
    };
    shattered.set(body, wreckage);
  }
  return wreckage;
};

const extent = (body: BufferGeometry): Box3 => {
  if (!body.boundingBox) body.computeBoundingBox();
  return body.boundingBox!;
};

/** The same triangles without the vertices of all the other pieces. */
const onlyUsed = (piece: BufferGeometry): BufferGeometry => {
  const old = piece.index!.array;
  const places = new Map<number, number>();
  const triangles = Array.from(old, (vertex) => {
    let place = places.get(vertex);
    if (place === undefined) places.set(vertex, (place = places.size));
    return place;
  });
  const geometry = new BufferGeometry();
  for (const [name, { array, itemSize }] of Object.entries(piece.attributes)) {
    const own = new Float32Array(places.size * itemSize);
    for (const [vertex, place] of places) for (let i = 0; i < itemSize; i++) own[place * itemSize + i] = array[vertex * itemSize + i]!;
    geometry.setAttribute(name, new BufferAttribute(own, itemSize));
  }
  geometry.setIndex(triangles);
  geometry.computeBoundingSphere();
  return geometry;
};

/** Cuts off what lies more than `cut` along an axis (0 to 2), on one side of the middle. */
const cutOff = (body: BufferGeometry, axis: 0 | 2, cut: number, side: 1 | -1): { beyond: BufferGeometry; rest: BufferGeometry; middle: Vector3 } => {
  if (!body.boundingSphere) body.computeBoundingSphere();
  // Only the vertices along the break are new.
  const parts = Object.entries(body.attributes).map(([name, { array, itemSize }]) => ({ name, array, size: itemSize, added: [] as number[] }));
  const position = parts.find(({ name }) => name === 'position')!;
  const before = position.array.length / 3;
  let count = before;
  const at = (vertex: number, way: number): number =>
    vertex < before ? position.array[vertex * 3 + way]! : position.added[(vertex - before) * 3 + way]!;
  const depth = (vertex: number): number => at(vertex, axis) * side - cut;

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
      const values = name === 'position' ? [x, y, z] : name === 'normal' ? (axis === 0 ? [normal, 0, 0] : [0, 0, normal]) : name === 'color' ? [SOOT, SOOT, SOOT] : [0.9];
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
    const hubAt = [0, 1, 2].map((way) => (way === axis ? cut * side : edges.reduce((sum, vertex) => sum + at(vertex, way), 0) / edges.length)) as [number, number, number];
    for (const [end, normal] of [[rest, side], [wing, -side]] as const) {
      const hub = burnt(...hubAt, normal);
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
  return { beyond: piece(wing), rest: piece(rest), middle };
};
