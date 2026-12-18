// HOME BY SIX — all GLSL, shared by rendering and effects.
// Every shader writes linear HDR colour; tone mapping happens once, in the output pass.
//
// Blending conventions:
//   SKY, GRID, FIREBALL  normal blending (FIREBALL and GRID transparent, depthWrite off).
//   SHOCKRING, BEAM, SHOCKDOME  THREE.AdditiveBlending; rgb is already weighted, alpha is 1.
//   PARTICLE  premultiplied: use { transparent: true, premultipliedAlpha: true, depthWrite: false }.
//             A particle is additive when its iFx.x (or the uAdditive uniform) is 1.

import * as THREE from 'three';

// Layout of the particle atlas drawn by textures.js ('particleAtlas'). Frame 0 is the top-left
// cell of the canvas, frames run left to right, then down. Cells are white with alpha.
export const PARTICLE_ATLAS = {
  cols: 4,
  rows: 4,
  frames: {
    soft: 0, smokeA: 1, smokeB: 2, smokeC: 3,
    spark: 4, flare: 5, ring: 6, dust: 7,
    paper: 8, leaf: 9, casing: 10, shard: 11,
    steam: 12, ember: 13, muzzle: 14, bokeh: 15
  }
};

// ------------------------------------------------------------------ noise
export const NOISE_GLSL = /* glsl */ `
float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}
float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float hash31(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float vnoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(i);
  float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
  float x00 = mix(n000, n100, u.x);
  float x10 = mix(n010, n110, u.x);
  float x01 = mix(n001, n101, u.x);
  float x11 = mix(n011, n111, u.x);
  return mix(mix(x00, x10, u.y), mix(x01, x11, u.y), u.z);
}
float fbm(vec2 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 5; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return s;
}
float fbm3(vec3 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise3(p);
    p = p * 2.02 + vec3(11.3, 7.7, 5.1);
    a *= 0.5;
  }
  return s;
}
`;

// ------------------------------------------------------------------ sky dome
// A large inward-facing sphere centred on the camera (side: BackSide, depthWrite: false,
// frustumCulled: false). uSunDir is the visible sun or moon, which sits behind the action.
export const SKY_SHADER = {
  uniforms: () => ({
    uTime: { value: 0 },
    uZenith: { value: new THREE.Color(0x2f5fd8) },
    uHorizon: { value: new THREE.Color(0xffc9a0) },
    uGround: { value: new THREE.Color(0xd9a8e0) },
    uSunDir: { value: new THREE.Vector3(0.42, 0.2, -0.88).normalize() },
    uSunColor: { value: new THREE.Color(0xfff0c0) },
    uSunSize: { value: 0.07 },
    uSunGlow: { value: 1.0 },
    uCloudLit: { value: new THREE.Color(0xfff1dc) },
    uCloudShade: { value: new THREE.Color(0xb48ad0) },
    uCloudAmount: { value: 0.55 },
    uCloudSpeed: { value: 0.006 },
    uSmokeColor: { value: new THREE.Color(0x4a3560) },
    uFireGlow: { value: new THREE.Color(0xff8a2a) },
    uSmokeAmount: { value: 0.75 },
    uStars: { value: 0 },
    uBlast: { value: 0 },
    uBlastAz: { value: 0 }
  }),
  vertexShader: /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_Position.z = gl_Position.w * 0.99999;
}
`,
  fragmentShader: /* glsl */ `
