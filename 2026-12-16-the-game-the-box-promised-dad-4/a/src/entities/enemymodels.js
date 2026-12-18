// HOME BY SIX — the six Halcyon Reclamation machines: models and procedural animation.
//
// Conventions:
//   * root's origin is the BOTTOM CENTRE of the enemy's hit box (x = centre, y = bottom), also for
//     the flyers. The model is built facing +X; setFacing(dir) turns it about Y (past the camera)
//     and leaves it in a slight three-quarter view. Turrets and wheels never turn.
//   * The model is fitted to ENEMY_DEFS[type].h; setScale(s) multiplies that (wheel children).
//   * animate(dt, timeSec, e) reads from the enemy record: state, vx, vy, onGround, aim (world
//     angle in radians), aimDist, telegraph (0..1), shielded, loaded, mount.
//   * Geometry is merged per material and cached per type, so a model costs a handful of meshes.
//   * gibs: [{geometry, material, offset}] (offset from root); gibGeos is the bare geometry list.
//   * muzzle is an Object3D inside the model (for effects; gameplay computes its own positions).

import * as THREE from 'three';
import { PALETTE, ENEMY_DEFS } from '../data/config.js';
import { TAU, clamp, clamp01, lerp, damp, wrapAngle } from '../core/engine.js';
import { labelTexture } from '../render/textures.js';
import { MAT, makePBR, makeGlow, makeFlasher } from '../render/materials.js';
import {
  roundedBox, armorPlate, lathe, ellipsoid, cylinder, torusArc, domeShell, ribbedCylinder, taperedLimb,
  scaleUV, mergeGeos, mesh, pivot
} from '../render/geo.js';

export const ENEMY_TYPES = ['server', 'bailiff', 'hopper', 'turret', 'interest', 'appraiser'];

const PI = Math.PI;
const HALF_PI = Math.PI / 2;
const REST = Object.freeze({ state: 'idle', vx: 0, vy: 0, aim: 0, telegraph: 0 });
const NOMINAL = {
  server: { h: 0.9, r: 0.75, tilt: 0.3 },
  bailiff: { h: 1.9, r: 1.1, tilt: 0.4 },
  hopper: { h: 1.2, r: 0.8, tilt: 0.3 },
  turret: { h: 1.0, r: 0.7, tilt: 0, noTurn: true },
  interest: { h: 1.1, r: 0.6, tilt: 0, noTurn: true },
  appraiser: { h: 1.2, r: 0.85, tilt: 0 }
};

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _d = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

const M = (name) => MAT[name] || MAT.steelDark || MAT.steel;

function at(geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  _q.setFromEuler(_e.set(rx, ry, rz));
  geo.applyMatrix4(_m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz)));
  return geo;
}

function strut(r, ax, ay, az, bx, by, bz, seg = 8) {
  _d.set(bx - ax, by - ay, bz - az);
  const len = _d.length() || 0.001;
  _q.setFromUnitVectors(_up, _d.multiplyScalar(1 / len));
  const g = cylinder(r, r, len, seg);
  g.applyMatrix4(_m.compose(_p.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _q, _s.set(1, 1, 1)));
  return g;
}

// A cylinder along +X: rFront at +X, rBack at -X.
function xcyl(rFront, rBack, len, seg = 12) {
  const g = cylinder(rFront, rBack, len, seg);
  g.rotateZ(-HALF_PI);
  return g;
}

const _cache = new Map();
function assemble(group, key, make) {
  let entry = _cache.get(key);
  if (!entry) {
    const by = new Map();
    make({
      add(mat, geo) {
        const m = mat || MAT.steel;
        let l = by.get(m);
        if (!l) by.set(m, (l = []));
        l.push(geo);
      }
    });
    entry = [];
    by.forEach((list, mat) => entry.push({ geo: mergeGeos(list), mat }));
    _cache.set(key, entry);
  }
  for (let i = 0; i < entry.length; i++) {
    const lit = !entry[i].mat.isMeshBasicMaterial;
    group.add(mesh(entry[i].geo, entry[i].mat, { cast: lit && !entry[i].mat.transparent, receive: false }));
  }
  return group;
}

const _flats = new Map();
function flat(w, h) {
  const k = w + 'x' + h;
  let g = _flats.get(k);
  if (!g) _flats.set(k, (g = new THREE.PlaneGeometry(w, h)));
  return g;
}

let _ball = null;
const ball = () => _ball || (_ball = ellipsoid(1, 1, 1, 10));

