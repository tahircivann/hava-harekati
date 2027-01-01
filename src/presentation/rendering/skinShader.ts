import type { WebGLProgramParametersWithUniforms } from 'three';

/** Places on one aircraft that can show a hit. */
export const MAX_HITS = 6;

/**
 * The skin of an aircraft: panels, rivets, dirt, camouflage, chipped paint, soot and damage.
 * Everything is worked out in the space of the aircraft at rest (`aPlace`, `aFace`), not of the
 * part: so the wing and its flap agree, and damage stays on the metal when the flap moves.
 *
 * FINE_SKIN adds what only strong devices draw: rivets, uneven sheet metal, soot in fine streaks.
 */
export const paintSkin = ({ vertexShader, fragmentShader }: { vertexShader: string; fragmentShader: string }): Pick<WebGLProgramParametersWithUniforms, 'vertexShader' | 'fragmentShader'> => ({
  vertexShader: vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec2 aFinish;\nattribute vec3 aPlace;\nattribute vec3 aFace;\nvarying vec2 vFinish;\nvarying vec3 vPlace;\nvarying vec3 vFace;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFinish = aFinish;\nvPlace = aPlace;\nvFace = aFace;'),
  fragmentShader: fragmentShader
    .replace('#include <common>', `#include <common>\n${TOOLS}`)
    .replace('#include <color_fragment>', `#include <color_fragment>\n${SKIN}`)
    .replace('#include <roughnessmap_fragment>', `
      float roughnessFactor = clamp(vFinish.x + painted * ((wear.g - 0.5) * 0.5 + panels * 0.2 + bare * (0.05 + (plateLuck - 0.5) * 0.14)), 0.05, 1.0);
      roughnessFactor = mix(mix(roughnessFactor, 0.5, max(bared, rim)), 0.92, max(sooty, hole));`)
    .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = max(mix(painted * 0.12, 0.85, bare), 0.6 * max(bared, rim)) * (1.0 - max(sooty, hole));')
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${UNEVEN}`)
    .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vColor.rgb * (vFinish.y * uGlow * 1.6);'),
});

const TOOLS = /* glsl */ `
  uniform float uGlow;
  uniform sampler2D uDetail;
  /** Where soot starts: xyz, and 1 in w if the other side has the same. */
  uniform vec4 uExhaust;
  uniform vec4 uGuns;
  uniform float uDamage;
  /** Place and radius. */
  uniform vec4 uHits[${MAX_HITS}];
  /** Letters above, number below. */
  uniform sampler2D uMarks;
  /** Middle (z, y) on the side of the hull, and 1 / size. */
  uniform vec4 uLetters;
  uniform vec4 uNumber;
  uniform vec3 uInk;
  varying vec2 vFinish;
  varying vec3 vPlace;
  varying vec3 vFace;

  const vec2 PANEL = vec2(0.92, 1.18);

  vec2 onSkin(vec3 v, bool level, bool upright) {
    return level ? v.xz : upright ? v.zy : v.xy;
  }
  float chance(vec2 cell) {
    return fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
  }
  /** What the airflow makes of something that leaks: it widens and fades on its way to the tail. */
  float plume(vec3 from, float width, float reach) {
    float wide = width + max(from.z, 0.0) * 0.07;
    return (1.0 - smoothstep(wide * 0.2, wide, length(from.xy))) * smoothstep(-width, width, from.z) * (1.0 - smoothstep(reach * 0.15, reach, from.z));
  }
  vec3 fromSource(vec4 source) {
    return vec3(mix(vPlace.x, abs(vPlace.x), source.w), vPlace.yz) - source.xyz;
  }`;

const SKIN = /* glsl */ `
  float painted = step(0.25, vFinish.x) * step(vFinish.x, 0.5);
  float bare = painted * step(vFinish.x, 0.35);
  float coated = painted * step(0.475, vFinish.x);
  float camouflage = painted * step(0.43, vFinish.x) - coated;
  vec3 facing = abs(vFace);
  bool level = facing.y > max(facing.x, facing.z);
  bool upright = !level && facing.x > facing.z;
  vec2 skin = onSkin(vPlace, level, upright);
  float pixel = length(fwidth(vPlace));
  #ifdef FINE_SKIN
    // Told how large a pixel is, or the texture blurs into a line of dots where the projection jumps.
    vec2 skinX = onSkin(dFdx(vPlace), level, upright);
    vec2 skinY = onSkin(dFdy(vPlace), level, upright);
    vec4 wear = textureGrad(uDetail, skin * 0.13, skinX * 0.13, skinY * 0.13);
    vec4 fine = textureGrad(uDetail, skin * 0.7, skinX * 0.7, skinY * 0.7);
  #else
    vec4 wear = texture2D(uDetail, skin * 0.13);
    vec4 fine = texture2D(uDetail, skin * 0.7);
  #endif
  vec2 plate = floor(skin / PANEL);
  float plateLuck = chance(plate);
  vec2 seam = abs(fract(skin / PANEL - 0.5) - 0.5) * PANEL;
  float toSeam = min(seam.x, seam.y);
  float panels = (1.0 - smoothstep(0.004, 0.004 + pixel * 0.7, toSeam)) * clamp(0.035 / pixel, 0.0, 1.0);
  // Radar must not find an edge: the plates are filled and coated.
  panels *= 1.0 - coated * 0.72;
  float dirt = smoothstep(0.46, 0.74, wear.r) * 0.2 + (0.5 - fine.g) * 0.22;

  // Two tones with a soft sprayed edge, not on the pale underside.
  float patch_ = texture2D(uDetail, vPlace.xz * vec2(0.1, 0.075) + 0.37).r * 0.8 + wear.g * 0.2;
  vec3 dark = diffuseColor.rgb * vec3(0.45, 0.52, 0.52);
  diffuseColor.rgb = mix(diffuseColor.rgb, dark, camouflage * smoothstep(0.485, 0.515, patch_));
  // No two plates have seen the same sun.
  diffuseColor.rgb *= 1.0 + painted * (plateLuck - 0.5) * 0.09 * (1.0 - coated * 0.7);
  diffuseColor.rgb *= 1.0 - mix(dirt * 1.1, dirt + panels * 0.3, painted);

  #ifdef FINE_SKIN
    // A row on each side of a seam. Gone before the rivets get as small as a pixel.
    float close = 1.0 - smoothstep(0.008, 0.019, pixel);
    if (close > 0.0) {
      vec2 along = (fract(skin / 0.09) - 0.5) * 0.09;
      float rivet = min(length(vec2(seam.x - 0.035, along.y)), length(vec2(seam.y - 0.035, along.x)));
      diffuseColor.rgb *= 1.0 - (painted - coated) * close * 0.35 * (1.0 - smoothstep(0.006, 0.006 + pixel, rivet));
    }
  #endif

  // The sun bleaches what faces it, and the airflow draws dirt and oil back from every seam across it.
  float light = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
  // Not the pilots' own colours: one must still tell them apart.
  float strongest = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
  float pure = (strongest - min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b))) / max(strongest, 0.001) * smoothstep(0.2, 0.45, strongest);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(light) * 1.25 + 0.015, painted * (1.0 - bare) * (1.0 - coated * 0.6) * (1.0 - 0.85 * pure) * (0.1 + 0.2 * smoothstep(0.2, 0.9, vFace.y)) * (0.5 + wear.r));
  float behind = fract(vPlace.z / PANEL.y) * PANEL.y;
  #ifdef FINE_SKIN
    vec2 windX = vec2(level ? dFdx(vPlace.x) : dFdx(vPlace.y), dFdx(vPlace.z)) * vec2(1.7, 0.09);
    vec2 windY = vec2(level ? dFdy(vPlace.x) : dFdy(vPlace.y), dFdy(vPlace.z)) * vec2(1.7, 0.09);
    vec4 drawnOut = textureGrad(uDetail, vec2(level ? vPlace.x : vPlace.y, vPlace.z) * vec2(1.7, 0.09), windX, windY);
  #else
    vec4 drawnOut = wear;
  #endif
  diffuseColor.rgb *= 1.0 - (painted - coated * 0.6) * 0.34 * exp(-behind * 3.2) * smoothstep(0.42, 0.68, drawnOut.g);
  // Sheets of bare metal come from different mills.
  diffuseColor.rgb *= 1.0 + bare * (plateLuck - 0.5) * 0.28;

  // Letters and number, brushed on by hand and as worn as the paint below them.
  {
    vec2 sideX = dFdx(vPlace.zy);
    vec2 sideY = dFdy(vPlace.zy);
    vec2 offNumber = (vPlace.zy - uNumber.xy) * uNumber.zw;
    bool small = max(abs(offNumber.x), abs(offNumber.y)) < 0.5;
    vec4 where = small ? uNumber : uLetters;
    vec2 at = (vPlace.zy - where.xy) * where.zw;
    // Engines on the wings stay blank.
    if (max(abs(at.x), abs(at.y)) < 0.5 && facing.x > 0.25 && abs(vPlace.x) < 2.3) {
      at.x *= vFace.x > 0.0 ? -1.0 : 1.0;
      vec2 flip = vec2(1.0, 0.5) * where.zw;
      float ink = textureGrad(uMarks, vec2(at.x + 0.5, at.y * 0.5 + (small ? 0.25 : 0.75)), sideX * flip, sideY * flip).r;
      ink *= painted * smoothstep(0.25, 0.5, facing.x) * (1.0 - 0.75 * smoothstep(0.55, 0.68, fine.r * 0.65 + wear.g * 0.35));
      diffuseColor.rgb = mix(diffuseColor.rgb, uInk * (0.85 + wear.r * 0.3), ink * 0.9);
    }
  }

  // Wind and boots take the paint off where the skin meets the air and around the seams.
  float worn = fine.r * 0.7 + wear.g * 0.3 + smoothstep(0.4, 0.95, -vFace.z) * 0.11 + (1.0 - smoothstep(0.0, 0.08, toSeam)) * 0.09;
  float bared = painted * (1.0 - bare) * (1.0 - coated) * smoothstep(0.725, 0.755, worn);

  #ifdef FINE_SKIN
    // Scratches from boots, tools and hail run with the wind.
    float scratch = smoothstep(0.66, 0.7, drawnOut.r) * smoothstep(0.5, 0.62, wear.b) * clamp(0.02 / pixel, 0.0, 1.0);
    bared = max(bared, scratch * 0.7 * (painted - coated) * (1.0 - bare));
  #endif

  // Around the hull without a jump, unlike the projection above.
  float around = abs(vPlace.x) - vPlace.y;
  float sooty = plume(fromSource(uExhaust), 0.3, 5.0) * 0.95;
  #ifdef FINE_SKIN
    float streaks = texture2D(uDetail, vec2(around * 0.8, vPlace.z * 0.06)).g;
    sooty += plume(fromSource(uGuns), 0.16, 3.8) * 0.6;
  #else
    float streaks = wear.g;
  #endif
  sooty *= painted * smoothstep(0.15, 0.65, streaks);

  float hole = 0.0;
  float rim = 0.0;
  if (uDamage > 0.0) {
    float hit = 0.0;
    float smear = 0.0;
    for (int i = 0; i < ${MAX_HITS}; i++) {
      vec3 from = vPlace - uHits[i].xyz;
      float size = uHits[i].w;
      hit = max(hit, 1.0 - smoothstep(size * 0.3, size, length(from)));
      smear = max(smear, plume(from, size * 0.55, 1.0 + size * 3.0));
    }
    // One possible hole in each cell. The nearer to a hit, the more of them are there.
    vec2 cell = floor(skin / 0.21);
    float luck = chance(cell + 7.0);
    vec2 off = (fract(skin / 0.21) - 0.5 - (vec2(fract(luck * 37.0), fract(luck * 91.0)) - 0.5) * 0.55) * 0.21;
    float gap = length(off) + (fine.g - 0.5) * 0.05;
    float radius = 0.045 * painted * smoothstep(luck, luck + 0.35, hit * 0.85) * (0.6 + 0.6 * fract(luck * 13.0));
    float seen = clamp(radius * 1.5 / pixel, 0.0, 1.0);
    hole = (1.0 - smoothstep(radius - pixel * 0.5, radius + pixel * 0.5, gap)) * seen;
    rim = (1.0 - smoothstep(radius * 1.2, radius * 1.35 + pixel, gap)) * seen * (1.0 - hole) * smoothstep(0.35, 0.6, fine.r);

    vec4 burn = texture2D(uDetail, vec2(around, vPlace.z + vPlace.x * 0.6) * vec2(0.16, 0.1));
    // On a few plates the heat has blistered the paint.
    float stripped = step(1.0 - uDamage * 0.3, chance(plate + 31.0)) * smoothstep(0.51, 0.55, wear.r * 0.5 + fine.r * 0.5 + uDamage * 0.04);
    stripped *= painted * (1.0 - bare);
    bared = max(bared, stripped);
    float limit = mix(0.72, 0.4, uDamage);
    float scorch = smoothstep(limit, limit + 0.2, burn.g * 0.8 + fine.g * 0.2 + hit * 0.1);
    float solid = step(0.2, vFinish.x);
    sooty = max(max(sooty, stripped * 0.75 * (1.0 - smoothstep(0.3, 0.7, fine.g))), solid * max(scorch * 0.85, max(smear * smoothstep(0.1, 0.5, streaks), hit * 0.6) * 0.9));
  }
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.31, 0.32), bared);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.022, 0.019, 0.017), sooty);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.5, 0.48), rim);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.004), hole);`;

/** Sheet metal is never flat: every plate sits a little differently and has its own dents. */
const UNEVEN = /* glsl */ `
  #ifdef FINE_SKIN
  {
    vec2 slope = painted * ((0.5 - wear.ba) * 0.09 + (vec2(plateLuck, fract(plateLuck * 57.0)) - 0.5) * 0.03);
    vec3 rise = level ? vec3(slope.x, 0.0, slope.y) : upright ? vec3(0.0, slope.y, slope.x) : vec3(slope, 0.0);
    // From the space of the aircraft to the screen, whatever way the part is turned.
    vec3 right = dFdx(-vViewPosition);
    vec3 up = dFdy(-vViewPosition);
    vec3 a = cross(up, normal);
    vec3 b = cross(normal, right);
    float area = dot(right, a) * faceDirection;
    normal = normalize(normal - (dot(rise, dFdx(vPlace)) * a + dot(rise, dFdy(vPlace)) * b) * sign(area) / max(abs(area), 1e-10));
  }
  #endif`;
