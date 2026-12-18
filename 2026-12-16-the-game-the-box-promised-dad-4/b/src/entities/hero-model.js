// Len's whole body: armour over a ribbed work suit, built from smooth overlapping parts.
//
// SKELETON (all joints are Groups; rest pose = standing straight, limbs hanging down)
//   root                         on the floor between his feet, faces +x, +z is his right
//     hips                       at lengths.hipHeight, level with both hip joints
//       spine > chest > neck > head (carries face.group)
//       hipL/R > kneeL/R > ankleL/R
//     chest > shoulderL/R > elbowL/R > wristL/R
//   Every bone points along -y of its joint. Turning a joint round z by a positive angle
//   swings the limb forwards: elbows bend with +z, knees with -z. For the legs and arms on
//   his right a negative x rotation spreads them outwards, on his left a positive one.
//   The soles are lengths.ankle below the ankles.
//
// HANDS
//   sockets.handL / handR sit in the fist: +x along the forearm, +y towards the thumb.
//   With the forearm level and the thumb up, +y is up. The pistol lives in the left one.
//   setHeld(object, hand)   puts something into a hand ('R' unless told otherwise), null
//                           empties it again. The fingers close by themselves.
//   setGrip(hand, 0..1)     fingers by hand; null gives them back to the automatic grip.
//   setPhoneVisible(on)     his own phone, in the right hand, screen towards the ear.
//
// OTHER THINGS
//   sockets.milk            holster on his right hip; the carton stands on its origin.
//   sockets.back            middle of the back plate, +x pointing away from it.
//   loose { keys, pouches } hang from the belt, rotate them for secondary motion.
//   Shoulder pads, elbow pads and knee caps follow their joints half way on their own.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TAU, clamp, lerp, smoothstep } from '../core/math.js';
import { HERO_FILE } from '../data/story.js';
import {
  lathe, superEllipsoid, bevelBox, extrudePanel, taperTube, place, tileUV, projectUV, mergeByMaterial,
} from '../render/geometry.js';
import { HeroFace, Wardrobe, surfaceGrid, makeTrack } from './hero-face.js';

export const HERO_LENGTHS = Object.freeze({
  thigh: 0.42,
  shin: 0.42,
  ankle: 0.1,
  hipHeight: 0.94,
  hipWidth: 0.108,
  upperArm: 0.28,
  forearm: 0.26,
  hand: 0.16,
  shoulderWidth: 0.225,
  footToe: 0.2,
  footHeel: -0.09,
});

const L = HERO_LENGTHS;
const PAINT_TILE = 0.42;          // metres of armour per texture tile
const CLOTH_TILE = 0.26;

const value = (v, at) => (typeof v === 'function' ? v(at) : v);
const bump = (v, centre, r) => Math.exp(-(((v - centre) / r) ** 2));

// The same range of angles on the other side of the body.
const mirror = (side, from, to) => (side > 0 ? [from, to] : [-to, -from]);

// ================================================================ limbs and plates
// A closed skin through elliptical rings [y, rx, rz, ox, oz, pow], lowest first, together
// with the plates and straps that lie on exactly that skin.
// Angles start at +x (front) and turn towards +z (his right).
class Limb {
  constructor(rings, { warp = null } = {}) {
    this.last = rings.length - 1;
    this.track = makeTrack(rings.map(([y, rx, rz = rx, ox = 0, oz = 0, pow = 2]) => [y, rx, rz, ox, oz, pow]));
    this.warp = warp;
    this._row = new Array(6);
    this._p = Array.from({ length: 4 }, () => new THREE.Vector3());
    this._n = new THREE.Vector3();
  }

  at(t, a, out) {
    const [y, rx, rz, ox, oz, pow] = this.track(t, this._row);
    const c = Math.cos(a);
    const s = Math.sin(a);
    const e = 2 / pow;
    out.set(
      ox + rx * Math.sign(c) * Math.pow(Math.abs(c), e),
      y,
      oz + rz * Math.sign(s) * Math.pow(Math.abs(s), e),
    );
    if (this.warp) this.warp(out);
    return out;
  }

  normal(t, a, out) {
    const [a0, a1, t0, t1] = this._p;
    this.at(t, a - 0.01, a0);
    this.at(t, a + 0.01, a1);
    this.at(Math.max(0, t - 0.03), a, t0);
    this.at(Math.min(this.last, t + 0.03), a, t1);
    a1.sub(a0);
    t1.sub(t0);
    out.copy(t1).cross(a1);
    const length = out.length();
    if (length < 1e-11) return out.set(0, t > this.last / 2 ? 1 : -1, 0);
    return out.multiplyScalar(1 / length);
  }

  // Position on the track for a height.
  find(y) {
    let low = 0;
    let high = this.last;
    for (let i = 0; i < 22; i++) {
      const middle = (low + high) / 2;
      if (this.track(middle, this._row)[0] < y) low = middle;
      else high = middle;
    }
    return (low + high) / 2;
  }

  // Point on the skin at a height and angle, moved outwards by lift.
  spot(y, a, lift = 0) {
    const t = this.find(y);
    const p = this.at(t, a, new THREE.Vector3());
    return p.addScaledVector(this.normal(t, a, this._n), lift);
  }

  // folds(y, a) moves the skin in or out.
  body({ segments = 32, steps = 4, tile = CLOTH_TILE, folds = null } = {}) {
    const rows = this.last * steps;
    const lengths = [0];
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    let girth = 0;
    for (let j = 0; j <= rows; j++) {
      const row = this.track((j / rows) * this.last, this._row);
      girth = Math.max(girth, (row[1] + row[2]) / 2);
      if (j === 0) continue;
      this.at(((j - 1) / rows) * this.last, 0, a);
      this.at((j / rows) * this.last, 0, b);
      lengths.push(lengths[j - 1] + a.distanceTo(b));
    }
    const round = Math.max(1, Math.round((TAU * girth) / tile));
    return surfaceGrid(segments, rows, (u, v, p) => {
      const angle = u * TAU - Math.PI;
      const t = v * this.last;
      this.at(t, angle, p);
      if (folds) {
        const y = p.y;
        p.addScaledVector(this.normal(t, angle, this._n), folds(y, angle));
      }
    }, { uv: (u, v, i, j) => [(1 - u) * round, lengths[j] / tile] });
  }

