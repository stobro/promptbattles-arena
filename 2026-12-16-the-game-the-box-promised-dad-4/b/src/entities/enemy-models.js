// The six repossession machines of Evergreen Perpetual.
//
// createEnemyModel(type, mats, textures) returns
//   root          feet at y = 0, looks along +x; place it, pose() turns it
//   parts         named joints of this machine
//   height radius of the plain machine in metres
//   weakPoint     an Object3D; ask it for its world position
//   setFlash(k)   0..1, white for a moment when it is hit
//   pose(state, dt, time)
//   reset(facing) forget the last life, for pooling
//
// state, all optional:
//   mode      name of what it is doing (see enemies.js)
//   vx vy     world velocity        facing   1 | -1
//   aim       elevation in radians, measured along the way it faces
//   charge    0..1 warning before an attack
//   strike    0..1 the attack itself
//   shield    0..1 Bailiff: door in front of him
//   generation     Compound Interest: 0, 1, 2
//   onGround
//
// Every type is modelled once. Further machines share its geometry and only own their
// materials, so that a hit lights up one machine and not the whole collection department.
//
// Rig, bentPlane, coil, ellipseProfile, claimMaterials and plantLeg are shared with
// boss-model.js.

import * as THREE from 'three';
import { TAU, clamp, lerp, damp, smoothstep } from '../core/math.js';
import {
  lathe, loft, superEllipsoid, bevelBox, extrudePanel, taperTube, tileUV, projectUV,
} from '../render/geometry.js';
import { Parts, hoop } from '../world/props.js';
import { surfaceGrid } from './hero-face.js';
import { solveTwoBone } from './hero-animator.js';

export const ENEMY_TYPES = ['reminder', 'notice', 'bailiff', 'clamp', 'appraiser', 'interest'];

const HALF_PI = Math.PI / 2;
const ALONG_X = [0, 0, -HALF_PI];             // turns a part modelled along +y to +x
const fract = (v) => v - Math.floor(v);

// ================================================================ shared tools
// A tree of joints, each with the parts that move with it.
export class Rig {
  constructor(mats, textures) {
    this.mats = mats;
    this.textures = textures || mats.textures;
    this.root = new THREE.Group();
    this.nodes = { root: this.root };
    this._lists = new Map();
  }

  node(name, parent = 'root', x = 0, y = 0, z = 0) {
    const joint = new THREE.Group();
    joint.name = `joint.${name}`;
    joint.position.set(x, y, z);
    this.nodes[parent].add(joint);
    this.nodes[name] = joint;
    return joint;
  }

  _put(name, cast, material, geometry, at) {
    let lists = this._lists.get(name);
    if (!lists) {
      lists = { solid: null, fine: null };
      this._lists.set(name, lists);
    }
    const key = cast ? 'solid' : 'fine';
    if (!lists[key]) lists[key] = new Parts(this.mats);
    if (at) lists[key].add(material, geometry, { ...at });
    else lists[key].add(material, geometry);
  }

  add(name, material, geometry, at) {
    this._put(name, true, material, geometry, at);
  }

  // Small fittings and lights, which throw no shadow.
  detail(name, material, geometry, at) {
    this._put(name, false, material, geometry, at);
  }

  print(text, options, look) {
    return this.mats.decal(this.textures.label(text, options), look);
  }

  // The same print on both flanks, readable from either side.
  flanks(name, material, make, z, { x = 0, y = 0 } = {}) {
    for (const side of [1, -1]) {
      this.detail(name, material, make(), { p: [x, y, side * z], r: [0, side > 0 ? 0 : Math.PI, 0] });
    }
  }

  finish() {
    for (const [name, { solid, fine }] of this._lists) {
      const target = this.nodes[name];
      const groups = [];
      if (solid) groups.push(solid.build());
      if (fine) groups.push(fine.build(false));
      for (const group of groups) {
        group.traverse((item) => {
          item.updateMatrix();
          item.matrixAutoUpdate = false;
        });
        target.add(group);
      }
    }
    this._lists.clear();
    return this.root;
  }
}

// Printed sheet bent round the x or the y axis. Its middle looks along +z.
export function bentPlane(w, h, r, axis = 'x') {
  const round = axis === 'y';
  const geometry = new THREE.PlaneGeometry(w, h, round ? 18 : 1, round ? 1 : 10);
  const position = geometry.attributes.position;
  const normal = geometry.attributes.normal;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const a = (round ? x : y) / r;
    const s = Math.sin(a);
    const c = Math.cos(a);
    if (round) {
      position.setXYZ(i, s * r, y, c * r);
      normal.setXYZ(i, s, 0, c);
    } else {
      position.setXYZ(i, x, s * r, c * r);
      normal.setXYZ(i, 0, s, c);
    }
  }
  return geometry;
}

// Spring along -y.
export function coil(r, length, turns, wire) {
  const points = [];
  const count = Math.round(turns * 10);
  for (let i = 0; i <= count; i++) {
    const a = (i / 10) * TAU;
    points.push([Math.cos(a) * r, -(i / count) * length, Math.sin(a) * r]);
  }
  return taperTube(points, wire, 6);
}

export function ellipseProfile(r, h, count = 14, from = 0) {
  const points = [];
  for (let i = 0; i <= count; i++) {
    const a = lerp(from, HALF_PI, i / count);
    points.push([i === count ? 0 : Math.cos(a) * r, Math.sin(a) * h]);
  }
  return points;
}

// Coloured segment on a dome of the given size.
function gore(r, h, a0, a1, low = 0.1, high = 1.36, grow = 0.006) {
  return surfaceGrid(8, 12, (u, v, p) => {
    const a = lerp(a0, a1, u);
    const f = lerp(low, high, v);
    const c = Math.cos(f) * (r + grow);
    p.set(Math.cos(a) * c, Math.sin(f) * (h + grow), Math.sin(a) * c);
  }, { uv: (u, v) => [(1 - u) * 0.5, v * 0.5] });
}

// Gives a model its own copies of the materials that can light up. Returns them.
export function claimMaterials(root, mats) {
  const own = new Map();
  root.traverse((item) => {
    if (!item.isMesh || !item.material.userData.look) return;
    let material = own.get(item.material);
    if (!material) {
      material = mats.instance(item.material);
      own.set(item.material, material);
    }
    item.material = material;
  });
  return [...own.values()];
}

const _legQ = new THREE.Quaternion();

// Bends a leg to its target and keeps the sole level. `tilt` is the rotation of the parent.
export function plantLeg(hip, knee, ankle, target, pole, lenA, lenB, tilt = null) {
  solveTwoBone(hip, knee, target, pole, lenA, lenB, -1);
  if (tilt) _legQ.copy(tilt).multiply(hip.quaternion);
  else _legQ.copy(hip.quaternion);
  ankle.quaternion.copy(_legQ.multiply(knee.quaternion).invert());
}

