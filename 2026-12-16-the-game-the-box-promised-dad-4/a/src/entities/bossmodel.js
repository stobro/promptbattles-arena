// HOME BY SIX — THE CLOSER, Senior Vice President of Reclamation: a walking stepped-tower office
// block with a domed head, a monocle, a tie-shaped radiator, a FORECLOSED stamp arm, a wrecking
// pendulum, a shoulder pen-laser, fine-print racks and a shuttered core.
//
// Conventions for the fight logic:
//   * root stands on the arena floor (y = 0 at its origin) and the tower FACES +Z, towards the
//     camera. Place root BOSS_DIMS.laneZ metres behind the gameplay plane (root.position.z =
//     -BOSS_DIMS.laneZ): the stamp, the wrecking ball and the pen's target then lie on z = 0.
//     The stamp arm is on its -X side, the pendulum and the pen on its +X side.
//   * pose(p) takes any subset of these and remembers the rest (lengths in root-local metres):
//       rise 0..1 (0 = below the floor), lean (radians, forward), walk (phase, radians),
//       headYaw, headPitch, stamp 0..1 (0 = raised, 1 = slammed on the floor), stampX, stampY
//       (floor height under the stamp), swing (pendulum angle, radians, + swings to +X),
//       ballLift (metres of chain reeled in), penAim (x of the lane point the nib points at),
//       penY (its height), shutter 0..1 (core doors), racks 0..1 (launchers raised).
//   * weakNodes (stamp, pen, eye, core) and nodes (stampPad, ball, nib, boomTip, rackL, rackR) are
//     Object3Ds: use getWorldPosition(). BOSS_DIMS has the radii.
//   * setFlash(part, v): 'stamp' | 'pen' | 'eye' | 'core' | 'body' | 'all'. setDamage(part, 0..3)
//     shows scorched, glowing wounds (damageNodes[part] are their anchors, for smoke).
//   * pieces: every mesh with its rest transform {mesh, origin, quat, parent}, for the break-up.

import * as THREE from 'three';
import { PALETTE, BOSS_DEF } from '../data/config.js';
import { TAU, clamp, clamp01, lerp } from '../core/engine.js';
import { labelTexture } from '../render/textures.js';
import { MAT, makePBR, makeFlasher } from '../render/materials.js';
import {
  roundedBox, armorPlate, lathe, ellipsoid, cylinder, torusArc, domeShell, extrudeShape, tubePath,
  scaleUV, worldUV, mergeGeos, mesh, pivot
} from '../render/geo.js';

const PI = Math.PI;
const HALF_PI = Math.PI / 2;

export const BOSS_DIMS = {
  height: 27, laneZ: 9, hipY: 8, armA: 10, armB: 10,
  stampDrop: 2.75, stampRest: 12.5, stampHalfW: 2.1, stampHalfH: 0.9,
  chain: 11.2, ballR: 1.15, eyeR: 1.3, coreR: 1.5, penR: 1.1
};
const D = BOSS_DIMS;

const _m = new THREE.Matrix4();
const _inv = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _d = new THREE.Vector3();
const _t = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

const M = (name, alt) => MAT[name] || MAT[alt] || MAT.steelDark || MAT.steel;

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

// Fills a group with one merged mesh per material.
function fill(group, make) {
  const by = new Map();
  make({
    add(mat, geo) {
      const m = mat || MAT.steel;
      let l = by.get(m);
      if (!l) by.set(m, (l = []));
      l.push(geo);
    }
  });
  by.forEach((list, mat) => {
    const lit = !mat.isMeshBasicMaterial;
    group.add(mesh(mergeGeos(list), mat, { cast: lit && !mat.transparent, receive: lit }));
  });
  return group;
}

const smooth = (t) => t * t * (3 - 2 * t);
const wall = (w, h, d, r = 0.25) => worldUV(at(roundedBox(w, h, d, r, 1), 0, h / 2, 0), 13.6);