  // Armour plate: rises steeply at its edge, which disappears in the skin below, and has a
  // pressed bead just inside it. a and y are ranges; each end may be a function of the
  // position along the other side, 0..1.
  plate({
    a, y, lift = 0.012, lip = 0.003, edge = 0.16, sink = 0.006, corner = 5, cols = 30, rows = 22,
    tile = PAINT_TILE, relief = null,
  }) {
    const spread = (s) => lerp(s, 0.5 - 0.5 * Math.cos(Math.PI * s), 0.72);
    const shift = Math.abs(Math.sin(a[0] === undefined ? 1 : value(a[0], 0.5) * 7.3 + value(y[0], 0.5) * 31));
    const middle = this.track(this.find((value(y[0], 0.5) + value(y[1], 0.5)) / 2), this._row);
    const wide = (value(a[1], 0.5) - value(a[0], 0.5)) * (middle[1] + middle[2]) * 0.5;
    const tall = value(y[1], 0.5) - value(y[0], 0.5);
    return surfaceGrid(cols, rows, (u, v, p) => {
      const su = spread(u);
      const sv = spread(v);
      const angle = lerp(value(a[0], sv), value(a[1], sv), su);
      const t = this.find(lerp(value(y[0], su), value(y[1], su), sv));
      const q = Math.pow(Math.pow(Math.abs(2 * su - 1), corner) + Math.pow(Math.abs(2 * sv - 1), corner), 1 / corner);
      const inside = Math.max(0, (1 - q) / edge);
      const k = Math.min(1, inside);
      let height = lerp(-sink, lift, Math.sqrt(1 - (1 - k) * (1 - k))) + lip * bump(inside, 1.35, 0.5);
      if (relief) height += relief(su, sv) * smoothstep(1, 2.2, inside);
      this.at(t, angle, p);
      p.addScaledVector(this.normal(t, angle, this._n), height);
    }, { uv: (u, v) => [shift + ((1 - u) * wide) / tile, shift * 0.7 + (v * tall) / tile] });
  }

  // Strap or ring all the way round.
  band({ y, lift = 0.008, sink = 0.004, edge = 0.5, segments = 44, rows = 10, tile = 0.2, rolls = 1 }) {
    return surfaceGrid(segments, rows * rolls, (u, v, p) => {
      const angle = u * TAU - Math.PI;
      const t = this.find(lerp(y[0], y[1], v));
      const local = rolls > 1 ? (v * rolls) % 1 : v;
      const k = clamp((1 - Math.abs(2 * local - 1)) / edge, 0, 1);
      const floor = rolls > 1 && v > 0.001 && v < 0.999 ? lift * 0.35 : -sink;
      this.at(t, angle, p);
      p.addScaledVector(this.normal(t, angle, this._n), lerp(floor, lift, Math.sqrt(1 - (1 - k) * (1 - k))));
    }, { uv: (u, v) => [(1 - u) * 3, (v * (y[1] - y[0])) / tile] });
  }

  // Print on top of a plate with the given lift.
  patch({ a, y, lift }) {
    return surfaceGrid(16, 8, (u, v, p) => {
      const angle = lerp(a[0], a[1], u);
      const t = this.find(lerp(y[0], y[1], v));
      this.at(t, angle, p);
      p.addScaledVector(this.normal(t, angle, this._n), lift);
    });
  }
}

// ================================================================ hands
// Finger that bends in one plane. curls are the angles of its three joints.
function fingerGeometry({ from, direction, bend, length, r0, r1, curls }) {
  const d = new THREE.Vector3(...direction).normalize();
  const n = new THREE.Vector3(...bend);
  n.addScaledVector(d, -n.dot(d)).normalize();
  const steps = 60;
  const path = [new THREE.Vector3(...from)];
  const angles = [];
  const angleAt = (s) => curls[0] * smoothstep(-0.05, 0.16, s)
    + curls[1] * smoothstep(0.34, 0.54, s) + curls[2] * smoothstep(0.64, 0.82, s);
  for (let i = 0; i <= steps; i++) {
    const angle = angleAt(i / steps);
    angles.push(angle);
    if (i === steps) break;
    path.push(path[i].clone()
      .addScaledVector(d, (Math.cos(angle) * length) / steps)
      .addScaledVector(n, (Math.sin(angle) * length) / steps));
  }
  const tangent = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const side = new THREE.Vector3();
  const vs = [0, 0.1, 0.2, 0.3, 0.37, 0.43, 0.49, 0.56, 0.64, 0.7, 0.76, 0.82, 0.87, 0.91, 0.945, 0.97, 0.99, 1];
  return surfaceGrid(12, vs.length - 1, (u, v, p) => {
    const at = v * steps;
    const i = Math.min(steps - 1, Math.floor(at));
    const angle = lerp(angles[i], angles[i + 1], at - i);
    p.copy(path[i]).lerp(path[i + 1], at - i);
    tangent.copy(d).multiplyScalar(Math.cos(angle)).addScaledVector(n, Math.sin(angle));
    normal.copy(n).multiplyScalar(Math.cos(angle)).addScaledVector(d, -Math.sin(angle));
    side.copy(normal).cross(tangent);
    let r = lerp(r0, r1, v) * (1 + 0.1 * bump(v, 0.43, 0.07) + 0.08 * bump(v, 0.73, 0.06));
    if (v > 0.84) r *= Math.sqrt(Math.max(0, 1 - ((v - 0.84) / 0.16) ** 2));
    p.addScaledVector(normal, Math.cos(u * TAU) * r).addScaledVector(side, Math.sin(u * TAU) * r);
  }, { vs, uv: (u, v) => [u * 0.4, (v * length) / 0.16] });
}

const FINGERS = [
  { x: 0.0325, length: 0.09, r: 0.0132 },
  { x: 0.011, length: 0.098, r: 0.0136 },
  { x: -0.0115, length: 0.092, r: 0.0132 },
  { x: -0.0325, length: 0.076, r: 0.012 },
];

// Whole glove with the fingers relaxed (grip 0) or closed (grip 1). Both have the same
// vertices, so one can be the morph target of the other.
function handGeometry(side, grip, trigger) {
  const inward = -side;
  const palm = new Limb([
    [-0.112, 0.004, 0.003], [-0.108, 0.034, 0.013], [-0.092, 0.0445, 0.0205], [-0.052, 0.0475, 0.0255, 0, inward * 0.002],
    [-0.014, 0.039, 0.0275], [0.016, 0.034, 0.031], [0.034, 0.022, 0.021], [0.04, 0.002, 0.002],
  ]);
  const parts = [palm.body({ segments: 26, steps: 4, tile: 0.16 })];
  FINGERS.forEach((finger, i) => {
    const closed = trigger && i === 0 ? [0.72, 1.25, 0.6] : [1.32, 1.5, 0.85];
    const loose = [0.3 + i * 0.07, 0.42 + i * 0.05, 0.24];
    parts.push(fingerGeometry({
      from: [finger.x * 0.94, -0.09, inward * 0.001],
      direction: [finger.x * lerp(1.6, 0.4, grip), -1, 0],
      bend: [0, 0, inward],
      length: finger.length,
      r0: finger.r,
      r1: finger.r * 0.84,
      curls: closed.map((c, k) => lerp(loose[k], c, grip)),
    }));
  });
  parts.push(fingerGeometry({
    from: [0.022, -0.02, inward * 0.008],
    direction: [lerp(0.66, 0.42, grip), -0.76, inward * lerp(0.16, 0.5, grip)],
    bend: [lerp(-0.25, -0.5, grip), -0.1, inward],
    length: 0.078,
    r0: 0.0165,
    r1: 0.0125,
    curls: [lerp(0.1, 0.25, grip), lerp(0.25, 0.65, grip), lerp(0.2, 0.5, grip)],
  }));
  return mergeGeometries(parts);
}