// ================================================================ Courtesy Reminder
// The golden top from the painting. It only wants to let you know.
function buildReminder(rig) {
  rig.node('body', 'root', 0, 0.5, 0);
  rig.node('spin', 'body');
  rig.node('eye', 'body', 0.42, -0.13, 0);
  rig.node('glow', 'eye', 0.105, 0, 0);
  rig.node('card', 'body', 0.46, -0.27, 0);
  rig.node('weak', 'body', 0.45, -0.12, 0);

  rig.add('spin', 'machineMustard', tileUV(lathe(ellipseProfile(0.53, 0.38), 44, { smooth: true }), 3, 1), { p: [0, 0.03, 0] });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU;
    rig.detail('spin', 'machineViolet', gore(0.53, 0.38, a, a + 0.5), { p: [0, 0.03, 0] });
    const rib = [];
    for (let k = 0; k <= 8; k++) {
      const f = lerp(0.06, 1.4, k / 8);
      rib.push([Math.cos(a + 0.9) * Math.cos(f) * 0.535, 0.03 + Math.sin(f) * 0.385, Math.sin(a + 0.9) * Math.cos(f) * 0.535]);
    }
    rig.detail('spin', 'brass', taperTube(rib, 0.014, 6));
  }
  rig.add('spin', 'brass', tileUV(lathe([
    [0.48, -0.07], [0.56, -0.06], [0.6, -0.02], [0.6, 0.02], [0.56, 0.055], [0.5, 0.06],
  ], 48, { smooth: 50 }), 4, 0.3));
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU;
    rig.detail('spin', i % 2 ? 'lampWarm' : 'neonRed', superEllipsoid(0.022, 0.022, 0.022, 1, 1, 8), { p: [Math.cos(a) * 0.6, 0, Math.sin(a) * 0.6] });
  }
  rig.add('spin', 'machineViolet', tileUV(lathe([
    [0.16, -0.26], [0.28, -0.225], [0.41, -0.15], [0.49, -0.06],
  ], 40, { smooth: true }), 3, 0.5));
  // The ribbed tip it would stand on, if it ever rested
  rig.add('spin', 'brass', lathe([
    [0, -0.5], [0.03, -0.47], [0.03, -0.45], [0.07, -0.435], [0.075, -0.41], [0.05, -0.395], [0.115, -0.375],
    [0.12, -0.345], [0.085, -0.33], [0.165, -0.305], [0.17, -0.275], [0.14, -0.25],
  ], 26));
  // Reception bell
  rig.detail('spin', 'chrome', lathe([[0.11, 0.4], [0.115, 0.415], [0.1, 0.45], [0.06, 0.478], [0.018, 0.486], [0.018, 0.505], [0, 0.51]], 24, { smooth: 50 }));

  rig.add('eye', 'chrome', lathe([[0.09, -0.1], [0.125, -0.06], [0.145, 0.02], [0.14, 0.06], [0.112, 0.07], [0.105, 0.04]], 30, { smooth: 50 }), { r: ALONG_X });
  rig.detail('eye', 'lens', superEllipsoid(0.06, 0.108, 0.108, 1, 1, 24), { p: [0.045, 0, 0] });
  rig.detail('glow', 'neonRed', superEllipsoid(0.012, 0.034, 0.034, 1, 1, 14));
  // A raised eyebrow, set at the works
  rig.detail('eye', 'machineMustard', taperTube([[0.06, 0.1, -0.12], [0.1, 0.155, 0], [0.06, 0.13, 0.12]], [0.018, 0.018], 8));

  rig.detail('card', 'steel', taperTube([[0, 0.08, 0], [0.01, 0.02, 0]], 0.009, 6, { linear: true }));
  rig.add('card', 'paper', bevelBox(0.36, 0.2, 0.01, 0.003, 2), { p: [0.02, -0.08, 0] });
  const print = rig.print('A FRIENDLY\nREMINDER', { w: 320, h: 176, bg: '#fff8e4', fg: '#3a2a8c', border: true, wear: 0.15 });
  rig.flanks('card', print, () => new THREE.PlaneGeometry(0.345, 0.186), 0.0065, { x: 0.02, y: -0.08 });
  return { height: 1, radius: 0.58, view: 0.45 };
}

// ================================================================ Final Notice
// A rocket that has been told to raise its voice.
function buildNotice(rig) {
  rig.node('body', 'root', 0, 0.35, 0);
  rig.node('roll', 'body');
  rig.node('flame', 'roll', -0.6, 0, 0);
  rig.node('lamp', 'roll', -0.08, 0.215, 0);
  rig.node('weak', 'roll', 0.2, 0, 0);

  const along = { r: ALONG_X };
  rig.add('roll', 'machineWhite', tileUV(lathe([
    [0.13, -0.56], [0.17, -0.5], [0.197, -0.32], [0.205, 0], [0.2, 0.24],
  ], 36, { smooth: true }), 2, 1), along);
  rig.add('roll', 'machineRed', lathe([
    [0.202, 0.22], [0.197, 0.34], [0.178, 0.46], [0.155, 0.55], [0.16, 0.6], [0.185, 0.645], [0.19, 0.665], [0.172, 0.668],
  ], 36, { smooth: 55 }), along);
  rig.detail('roll', 'steelDark', lathe([[0.174, 0.666], [0.135, 0.59], [0.08, 0.5], [0, 0.47]], 28, { smooth: true }), along);
  rig.detail('roll', 'neonRed', superEllipsoid(0.03, 0.045, 0.045, 1, 1, 14), { p: [0.515, 0, 0] });
  for (const x of [-0.42, 0.215]) {
    rig.detail('roll', 'brass', lathe([[0.198, -0.02], [0.214, -0.014], [0.214, 0.014], [0.198, 0.02]], 34), { p: [x, 0, 0], r: ALONG_X });
  }
  rig.add('roll', 'steelDark', lathe([[0.07, -0.53], [0.1, -0.55], [0.15, -0.66], [0.135, -0.66], [0.08, -0.54]], 26), along);
  for (let i = 0; i < 4; i++) {
    const turn = [(i / 4) * TAU + Math.PI / 4, 0, 0];
    rig.add('roll', 'machineViolet', extrudePanel([[-0.6, 0.14], [-0.2, 0.185], [-0.34, 0.36], [-0.66, 0.42]], 0.022, 0.007), { r: turn });
    rig.detail('roll', 'brass', taperTube([[-0.655, 0.42, 0], [-0.34, 0.362, 0]], 0.013, 6, { linear: true }), { r: turn });
  }
  for (const side of [-1, 1]) {
    rig.detail('roll', 'lens', superEllipsoid(0.062, 0.045, 0.03, 1, 1, 18), { p: [0.35, 0.125, side * 0.138] });
    rig.detail('roll', 'neonRed', superEllipsoid(0.018, 0.018, 0.01, 1, 1, 10), { p: [0.375, 0.125, side * 0.164] });
    // Not angry. Disappointed, with capital letters.
    rig.detail('roll', 'steelDark', taperTube([[0.27, 0.2, side * 0.13], [0.35, 0.183, side * 0.152], [0.43, 0.13, side * 0.146]], [0.017, 0.013], 8));
  }
  const print = rig.print('FINAL NOTICE', { w: 512, h: 144, bg: null, fg: '#d11f2d', border: '#d11f2d', wear: 0.3 });
  rig.flanks('roll', print, () => bentPlane(0.54, 0.15, 0.2075), 0, { x: -0.1 });

  rig.detail('lamp', 'warning', superEllipsoid(0.05, 0.045, 0.05, 1, 1, 14), { p: [0, 0.02, 0] });
  rig.detail('lamp', 'brass', hoop(0.05, 0.01, { seg: 20, radial: 6 }));
  rig.detail('flame', 'energyOrange', lathe([[0, -0.62], [0.035, -0.42], [0.085, -0.18], [0.115, -0.04], [0.08, 0.03], [0, 0.05]], 20, { smooth: true }), along);
  rig.detail('flame', 'lampWarm', lathe([[0, -0.3], [0.03, -0.16], [0.055, -0.02], [0, 0.03]], 14, { smooth: true }), along);
  return { height: 0.7, radius: 0.42, view: 0.32 };
}

