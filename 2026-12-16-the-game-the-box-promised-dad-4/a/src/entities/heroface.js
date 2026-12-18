// HOME BY SIX — Walt's head, the emotional centre of the game.
//
// Conventions:
//   * The head faces +Z. +X is HIS left, so eyes.l sits at +X and eyes.r at -X. Y is up.
//   * root's origin is the pivot at the top of the neck; add root to the rig's head joint.
//   * skull (skin, eyes, lids, brows, lips, ears) and helmet are sibling groups with the same
//     offset and scale, so setHelmet(false) leaves a complete bare head for the kitchen.
//   * The skin is one parametric surface in the equirectangular layout of the 'skinFace' texture
//     (FACE_UV in textures.js), with two morph targets: 0 = jaw open, 1 = cheeks raised.
//   * lookAt(yaw, pitch): radians, yaw > 0 looks to his left, pitch > 0 looks up.
//   * setBrows(inner, outer) and setMouth(open, curve, press) override the running expression
//     until they are called without arguments. brows: -1 down .. 1 up; curve: -1 frown .. 1 smile.
//   * update(dt, timeSec) blends expressions, blinks by itself, adds small saccades and animates
//     the helmet-phone light (setPhone, or the 'phone' expression).

import * as THREE from 'three';
import { PALETTE } from '../data/config.js';
import { TAU, clamp, clamp01, lerp, damp, smoothstep, lerpHex } from '../core/engine.js';
import { tex, FACE_UV, EYE_UV } from '../render/textures.js';
import { MAT, makePBR } from '../render/materials.js';
import { ellipsoid, cylinder, lathe, torusArc, tubePath, mergeGeos, mesh, pivot } from '../render/geo.js';

const HS = 1.14;                                  // a slightly stylised, larger head
const RX = 0.079, RY = 0.125, RZ = 0.098;         // skull half-sizes in metres, before HS
const JAW_MAX = 0.2, JAW_Y = -0.012, JAW_Z = -0.005;
const EYE_R = 0.0135, IRIS_R = EYE_R * 0.52, EYE_X = 0.0305;
const SOCKET_YAW = 0.14, SOCKET_ROLL = 0.09;
const HELM = { cx: 0, cy: 0.028, cz: -0.012, ax: 0.098, ay: 0.112, az: 0.113 };
const LIP_NS = 18, LIP_NR = 6;
const HALF_PI = Math.PI / 2;

const KEYS = ['lid', 'low', 'bIn', 'bOut', 'open', 'curve', 'press', 'cheek', 'gy', 'gp'];
const EXPRESSIONS = {
  tired:       { lid: 0.68, low: 0.18, bIn: 0.3, bOut: -0.2, open: 0, curve: -0.3, press: 0.15, cheek: 0, gy: 0, gp: -0.05 },
  focus:       { lid: 0.74, low: 0.5, bIn: -0.6, bOut: 0.05, open: 0, curve: -0.25, press: 0.6, cheek: 0.2, gy: 0, gp: 0 },
  wince:       { lid: 0.1, low: 0.95, bIn: -0.75, bOut: -0.3, open: 0.4, curve: -0.6, press: 0, cheek: 1, gy: 0, gp: 0 },
  effort:      { lid: 0.42, low: 0.75, bIn: -0.65, bOut: -0.05, open: 0.32, curve: -0.4, press: 0, cheek: 0.7, gy: 0, gp: 0 },
  relief:      { lid: 0.34, low: 0.12, bIn: 0.55, bOut: 0.2, open: 0.28, curve: 0.15, press: 0, cheek: 0.1, gy: 0, gp: 0.12 },
  phone:       { lid: 0.72, low: 0.2, bIn: 0.6, bOut: 0.3, open: 0.06, curve: -0.12, press: 0.1, cheek: 0, gy: 0.3, gp: 0.2 },
  deadpan:     { lid: 0.52, low: 0.22, bIn: 0, bOut: -0.05, open: 0, curve: -0.08, press: 0.4, cheek: 0, gy: 0, gp: 0 },
  asleep:      { lid: 0, low: 0.3, bIn: 0.15, bOut: -0.15, open: 0.22, curve: -0.05, press: 0, cheek: 0, gy: 0, gp: -0.2 },
  almostSmile: { lid: 0.6, low: 0.5, bIn: 0.3, bOut: 0.05, open: 0, curve: 0.5, press: 0.25, cheek: 0.55, gy: 0, gp: 0 }
};

export const HERO_EXPRESSIONS = Object.keys(EXPRESSIONS);