function buildHand(side, material, trigger) {
  const geometry = handGeometry(side, 0, trigger);
  const fist = handGeometry(side, 1, trigger);
  for (const name of ['position', 'normal']) {
    const open = geometry.attributes[name].array;
    const shut = fist.attributes[name].array;
    const delta = new Float32Array(open.length);
    for (let i = 0; i < open.length; i++) delta[i] = shut[i] - open[i];
    geometry.morphAttributes[name] = [new THREE.BufferAttribute(delta, 3)];
  }
  geometry.morphTargetsRelative = true;
  fist.dispose();
  const hand = new THREE.Mesh(geometry, material);
  hand.castShadow = true;
  hand.receiveShadow = true;
  hand.name = side > 0 ? 'gloveR' : 'gloveL';
  return hand;
}

// Width of the foot, and a toe that has started to curl up.
function bootShape(p) {
  const toe = smoothstep(0.1, 0.21, p.x);
  p.z *= lerp(0.84, 1.1, smoothstep(-0.09, 0.11, p.x));
  p.y += 0.014 * toe * toe;
}

// ================================================================ Len
export class HeroModel {
  constructor(mats, textures) {
    this.mats = mats;
    this.textures = textures || mats.textures;
    this.wardrobe = new Wardrobe(mats);
    this.lengths = L;
    this.root = new THREE.Group();
    this.root.name = 'len';
    this.sockets = {};
    this.loose = {};
    this._parts = new Map();
    this._followers = [];
    this._hands = {};
    this._held = { L: null, R: null };
    this._grip = { L: null, R: null };

    this._buildJoints();
    this._buildHips();
    this._buildTorso();
    for (const side of [-1, 1]) {
      this._buildArm(side);
      this._buildLeg(side);
    }
    this._buildPistol();
    this._buildPhone();
    this._assemble();

    this.face = new HeroFace(mats, this.textures, this.wardrobe);
    this.joints.head.add(this.face.group);

    // Pads are placed just before the matrices are worked out, whoever posed the joints.
    const root = this.root;
    root.updateMatrixWorld = (force) => {
      this._follow();
      THREE.Object3D.prototype.updateMatrixWorld.call(root, force);
    };

    this._refreshGrip();
  }

  // ---------------------------------------------------------------- skeleton
  _joint(name, parent, x, y, z) {
    const joint = new THREE.Group();
    joint.name = name;
    joint.position.set(x, y, z);
    parent.add(joint);
    this.joints[name] = joint;
    return joint;
  }

  _buildJoints() {
    this.joints = {};
    const hips = this._joint('hips', this.root, 0, L.hipHeight, 0);
    const spine = this._joint('spine', hips, 0, 0.12, 0);
    const chest = this._joint('chest', spine, 0, 0.18, 0);
    const neck = this._joint('neck', chest, -0.005, 0.25, 0);
    this._joint('head', neck, 0.018, 0.085, 0);
    for (const [letter, side] of [['L', -1], ['R', 1]]) {
      const shoulder = this._joint(`shoulder${letter}`, chest, -0.005, 0.165, side * L.shoulderWidth);
      const elbow = this._joint(`elbow${letter}`, shoulder, 0, -L.upperArm, 0);
      this._joint(`wrist${letter}`, elbow, 0, -L.forearm, 0);
      const hip = this._joint(`hip${letter}`, hips, 0, 0, side * L.hipWidth);
      const knee = this._joint(`knee${letter}`, hip, 0, -L.thigh, 0);
      this._joint(`ankle${letter}`, knee, 0, -L.shin, 0);
      // Until somebody poses him: arms clear of the armour
      shoulder.rotation.x = -side * 0.22;
      elbow.rotation.z = 0.2;
    }
  }

  // A pad that takes `share` of the rotation of a joint.
  _follower(joint, share) {
    const pad = new THREE.Group();
    pad.name = `${joint.name}Pad`;
    pad.position.copy(joint.position);
    joint.parent.add(pad);
    this._followers.push({ pad, joint, share });
    return pad;
  }

  _follow() {
    for (const { pad, joint, share } of this._followers) {
      pad.quaternion.identity().slerp(joint.quaternion, share);
    }
  }

  // ---------------------------------------------------------------- collecting parts
  _add(target, material, geometry, { cast = true, receive = true } = {}) {
    const look = typeof material === 'string' ? this.wardrobe.get(material) : material;
    const list = this._parts.get(target);
    const item = { geometry, material: look, cast, receive };
    if (list) list.push(item);
    else this._parts.set(target, [item]);
  }

  // Small fittings throw no shadow of their own.
  _detail(target, material, geometry) {
    this._add(target, material, geometry, { cast: false });
  }

  _light(target, material, geometry) {
    this._add(target, this.mats.get(material), geometry, { cast: false, receive: false });
  }

  _assemble() {
    for (const [target, list] of this._parts) target.add(mergeByMaterial(list));
    this._parts.clear();
  }