uniform float uTime;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunSize;
uniform float uSunGlow;
uniform vec3 uCloudLit;
uniform vec3 uCloudShade;
uniform float uCloudAmount;
uniform float uCloudSpeed;
uniform vec3 uSmokeColor;
uniform vec3 uFireGlow;
uniform float uSmokeAmount;
uniform float uStars;
uniform float uBlast;
uniform float uBlastAz;
varying vec3 vDir;
${NOISE_GLSL}
void main() {
  vec3 d = normalize(vDir);
  float y = d.y;
  float az = atan(d.x, -d.z);
  vec3 sd = normalize(uSunDir);
  float sunAz = atan(sd.x, -sd.z);
  float sdot = max(dot(d, sd), 0.0);

  // painterly gradient: blue to purple overhead, warm band at the horizon
  float t = clamp(y, 0.0, 1.0);
  vec3 col = mix(uHorizon, uZenith, pow(t, 0.5));
  col += uHorizon * exp(-abs(y) * 8.0) * 0.35;
  col = mix(col, uGround, smoothstep(0.0, 0.22, -y));

  // stars
  if (uStars > 0.001) {
    vec2 sp = vec2(az * 60.0, y * 90.0);
    vec2 id = floor(sp);
    vec2 f = fract(sp) - 0.5;
    float h = hash21(id);
    float tw = 0.6 + 0.4 * sin(uTime * (1.0 + h * 3.0) + h * 40.0);
    float star = step(0.93, h) * (1.0 - smoothstep(0.0, 0.32, length(f))) * tw;
    col += vec3(0.9, 0.95, 1.2) * star * uStars * smoothstep(0.08, 0.4, y);
  }

  // sun: disc and two glows
  float disc = smoothstep(cos(uSunSize), cos(uSunSize * 0.8), sdot);
  col += uSunColor * (pow(sdot, 12.0) * 0.35 + pow(sdot, 90.0) * 0.9) * uSunGlow;
  col = mix(col, uSunColor * 6.0, disc);

  // drifting clouds, two-tone, lit from the sun's side
  vec2 cuv = vec2(az * 1.7 + uTime * uCloudSpeed, y * 5.0);
  float c1 = fbm(cuv * 1.3 + vec2(0.0, 3.7));
  float c2 = fbm(cuv * 3.4 + vec2(uTime * uCloudSpeed * 1.8, 1.3));
  float dens = c1 * 0.72 + c2 * 0.38;
  float thr = 1.0 - uCloudAmount * 0.72;
  float cmask = smoothstep(0.02, 0.16, y) * (1.0 - smoothstep(0.42, 0.85, y));
  float cov = smoothstep(thr, thr + 0.2, dens) * cmask;
  vec2 toSun = normalize(vec2(sunAz - az, (sd.y - y) * 2.5) + vec2(0.0001, 0.0001));
  float c1s = fbm((cuv + toSun * 0.09) * 1.3 + vec2(0.0, 3.7));
  float lit = smoothstep(0.15, 0.85, clamp(0.55 + (c1 - c1s) * 5.0, 0.0, 1.0));
  vec3 ccol = mix(uCloudShade, uCloudLit, lit) + uSunColor * pow(sdot, 5.0) * 0.25;
  col = mix(col, ccol, cov * 0.92 * (1.0 - disc));

  // smoke plumes rising from the burning city
  float sel = vnoise(vec2(az * 3.3 + 11.0, 0.37));
  float plume = smoothstep(0.5, 0.78, sel);
  float billow = fbm(vec2(az * 10.0 + sin(y * 9.0 + az * 4.0) * 0.35, y * 8.0 - uTime * 0.14));
  float pm = plume * smoothstep(-0.04, 0.03, y) * (1.0 - smoothstep(0.12, 0.6, y));
  pm *= smoothstep(0.32, 0.62, billow + plume * 0.3 - y * 0.5);
  vec3 smoke = mix(uSmokeColor, uFireGlow, exp(-max(y, 0.0) * 16.0) * 0.85);
  col = mix(col, smoke, pm * uSmokeAmount);

  // a distant explosion lights the horizon
  float bd = (az - uBlastAz) * 3.0;
  col += uFireGlow * exp(-bd * bd) * exp(-abs(y) * 6.0) * uBlast * 2.0;

  // brush texture
  col *= 0.97 + 0.06 * fbm(vec2(az * 14.0, y * 30.0));

  gl_FragColor = vec4(col, 1.0);
}
`
};

// ------------------------------------------------------------------ neon grid
// A big plane in XZ (transparent, depthWrite off). Two interleaved grids, red and blue, as on the box.
export const GRID_SHADER = {
  uniforms: () => ({
    uTime: { value: 0 },
    uColorA: { value: new THREE.Color(0xff2a3a) },
    uColorB: { value: new THREE.Color(0x2a7bff) },
    uCell: { value: 4.0 },
    uLineWidth: { value: 0.045 },
    uIntensity: { value: 1.0 },
    uFadeNear: { value: 60 },
    uFadeFar: { value: 420 },
    uPulse: { value: 0.35 },
    uBaseColor: { value: new THREE.Color(0x0e1040) },
    uBaseAlpha: { value: 0.85 },
    uHorizonColor: { value: new THREE.Color(0xa83ad0) },
    uScroll: { value: new THREE.Vector2(0, 0) }
  }),
  vertexShader: /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`,
  fragmentShader: /* glsl */ `
uniform float uTime;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uCell;
uniform float uLineWidth;
uniform float uIntensity;
uniform float uFadeNear;
uniform float uFadeFar;
uniform float uPulse;
uniform vec3 uBaseColor;
uniform float uBaseAlpha;
uniform vec3 uHorizonColor;
uniform vec2 uScroll;
varying vec3 vWorld;

// Anti-aliased grid lines that dissolve into an even haze instead of moire in the distance.
float gridMask(vec2 p, float lineWidth, out float glow) {
  vec2 dv = fwidth(p) + vec2(0.000001);
  vec2 drawW = clamp(vec2(lineWidth), dv, vec2(0.5));
  vec2 aa = dv * 1.5;
  vec2 g = 1.0 - abs(fract(p) * 2.0 - 1.0);
  vec2 m = 1.0 - smoothstep(drawW - aa, drawW + aa, g);
  m *= clamp(vec2(lineWidth) / drawW, 0.0, 1.0);
  m = mix(m, vec2(lineWidth), clamp(dv * 2.0 - 1.0, 0.0, 1.0));
  vec2 gl2 = exp(-g * g * 26.0) * (1.0 - clamp(dv * 3.0, 0.0, 1.0));
  glow = max(gl2.x, gl2.y);
  return mix(m.x, 1.0, m.y);
}

void main() {
  vec2 p = (vWorld.xz + uScroll) / uCell;
  float glowA = 0.0;
  float glowB = 0.0;
  float a = gridMask(p, uLineWidth, glowA);
  float b = gridMask(p + vec2(0.5), uLineWidth, glowB);

  float dist = length(vWorld.xz - cameraPosition.xz);
  float fade = 1.0 - smoothstep(uFadeNear, uFadeFar, dist);
  float pulse = 1.0 + uPulse * (0.5 + 0.5 * sin(dist * 0.12 - uTime * 2.6));

  vec3 neon = uColorA * (a * 2.4 + glowA * 0.55) + uColorB * (b * 2.4 + glowB * 0.55);
  neon *= uIntensity * pulse;
  float lineA = clamp(max(a, b) + max(glowA, glowB) * 0.5, 0.0, 1.0);

  vec3 col = uBaseColor * (1.0 - lineA) + neon;
  col = mix(uHorizonColor * (0.6 + 0.4 * uIntensity), col, fade);
  float alpha = mix(uBaseAlpha, 1.0, lineA) * smoothstep(0.0, 0.25, fade);
  gl_FragColor = vec4(col, alpha);
}
`
};