const g2 = (d, s) => {
  const t = d / s;
  return Math.exp(-t * t);
};

// ------------------------------------------------------------------ surfaces
// A grid surface from fn(u, v, out). Front faces look along dP/du x dP/dv; normals come from
// finite differences, so seams and deformations shade cleanly.
function buildSurface(nu, nv, fn, o = {}) {
  const cols = nu + 1, rows = nv + 1, n = cols * rows;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  const e = o.eps || 1e-3, us = o.uScale || 1, vs = o.vScale || 1;
  const P = new THREE.Vector3(), A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), D = new THREE.Vector3();
  let k = 0;
  for (let j = 0; j < rows; j++) {
    const v = j / nv;
    for (let i = 0; i < cols; i++, k++) {
      const s = i / nu;
      const u = o.warpU ? o.warpU(s) : s;
      fn(u, v, P);
      fn(u + e, v, A);
      fn(u - e, v, B);
      A.sub(B);
      fn(u, v + e, C);
      fn(u, v - e, D);
      C.sub(D);
      A.cross(C);
      if (A.lengthSq() < 1e-18) A.set(0, 1, 0);
      else A.normalize();
      if (o.flip) A.negate();
      pos[k * 3] = P.x;
      pos[k * 3 + 1] = P.y;
      pos[k * 3 + 2] = P.z;
      nor[k * 3] = A.x;
      nor[k * 3 + 1] = A.y;
      nor[k * 3 + 2] = A.z;
      uv[k * 2] = u * us;
      uv[k * 2 + 1] = v * vs;
    }
  }
  const idx = n > 65535 ? new Uint32Array(nu * nv * 6) : new Uint16Array(nu * nv * 6);
  let q = 0;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * cols + i, b = a + 1, c = a + cols, d = c + 1;
      if (o.flip) {
        idx[q++] = a; idx[q++] = d; idx[q++] = b;
        idx[q++] = a; idx[q++] = c; idx[q++] = d;
      } else {
        idx[q++] = a; idx[q++] = b; idx[q++] = d;
        idx[q++] = a; idx[q++] = d; idx[q++] = c;
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

// A small vertex grid (cols along x, rows up) whose positions are rewritten every frame.
function gridGeo(cols, rows) {
  const n = cols * rows;
  const g = new THREE.BufferGeometry();
  const pos = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
  pos.setUsage(THREE.DynamicDrawUsage);
  const nor = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
  const uv = new THREE.BufferAttribute(new Float32Array(n * 2), 2);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      uv.setXY(j * cols + i, i / (cols - 1), j / (rows - 1));
      nor.setXYZ(j * cols + i, 0, 0, 1);
    }
  }
  const idx = [];
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const a = j * cols + i, b = a + 1, c = a + cols, d = c + 1;
      idx.push(a, b, d, a, d, c);
    }
  }
  g.setAttribute('position', pos);
  g.setAttribute('normal', nor);
  g.setAttribute('uv', uv);
  g.setIndex(idx);
  return g;
}