// ================================================================ Bailiff
// Waistcoat, bowler hat, and somebody's front door.
const BAILIFF_LEG = { a: 0.46, b: 0.46, ankle: 0.13, hips: 0.92, spread: 0.27 };

function buildBailiff(rig) {
  rig.node('hips', 'root', 0, BAILIFF_LEG.hips, 0);
  rig.node('torso', 'hips', 0, 0.03, 0);
  rig.node('head', 'torso', 0.05, 1.0, 0);
  rig.node('glow', 'head', 0.215, 0.125, 0);
  rig.node('shield', 'torso');
  rig.node('shoulder', 'torso', 0, 0.74, -0.55);
  rig.node('elbow', 'shoulder', 0, -0.42, 0);
  rig.node('weak', 'torso', -0.42, 0.5, 0);

  // Body: a violet coat that does not close over a mustard waistcoat
  rig.add('torso', 'machineViolet', tileUV(superEllipsoid(0.45, 0.5, 0.54, 0.85, 0.95, 44), 3, 1.4), { p: [-0.02, 0.5, 0] });
  rig.add('torso', 'machineMustard', tileUV(superEllipsoid(0.42, 0.44, 0.4, 0.9, 0.95, 40), 2, 1.2), { p: [0.085, 0.46, 0] });
  rig.detail('torso', 'clothRed', extrudePanel([[-0.045, 0.2], [0.045, 0.2], [0.03, 0.13], [0.075, -0.16], [0, -0.24], [-0.075, -0.16], [-0.03, 0.13]], 0.018, 0.006), {
    p: [0.5, 0.6, 0], r: [0, HALF_PI, 0],
  });
  for (let i = 0; i < 3; i++) {
    rig.detail('torso', 'brass', superEllipsoid(0.016, 0.026, 0.026, 1, 1, 12), { p: [0.49 - i * 0.035, 0.32 - i * 0.09, 0.1] });
  }
  rig.detail('torso', 'brass', hoop(0.42, 0.03, { seg: 44, radial: 8 }), { p: [0, 0.13, 0], s: [0.95, 1, 1.05] });
  rig.add('torso', 'steelDark', tileUV(superEllipsoid(0.3, 0.17, 0.36, 0.8, 0.9, 30), 2, 0.6), { p: [0, 0.02, 0] });
  // The file on you, carried on his back, where he is sensitive
  rig.add('torso', 'steel', projectUV(bevelBox(0.16, 0.46, 0.5, 0.03, 3), 0.6), { p: [-0.45, 0.52, 0] });
  for (let i = 0; i < 3; i++) {
    rig.detail('torso', 'energyOrange', bevelBox(0.02, 0.05, 0.36, 0.008, 2), { p: [-0.532, 0.38 + i * 0.13, 0] });
  }
  for (const side of [-1, 1]) {
    rig.add('torso', 'machineMustard', tileUV(lathe([
      [0.185, -0.06], [0.205, -0.05], [0.205, 0.0], [0.18, 0.09], [0.11, 0.165], [0, 0.19],
    ], 34, { smooth: 50 }), 2, 0.6), { p: [0, 0.76, side * 0.54], r: [side * 0.55, 0, 0] });
  }

  // Head
  rig.detail('head', 'rubber', lathe([[0.12, -0.1], [0.15, -0.07], [0.11, -0.045], [0.145, -0.02], [0.11, 0.005]], 24));
  rig.add('head', 'machineWhite', tileUV(superEllipsoid(0.2, 0.155, 0.19, 0.8, 0.85, 34), 1.5, 0.6), { p: [0, 0.1, 0] });
  rig.detail('head', 'steelDark', lathe([[0.07, -0.05], [0.085, 0], [0.08, 0.025], [0.06, 0.028]], 26), { p: [0.17, 0.125, 0], r: ALONG_X });
  rig.detail('head', 'lens', superEllipsoid(0.03, 0.062, 0.062, 1, 1, 20), { p: [0.185, 0.125, 0] });
  rig.detail('glow', 'neonRed', superEllipsoid(0.01, 0.02, 0.02, 1, 1, 10));
  for (const side of [-1, 1]) {
    rig.detail('head', 'steelDark', taperTube([[0.205, 0.035, side * 0.01], [0.21, 0.028, side * 0.07], [0.17, 0.045, side * 0.135], [0.16, 0.075, side * 0.15]], [0.03, 0.007], 10));
  }
  const tilt = { p: [0, 0.185, 0], r: [0, 0, 0.07] };
  rig.add('head', 'steelDark', tileUV(lathe([
    [0.17, 0], [0.27, -0.012], [0.305, 0.012], [0.3, 0.032], [0.27, 0.018], [0.188, 0.02], [0.19, 0.1], [0.165, 0.18], [0.1, 0.232], [0, 0.245],
  ], 40, { smooth: 55 }), 2, 1), tilt);
  rig.detail('head', 'clothRed', lathe([[0.19, 0.022], [0.196, 0.026], [0.197, 0.066], [0.191, 0.07]], 36), tilt);

  // The door. It belonged to a family at number 22.
  const door = { x: 0.8, y: 0.17, h: 1.82, w: 1.06 };
  rig.add('shield', 'machineRed', projectUV(bevelBox(0.075, door.h, door.w, 0.015, 3), 1.2), { p: [door.x, door.y, 0] });
  for (const y of [0.48, -0.42]) {
    for (const z of [-0.23, 0.23]) {
      const h = y > 0 ? 0.62 : 0.56;
      rig.detail('shield', 'machineRed', projectUV(bevelBox(0.03, h, 0.34, 0.013, 3), 1), { p: [door.x + 0.042, door.y + y, z] });
      rig.detail('shield', 'steelDark', bevelBox(0.008, h + 0.04, 0.38, 0.003, 1), { p: [door.x + 0.037, door.y + y, z] });
    }
  }
  rig.add('shield', 'steelDark', projectUV(bevelBox(0.1, 0.07, door.w + 0.06, 0.015, 2), 1), { p: [door.x, door.y - door.h / 2, 0] });
  rig.add('shield', 'steelDark', projectUV(bevelBox(0.1, 0.07, door.w + 0.06, 0.015, 2), 1), { p: [door.x, door.y + door.h / 2, 0] });
  rig.detail('shield', 'brass', bevelBox(0.03, 0.075, 0.3, 0.01, 3), { p: [door.x + 0.045, door.y - 0.02, 0] });
  rig.detail('shield', 'steelDark', bevelBox(0.03, 0.022, 0.22, 0.006, 2), { p: [door.x + 0.052, door.y - 0.02, 0] });
  rig.detail('shield', 'brass', new THREE.TorusGeometry(0.06, 0.014, 8, 26), { p: [door.x + 0.07, door.y + 0.47, 0], r: [0, HALF_PI, 0] });
  rig.detail('shield', 'brass', superEllipsoid(0.04, 0.04, 0.04, 1, 1, 14), { p: [door.x + 0.06, door.y + 0.53, 0] });
  rig.detail('shield', 'brass', superEllipsoid(0.045, 0.045, 0.045, 1, 1, 16), { p: [door.x + 0.08, door.y - 0.02, -0.43] });
  rig.detail('shield', rig.print('22', { w: 128, h: 96, bg: null, fg: '#ffe09a', wear: 0.1 }), new THREE.PlaneGeometry(0.22, 0.165), {
    p: [door.x + 0.041, door.y + 0.73, 0], r: [0, HALF_PI, 0],
  });
  for (const y of [-0.5, 0.5]) {
    rig.add('shield', 'steelDark', projectUV(bevelBox(0.05, 0.09, 0.84, 0.014, 2), 1), { p: [door.x - 0.055, door.y + y, 0] });
  }
  rig.add('shield', 'machineViolet', taperTube([[0, 0.72, 0.54], [0.2, 0.46, 0.66], [0.45, 0.34, 0.5], [0.72, 0.3, 0.16]], [0.11, 0.085], 16));
  rig.detail('shield', 'brass', superEllipsoid(0.12, 0.12, 0.12, 1, 1, 18), { p: [0.3, 0.385, 0.61] });

  // Arm and stamp
  rig.add('shoulder', 'machineViolet', taperTube([[0, 0.04, 0], [0, -0.2, 0], [0, -0.42, 0]], [0.12, 0.09], 18));
  rig.add('elbow', 'brass', superEllipsoid(0.115, 0.115, 0.115, 1, 1, 20));
  rig.add('elbow', 'machineMustard', tileUV(lathe([[0.07, -0.4], [0.12, -0.38], [0.135, -0.2], [0.1, -0.05]], 24, { smooth: true }), 1.5, 0.8));
  rig.detail('elbow', 'steelDark', superEllipsoid(0.1, 0.08, 0.1, 0.7, 0.8, 18), { p: [0, -0.42, 0] });
  rig.add('elbow', 'wood', lathe([[0.05, -0.66], [0.055, -0.6], [0.04, -0.52], [0.055, -0.44], [0.075, -0.36], [0.05, -0.31], [0, -0.3]], 22, { smooth: true }));
  rig.detail('elbow', 'brass', lathe([[0.1, -0.7], [0.1, -0.665], [0.06, -0.64]], 24));
  rig.add('elbow', 'wood', projectUV(bevelBox(0.5, 0.12, 0.34, 0.02, 3), 0.8), { p: [0, -0.75, 0] });
  rig.add('elbow', 'rubber', bevelBox(0.48, 0.05, 0.32, 0.01, 2), { p: [0, -0.835, 0] });
  rig.detail('elbow', 'machineRed', bevelBox(0.45, 0.018, 0.29, 0.004, 1), { p: [0, -0.865, 0] });
  const print = rig.print('REPOSSESSED', { w: 448, h: 96, bg: '#fff3d8', fg: '#d11f2d', border: true, wear: 0.3 });
  rig.flanks('elbow', print, () => new THREE.PlaneGeometry(0.42, 0.09), 0.1725, { y: -0.75 });

  // Legs
  for (const [letter, side] of [['L', -1], ['R', 1]]) {
    const hip = `hip${letter}`;
    const knee = `knee${letter}`;
    const ankle = `ankle${letter}`;
    rig.node(hip, 'hips', 0, 0, side * 0.23);
    rig.node(knee, hip, 0, -BAILIFF_LEG.a, 0);
    rig.node(ankle, knee, 0, -BAILIFF_LEG.b, 0);
    rig.add(hip, 'machineViolet', loft([
      { y: -0.46, rx: 0.09, rz: 0.09 }, { y: -0.3, rx: 0.13, rz: 0.12 }, { y: -0.08, rx: 0.17, rz: 0.15 }, { y: 0.08, rx: 0.12, rz: 0.11 },
    ], 24, { steps: 4 }));
    rig.add(knee, 'brass', superEllipsoid(0.12, 0.12, 0.12, 1, 1, 20));
    rig.add(knee, 'steelDark', loft([
      { y: -0.46, rx: 0.08, rz: 0.08 }, { y: -0.2, rx: 0.095, rz: 0.095 }, { y: 0, rx: 0.08, rz: 0.08 },
    ], 20, { steps: 3 }));
    rig.add(knee, 'machineMustard', loft([
      { y: -0.4, rx: 0.135, rz: 0.13, pow: 3 }, { y: -0.2, rx: 0.15, rz: 0.14, pow: 3 }, { y: -0.08, rx: 0.12, rz: 0.12, pow: 3 },
    ], 26, { steps: 3 }));
    rig.add(ankle, 'steelDark', projectUV(bevelBox(0.5, 0.15, 0.3, 0.05, 4), 0.7), { p: [0.07, -0.055, 0] });
    rig.detail(ankle, 'brass', tileUV(superEllipsoid(0.14, 0.075, 0.145, 0.7, 0.8, 22), 1, 0.4), { p: [0.21, -0.035, 0] });
  }
  return { height: 2.36, radius: 0.62, view: 0.5 };
}