// ------------------------------------------------------------------ fireball
// The orange dome explosions of the painting. Use on a sphere or dome of radius 1 and scale the
// mesh; drive uAge from 0 (white-hot) to 1 (eroded to soot). uGround = 1 keeps the base planted.
export const FIREBALL_SHADER = {
  uniforms: () => ({
    uTime: { value: 0 },
    uAge: { value: 0 },
    uSeed: { value: 0 },
    uDisplace: { value: 0.45 },
    uGround: { value: 1 },
    uIntensity: { value: 7.0 },
    uOpacity: { value: 1.0 },
    uHot: { value: new THREE.Color(1.0, 0.95, 0.8) },
    uMid: { value: new THREE.Color(1.0, 0.62, 0.12) },
    uCool: { value: new THREE.Color(0.95, 0.28, 0.04) },
    uSoot: { value: new THREE.Color(0.1, 0.06, 0.07) }
  }),
  vertexShader: /* glsl */ `
uniform float uTime;
uniform float uAge;
uniform float uSeed;
uniform float uDisplace;
uniform float uGround;
varying vec3 vNormalV;
varying vec3 vViewPos;
varying vec3 vObj;
varying float vNoise;
${NOISE_GLSL}
void main() {
  vec3 n = normalize(normal);
  vec3 q = n * 2.1 + vec3(uSeed * 13.7, -uTime * 0.9, uSeed * 5.3);
  float nz = fbm3(q);
  float bulge = (nz - 0.38) * uDisplace * (0.45 + 0.9 * uAge);
  float keep = mix(1.0, smoothstep(-0.02, 0.3, position.y), uGround);
  vec3 p = position + n * bulge * keep;
  vObj = n;
  vNoise = nz;
  vNormalV = normalize(normalMatrix * n);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vViewPos = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`,
  fragmentShader: /* glsl */ `
uniform float uTime;
uniform float uAge;
uniform float uSeed;
uniform float uIntensity;
uniform float uOpacity;
uniform vec3 uHot;
uniform vec3 uMid;
uniform vec3 uCool;
uniform vec3 uSoot;
varying vec3 vNormalV;
varying vec3 vViewPos;
varying vec3 vObj;
varying float vNoise;
${NOISE_GLSL}
void main() {
  vec3 N = normalize(vNormalV);
  vec3 V = normalize(vViewPos);
  float facing = clamp(dot(N, V), 0.0, 1.0);
  float detail = fbm3(vObj * 5.0 + vec3(uSeed * 3.1, -uTime * 1.6, uTime * 0.4));

  // heat: young and facing the viewer is hottest; edges and old age cool to soot
  float heat = (1.0 - uAge) * 1.25 + (vNoise - 0.5) * 0.9 + (detail - 0.5) * 0.7 + facing * 0.35 - 0.25;
  heat = clamp(heat, 0.0, 1.6);
  vec3 col = mix(uSoot, uCool, smoothstep(0.05, 0.4, heat));
  col = mix(col, uMid, smoothstep(0.35, 0.75, heat));
  col = mix(col, uHot, smoothstep(0.75, 1.2, heat));
  col *= mix(0.35, uIntensity, smoothstep(0.2, 1.2, heat));

  // erosion: the ball breaks up into ragged smoke as it ages
  float erode = detail * 0.6 + vNoise * 0.4;
  float cut = smoothstep(0.55, 1.0, uAge) * 1.1;
  float alpha = 1.0 - smoothstep(erode - 0.15, erode + 0.05, cut);
  alpha *= mix(0.55, 1.0, smoothstep(0.0, 0.35, facing));

  gl_FragColor = vec4(col, alpha * uOpacity);
}
`
};