// The sculpt. u, v are the texture coordinates of 'skinFace': u = 0.5 is the nose, v = 1 the crown.
// Below the jaw the surface turns into the neck, an open tube that ends inside the collar.
export function skullPoint(u, v, out, jaw = 0, cheek = 0) {
  const F = FACE_UV;
  const du = u - 0.5, adu = Math.abs(du);
  const phi = du * TAU, th = (1 - v) * Math.PI;
  const st = Math.sin(th), ct = Math.cos(th), sp = Math.sin(phi), cp = Math.cos(phi);
  let x = RX * st * sp * (1 + 0.16 * cp * cp * (cp > 0 ? 1 : 0.25));   // a flatter, wider face
  let y = RY * ct;
  let z = RZ * st * cp * (cp < 0 ? 1.1 : 1);
  const eu = adu - F.eyeU;
  let h = 0;
  h += 0.0065 * g2(v - (F.browV + 0.005), 0.024) * (1 - smoothstep(0.085, 0.14, adu));   // brow ridge
  h -= 0.002 * g2(v - 0.69, 0.05) * (1 - smoothstep(0.1, 0.2, adu));
  h -= 0.0125 * g2(eu, 0.034) * g2(v - F.eyeV, 0.03);                                     // eye sockets
  h += 0.0032 * g2(eu, 0.026) * g2(v - (F.eyeV - 0.047), 0.013);                          // the bags under them
  // nose: a ridge that grows to the tip, with a bridge that was broken once
  const tip = F.noseV + 0.012;
  const ridge = v >= tip
    ? (0.13 + 0.87 * Math.pow(smoothstep(F.browV + 0.025, tip, v), 1.25)) * smoothstep(F.browV + 0.06, F.browV + 0.02, v)
    : smoothstep(tip - 0.03, tip, v);
  const nw = lerp(0.013, 0.021, smoothstep(F.browV, F.noseV + 0.02, v));
  h += 0.0285 * ridge * g2(du - 0.004 * g2(v - 0.545, 0.03), nw);
  h += 0.0085 * g2(adu - 0.026, 0.011) * g2(v - (F.noseV + 0.004), 0.014);                // nostril wings
  h += 0.0055 * g2(adu - 0.125, 0.05) * g2(v - 0.5, 0.045);                               // cheekbones
  h += 0.005 * g2(adu - 0.14, 0.06) * g2(v - 0.31, 0.06);                                 // jowls, a little
  h += 0.0055 * g2(du, 0.085) * g2(v - 0.365, 0.05);                                      // muzzle
  h -= 0.007 * g2(du, 0.043) * g2(v - F.mouthV, 0.013);                                   // where the lips sit
  h -= 0.003 * g2(du, 0.05) * g2(v - 0.292, 0.016);
  h += 0.015 * g2(du, 0.06) * g2(v - 0.232, 0.042);                                       // chin
  h += 0.004 * g2(du, 0.09) * g2(v - 0.15, 0.03);
  h += 0.007 * g2(adu - 0.2, 0.05) * g2(v - 0.3, 0.06);                                   // jaw angle
  h -= 0.003 * g2(adu - 0.17, 0.04) * g2(v - 0.62, 0.05);                                 // temples
  h += 0.006 * g2(adu - 0.5, 0.2) * g2(v - 0.6, 0.2);                                     // back of the skull
  x += sp * h;
  z += cp * h;
  if (cheek > 0) {
    const w = cheek * g2(adu - 0.085, 0.05) * g2(v - 0.475, 0.036);
    x += sp * 0.002 * w;
    y += 0.005 * w;
    z += cp * 0.003 * w;
  }
  if (jaw > 0) {
    const w = smoothstep(0.356, 0.314, v) * (1 - smoothstep(0.2, 0.28, adu)) * smoothstep(0.08, 0.2, v);
    if (w > 0) {
      const a = jaw * JAW_MAX * w, ca = Math.cos(a), sa = Math.sin(a);
      const yy = y - JAW_Y, zz = z - JAW_Z;
      y = JAW_Y + yy * ca - zz * sa;
      z = JAW_Z + yy * sa + zz * ca;
    }
  }
  const t = smoothstep(0.215, 0.085, v);
  if (t > 0) {
    x = lerp(x, 0.05 * sp, t);
    y = lerp(y, -0.098 - (0.215 - v) * 0.45, t);
    z = lerp(z, -0.016 + 0.054 * cp, t);
  }
  return out.set(x, y, z);
}

function buildSkullGeo() {
  const warp = (s) => s + (0.55 * Math.sin(TAU * s)) / TAU;       // more columns across the face
  const g = buildSurface(128, 120, (u, v, out) => skullPoint(u, v, out, 0, 0), { warpU: warp, eps: 1.2e-3 });
  const pos = g.attributes.position, uv = g.attributes.uv;
  const jaw = new Float32Array(pos.count * 3), cheek = new Float32Array(pos.count * 3);
  const Q = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const u = uv.getX(i), v = uv.getY(i);
    if (Math.abs(u - 0.5) > 0.32 || v > 0.62) continue;
    const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
    skullPoint(u, v, Q, 1, 0);
    jaw[i * 3] = Q.x - px;
    jaw[i * 3 + 1] = Q.y - py;
    jaw[i * 3 + 2] = Q.z - pz;
    skullPoint(u, v, Q, 0, 1);
    cheek[i * 3] = Q.x - px;
    cheek[i * 3 + 1] = Q.y - py;
    cheek[i * 3 + 2] = Q.z - pz;
  }
  g.morphAttributes.position = [new THREE.BufferAttribute(jaw, 3), new THREE.BufferAttribute(cheek, 3)];
  g.morphTargetsRelative = true;
  return g;
}