// ================================================================ Clamp
const CLAMP_LEGS = [[0.65, 0.2], [-0.65, 0.2], [2.45, -0.18], [-2.45, -0.18]];

function buildClamp(rig) {
  rig.node('body', 'root', 0, 0.27, 0);
  rig.node('weak', 'body', -0.3, 0.02, 0);
  rig.add('body', 'machineMustard', tileUV(lathe(ellipseProfile(0.33, 0.19, 12), 40, { smooth: true }), 2, 0.8), { p: [0, 0.04, 0], s: [1.12, 1, 1] });
  rig.add('body', 'hazard', tileUV(lathe([[0.31, -0.05], [0.345, -0.045], [0.35, 0.035], [0.325, 0.05]], 40), 8, 0.3), { s: [1.12, 1, 1] });
  rig.add('body', 'steelDark', tileUV(lathe([[0, -0.13], [0.16, -0.12], [0.28, -0.08], [0.32, -0.04]], 34, { smooth: true }), 2, 0.5), { s: [1.12, 1, 1] });
  for (const a of [-0.62, 0.62]) {
    rig.detail('body', 'machineViolet', gore(0.37, 0.19, a - 0.17, a + 0.17, 0.2, 1.2, 0.004), { p: [0, 0.04, 0] });
  }
  rig.detail('body', rig.print('DO NOT MOVE\nTHIS VEHICLE', { w: 256, h: 160, bg: '#fff6df', fg: '#d11f2d', border: true, wear: 0.35 }), new THREE.PlaneGeometry(0.22, 0.135), {
    p: [-0.05, 0.235, 0], r: [-HALF_PI, 0, -0.14],
  });
  for (const side of [-1, 1]) {
    rig.detail('body', 'steelDark', taperTube([[0.24, 0.12, side * 0.1], [0.3, 0.24, side * 0.12]], 0.018, 8));
    rig.detail('body', 'chrome', superEllipsoid(0.048, 0.048, 0.048, 1, 1, 16), { p: [0.3, 0.265, side * 0.12] });
    rig.detail('body', 'lens', superEllipsoid(0.034, 0.036, 0.036, 1, 1, 14), { p: [0.325, 0.268, side * 0.12] });
    rig.detail('body', 'neonRed', superEllipsoid(0.008, 0.013, 0.013, 1, 1, 8), { p: [0.358, 0.27, side * 0.12] });
  }
  // The padlock. Nobody has ever seen the key.
  rig.add('body', 'brass', projectUV(bevelBox(0.09, 0.15, 0.18, 0.02, 3), 0.4), { p: [-0.42, 0, 0] });
  rig.detail('body', 'steel', new THREE.TorusGeometry(0.06, 0.016, 8, 22, Math.PI), { p: [-0.42, 0.075, 0], r: [0, HALF_PI, 0] });
  rig.detail('body', 'steelDark', superEllipsoid(0.006, 0.022, 0.014, 1, 1, 10), { p: [-0.467, -0.01, 0] });

  for (const [letter, side] of [['L', -1], ['R', 1]]) {
    const jaw = `jaw${letter}`;
    rig.node(jaw, 'body', 0.26, -0.04, side * 0.17);
    rig.add(jaw, 'machineMustard', taperTube([[0, 0, 0], [0.13, 0.01, side * 0.12], [0.3, 0, side * 0.1], [0.4, -0.01, -side * 0.04]], [0.06, 0.034], 16));
    rig.detail(jaw, 'steelDark', superEllipsoid(0.07, 0.065, 0.07, 1, 1, 16));
    rig.detail(jaw, 'steel', taperTube([[0.06, 0.055, side * 0.04], [0.24, 0.05, side * 0.07]], 0.016, 8, { linear: true }));
    for (let i = 0; i < 4; i++) {
      rig.detail(jaw, 'chrome', lathe([[0.022, 0], [0.013, 0.035], [0, 0.065]], 10), {
        p: [0.18 + i * 0.065, 0, side * (0.075 - i * 0.028)], r: [-side * HALF_PI, 0, 0],
      });
    }
  }
  CLAMP_LEGS.forEach(([angle, x], i) => {
    const leg = `leg${i}`;
    const side = Math.sign(angle);
    rig.node(leg, 'body', x, -0.04, side * 0.2);
    rig.add(leg, 'machineViolet', taperTube([[0, 0, 0], [0.09, 0.075, 0], [0.19, 0.06, 0]], [0.042, 0.034], 12));
    rig.detail(leg, 'brass', superEllipsoid(0.044, 0.044, 0.044, 1, 1, 14), { p: [0.2, 0.05, 0] });
    rig.add(leg, 'steelDark', taperTube([[0.2, 0.05, 0], [0.25, -0.2, 0]], 0.018, 8, { linear: true }));
    rig.detail(leg, 'chrome', coil(0.034, 0.18, 5, 0.007), { p: [0.208, 0.02, 0], r: [0, 0, 0.2] });
    rig.add(leg, 'rubber', superEllipsoid(0.055, 0.024, 0.055, 0.7, 1, 16), { p: [0.252, -0.21, 0] });
  });
  return { height: 0.6, radius: 0.44, view: 0.5 };
}