  // ---------------------------------------------------------------- hips and belt
  _buildHips() {
    const hips = this.joints.hips;
    const pelvis = new Limb([
      [-0.135, 0.004, 0.004], [-0.13, 0.04, 0.045], [-0.105, 0.085, 0.09], [-0.06, 0.12, 0.142], [0, 0.135, 0.17],
      [0.06, 0.135, 0.17], [0.11, 0.13, 0.163], [0.15, 0.12, 0.15], [0.165, 0.06, 0.08],
    ]);
    this._add(hips, 'sleeve', pelvis.body({ segments: 40 }));
    this._add(hips, 'armorYellow', pelvis.plate({
      a: [(v) => lerp(-0.34, -0.98, smoothstep(0.1, 0.9, v)), (v) => lerp(0.34, 0.98, smoothstep(0.1, 0.9, v))],
      y: [-0.112, 0.082], lift: 0.017, lip: 0.0035,
      relief: (u, v) => 0.004 * bump(u, 0.5, 0.12) * v,
    }));
    this._add(hips, 'armorYellow', pelvis.plate({
      a: [(v) => Math.PI - lerp(0.5, 1.1, v), (v) => Math.PI + lerp(0.5, 1.1, v)], y: [-0.1, 0.082], lift: 0.016,
    }));
    for (const side of [-1, 1]) {
      this._add(hips, 'armorBlue', pelvis.plate({ a: mirror(side, 1.14, 2), y: [0.0, 0.084], lift: 0.014, cols: 20, rows: 16 }));
    }

    // Belt, two holes further out than in spring
    this._add(hips, 'leather', pelvis.band({ y: [0.083, 0.138], lift: 0.019, edge: 0.3, rows: 12, tile: 0.16 }));
    const buckle = pelvis.spot(0.11, 0, 0.02);
    this._detail(hips, 'brass', place(projectUV(bevelBox(0.014, 0.056, 0.074, 0.005, 3), 0.2), { p: buckle.toArray() }));
    this._detail(hips, 'steelDark', place(bevelBox(0.016, 0.032, 0.046, 0.004, 2), { p: [buckle.x + 0.002, buckle.y, 0] }));
    this._detail(hips, 'brass', place(bevelBox(0.008, 0.007, 0.04, 0.002, 2), { p: [buckle.x + 0.011, buckle.y, 0.008] }));
    for (const a of [0.42, 0.58, 0.74, -0.42, -0.58]) {
      this._detail(hips, 'brass', place(superEllipsoid(0.004, 0.004, 0.004, 1, 1, 8), { p: pelvis.spot(0.11, a, 0.019).toArray() }));
    }

    // Pouches, each on its own pivot so that it can bounce
    this.loose.pouches = [];
    for (const [a, w, h] of [[-0.92, 0.07, 0.082], [-1.6, 0.084, 0.095], [-2.35, 0.076, 0.085], [0.86, 0.062, 0.076], [2.62, 0.08, 0.09]]) {
      const pivot = new THREE.Group();
      pivot.position.copy(pelvis.spot(0.125, a, 0.02));
      pivot.rotation.y = Math.PI / 2 - a;
      hips.add(pivot);
      this.loose.pouches.push(pivot);
      this._add(pivot, 'leather', place(projectUV(bevelBox(w, h, 0.04, 0.012, 4), 0.2), { p: [0, -h / 2 - 0.006, 0.016] }));
      this._add(pivot, 'leather', place(projectUV(bevelBox(w + 0.006, h * 0.46, 0.046, 0.01, 3), 0.17), { p: [0, -h * 0.2, 0.018] }));
      this._detail(pivot, 'brass', place(superEllipsoid(0.006, 0.006, 0.004, 1, 1, 10), { p: [0, -h * 0.35, 0.042] }));
    }

    // Keys: depot, van, front door, and one nobody can explain
    const keys = new THREE.Group();
    keys.position.copy(pelvis.spot(0.09, 1.36, 0.026));
    keys.rotation.y = Math.PI / 2 - 1.36;
    hips.add(keys);
    this.loose.keys = keys;
    this._detail(keys, 'steel', place(new THREE.TorusGeometry(0.017, 0.0017, 8, 26), { p: [0, -0.018, 0.004] }));
    this._detail(keys, 'leather', place(bevelBox(0.016, 0.026, 0.005, 0.002, 2), { p: [0, 0.006, 0.002] }));
    [[-0.5, 'brass', 0.04], [-0.16, 'steel', 0.047], [0.2, 'brass', 0.043], [0.55, 'steel', 0.035]].forEach(([turn, material, length], i) => {
      const at = { p: [Math.sin(turn) * 0.015, -0.018 - Math.cos(turn) * 0.015, 0.002 + i * 0.0032], r: [0, 0.2 * (i - 1.5), turn] };
      const bow = place(lathe([[0.0035, -0.0011], [0.0095, -0.0011], [0.0095, 0.0011], [0.0035, 0.0011]], 18), { p: [0, -0.008, 0], r: [Math.PI / 2, 0, 0] });
      this._detail(keys, material, place(bow, at));
      this._detail(keys, material, place(place(bevelBox(0.0045, length, 0.002, 0.0006, 1), { p: [0, -0.016 - length / 2, 0] }), at));
      for (let k = 0; k < 3; k++) {
        this._detail(keys, material, place(place(bevelBox(0.004 + (k % 2) * 0.002, 0.003, 0.002, 0.0005, 1), { p: [0.004, -0.013 - length + k * 0.006, 0] }), at));
      }
    });

    // Holster for one litre of milk
    const a = 1.98;
    const milk = new THREE.Group();
    milk.position.copy(pelvis.spot(0.06, a, 0.078));
    milk.position.y = -0.005;
    milk.rotation.y = Math.PI / 2 - a;
    hips.add(milk);
    this.sockets.milk = milk;
    this._add(milk, 'leather', place(projectUV(bevelBox(0.112, 0.074, 0.112, 0.012, 4), 0.2), { p: [0, 0.028, 0] }));
    this._detail(milk, 'leather', place(projectUV(bevelBox(0.034, 0.12, 0.008, 0.003, 2), 0.15), { p: [0, 0.07, -0.058] }));
    this._detail(milk, 'brass', place(bevelBox(0.114, 0.006, 0.114, 0.002, 2), { p: [0, 0.061, 0] }));
  }

