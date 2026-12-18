// The Balloon Payment. Some 16 metres of final instalment.
//
// SPACE
//   The root stands on the floor and looks along +x like every other model. boss.js turns it
//   towards the lane: rotation.y = -PI / 2 looks straight into the camera. His right is +z.
//   The stamp arm is on his left (-z), the claw on his right (+z).
//
// JOINTS
//   body dome face core                Groups
//   legs[4]                            { hip, knee, ankle }
//   armStamp, armClaw                  { shoulder, elbow, wrist, tip }; tip = business end
//   turrets[2]                         { base, muzzle }
// weakPoints   Object3D per part: core, face, dome, armStamp, armClaw. Ask them for their
//              world position. core only counts while the face is open.
//
// pose(state, dt, time), everything optional:
//   mode        'rise' 'idle' 'stamp' 'claw' 'volley' 'suction' 'inflate' 'stagger'
//   stamp claw  world positions (Vector3) for the underside of the stamp and the tips of the
//               claw, or null for their resting place. The arms telescope to get there.
//   stampSpeed clawSpeed   how hard the hands follow (default 7, a slam wants 25 and more)
//   grip        0..1, claw closed
//   look        world position that eyes and turrets follow
//   crouch      metres the body sinks          tremble   metres of shaking
// The feet stand still in the world and take a step when the root has moved too far.
// onStep(position) is called when one of them comes down.
//
// breakApart(progress) 0..1 takes over from pose() until reset().

import * as THREE from 'three';
import { Rng, TAU, clamp, lerp, damp, smoothstep } from '../core/math.js';
import {
  lathe, loft, superEllipsoid, bevelBox, taperTube, tileUV, projectUV,
} from '../render/geometry.js';
import { hoop } from '../world/props.js';
import { surfaceGrid } from './hero-face.js';
import { solveTwoBone } from './hero-animator.js';
import { Rig, bentPlane, ellipseProfile, claimMaterials, plantLeg } from './enemy-models.js';

const HALF_PI = Math.PI / 2;
const ALONG_X = [0, 0, -HALF_PI];

const BODY_Y = 6;
const DOME_Y = 2.35;
const DOME_R = 4.75;
const DOME_H = 4.9;
const GORES = 12;
const LEG = { a: 3.1, b: 3.5, ankle: 0.95, hipR: 3.5, hipY: -1.1, footR: 5.5 };
const ARM = { a: 5.4, b: 5.2, extend: 5, stamp: 2.75, claw: 2.3 };
const FACE = { x: 6.2, y: -0.1, r: 1.62 };
const FALL_SECONDS = 3.4;

const REST_STAMP = new THREE.Vector3(5.2, 4.4, -8.2);
const REST_CLAW = new THREE.Vector3(5.6, 4.2, 8);

// ================================================================ modelling
// One segment of the dome: a curved plate with rounded edges, centred on +x.
function domeSegment(halfAngle, thick) {
  const power = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);
  return surfaceGrid(48, 22, (u, v, p) => {
    const t = u * TAU;
    const a = halfAngle * power(Math.sin(t), 0.42);
    const d = thick * 0.5 * power(Math.cos(t), 0.42);
    const f = lerp(0.015, 1.44, v);
    const r = (DOME_R + d) * Math.cos(f);
    p.set(Math.cos(a) * r, (DOME_H + d) * Math.sin(f), Math.sin(a) * r);
  }, { uv: (u, v) => [(1 - u) * 2, v * 2.2] });
}

function buildBody(rig) {
  rig.node('body', 'root', 0, BODY_Y, 0);

  // Hull
  rig.add('body', 'machineViolet', tileUV(lathe([
    [0, -2.25], [1.6, -2.15], [3.1, -1.75], [4.3, -0.95], [4.95, 0], [5.08, 0.8], [5, 1.5],
  ], 72, { smooth: true }), 12, 3));
  rig.add('body', 'windows', tileUV(lathe([[5, 1.45], [4.98, 2.05]], 72, { smooth: true }), 6, 0.125));
  rig.add('body', 'brass', tileUV(lathe([[4.9, 1.98], [5.5, 2.02], [5.62, 2.14], [5.6, 2.3], [5.4, 2.4], [4.5, 2.42]], 72), 18, 0.5));
  rig.add('body', 'machineMustard', tileUV(lathe([[4.95, 0.98], [5.2, 1.04], [5.28, 1.2], [5.2, 1.38], [4.95, 1.46]], 72, { smooth: 50 }), 16, 0.4));
  rig.add('body', 'hazard', tileUV(lathe([[3.02, -1.86], [3.35, -1.78], [3.42, -1.6], [3.2, -1.5]], 60), 20, 0.4));
  rig.detail('body', 'energyOrange', lathe([[0, -2.45], [0.9, -2.4], [1.3, -2.25], [1.2, -2.1]], 36, { smooth: true }));
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * TAU;
    rig.detail('body', i % 3 ? 'lampWarm' : 'neonRed', superEllipsoid(0.09, 0.09, 0.09, 1, 1, 10), { p: [Math.cos(a) * 5.62, 2.2, Math.sin(a) * 5.62] });
  }
  // Pilasters, as on any respectable bank
  for (let i = 0; i < 16; i++) {
    const a = ((i + 0.5) / 16) * TAU;
    if (Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) < 0.5) continue;
    const at = { p: [Math.cos(a) * 5.02, 0.4, Math.sin(a) * 5.02], r: [0, -a, 0] };
    rig.detail('body', 'plaster', projectUV(bevelBox(0.26, 1.2, 0.42, 0.06, 2), 2), at);
    rig.detail('body', 'brass', bevelBox(0.34, 0.14, 0.54, 0.04, 2), { p: [Math.cos(a) * 5.03, 1, Math.sin(a) * 5.03], r: [0, -a, 0] });
  }
  // Cables underneath, not up to code
  const rng = new Rng(93);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU + 0.2;
    const b = a + rng.range(0.5, 1.1);
    const sag = rng.range(2.9, 3.7);
    rig.detail('body', i % 3 ? 'rubber' : 'pipeTeal', taperTube([
      [Math.cos(a) * 3, -1.65, Math.sin(a) * 3], [Math.cos(a) * 2.6, -sag, Math.sin(a) * 2.6],
      [Math.cos(b) * 2.2, -sag + 0.3, Math.sin(b) * 2.2], [Math.cos(b) * 1.4, -2.1, Math.sin(b) * 1.4],
    ], 0.09, 8));
  }
  const name = rig.print('BALLOON PAYMENT', { w: 1024, h: 112, bg: null, fg: '#2a1450', wear: 0.25 });
  for (const turn of [0.95, -0.95]) {
    rig.detail('body', name, bentPlane(4, 0.36, 5.29, 'y'), { p: [0, 1.2, 0], r: [0, HALF_PI + turn, 0] });
  }

  // Where the paint has come off. Shown one after the other.
  for (let i = 0; i < 6; i++) {
    const a = [0.62, -0.7, 1.25, -1.2, 0.5, -0.45][i];
    const y = [0.3, 0.1, 0.6, 0.5, 1.2, 1.25][i];
    const wound = `wound${i}`;
    rig.node(wound, 'body', Math.cos(a) * 4.98, y, Math.sin(a) * 4.98);
    rig.nodes[wound].rotation.y = -a;
    rig.detail(wound, 'energyOrange', superEllipsoid(0.14, 0.46, 0.6, 1, 1, 18));
    for (let k = 0; k < 7; k++) {
      const b = (k / 7) * TAU + rng.range(-0.2, 0.2);
      const r = rng.range(0.5, 0.62);
      rig.detail(wound, 'steelDark', bevelBox(0.07, 0.3, rng.range(0.26, 0.42), 0.02, 1), {
        p: [0.12, Math.sin(b) * r * 0.82, Math.cos(b) * r], r: [-b + HALF_PI, rng.range(-0.5, 0.5), rng.range(-0.6, 0.2)],
      });
    }
  }
}