// ================================================================ Appraiser
// Knows what everything costs.
function buildAppraiser(rig) {
  rig.node('stand', 'root', 0, 1.12, 0);
  rig.node('neck', 'root', 0, 1.2, 0);
  rig.node('head', 'neck', 0, 0.74, 0);
  rig.node('glow', 'head', 0.43, 0.2, 0);
  rig.node('muzzle', 'head', 0.4, -0.19, 0);
  rig.node('tags', 'neck', 0, 0.12, 0);
  rig.node('clip', 'neck', 0.06, 0.2, -0.24);
  rig.node('weak', 'head', 0.36, 0.2, 0);

  for (let i = 0; i < 3; i++) {
    const a = Math.PI + (i / 3) * TAU;
    const c = Math.cos(a);
    const s = Math.sin(a);
    rig.add('stand', 'machineViolet', taperTube([[c * 0.08, 0.02, s * 0.08], [c * 0.2, -0.36, s * 0.2], [c * 0.27, -0.6, s * 0.27]], [0.052, 0.04], 12));
    rig.add('stand', 'chrome', taperTube([[c * 0.265, -0.58, s * 0.265], [c * 0.42, -1.07, s * 0.42]], 0.022, 10, { linear: true }));
    rig.detail('stand', 'brass', superEllipsoid(0.05, 0.05, 0.05, 1, 1, 14), { p: [c * 0.268, -0.59, s * 0.268] });
    rig.add('stand', 'rubber', lathe([[0.085, 0], [0.09, 0.02], [0.05, 0.05], [0.025, 0.075]], 18), { p: [c * 0.42, -1.12, s * 0.42] });
  }
  rig.add('stand', 'machineMustard', tileUV(lathe([[0.06, -0.12], [0.14, -0.08], [0.165, 0], [0.14, 0.08], [0.07, 0.11]], 30, { smooth: true }), 1.5, 0.5));

  rig.add('neck', 'chrome', taperTube([[0, -0.1, 0], [0, 0.62, 0]], 0.036, 16, { linear: true }));
  rig.add('neck', 'machineViolet', tileUV(loft([
    { y: 0.1, rx: 0.1, rz: 0.12, pow: 2.6 }, { y: 0.2, rx: 0.15, rz: 0.19, pow: 2.6 }, { y: 0.38, rx: 0.14, rz: 0.2, pow: 2.6 }, { y: 0.48, rx: 0.07, rz: 0.1, pow: 2.4 },
  ], 32, { steps: 4 }), 1.5, 0.7));
  for (const y of [0.52, 0.57]) rig.detail('neck', 'brass', hoop(0.045, 0.014, { y, seg: 22, radial: 8 }));
  // Bow tie: the valuation is formal
  for (const side of [-1, 1]) {
    rig.detail('neck', 'clothRed', superEllipsoid(0.02, 0.04, 0.055, 0.7, 0.8, 14), { p: [0.12, 0.44, side * 0.05] });
  }

  // Head: a tape measure the size of a wheel
  for (const side of [-1, 1]) {
    rig.add('head', 'machineMustard', tileUV(lathe([
      [0.31, 0], [0.315, 0.05], [0.3, 0.09], [0.255, 0.115], [0.15, 0.12], [0, 0.12],
    ], 44, { smooth: 45 }), 2, 0.7), { r: [side * HALF_PI, 0, 0] });
    rig.detail('head', 'chrome', lathe([[0.19, 0.112], [0.2, 0.128], [0.18, 0.136], [0.17, 0.124]], 36), { r: [side * HALF_PI, 0, 0] });
  }
  rig.flanks('head', rig.print('EVERYTHING\nHAS A\nPRICE', { w: 256, h: 256, bg: '#2c1a5e', fg: '#ffd24a', wear: 0.15 }), () => new THREE.CircleGeometry(0.172, 36), 0.1235);
  rig.add('head', 'machineMustard', projectUV(bevelBox(0.3, 0.17, 0.2, 0.03, 3), 0.8), { p: [0.18, -0.2, 0] });
  rig.detail('head', 'steelDark', bevelBox(0.05, 0.1, 0.15, 0.012, 2), { p: [0.33, -0.19, 0] });
  rig.detail('head', 'lampWarm', bevelBox(0.07, 0.014, 0.1, 0.004, 1), { p: [0.35, -0.19, 0] });
  rig.detail('head', 'steel', bevelBox(0.012, 0.07, 0.11, 0.004, 1), { p: [0.39, -0.215, 0] });
  // Monocle
  rig.add('head', 'brass', lathe([
    [0.1, -0.12], [0.135, -0.1], [0.14, 0.02], [0.17, 0.05], [0.175, 0.1], [0.15, 0.12], [0.14, 0.09],
  ], 36, { smooth: 45 }), { p: [0.3, 0.2, 0], r: ALONG_X });
  rig.detail('head', 'lens', superEllipsoid(0.055, 0.142, 0.142, 1, 1, 28), { p: [0.375, 0.2, 0] });
  rig.detail('glow', 'neonRed', superEllipsoid(0.01, 0.03, 0.03, 1, 1, 14));
  rig.detail('head', 'brass', taperTube([[0.36, 0.06, -0.12], [0.3, -0.1, -0.17], [0.14, -0.3, -0.14], [0, -0.28, -0.1]], 0.007, 6));
  rig.add('head', 'machineViolet', taperTube([[0.4, 0.34, -0.15], [0.45, 0.41, 0], [0.4, 0.34, 0.15]], [0.026, 0.026], 10));

  // Tags for everything on this street
  const price = rig.print('SOLD', { w: 128, h: 80, bg: '#fff3c4', fg: '#d11f2d', border: true, wear: 0.2 });
  for (let i = 0; i < 5; i++) {
    const a = 1 + (i / 5) * TAU;
    const at = { p: [Math.cos(a) * 0.2, -0.09, Math.sin(a) * 0.2], r: [0, HALF_PI - a, 0.12 * (i % 2 ? 1 : -1)] };
    rig.detail('tags', 'paper', bevelBox(0.13, 0.085, 0.006, 0.002, 1), at);
    rig.detail('tags', price, new THREE.PlaneGeometry(0.122, 0.078), { p: [Math.cos(a) * 0.2042, -0.09, Math.sin(a) * 0.2042], r: at.r });
    rig.detail('tags', 'clothRed', taperTube([[Math.cos(a) * 0.12, 0.02, Math.sin(a) * 0.12], [Math.cos(a) * 0.2, -0.045, Math.sin(a) * 0.2]], 0.004, 5));
  }
  rig.add('clip', 'steelDark', taperTube([[0, 0.1, 0.06], [0.06, 0, -0.04], [0.18, -0.02, -0.06]], [0.03, 0.022], 10));
  rig.add('clip', 'wood', projectUV(bevelBox(0.24, 0.3, 0.014, 0.006, 2), 0.4), { p: [0.28, 0.02, -0.07] });
  const sheet = rig.print('1 CITY\nUSED\nSOME FIRE', { w: 224, h: 272, bg: '#fffaf0', fg: '#2c2458', wear: 0.1 });
  for (const side of [1, -1]) {
    rig.detail('clip', sheet, new THREE.PlaneGeometry(0.205, 0.25), { p: [0.28, 0.01, -0.07 + side * 0.0085], r: [0, side > 0 ? 0 : Math.PI, 0] });
  }
  rig.detail('clip', 'chrome', bevelBox(0.09, 0.03, 0.03, 0.008, 2), { p: [0.28, 0.16, -0.07] });
  return { height: 2.3, radius: 0.4, view: 0.5 };
}