// The eyeball looks along +Z; the 'eye' disc texture is wrapped over the front.
function buildEyeGeo() {
  const g = new THREE.SphereGeometry(EYE_R, 28, 20);
  const pos = g.attributes.position, uv = g.attributes.uv;
  const ai = Math.asin(IRIS_R / EYE_R);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const rxy = Math.hypot(x, y);
    const alpha = Math.atan2(rxy, z);
    const rho = alpha <= ai
      ? (EYE_UV.irisRadius * Math.sin(alpha)) / Math.sin(ai)
      : EYE_UV.irisRadius + (0.48 - EYE_UV.irisRadius) * Math.min(1, (alpha - ai) / (HALF_PI - ai));
    uv.setXY(i, 0.5 + (rxy > 1e-9 ? (rho * x) / rxy : 0), 0.5 + (rxy > 1e-9 ? (rho * y) / rxy : 0));
  }
  return g;
}

// An orange-slice of a sphere around the X axis. phi = PI / 2 is straight ahead, PI is up.
function lidGeo(r, phi0, len, cols = 10, trim = 0) {
  const g = new THREE.SphereGeometry(r, cols, 16, phi0, len, trim, Math.PI - trim * 2);
  g.rotateZ(HALF_PI);
  return g;
}

function browGeo(side) {
  const g = ellipsoid(0.0225, 0.0056, 0.0042, 12);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const t = clamp01((x * side + 0.0225) / 0.045);               // 0 at the inner end, 1 at the outer
    y *= lerp(1.25, 0.5, t);
    z *= lerp(1.2, 0.7, t);
    y += 0.0042 * Math.sin(t * Math.PI * 0.85) - 0.002 * t;
    z -= x * x * 5.5;
    pos.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}

// ------------------------------------------------------------------ helmet
function helmBrim(phi) {
  const a = Math.abs(Math.atan2(Math.sin(phi), Math.cos(phi)));
  return 1.19 + 0.7 * smoothstep(0.42, 1.3, a) + 0.17 * smoothstep(1.9, 2.95, a);
}

// w = 0 is the brim, w = 1 the crown.
function helmPoint(u, w, out, grow = 0) {
  const phi = (u - 0.5) * TAU;
  const th = helmBrim(phi) * (1 - w);
  const st = Math.sin(th);
  return out.set(HELM.cx + (HELM.ax + grow) * st * Math.sin(phi), HELM.cy + (HELM.ay + grow) * Math.cos(th), HELM.cz + (HELM.az + grow) * st * Math.cos(phi));
}

function buildHelmet(group, mats) {
  const blue = MAT.armorBlue, yellow = MAT.armorYellow, trim = MAT.armorTrim || MAT.steelDark, dark = MAT.rubber || MAT.steelDark;
  group.add(mesh(buildSurface(72, 22, (u, w, o) => helmPoint(u, w, o, 0), { uScale: 3, vScale: 1.5 }), blue, { name: 'shell' }));
  group.add(mesh(buildSurface(48, 12, (u, w, o) => helmPoint(u, w, o, -0.005), { flip: true }), dark, { cast: false, name: 'liner' }));

  // the rolled rim around the opening
  const C = new THREE.Vector3(), T = new THREE.Vector3(), B = new THREE.Vector3(), N = new THREE.Vector3(), S = new THREE.Vector3();
  const rimFn = (u, a, out) => {
    helmPoint(u, 0, C, -0.0025);
    helmPoint(u + 1e-3, 0, T, -0.0025);
    helmPoint(u - 1e-3, 0, B, -0.0025);
    T.sub(B).normalize();
    N.set((C.x - HELM.cx) / (HELM.ax * HELM.ax), (C.y - HELM.cy) / (HELM.ay * HELM.ay), (C.z - HELM.cz) / (HELM.az * HELM.az)).normalize();
    S.crossVectors(N, T).normalize();
    const ang = a * TAU;
    return out.copy(C).addScaledVector(N, Math.cos(ang) * 0.0055).addScaledVector(S, Math.sin(ang) * 0.0055);
  };
  group.add(mesh(buildSurface(72, 8, rimFn, { uScale: 8, eps: 2e-3 }), trim, { name: 'rim' }));

  // the yellow crest from the brow over the top
  const crestFn = (u, v, out) => {
    const a = (u - 0.5) * 2;
    const psi = lerp(-1.1, 1.95, v);
    const end = Math.pow(Math.max(0, Math.sin(Math.PI * v)), 0.35);
    const x = a * 0.021 * (0.55 + 0.45 * end);
    const lift = 0.0068 * Math.sqrt(Math.max(0, 1 - a * a)) * end - x * x * 4.8 - 0.0006;
    return out.set(x, HELM.cy + (HELM.ay + lift) * Math.cos(psi), HELM.cz - (HELM.az + lift) * Math.sin(psi));
  };
  group.add(mesh(buildSurface(8, 40, crestFn, { vScale: 3 }), yellow, { name: 'crest' }));

  // ear cups, phone antenna, microphone boom, chin strap
  const yl = [], bl = [], dk = [];
  for (const s of [1, -1]) {
    const cup = lathe([[0.027, 0], [0.043, 0.003], [0.046, 0.013], [0.04, 0.022], [0.03, 0.025]], 24);
    cup.rotateZ(-s * HALF_PI);
    cup.translate(s * 0.091, -0.006, -0.008);
    yl.push(cup);
    const cap = lathe([[0.03, 0.024], [0.027, 0.03], [0.012, 0.034], [0, 0.0345]], 20);
    cap.rotateZ(-s * HALF_PI);
    cap.translate(s * 0.091, -0.006, -0.008);
    bl.push(cap);
  }
  const mast = cylinder(0.0018, 0.0028, 0.07, 8);
  mast.rotateX(-0.25);
  mast.translate(0.112, 0.046, -0.03);
  const nub = ellipsoid(0.006, 0.006, 0.006, 8);
  nub.translate(0.112, 0.012, -0.022);
  const boom = tubePath([[-0.118, -0.02, 0.0], [-0.112, -0.045, 0.035], [-0.088, -0.064, 0.062], [-0.062, -0.07, 0.074]], 0.0026);
  const foam = ellipsoid(0.0075, 0.0065, 0.0075, 10);
  foam.translate(-0.058, -0.07, 0.076);
  const strap = torusArc(1, 0.045, Math.PI, 28, 6);
  strap.scale(0.0885, 0.126, 0.0885);
  strap.rotateX(2.49);
  strap.translate(0, -0.006, -0.008);
  dk.push(mast, nub, boom, foam, strap);
  group.add(mesh(mergeGeos(yl), yellow, { name: 'earCups' }));
  group.add(mesh(mergeGeos(bl), blue, { name: 'earCaps' }));
  group.add(mesh(mergeGeos(dk), dark, { name: 'headset' }));
  const led = mesh(ellipsoid(0.0036, 0.0036, 0.0036, 8), mats.led, { pos: [0.112, 0.082, -0.039], cast: false, receive: false, name: 'phoneLed' });
  group.add(led);
  return led;
}