function buildFace(rig, display) {
  rig.node('face', 'body', 0, 0, 0);
  const at = { p: [0, FACE.y, 0], r: ALONG_X };
  // Housing of the vault
  rig.add('face', 'steel', tileUV(lathe([
    [1.95, 3], [2.1, 3.2], [2.1, 5.7], [2.02, 6], [1.85, 6.12], [1.66, 6.1], [1.62, 5.95], [1.62, 5.1],
  ], 64, { smooth: 45 }), 10, 3), at);
  rig.detail('face', 'steelDark', tileUV(lathe([[1.64, 5.14], [0, 5.16]], 48), 4, 2), at);
  for (const x of [5.15, 5.6]) rig.detail('face', 'brass', new THREE.TorusGeometry(2.1, 0.07, 10, 64), { p: [x, FACE.y, 0], r: [0, HALF_PI, 0] });
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    rig.detail('face', 'brass', superEllipsoid(0.1, 0.1, 0.1, 1, 1, 12), { p: [6.06, FACE.y + Math.sin(a) * 1.84, Math.cos(a) * 1.84] });
  }

  rig.node('core', 'face', 5.45, FACE.y, 0);
  rig.detail('core', 'energyOrange', superEllipsoid(0.42, 0.98, 0.98, 1, 1, 36));
  for (let i = 0; i < 3; i++) {
    rig.detail('core', 'chrome', new THREE.TorusGeometry(1.06 - i * 0.04, 0.05, 8, 44), { r: [(i * Math.PI) / 3, HALF_PI - 0.35, 0], s: [1, 1, 1] });
  }

  // The door itself
  const hinge = 1.72;
  rig.node('door', 'face', FACE.x - 0.12, FACE.y, hinge);
  const flat = (x) => ({ p: [x, 0, -hinge], r: ALONG_X });
  rig.add('door', 'steel', tileUV(lathe([
    [0, -0.3], [1.36, -0.3], [1.44, -0.22], [1.5, 0], [1.6, 0.04], [1.62, 0.14], [1.56, 0.24], [1.25, 0.28], [1.2, 0.36], [0.5, 0.42], [0, 0.42],
  ], 60, { smooth: 40 }), 8, 2), flat(0));
  rig.detail('door', 'brass', lathe([[1.2, 0.3], [1.26, 0.36], [1.22, 0.43], [1.12, 0.42]], 52, { smooth: 50 }), flat(0));
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU;
    rig.detail('door', 'chrome', taperTube([[0, 0, 0], [0.12, 0, 0]], 0.1, 14, { linear: true }), { p: [0.26, Math.sin(a) * 1.4, -hinge + Math.cos(a) * 1.4] });
  }
  for (const y of [-0.7, 0.7]) {
    rig.add('door', 'steelDark', lathe([[0.16, -0.3], [0.18, -0.25], [0.18, 0.25], [0.16, 0.3], [0, 0.3]], 20), { p: [0.06, y, 0.06] });
  }
  rig.detail('door', rig.print('EVERGREEN\nPERPETUAL', { w: 512, h: 192, bg: null, fg: '#3a2a7c', wear: 0.35 }), new THREE.PlaneGeometry(1.4, 0.52), {
    p: [0.437, -0.78, -hinge], r: [0, HALF_PI, 0],
  });
  rig.node('wheel', 'door', 0.62, 0.12, -hinge);
  rig.detail('wheel', 'brass', new THREE.TorusGeometry(0.58, 0.065, 12, 48), { r: [0, HALF_PI, 0] });
  rig.detail('wheel', 'chrome', lathe([[0.2, -0.24], [0.2, 0.06], [0.14, 0.14], [0, 0.16]], 26, { smooth: 45 }), { r: ALONG_X });
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU;
    rig.detail('wheel', 'brass', taperTube([[0, 0, 0], [0, Math.sin(a) * 0.74, Math.cos(a) * 0.74]], [0.06, 0.04], 10, { linear: true }));
    rig.detail('wheel', 'machineRed', superEllipsoid(0.09, 0.09, 0.09, 1, 1, 14), { p: [0, Math.sin(a) * 0.76, Math.cos(a) * 0.76] });
  }

  // Above it: the sum, and the look that goes with it
  rig.add('face', 'steelDark', projectUV(bevelBox(0.7, 0.98, 3, 0.12, 3), 2), { p: [5.4, 2.52, 0] });
  rig.detail('face', 'brass', projectUV(bevelBox(0.16, 1.1, 3.14, 0.07, 3), 2), { p: [5.6, 2.52, 0] });
  rig.detail('face', 'steelDark', bevelBox(0.14, 0.88, 2.9, 0.04, 2), { p: [5.65, 2.52, 0] });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(2.78, 0.78), display);
  screen.position.set(5.728, 2.52, 0);
  screen.rotation.y = HALF_PI;
  rig.nodes.face.add(screen);

  for (const [letter, side] of [['L', -1], ['R', 1]]) {
    const eye = `eye${letter}`;
    const lid = `lid${letter}`;
    rig.node(eye, 'face', 4.98, 2.62, side * 2.38);
    rig.nodes[eye].rotation.y = -side * 0.3;
    rig.add(eye, 'brass', lathe([[0.5, -0.6], [0.74, -0.4], [0.8, 0.1], [0.78, 0.28], [0.66, 0.34], [0.62, 0.2]], 40, { smooth: 45 }), { r: ALONG_X });
    rig.node(`ball${letter}`, eye, 0.08, 0, 0);
    rig.detail(`ball${letter}`, 'lens', superEllipsoid(0.5, 0.62, 0.62, 1, 1, 32));
    rig.detail(`ball${letter}`, 'neonRed', new THREE.TorusGeometry(0.2, 0.045, 10, 32), { p: [0.475, 0, 0], r: [0, HALF_PI, 0] });
    rig.detail(`ball${letter}`, 'lampWarm', superEllipsoid(0.05, 0.09, 0.09, 1, 1, 14), { p: [0.49, 0, 0] });
    rig.node(lid, eye, 0.08, 0, 0);
    // Half a shell that comes down over the eye when he is being reasonable
    rig.add(lid, 'machineMustard', surfaceGrid(28, 12, (u, v, p) => {
      const b = lerp(-HALF_PI, HALF_PI, u);
      const f = v * 1.7;
      p.set(Math.cos(f) * Math.cos(b) * 0.6, Math.sin(f) * Math.cos(b) * 0.71, Math.sin(b) * 0.71);
    }, { uv: (u, v) => [u * 1.4, v * 0.7] }));
  }
}

