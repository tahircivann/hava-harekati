/**
 * Volcanic ash in coloured layers: cream, ochre and rose, bleached where the rain runs down. Used for
 * the ground and for the rock towers, so that one seems to grow out of the other. `grain` is 0..1.
 */
export const TUFF = /* glsl */ `
  vec3 tuffAt(float height, float grain) {
    float bed = height * 0.15 + (grain - 0.5) * 4.6;
    float thin = 0.5 + 0.5 * sin(bed);
    float thick = 0.5 + 0.5 * sin(height * 0.037 + (grain - 0.5) * 2.2 + 0.6);
    vec3 pale = mix(vec3(0.47, 0.335, 0.215), vec3(0.57, 0.44, 0.31), thin);
    vec3 warm = mix(vec3(0.50, 0.235, 0.145), vec3(0.56, 0.325, 0.19), thin);
    return mix(pale, warm, smoothstep(0.42, 0.92, thick)) * (0.9 + 0.2 * smoothstep(0.2, 0.9, thin));
  }
`;