  // ---------------------------------------------------------------- belly, chest, neck
  _buildTorso() {
    const { spine, chest, neck } = this.joints;

    // Canteen lunches since 2009
    const belly = new Limb([
      [-0.085, 0.06, 0.08], [-0.065, 0.112, 0.145], [-0.025, 0.14, 0.166, 0.008], [0.03, 0.155, 0.176, 0.019],
      [0.085, 0.15, 0.176, 0.014], [0.14, 0.136, 0.168, 0.004], [0.2, 0.115, 0.15], [0.22, 0.05, 0.07],
    ]);
    this._add(spine, 'sleeve', belly.body({ segments: 44, folds: (y, a) => 0.0022 * Math.sin(y * 95 + Math.sin(a * 2)) }));
    for (const [from, to, reach] of [[-0.028, 0.034, 1.0], [0.022, 0.082, 1.16], [0.07, 0.13, 1.26]]) {
      this._add(spine, 'armorYellow', belly.plate({ a: [-reach, reach], y: [from, to], lift: 0.0115, lip: 0.0022, edge: 0.26, corner: 4, cols: 34, rows: 14 }));
    }
    // Lumbar support. The only part of the suit he asked for.
    this._add(spine, 'leather', belly.plate({
      a: [Math.PI - 1.3, Math.PI + 1.3], y: [-0.045, 0.115], lift: 0.014, lip: 0.003, tile: 0.2,
      relief: (u, v) => 0.003 * Math.abs(Math.sin(v * Math.PI * 4)),
    }));
    for (const side of [-1, 1]) {
      for (const y of [0, 0.066]) {
        this._detail(spine, 'steel', place(bevelBox(0.03, 0.02, 0.008, 0.003, 2), {
          p: belly.spot(y, side * 1.62, 0.01).toArray(), r: [0, Math.PI / 2 - side * 1.62, 0],
        }));
      }
    }

    // Breastplate
    const cuirass = new Limb([
      [-0.07, 0.146, 0.168, 0.012], [-0.084, 0.158, 0.18, 0.012], [-0.074, 0.168, 0.189, 0.012], [-0.02, 0.168, 0.195, 0.012, 0, 2.2],
      [0.06, 0.164, 0.202, 0.008, 0, 2.35], [0.13, 0.15, 0.196, 0, 0, 2.35], [0.185, 0.124, 0.17, -0.008, 0, 2.2],
      [0.225, 0.094, 0.126, -0.012], [0.248, 0.072, 0.086, -0.014], [0.25, 0.03, 0.04, -0.014],
    ]);
    this._add(chest, 'armorYellow', cuirass.body({ segments: 56, tile: PAINT_TILE }));
    const frontLift = 0.0135;
    this._add(chest, 'armorYellow', cuirass.plate({
      a: [(v) => -lerp(0.98, 1.14, Math.sin(v * Math.PI)), (v) => lerp(0.98, 1.14, Math.sin(v * Math.PI))],
      y: [-0.052, (u) => 0.172 - 0.03 * bump(u, 0.5, 0.16)], lift: frontLift, lip: 0.004, edge: 0.1, cols: 52, rows: 34,
      relief: (u, v) => 0.006 * Math.exp(-(((Math.abs(u - 0.5) - 0.2) / 0.16) ** 2) - ((v - 0.6) / 0.3) ** 2) - 0.0022 * bump(u, 0.5, 0.018),
    }));
    const backLift = 0.018;
    this._add(chest, 'armorYellow', cuirass.plate({
      a: [Math.PI - 1.16, Math.PI + 1.16], y: [-0.052, 0.18], lift: backLift, lip: 0.004, edge: 0.11, cols: 46, rows: 30,
    }));
    for (const side of [-1, 1]) {
      // Blue flanks with three cooling slots, two of them working
      this._add(chest, 'armorBlue', cuirass.plate({ a: mirror(side, 1.22, 1.93), y: [-0.05, 0.085], lift: 0.011, cols: 20, rows: 20 }));
      for (let i = 0; i < 3; i++) {
        this._detail(chest, 'steelDark', place(bevelBox(0.056, 0.008, 0.008, 0.003, 2), {
          p: cuirass.spot(-0.012 + i * 0.024, side * 1.575, 0.011).toArray(), r: [0, Math.PI / 2 - side * 1.575, 0],
        }));
      }
      // Rivets along the plate
      for (const [y, a] of [[-0.03, 0.86], [0.148, 0.84], [-0.03, 2.2], [0.15, 2.2]]) {
        const lift = a < 1.5 ? frontLift : backLift;
        this._detail(chest, 'brass', place(superEllipsoid(0.0055, 0.0055, 0.0055, 1, 1, 10), { p: cuirass.spot(y, side * a, lift + 0.001).toArray() }));
      }
    }

    // Name badge on the side the camera sees, pens on the other
    const badge = this.textures.label(HERO_FILE.badge, { w: 320, h: 128, bg: '#fff6df', fg: '#141b3c', border: true, wear: 0.4 });
    const badgeAt = { a: [0.4, 0.86], y: [0.082, 0.115] };
    this._detail(chest, 'steel', cuirass.plate({
      a: [0.375, 0.885], y: [0.078, 0.119], lift: frontLift + 0.0085, sink: -0.008, lip: 0, edge: 0.14, corner: 8, cols: 18, rows: 10,
    }));
    this._detail(chest, this.wardrobe.decal(badge), cuirass.patch({ ...badgeAt, lift: frontLift + 0.0098 }));
    this._add(chest, 'leather', cuirass.plate({
      a: [-0.86, -0.46], y: [0.045, 0.104], lift: frontLift + 0.011, sink: -0.008, lip: 0.0015, edge: 0.2, cols: 16, rows: 14, tile: 0.18,
    }));
    for (const [a, material, length] of [[-0.74, 'armorBlue', 0.036], [-0.65, 'paintRed', 0.03]]) {
      const foot = cuirass.spot(0.09, a, frontLift + 0.008);
      const tip = cuirass.spot(0.09 + length, a, frontLift + 0.014);
      this._detail(chest, material, taperTube([foot, tip], 0.0042, 10, { linear: true }));
      this._detail(chest, 'chrome', place(superEllipsoid(0.0045, 0.005, 0.0045, 1, 1, 10), { p: tip.toArray() }));
    }

    // Department stencil on the back
    const stencil = this.textures.label(HERO_FILE.stencil, { w: 768, h: 256, bg: null, fg: '#1c3a9c', wear: 0.5 });
    this._detail(chest, this.wardrobe.decal(stencil), cuirass.patch({ a: [Math.PI - 0.72, Math.PI + 0.72], y: [0.04, 0.128], lift: backLift + 0.0032 }));
    for (const side of [-1, 1]) {
      this._light(chest, side > 0 ? 'lampWarm' : 'neonBlue', place(bevelBox(0.028, 0.008, 0.006, 0.002, 2), {
        p: cuirass.spot(-0.014, Math.PI + side * 0.4, backLift + 0.003).toArray(), r: [0, Math.PI / 2 - Math.PI - side * 0.4, 0],
      }));
    }
    const back = new THREE.Group();
    back.position.copy(cuirass.spot(0.07, Math.PI, backLift));
    back.rotation.y = Math.PI;
    chest.add(back);
    this.sockets.back = back;

    // Collar, lower in front so that he can look at his boots
    const ring = (list) => new Limb(list).body({ segments: 40, steps: 3, tile: 0.22 });
    const collarAt = { p: [-0.012, 0.228, 0], r: [0, 0, -0.26] };
    this._add(chest, 'armorYellow', place(ring([
      [-0.02, 0.092, 0.104], [-0.012, 0.106, 0.119], [0.004, 0.11, 0.123], [0.018, 0.104, 0.116], [0.023, 0.095, 0.106], [0.014, 0.085, 0.095], [-0.018, 0.08, 0.09],
    ]), collarAt));
    this._add(chest, 'leather', place(ring([
      [-0.004, 0.08, 0.09], [0.012, 0.09, 0.099], [0.026, 0.087, 0.095], [0.031, 0.079, 0.086], [0.024, 0.071, 0.077], [-0.01, 0.068, 0.073],
    ]), { ...collarAt }));

    // Neck, and the T-shirt he put on in the dark
    const throat = new Limb([[-0.1, 0.05, 0.05], [-0.06, 0.064, 0.066], [0, 0.058, 0.0585, 0.002], [0.05, 0.053, 0.054, 0.008], [0.07, 0.03, 0.03, 0.01]]);
    this._add(neck, 'skin', throat.body({ segments: 28, tile: 0.12 }));
    this._add(neck, 'cloth', place(ring([
      [-0.04, 0.074, 0.076], [-0.018, 0.073, 0.075], [-0.006, 0.07, 0.0715], [-0.002, 0.066, 0.067], [-0.01, 0.061, 0.062], [-0.04, 0.06, 0.06],
    ]), { r: [0, 0, -0.16] }));
  }