function buildDome(rig) {
  rig.node('dome', 'body', 0, DOME_Y, 0);
  rig.node('heart', 'dome');
  rig.detail('heart', 'energyOrange', tileUV(lathe(ellipseProfile(DOME_R - 0.42, DOME_H - 0.42, 18), 56, { smooth: true }), 6, 3));
  const half = (Math.PI / GORES) * 0.955;
  for (let i = 0; i < GORES; i++) {
    const segment = `gore${i}`;
    rig.node(segment, 'dome');
    rig.nodes[segment].rotation.y = -((i + 0.5) / GORES) * TAU;
    rig.add(segment, i % 2 ? 'machineMustard' : 'domeOrange', domeSegment(half, 0.34));
    const rib = [];
    for (let k = 0; k <= 10; k++) {
      const f = lerp(0.08, 1.36, k / 10);
      rib.push([Math.cos(f) * (DOME_R + 0.18), Math.sin(f) * (DOME_H + 0.18), 0]);
    }
    rig.detail(segment, 'brass', taperTube(rib, [0.11, 0.06], 8));
    for (const f of [0.3, 0.62, 0.94]) {
      for (const side of [-1, 1]) {
        const a = side * half * 0.78;
        const r = Math.cos(f) * (DOME_R + 0.17);
        rig.detail(segment, 'brass', superEllipsoid(0.07, 0.07, 0.07, 1, 1, 8), { p: [Math.cos(a) * r, Math.sin(f) * (DOME_H + 0.17), Math.sin(a) * r] });
      }
    }
  }

  // On top of everything: head office
  rig.node('crown', 'dome', 0, DOME_H - 0.12, 0);
  rig.add('crown', 'machineViolet', tileUV(lathe([[1.25, -0.3], [1.35, 0], [1.2, 0.3], [0.95, 0.42], [0.9, 0.95]], 44, { smooth: 45 }), 6, 1.4));
  rig.add('crown', 'brass', tileUV(lathe([[0.9, 0.9], [1.3, 0.94], [1.36, 1.04], [1.28, 1.12], [0.85, 1.14]], 44), 6, 0.3));
  rig.detail('crown', 'windows', tileUV(lathe([[0.86, 1.1], [0.84, 1.5]], 40, { smooth: true }), 2, 0.125));
  rig.add('crown', 'domeMustard', tileUV(lathe(ellipseProfile(0.95, 0.6, 12), 40, { smooth: true }), 3, 1), { p: [0, 1.48, 0] });
  rig.detail('crown', 'steelDark', taperTube([[0, 2, 0], [0, 3, 0]], [0.06, 0.03], 8, { linear: true }));
  rig.detail('crown', 'warning', superEllipsoid(0.12, 0.12, 0.12, 1, 1, 14), { p: [0, 3.05, 0] });

  for (const [i, side] of [[0, -1], [1, 1]]) {
    const a = side * 0.92;
    const base = `turret${i}`;
    rig.node(base, 'body', Math.cos(a) * 5.15, 2.42, Math.sin(a) * 5.15);
    rig.add(base, 'machineViolet', lathe([[0.62, 0], [0.62, 0.14], [0.5, 0.24], [0.46, 0.42]], 30));
    rig.add(base, 'machineMustard', tileUV(lathe(ellipseProfile(0.6, 0.5, 10), 32, { smooth: true }), 2, 0.6), { p: [0, 0.38, 0] });
    for (const z of [-0.2, 0.2]) {
      rig.add(base, 'steelDark', lathe([[0.1, 0.2], [0.1, 1.15], [0.15, 1.18], [0.15, 1.4], [0.1, 1.42], [0.08, 1.2], [0, 1.2]], 18), { p: [0, 0.58, z], r: [0, 0, -HALF_PI + 0.24] });
    }
    rig.node(`muzzle${i}`, base, 1.42, 0.94, 0);
  }
}