// ------------------------------------------------------------------ shock ring
// A flat quad with uv 0..1 (laid on the ground or facing the camera). Additive.
export const SHOCKRING_SHADER = {
  uniforms: () => ({
    uTime: { value: 0 },
    uProgress: { value: 0 },
    uSeed: { value: 0 },
    uColor: { value: new THREE.Color(0xffc060) },
    uWidth: { value: 0.16 },
    uIntensity: { value: 3.0 }
  }),
  vertexShader: /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`,
  fragmentShader: /* glsl */ `
uniform float uTime;
uniform float uProgress;
uniform float uSeed;
uniform vec3 uColor;
uniform float uWidth;
uniform float uIntensity;
varying vec2 vUv;
${NOISE_GLSL}
void main() {
  vec2 c = vUv * 2.0 - 1.0;
  float r = length(c);
  float ang = atan(c.y, c.x);
  float radius = mix(0.08, 0.92, uProgress);
  float w = uWidth * (0.35 + 0.65 * (1.0 - uProgress));
  float dd = (r - radius) / w;
  float ring = exp(-dd * dd * 4.0);
  float trail = clamp(1.0 - (radius - r) / (w * 5.0), 0.0, 1.0) * step(r, radius);
  trail *= trail * 0.35;
  float streak = 0.7 + 0.3 * vnoise(vec2(ang * 9.0 + uSeed, r * 6.0 - uTime * 3.0));
  float fade = pow(1.0 - uProgress, 1.5);
  float a = (ring + trail) * streak * fade * (1.0 - smoothstep(0.94, 1.0, r));
  gl_FragColor = vec4(uColor * uIntensity * a, 1.0);
}
`
};

// ------------------------------------------------------------------ shock dome (The Adjustment)
// A sphere or dome of radius 1, scaled up over its life. Additive, DoubleSide, depthWrite off.
export const SHOCKDOME_SHADER = {
  uniforms: () => ({
    uTime: { value: 0 },
    uProgress: { value: 0 },
    uColor: { value: new THREE.Color(0x6ff0ff) },
    uColor2: { value: new THREE.Color(0xffe066) },
    uIntensity: { value: 3.0 }
  }),
  vertexShader: /* glsl */ `
varying vec3 vNormalV;
varying vec3 vViewPos;
varying vec3 vObj;
void main() {
  vObj = normalize(position);
  vNormalV = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vViewPos = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`,
  fragmentShader: /* glsl */ `
uniform float uTime;
uniform float uProgress;
uniform vec3 uColor;
uniform vec3 uColor2;
uniform float uIntensity;
varying vec3 vNormalV;
varying vec3 vViewPos;
varying vec3 vObj;
${NOISE_GLSL}
void main() {
  vec3 N = normalize(vNormalV);
  vec3 V = normalize(vViewPos);
  float fres = pow(1.0 - abs(dot(N, V)), 2.2);
  float wob = fbm3(vObj * 3.0 + vec3(0.0, uTime * 0.8, 0.0));
  float bands = 0.5 + 0.5 * sin(vObj.y * 26.0 - uTime * 14.0 + wob * 4.0);
  float fade = (1.0 - uProgress) * (1.0 - uProgress);
  vec3 col = mix(uColor, uColor2, bands * 0.6) * (fres * 2.4 + bands * 0.14 + 0.05);
  gl_FragColor = vec4(col * uIntensity * fade, 1.0);
}
`
};

// ------------------------------------------------------------------ particles
// Instanced billboards. Base geometry: a unit quad (position.xy in -0.5..0.5, uv 0..1).
// Instanced attributes:
//   iPos   vec3  world centre
//   iVel   vec3  world velocity (only used to stretch and orient)
//   iData  vec4  x = size (m), y = rotation (rad), z = atlas frame, w = stretch per m/s (0 = none)
//   iColor vec4  rgb (HDR allowed) and alpha
//   iFx    vec2  x = additive amount 0..1, y unused
export const PARTICLE_SHADER = {
  uniforms: () => ({
    uAtlas: { value: null },
    uAtlasGrid: { value: new THREE.Vector2(PARTICLE_ATLAS.cols, PARTICLE_ATLAS.rows) },
    uAdditive: { value: 0 }
  }),
  vertexShader: /* glsl */ `
attribute vec3 iPos;
attribute vec3 iVel;
attribute vec4 iData;
attribute vec4 iColor;
attribute vec2 iFx;
uniform vec2 uAtlasGrid;
varying vec2 vUv;
varying vec4 vColor;
varying float vAdd;
void main() {
  vec4 mv = viewMatrix * vec4(iPos, 1.0);
  float size = iData.x;
  vec2 ax = vec2(cos(iData.y), sin(iData.y));
  vec2 sc = vec2(size, size);
  vec2 vv = (viewMatrix * vec4(iVel, 0.0)).xy;
  float sp = length(vv);
  if (iData.w > 0.0 && sp > 0.001) {
    ax = vv / sp;
    sc.x = size * (1.0 + iData.w * sp);
  }
  vec2 ay = vec2(-ax.y, ax.x);
  mv.xy += ax * position.x * sc.x + ay * position.y * sc.y;
  gl_Position = projectionMatrix * mv;

  float frame = floor(iData.z + 0.5);
  float col = mod(frame, uAtlasGrid.x);
  float row = floor(frame / uAtlasGrid.x);
  vUv = vec2((col + uv.x) / uAtlasGrid.x, 1.0 - (row + 1.0 - uv.y) / uAtlasGrid.y);
  vColor = iColor;
  vAdd = iFx.x;
}
`,
  fragmentShader: /* glsl */ `
uniform sampler2D uAtlas;
uniform float uAdditive;
varying vec2 vUv;
varying vec4 vColor;
varying float vAdd;
void main() {
  vec4 t = texture2D(uAtlas, vUv);
  float a = t.a * vColor.a;
  if (a < 0.003) discard;
  float add = clamp(max(uAdditive, vAdd), 0.0, 1.0);
  gl_FragColor = vec4(t.rgb * vColor.rgb * a, a * (1.0 - add));
}
`
};

// ------------------------------------------------------------------ beams and bolt trails
// A quad with uv.x along the beam (0 = tail, 1 = head) and uv.y across it. Additive.
// Works on plain meshes and on InstancedMesh (instanceColor tints the glow).
export const BEAM_SHADER = {
  uniforms: () => ({
    uTime: { value: 0 },
    uColor: { value: new THREE.Color(0xffe066) },
    uCore: { value: new THREE.Color(0xfffbe0) },
    uIntensity: { value: 4.0 },
    uFade: { value: 1.0 },
    uFlicker: { value: 0.3 },
    uTaper: { value: 0.6 }
  }),
  vertexShader: /* glsl */ `
varying vec2 vUv;
varying vec3 vTint;
void main() {
  vUv = uv;
  vTint = vec3(1.0);
  vec4 p = vec4(position, 1.0);
  #ifdef USE_INSTANCING
    p = instanceMatrix * p;
  #endif
  #ifdef USE_INSTANCING_COLOR
    vTint = instanceColor;
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * p;
}
`,
  fragmentShader: /* glsl */ `
uniform float uTime;
uniform vec3 uColor;
uniform vec3 uCore;
uniform float uIntensity;
uniform float uFade;
uniform float uFlicker;
uniform float uTaper;
varying vec2 vUv;
varying vec3 vTint;
${NOISE_GLSL}
void main() {
  float across = abs(vUv.y - 0.5) * 2.0;
  float along = vUv.x;
  float taper = smoothstep(0.0, max(uTaper, 0.001), along) * (1.0 - smoothstep(1.0 - uTaper * 0.35, 1.0, along));
  float n = vnoise(vec2(along * 14.0 - uTime * 22.0, uTime * 7.0));
  float flick = 1.0 - uFlicker * 0.5 + uFlicker * n;
  float core = 1.0 - smoothstep(0.0, 0.22 * flick + 0.05, across);
  float glow = exp(-across * across * 5.5);
  float edge = 1.0 - smoothstep(0.85, 1.0, across);
  vec3 col = (uCore * core * 1.6 + uColor * vTint * glow) * uIntensity * taper * flick * edge * uFade;
  gl_FragColor = vec4(col, 1.0);
}
`
};

// ------------------------------------------------------------------ final pass
// For `new ShaderPass(FINAL_PASS)`, placed after bloom and before the output pass (linear HDR in
// and out). uShock[i]: xy = centre in uv, z = radius in units of screen height, w = strength.
export const FINAL_PASS = {
  name: 'HomeBySixFinalPass',
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1440, 1080) },
    uTime: { value: 0 },
    uHeat: { value: 0 },
    uShock: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
    uFlash: { value: 0 },
    uFlashColor: { value: new THREE.Color(0xffffff) },
    uTint: { value: new THREE.Color(0xffffff) },
    uSaturation: { value: 1.1 },
    uContrast: { value: 1.05 },
    uVignette: { value: 0.3 },
    uGrain: { value: 0.035 },
    uSlowmo: { value: 0 },
    uChroma: { value: 0.0008 },
    uHurt: { value: 0 }
  },
  vertexShader: /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`,
  fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uResolution;
uniform float uTime;
uniform float uHeat;
uniform vec4 uShock[4];
uniform float uFlash;
uniform vec3 uFlashColor;
uniform vec3 uTint;
uniform float uSaturation;
uniform float uContrast;
uniform float uVignette;
uniform float uGrain;
uniform float uSlowmo;
uniform float uChroma;
uniform float uHurt;
varying vec2 vUv;
${NOISE_GLSL}
void main() {
  vec2 uv = vUv;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 asp = vec2(aspect, 1.0);
  float chroma = uChroma + uSlowmo * 0.0035;

  // shock-wave refraction
  for (int i = 0; i < 4; i++) {
    vec4 s = uShock[i];
    if (s.w > 0.0005) {
      vec2 dv = (uv - s.xy) * asp;
      float dl = length(dv) + 0.00001;
      float ring = dl - s.z;
      float w = exp(-ring * ring * 160.0) * s.w;
      uv -= (dv / dl) / asp * w * 0.045;
      chroma += w * 0.012;
    }
  }

  // heat haze, strongest low in the frame
  if (uHeat > 0.001) {
    float hmask = 1.0 - smoothstep(0.1, 0.9, uv.y);
    vec2 hz = vec2(
      vnoise(uv * vec2(34.0 * aspect, 22.0) + vec2(0.0, -uTime * 1.7)),
      vnoise(uv * vec2(28.0 * aspect, 30.0) + vec2(5.2, -uTime * 2.1))
    ) - 0.5;
    uv += hz * uHeat * 0.0045 * (0.35 + 0.65 * hmask);
  }

  // chromatic fringe
  vec2 cdir = uv - 0.5;
  vec3 col;
  col.r = texture2D(tDiffuse, uv + cdir * chroma).r;
  col.g = texture2D(tDiffuse, uv).g;
  col.b = texture2D(tDiffuse, uv - cdir * chroma).b;

  // slow motion: radial streaks towards the edges
  if (uSlowmo > 0.001) {
    float k = uSlowmo * 0.035;
    vec3 acc = col;
    acc += texture2D(tDiffuse, uv - cdir * k * 0.33).rgb;
    acc += texture2D(tDiffuse, uv - cdir * k * 0.66).rgb;
    acc += texture2D(tDiffuse, uv - cdir * k).rgb;
    float edgeMix = smoothstep(0.15, 0.7, length(cdir));
    col = mix(col, acc * 0.25, edgeMix * 0.85);
  }

  // grade
  col = max(col, vec3(0.0));
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(luma), col, uSaturation);
  col = pow(max(col, vec3(0.0)) / 0.18, vec3(uContrast)) * 0.18;
  col *= uTint;
  col = mix(col, col * vec3(0.86, 0.95, 1.18), uSlowmo * 0.5);

  // vignette
  float vr = length((vUv - 0.5) * 1.35);
  float vig = 1.0 - smoothstep(0.35, 1.05, vr) * clamp(uVignette + uSlowmo * 0.25, 0.0, 1.0);
  col *= vig;

  // damage: red at the edges
  float hurtMask = smoothstep(0.25, 0.75, length(vUv - 0.5));
  col = mix(col, vec3(1.0, 0.12, 0.08) * (luma + 0.4), clamp(uHurt, 0.0, 1.0) * hurtMask * 0.6);

  // full-screen flash
  col += uFlashColor * uFlash;

  // grain
  float g = hash21(vUv * uResolution + vec2(fract(uTime) * 91.7, fract(uTime * 1.31) * 47.3)) - 0.5;
  col += col * g * uGrain;

  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`
};

// ------------------------------------------------------------------ rim light and hit flash
// For MeshStandardMaterial / MeshPhysicalMaterial through onBeforeCompile (see injectRim).
// Uniforms: uRimColor (vec3), uRimStrength, uRimPower, uRimDir (vec3, world space, pointing
// towards the backlight), uHitFlash (0..1), uFlashColor (vec3).
export const RIM_PARS = /* glsl */ `
uniform vec3 uRimColor;
uniform float uRimStrength;
uniform float uRimPower;
uniform vec3 uRimDir;
uniform float uHitFlash;
uniform vec3 uFlashColor;
`;

// Inserted just before '#include <opaque_fragment>', where outgoingLight, normal (view space)
// and vViewPosition exist.
export const RIM_FRAGMENT = /* glsl */ `
{
  vec3 rimN = normalize(normal);
  vec3 rimV = normalize(vViewPosition);
  vec3 rimL = normalize((viewMatrix * vec4(uRimDir, 0.0)).xyz);
  float rimF = pow(1.0 - saturate(dot(rimN, rimV)), uRimPower);
  float rimD = saturate(dot(rimN, rimL) * 0.6 + 0.5);
  outgoingLight += uRimColor * (rimF * rimD * uRimStrength);
  outgoingLight = mix(outgoingLight, uFlashColor * 3.0, saturate(uHitFlash));
}
`;

// Default values for the rim uniforms; share the returned objects between materials so that
// one call updates them all.
export function makeRimUniforms() {
  return {
    uRimColor: { value: new THREE.Color(0xffa040) },
    uRimStrength: { value: 1.5 },
    uRimPower: { value: 2.6 },
    uRimDir: { value: new THREE.Vector3(0.55, 0.3, -0.78).normalize() },
    uHitFlash: { value: 0 },
    uFlashColor: { value: new THREE.Color(0xffffff) }
  };
}

// Patches a shader inside material.onBeforeCompile. `uniforms` maps the rim uniform names to
// {value} objects (shared ones for rim, a private uHitFlash per flashing object).
export function injectRim(shader, uniforms) {
  if (uniforms) {
    for (const k in uniforms) shader.uniforms[k] = uniforms[k];
  }
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + RIM_PARS)
    .replace('#include <opaque_fragment>', RIM_FRAGMENT + '\n#include <opaque_fragment>');
  return shader;
}