let _em = null;
function EM() {
  if (_em) return _em;
  _em = {
    blur: makePBR({ color: 0xe4def6, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide, roughness: 1 }),
    pastDue: makePBR({
      map: labelTexture('PAST\nDUE', { w: 288, h: 320, bg: PALETTE.halcyonWhite, fg: PALETTE.halcyonRed, border: 10, sub: 'HALCYON RECLAMATION' }),
      roughness: 0.5, rim: 1
    }),
    percent: makePBR({
      map: labelTexture('%', { w: 256, h: 256, bg: PALETTE.halcyonPurple, fg: '#ffffff', pad: 0.16 }),
      roughness: 0.35, metalness: 0.3, rim: 1
    }),
    lens: makePBR({ color: 0x10142a, roughness: 0.05, metalness: 0.9, clearcoat: 1 }),
    laser: makeGlow(PALETTE.halcyonRed, 5),
    flame: makeGlow(0x7ad8ff, 4)
  };
  return _em;
}

// ------------------------------------------------------------------ gibs
let _gibGeo = null;
function gibsFor(type) {
  if (!_gibGeo) {
    _gibGeo = {
      plate: armorPlate(0.42, 0.3, 0.04, 0.06, 0.03, 0.01),
      lump: roundedBox(0.26, 0.2, 0.22, 0.05, 1),
      chip: armorPlate(0.3, 0.22, 0.03, 0.03, 0.05, 0.008),
      rod: cylinder(0.05, 0.07, 0.42, 8),
      arc: torusArc(0.4, 0.1, PI * 0.7, 10, 6),
      shield: armorPlate(0.62, 0.72, 0.05, 0.08, 0.03, 0.012),
      blade: roundedBox(0.5, 0.02, 0.07, 0.008, 1)
    };
  }
  const G = _gibGeo;
  const hull = M('enemyHull'), acc = M('enemyAccent'), dark = M('enemyDark');
  const h = NOMINAL[type].h;
  const out = [
    { geometry: G.plate, material: hull, offset: new THREE.Vector3(0.15, h * 0.6, 0.1) },
    { geometry: G.lump, material: dark, offset: new THREE.Vector3(-0.1, h * 0.4, -0.1) },
    { geometry: G.chip, material: acc, offset: new THREE.Vector3(0, h * 0.75, 0) },
    { geometry: G.rod, material: M('steelDark'), offset: new THREE.Vector3(-0.2, h * 0.3, 0.1) }
  ];
  const extra = { server: [G.blade, G.blade], bailiff: [G.shield, G.shield, G.rod], hopper: [G.rod, G.lump], turret: [G.plate, G.rod], interest: [G.arc, G.arc, G.arc], appraiser: [G.plate, G.lump] }[type] || [];
  for (let i = 0; i < extra.length; i++) {
    out.push({ geometry: extra[i], material: i % 2 ? acc : hull, offset: new THREE.Vector3((i - 1) * 0.3, h * 0.5, 0) });
  }
  return out;
}

