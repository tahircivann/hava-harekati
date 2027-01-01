import { ShaderChunk } from 'three';

/**
 * Air between the camera and what it sees. Haze starts gently, is bluer in the middle distance and
 * glows towards the sun. It lies low: valleys fill up with it, and from high up one sees farther. Shared by three's own materials and the hand-written sea.
 */
export const HAZE = /* glsl */ `
  /** How thick the air is on the way from one height to another. About 1 between an aircraft and the ground. */
  float airBetween(float from, float to) {
    float rise = (to - from) / 420.0;
    return 1.5 * exp(-max(from, 0.0) / 420.0) * (abs(rise) < 0.01 ? 1.0 : (1.0 - exp(-rise)) / rise);
  }
  float hazeAmount(float depth, float near, float far, float air) {
    return max(smoothstep(near, far, depth), 0.74 * (1.0 - exp(-air * pow(depth / (far * 0.76), 1.6))));
  }
  vec3 hazeColour(vec3 horizon, vec3 glow, float toSun, float amount) {
    return horizon * mix(vec3(0.74, 0.87, 1.05), vec3(1.0), smoothstep(0.0, 0.8, amount)) + glow * pow(max(toSun, 0.0), 7.0);
  }
`;

/**
 * The colours of a photograph: calmer than paint from the tube, warm in the light and cool in the
 * shade. Everything that is drawn ends with this, and the light for reflections does not.
 */
const GRADE = /* glsl */ `
  #ifdef TONE_MAPPING
    float gradeLight = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
    gl_FragColor.rgb = mix(vec3(gradeLight), gl_FragColor.rgb, 0.88) * mix(vec3(0.95, 0.99, 1.04), vec3(1.02, 1.0, 0.97), smoothstep(0.03, 0.55, gradeLight));
  #endif`;

/** Call before the first material is compiled. */
export const installHaze = (): void => {
  ShaderChunk.fog_pars_fragment = /* glsl */ `
    #ifdef USE_FOG
      uniform vec3 fogColor;
      varying float vFogDepth;
      varying float vFogAir;
      uniform float fogNear;
      uniform float fogFar;
      ${HAZE}
    #endif`;
  ShaderChunk.fog_pars_vertex = /* glsl */ `
    #ifdef USE_FOG
      varying float vFogDepth;
      varying float vFogAir;
      ${HAZE}
    #endif`;
  ShaderChunk.fog_vertex = /* glsl */ `
    #ifdef USE_FOG
      vFogDepth = -mvPosition.z;
      vFogAir = airBetween(cameraPosition.y, cameraPosition.y + dot(viewMatrix[1].xyz, mvPosition.xyz));
    #endif`;
  // Three adds fog after tone mapping, where it would not match the sky. Here it comes first.
  const toneMapping = ShaderChunk.tonemapping_fragment;
  ShaderChunk.fog_fragment = '';
  ShaderChunk.tonemapping_fragment = /* glsl */ `
    #ifdef USE_FOG
      float haze = hazeAmount(vFogDepth, fogNear, fogFar, vFogAir);
      vec3 hazeGlow = vec3(0.0);
      float hazeToSun = 0.0;
      #if (defined(LAMBERT) || defined(STANDARD)) && NUM_DIR_LIGHTS > 0
        hazeGlow = directionalLights[0].color * 0.08;
        hazeToSun = dot(normalize(-vViewPosition), directionalLights[0].direction);
      #endif
      gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeColour(sRGBTransferEOTF(vec4(fogColor, 1.0)).rgb, hazeGlow, hazeToSun, haze), haze);
    #endif
    ${toneMapping}
    ${GRADE}`;
};