function faceMaterials() {
  const skin = PALETTE.skin;
  return {
    skin: makePBR({ color: 0xffffff, map: tex('skinFace'), normalMap: tex('skinN'), normalScale: 0.55, roughness: 0.6, sheen: 0.35, sheenColor: 0xffb89a, sheenRoughness: 0.5, rim: 0.7, name: 'waltSkin' }),
    lid: makePBR({ color: lerpHex(skin, 0x5a3440, 0.26), roughness: 0.55, rim: 0.5, name: 'waltLid' }),
    ear: makePBR({ color: lerpHex(skin, 0xc8584a, 0.2), roughness: 0.6, rim: 0.7, name: 'waltEar' }),
    lip: makePBR({ color: lerpHex(skin, 0x9a4a48, 0.45), roughness: 0.5, rim: 0.4, name: 'waltLip' }),
    brow: makePBR({ color: lerpHex(PALETTE.hair, PALETTE.hairGrey, 0.3), roughness: 0.95, name: 'waltBrow' }),
    lash: makePBR({ color: 0x241a16, roughness: 0.8 }),
    eye: makePBR({ color: 0xffffff, map: tex('eye'), roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.06, name: 'waltEye' }),
    mouth: makePBR({ color: 0x1a0809, roughness: 0.9 }),
    teeth: makePBR({ color: 0xe6dfcc, roughness: 0.35 }),
    glint: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.2, 2.2) }),
    led: new THREE.MeshBasicMaterial({ color: 0x06181c })
  };
}

