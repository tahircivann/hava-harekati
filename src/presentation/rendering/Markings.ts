import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, type Texture, Vector3, Vector4 } from 'three';
import type { AircraftModel } from '../../domain/aircraft/AircraftSpec';

/** What is written on an aircraft, the same on both sides. */
export interface Inscription {
  /** Two letters of the pilot's name. Empty if nobody knows it. */
  readonly letters: string;
  readonly number: string;
}

/** Uniforms of the skin: where the two lines of `texture` go, and their colour. */
export interface Markings {
  readonly texture: Texture;
  readonly letters: Vector4;
  readonly number: Vector4;
  readonly ink: Vector3;
}

/** Middle (z, y), length and height in metres on the side of the aircraft at rest. */
type Place = readonly [z: number, y: number, length: number, height: number];

interface Stencil {
  readonly letters: Place;
  readonly number: Place;
  /** Linear colour. */
  readonly ink: readonly [number, number, number];
}

const CHALK = [0.56, 0.54, 0.46] as const;
const COAL = [0.02, 0.022, 0.028] as const;
const SAND = [0.5, 0.4, 0.24] as const;

const STENCILS: Readonly<Record<AircraftModel, Stencil>> = {
  kestrel: { letters: [1.45, 0.3, 1.3, 0.85], number: [3.72, 1.02, 0.5, 0.3], ink: CHALK },
  swift: { letters: [1.5, 0.12, 1.25, 0.72], number: [3.62, 1.02, 0.6, 0.3], ink: COAL },
  heron: { letters: [1.5, 0.15, 1.2, 0.72], number: [-4.1, 0.08, 0.5, 0.26], ink: CHALK },
  f16: { letters: [5.0, 1.75, 1.0, 0.62], number: [4.75, 1.2, 0.62, 0.3], ink: COAL },
  spitfire: { letters: [0.9, 0.12, 0.85, 0.66], number: [3.2, 0.3, 0.5, 0.2], ink: CHALK },
  bf109: { letters: [0.62, 0.25, 0.8, 0.6], number: [3.14, 0.34, 0.4, 0.2], ink: CHALK },
  kaan: { letters: [5.5, 1.0, 0.85, 0.4], number: [-6.5, 0.12, 0.5, 0.24], ink: COAL },
  shrike: { letters: [1.5, 0.1, 1.1, 0.7], number: [1.5, 0.1, 1.1, 0.7], ink: SAND },
  pelican: { letters: [1.5, 0.1, 1.8, 1.0], number: [1.5, 0.1, 1.8, 1.0], ink: SAND },
};

const WIDTH = 256;
/** Of one line. The number is written below the letters. */
const LINE = 128;
/** Keeps the edge of a line empty, so that nothing smears over the skin beside it. */
const MARGIN = 12;

const written = new Map<string, Texture>();

const write = ({ letters, number }: Inscription): Texture => {
  const key = `${letters}/${number}`;
  const known = written.get(key);
  if (known) return known;
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = LINE * 2;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, WIDTH, LINE * 2);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.font = `900 ${LINE}px "Sofia Sans Extra Condensed", "Arial Narrow", sans-serif`;
  [letters, number].forEach((text, line) => {
    if (!text) return;
    // As large as the line allows, whatever the font makes of it.
    const { width, actualBoundingBoxAscent: above, actualBoundingBoxDescent: below } = g.measureText(text);
    const [room, tall] = [WIDTH - MARGIN * 2, LINE - MARGIN * 2];
    const stretch = tall / (above + below);
    g.setTransform(room / width, 0, 0, stretch, WIDTH / 2, LINE * line + MARGIN + above * stretch);
    g.fillText(text, 0, 0);
    g.resetTransform();
  });
  const texture = new CanvasTexture(canvas);
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.anisotropy = 4;
  written.set(key, texture);
  return texture;
};

const scaled = ([z, y, length, height]: Place): Vector4 => new Vector4(z, y, 1 / length, 1 / height);

/** Written once for every pilot and kept, as they come back after every loss. */
export const markingsOf = (model: AircraftModel, inscription: Inscription): Markings => {
  const { letters, number, ink } = STENCILS[model];
  return { texture: write(inscription), letters: scaled(letters), number: scaled(number), ink: new Vector3(...ink) };
};

/** `index` is the place in the list of pilots, or below 0 for everybody else. `seed` is any number. */
export const inscriptionOf = (callsign: string, index: number, seed: number): Inscription => ({
  letters: [...callsign.replace(/[^\p{L}\p{N}]/gu, '')].slice(0, 2).join('').toLocaleUpperCase('tr'),
  number: String(index < 0 ? 10 + (Math.floor(Math.abs(seed) * 7) % 90) : index + 1).padStart(2, '0'),
});