// ================================================================ Compound Interest
// Small to begin with.
const INTEREST_R = 0.46;
const RATES = ['4.9%', '9.8%', '19.6%'];

function buildInterest(rig) {
  const R = INTEREST_R;
  rig.node('body', 'root', 0, R, 0);
  rig.node('core', 'body');
  rig.node('weak', 'body');
  rig.detail('core', 'energyViolet', superEllipsoid(0.3, 0.3, 0.3, 1, 1, 26));
  for (const turn of [0, HALF_PI]) {
    rig.detail('core', 'chrome', new THREE.TorusGeometry(0.315, 0.016, 8, 36), { r: [0, turn, 0] });
  }
  for (const [letter, side] of [['A', 1], ['B', -1]]) {
    const slide = `slide${letter}`;
    const shell = `shell${letter}`;
    rig.node(slide, 'body');
    rig.node(shell, slide);
    const turn = { r: [side * HALF_PI, 0, 0] };
    rig.add(shell, 'machineMustard', tileUV(lathe([
      [0.425, 0.012], [0.45, 0.03], [0.452, 0.09], [0.425, 0.18], [0.365, 0.265], [0.28, 0.33], [0.19, 0.362], [0.18, 0.35],
    ], 44, { smooth: true }), 3, 1), turn);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + (side > 0 ? 0 : 0.4);
      const panel = surfaceGrid(7, 8, (u, v, p) => {
        const b = a + u * 0.62;
        const f = lerp(0.24, 1.06, v);
        p.set(Math.cos(b) * Math.cos(f) * 0.464, Math.sin(f) * 0.392 + 0.012, Math.sin(b) * Math.cos(f) * 0.464);
      }, { uv: (u, v) => [(1 - u) * 0.5, v * 0.5] });
      rig.detail(shell, 'machineViolet', panel, turn);
    }
    rig.add(shell, 'steelDark', tileUV(lathe([[0.41, 0.004], [0.458, 0.008], [0.46, 0.04], [0.44, 0.055]], 44), 10, 0.2), turn);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU;
      rig.detail(shell, 'brass', superEllipsoid(0.02, 0.02, 0.02, 1, 1, 8), { p: [Math.cos(a) * 0.45, Math.sin(a) * 0.45, side * 0.075] });
    }
    // Hub with the current rate; it stays upright so that nobody can claim not to have seen it
    rig.detail(slide, 'chrome', lathe([[0.15, 0.335], [0.185, 0.345], [0.19, 0.375], [0.165, 0.385], [0.155, 0.37]], 34), turn);
    RATES.forEach((rate, i) => {
      const name = `rate${i}${letter}`;
      rig.node(name, slide);
      const print = rig.print(rate, { w: 192, h: 192, bg: '#1c0c34', fg: ['#ffd24a', '#ff9a2c', '#ff4450'][i], wear: 0 }, { glow: 1.5 });
      rig.detail(name, print, new THREE.CircleGeometry(0.158, 32), { p: [0, 0, side * 0.372], r: [0, side > 0 ? 0 : Math.PI, 0] });
    });
  }
  return { height: R * 2, radius: R, view: 0.28 };
}