export function buildBoss() {
  const hullM = M('bossHull', 'towerWindows'), trim = M('bossTrim', 'towerLilac'), dark = M('steelDark'), steel = M('steel');
  const brass = M('brass', 'domeGold'), red = M('enemyRed', 'glowRed'), hazard = M('hazard', 'steelDark');
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const woundMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  woundMat.color.setRGB(5, 1.6, 0.3);
  const scorchMat = makePBR({ color: 0x15101a, roughness: 1 });
  const lensMat = makePBR({ color: 0x9fd8ff, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.3, depthWrite: false });
  const stampFace = makePBR({
    map: labelTexture('FORECLOSED', { w: 1024, h: 256, bg: PALETTE.halcyonRed, fg: '#ffffff', border: 14 }), roughness: 0.5, rim: 1
  });
  const plaqueMat = makePBR({
    map: labelTexture('SENIOR VICE PRESIDENT', { w: 1024, h: 192, bg: '#c9a03a', fg: '#2a1a08', border: 8, sub: 'OF RECLAMATION · ' + String((BOSS_DEF && BOSS_DEF.name) || 'THE CLOSER').toUpperCase() }),
    roughness: 0.35, metalness: 0.6, rim: 1
  });

  const root = pivot('boss');
  const all = pivot('all');
  root.add(all);
  const body = pivot('body', [0, D.hipY, 0]);
  all.add(body);

  // ---------------------------------------------------------------- terraced torso
  const shell = pivot('shell');
  body.add(shell);
  const TIERS = [{ y: 0, h: 5.2, w: 13, d: 8 }, { y: 5.2, h: 4.8, w: 11, d: 7 }, { y: 10, h: 3, w: 8, d: 6 }];
  TIERS.forEach((T, i) => {
    const tier = pivot('tier' + i, [0, T.y, 0]);
    fill(tier, (p) => {
      p.add(hullM, wall(T.w, T.h, T.d));
      p.add(trim, at(roundedBox(T.w + 0.9, 0.45, T.d + 0.9, 0.14, 1), 0, T.h + 0.1, 0));
      p.add(trim, at(roundedBox(T.w + 0.5, 0.3, T.d + 0.5, 0.1, 1), 0, 0.15, 0));
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) p.add(dark, at(roundedBox(0.6, 1.1, 0.6, 0.12, 1), sx * (T.w / 2 + 0.1), T.h + 0.8, sz * (T.d / 2 + 0.1)));
        p.add(dark, at(roundedBox(0.5, T.h, 0.7, 0.1, 1), sx * (T.w / 2 - 0.1), T.h / 2, T.d / 2 + 0.05));
      }
      if (i === 0) {
        p.add(dark, at(roundedBox(T.w - 2, 1.2, T.d - 1.5, 0.3, 1), 0, -0.5, 0));
        p.add(M('neonRed', 'glowRed'), at(roundedBox(T.w * 0.7, 0.14, 0.14, 0.05, 1), 0, T.h + 0.4, T.d / 2 + 0.5));
        p.add(steel, tubePath([[-5.2, 0.2, 4.2], [-5.2, 4.9, 4.2], [-4.4, 4.9, 3.7], [-4.4, 9.6, 3.7]], 0.28, 0, false, 0.5));
      }
      if (i === 2) {
        // the tie-shaped radiator
        p.add(red, at(extrudeShape([[-0.45, 0], [0.45, 0], [0.75, -1.9], [0, -2.6], [-0.75, -1.9]], 0.3, 0.05), 0, 2.75, T.d / 2 + 0.18));
        p.add(red, at(roundedBox(1.1, 0.55, 0.5, 0.15, 2), 0, 2.85, T.d / 2 + 0.2));
        for (let k = 0; k < 6; k++) p.add(dark, at(roundedBox(1.3 - Math.abs(k - 3.4) * 0.16, 0.06, 0.12, 0.02, 1), 0, 2.3 - k * 0.32, T.d / 2 + 0.38));
        p.add(trim, at(extrudeShape([[-2.6, 3.05], [-0.7, 3.05], [-0.2, 2.2]], 0.2, 0.03), 0, 0, T.d / 2 + 0.12));
        p.add(trim, at(extrudeShape([[2.6, 3.05], [0.2, 2.2], [0.7, 3.05]], 0.2, 0.03), 0, 0, T.d / 2 + 0.12));
      }
    });
    shell.add(tier);
  });
  shell.add(mesh(new THREE.PlaneGeometry(7.6, 1.42), plaqueMat, { pos: [0, 1.3, 4.14], cast: false, name: 'plaque' }));

  // ---------------------------------------------------------------- the core behind its shutters
  const chest = pivot('chest', [0, 7.6, 3.5]);
  body.add(chest);
  fill(chest, (p) => {
    p.add(dark, at(roundedBox(5.2, 4.3, 0.5, 0.15, 1), 0, 0, -0.1));
    p.add(brass, at(torusArc(1.75, 0.16, TAU, 32, 8), 0, 0, 0.12));
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU;
      p.add(steel, strut(0.07, Math.cos(a) * 1.75, Math.sin(a) * 1.75, 0.1, Math.cos(a) * 2.4, Math.sin(a) * 2.0, 0.1, 6));
    }
    p.add(hazard, at(scaleUV(roundedBox(5.3, 0.2, 0.2, 0.05, 1), 16, 1), 0, -2.2, 0.2));
  });
  const core = pivot('core', [0, 0, 0.1]);
  chest.add(core);
  fill(core, (p) => {
    p.add(coreMat, ellipsoid(1.25, 1.25, 0.9, 20));
    p.add(brass, at(torusArc(1.45, 0.07, TAU, 28, 6), 0, 0, 0.35, 0.5, 0, 0));
    p.add(brass, at(torusArc(1.45, 0.07, TAU, 28, 6), 0, 0, 0.35, -0.5, 0.4, 0));
  });
  const shutters = [];
  for (const s of [-1, 1]) {
    const sh = pivot(s < 0 ? 'coreShutterL' : 'coreShutterR', [s * 2.35, 0, 0.3]);
    fill(sh, (p) => {
      p.add(trim, at(armorPlate(2.35, 4.0, 0.28, 0.1, 0.05, 0.05), -s * 1.175, 0, 0));
      p.add(hazard, at(scaleUV(roundedBox(2.2, 0.35, 0.08, 0.03, 1), 6, 1), -s * 1.175, -1.5, 0.16));
      p.add(dark, at(roundedBox(0.2, 3.4, 0.12, 0.04, 1), -s * 2.2, 0, 0.14));
      for (const y of [-1.2, 1.2]) p.add(dark, at(cylinder(0.18, 0.18, 0.7, 10), 0, y, 0));
      p.add(brass, at(ellipsoid(0.16, 0.16, 0.1, 8), -s * 1.9, 0.4, 0.2));
    });
    chest.add(sh);
    shutters.push(sh);
  }

  // ---------------------------------------------------------------- head
  const head = pivot('head', [0, 13.2, 0.2]);
  body.add(head);
  fill(head, (p) => {
    p.add(dark, at(cylinder(1.7, 2.1, 0.9, 20), 0, 0.45, 0));
    p.add(M('domeGold', 'brass'), at(scaleUV(domeShell(3.1, 0.85, 36, 0.25), 8, 3), 0, 0.85, 0));
    p.add(trim, at(torusArc(3.15, 0.14, TAU, 36, 8), 0, 0.95, 0, HALF_PI));
    p.add(trim, at(roundedBox(3.4, 0.4, 0.9, 0.12, 1), -0.2, 2.95, 2.45, 0.2, 0, -0.14));
    p.add(dark, at(roundedBox(2.3, 0.3, 0.4, 0.08, 1), 0, 1.2, 2.95));
    for (let k = 0; k < 6; k++) p.add(red, at(roundedBox(0.2, 0.2, 0.1, 0.03, 1), -0.9 + k * 0.36, 1.2, 3.14));
    p.add(brass, at(lathe([[0.5, 0], [0.38, 0.14], [0.14, 0.25], [0.11, 0.7], [0.22, 0.82], [0, 1.0]], 14), 0, 3.42, 0));
    p.add(dark, strut(0.06, -1.3, 3.0, -0.6, -1.6, 5.6, -0.6, 6));
    p.add(dark, strut(0.03, -2.0, 4.9, -0.6, -1.2, 4.9, -0.6, 5));
    p.add(M('glowRed'), at(ellipsoid(0.14, 0.14, 0.14, 8), -1.6, 5.7, -0.6));
  });
  const eye = pivot('eye', [0, 2.05, 2.72]);
  head.add(eye);
  fill(eye, (p) => {
    p.add(dark, at(cylinder(1.25, 1.35, 0.7, 24), 0, 0, 0, HALF_PI));
    p.add(eyeMat, at(ellipsoid(0.78, 0.78, 0.4, 18), 0, 0, 0.3));
    p.add(dark, at(ellipsoid(0.28, 0.28, 0.14, 12), 0, 0, 0.66));
    p.add(brass, at(torusArc(1.36, 0.12, TAU, 32, 8), 0, 0, 0.5));
    p.add(lensMat, at(cylinder(1.3, 1.3, 0.05, 28), 0, 0, 0.62, HALF_PI));
    p.add(brass, tubePath([[1.3, -0.4, 0.5], [2.0, -1.6, 0.3], [2.4, -1.5, -0.6]], 0.045, 0, false, 0.4));
  });

  // ---------------------------------------------------------------- the stamp arm
  const A = D.armA, B = D.armB;
  const stampShoulder = pivot('stampShoulder', [-6.6, 8.6, 1.2]);
  stampShoulder.rotation.order = 'YXZ';
  body.add(stampShoulder);
  fill(stampShoulder, (p) => {
    p.add(trim, ellipsoid(1.6, 1.6, 1.6, 16));
    p.add(hullM, worldUV(at(roundedBox(1.9, A - 1.6, 1.9, 0.2, 1), 0, -A / 2, 0), 13.6));
    p.add(trim, at(roundedBox(2.2, 0.4, 2.2, 0.1, 1), 0, -1.6, 0));
    p.add(trim, at(roundedBox(2.2, 0.4, 2.2, 0.1, 1), 0, -A + 1.3, 0));
    p.add(steel, strut(0.16, 0.7, -1.2, 1.05, 0.7, -A + 1.2, 1.05, 8));
  });
  const stampElbow = pivot('stampElbow', [0, -A, 0]);
  stampShoulder.add(stampElbow);
  fill(stampElbow, (p) => {
    p.add(dark, at(cylinder(1.25, 1.25, 2.3, 20), 0, 0, 0, 0, 0, HALF_PI));
    p.add(brass, at(cylinder(0.5, 0.5, 2.5, 12), 0, 0, 0, 0, 0, HALF_PI));
    p.add(hullM, worldUV(at(roundedBox(1.6, B - 1.8, 1.6, 0.18, 1), 0, -B / 2, 0), 13.6));
    p.add(trim, at(roundedBox(1.9, 0.35, 1.9, 0.1, 1), 0, -B + 1.1, 0));
    p.add(steel, strut(0.2, -0.5, -1.4, -0.95, -0.5, -B + 1.0, -0.95, 8));
    p.add(hazard, at(scaleUV(roundedBox(1.66, 0.5, 1.66, 0.1, 1), 8, 1), 0, -B * 0.5, 0));
  });
  const stampHead = pivot('stampHead', [0, -B, 0]);
  stampElbow.add(stampHead);
  fill(stampHead, (p) => {
    p.add(dark, at(ellipsoid(0.9, 0.9, 0.9, 14), 0, 0, 0));
    p.add(brass, at(cylinder(0.5, 0.75, 1.3, 14), 0, -0.65, 0));
    p.add(dark, at(roundedBox(4.3, 1.4, 2.8, 0.25, 2), 0, -1.9, 0));
    p.add(brass, at(roundedBox(4.4, 0.22, 2.9, 0.08, 1), 0, -1.35, 0));
    p.add(red, at(roundedBox(4.1, 0.36, 2.6, 0.1, 1), 0, -2.57, 0));
  });
  stampHead.add(mesh(new THREE.PlaneGeometry(3.9, 0.98), stampFace, { pos: [0, -1.98, 1.41], cast: false, name: 'stampLabel' }));
  stampHead.add(mesh(new THREE.PlaneGeometry(3.9, 2.3), stampFace, { pos: [0, -2.76, 0], rot: [HALF_PI, 0, 0], cast: false, name: 'stampPad' }));

  // ---------------------------------------------------------------- the wrecking pendulum
  const ballShoulder = pivot('ballShoulder', [6.6, 8.6, 1.2]);
  body.add(ballShoulder);
  const TIP = new THREE.Vector3(-5.4, -3.8, D.laneZ - 1.2);
  fill(ballShoulder, (p) => {
    p.add(trim, ellipsoid(1.6, 1.6, 1.6, 16));
    p.add(dark, strut(0.55, 0, 0, 0, TIP.x, TIP.y, TIP.z, 12));
    p.add(steel, strut(0.14, 0, 1.4, 0.3, TIP.x, TIP.y + 0.7, TIP.z, 6));
    p.add(steel, strut(0.14, 0.4, -1.3, 0.3, TIP.x + 0.2, TIP.y - 0.6, TIP.z, 6));
    for (let k = 1; k < 5; k++) {
      const f = k / 5;
      p.add(hazard, at(scaleUV(cylinder(0.6, 0.6, 0.5, 12), 6, 1), TIP.x * f, TIP.y * f, TIP.z * f, Math.atan2(Math.hypot(TIP.x, TIP.z), TIP.y) , 0, 0).rotateY(0));
    }
    p.add(brass, at(cylinder(0.7, 0.7, 0.5, 16), TIP.x, TIP.y, TIP.z, 0, 0, HALF_PI));
  });
  const ballChain = pivot('ballChain', [TIP.x, TIP.y, TIP.z]);
  ballShoulder.add(ballChain);
  const chain = pivot('chain');
  fill(chain, (p) => {
    const n = 16, step = D.chain / n;
    for (let k = 0; k < n; k++) p.add(dark, at(torusArc(0.24, 0.07, TAU, 10, 5), 0, -(k + 0.5) * step, 0, 0, k % 2 ? HALF_PI : 0, 0, 1, 1.5, 1));
  });
  ballChain.add(chain);
  const ball = pivot('ball', [0, -D.chain, 0]);
  ballChain.add(ball);
  fill(ball, (p) => {
    p.add(dark, scaleUV(ellipsoid(D.ballR, D.ballR, D.ballR, 22), 3, 2));
    p.add(brass, at(torusArc(D.ballR * 1.01, 0.09, TAU, 28, 6), 0, 0, 0, HALF_PI));
    p.add(brass, at(cylinder(0.3, 0.42, 0.4, 10), 0, D.ballR, 0));
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU;
      p.add(steel, at(lathe([[0.2, 0], [0, 0.42]], 8), Math.cos(a) * D.ballR * 0.97, Math.sin(a) * D.ballR * 0.97 * 0.2, Math.sin(a) * D.ballR * 0.97, HALF_PI, 0, 0).rotateY(0));
    }
  });

  // ---------------------------------------------------------------- the pen
  body.add(fill(pivot('penPost', [4.75, 10, 1.0]), (p) => {
    p.add(dark, at(cylinder(0.3, 0.5, 1.6, 12), 0, 0.8, 0));
    p.add(brass, at(torusArc(0.6, 0.1, TAU, 20, 6), 0, 1.6, 0, HALF_PI));
  }));
  const pen = pivot('pen', [4.75, 11.75, 1.0]);
  pen.rotation.order = 'YXZ';
  body.add(pen);
  fill(pen, (p) => {
    p.add(M('enemyDark', 'steelDark'), at(cylinder(0.45, 0.4, 4.2, 18), 0, 0, 0.3, HALF_PI));
    p.add(M('enemyDark', 'steelDark'), at(ellipsoid(0.4, 0.4, 0.5, 12), 0, 0, -1.8));
    for (const z of [-1.2, 0.6, 2.2]) p.add(brass, at(torusArc(0.46, 0.06, TAU, 20, 6), 0, 0, z));
    p.add(brass, at(roundedBox(0.12, 0.08, 2.0, 0.03, 1), 0, 0.5, -0.6));
    p.add(brass, at(lathe([[0.42, 0], [0.3, 0.5], [0.06, 1.3], [0, 1.35]], 14), 0, 0, 2.4, HALF_PI));
    p.add(dark, at(roundedBox(0.03, 0.02, 0.9, 0.005, 1), 0, 0.2, 3.1, 0.22));
  });
  const nibGlow = mesh(ellipsoid(0.16, 0.16, 0.22, 10), M('neonBlue', 'glowWhite'), { pos: [0, 0, 3.78], cast: false, receive: false, name: 'nibGlow' });
  pen.add(nibGlow);

  // ---------------------------------------------------------------- fine-print racks
  const racks = pivot('racks', [0, 13.0, -1.7]);
  body.add(racks);
  const rackNodes = [];
  for (const s of [-1, 1]) {
    const r = pivot('rack', [s * 2.7, 0, 0]);
    fill(r, (p) => {
      p.add(trim, at(roundedBox(2.2, 1.5, 2.2, 0.15, 1), 0, 0.85, 0));
      p.add(dark, at(roundedBox(2.3, 0.3, 2.3, 0.08, 1), 0, 0.15, 0));
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
          p.add(dark, at(cylinder(0.24, 0.24, 0.2, 10), -0.62 + i * 0.62, 1.62, -0.62 + j * 0.62));
          p.add(M('paper', 'glowWhite'), at(lathe([[0.16, 0], [0, 0.3]], 8), -0.62 + i * 0.62, 1.7, -0.62 + j * 0.62));
        }
      }
    });
    const n = new THREE.Object3D();
    n.position.set(0, 2.0, 0);
    r.add(n);
    racks.add(r);
    rackNodes.push(n);
  }

  // ---------------------------------------------------------------- legs
  const legs = [];
  for (const s of [-1, 1]) {
    const leg = pivot(s < 0 ? 'legL' : 'legR', [s * 3.4, D.hipY, 0]);
    fill(leg, (p) => {
      p.add(hullM, worldUV(at(roundedBox(3.4, 4.2, 3.8, 0.25, 1), 0, -2.1, 0), 13.6));
      p.add(trim, at(roundedBox(3.8, 0.5, 4.2, 0.14, 1), 0, -4.2, 0));
      p.add(dark, at(cylinder(1.1, 1.1, 3.9, 16), 0, -4.2, 0, 0, 0, HALF_PI));
      p.add(hullM, worldUV(at(roundedBox(2.8, 2.9, 3.2, 0.22, 1), 0, -5.6, 0), 13.6));
      p.add(trim, at(roundedBox(4.2, 1.2, 5.6, 0.3, 2), 0, -7.4, 0.6));
      p.add(hazard, at(scaleUV(roundedBox(4.25, 0.4, 0.3, 0.08, 1), 12, 1), 0, -7.6, 3.3));
      p.add(steel, strut(0.2, s * 1.0, -0.6, 1.95, s * 1.0, -6.6, 1.7, 8));
    });
    all.add(leg);
    legs.push(leg);
  }

  // ---------------------------------------------------------------- nodes
  const node = (parent, x, y, z) => {
    const o = new THREE.Object3D();
    o.position.set(x, y, z);
    parent.add(o);
    return o;
  };
  const weakNodes = {
    stamp: node(stampHead, 0, -1.9, 0), pen: node(pen, 0, 0, 0.8), eye: node(eye, 0, 0, 0.4), core: node(core, 0, 0, 0.3)
  };
  const nodes = {
    stampPad: node(stampHead, 0, -D.stampDrop, 0), ball, nib: node(pen, 0, 0, 3.8),
    boomTip: ballChain, rackL: rackNodes[0], rackR: rackNodes[1]
  };

  // wounds: a scorch and a glowing crack, three per part
  const woundGeo = mergeGeos([at(ellipsoid(0.9, 0.7, 0.12, 10), 0, 0, 0)]);
  const crackGeo = mergeGeos([
    at(roundedBox(0.9, 0.08, 0.06, 0.02, 1), 0, 0.05, 0.1, 0, 0, 0.5), at(roundedBox(0.6, 0.07, 0.06, 0.02, 1), 0.25, -0.2, 0.1, 0, 0, -0.7),
    at(roundedBox(0.4, 0.06, 0.06, 0.02, 1), -0.3, 0.1, 0.1, 0, 0, -0.3)
  ]);
  const wound = (parent, x, y, z, sc = 1) => {
    const w = pivot('wound', [x, y, z]);
    w.add(mesh(woundGeo, scorchMat, { cast: false }), mesh(crackGeo, woundMat, { cast: false, receive: false }));
    w.scale.setScalar(sc);
    w.visible = false;
    parent.add(w);
    return w;
  };
  const damageNodes = {
    stamp: [wound(stampElbow, 0.2, -B * 0.3, 0.85), wound(stampShoulder, -0.2, -A * 0.5, 1.0, 1.2), wound(stampHead, 0.9, -1.7, 1.45, 1.3)],
    pen: [wound(pen, 0, 0.42, 0.4, 0.5), wound(pen, 0.3, 0.3, -1.0, 0.5), wound(pen, -0.2, 0.36, 1.6, 0.6)],
    eye: [wound(head, -1.9, 2.2, 2.3, 1.1), wound(head, 1.8, 3.0, 1.9, 1.0), wound(eye, 0.5, 0.6, 0.72, 0.8)],
    core: [wound(shutters[0], 1.0, 1.0, 0.2, 1.2), wound(shutters[1], -1.2, -0.6, 0.2, 1.3), wound(chest, 0, 2.5, 0.1, 1.6)]
  };

  // ---------------------------------------------------------------- flash, glow, damage
  const mk = (o) => {
    try {
      return makeFlasher(o);
    } catch (err) {
      return null;
    }
  };
  const flashers = {
    stamp: [mk(stampShoulder)], pen: [mk(pen)], eye: [mk(head)], core: [mk(chest)],
    body: [mk(shell), mk(ballShoulder), mk(racks), mk(legs[0]), mk(legs[1])]
  };
  const setFlash = (part, v) => {
    const val = clamp01(v);
    const keys = part === 'all' || !flashers[part] ? Object.keys(flashers) : [part];
    for (let i = 0; i < keys.length; i++) {
      const list = flashers[keys[i]];
      for (let k = 0; k < list.length; k++) if (list[k] && typeof list[k].set === 'function') list[k].set(val);
    }
  };
  const setCoreGlow = (v) => {
    const k = 0.25 + clamp(v, 0, 2) * 2.2;
    coreMat.color.setRGB(3.2 * k, 1.5 * k, 0.35 * k);
  };
  const setEyeGlow = (v, hex = 0xff2d55) => {
    eyeMat.color.setHex(hex).multiplyScalar(0.6 + clamp(v, 0, 2) * 3);
  };
  const damageLevel = { stamp: 0, pen: 0, eye: 0, core: 0 };
  const setDamage = (part, level) => {
    const list = damageNodes[part];
    if (!list) return;
    const n = clamp(Math.round(level), 0, 3);
    damageLevel[part] = n;
    for (let i = 0; i < list.length; i++) list[i].visible = i < n;
    if (part === 'stamp') stampHead.rotation.z = n >= 3 ? 0.22 : 0;
    if (part === 'pen') nibGlow.visible = n < 3;
    if (part === 'eye') setEyeGlow(n >= 3 ? 0.15 : 1);
  };
  setCoreGlow(0.5);
  setEyeGlow(1);

  // ---------------------------------------------------------------- pose
  const S = {
    rise: 1, lean: 0, walk: 0, headYaw: 0, headPitch: 0, stamp: 0, stampX: -7, stampY: 0,
    swing: 0, ballLift: 0, penAim: -6, penY: 1, shutter: 0, racks: 0
  };
  const pose = (p) => {
    if (p) {
      for (const k in p) if (typeof p[k] === 'number' && isFinite(p[k]) && k in S) S[k] = p[k];
    }
    all.position.y = lerp(-(D.height + 3), 0, smooth(clamp01(S.rise)));
    const w = S.walk, sw = Math.sin(w);
    body.position.y = D.hipY + Math.abs(sw) * 0.3;
    body.rotation.set(S.lean, 0, sw * 0.02);
    legs[0].position.y = D.hipY + Math.max(0, sw) * 1.1;
    legs[1].position.y = D.hipY + Math.max(0, -sw) * 1.1;
    legs[0].rotation.x = -Math.max(0, sw) * 0.12;
    legs[1].rotation.x = -Math.max(0, -sw) * 0.12;
    head.rotation.set(S.headPitch, S.headYaw, 0);
    const sh = clamp01(S.shutter);
    shutters[0].rotation.y = -sh * 2.0;
    shutters[1].rotation.y = sh * 2.0;
    racks.rotation.x = -clamp01(S.racks) * 0.5;
    racks.position.y = 13.0 + clamp01(S.racks) * 0.6;

    const len = clamp(D.chain - S.ballLift, 2, D.chain);
    ballChain.rotation.z = S.swing;
    chain.scale.y = len / D.chain;
    ball.position.y = -len;

    body.updateMatrix();
    _inv.copy(body.matrix).invert();

    // pen: the nib points at a place on the lane
    _t.set(S.penAim, S.penY, D.laneZ).applyMatrix4(_inv).sub(pen.position);
    pen.rotation.set(-Math.atan2(_t.y, Math.hypot(_t.x, _t.z)), Math.atan2(_t.x, _t.z), 0);

    // stamp arm: two bones in the vertical plane through the shoulder and the stamp's place
    const st = clamp01(S.stamp);
    _t.set(S.stampX, lerp(D.stampRest, D.stampDrop + S.stampY, st), lerp(D.laneZ - 1.5, D.laneZ, st)).applyMatrix4(_inv).sub(stampShoulder.position);
    const hd = Math.hypot(_t.x, _t.z);
    const dist = clamp(Math.hypot(hd, _t.y), Math.abs(A - B) + 0.3, A + B - 0.05);
    const phi = Math.atan2(hd, -_t.y);
    const a1 = Math.acos(clamp((A * A + dist * dist - B * B) / (2 * A * dist), -1, 1));
    const a2 = Math.acos(clamp((A * A + B * B - dist * dist) / (2 * A * B), -1, 1));
    const al = phi + a1, bend = PI - a2;
    stampShoulder.rotation.set(-al, Math.atan2(_t.x, _t.z), 0);
    stampElbow.rotation.x = bend;
    stampHead.rotation.x = al - bend;
    stampHead.rotation.y = -stampShoulder.rotation.y;
  };
  pose(null);

  // ---------------------------------------------------------------- pieces for the break-up
  const pieces = [];
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (o.isMesh) pieces.push({ mesh: o, origin: o.position.clone(), quat: o.quaternion.clone(), parent: o.parent });
  });

  return {
    root,
    pivots: {
      all, body, head, eye, stampShoulder, stampElbow, stampHead, ballShoulder, ballChain, pen,
      coreShutterL: shutters[0], coreShutterR: shutters[1], core, legL: legs[0], legR: legs[1], racks
    },
    weakNodes, nodes, damageNodes, damageLevel, state: S,
    pose, setFlash, setDamage, setCoreGlow, setEyeGlow,
    pieces, height: D.height, dims: D
  };
}