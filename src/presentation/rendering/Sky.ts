import {
  BackSide,
  Color,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  Mesh,
  NoBlending,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  Vector4,
  PMREMGenerator,
  Scene,
  type Texture,
  type WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';
import { createRandom } from '../../domain/shared/random';
import { CLOUD_TOP } from '../../domain/world/weather';
import type { Atmosphere } from './atmosphere';
import type { Light } from './Light';
import { castShade, shadeUniforms, strengthenShade, WIND, type CloudPuff } from './Shade';
import { Sprites } from './Sprites';
import type { Terrain } from '../../domain/world/Terrain';

export const FOG_NEAR = 1400;
export const FOG_FAR = 6800;
const SHADOW_REACH = 170;
/** Heads of cloud in a storm. */
const WISPS = 400;

/** Sky dome, sun, fog and clouds. */
export class Sky {
  readonly group = new Group();
  readonly sunDirection = new Vector3(0, 1, 0);
  readonly horizon = new Color();
  private readonly dome: Mesh<SphereGeometry, ShaderMaterial>;
  private readonly sun = new DirectionalLight();
  private readonly ambient = new HemisphereLight();
  private readonly clouds: Sprites;

  private readonly fog = new Fog(0);
  /** What polished metal reflects, for every light of the day. */
  private reflections: { readonly light: Light; readonly target: WebGLRenderTarget }[] = [];
  private readonly reflector: PMREMGenerator;

  constructor(
    private readonly scene: Scene,
    webgl: WebGLRenderer,
    weakDevice: boolean,
    detail: Texture,
  ) {
    this.clouds = new Sprites(900, 90, { detail, sunDirection: this.sunDirection, simple: weakDevice });
    const shadowMapSize = weakDevice ? 1024 : 2048;
    this.reflector = new PMREMGenerator(webgl);
    this.dome = new Mesh(
      new SphereGeometry(9000, 32, 16),
      new ShaderMaterial({
        side: BackSide,
        depthWrite: false,
        // It covers everything, but has to come after land and clouds.
        transparent: true,
        blending: NoBlending,
        uniforms: {
          uZenith: { value: new Color() },
          uHorizon: { value: this.horizon },
          uSun: { value: new Color() },
          uGlare: { value: 1 },
          uSunDirection: { value: this.sunDirection },
          uStars: { value: 0 },
          uCirrus: { value: new Color() },
          uDetail: { value: detail },
          uGround: { value: new Vector4() },
        },
        vertexShader: /* glsl */ `
          varying vec3 vDirection;
          void main() {
            vDirection = position;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uZenith;
          uniform vec3 uHorizon;
          uniform vec3 uSun;
          uniform float uGlare;
          uniform vec3 uSunDirection;
          uniform float uStars;
          uniform vec3 uCirrus;
          uniform sampler2D uDetail;
          /** Colour, and 1 in w while the surroundings are drawn for reflections. */
          uniform vec4 uGround;
          varying vec3 vDirection;

          /** At most one star in every cell of a grid around the camera. */
          float stars(vec3 d) {
            vec3 p = d * 70.0;
            vec3 cell = floor(p);
            vec3 random = fract(sin(vec3(
              dot(cell, vec3(127.1, 311.7, 74.7)),
              dot(cell, vec3(269.5, 183.3, 246.1)),
              dot(cell, vec3(113.5, 271.9, 124.6)))) * 43758.5453);
            float reach = length(p - cell - 0.25 - random * 0.5);
            return step(0.86, random.x) * smoothstep(0.17, 0.03, reach) * (0.35 + 0.65 * random.y);
          }

          void main() {
            vec3 d = normalize(vDirection);
            float height = max(d.y, 0.0);
            // Under a closed layer of cloud only a strip is left, as grey as the haze in front of it.
            vec3 colour = mix(uHorizon, uZenith, (1.0 - pow(1.0 - height, 3.2)) * uGlare);
            float toSun = max(dot(d, uSunDirection), 0.0);
            colour += uSun * (pow(toSun, 7.0) * 0.22 + pow(toSun, 90.0) * 0.45) * uGlare;
            // Thin ice clouds very high up, drawn out by the wind.
            vec2 high = d.xz / (height + 0.16);
            float veil = texture2D(uDetail, high * vec2(0.035, 0.11)).r * 0.6 + texture2D(uDetail, high * vec2(0.13, 0.34) + 0.3).g * 0.4;
            veil = smoothstep(0.47, 0.78, veil) * smoothstep(0.05, 0.3, d.y) * 0.42 * uGlare;
            colour = mix(colour, uCirrus * (0.9 + 0.5 * pow(toSun, 6.0)), veil);
            colour = mix(colour, uSun * 1.25 + 0.2, smoothstep(0.9988, 0.9993, toSun) * uGlare);
            if (uStars > 0.0) colour += vec3(0.85, 0.92, 1.0) * stars(d) * uStars * smoothstep(0.04, 0.3, d.y);
            colour = mix(colour, uGround.rgb, uGround.w * smoothstep(0.0, -0.16, d.y));
            gl_FragColor = vec4(colour, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    );
    // Only where neither land nor clouds are in front of it. The sea shines through at its edges, so it comes later.
    this.dome.renderOrder = -5.5;

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    const { camera } = this.sun.shadow;
    Object.assign(camera, {
      left: -SHADOW_REACH,
      right: SHADOW_REACH,
      top: SHADOW_REACH,
      bottom: -SHADOW_REACH,
      near: 10,
      far: 1600,
    });
    this.sun.shadow.normalBias = 0.6;
    this.group.add(this.dome, this.ambient, this.sun, this.sun.target, this.clouds.mesh);
    this.clouds.mesh.renderOrder = 5;
  }

  /** `lights` are all that the day may bring, as in a storm. The first one is there at the beginning. */
  begin(terrain: Terrain, atmosphere: Atmosphere, lights: readonly [Light, ...Light[]], overcast: boolean): void {
    const elevation = (atmosphere.sunElevation * Math.PI) / 180;
    const azimuth = (atmosphere.sunAzimuth * Math.PI) / 180;
    this.sunDirection.set(
      Math.sin(azimuth) * Math.cos(elevation),
      Math.sin(elevation),
      -Math.cos(azimuth) * Math.cos(elevation),
    );
    this.scene.fog = this.fog;
    for (const { target } of this.reflections) target.dispose();
    this.reflections = lights.map((light) => ({ light, target: this.reflectionOf(light) }));
    this.paint(lights[0]);
    this.reflect(lights[0]);
    if (overcast) this.placeWisps(lights.at(-1)!);
    // In a storm there is no sun below the clouds, and above them they lie in the sun themselves.
    castShade(terrain, this.sunDirection, overcast ? [] : this.placeClouds(lights[0].cloudTop, lights[0].cloudBase));
  }

  /** Cheap enough for every frame. */
  paint(light: Light): void {
    this.horizon.copy(light.horizon);
    const { uniforms } = this.dome.material;
    uniforms.uZenith!.value.copy(light.zenith);
    uniforms.uSun!.value.copy(light.sun);
    uniforms.uGlare!.value = light.glare;
    uniforms.uCirrus!.value.copy(light.cloudTop);
    uniforms.uStars!.value = light.stars;
    this.sun.color.copy(light.sun);
    this.sun.intensity = light.sunIntensity;
    this.ambient.color.copy(light.skyLight);
    this.ambient.groundColor.copy(light.groundLight);
    this.ambient.intensity = light.ambientIntensity;
    strengthenShade(light.glare);
    this.fog.color.copy(light.horizon);
    this.fog.near = light.fogNear;
    this.fog.far = light.fogFar;
    this.clouds.setFog(this.horizon, light.fogNear * 1.6, light.fogFar * 1.25);
  }

  /** Chooses what polished metal reflects. */
  reflect(light: Light): void {
    const { texture } = this.reflections.find((reflection) => reflection.light === light)!.target;
    if (this.scene.environment !== texture) this.scene.environment = texture;
  }

  /**
   * `castShadow` would be the obvious switch, but it needs other shaders for every material, and compiling
   * them stops the game for half a second and more. So the light keeps its shadows, but nothing lies inside them.
   */
  set shadows(on: boolean) {
    const { shadow } = this.sun;
    shadow.autoUpdate = on;
    // The next update puts the real one back.
    if (!on) shadow.matrix.set(0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 1);
  }

  private reflectionOf(light: Light): WebGLRenderTarget {
    this.paint(light);
    // Polished metal needs a dark ground below the bright sky, or it looks like white paint.
    const ground = this.dome.material.uniforms.uGround!.value as Vector4;
    const { r, g, b } = light.groundLight.clone().lerp(light.deepWater, 0.45).multiplyScalar(0.5);
    ground.set(r, g, b, 1);
    const surroundings = new Scene();
    this.dome.position.set(0, 0, 0);
    surroundings.add(this.dome);
    const target = this.reflector.fromScene(surroundings, 0, 1, 20000);
    ground.w = 0;
    this.group.add(this.dome);
    this.scene.environmentIntensity = 0.62;
    return target;
  }

  /** Keeps the dome around the camera and the sharp shadows around what the player looks at. */
  follow(camera: Vector3, focus: Vector3): void {
    this.dome.position.copy(camera);
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).addScaledVector(this.sunDirection, 800);
  }

  /** The wind takes the clouds and their shadows along. */
  drift(dt: number): void {
    shadeUniforms.uCloudDrift.value.addScaledVector(WIND, dt);
  }

  private placeClouds(top: Color, base: Color): readonly CloudPuff[] {
    const random = createRandom(12);
    const colour = new Color();
    const puffs: { x: number; y: number; z: number; size: number; shade: number }[] = [];
    for (let c = 0; c < 62; c++) {
      const angle = random() * Math.PI * 2;
      const reach = Math.sqrt(random()) * 5600;
      const cx = Math.cos(angle) * reach;
      const cz = Math.sin(angle) * reach;
      const cy = 560 + random() * 420;
      const width = 90 + random() * 190;
      const count = 8 + Math.floor(random() * 6);
      for (let i = 0; i < count; i++) {
        const u = (i / (count - 1)) * 2 - 1;
        const lift = random() * (1 - u * u);
        puffs.push({
          x: cx + u * width,
          y: cy + lift * width * 0.36,
          z: cz + (random() - 0.5) * width * 0.7,
          size: width * (0.55 + random() * 0.4) * (1.15 - Math.abs(u) * 0.55),
          shade: lift,
        });
      }
    }
    puffs.slice(0, 900).forEach((p, i) => {
      colour.copy(base).lerp(top, 0.35 + p.shade * 0.65);
      this.clouds.set(i, p.x, p.y, p.z, p.size * 1.25, colour, 0.72, 0, random() * 6);
    });
    this.clouds.commit(Math.min(900, puffs.length));
    return puffs;
  }

  /** Heads of cloud that stick out of the closed layer, in the sun. */
  private placeWisps({ cloudTop, cloudBase }: Light): void {
    const random = createRandom(21);
    const colour = new Color();
    for (let i = 0; i < WISPS; i++) {
      const angle = random() * Math.PI * 2;
      const reach = Math.sqrt(random()) * 4600;
      const size = 110 + random() * 230;
      colour.copy(cloudBase).lerp(cloudTop, 0.55 + random() * 0.45);
      this.clouds.set(i, Math.cos(angle) * reach, CLOUD_TOP + size * 0.06, Math.sin(angle) * reach, size, colour, 0.85, 0, random() * 6);
    }
    this.clouds.commit(WISPS);
  }
}
