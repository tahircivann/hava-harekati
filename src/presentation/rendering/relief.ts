/**
 * How high the shadows of the mountains reach above every grid point, in metres: whatever is lower lies in
 * the shade. `heights` has `side`² values, row by row along z and then x, `cell` metres apart. The sun stands
 * in the direction (x, y, z). One sweep away from the sun, so it takes a moment and not more.
 */
export const shadeHeights = (heights: Float32Array, side: number, cell: number, sun: { readonly x: number; readonly y: number; readonly z: number }): Float32Array => {
  const shade = new Float32Array(side * side).fill(-1e4);
  // Goes along the axis on which the sun stands farther off, one line of the grid at a time.
  const alongX = Math.abs(sun.x) >= Math.abs(sun.z);
  const [main, other] = alongX ? [sun.x, sun.z] : [sun.z, sun.x];
  if (Math.abs(main) < 1e-6) return shade;
  const at = (line: number, place: number): number => (alongX ? place * side + line : line * side + place);
  const towards = Math.sign(main);
  const aside = other / Math.abs(main);
  const drop = (cell * sun.y) / Math.abs(main);
  for (let i = 1; i < side; i++) {
    const line = towards > 0 ? side - 1 - i : i;
    for (let place = 0; place < side; place++) {
      const from = place + aside;
      const left = Math.floor(from);
      if (left < 0 || left + 1 >= side) continue;
      const share = from - left;
      const [a, b] = [at(line + towards, left), at(line + towards, left + 1)];
      const ridge = (k: number): number => Math.max(heights[k]!, shade[k]!);
      shade[at(line, place)] = ridge(a) * (1 - share) + ridge(b) * share - drop;
    }
  }
  return shade;
};