// Legs like the stairs of the citadel, turned outwards.
function buildLegs(rig) {
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i / 4) * TAU;
    const hip = `hip${i}`;
    const knee = `knee${i}`;
    const ankle = `ankle${i}`;
    rig.node(hip, 'body', Math.cos(a) * LEG.hipR, LEG.hipY, Math.sin(a) * LEG.hipR);
    rig.node(knee, hip, 0, -LEG.a, 0);
    rig.node(ankle, knee, 0, -LEG.b, 0);

    rig.add(hip, 'brass', tileUV(superEllipsoid(0.98, 0.98, 0.98, 1, 1, 30), 4, 2));
    for (let k = 0; k < 5; k++) {
      const w = lerp(1.7, 1.02, k / 4);
      rig.add(hip, 'machineViolet', projectUV(bevelBox(w, 0.58, w * 0.92, 0.08, 2), 2.4), { p: [0.16 - k * 0.045, -0.62 - k * 0.53, 0] });
      rig.detail(hip, 'lampWarm', bevelBox(0.05, 0.07, w * 0.6, 0.02, 1), { p: [0.16 - k * 0.045 + w / 2, -0.52 - k * 0.53, 0] });
    }
    rig.detail(hip, 'chrome', taperTube([[-0.62, -0.5, 0], [-0.5, -2.9, 0]], 0.12, 12, { linear: true }));

    rig.add(knee, 'machineMustard', tileUV(superEllipsoid(0.82, 0.82, 0.86, 0.9, 0.9, 32), 3, 1.5));
    rig.detail(knee, 'brass', lathe([[0.5, -0.05], [0.55, 0.04], [0.44, 0.14], [0, 0.18]], 28, { smooth: 45 }), { p: [0.72, 0.05, 0], r: ALONG_X });
    for (let k = 0; k < 5; k++) {
      const w = lerp(0.95, 1.75, k / 4);
      rig.add(knee, k === 4 ? 'machineMustard' : 'machineViolet', projectUV(bevelBox(w, 0.56, w * 0.92, 0.08, 2), 2.4), { p: [0.02 + k * 0.05, -0.8 - k * 0.52, 0] });
    }
    rig.detail(knee, 'steelDark', loft([
      { y: -3.5, rx: 0.5, rz: 0.5 }, { y: -3.1, rx: 0.62, rz: 0.62 }, { y: -2.8, rx: 0.5, rz: 0.5 },
    ], 28, { steps: 3 }));

    rig.add(ankle, 'domeMustard', tileUV(lathe([
      [1.5, -0.95], [1.58, -0.82], [1.5, -0.6], [1.15, -0.25], [0.6, 0], [0, 0.08],
    ], 44, { smooth: true }), 4, 1));
    rig.add(ankle, 'hazard', tileUV(lathe([[1.48, -0.95], [1.66, -0.93], [1.68, -0.72], [1.55, -0.66]], 44), 14, 0.4));
  }
}

function buildArm(rig, name, side) {
  const shoulder = `${name}Shoulder`;
  const elbow = `${name}Elbow`;
  const rod = `${name}Rod`;
  const wrist = `${name}Wrist`;
  rig.node(shoulder, 'body', 1.2, 1.1, side * 5.25);
  rig.node(elbow, shoulder, 0, -ARM.a, 0);
  rig.node(rod, elbow);
  rig.node(wrist, elbow, 0, -ARM.b, 0);

  rig.add(shoulder, 'machineMustard', tileUV(superEllipsoid(1.12, 1.12, 1.12, 0.95, 0.95, 36), 4, 2));
  rig.detail(shoulder, 'brass', hoop(1.1, 0.09, { seg: 48, radial: 8 }));
  rig.add(shoulder, 'machineViolet', projectUV(loft([
    { y: -5.2, rx: 0.42, rz: 0.42, pow: 4 }, { y: -2.6, rx: 0.6, rz: 0.56, pow: 4 }, { y: -0.6, rx: 0.7, rz: 0.66, pow: 4 },
  ], 32, { steps: 5 }), 2.4));
  // Crane lattice on the outside of the beam
  for (let i = 0; i < 5; i++) {
    const y = -1.1 - i * 0.8;
    for (const z of [-0.62, 0.62]) {
      rig.detail(shoulder, 'brass', taperTube([[-0.42, y, z], [0.42, y - 0.7, z]], 0.05, 6, { linear: true }));
      rig.detail(shoulder, 'brass', taperTube([[0.42, y, z], [-0.42, y - 0.7, z]], 0.05, 6, { linear: true }));
    }
  }
  rig.detail(shoulder, 'chrome', taperTube([[0.82, -0.7, 0], [0.6, -4.9, 0]], 0.13, 12, { linear: true }));
  rig.detail(shoulder, 'rubber', taperTube([[-0.7, -0.6, 0.2], [-1.25, -2.6, 0.3], [-0.8, -4.2, 0.2], [-0.4, -5.2, 0.1]], 0.1, 8));

  rig.add(elbow, 'brass', tileUV(superEllipsoid(0.74, 0.74, 0.74, 1, 1, 28), 3, 1.5));
  rig.add(elbow, 'machineMustard', projectUV(loft([
    { y: -5, rx: 0.5, rz: 0.5, pow: 3.4 }, { y: -4.7, rx: 0.56, rz: 0.56, pow: 3.4 }, { y: -2.4, rx: 0.5, rz: 0.5, pow: 3.4 }, { y: -0.4, rx: 0.44, rz: 0.44, pow: 3 },
  ], 30, { steps: 4 }), 2.4));
  for (const y of [-1.4, -3, -4.55]) {
    rig.detail(elbow, 'steelDark', lathe([[0.5, -0.12], [0.64, -0.1], [0.64, 0.1], [0.5, 0.12]], 30), { p: [0, y, 0] });
  }
  // Telescopic part: hidden in the forearm until he really wants something
  rig.add(rod, 'chrome', taperTube([[0, -0.2, 0], [0, -ARM.b, 0]], 0.28, 22, { linear: true }));
  for (let i = 0; i < 4; i++) rig.detail(rod, 'steelDark', hoop(0.29, 0.03, { y: -1.2 - i * 1.1, seg: 26, radial: 6 }));
  rig.add(wrist, 'steelDark', tileUV(superEllipsoid(0.5, 0.42, 0.5, 0.9, 1, 26), 2, 1));
}