// ------------------------------------------------------------------ the head
class HeroHead {
  constructor() {
    const M = faceMaterials();
    const F = FACE_UV;
    const tmp = new THREE.Vector3();
    this.root = pivot('heroHead');
    this.skull = pivot('skull', [0, 0.103 * HS, 0.012 * HS]);
    this.skull.scale.setScalar(HS);
    this.helmet = pivot('helmet', [0, 0.103 * HS, 0.012 * HS]);
    this.helmet.scale.setScalar(HS);
    this.root.add(this.skull, this.helmet);
    this.helmetOn = true;
    this.expression = 'tired';

    this.skin = mesh(buildSkullGeo(), M.skin, { name: 'skin' });
    this.skull.add(this.skin);

    // eyes
    skullPoint(0.5 + F.eyeU, F.eyeV, tmp);
    const eyeY = RY * Math.cos((1 - F.eyeV) * Math.PI), eyeZ = tmp.z - 0.006;
    const eyeGeo = buildEyeGeo();
    const lidR = EYE_R * 1.075;
    const upperGeo = lidGeo(lidR, HALF_PI, 2.0, 12);
    const lowerGeo = lidGeo(lidR, HALF_PI - 1.9, 1.9, 10);
    const lashGeo = lidGeo(EYE_R * 1.09, HALF_PI - 0.05, 0.085, 2, 0.3);
    const glintGeo = new THREE.SphereGeometry(0.0016, 8, 6);
    const glintAt = new THREE.Vector3(-0.3, 0.42, 0.86).normalize().multiplyScalar(EYE_R * 1.02);
    this.eyes = {};
    this._eyes = [];
    for (const side of [1, -1]) {
      const socket = pivot(side > 0 ? 'eyeL' : 'eyeR', [side * EYE_X, eyeY, eyeZ]);
      socket.rotation.set(0, side * SOCKET_YAW, -side * SOCKET_ROLL);
      const ball = mesh(eyeGeo, M.eye, { cast: false, name: 'eyeball' });
      ball.rotation.order = 'YXZ';
      const upper = pivot('upperLid');
      upper.add(mesh(upperGeo, M.lid, { cast: false }), mesh(lashGeo, M.lash, { cast: false }));
      const lower = pivot('lowerLid');
      lower.add(mesh(lowerGeo, M.lid, { cast: false }));
      socket.add(ball, upper, lower, mesh(glintGeo, M.glint, { pos: glintAt, cast: false, receive: false, name: 'glint' }));
      socket.userData.ball = ball;
      socket.userData.upperLid = upper;
      socket.userData.lowerLid = lower;
      this.skull.add(socket);
      this.eyes[side > 0 ? 'l' : 'r'] = socket;
      this._eyes.push({ side, ball, upper, lower });
    }

    // brows
    this._brows = [];
    for (const side of [1, -1]) {
      skullPoint(0.5 + side * 0.062, F.browV + 0.008, tmp);
      const b = pivot(side > 0 ? 'browL' : 'browR', [tmp.x + side * 0.001, tmp.y, tmp.z + 0.0028]);
      b.rotation.y = side * 0.36;
      b.add(mesh(browGeo(side), M.brow, { cast: false }));
      this.skull.add(b);
      this._brows.push({ side, g: b, x0: b.position.x, y0: b.position.y, z0: b.position.z });
    }

    // ears
    for (const side of [1, -1]) {
      const ear = mesh(ellipsoid(0.0075, 0.031, 0.019, 12), M.ear, { pos: [side * 0.081, 0.004, -0.004], rot: [-0.12, -side * 0.4, 0], name: 'ear' });
      ear.add(mesh(ellipsoid(0.004, 0.017, 0.009, 8), M.lid, { pos: [side * 0.0052, -0.002, 0.003], cast: false }));
      this.skull.add(ear);
    }

    // mouth: two lips, the dark behind them and a row of teeth, reshaped every frame
    const cols = LIP_NS + 1;
    this._mx = new Float32Array(cols);
    this._mz = new Float32Array(cols);
    for (let i = 0; i < cols; i++) {
      skullPoint(0.5 + (-1 + (2 * i) / LIP_NS) * F.mouthHalfU * 1.04, F.mouthV, tmp);
      this._mx[i] = tmp.x;
      this._mz[i] = tmp.z;
    }
    skullPoint(0.5, F.mouthV, tmp);
    this._my = tmp.y;
    const mk = (rows, mat, name) => {
      const m = mesh(gridGeo(cols, rows), mat, { cast: false, name });
      m.frustumCulled = false;
      this.skull.add(m);
      return m;
    };
    this._inner = mk(2, M.mouth, 'mouthInside');
    this._teeth = mk(2, M.teeth, 'teeth');
    this._lipU = mk(LIP_NR + 1, M.lip, 'upperLip');
    this._lipL = mk(LIP_NR + 1, M.lip, 'lowerLip');
    this._mouthKey = '';

    this.faceAnchor = new THREE.Object3D();
    this.faceAnchor.name = 'faceAnchor';
    this.faceAnchor.position.set(0, 0.02, 0.1);
    this.skull.add(this.faceAnchor);

    this._led = buildHelmet(this.helmet, M);
    this._phone = false;

    // state
    this._cur = Object.assign({}, EXPRESSIONS.tired);
    this._from = Object.assign({}, EXPRESSIONS.tired);
    this._to = EXPRESSIONS.tired;
    this._bt = 1;
    this._bdur = 0.25;
    this._squint = 0;
    this._browOv = null;
    this._mouthOv = null;
    this._gazeT = { yaw: 0, pitch: 0 };
    this._gaze = { yaw: 0, pitch: 0 };
    this._sac = { yaw: 0, pitch: 0, t: 1 };
    this._blink = -1;
    this._blinkDur = 0.16;
    this._blinkT = 1.8;
    this._blinkK = 0;
    this._time = 0;
    this._apply();
  }