// ------------------------------------------------------------------ server drone
function buildServer(g, m) {
  const P = m.parts;
  const hull = (P.body = pivot('hull', [0, 0.42, 0]));
  g.add(hull);
  assemble(hull, 'server:hull', (p) => {
    const dark = M('enemyDark'), acc = M('enemyAccent');
    p.add(M('enemyHull'), ellipsoid(0.44, 0.27, 0.34, 16));
    p.add(acc, at(torusArc(0.41, 0.03, TAU, 24, 6), 0, 0, 0, HALF_PI, 0, 0, 1, 0.8, 1));
    p.add(dark, at(ellipsoid(0.16, 0.14, 0.24, 10), 0.33, 0.03, 0));
    for (const s of [-1, 1]) {
      p.add(M('enemyEye'), at(ellipsoid(0.065, 0.065, 0.065, 10), 0.44, 0.05, s * 0.12));
      p.add(M('steelDark'), strut(0.035, s * 0.24, 0.16, 0, s * 0.42, 0.36, 0, 8));
      p.add(dark, at(cylinder(0.06, 0.08, 0.14, 10), s * 0.42, 0.38, 0));
      p.add(acc, at(torusArc(0.31, 0.018, TAU, 28, 5), s * 0.42, 0.42, 0, HALF_PI));
      p.add(dark, at(roundedBox(0.32, 0.4, 0.03, 0.01, 1), 0.02, -0.02, s * 0.315));
      p.add(M('chrome'), at(roundedBox(0.12, 0.04, 0.035, 0.01, 1), 0.02, 0.16, s * 0.325));
    }
    p.add(acc, at(armorPlate(0.22, 0.26, 0.03, 0, 0, 0.008), -0.44, 0.14, 0, 0, 0, 0.3));
    p.add(M('steelDark'), strut(0.012, -0.1, 0.25, 0.1, -0.2, 0.62, 0.1, 5));
    p.add(M('glowRed'), at(ellipsoid(0.03, 0.03, 0.03, 6), -0.2, 0.64, 0.1));
    p.add(M('steelDark'), at(roundedBox(0.5, 0.07, 0.3, 0.02, 1), 0, -0.27, 0));
    for (let i = 0; i < 4; i++) p.add(M('paper'), at(lathe([[0, -0.16], [0.045, 0], [0, 0.02]], 6), -0.18 + i * 0.12, -0.3, i % 2 ? 0.06 : -0.06));
  });
  for (const s of [-1, 1]) {
    hull.add(mesh(flat(0.26, 0.33), M('paper'), { pos: [0.02, -0.03, s * 0.333], rot: [0, s > 0 ? 0 : PI, 0], cast: false }));
    const r = pivot('rotor', [s * 0.42, 0.46, 0]);
    assemble(r, 'server:rotor', (p) => {
      p.add(M('steelDark'), roundedBox(0.58, 0.015, 0.06, 0.006, 1));
      p.add(M('steelDark'), at(roundedBox(0.58, 0.015, 0.06, 0.006, 1), 0, 0, 0, 0, HALF_PI, 0));
      p.add(M('chrome'), at(ellipsoid(0.045, 0.04, 0.045, 8), 0, 0.02, 0));
      p.add(EM().blur, at(cylinder(0.29, 0.29, 0.004, 20), 0, 0.005, 0));
    });
    hull.add(r);
    P[s < 0 ? 'rotorA' : 'rotorB'] = r;
  }
  P.eye = mesh(ball(), M('glowRed'), { pos: [0.47, 0.05, 0], cast: false, receive: false });
  hull.add(P.eye);
  m.muzzle.position.set(0, -0.38, 0);
  hull.add(m.muzzle);
  m._anim = (dt, t, e) => {
    P.rotorA.rotation.y = t * 41;
    P.rotorB.rotation.y = -t * 41 + 1;
    const fwd = (e.vx || 0) * m._face;
    hull.rotation.z = damp(hull.rotation.z, clamp(-fwd * 0.045, -0.4, 0.4), 8, dt);
    hull.rotation.x = Math.sin(t * 3.1 + m.seed) * 0.07;
    hull.position.y = 0.42 + Math.sin(t * 5 + m.seed) * 0.025;
    const tg = clamp01(e.telegraph || 0);
    P.eye.scale.setScalar(tg > 0.02 ? 0.08 + tg * 0.14 * (0.7 + 0.3 * Math.sin(t * 50)) : 0.001);
  };
}