function buildStamp(rig) {
  const w = 'stampWrist';
  rig.add(w, 'wood', tileUV(lathe([
    [0.34, -1.5], [0.3, -1.2], [0.24, -0.9], [0.3, -0.6], [0.46, -0.3], [0.4, -0.05], [0, 0.1],
  ], 32, { smooth: true }), 2, 1));
  rig.detail(w, 'brass', lathe([[0.62, -1.7], [0.62, -1.56], [0.36, -1.44]], 32));
  rig.add(w, 'wood', projectUV(bevelBox(2.1, 0.66, 2.9, 0.1, 3), 1.8), { p: [0, -2, 0] });
  rig.detail(w, 'brass', projectUV(bevelBox(2.18, 0.12, 2.98, 0.04, 2), 1.5), { p: [0, -2.32, 0] });
  rig.add(w, 'rubber', projectUV(bevelBox(2, 0.26, 2.8, 0.06, 2), 1), { p: [0, -2.5, 0] });
  rig.add(w, 'machineRed', projectUV(bevelBox(1.9, 0.12, 2.7, 0.03, 2), 1), { p: [0, -2.69, 0] });
  const print = rig.print('DUE IN FULL', { w: 640, h: 144, bg: '#fff3d8', fg: '#d11f2d', border: true, wear: 0.3 });
  for (const side of [1, -1]) {
    rig.detail(w, print, new THREE.PlaneGeometry(2.4, 0.52), { p: [side * 1.056, -1.98, 0], r: [0, side * HALF_PI, 0] });
  }
  const short = rig.print('DUE', { w: 256, h: 96, bg: '#fff3d8', fg: '#d11f2d', border: true, wear: 0.3 });
  for (const side of [1, -1]) {
    rig.detail(w, short, new THREE.PlaneGeometry(1.4, 0.5), { p: [0, -1.98, side * 1.456], r: [0, side > 0 ? 0 : Math.PI, 0] });
  }
  rig.node('stampTip', w, 0, -ARM.stamp, 0);
}

function buildClaw(rig) {
  const w = 'clawWrist';
  rig.add(w, 'machineViolet', tileUV(lathe([[0.4, -0.95], [0.78, -0.82], [0.86, -0.55], [0.7, -0.25], [0.4, -0.1]], 34, { smooth: true }), 3, 1));
  rig.detail(w, 'hazard', tileUV(lathe([[0.82, -0.66], [0.9, -0.62], [0.9, -0.46], [0.8, -0.42]], 34), 10, 0.3));
  rig.detail(w, 'energyOrange', lathe([[0, -1.06], [0.3, -1], [0.42, -0.92]], 24, { smooth: true }));
  for (let i = 0; i < 3; i++) {
    const turn = `clawTurn${i}`;
    const finger = `finger${i}`;
    rig.node(turn, w, 0, -0.72, 0);
    rig.nodes[turn].rotation.y = (i / 3) * TAU;
    rig.node(finger, turn, 0.62, 0, 0);
    rig.detail(finger, 'brass', superEllipsoid(0.26, 0.26, 0.3, 1, 1, 18));
    rig.add(finger, 'machineMustard', taperTube([[0, 0, 0], [0.62, -0.42, 0], [0.62, -1.06, 0], [0.06, -1.6, 0]], [0.24, 0.12], 16));
    rig.add(finger, 'steel', lathe([[0.15, 0], [0.1, 0.22], [0, 0.46]], 14), { p: [0.14, -1.52, 0], r: [0, 0, 2.35] });
    rig.detail(finger, 'steelDark', taperTube([[0.1, 0.16, 0], [0.46, -0.2, 0], [0.76, -0.62, 0]], 0.07, 8));
  }
  rig.node('clawTip', w, 0, -ARM.claw, 0);
}