const BUILDERS = {
  reminder: buildReminder,
  notice: buildNotice,
  bailiff: buildBailiff,
  clamp: buildClamp,
  appraiser: buildAppraiser,
  interest: buildInterest,
};

// ================================================================ movement
const _target = new THREE.Vector3();
const _pole = new THREE.Vector3();

const ANIMATE = {
  reminder(m, s, dt, now) {
    const { body, spin, eye, glow, card } = m.parts;
    m.spin = (m.spin + dt * (7 + 30 * m.charge)) % TAU;
    spin.rotation.y = m.spin;
    m.lean = damp(m.lean, clamp(-m.along * 0.075, -0.45, 0.45) + 0.3 * m.charge - 0.35 * m.strike, 10, dt);
    body.rotation.z = m.lean + 0.05 * Math.sin(now * 2.3 + m.seed);
    body.rotation.x = 0.07 * Math.sin(now * 1.9 + m.seed * 2);
    body.position.y = 0.5 + 0.035 * Math.sin(now * 3.1 + m.seed);
    eye.rotation.z = clamp(m.aim, -0.7, 0.5) - m.lean;
    glow.scale.setScalar(1 + 1.9 * m.charge * (0.75 + 0.25 * Math.sin(now * 40)) + 1.4 * m.strike);
    card.rotation.z = -m.lean * 1.2 + 0.12 * Math.sin(now * 4.2 + m.seed);
  },

  notice(m, s, dt, now) {
    const { body, roll, flame, lamp } = m.parts;
    const scream = m.charge;
    body.rotation.z = m.aim + 0.05 * scream * Math.sin(now * 74);
    body.position.y = 0.35 + 0.03 * Math.sin(now * 5 + m.seed) + 0.022 * scream * Math.sin(now * 91);
    if (s.mode === 'dive') m.spin += dt * 7;
    else m.spin = damp(m.spin % TAU, 0, 8, dt);
    roll.rotation.x = m.spin + 0.16 * Math.sin(now * 2.6 + m.seed);
    const power = s.mode === 'dive' ? 1.7 : 0.55 + 0.5 * scream;
    flame.scale.set(power * (0.85 + 0.2 * Math.sin(now * 63 + m.seed)), 0.8 + power * 0.25, 0.8 + power * 0.25);
    const blink = s.mode === 'dive' || scream > 0.05 ? Math.sin(now * 34) > -0.1 : Math.sin(now * 5 + m.seed) > 0.6;
    lamp.scale.setScalar(blink ? 1.5 : 0.8);
  },

  bailiff(m, s, dt, now) {
    const P = m.parts;
    const L = BAILIFF_LEG;
    const reach = 0.42;
    m.phase += (m.along * dt) / (reach * 2 / 0.6);
    m.walk = damp(m.walk, smoothstep(0.05, 0.7, Math.abs(m.along)), 9, dt);
    const beat = Math.cos(2 * TAU * (m.phase - 0.3));
    const sway = Math.cos(TAU * (m.phase - 0.3));
    const stunned = s.mode === 'stun' ? 1 : 0;
    m.lean = damp(m.lean, -0.05 - 0.07 * m.walk + 0.2 * m.charge - 0.34 * m.strike + 0.16 * stunned, 14, dt);
    const crouch = 0.05 + 0.05 * m.charge + 0.12 * m.strike + 0.07 * stunned;
    const hipsY = L.hips - crouch - 0.035 * m.walk * beat + 0.006 * Math.sin(now * 2);
    P.hips.position.y = hipsY;
    P.torso.rotation.set(0.05 * sway * m.walk, 0.1 * m.charge - 0.2 * m.strike, m.lean);
    P.head.rotation.set(0.1 * stunned * Math.sin(now * 13), 0.1 * Math.sin(now * 0.9 + m.seed), clamp(m.aim, -0.4, 0.4) - m.lean * 0.8);
    P.glow.scale.setScalar(1 + 2.2 * m.charge + 1.5 * m.strike);

    for (const [letter, side, offset] of [['L', -1, 0], ['R', 1, 0.5]]) {
      const q = fract(m.phase + offset);
      let along;
      let y = 0;
      if (q < 0.6) along = lerp(reach, -reach, q / 0.6);
      else {
        const k = (q - 0.6) / 0.4;
        along = lerp(-reach, reach, k * k * (3 - 2 * k));
        y = 0.17 * Math.sin(Math.PI * k);
      }
      const rest = letter === 'L' ? 0.16 : -0.14;
      along = lerp(rest, along, m.walk);
      _target.set(m.dirX * along, y * m.walk + L.ankle - hipsY, side * L.spread + m.dirZ * along);
      _pole.set(1, 0.3, side * 0.35);
      plantLeg(P[`hip${letter}`], P[`knee${letter}`], P[`ankle${letter}`], _target, _pole, L.a, L.b);
    }

    const open = 1 - m.shield;
    P.shield.rotation.set(0, -1.15 * open, stunned * 0.1 * open);
    P.shield.position.set(-0.03 * m.jolt, -0.16 * open - 0.02 * m.walk * beat, 0);
    P.shoulder.rotation.set(0, 0, lerp(lerp(0.4 + 0.12 * sway * m.walk, 2.75, m.charge), 0.85, m.strike));
    P.elbow.rotation.z = lerp(lerp(1.05, 0.5, m.charge), 0.12, m.strike);
  },

  clamp(m, s, dt, now) {
    const P = m.parts;
    const air = s.onGround === false && s.mode !== 'latched' ? 1 : 0;
    m.air = damp(m.air, air, 16, dt);
    m.phase += Math.abs(m.along) * dt * 2.6;
    const run = smoothstep(0.2, 1.4, Math.abs(m.along)) * (1 - m.air);
    const latched = s.mode === 'latched';
    const thrown = s.mode === 'thrown';
    m.spin = thrown && air ? m.spin + dt * 12 : damp(m.spin > Math.PI ? m.spin - TAU : m.spin, 0, 14, dt);
    P.body.position.y = 0.27 - 0.1 * m.charge + 0.018 * run * Math.sin(m.phase * TAU * 2) + (latched ? -0.12 : 0);
    P.body.rotation.set(0.04 * run * Math.sin(m.phase * TAU), 0, (air && !thrown ? clamp((s.vy || 0) * 0.07, -0.5, 0.5) : 0) + 0.12 * m.charge + m.spin);
    CLAMP_LEGS.forEach(([angle], i) => {
      const step = Math.sin(m.phase * TAU + (i === 0 || i === 3 ? 0 : Math.PI));
      const leg = P[`leg${i}`];
      const lift = Math.max(0, step) * 0.5 * run;
      leg.rotation.set(0, -angle + 0.34 * run * Math.cos(m.phase * TAU + (i === 0 || i === 3 ? 0 : Math.PI)), lift + 0.42 * m.charge - 0.62 * m.air + (latched ? 0.7 : 0));
    });
    const snap = latched ? -0.2 + 0.05 * Math.sin(now * 30) : 0;
    const open = latched ? snap : 0.16 + 0.5 * m.charge + 0.6 * m.air + 0.05 * Math.sin(now * 5 + m.seed);
    P.jawL.rotation.y = open;
    P.jawR.rotation.y = -open;
  },

  appraiser(m, s, dt, now) {
    const { neck, head, glow, tags, clip } = m.parts;
    m.kick = damp(m.kick, m.strike, m.strike > m.kick ? 60 : 7, dt);
    const study = 1 - Math.max(m.charge, m.strike);
    neck.rotation.z = -0.05 * m.charge + 0.16 * m.kick + 0.025 * Math.sin(now * 1.3 + m.seed);
    neck.position.y = 1.2 + 0.05 * Math.sin(now * 0.9 + m.seed) * study - 0.03 * m.charge;
    head.rotation.set(0.14 * Math.sin(now * 0.8 + m.seed) * study, 0, clamp(m.aim, -1.1, 0.9) - neck.rotation.z + 0.2 * m.kick);
    head.position.x = -0.1 * m.kick;
    glow.scale.setScalar(1 + 3 * m.charge * (0.8 + 0.2 * Math.sin(now * 50)));
    tags.rotation.set(0.08 * Math.sin(now * 2.7 + m.seed), 0.2 * Math.sin(now * 0.7), 0.4 * m.kick + 0.06 * Math.sin(now * 2.1));
    clip.rotation.z = 0.1 * Math.sin(now * 3.4 + m.seed) * study - 0.3 * m.charge;
  },

  interest(m, s, dt, now) {
    const P = m.parts;
    m.spin = (m.spin - (m.along * dt) / INTEREST_R) % TAU;
    const swell = m.charge;
    P.body.position.y = INTEREST_R + 0.03 * swell * Math.abs(Math.sin(now * 37));
    P.body.rotation.x = 0.08 * swell * Math.sin(now * 49);
    const open = 0.2 * swell + 0.012 * Math.abs(Math.sin(now * 3 + m.seed));
    const generation = clamp(s.generation || 0, 0, RATES.length - 1);
    for (const [letter, side] of [['A', 1], ['B', -1]]) {
      P[`slide${letter}`].position.z = side * open;
      P[`shell${letter}`].rotation.z = m.spin;
      for (let i = 0; i < RATES.length; i++) P[`rate${i}${letter}`].visible = i === generation;
    }
    P.core.rotation.z = -m.spin * 2;
    P.core.scale.setScalar(1 + 0.16 * swell * (1 + Math.sin(now * 33)));
  },
};