// ------------------------------------------------------------------ bailiff
function buildBailiff(g, m) {
  const P = m.parts;
  const hull = M('enemyHull'), acc = M('enemyAccent'), dark = M('enemyDark');
  const torso = (P.torso = pivot('torso', [0, 0.85, 0]));
  g.add(torso);
  assemble(torso, 'bailiff:torso', (p) => {
    p.add(dark, at(roundedBox(0.46, 0.26, 0.6, 0.08, 2), 0, 0.08, 0));
    p.add(hull, at(roundedBox(0.74, 0.68, 0.8, 0.18, 3), 0.02, 0.56, 0));
    p.add(acc, at(roundedBox(0.78, 0.1, 0.84, 0.04, 1), 0.02, 0.28, 0));
    for (const s of [-1, 1]) p.add(acc, at(ellipsoid(0.2, 0.17, 0.2, 12), 0, 0.84, s * 0.42));
    p.add(hull, at(domeShell(0.22, 0.95, 16, 0.04), 0.06, 0.9, 0));
    p.add(dark, at(roundedBox(0.2, 0.11, 0.36, 0.03, 1), 0.2, 0.98, 0));
    p.add(M('enemyRed'), at(armorPlate(0.12, 0.34, 0.02, 0.01, 0, 0.005), 0.4, 0.6, 0, 0, HALF_PI, 0));
    p.add(dark, at(roundedBox(0.26, 0.5, 0.5, 0.06, 1), -0.44, 0.58, 0));
    p.add(M('steelDark'), at(cylinder(0.05, 0.06, 0.3, 8), -0.5, 0.95, 0.14));
    p.add(M('glowRed'), at(ellipsoid(0.03, 0.03, 0.03, 6), -0.5, 1.12, 0.14));
  });
  P.visor = mesh(ball(), M('enemyEye'), { pos: [0.3, 0.98, 0], scale: [0.03, 0.035, 0.15], cast: false, receive: false });
  torso.add(P.visor);
  for (const s of [-1, 1]) {
    const hip = pivot('hip', [0, 0.85, s * 0.22]);
    assemble(hip, 'bailiff:thigh', (p) => {
      p.add(dark, taperedLimb(0.15, 0.11, 0.4, 0.02, 10));
      p.add(acc, at(ellipsoid(0.13, 0.13, 0.14, 10), 0, -0.4, 0));
    });
    const knee = pivot('knee', [0, -0.4, 0]);
    assemble(knee, 'bailiff:shin', (p) => {
      p.add(hull, taperedLimb(0.11, 0.09, 0.38, 0.03, 10));
      p.add(dark, at(roundedBox(0.4, 0.1, 0.26, 0.04, 1), 0.07, -0.4, 0));
      p.add(M('hazard'), at(roundedBox(0.1, 0.06, 0.27, 0.02, 1), 0.24, -0.39, 0));
    });
    hip.add(knee);
    g.add(hip);
    P[s > 0 ? 'hipL' : 'hipR'] = hip;
    P[s > 0 ? 'kneeL' : 'kneeR'] = knee;
  }
  const sh = (P.shield = pivot('shield', [0.56, 0.25, 0]));
  assemble(sh, 'bailiff:shield', (p) => {
    p.add(hull, at(armorPlate(1.0, 1.55, 0.06, 0.12, 0.04, 0.015), 0, 0, 0, 0, HALF_PI, 0));
    p.add(acc, at(roundedBox(0.05, 0.1, 1.0, 0.02, 1), 0.02, 0.72, 0));
    p.add(M('hazard'), at(scaleUV(roundedBox(0.04, 0.14, 0.88, 0.01, 1), 6, 1), 0.03, -0.66, 0));
    p.add(dark, at(roundedBox(0.05, 0.12, 0.5, 0.02, 1), 0.03, 0.52, 0));
    p.add(M('steelDark'), strut(0.04, -0.05, 0.1, 0, -0.4, 0.3, 0, 6));
  });
  sh.add(mesh(flat(0.72, 0.8), EM().pastDue, { pos: [0.055, -0.08, 0], rot: [0, HALF_PI, 0], cast: false }));
  torso.add(sh);
  const arm = (P.arm = pivot('arm', [0.08, 0.78, 0.48]));
  assemble(arm, 'bailiff:arm', (p) => {
    p.add(dark, at(xcyl(0.07, 0.09, 0.4, 10), 0.2, 0, 0));
    p.add(M('steel'), at(xcyl(0.09, 0.09, 0.3, 12), 0.5, 0, 0));
    p.add(M('enemyRed'), at(roundedBox(0.1, 0.24, 0.24, 0.03, 1), 0.7, 0, 0));
    p.add(dark, at(roundedBox(0.14, 0.2, 0.12, 0.03, 1), 0.42, -0.14, 0));
  });
  torso.add(arm);
  m.muzzle.position.set(0.8, 0, 0);
  arm.add(m.muzzle);
  let ph = m.seed, open = 0;
  m._anim = (dt, t, e) => {
    const sp = Math.abs(e.vx || 0);
    const k = Math.min(1, sp * 0.6);
    ph += sp * dt * 2.4;
    P.hipL.rotation.z = Math.sin(ph) * 0.5 * k;
    P.hipR.rotation.z = -Math.sin(ph) * 0.5 * k;
    P.kneeL.rotation.z = -0.08 - Math.max(0, Math.cos(ph)) * 0.7 * k;
    P.kneeR.rotation.z = -0.08 - Math.max(0, -Math.cos(ph)) * 0.7 * k;
    const tg = clamp01(e.telegraph || 0);
    torso.position.y = 0.85 + Math.abs(Math.sin(ph)) * 0.03 * k;
    torso.rotation.z = damp(torso.rotation.z, e.state === 'stun' ? 0.3 : -0.07 - tg * 0.1, 10, dt);
    open = damp(open, e.shielded === false ? 1 : 0, 14, dt);
    const f = m._face;
    sh.rotation.y = f * 1.2 * open;
    sh.position.z = -f * 0.55 * open;
    arm.position.z = f * 0.48;
    arm.rotation.z = lerp(-1.25, 0.05, open) + (e.state === 'recover' ? 0.25 * Math.max(0, 1 - open * 0.5) : 0);
    const v = 1 + tg * 1.6 * (0.7 + 0.3 * Math.sin(t * 46));
    P.visor.scale.set(0.03 * v, 0.035 * v, 0.15);
  };
}

