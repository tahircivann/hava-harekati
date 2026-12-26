import { Quaternion, Vector3, type Object3D } from 'three';
import type { ControlSurfaces } from '../../application/Frame';

/** Largest angles in radians. A positive angle moves a trailing edge down, or a rudder to the right. */
const FLAPS = 0.75;
const AILERON = 0.42;
const ELEVATOR = 0.45;
const RUDDER = 0.5;

const ANGLES: Readonly<Record<string, (surfaces: ControlSurfaces, side: 1 | -1) => number>> = {
  Flap: ({ flaps }) => flaps * FLAPS,
  // The aileron goes up on the side the aircraft rolls to.
  Aileron: ({ ailerons }, side) => -ailerons * side * AILERON,
  Elevator: ({ elevator }) => -elevator * ELEVATOR,
  Rudder: ({ rudder }) => rudder * RUDDER,
};

const HINGE = new Vector3(1, 0, 0);
const turn = new Quaternion();

interface Surface {
  readonly part: Object3D;
  readonly rest: Quaternion;
  readonly angle: (surfaces: ControlSurfaces) => number;
}

/** The flaps, ailerons, elevators and rudders of one aircraft model, found by name. */
export class SurfaceRig {
  private readonly surfaces: readonly Surface[];

  constructor(aircraft: Object3D) {
    this.surfaces = aircraft.children.flatMap((part) => {
      const kind = Object.keys(ANGLES).find((name) => part.name.startsWith(name));
      if (!kind) return [];
      const side = part.name.endsWith('Left') ? -1 : 1;
      return [{ part, rest: part.quaternion.clone(), angle: (surfaces) => ANGLES[kind]!(surfaces, side) }];
    });
  }

  move(surfaces: ControlSurfaces): void {
    for (const { part, rest, angle } of this.surfaces) {
      part.quaternion.copy(rest).multiply(turn.setFromAxisAngle(HINGE, angle(surfaces)));
    }
  }
}
