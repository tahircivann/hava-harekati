import { ShaderChunk } from 'three';

/**
 * Air between the camera and what it sees. Haze starts gently, is bluer in the middle distance and
 * glows towards the sun. Shared by three's own materials and the hand-written sea.
 */
export const HAZE = /* glsl */ `
  float hazeAmount(float depth, float near, float far) {
    return max(smoothstep(near, far, depth), 0.7 * (1.0 - exp(-pow(depth / (far * 0.8), 1.7))));
  }
  vec3 hazeColour(vec3 horizon, vec3 glow, float toSun, float amount) {
    return horizon * mix(vec3(0.74, 0.87, 1.05), vec3(1.0), smoothstep(0.0, 0.8, amount)) + glow * pow(max(toSun, 0.0), 7.0);
  }
`;

/** Call before the first material is compiled. */
export const installHaze = (): void => {
  ShaderChunk.fog_pars_fragment = /* glsl */ `
    #ifdef USE_FOG
      uniform vec3 fogColor;
      varying float vFogDepth;
      uniform float fogNear;
      uniform float fogFar;
      ${HAZE}
    #endif`;
  // Three adds fog after tone mapping, where it would not match the sky. Here it comes first.
  const toneMapping = ShaderChunk.tonemapping_fragment;
  ShaderChunk.fog_fragment = '';
  ShaderChunk.tonemapping_fragment = /* glsl */ `
    #ifdef USE_FOG
      float haze = hazeAmount(vFogDepth, fogNear, fogFar);
      vec3 hazeGlow = vec3(0.0);
      float hazeToSun = 0.0;
      #if (defined(LAMBERT) || defined(STANDARD)) && NUM_DIR_LIGHTS > 0
        hazeGlow = directionalLights[0].color * 0.08;
        hazeToSun = dot(normalize(-vViewPosition), directionalLights[0].direction);
      #endif
      gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeColour(sRGBTransferEOTF(vec4(fogColor, 1.0)).rgb, hazeGlow, hazeToSun, haze), haze);
    #endif
    ${toneMapping}`;
};