// ------------------------------------------------------------------ hopper
function buildHopper(g, m) {
  const P = m.parts;
  assemble(g, 'hopper:foot', (p) => {
    p.add(M('enemyDark'), at(cylinder(0.24, 0.32, 0.09, 16), 0, 0.045, 0));
    p.add(M('hazard'), at(scaleUV(cylinder(0.325, 0.325, 0.035, 16, true), 8, 1), 0, 0.02, 0));
    p.add(M('steelDark'), at(cylinder(0.11, 0.13, 0.08, 10), 0, 0.12, 0));
  });
  const spring = (P.spring = pivot('spring', [0, 0.1, 0]));
  assemble(spring, 'hopper:spring', (p) => {
    p.add(M('chrome'), at(ribbedCylinder(0.1, 1, 8, 0.04, 12), 0, 0.5, 0));
    p.add(M('steelDark'), at(cylinder(0.04, 0.04, 1, 8), 0, 0.5, 0));
  });
  g.add(spring);
  const pod = (P.pod = pivot('pod', [0, 0.46, 0]));
  assemble(pod, 'hopper:pod', (p) => {
    const acc = M('enemyAccent'), dark = M('enemyDark');
    p.add(M('enemyHull'), lathe([[0, 0], [0.2, 0.02], [0.36, 0.2], [0.38, 0.42], [0.27, 0.6], [0.2, 0.62], [0, 0.62]], 18));
    p.add(acc, lathe([[0.2, 0.6], [0.31, 0.8], [0.28, 0.81], [0.17, 0.62]], 18));
    p.add(acc, at(torusArc(0.385, 0.028, TAU, 24, 6), 0, 0.32, 0, HALF_PI));
    p.add(dark, at(ellipsoid(0.1, 0.13, 0.2, 10), 0.31, 0.36, 0));
    p.add(M('enemyEye'), at(ellipsoid(0.05, 0.07, 0.13, 10), 0.37, 0.37, 0));
    for (const s of [-1, 1]) {
      p.add(acc, at(armorPlate(0.26, 0.3, 0.03, 0.02, 0, 0.008), -0.12, 0.3, s * 0.39, 0, s > 0 ? 0 : PI, 0));
      p.add(dark, strut(0.03, s * 0.1, 0.05, 0, s * 0.26, -0.12, 0, 6));
    }
    p.add(M('steelDark'), strut(0.014, -0.2, 0.6, 0, -0.3, 0.95, 0, 5));
    p.add(M('glowRed'), at(ellipsoid(0.03, 0.03, 0.03, 6), -0.3, 0.97, 0));
  });
  g.add(pod);
  const bomb = (P.bomb = pivot('bomb', [0, 0.74, 0]));
  assemble(bomb, 'hopper:bomb', (p) => {
    p.add(M('enemyDark'), ellipsoid(0.17, 0.17, 0.17, 12));
    p.add(M('glowRed'), at(ellipsoid(0.05, 0.05, 0.05, 8), 0, 0.17, 0));
  });
  pod.add(bomb);
  m.muzzle.position.set(0, 0.9, 0);
  pod.add(m.muzzle);
  let L = 0.36;
  m._anim = (dt, t, e) => {
    const air = e.onGround === false;
    const want = e.state === 'crouch' ? 0.13 : air ? ((e.vy || 0) > 0 ? 0.6 : 0.48) : 0.36;
    L = damp(L, want, e.state === 'crouch' ? 18 : 26, dt);
    spring.scale.y = L;
    pod.position.y = 0.1 + L;
    const fwd = (e.vx || 0) * m._face;
    pod.rotation.z = damp(pod.rotation.z, air ? clamp(-fwd * 0.04, -0.4, 0.4) : Math.sin(t * 2 + m.seed) * 0.03, 10, dt);
    bomb.visible = e.loaded !== false;
    const tg = clamp01(e.telegraph || 0);
    bomb.scale.setScalar(1 + tg * 0.25 * Math.sin(t * 40));
  };
}

