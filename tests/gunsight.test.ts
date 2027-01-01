import { describe, expect, it } from 'vitest';
import type { AircraftFrame, OwnFrame } from '../src/application/Frame';
import { interceptPoint } from '../src/domain/shared/ballistics';
import { distance, normalize, vec3, ZERO, type Vec3 } from '../src/domain/shared/math';
import { solveGunsight } from '../src/presentation/hud/gunsight';

const SHOT_SPEED = 600;
const RANGE = 850;

const enemy = (id: string, position: Vec3, velocity: Vec3 = ZERO): AircraftFrame => ({ id, position, velocity }) as AircraftFrame;
const pilot = (direction: Vec3): OwnFrame => {
  const { x, y, z } = normalize(direction);
  return { shotSpeed: SHOT_SPEED, gunRange: RANGE, aircraft: { position: ZERO, attitude: { yaw: Math.atan2(-x, -z), pitch: Math.asin(y), bank: 0.7 } } } as OwnFrame;
};

describe('gunsight', () => {
  it('has closed when the nose points where the rounds will meet the target', () => {
    const target = enemy('a', vec3(60, 40, -400), vec3(90, -15, 20));
    const lead = interceptPoint(ZERO, SHOT_SPEED, target.position, target.velocity)!;
    const solution = solveGunsight(pilot(lead.point), [target], null)!;
    expect(distance(solution.lead, lead.point)).toBeLessThan(0.01);
    expect(solution.open).toBe(0);
    expect(solution.onTarget).toBe(true);
  });

  it('is open when the nose is on a crossing target itself', () => {
    const target = enemy('a', vec3(0, 0, -400), vec3(90, 0, 0));
    const solution = solveGunsight(pilot(target.position), [target], null)!;
    expect(solution.lead.x).toBeGreaterThan(40);
    expect(solution.open).toBeGreaterThan(0.5);
    expect(solution.onTarget).toBe(false);
  });

  it('closes steadily as the nose comes nearer, and is shut exactly when the guns hit', () => {
    const target = enemy('a', vec3(0, 0, -400));
    const solutions = Array.from({ length: 41 }, (_, i) => solveGunsight(pilot(vec3(Math.tan(0.4 - i * 0.01), 0, -1)), [target], null)!);
    expect(solutions[0]!.open).toBe(1);
    for (const [i, { open, onTarget }] of solutions.entries()) {
      if (i > 0) expect(open).toBeLessThanOrEqual(solutions[i - 1]!.open);
      expect(onTarget).toBe(open === 0);
    }
    expect(solutions.at(-1)!.onTarget).toBe(true);
  });

  it('takes the enemy next to the nose, and not the nearest one', () => {
    const near = enemy('near', vec3(70, 0, -200));
    const ahead = enemy('ahead', vec3(20, 0, -700));
    expect(solveGunsight(pilot(vec3(0, 0, -1)), [near, ahead], null)?.target.id).toBe('ahead');
  });

  it('does not jump between two enemies that fly side by side', () => {
    const pair = [enemy('a', vec3(-20, 0, -400)), enemy('b', vec3(19, 0, -400))];
    const own = pilot(vec3(0, 0, -1));
    expect(solveGunsight(own, pair, null)?.target.id).toBe('b');
    expect(solveGunsight(own, pair, 'a')?.target.id).toBe('a');
  });

  it('has no target out of range, far off the nose or behind', () => {
    const own = pilot(vec3(0, 0, -1));
    for (const position of [vec3(0, 0, -RANGE - 10), vec3(400, 0, -300), vec3(0, 0, 200)]) {
      expect(solveGunsight(own, [enemy('a', position)], null)).toBeNull();
    }
  });
});