// ================================================================ model
export class BossModel {
  constructor(mats, textures) {
    this.mats = mats;
    this.textures = textures || mats.textures;
    this.onStep = null;

    this._canvas = document.createElement('canvas');
    this._canvas.width = 640;
    this._canvas.height = 180;
    this._screen = new THREE.CanvasTexture(this._canvas);
    this._screen.colorSpace = THREE.SRGBColorSpace;
    this._screen.anisotropy = 4;
    this._display = new THREE.MeshBasicMaterial({ map: this._screen, toneMapped: false, fog: false });
    this._display.color.setScalar(1.7);
    this._text = null;

    const rig = new Rig(mats, this.textures);
    buildBody(rig);
    buildFace(rig, this._display);
    buildDome(rig);
    buildLegs(rig);
    buildArm(rig, 'stamp', -1);
    buildArm(rig, 'claw', 1);
    buildStamp(rig);
    buildClaw(rig);
    this.root = rig.finish();
    this.root.name = 'balloonPayment';
    const n = rig.nodes;
    this._nodes = n;

    const arm = (name) => ({
      shoulder: n[`${name}Shoulder`], elbow: n[`${name}Elbow`], wrist: n[`${name}Wrist`], rod: n[`${name}Rod`], tip: n[`${name}Tip`],
    });
    this.joints = {
      body: n.body,
      dome: n.dome,
      face: n.face,
      core: n.core,
      legs: [0, 1, 2, 3].map((i) => ({ hip: n[`hip${i}`], knee: n[`knee${i}`], ankle: n[`ankle${i}`] })),
      armStamp: arm('stamp'),
      armClaw: arm('claw'),
      turrets: [0, 1].map((i) => ({ base: n[`turret${i}`], muzzle: n[`muzzle${i}`] })),
    };

    const anchor = (parent, x, y, z) => {
      const point = new THREE.Object3D();
      point.position.set(x, y, z);
      parent.add(point);
      return point;
    };
    this.weakPoints = {
      core: n.core,
      face: anchor(n.face, FACE.x, FACE.y, 0),
      dome: anchor(n.dome, DOME_R * 0.72, DOME_H * 0.62, 0),
      armStamp: anchor(n.stampWrist, 0, -1.9, 0),
      armClaw: anchor(n.clawWrist, 0, -0.8, 0),
    };

    this._materials = claimMaterials(this.root, mats);
    this._flashes = this._materials
      .map((material) => material.userData.uniforms && material.userData.uniforms.uFlash)
      .filter(Boolean);
    this._heat = this._materials.filter((material) => material.emissive && !material.emissiveMap);
    this._cold = this._heat.map((material) => material.emissive.clone());

    this._feet = [0, 1, 2, 3].map((i) => {
      const a = Math.PI / 4 + (i / 4) * TAU;
      return {
        home: new THREE.Vector3(Math.cos(a) * LEG.footR, 0, Math.sin(a) * LEG.footR),
        out: new THREE.Vector3(Math.cos(a), 0.75, Math.sin(a)),
        at: new THREE.Vector3(),
        from: new THREE.Vector3(),
        k: 1,
        planted: false,
      };
    });
    this._hands = { stamp: REST_STAMP.clone(), claw: REST_CLAW.clone() };
    this._v = new THREE.Vector3();
    this._w = new THREE.Vector3();
    this._pole = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._inverse = new THREE.Quaternion();
    this._glow = new THREE.Color('#ff4a10');

    this._listPieces();
    this.reset();
  }

  // ---------------------------------------------------------------- settings
  setInflation(amount) {
    this.inflation = clamp(amount, 0, 1);
    this._inflate(0);
  }

  // 0 = as delivered, 1 = past repair
  setDamage(amount) {
    this.damage = clamp(amount, 0, 1);
    for (let i = 0; i < 6; i++) this._nodes[`wound${i}`].visible = this.damage > 0.1 + i * 0.14;
    const heat = smoothstep(0.45, 1, this.damage) * 0.16;
    this._heat.forEach((material, i) => {
      material.emissive.copy(this._cold[i]).lerp(this._glow, heat);
    });
  }

  setDisplay(text) {
    const wanted = String(text);
    if (wanted === this._text) return;
    this._text = wanted;
    const { width, height } = this._canvas;
    const g = this._canvas.getContext('2d');
    g.fillStyle = '#1a0a16';
    g.fillRect(0, 0, width, height);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    let size = 132;
    do {
      g.font = `900 ${size}px "Courier New", Consolas, monospace`;
      size -= 6;
    } while (size > 30 && g.measureText(wanted).width > width - 44);
    g.shadowColor = '#ff6a1c';
    g.shadowBlur = 26;
    g.fillStyle = '#ffb040';
    g.fillText(wanted, width / 2, height / 2 + 6);
    g.shadowBlur = 0;
    g.fillStyle = 'rgba(16, 4, 16, 0.34)';
    for (let y = 0; y < height; y += 6) g.fillRect(0, y, width, 2);
    this._screen.needsUpdate = true;
  }

  setFlash(amount) {
    const value = clamp(amount, 0, 1);
    for (const uniform of this._flashes) uniform.value = value;
  }

  // 0 = locked, 1 = wide open
  openFace(amount) {
    this.opening = clamp(amount, 0, 1);
    const { door, wheel } = this._nodes;
    // First the wheel, then the door
    wheel.rotation.x = smoothstep(0, 0.35, this.opening) * 5;
    door.rotation.y = -2.05 * smoothstep(0.25, 1, this.opening);
  }

  // ---------------------------------------------------------------- frame
  pose(state = {}, dt = 0, time = 0) {
    if (this._broken) return;
    const now = (typeof time === 'number' ? time : time.now) % 3600;
    const mode = state.mode || 'idle';
    const n = this._nodes;
    const root = this.root;
    root.updateWorldMatrix(true, false);

    const stagger = mode === 'stagger' ? 1 : 0;
    const suction = mode === 'suction' ? 1 : 0;
    this._stagger = damp(this._stagger, stagger, 6, dt);
    this._crouch = damp(this._crouch, (state.crouch || 0) + 0.9 * stagger + 0.5 * suction + (mode === 'stamp' ? 0.35 : 0), 7, dt);
    this._pitch = damp(this._pitch, -0.05 * suction - 0.14 * stagger - (mode === 'volley' ? -0.05 : 0), 5, dt);

    const tremble = (state.tremble ?? (mode === 'inflate' ? 0.05 : suction ? 0.025 : 0)) + 0.03 * this._stagger;
    const body = n.body;
    body.position.set(
      0.16 * Math.sin(now * 0.7) + tremble * Math.sin(now * 61),
      BODY_Y + 0.14 * Math.sin(now * 1.4) - this._crouch + tremble * Math.sin(now * 73),
      0.24 * Math.sin(now * 0.53) + tremble * Math.sin(now * 67),
    );
    body.rotation.set(0.022 * Math.sin(now * 0.53 + 0.6) + 0.05 * this._stagger * Math.sin(now * 3), 0.03 * Math.sin(now * 0.41), this._pitch + 0.012 * Math.sin(now * 1.4));
    this._inverse.copy(body.quaternion).invert();

    this._inflate(now);
    this._walk(dt, mode === 'rise');
    this._reach('stamp', state.stamp, REST_STAMP, state.stampSpeed ?? 7, ARM.stamp, -1, dt, now);
    this._reach('claw', state.claw, REST_CLAW, state.clawSpeed ?? 7, ARM.claw, 1, dt, now);

    this._grip = damp(this._grip, state.grip ?? 0.25 + 0.12 * Math.sin(now * 1.9), 12, dt);
    for (let i = 0; i < 3; i++) n[`finger${i}`].rotation.z = lerp(0.62, -0.3, this._grip);

    n.core.rotation.x = now * (1.2 + 3 * suction);
    n.core.scale.setScalar(1 + 0.05 * Math.sin(now * 8) + 0.07 * suction * Math.sin(now * 23));
    this._stare(state.look, mode, dt, now);
  }