  // ---------------------------------------------------------------- arms
  _buildArm(side) {
    const letter = side > 0 ? 'R' : 'L';
    const shoulder = this.joints[`shoulder${letter}`];
    const elbow = this.joints[`elbow${letter}`];
    const wrist = this.joints[`wrist${letter}`];
    const outer = side * Math.PI / 2;

    // Shoulder piece: a thick shell with a rolled edge
    const cap = this._follower(shoulder, 0.5);
    const shell = tileUV(lathe([
      [0, 0.096], [0.05, 0.086], [0.084, 0.056], [0.099, 0.014], [0.104, 0], [0.11, -0.006], [0.1165, -0.001], [0.1165, 0.009],
      [0.111, 0.015], [0.107, 0.03], [0.092, 0.066], [0.056, 0.097], [0, 0.109],
    ], 48, { smooth: 55 }), 1.6, 0.8);
    this._add(cap, 'armorYellow', place(shell, { r: [side * 0.5, 0, 0.06], p: [0, 0.004, side * 0.006] }));
    const stripe = tileUV(lathe([[0.1015, 0.044], [0.1045, 0.046], [0.0965, 0.0645], [0.093, 0.066]], 48, { smooth: 50 }), 1.6, 0.1);
    this._detail(cap, 'armorBlue', place(stripe, { r: [side * 0.5, 0, 0.06], p: [0, 0.004, side * 0.006] }));
    for (const a of [0.5, Math.PI - 0.5]) {
      const bolt = place(superEllipsoid(0.007, 0.0055, 0.007, 1, 1, 12), { p: [Math.cos(a) * 0.108, 0.03, side * Math.sin(a) * 0.108] });
      this._detail(cap, 'brass', place(bolt, { r: [side * 0.5, 0, 0.06], p: [0, 0.004, side * 0.006] }));
    }

    // Big ribbed sleeve
    const upper = new Limb([
      [-0.322, 0.003], [-0.316, 0.028], [-0.295, 0.05], [-0.25, 0.061, 0.062], [-0.18, 0.073, 0.075], [-0.1, 0.081, 0.083],
      [-0.02, 0.082, 0.084], [0.036, 0.068, 0.07], [0.066, 0.038, 0.04], [0.076, 0.003],
    ]);
    const creases = (depth) => (y, a) => depth * Math.sin(y * 88 + Math.sin(a + side) * 1.4) * (0.5 + 0.5 * Math.sin(a * 2 + y * 12));
    this._add(shoulder, 'sleeve', upper.body({ segments: 36, steps: 5, folds: creases(0.0042) }));
    this._add(shoulder, 'armorBlue', upper.plate({ a: [outer - 1.05, outer + 1.05], y: [-0.185, -0.02], lift: 0.013, lip: 0.003, cols: 28, rows: 24 }));
    this._add(shoulder, 'leather', upper.band({ y: [-0.234, -0.208], lift: 0.0065 }));
    this._detail(shoulder, 'steel', place(bevelBox(0.022, 0.024, 0.008, 0.003, 2), { p: upper.spot(-0.221, outer, 0.008).toArray() }));

    // Elbow
    const joint = this._follower(elbow, 0.5);
    this._add(joint, 'sleeve', tileUV(superEllipsoid(0.056, 0.056, 0.056, 1, 1, 24), 1.4, 0.6));
    this._add(joint, 'armorYellow', place(tileUV(superEllipsoid(0.03, 0.05, 0.046, 0.85, 0.9, 26), 0.5, 0.3), { p: [-0.041, 0, 0] }));
    this._detail(joint, 'steelDark', place(superEllipsoid(0.006, 0.009, 0.009, 1, 1, 12), { p: [-0.07, 0, 0] }));

    // Forearm with its guard and the rolled cuff of the painting
    const lower = new Limb([
      [-0.272, 0.003], [-0.268, 0.022], [-0.25, 0.036, 0.037], [-0.215, 0.045, 0.046], [-0.16, 0.055, 0.056], [-0.09, 0.063, 0.064],
      [-0.03, 0.061, 0.061], [0.016, 0.052, 0.052], [0.042, 0.032, 0.032], [0.05, 0.003],
    ]);
    this._add(elbow, 'sleeve', lower.body({ segments: 32, steps: 4, folds: creases(0.003) }));
    this._add(elbow, 'armorBlue', lower.plate({
      a: [(v) => outer - lerp(0.95, 1.3, v), (v) => outer + lerp(0.95, 1.3, v)], y: [-0.188, -0.034], lift: 0.0135, lip: 0.0032, cols: 30, rows: 24,
      relief: (u) => 0.003 * bump(u, 0.5, 0.1),
    }));
    this._add(elbow, 'glove', lower.band({ y: [-0.262, -0.19], lift: 0.0125, rolls: 4, rows: 8, edge: 0.9, tile: 0.16 }));

    if (side > 0) {
      // He knows exactly what time it is.
      const at = lower.spot(-0.2, outer, 0.016);
      const turn = { p: at.toArray(), r: [Math.PI / 2, 0, 0] };
      this._detail(elbow, 'leather', lower.band({ y: [-0.211, -0.189], lift: 0.0155, edge: 0.4 }));
      this._detail(elbow, 'steel', place(lathe([[0.016, -0.004], [0.0185, 0], [0.0185, 0.005], [0.016, 0.008], [0.015, 0.0065]], 28), turn));
      this._detail(elbow, 'paintWhite', place(lathe([[0.0155, 0.006], [0, 0.0062]], 24), { ...turn }));
      this._detail(elbow, 'steelDark', place(bevelBox(0.0016, 0.011, 0.001, 0.0003, 1), { p: [at.x, at.y + 0.0045, at.z + 0.0068] }));
      this._detail(elbow, 'paintRed', place(bevelBox(0.0016, 0.008, 0.001, 0.0003, 1), { p: [at.x, at.y - 0.003, at.z + 0.0072] }));
    }

    // Glove
    const hand = buildHand(side, this.wardrobe.get('glove'), side < 0);
    wrist.add(hand);
    this._hands[letter] = hand;
    this._add(wrist, 'armorBlue', place(tileUV(superEllipsoid(0.0385, 0.037, 0.0115, 0.6, 0.7, 26), 0.4, 0.25), { p: [0, -0.052, side * 0.0215] }));
    for (const finger of FINGERS) {
      this._detail(wrist, 'armorYellow', place(tileUV(superEllipsoid(0.0095, 0.011, 0.006, 0.8, 0.8, 14), 0.1), { p: [finger.x * 0.95, -0.0925, side * 0.0165] }));
    }

    const socket = new THREE.Group();
    socket.name = `hand${letter}`;
    socket.position.set(0, -0.083, -side * 0.032);
    socket.rotation.z = -Math.PI / 2;
    wrist.add(socket);
    this.sockets[`hand${letter}`] = socket;
  }