// ------------------------------------------------------------------ lien turret
function buildTurret(g, m) {
  const P = m.parts;
  const mount = (P.mount = pivot('mount', [0, 0.5, 0]));
  assemble(mount, 'turret:mount', (p) => {
    p.add(M('steelDark'), lathe([[0.52, -0.5], [0.52, -0.42], [0.3, -0.34], [0.2, -0.16], [0, -0.16]], 18));
    p.add(M('hazard'), at(scaleUV(cylinder(0.53, 0.53, 0.06, 18, true), 10, 1), 0, -0.46, 0));
    for (let i = 0; i < 6; i++) p.add(M('chrome'), at(ellipsoid(0.035, 0.03, 0.035, 6), Math.cos(i * 1.047) * 0.42, -0.4, Math.sin(i * 1.047) * 0.42));
  });
  g.add(mount);
  const head = (P.head = pivot('head', [0, 0.5, 0]));
  assemble(head, 'turret:head', (p) => {
    const acc = M('enemyAccent'), dark = M('enemyDark');
    p.add(M('enemyHull'), ellipsoid(0.34, 0.3, 0.32, 16));
    for (const s of [-1, 1]) {
      p.add(acc, at(cylinder(0.2, 0.2, 0.06, 16), 0, 0, s * 0.31, HALF_PI));
      p.add(M('steelDark'), at(xcyl(0.05, 0.055, 0.52, 10), 0.5, -0.02, s * 0.09));
      p.add(M('chrome'), at(xcyl(0.07, 0.07, 0.08, 10), 0.74, -0.02, s * 0.09));
    }
    p.add(dark, at(roundedBox(0.2, 0.2, 0.34, 0.05, 1), 0.3, -0.02, 0));
    p.add(dark, at(ellipsoid(0.1, 0.08, 0.1, 10), 0.2, 0.2, 0));
    p.add(acc, at(armorPlate(0.3, 0.2, 0.03, 0.04, 0, 0.008), -0.3, 0.02, 0, 0, -HALF_PI, 0));
    p.add(M('steelDark'), strut(0.012, -0.1, 0.25, -0.1, -0.22, 0.5, -0.1, 5));
  });
  g.add(head);
  P.eye = mesh(ball(), M('enemyEye'), { pos: [0.27, 0.21, 0], scale: 0.06, cast: false, receive: false });
  head.add(P.eye);
  for (const s of [-1, 1]) {
    const sh = pivot('shutter', [0.28, s * 0.13 - 0.02, 0]);
    assemble(sh, 'turret:shutter', (p) => {
      p.add(M('enemyAccent'), at(armorPlate(0.36, 0.16, 0.025, 0.04, 0, 0.006), 0.24, 0, 0, 0, HALF_PI, 0, 1, 1, 1));
      p.add(M('enemyAccent'), at(roundedBox(0.26, 0.025, 0.36, 0.008, 1), 0.12, 0, 0));
    });
    sh.scale.y = s;
    head.add(sh);
    P[s > 0 ? 'shutU' : 'shutD'] = sh;
  }
  m.muzzle.position.set(0.8, -0.02, 0);
  head.add(m.muzzle);
  let open = 0, cur = '';
  m.setMount = (kind) => {
    cur = kind;
    mount.rotation.z = kind === 'ceiling' ? PI : kind === 'wallLeft' ? -HALF_PI : kind === 'wallRight' ? HALF_PI : 0;
  };
  m._anim = (dt, t, e) => {
    if ((e.mount || 'floor') !== cur) m.setMount(e.mount || 'floor');
    const aim = typeof e.aim === 'number' ? e.aim : 0;
    head.rotation.z += wrapAngle(aim - head.rotation.z) * (1 - Math.exp(-dt * 30));
    head.scale.y = Math.cos(head.rotation.z) < 0 ? -1 : 1;
    const tg = clamp01(e.telegraph || 0);
    open = damp(open, e.state === 'fire' || tg > 0.2 ? 1 : 0, 16, dt);
    P.shutU.rotation.z = open * 1.0;
    P.shutD.rotation.z = -open * 1.0;
    P.eye.scale.setScalar(0.06 * (1 + tg * 1.5 * (0.7 + 0.3 * Math.sin(t * 48))));
  };
}

