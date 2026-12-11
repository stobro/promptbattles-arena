// ============================================================================
// shaders/sky.frag
// Breach-chamber sky dome: a burning hell dimension seen through the torn
// open ceiling. Rolling noise clouds lit from below by a fire horizon, a
// pulsing core of flame low in the sky, and drifting ember stars that
// twinkle against the smoke. Output is HDR (>1 in the hot zones) so the
// bloom pass makes the sky bleed light over the arena silhouettes.
//
// The dome fills most of the breach frame during the boss fight, so its
// overall level is deliberately held BELOW the arena's own firelight —
// at full brightness it stacked with the room lights, fog and bloom and
// washed every boss-fight frame to orange-white.
//
// Uniforms: uTime (seconds). Varyings: vDir (normalized local direction).
// ============================================================================

precision highp float;

uniform float uTime;

varying vec3 vDir;

// ------------------------------------------------------------------ noise --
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

float fbm(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    v += amp * vnoise(p);
    p = rot * p * 2.02 + 17.3;
    amp *= 0.5;
  }
  return v;
}

float ridged(vec2 p) {
  float v = 0.0;
  float amp = 0.55;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 3; i++) {
    float n = 1.0 - abs(vnoise(p) * 2.0 - 1.0);
    v += amp * n * n;
    p = rot * p * 2.17 + 5.1;
    amp *= 0.5;
  }
  return v;
}

// ------------------------------------------------------------- main shader --
void main() {
  vec3 dir = normalize(vDir);
  float t = uTime;

  // ------------------------------------------------------ vertical gradient
  // Deep charred red overhead, brighter furnace orange at the horizon.
  float up = clamp(dir.y, -1.0, 1.0);
  vec3 cTop    = vec3(0.16, 0.02, 0.015) * 0.9;
  vec3 cMid    = vec3(0.55, 0.09, 0.03) * 1.4;
  vec3 cHorizon = vec3(1.0, 0.42, 0.08) * 2.4;

  vec3 color = mix(cHorizon, cMid, smoothstep(0.0, 0.35, up));
  color = mix(color, cTop, smoothstep(0.3, 0.95, up));

  // Below the horizon (dome underside): glowing molten haze.
  color = mix(vec3(1.0, 0.28, 0.05) * 2.0, color, smoothstep(-0.25, 0.02, up));

  // ------------------------------------------------------------- fire core
  // A vast slow-breathing wound of flame hangs low over the breach.
  vec3 coreDir = normalize(vec3(0.35, 0.22, 0.9));
  float core = pow(max(dot(dir, coreDir), 0.0), 5.0);
  float breathe = 0.75 + 0.25 * sin(t * 0.6) + 0.1 * sin(t * 2.3);
  color += vec3(1.0, 0.55, 0.12) * core * 3.4 * breathe;
  color += vec3(1.0, 0.85, 0.45) * pow(core, 3.0) * 4.0 * breathe;

  // --------------------------------------------------------- burning clouds
  // Project the dome onto a plane so the cloud field rolls with parallax.
  float planar = 0.55 + max(up, 0.0) * 0.9;
  vec2 cp = dir.xz / planar;
  float drift = t * 0.045;

  // Two counter-drifting layers, warped by a third: churning smoke.
  float w = fbm(cp * 0.9 + vec2(drift * 0.7, drift * 0.3));
  float cloudA = fbm(cp * 1.6 + vec2(drift, -drift * 0.6) + 1.8 * w);
  float cloudB = fbm(cp * 2.6 - vec2(drift * 1.4, drift * 0.9) + 13.7);
  float clouds = cloudA * 0.65 + cloudB * 0.35;

  // Cloud density: more smoke away from the fire core, thin near it.
  float density = smoothstep(0.35, 0.75, clouds);
  density *= 0.35 + 0.65 * smoothstep(0.05, 0.55, up);   // thick overhead
  density *= 1.0 - 0.75 * pow(max(dot(dir, coreDir), 0.0), 2.0);

  // Clouds lit from below: their undersides catch the horizon glow; the
  // ridged noise gives the torn, filamented edges of burning smoke.
  float rim = ridged(cp * 3.2 + vec2(drift * 2.0, drift));
  float underlight = smoothstep(0.1, 0.6, 1.0 - up) * (0.4 + 0.6 * rim);
  vec3 cloudDark = vec3(0.05, 0.018, 0.012);
  vec3 cloudLit  = vec3(1.0, 0.34, 0.06) * 1.6;
  vec3 cloudHot  = vec3(1.0, 0.72, 0.25) * 2.6;

  vec3 cloudCol = mix(cloudDark, cloudLit, underlight * (0.5 + 0.5 * breathe));
  cloudCol = mix(cloudCol, cloudHot, smoothstep(0.72, 0.95, clouds) * underlight);
  // Lightning of hellfire flickering inside the thickest smoke.
  float flick = step(0.985, vnoise(cp * 5.0 + vec2(t * 1.7, -t * 1.1)));
  cloudCol += vec3(1.0, 0.5, 0.1) * flick * 1.2 * density;

  color = mix(color, cloudCol, density * 0.85);

  // ----------------------------------------------------------- ember stars
  // Drifting embers glint in the upper sky like a inverse starfield.
  vec2 eg = dir.xz / (0.4 + max(up, 0.05)) * 22.0;
  eg += vec2(t * 0.35, t * 0.22);
  vec2 cell = floor(eg);
  float eh = hash12(cell);
  if (eh > 0.994) {
    vec2 f = fract(eg) - 0.5;
    float d = length(f);
    float tw = 0.5 + 0.5 * sin(t * (3.0 + eh * 14.0) + eh * 40.0);
    float star = smoothstep(0.16, 0.0, d) * tw;
    color += vec3(1.0, 0.55, 0.12) * star * (1.4 + eh) * smoothstep(0.0, 0.25, up);
  }

  // Second, denser layer of dim cinders for depth.
  vec2 cg = dir.xz / (0.35 + max(up, 0.05)) * 46.0;
  cg -= vec2(t * 0.2, t * 0.31);
  vec2 ccell = floor(cg);
  float ch = hash12(ccell + 31.7);
  if (ch > 0.985) {
    vec2 f = fract(cg) - 0.5;
    float star = smoothstep(0.22, 0.0, length(f));
    color += vec3(0.9, 0.3, 0.06) * star * 0.55 * smoothstep(0.0, 0.3, up);
  }

  // Slow whole-sky surge, like the dimension breathing. The overall level
  // is held well down (0.52x) so the dome stays a backdrop under the
  // arena's own firelight instead of washing the frame orange-white.
  color *= 0.52 * (0.92 + 0.08 * sin(t * 0.31));

  gl_FragColor = vec4(color, 1.0);
}