  // ---------------------------------------------------------------- legs
  _buildLeg(side) {
    const letter = side > 0 ? 'R' : 'L';
    const hip = this.joints[`hip${letter}`];
    const knee = this.joints[`knee${letter}`];
    const ankle = this.joints[`ankle${letter}`];
    const outer = side * Math.PI / 2;

    const thigh = new Limb([
      [-0.474, 0.003], [-0.468, 0.03], [-0.446, 0.055], [-0.4, 0.067], [-0.32, 0.08, 0.079], [-0.2, 0.095, 0.092],
      [-0.08, 0.104, 0.1], [0, 0.102, 0.098], [0.052, 0.082, 0.08], [0.078, 0.045, 0.045], [0.088, 0.003],
    ]);
    this._add(hip, 'sleeve', thigh.body({
      segments: 40, steps: 5,
      folds: (y, a) => 0.0036 * Math.sin(y * 62 + Math.sin(a - side) * 1.6) * smoothstep(-0.46, -0.3, y),
    }));
    this._add(hip, 'armorYellow', thigh.plate({
      a: mirror(side, -0.95, 1.5), y: [(u) => -0.345 + 0.03 * Math.abs(2 * u - 1), (u) => -0.012 - 0.045 * bump(side > 0 ? u : 1 - u, 0.12, 0.25)],
      lift: 0.0165, lip: 0.004, edge: 0.12, cols: 40, rows: 34,
      relief: (u, v) => 0.005 * bump(u, 0.45, 0.2) * Math.sin(v * Math.PI),
    }));
    this._add(hip, 'armorBlue', thigh.plate({
      a: mirror(side, 1.62, 3.5), y: [-0.33, -0.1], lift: 0.013, lip: 0.003, cols: 30, rows: 26,
    }));
    this._add(hip, 'leather', thigh.band({ y: [-0.388, -0.358], lift: 0.0085 }));
    this._detail(hip, 'steel', place(bevelBox(0.032, 0.03, 0.009, 0.003, 2), { p: thigh.spot(-0.373, outer, 0.01).toArray() }));
    for (const [y, a] of [[-0.06, 1.2], [-0.29, 1.18], [-0.29, -0.6]]) {
      this._detail(hip, 'brass', place(superEllipsoid(0.006, 0.006, 0.006, 1, 1, 10), { p: thigh.spot(y, side * a, 0.0175).toArray() }));
    }

    // The knee. It clicks, but that is inside.
    const pad = this._follower(knee, 0.5);
    this._add(pad, 'sleeve', tileUV(superEllipsoid(0.066, 0.068, 0.066, 1, 1, 26), 1.6, 0.7));
    const bowl = tileUV(lathe([
      [0.06, -0.012], [0.07, -0.008], [0.0735, 0.002], [0.0715, 0.011], [0.066, 0.0145], [0.06, 0.021], [0.044, 0.036], [0.022, 0.0455], [0, 0.048],
    ], 40, { smooth: 50 }), 1, 0.4);
    this._add(pad, 'armorYellow', place(bowl, { p: [0.033, 0.002, 0], r: [0, 0, -Math.PI / 2], s: [1.08, 1, 0.98] }));
    this._detail(pad, 'armorBlue', place(tileUV(lathe([[0.03, 0.0405], [0.031, 0.0455], [0.024, 0.0505], [0, 0.0535]], 30, { smooth: 50 }), 0.5, 0.2), {
      p: [0.033, 0.002, 0], r: [0, 0, -Math.PI / 2],
    }));
    for (const s of [-1, 1]) {
      this._detail(pad, 'steelDark', place(lathe([[0.022, -0.008], [0.022, 0.004], [0.018, 0.008], [0, 0.008]], 20), { p: [0, 0, s * 0.064], r: [s * Math.PI / 2, 0, 0] }));
      this._detail(pad, 'brass', place(superEllipsoid(0.008, 0.008, 0.004, 1, 1, 12), { p: [0, 0, s * 0.0725] }));
    }

    // Shin and its big blue guard
    const shin = new Limb([
      [-0.438, 0.003], [-0.432, 0.03], [-0.405, 0.046], [-0.33, 0.05], [-0.23, 0.063, 0.062, -0.007], [-0.13, 0.07, 0.068, -0.01],
      [-0.05, 0.064, 0.064, -0.004], [0.012, 0.058, 0.058], [0.046, 0.038, 0.038], [0.06, 0.003],
    ]);
    this._add(knee, 'sleeve', shin.body({ segments: 32 }));
    const guard = new Limb([
      [-0.372, 0.06, 0.059], [-0.39, 0.067, 0.066], [-0.386, 0.0755, 0.074], [-0.36, 0.0775, 0.076, 0.001], [-0.27, 0.083, 0.08, 0],
      [-0.16, 0.0935, 0.089, -0.003], [-0.092, 0.097, 0.093, -0.003], [-0.074, 0.096, 0.092, -0.003], [-0.068, 0.09, 0.086, -0.003], [-0.086, 0.078, 0.075, -0.003],
    ]);
    this._add(knee, 'armorBlue', guard.body({ segments: 44, steps: 4, tile: PAINT_TILE }));
    this._add(knee, 'armorBlue', guard.plate({
      a: [(v) => -lerp(0.42, 0.74, v), (v) => lerp(0.42, 0.74, v)], y: [-0.352, -0.108], lift: 0.012, lip: 0.003, cols: 26, rows: 28,
      relief: (u) => 0.005 * bump(u, 0.5, 0.11),
    }));
    this._add(knee, 'armorYellow', guard.band({ y: [-0.104, -0.08], lift: 0.0055, rows: 8, tile: PAINT_TILE }));
    for (const y of [-0.17, -0.29]) {
      // Latches, one of them mended with the good tape
      const p = guard.spot(y, outer, 0.004);
      this._detail(knee, 'steelDark', place(bevelBox(0.046, 0.026, 0.01, 0.004, 2), { p: p.toArray() }));
      this._detail(knee, y < -0.2 && side > 0 ? 'cloth' : 'steel', place(bevelBox(0.03, 0.014, 0.012, 0.004, 2), { p: [p.x + 0.004, p.y, p.z + side * 0.004] }));
    }
    for (let i = 0; i < 3; i++) {
      this._detail(knee, 'steelDark', place(bevelBox(0.008, 0.007, 0.05, 0.003, 2), { p: guard.spot(-0.16 - i * 0.022, Math.PI, 0.001).toArray() }));
    }

    // Boots, third pair of soles
    const boot = new Limb([
      [-0.08, 0.138, 0.0495, 0.055, 0, 2.5], [-0.056, 0.14, 0.0525, 0.053, 0, 2.5], [-0.034, 0.12, 0.0515, 0.037, 0, 2.4],
      [-0.01, 0.094, 0.051, 0.015, 0, 2.2], [0.02, 0.075, 0.054, 0.003], [0.06, 0.066, 0.057, -0.002], [0.088, 0.05, 0.045, -0.002], [0.092, 0.003, 0.003, -0.002],
    ], { warp: bootShape });
    this._add(ankle, 'boot', boot.body({
      segments: 48, steps: 5, tile: 0.24,
      folds: (y, a) => -0.0022 * Math.max(0, Math.cos(a)) * (bump(y, -0.028, 0.004) + bump(y, -0.014, 0.004) + bump(y, 0.002, 0.004)),
    }));
    const sole = new Limb([
      [-0.1, 0.003, 0.002, 0.055, 0, 2.5], [-0.1, 0.07, 0.026, 0.055, 0, 2.5], [-0.0995, 0.135, 0.05, 0.055, 0, 2.5], [-0.094, 0.1445, 0.0555, 0.055, 0, 2.5],
      [-0.084, 0.1455, 0.0565, 0.055, 0, 2.5], [-0.076, 0.143, 0.0545, 0.055, 0, 2.5], [-0.0735, 0.132, 0.047, 0.055, 0, 2.5],
    ], { warp: bootShape });
    this._add(ankle, 'rubber', sole.body({ segments: 48, steps: 3, tile: 0.2 }));
    // Leather worn through to the steel cap
    this._add(ankle, 'steel', boot.plate({
      a: [(v) => -lerp(0.95, 0.5, v), (v) => lerp(0.95, 0.5, v)], y: [-0.079, -0.047], lift: 0.0045, lip: 0.001, sink: 0.003, edge: 0.2, cols: 28, rows: 14, tile: 0.25,
    }));
    this._add(ankle, 'leather', boot.plate({ a: [Math.PI - 0.95, Math.PI + 0.95], y: [-0.076, 0.012], lift: 0.005, lip: 0.001, sink: 0.003, cols: 22, rows: 16, tile: 0.18 }));
    [-0.034, -0.021, -0.008, 0.006].forEach((y, i) => {
      const reach = 0.42 + i * 0.12;
      const points = [-1, -0.5, 0, 0.5, 1].map((k) => boot.spot(y + k * 0.003 * (i % 2 ? 1 : -1), k * reach, k === 1 || k === -1 ? 0.0005 : 0.0038));
      this._detail(ankle, 'cloth', taperTube(points, 0.0031, 7));
      for (const k of [-1, 1]) {
        this._detail(ankle, 'brass', place(superEllipsoid(0.0042, 0.0042, 0.0042, 1, 1, 8), { p: boot.spot(y, k * reach, 0.0008).toArray() }));
      }
    });
  }