  setHelmet(on) {
    this.helmetOn = on !== false;
    this.helmet.visible = this.helmetOn;
  }

  setExpression(name, blendSec = 0.25) {
    const to = EXPRESSIONS[name];
    if (!to) return;
    if (name === this.expression && this._to === to) return;
    this.expression = name;
    for (let i = 0; i < KEYS.length; i++) this._from[KEYS[i]] = this._cur[KEYS[i]];
    this._to = to;
    this._bdur = Math.max(0.01, blendSec);
    this._bt = blendSec > 0 ? 0 : 1;
    if (!(blendSec > 0)) Object.assign(this._cur, to);
  }

  lookAt(yaw = 0, pitch = 0) {
    this._gazeT.yaw = clamp(yaw, -0.6, 0.6);
    this._gazeT.pitch = clamp(pitch, -0.45, 0.45);
  }

  blink() {
    if (this._blink < 0) {
      this._blink = 0;
      this._blinkDur = 0.16;
    }
  }

  setSquint(v) {
    this._squint = clamp01(v || 0);
  }

  setBrows(inner, outer) {
    this._browOv = typeof inner === 'number' ? { inner: clamp(inner, -1, 1), outer: clamp(typeof outer === 'number' ? outer : 0, -1, 1) } : null;
  }

  setMouth(open, curve, press) {
    this._mouthOv = typeof open === 'number' ? { open, curve: typeof curve === 'number' ? curve : 0, press: typeof press === 'number' ? press : 0 } : null;
  }

  setPhone(on) {
    this._phone = !!on;
  }

  update(dt = 0, timeSec) {
    if (!(dt >= 0)) dt = 0;
    if (dt > 0.1) dt = 0.1;
    this._time = typeof timeSec === 'number' ? timeSec : this._time + dt;

    if (this._bt < 1) {
      this._bt = Math.min(1, this._bt + dt / this._bdur);
      const k = this._bt * this._bt * (3 - 2 * this._bt);
      for (let i = 0; i < KEYS.length; i++) this._cur[KEYS[i]] = lerp(this._from[KEYS[i]], this._to[KEYS[i]], k);
    }

    // blinks: slow ones, he has been up since six
    if (this._blink >= 0) {
      this._blink += dt / this._blinkDur;
      if (this._blink >= 1) this._blink = -1;
    } else if (this.expression !== 'asleep') {
      this._blinkT -= dt;
      if (this._blinkT <= 0) {
        this._blink = 0;
        this._blinkDur = 0.15 + Math.random() * 0.08;
        this._blinkT = Math.random() < 0.15 ? 0.3 : 2.2 + Math.random() * 3.6;
      }
    }
    const b = this._blink;
    const bk = b < 0 ? 0 : b < 0.38 ? b / 0.38 : 1 - (b - 0.38) / 0.62;
    this._blinkK = bk * bk * (3 - 2 * bk);

    // gaze with small saccades
    const s = this._sac;
    s.t -= dt;
    if (s.t <= 0) {
      s.t = 0.7 + Math.random() * 1.9;
      s.yaw = (Math.random() * 2 - 1) * 0.045;
      s.pitch = (Math.random() * 2 - 1) * 0.025;
    }
    const c = this._cur;
    this._gaze.yaw = damp(this._gaze.yaw, clamp(this._gazeT.yaw + c.gy + s.yaw, -0.6, 0.6), 22, dt);
    this._gaze.pitch = damp(this._gaze.pitch, clamp(this._gazeT.pitch + c.gp + s.pitch, -0.45, 0.45), 22, dt);

    this._apply();
  }