// ================================================================ model
class EnemyModel {
  constructor(type, plan, mats) {
    this.type = type;
    this.root = plan.root.clone(true);
    this.root.name = `enemy.${type}`;
    this.height = plan.height;
    this.radius = plan.radius;
    this.view = plan.view;
    this.parts = {};
    this.root.traverse((item) => {
      if (item.name.startsWith('joint.')) this.parts[item.name.slice(6)] = item;
    });
    this.weakPoint = this.parts.weak;
    this.materials = claimMaterials(this.root, mats);
    this._flashes = this.materials
      .map((material) => material.userData.uniforms && material.userData.uniforms.uFlash)
      .filter(Boolean);
    this._animate = ANIMATE[type];
    this.seed = 0;
    this.reset(-1);
  }

  reset(facing = -1, seed = 0) {
    this.seed = seed;
    this.turn = facing > 0 ? 0 : 1;
    this.charge = 0;
    this.strike = 0;
    this.shield = 1;
    this.aim = 0;
    this.along = 0;
    this.dirX = 1;
    this.dirZ = 0;
    this.lean = 0;
    this.walk = 0;
    this.phase = seed % 1;
    this.spin = 0;
    this.air = 0;
    this.kick = 0;
    this.jolt = 0;
    this.setFlash(0);
  }

  setFlash(amount) {
    const value = clamp(amount, 0, 1);
    for (const uniform of this._flashes) uniform.value = value;
  }

  pose(state, dt, time) {
    const now = (typeof time === 'number' ? time : time.now) % 3600;
    const facing = state.facing < 0 ? -1 : 1;
    this.turn = damp(this.turn, facing > 0 ? 0 : 1, 13, dt);
    // Through the camera side, like everybody in this town
    this.root.rotation.y = lerp(-this.view, this.view - Math.PI, this.turn);
    this.dirX = Math.cos(this.view);
    this.dirZ = -(1 - 2 * this.turn) * Math.sin(this.view);
    this.along = (state.vx || 0) * facing;
    this.aim = damp(this.aim, state.aim || 0, 18, dt);
    this.charge = damp(this.charge, state.charge || 0, 24, dt);
    this.strike = damp(this.strike, state.strike || 0, state.strike > this.strike ? 48 : 9, dt);
    this.shield = damp(this.shield, state.shield ?? 1, 13, dt);
    this.jolt = damp(this.jolt, state.jolt || 0, 26, dt);
    this._animate(this, state, dt, now);
  }

  dispose() {
    this.root.removeFromParent();
    for (const material of this.materials) material.dispose();
  }
}

const plans = new WeakMap();

export function createEnemyModel(type, mats, textures) {
  const build = BUILDERS[type];
  if (!build) throw new Error(`createEnemyModel: no machine called "${type}"`);
  let shelf = plans.get(mats);
  if (!shelf) {
    shelf = new Map();
    plans.set(mats, shelf);
  }
  let plan = shelf.get(type);
  if (!plan) {
    const rig = new Rig(mats, textures);
    plan = build(rig);
    plan.root = rig.finish();
    shelf.set(type, plan);
  }
  return new EnemyModel(type, plan, mats);
}