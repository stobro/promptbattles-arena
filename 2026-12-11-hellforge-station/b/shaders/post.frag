// ============================================================================
// shaders/post.frag
// Final composite pass. Runs after bloom on the LDR chain and provides:
//  - light exponential fog driven by the depth buffer, brightened with a
//    drifting ember sparkle so the air itself reads hot
//  - vignette
//  - chromatic hit flash (radial RGB channel split driven by uHit)
//  - a runaway-highlight knee: any pixel whose peak channel climbs past the
//    knee is compressed while keeping its hue, so stacked explosion lights,
//    muzzle fire and emissive floods can never wash the whole frame to white
//  - subtle film grain
//  - heat distortion at the screen edges
//
// Uniforms: uFogColor, uFogDensity, uHit, uVignette, uTime (as planned) plus
// tDiffuse, tDepth, uResolution, uNear, uFar, uGrain, uEmber (ember sparkle
// strength) wired by src/render/postfx.js.
// ============================================================================

precision highp float;

uniform sampler2D tDiffuse;
uniform sampler2D tDepth;
uniform vec2  uResolution;
uniform vec3  uFogColor;
uniform float uFogDensity;
uniform float uHit;
uniform float uVignette;
uniform float uTime;
uniform float uNear;
uniform float uFar;
uniform float uGrain;
uniform float uEmber;

varying vec2 vUv;

// ------------------------------------------------------------------ noise --
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Depth buffer sample -> linear view distance in world units.
float linearDist(vec2 uv) {
  float d = texture2D(tDepth, uv).x;
  float viewZ = (2.0 * uNear * uFar) /
                (uFar + uNear - (d * 2.0 - 1.0) * (uFar - uNear));
  return clamp(-viewZ, 0.0, 4000.0);
}

void main() {
  vec2 uv = vUv;
  vec2 center = uv - 0.5;
  float radial = length(center);

  // ------------------------------------------------------ heat distortion
  // Edges of the screen shimmer as if the air itself is scorched.
  float edge = smoothstep(0.25, 0.72, radial);
  vec2 heat;
  heat.x = sin(uv.y * 34.0 + uTime * 2.7) * 0.0022;
  heat.y = sin(uv.x * 29.0 - uTime * 2.1) * 0.0022;
  vec2 hotUv = uv + heat * edge;

  // ---------------------------------------------------- chromatic hit flash
  // Radial channel split, strongest at the screen edge; zero at rest.
  vec2 ca = center * uHit * 0.024;
  vec3 color;
  color.r = texture2D(tDiffuse, hotUv + ca).r;
  color.g = texture2D(tDiffuse, hotUv).g;
  color.b = texture2D(tDiffuse, hotUv - ca).b;

  // Tiny exposure lift on hit — a sting, never a screen wash.
  color += vec3(0.9, 0.55, 0.4) * uHit * 0.03;

  // ------------------------------------------------------------------- fog
  float dist = linearDist(uv);
  // Light exponential fog: squared exponent reads softer near, denser far.
  float fogAmt = 1.0 - exp(-pow(dist * uFogDensity, 1.55));
  fogAmt = clamp(fogAmt, 0.0, 1.0);

  // The fog itself is warm and alive: a slow breathing brightness...
  float breathe = 0.86 + 0.14 * sin(uTime * 0.8 + dist * 0.02);
  vec3 fogCol = uFogColor * breathe * 1.35;

  // ...and drifting embers sparkle inside it. Two layers of moving cells;
  // sparkle strength scales with fog amount so near geometry stays clean.
  float spark = 0.0;
  vec2 cell1 = floor(uv * uResolution / (2.5 + 5.0 * uv.y) + vec2(uTime * 9.0, uTime * 34.0));
  float h1 = hash12(cell1);
  float tw1 = 0.5 + 0.5 * sin(uTime * (4.0 + h1 * 12.0) + h1 * 60.0);
  spark += step(0.9965, h1) * tw1;

  vec2 cell2 = floor(uv * uResolution / 3.6 - vec2(uTime * 6.0, uTime * 21.0));
  float h2 = hash12(cell2 + 47.3);
  float tw2 = 0.5 + 0.5 * sin(uTime * (3.0 + h2 * 9.0) + h2 * 31.0);
  spark += step(0.9975, h2) * tw2 * 0.7;

  fogCol += vec3(1.0, 0.52, 0.14) * spark * uEmber * (0.35 + fogAmt);

  color = mix(color, fogCol, fogAmt);

  // --------------------------------------------------------------- vignette
  // Asymmetric, slightly bottom-weighted so the HUD band stays readable.
  vec2 vc = center * vec2(1.0, 1.15);
  float vig = 1.0 - smoothstep(0.42, 0.95, length(vc)) * uVignette;
  color *= vig;
  // Warm inner edge instead of dead black at the corners.
  color += uFogColor * (1.0 - vig) * 0.12;

  // --------------------------------------------- runaway highlight guard
  // Stacked explosion lights, muzzle fire and close detonations can push HDR
  // values far past the tone mapper's shoulder, which bleaches whole regions
  // to pure white. Compress anything above the knee while preserving hue so
  // every flash stays a bright COLOURED flare — never a white-out. ACES then
  // maps the compressed peaks to at most a partial-white highlight.
  float peak = max(color.r, max(color.g, color.b));
  if (peak > 1.35) {
    color *= (1.35 + (peak - 1.35) * 0.2) / peak;
  }

  // ----------------------------------------------------------------- grain
  float g = hash12(uv * uResolution + fract(uTime) * 173.0) - 0.5;
  color += g * uGrain;

  gl_FragColor = vec4(color, 1.0);
}