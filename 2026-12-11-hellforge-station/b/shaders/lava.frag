// ============================================================================
// shaders/lava.frag
// Emissive lava fragment shader. Layered flowing domain-warped noise forms the
// molten interior; a ridged crust function cracks over the top; a heat gradient
// maps noise to colour; scrolling UVs animate the flow. Output is tone-mapped
// friendly HDR emissive that the bloom pass picks up.
//
// Uniforms: uTime (seconds), uFlow (flow speed multiplier), uHeat (0..1.5
// global heat bias). Varyings from the vertex stage: vUv, vWorldPos, vNormalW.
//
// UV contract: uv.x runs ACROSS the channel (0..1, edge-faded at the banks);
// uv.y runs ALONG the channel in channel-widths (unbounded — the flow field
// tiles freely along it). The edge fade must only ever touch uv.x: applying
// it to uv.y zeroed every fragment past one width of length, which rendered
// the foundry channels as flat black bands.
// ============================================================================

precision highp float;

uniform float uTime;
uniform float uFlow;
uniform float uHeat;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormalW;

// ------------------------------------------------------------------ noise --
// Hash-based value noise (cheap, stable, no textures required).
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Fractal brownian motion, 4 octaves.
float fbm(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8); // break grid alignment per octave
  for (int i = 0; i < 4; i++) {
    v += amp * vnoise(p);
    p = rot * p * 2.03 + 11.7;
    amp *= 0.5;
  }
  return v;
}

// Ridged noise: sharp creases at cell ridges, used for the crust cracks.
float ridged(vec2 p) {
  float v = 0.0;
  float amp = 0.55;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 3; i++) {
    float n = 1.0 - abs(vnoise(p) * 2.0 - 1.0);
    v += amp * n * n;
    p = rot * p * 2.13 + 4.7;
    amp *= 0.5;
  }
  return v;
}

// ------------------------------------------------------------- main shader --
void main() {
  vec2 uv = vUv;

  // Two flow layers scrolling in different directions give the churn.
  float t = uTime * 0.28 * uFlow;
  vec2 flowA = uv * vec2(3.0, 2.2) + vec2(t * 0.9, t * 0.35);
  vec2 flowB = uv * vec2(5.5, 3.6) - vec2(t * 0.6, t * 1.1);

  // Domain warp: B's noise bends A's coordinates, doubling apparent detail.
  float warpX = fbm(flowB + vec2(0.0, t * 0.5));
  float warpY = fbm(flowB + vec2(5.2, -t * 0.4));
  float molten = fbm(flowA + 1.9 * vec2(warpX, warpY));

  // Slow large-scale pulsing of overall heat.
  float pulse = 0.5 + 0.5 * sin(uTime * 0.7 + uv.x * 9.0 + uv.y * 3.0);

  // Crust: ridged cracks where ridged noise dips below a threshold.
  float crustField = ridged(uv * vec2(4.0, 2.8) + vec2(t * 0.15, -t * 0.1));
  // Crust is thinner where the molten flow is hottest.
  float crustThreshold = mix(0.34, 0.62, molten) + (uHeat - 1.0) * 0.25;
  float crust = smoothstep(crustThreshold - 0.06, crustThreshold + 0.06, crustField);
  crust = 1.0 - crust; // 1 = bare crust, 0 = open molten crack

  // Heat combines flow, pulse, and the uniform bias.
  float heat = clamp(molten * 0.85 + pulse * 0.25 + (uHeat - 1.0) * 0.6, 0.0, 2.0);

  // Heat gradient: white-hot core -> orange -> deep red -> near-black crust.
  vec3 cCore  = vec3(1.0, 0.93, 0.62) * 4.2;   // HDR: pushes past bloom threshold
  vec3 cHot   = vec3(1.0, 0.52, 0.10) * 2.4;
  vec3 cMid   = vec3(0.85, 0.18, 0.03) * 1.1;
  vec3 cCrust = vec3(0.055, 0.028, 0.018);

  vec3 color = mix(cMid, cHot, smoothstep(0.35, 0.8, heat));
  color = mix(color, cCore, smoothstep(0.8, 1.35, heat));
  // Crust plates: cool rock with a faint red rim glow at the crack edges.
  float rim = smoothstep(0.0, 0.35, crust) * (1.0 - smoothstep(0.5, 0.9, crust));
  vec3 crustCol = cCrust + vec3(0.9, 0.15, 0.02) * rim * heat * 0.9;
  color = mix(color, crustCol, crust);

  // Edge darkening from the normal facing (sides of the channel read cooler).
  float upness = clamp(vNormalW.y, 0.0, 1.0);
  color *= mix(0.55, 1.0, upness);

  // Fade ONLY across the banks (uv.x, 0..1) so the melt blends into the crust
  // lip geometry. uv.y runs the whole channel length and must stay untouched.
  float edgeMask = smoothstep(0.0, 0.07, uv.x) *
                   (1.0 - smoothstep(0.93, 1.0, uv.x));

  gl_FragColor = vec4(color * edgeMask, 1.0);
}