  // ---------------------------------------------------------------- the small pistol
  // Own space: barrel along +x, sights up, origin where the fist closes.
  _buildPistol() {
    const pistol = new THREE.Group();
    pistol.name = 'pistol';
    pistol.scale.setScalar(1.12);
    this.sockets.handL.add(pistol);
    this.pistol = pistol;

    const alongX = (geometry, x, y) => place(geometry, { p: [x, y, 0], r: [0, 0, -Math.PI / 2] });
    this._add(pistol, 'gunmetal', place(projectUV(bevelBox(0.176, 0.034, 0.031, 0.007, 4), 0.2), { p: [0.05, 0.063, 0] }));
    this._add(pistol, 'gunmetal', place(projectUV(bevelBox(0.15, 0.009, 0.014, 0.003, 2), 0.2), { p: [0.052, 0.083, 0] }));
    this._add(pistol, 'gunmetal', place(projectUV(bevelBox(0.122, 0.021, 0.026, 0.006, 3), 0.2), { p: [0.038, 0.039, 0] }));
    for (let i = 0; i < 6; i++) {
      this._detail(pistol, 'steel', place(bevelBox(0.0035, 0.027, 0.0335, 0.0012, 1), { p: [-0.031 + i * 0.0075, 0.063, 0], r: [0, 0, -0.16] }));
    }
    this._add(pistol, 'steel', alongX(lathe([
      [0.0125, 0], [0.0125, 0.02], [0.0165, 0.022], [0.0165, 0.029], [0.0135, 0.031], [0.0135, 0.036], [0.0165, 0.038], [0.0165, 0.052], [0.0145, 0.054], [0.0095, 0.054], [0.009, 0.03], [0, 0.03],
    ], 28), 0.134, 0.065));
    this._detail(pistol, 'steel', alongX(lathe([[0.0105, 0], [0.0105, 0.036], [0.0115, 0.038], [0.0115, 0.046], [0.0075, 0.047], [0.007, 0.04], [0, 0.04]], 22), 0.097, 0.0385));
    this._light(pistol, 'neonBlue', alongX(lathe([[0.0066, 0.0405], [0, 0.0415]], 16), 0.097, 0.0385));
    this._light(pistol, 'neonBlue', place(bevelBox(0.046, 0.005, 0.0325, 0.0015, 1), { p: [0.052, 0.055, 0] }));
    // Property of the municipality, says the tape
    this._detail(pistol, 'armorYellow', place(projectUV(bevelBox(0.017, 0.036, 0.0335, 0.007, 3), 0.2), { p: [0.1, 0.063, 0] }));
    this._add(pistol, 'leather', projectUV(extrudePanel([[-0.037, -0.054], [0.011, -0.054], [0.026, 0.034], [-0.014, 0.034]], 0.026, 0.005), 0.12));
    this._detail(pistol, 'steelDark', place(bevelBox(0.052, 0.008, 0.03, 0.003, 2), { p: [-0.0135, -0.058, 0] }));
    this._detail(pistol, 'gunmetal', place(new THREE.TorusGeometry(0.0175, 0.0032, 8, 26), { p: [0.044, 0.016, 0] }));
    this._detail(pistol, 'steel', place(bevelBox(0.005, 0.018, 0.006, 0.002, 2), { p: [0.04, 0.02, 0], r: [0, 0, 0.3] }));
    this._detail(pistol, 'steelDark', place(bevelBox(0.008, 0.009, 0.004, 0.0012, 1), { p: [0.12, 0.09, 0] }));
    for (const side of [-1, 1]) {
      this._detail(pistol, 'steelDark', place(bevelBox(0.007, 0.009, 0.004, 0.0012, 1), { p: [-0.02, 0.09, side * 0.0045] }));
    }
    this._detail(pistol, 'steelDark', place(bevelBox(0.013, 0.014, 0.008, 0.003, 2), { p: [-0.041, 0.072, 0], r: [0, 0, 0.5] }));

    this.muzzle = new THREE.Object3D();
    this.muzzle.name = 'muzzle';
    this.muzzle.position.set(0.19, 0.065, 0);
    pistol.add(this.muzzle);
  }

  // A phone from work, with a corner missing.
  _buildPhone() {
    const phone = new THREE.Group();
    phone.name = 'phone';
    phone.visible = false;
    this.sockets.handR.add(phone);
    this.phone = phone;
    this._add(phone, 'rubber', place(projectUV(bevelBox(0.066, 0.136, 0.016, 0.006, 4), 0.2), { p: [0, 0.026, 0] }));
    this._detail(phone, 'armorYellow', place(projectUV(bevelBox(0.07, 0.016, 0.019, 0.006, 3), 0.2), { p: [0, 0.088, 0] }));
    this._detail(phone, 'armorYellow', place(projectUV(bevelBox(0.07, 0.016, 0.019, 0.006, 3), 0.2), { p: [0, -0.036, 0] }));
    this._add(phone, this.mats.neon('#9fd0ff', 1.15), place(bevelBox(0.054, 0.092, 0.002, 0.0008, 1), { p: [0, 0.027, -0.0082] }), { cast: false, receive: false });
    this._detail(phone, 'steelDark', taperTube([[0.024, 0.09, 0], [0.024, 0.128, 0]], [0.0045, 0.0035], 10, { linear: true }));
  }

  // ---------------------------------------------------------------- use
  setPistolVisible(on) {
    this.pistol.visible = !!on;
    this._refreshGrip();
  }

  setPhoneVisible(on) {
    this.phone.visible = !!on;
    this._refreshGrip();
  }

  setHeld(object3D, hand = 'R') {
    const letter = String(hand).toUpperCase().startsWith('L') ? 'L' : 'R';
    const before = this._held[letter];
    if (before && before !== object3D && before.parent === this.sockets[`hand${letter}`]) before.removeFromParent();
    this._held[letter] = object3D || null;
    if (object3D) this.sockets[`hand${letter}`].add(object3D);
    this._refreshGrip();
  }

  setGrip(hand, amount) {
    const letter = String(hand).toUpperCase().startsWith('L') ? 'L' : 'R';
    this._grip[letter] = amount === null || amount === undefined ? null : clamp(amount, 0, 1);
    this._refreshGrip();
  }

  _refreshGrip() {
    const left = this._held.L || this.pistol.visible ? 1 : 0.12;
    const right = this._held.R || this.phone.visible ? 0.72 : 0.22;
    this._hands.L.morphTargetInfluences[0] = this._grip.L ?? left;
    this._hands.R.morphTargetInfluences[0] = this._grip.R ?? right;
  }

  // 0..1, white for a moment when he is hit
  setFlash(amount) {
    this.wardrobe.setFlash(amount);
  }

  // 0..1, warm light from within: heat patch, or a back about to crack
  setGlow(amount, color = '#ff9a3c') {
    this.wardrobe.setGlow(amount, color);
  }

  dispose() {
    this.root.removeFromParent();
    this.root.traverse((node) => {
      if (node.isMesh) node.geometry.dispose();
    });
    this.wardrobe.dispose();
  }
}