  _inflate(now) {
    const k = this.inflation;
    const n = this._nodes;
    const throb = k * 0.05 * Math.sin(now * (3 + 9 * k));
    const swell = k + throb;
    n.heart.scale.set(1 + 0.3 * swell, 1 + 0.2 * swell, 1 + 0.3 * swell);
    for (let i = 0; i < GORES; i++) {
      const segment = n[`gore${i}`];
      const a = ((i + 0.5) / GORES) * TAU;
      // Some plates are looser than others, the more so the worse he is doing
      const loose = this.damage > 0.45 && i % 5 === 1 ? (this.damage - 0.45) * 1.1 : 0;
      const out = 0.04 + 1.15 * swell + loose * 0.5;
      segment.position.set(Math.cos(a) * out, 0.35 * swell - loose * 0.5, Math.sin(a) * out);
      const size = 1 + 0.14 * swell;
      segment.scale.set(size, size, size);
      segment.rotation.set(0, -a, -loose * 0.16 + 0.004 * k * Math.sin(now * 31 + i * 2));
    }
    n.crown.position.y = DOME_H - 0.12 + 1.35 * swell;
    n.crown.rotation.y = now * 0.25;
  }

  // ---------------------------------------------------------------- feet
  _walk(dt, tucked) {
    const root = this.root;
    const body = this._nodes.body;
    const feet = this._feet;
    feet.forEach((foot, i) => {
      const home = root.localToWorld(this._v.copy(foot.home));
      if (tucked || !foot.planted) {
        foot.at.copy(home);
        foot.k = 1;
        foot.planted = !tucked;
      } else if (foot.k < 1) {
        foot.k = Math.min(1, foot.k + dt / 0.5);
        const k = foot.k * foot.k * (3 - 2 * foot.k);
        foot.at.lerpVectors(foot.from, home, k);
        foot.at.y += Math.sin(Math.PI * foot.k) * 1.15;
        if (foot.k >= 1 && this.onStep) this.onStep(foot.at);
      } else if (foot.at.distanceTo(home) > 1.2) {
        // Opposite corners go together; the other two hold him up meanwhile
        const free = feet.every((other, j) => other.k >= 1 || j % 2 === i % 2);
        if (free) {
          foot.from.copy(foot.at);
          foot.k = 0;
        }
      }
      const leg = this.joints.legs[i];
      const target = root.worldToLocal(this._v.copy(foot.at));
      target.y += LEG.ankle;
      target.sub(body.position).applyQuaternion(this._inverse);
      const pole = this._pole.copy(foot.out).applyQuaternion(this._inverse);
      plantLeg(leg.hip, leg.knee, leg.ankle, target, pole, LEG.a, LEG.b, body.quaternion);
    });
  }

  // ---------------------------------------------------------------- hands
  _reach(name, wanted, rest, speed, length, side, dt, now) {
    const n = this._nodes;
    const at = this._hands[name];
    const goal = this._v;
    if (wanted) this.root.worldToLocal(goal.copy(wanted));
    else {
      goal.copy(rest);
      goal.x += 0.4 * Math.sin(now * 0.9 + side);
      goal.y += 0.45 * Math.sin(now * 1.25 + side * 2) - this._stagger * 2.2;
      goal.z += 0.35 * Math.sin(now * 0.7 + side);
    }
    const k = 1 - Math.exp(-speed * dt);
    at.lerp(goal, k);

    // The tool points down, so the wrist is right above its tip.
    const target = this._w.copy(at);
    target.y += length;
    target.sub(n.body.position).applyQuaternion(this._inverse);

    const shoulder = n[`${name}Shoulder`];
    const elbow = n[`${name}Elbow`];
    const wrist = n[`${name}Wrist`];
    const distance = target.distanceTo(shoulder.position);
    const extra = clamp(distance - (ARM.a + ARM.b) * 0.95, 0, ARM.extend);
    const pole = this._pole.set(0.1, 1, side * 0.75).applyQuaternion(this._inverse);
    solveTwoBone(shoulder, elbow, target, pole, ARM.a, ARM.b + extra, 1);
    wrist.position.y = -(ARM.b + extra);
    n[`${name}Rod`].position.y = -extra;
    this._q.copy(n.body.quaternion).multiply(shoulder.quaternion).multiply(elbow.quaternion).invert();
    wrist.quaternion.copy(this._q);
  }

  // ---------------------------------------------------------------- eyes and turrets
  _stare(look, mode, dt, now) {
    const n = this._nodes;
    const at = this._look;
    if (look) {
      this.root.worldToLocal(at.copy(look));
      at.sub(n.body.position).applyQuaternion(this._inverse);
    } else {
      at.set(14, -3 + Math.sin(now * 0.6), 5 * Math.sin(now * 0.37));
    }
    for (const [letter, side] of [['L', -1], ['R', 1]]) {
      const eye = n[`eye${letter}`];
      const ball = n[`ball${letter}`];
      const dx = Math.max(1, at.x - eye.position.x);
      const dy = at.y - eye.position.y;
      const dz = at.z - eye.position.z;
      const yaw = clamp(-Math.atan2(dz, dx) - eye.rotation.y, -0.55, 0.55);
      const pitch = clamp(Math.atan2(dy, Math.hypot(dx, dz)), -0.5, 0.4);
      ball.rotation.set(0, damp(ball.rotation.y, yaw, 9, dt), damp(ball.rotation.z, pitch, 9, dt));
      // Larger angle = further open
      let open = 0.42;
      if (mode === 'suction' || mode === 'inflate') open = 0.85;
      else if (mode === 'stagger') open = 0.02 + 0.12 * Math.sin(now * 17 + side);
      else if (mode === 'rise') open = 0.2;
      else if (mode === 'stamp' || mode === 'claw') open = 0.26;
      const blink = (now + 0.02 * side) % 4.3 < 0.13 ? 1 : 0;
      this._lids[letter] = damp(this._lids[letter], blink ? -0.55 : open, blink ? 40 : 12, dt);
      n[`lid${letter}`].rotation.set(side * 0.16, 0, this._lids[letter]);
    }
    for (const { base } of this.joints.turrets) {
      const yaw = -Math.atan2(at.z - base.position.z, at.x - base.position.x);
      base.rotation.y = damp(base.rotation.y, clamp(yaw, -1.6, 1.6), 5, dt);
    }
  }