// ------------------------------------------------------------------ compound-interest wheel
function buildInterest(g, m) {
  const P = m.parts;
  const wheel = (P.wheel = pivot('wheel', [0, 0.55, 0]));
  assemble(wheel, 'interest:wheel', (p) => {
    const acc = M('enemyAccent');
    p.add(M('enemyDark'), torusArc(0.44, 0.11, TAU, 32, 10));
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU;
      p.add(acc, at(roundedBox(0.12, 0.07, 0.24, 0.02, 1), Math.cos(a) * 0.53, Math.sin(a) * 0.53, 0, 0, 0, a + HALF_PI));
    }
    p.add(M('enemyHull'), at(cylinder(0.36, 0.36, 0.16, 24), 0, 0, 0, HALF_PI));
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU + 0.3;
      p.add(M('steel'), at(lathe([[0.045, 0], [0, 0.16]], 6), Math.cos(a) * 0.5, Math.sin(a) * 0.5, 0.13, 0, 0, a - HALF_PI));
      p.add(M('steel'), at(lathe([[0.045, 0], [0, 0.16]], 6), Math.cos(a) * 0.5, Math.sin(a) * 0.5, -0.13, 0, 0, a - HALF_PI));
    }
  });
  let disc = _flats.get('pct');
  if (!disc) _flats.set('pct', (disc = new THREE.CircleGeometry(0.31, 28)));
  for (const s of [-1, 1]) wheel.add(mesh(disc, EM().percent, { pos: [0, 0, s * 0.083], rot: [0, s > 0 ? 0 : PI, 0], cast: false }));
  const glow = (P.glow = pivot('glow'));
  assemble(glow, 'interest:glow', (p) => {
    for (const s of [-1, 1]) p.add(M('glowRed'), at(torusArc(0.335, 0.016, TAU, 28, 5), 0, 0, s * 0.088));
  });
  wheel.add(glow);
  g.add(wheel);
  m.muzzle.position.set(0, 0.55, 0);
  g.add(m.muzzle);
  let sq = 0, wasGround = true;
  m._anim = (dt, t, e) => {
    const vx = e.vx || 0;
    wheel.rotation.z -= (vx * dt) / (0.55 * m.scale);
    wheel.rotation.y = Math.sin(t * 3 + m.seed) * 0.16 + clamp(vx * 0.02, -0.25, 0.25);
    const onG = e.onGround !== false;
    if (onG && !wasGround) sq = 0.3;
    wasGround = onG;
    sq *= Math.exp(-dt * 10);
    g.scale.set(1 + sq * 0.5, 1 - sq, 1);
    const hot = clamp01(Math.abs(vx) / 12);
    glow.scale.setScalar(1 + hot * 0.08 * Math.sin(t * 30));
    glow.visible = hot > 0.25 || Math.floor(t * 3 + m.seed) % 2 === 0;
  };
}

// ------------------------------------------------------------------ appraiser
function buildAppraiser(g, m) {
  const P = m.parts;
  const hull = (P.body = pivot('hull', [0, 0.6, 0]));
  g.add(hull);
  assemble(hull, 'appraiser:hull', (p) => {
    const acc = M('enemyAccent'), dark = M('enemyDark');
    p.add(M('enemyHull'), lathe([[0, -0.32], [0.2, -0.3], [0.34, -0.1], [0.36, 0.15], [0.25, 0.36], [0, 0.42]], 20));
    p.add(acc, at(torusArc(0.365, 0.03, TAU, 24, 6), 0, 0.08, 0, HALF_PI));
    p.add(dark, lathe([[0.14, -0.3], [0.2, -0.46], [0.16, -0.46], [0.1, -0.3]], 14));
    for (const s of [-1, 1]) {
      p.add(acc, at(ellipsoid(0.16, 0.11, 0.1, 10), -0.06, -0.04, s * 0.4));
      p.add(dark, at(armorPlate(0.2, 0.22, 0.025, 0, 0, 0.006), -0.24, 0.0, s * 0.42, 0, 0, 0.4));
    }
    p.add(M('steelDark'), at(xcyl(0.11, 0.11, 0.62, 12), 0.02, 0.5, 0));
    p.add(M('enemyRed'), at(xcyl(0.05, 0.1, 0.1, 12), 0.37, 0.5, 0));
    p.add(dark, at(xcyl(0.12, 0.09, 0.08, 12), -0.32, 0.5, 0));
    p.add(M('steelDark'), strut(0.02, 0.15, -0.2, 0.25, 0.32, -0.36, 0.3, 6));
    p.add(dark, at(roundedBox(0.03, 0.3, 0.24, 0.01, 1), 0.34, -0.4, 0.3, 0, 0, -0.3));
    p.add(M('paper'), at(new THREE.PlaneGeometry(0.2, 0.26), 0.362, -0.395, 0.3, 0, HALF_PI, -0.3));
  });
  const flame = (P.flame = mesh(lathe([[0.13, 0], [0.07, -0.3], [0, -0.42]], 10), EM().flame, { pos: [0, -0.46, 0], cast: false, receive: false }));
  hull.add(flame);
  const head = (P.head = pivot('head', [0.18, 0.1, 0]));
  assemble(head, 'appraiser:head', (p) => {
    p.add(M('enemyDark'), at(xcyl(0.17, 0.19, 0.3, 16), 0.16, 0, 0));
    p.add(EM().lens, at(ellipsoid(0.05, 0.15, 0.15, 14), 0.31, 0, 0));
    p.add(M('enemyEye'), at(ellipsoid(0.03, 0.06, 0.06, 10), 0.35, 0, 0));
    p.add(M('brass'), at(torusArc(0.165, 0.022, TAU, 20, 6), 0.31, 0, 0, 0, HALF_PI, 0));
    p.add(M('brass'), strut(0.008, 0.3, -0.16, 0.05, 0.05, -0.3, 0.12, 4));
  });
  hull.add(head);
  let beam = _flats.get('laser');
  if (!beam) _flats.set('laser', (beam = at(xcyl(0.012, 0.012, 1, 6), 0.5, 0, 0)));
  const laser = (P.laser = mesh(beam, EM().laser, { pos: [0.36, 0, 0], cast: false, receive: false }));
  laser.visible = false;
  head.add(laser);
  m.muzzle.position.set(0.42, 0.5, 0);
  hull.add(m.muzzle);
  m._anim = (dt, t, e) => {
    hull.position.y = 0.6 + Math.sin(t * 2.6 + m.seed) * 0.04;
    const fwd = (e.vx || 0) * m._face;
    hull.rotation.z = damp(hull.rotation.z, clamp(-fwd * 0.04, -0.3, 0.3), 6, dt);
    flame.scale.set(1, 0.7 + 0.3 * Math.sin(t * 37 + m.seed) + Math.max(0, e.vy || 0) * 0.08, 1);
    const aim = typeof e.aim === 'number' ? e.aim : 0;
    const local = clamp(wrapAngle(m._face > 0 ? aim : PI - aim), -1.35, 1.35) - hull.rotation.z;
    head.rotation.z = damp(head.rotation.z, local, 20, dt);
    const tg = clamp01(e.telegraph || 0);
    laser.visible = tg > 0.02;
    if (laser.visible) {
      const w = 1 + tg * 2.5 * (0.6 + 0.4 * Math.sin(t * 44));
      laser.scale.set(Math.max(0.5, (e.aimDist || 10) / m.scale - 0.5), w, w);
    }
  };
}