  _apply() {
    const c = this._cur;
    const squint = this._squint, bk = this._blinkK;
    const yaw = this._gaze.yaw, pitch = this._gaze.pitch;

    // lids: elevation of each edge above straight ahead, in radians
    const lowE = lerp(-0.5, -0.08, clamp01(c.low + squint * 0.6 + bk * 0.25));
    const lidEff = clamp01(c.lid * (1 - squint * 0.4)) * (1 - bk);
    const upE = lerp(lowE - 0.06, 0.66, lidEff) + pitch * 0.45 * lidEff;
    for (let i = 0; i < this._eyes.length; i++) {
      const e = this._eyes[i];
      e.upper.rotation.x = -upE;
      e.lower.rotation.x = -(lowE + Math.min(0, pitch) * 0.3);
      e.ball.rotation.set(-pitch, yaw - e.side * SOCKET_YAW, 0);
    }

    // brows
    const bo = this._browOv;
    const bIn = (bo ? bo.inner : c.bIn) - bk * 0.15 - squint * 0.3;
    const bOut = (bo ? bo.outer : c.bOut) - squint * 0.15 + Math.max(0, pitch) * 0.4;
    for (let i = 0; i < this._brows.length; i++) {
      const br = this._brows[i];
      br.g.position.set(br.x0 - br.side * 0.0018 * Math.max(0, -bIn), br.y0 + (bIn + bOut) * 0.5 * 0.0058, br.z0);
      br.g.rotation.z = br.side * (bOut - bIn) * 0.34;
    }

    // mouth
    const mo = this._mouthOv;
    const open = clamp01(mo ? mo.open : c.open);
    const curve = clamp(mo ? mo.curve : c.curve, -1, 1);
    const press = clamp01(mo ? mo.press : c.press);
    this._shapeMouth(open, curve, press);
    const infl = this.skin.morphTargetInfluences;
    if (infl) {
      infl[0] = open;
      infl[1] = clamp01(c.cheek + squint * 0.6 + Math.max(0, curve) * 0.3);
    }

    // the helmet phone
    const on = this._phone || this.expression === 'phone';
    const k = on ? 2.2 + 1.6 * Math.sin(this._time * 9) : 0.12;
    this._led.material.color.setRGB(0.25 * k, 1.0 * k, 1.1 * k);
  }

  _shapeMouth(open, curve, press) {
    const key = open.toFixed(3) + '|' + curve.toFixed(3) + '|' + press.toFixed(3);
    if (key === this._mouthKey) return;
    this._mouthKey = key;
    const cols = LIP_NS + 1;
    const up = this._lipU.geometry.attributes.position, lo = this._lipL.geometry.attributes.position;
    const inn = this._inner.geometry.attributes.position, te = this._teeth.geometry.attributes.position;
    const wid = 1 + 0.07 * Math.max(0, curve) + 0.04 * press - 0.05 * open;
    for (let i = 0; i < cols; i++) {
      const s = -1 + (2 * i) / LIP_NS;
      const e = Math.max(0, 1 - s * s);
      const e8 = Math.pow(e, 0.8);
      const x = this._mx[i] * wid;
      const zl = this._mz[i] + 0.0048 - 0.0012 * Math.abs(curve) * s * s;
      const yc = this._my + curve * 0.0062 * s * s - 0.0008 * curve;       // the corners turn up or down
      const yU = yc + open * 0.0022 * e8;
      const yL = yc - open * 0.0165 * e8;
      const thU = (0.0046 * Math.pow(e, 0.65) * (1 - 0.2 * g2(s, 0.17)) + 0.0003) * (1 - 0.5 * press);
      const thL = (0.0058 * Math.pow(e, 0.7) + 0.0003) * (1 - 0.45 * press) * (1 - 0.15 * open);
      const bU = 0.003 * Math.sqrt(e) * (1 - 0.4 * press), bL = 0.004 * Math.sqrt(e) * (1 - 0.4 * press);
      for (let r = 0; r <= LIP_NR; r++) {
        const a = (Math.PI * r) / LIP_NR, sa = Math.sin(a);
        up.setXYZ(r * cols + i, x, yU + (thU * (1 - Math.cos(a))) / 2, zl + bU * sa - 0.0012 * (1 - sa));
        lo.setXYZ(r * cols + i, x, yL - (thL * (1 + Math.cos(a))) / 2, zl + bL * sa - 0.0012 * (1 - sa));
      }
      inn.setXYZ(i, x, yL, zl - 0.0026);
      inn.setXYZ(cols + i, x, yU, zl - 0.0026);
      te.setXYZ(i, x * 0.9, Math.max(yL, yU - 0.0046 * Math.pow(e, 0.4)), zl - 0.0019);
      te.setXYZ(cols + i, x * 0.9, yU + 0.0005, zl - 0.0019);
    }
    up.needsUpdate = true;
    lo.needsUpdate = true;
    inn.needsUpdate = true;
    te.needsUpdate = true;
    this._lipU.geometry.computeVertexNormals();
    this._lipL.geometry.computeVertexNormals();
  }
}

export function buildHeroHead() {
  return new HeroHead();
}