  // ---------------------------------------------------------------- the end of the contract
  _listPieces() {
    const n = this._nodes;
    const rng = new Rng(1741);
    this._pieces = [];
    const piece = (node, start, velocity, spin) => {
      this._pieces.push({
        node, start, velocity: new THREE.Vector3(...velocity), spin: new THREE.Vector3(...spin),
        position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), scale: new THREE.Vector3(),
      });
    };
    piece(n.door, 0, [11, 5, 5], [1.2, 3.4, 2]);
    piece(n.clawShoulder, 0.1, [4, 6, 8], [1.6, 0.4, -1.1]);
    piece(n.stampShoulder, 0.16, [5, 7, -8], [-1.5, 0.5, -1.3]);
    for (let i = 0; i < GORES; i++) {
      const a = ((i + 0.5) / GORES) * TAU;
      const force = rng.range(7, 12);
      piece(n[`gore${i}`], 0.3 + (i % 4) * 0.025, [Math.cos(a) * force, rng.range(8, 15), Math.sin(a) * force], [rng.range(-2, 2), rng.range(-1, 1), rng.range(-2.4, -0.8)]);
    }
    piece(n.crown, 0.3, [1.5, 23, 1], [0.8, 3, 1.1]);
    piece(n.turret0, 0.34, [6, 12, -6], [2, 2, 3]);
    piece(n.turret1, 0.36, [6, 13, 6], [-2, 2, 3]);
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i / 4) * TAU;
      piece(n[`hip${i}`], 0.42 + i * 0.03, [Math.cos(a) * 5, 2.5, Math.sin(a) * 5], [Math.sin(a) * 1.1, 0.2, -Math.cos(a) * 1.1]);
    }
    piece(n.face, 0.5, [6, 4, 0], [0.4, 0.3, -1.3]);
  }

  breakApart(progress) {
    const p = clamp(progress, 0, 1);
    if (p <= 0 && !this._broken) return;
    const n = this._nodes;
    if (!this._broken) {
      this._broken = true;
      for (const piece of this._pieces) {
        piece.position.copy(piece.node.position);
        piece.quaternion.copy(piece.node.quaternion);
        piece.scale.copy(piece.node.scale);
      }
      this._bodyY = n.body.position.y;
      this._bodyTilt = n.body.rotation.z;
    }
    for (const piece of this._pieces) {
      const t = clamp((p - piece.start) / (1 - piece.start), 0, 1);
      const seconds = t * FALL_SECONDS * (1 - piece.start);
      const { node, velocity, spin } = piece;
      node.position.copy(piece.position).addScaledVector(velocity, seconds);
      node.position.y -= 0.5 * 11 * seconds * seconds;
      const turn = spin.length() * seconds;
      if (turn > 0) {
        this._v.copy(spin).normalize();
        node.quaternion.copy(piece.quaternion).premultiply(this._q.setFromAxisAngle(this._v, turn));
      }
      node.scale.copy(piece.scale).multiplyScalar(1 - 0.75 * smoothstep(0.7, 1, t));
      node.visible = t < 1;
    }
    // What is left swells once more, then goes through the floor it came out of.
    const burst = smoothstep(0.2, 0.4, p);
    const gone = smoothstep(0.42, 0.9, p);
    n.heart.scale.setScalar(Math.max(0.001, lerp(1.2, 1.75, burst) * (1 - smoothstep(0.4, 0.58, p))));
    n.heart.visible = p < 0.58;
    n.body.position.y = this._bodyY - 1.2 * burst - 10 * gone * gone;
    n.body.rotation.x = 0.2 * burst * Math.sin(p * 19);
    n.body.rotation.z = this._bodyTilt - 0.5 * gone;
    n.body.visible = p < 0.97;
  }

  reset() {
    const n = this._nodes;
    if (this._broken) {
      for (const piece of this._pieces) {
        piece.node.position.copy(piece.position);
        piece.node.quaternion.copy(piece.quaternion);
        piece.node.scale.copy(piece.scale);
        piece.node.visible = true;
      }
    }
    this._broken = false;
    n.body.visible = true;
    n.heart.visible = true;
    this.inflation = 0;
    this.damage = 0;
    this._crouch = 0;
    this._pitch = 0;
    this._stagger = 0;
    this._grip = 0.25;
    this._lids = { L: 0.2, R: 0.2 };
    this._hands.stamp.copy(REST_STAMP);
    this._hands.claw.copy(REST_CLAW);
    for (const foot of this._feet) {
      foot.planted = false;
      foot.k = 1;
    }
    this.setFlash(0);
    this.setDamage(0);
    this.setInflation(0);
    this.openFace(0);
    this.setDisplay('PAY NOW');
    this.pose({ mode: 'rise' }, 0, 0);
  }

  dispose() {
    this.root.removeFromParent();
    this.root.traverse((item) => {
      if (item.isMesh) item.geometry.dispose();
    });
    for (const material of this._materials) material.dispose();
    this._display.dispose();
    this._screen.dispose();
  }
}