const BUILD = { server: buildServer, bailiff: buildBailiff, hopper: buildHopper, turret: buildTurret, interest: buildInterest, appraiser: buildAppraiser };

// ------------------------------------------------------------------ the model
export function buildEnemyModel(type, opts = {}) {
  const t = BUILD[type] ? type : 'server';
  const nom = NOMINAL[t];
  const def = ENEMY_DEFS && ENEMY_DEFS[t];
  const fit = def && def.h > 0 ? clamp(def.h / nom.h, 0.6, 1.8) : 1;
  const root = pivot('enemy:' + t);
  const rig = pivot('rig');
  root.add(rig);
  const gibs = gibsFor(t);
  const m = {
    root, rig, type: t, parts: {}, muzzle: new THREE.Object3D(), gibs, gibGeos: gibs.map((g) => g.geometry),
    radius: nom.r, scale: 1, seed: Math.random() * TAU, _face: 1, _yaw: 0, _anim: null, _flash: null
  };
  BUILD[t](rig, m, opts);
  try {
    m._flash = makeFlasher(root);
  } catch (err) {
    m._flash = null;
  }
  const yawFor = (dir) => (nom.noTurn ? 0 : dir > 0 ? -nom.tilt : nom.tilt - PI);
  m.setScale = (s) => {
    m.scale = fit * (s > 0 ? s : 1);
    rig.scale.setScalar(m.scale);
    m.radius = nom.r * m.scale;
  };
  m.setFacing = (dir, instant) => {
    m._face = dir < 0 ? -1 : 1;
    if (instant) {
      m._yaw = yawFor(m._face);
      root.rotation.y = m._yaw;
    }
  };
  m.setFlash = (v) => {
    if (m._flash && typeof m._flash.set === 'function') m._flash.set(clamp01(v));
  };
  m.animate = (dt, timeSec, e) => {
    if (!(dt >= 0)) dt = 0;
    m._yaw = damp(m._yaw, yawFor(m._face), 14, dt);
    root.rotation.y = m._yaw;
    m._anim(dt, timeSec || 0, e || REST);
    if (m._flash && typeof m._flash.update === 'function') m._flash.update(dt);
  };
  m.reset = () => {
    m.seed = Math.random() * TAU;
    root.scale.setScalar(1);
    root.visible = true;
    m.setFlash(0);
  };
  m.setScale(opts.scale);
  m.setFacing(1, true);
  return m;
}