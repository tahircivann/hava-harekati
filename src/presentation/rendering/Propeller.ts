import { type BufferGeometry, CircleGeometry, DoubleSide, Mesh, ShaderMaterial, type Object3D } from 'three';
import { clamp, damp, smoothstep } from '../../domain/shared/math';

/** What the eye makes of blades that turn too fast to follow. */
const blurMaterial = new ShaderMaterial({
  transparent: true,
  depthWrite: false,
  side: DoubleSide,
  uniforms: { uStrength: { value: 1 }, uTips: { value: 1 } },
  vertexShader: /* glsl */ `
    varying vec2 vPlace;
    void main() {
      vPlace = uv * 2.0 - 1.0;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform float uStrength;
    /** 1 if the tips of the blades are painted. */
    uniform float uTips;
    varying vec2 vPlace;
    void main() {
      float r = length(vPlace);
      float streak = 0.6 + 0.4 * sin(atan(vPlace.y, vPlace.x) * 3.0 + r * 1.5);
      float tip = smoothstep(0.86, 0.93, r) * smoothstep(1.0, 0.96, r) * uTips;
      float alpha = smoothstep(0.2, 0.35, r) * smoothstep(1.0, 0.94, r) * 0.2 * streak + tip * 0.12;
      gl_FragColor = vec4(mix(vec3(0.05), vec3(0.6, 0.45, 0.12), tip), alpha * uStrength);
    }`,
});

const disc = new CircleGeometry(1, 40);

/** Radians per second at which single blades start to blur, and where only the disc is left. */
const BLUR = [9, 26] as const;
/** A dead engine lets the wind turn the blades. */
const WINDMILL = 2.5;

/** Whether the blades end in a bright colour, which draws a ring when they turn. */
const hasPaintedTips = (blades: BufferGeometry): boolean => {
  const position = blades.getAttribute('position');
  const colour = blades.getAttribute('color');
  let tip = 0;
  for (let i = 1; i < position.count; i++) {
    if (Math.hypot(position.getX(i), position.getY(i)) > Math.hypot(position.getX(tip), position.getY(tip))) tip = i;
  }
  return colour.getX(tip) > 0.2;
};

/** The blades of one engine with their blur disc. */
export class Propeller {
  private rate = 0;
  private readonly disc: Mesh;

  constructor(private readonly blades: Object3D) {
    const { geometry } = blades as Mesh;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    this.disc = new Mesh(disc, blurMaterial);
    this.disc.scale.setScalar(geometry.boundingSphere!.radius);
    this.disc.position.z = -0.12;
    const tips = hasPaintedTips(geometry) ? 1 : 0;
    // All discs share one material, so each sets its own values just before it is drawn.
    this.disc.onBeforeRender = () => {
      blurMaterial.uniforms.uStrength!.value = smoothstep(BLUR[0], BLUR[1], this.rate);
      blurMaterial.uniforms.uTips!.value = tips;
      blurMaterial.uniformsNeedUpdate = true;
    };
    blades.add(this.disc);
  }

  run(speed: number, dt: number): void {
    this.turn(26 + speed * 0.16, dt);
  }

  /** The engine is dead: the blades slow down until one can count them. */
  coast(dt: number): void {
    this.turn(damp(this.rate, WINDMILL, 0.9, dt), dt);
  }

  private turn(rate: number, dt: number): void {
    this.rate = clamp(rate, 0, 60);
    this.disc.visible = this.rate > BLUR[0];
    this.blades.rotation.z += this.rate * dt;
  }
}
