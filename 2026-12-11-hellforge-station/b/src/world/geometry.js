// ============================================================================
// src/world/geometry.js
// Level-construction helpers shared by every room builder.
//  - buildRoom(spec, mats, physics, opts): floor / ceiling / four walls from a
//    LEVEL room spec (bounds + material names), with world-scaled UV tiling,
//    per-segment colliders pushed into the physics world, and rectangular
//    openings (doors, breakaway holes) cut into any wall side. Walls are
//    tagged climbable so imps can scale them.
//  - pipe(spec, mats): steam pipe runs with flanges, a valve wheel and steam
//    nozzle points for the ambient steam emitters.
//  - panelWall(mats, width, height, opts): glowing trim layer (light strips
//    in dark channels + ribs) applied just proud of a shell wall.
//  - catwalk(mats, physics, spec): spline walkway segments with grating
//    floor, railings, posts and colliders per segment.
//  - boneSpire / chain: breach-chamber set dressing built from geometry.
// All randomness is seeded so the base looks identical on every load.
// ============================================================================

import * as THREE from 'three';
import { makeRng, randRange, TAU } from '../core/loop.js';

// --------------------------------------------------------------- helpers --
/** Multiply a geometry's UVs so texture tiling follows world size. */
function tileUV(geo, sx, sy) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * sx, uv.getY(i) * sy);
  }
  uv.needsUpdate = true;
  return geo;
}

function boxUV(geo, w, h, d, tile) {
  // Box faces get a uniform tiling based on the two largest dimensions —
  // good enough for architecture-scale boxes and saves per-face surgery.
  const a = Math.max(w, d) / tile;
  const b = Math.max(h, Math.min(w, d)) / tile;
  return tileUV(geo, a, b);
}

/** Shadow-friendly mesh helper. */
function mesh(geo, mat, cast = true, receive = true) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

// ------------------------------------------------------------ buildRoom --
/**
 * Build a room shell from a LEVEL descriptor:
 *   spec: { name?, bounds: { min:[3], max:[3] }, floor, walls, ceiling }
 *   opts: { openings: { north|south|east|west: [{ center, width, height }] },
 *           uvTile (metres per texture tile, default 3), skipCeiling }
 * Opening `center` is the along-wall coordinate (x for north/south, z for
 * east/west), `height` rises from the floor. Returns the THREE.Group.
 */
export function buildRoom(spec, mats, physics, opts = {}) {
  const group = new THREE.Group();
  group.name = (spec.name ?? 'room') + '_shell';

  const [x0, y0, z0] = spec.bounds.min;
  const [x1, y1, z1] = spec.bounds.max;
  const w = x1 - x0;
  const d = z1 - z0;
  const h = y1 - y0;
  const uv = opts.uvTile ?? 3;
  const wallMat = mats.get(spec.walls ?? spec.wall ?? 'panelWall');
  const openings = opts.openings ?? {};

  // ---------------------------------------------------------------- floor --
  const floorGeo = tileUV(new THREE.PlaneGeometry(w, d), w / uv, d / uv);
  const floor = mesh(floorGeo, mats.get(spec.floor ?? 'metal'), false, true);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set((x0 + x1) / 2, y0, (z0 + z1) / 2);
  group.add(floor);
  physics.addBox([x0, y0 - 1, z0], [x1, y0, z1], 'floor', { climbable: false });

  // -------------------------------------------------------------- ceiling --
  if (spec.ceiling && !opts.skipCeiling) {
    const cg = tileUV(new THREE.PlaneGeometry(w, d), w / uv, d / uv);
    const ceil = mesh(cg, mats.get(spec.ceiling), false, true);
    ceil.rotation.x = Math.PI / 2;    // faces down into the room
    ceil.position.set((x0 + x1) / 2, y1, (z0 + z1) / 2);
    group.add(ceil);
    physics.addBox([x0, y1, z0], [x1, y1 + 0.5, z1], 'ceiling', { climbable: false });
  }

  // ----------------------------------------------------------------- walls --
  // One side: emits solid segments between/around the openings plus a header
  // band above each opening, with matching colliders (thickness outward).
  const T = 0.5;
  const buildSide = (side, ops) => {
    const horiz = side === 'north' || side === 'south';
    const a0 = horiz ? x0 : z0;
    const a1 = horiz ? x1 : z1;
    const sorted = (ops ?? []).slice().sort((p, q) => p.center - q.center);

    const emitSeg = (s0, s1, vy0, vy1) => {
      const len = s1 - s0;
      const hh = vy1 - vy0;
      if (len < 0.02 || hh < 0.02) return;
      const g = tileUV(new THREE.PlaneGeometry(len, hh), len / uv, hh / uv);
      const m = mesh(g, wallMat, false, true);
      const midA = (s0 + s1) / 2;
      const midY = (vy0 + vy1) / 2;
      if (side === 'south') {         // at z0, faces +z
        m.position.set(midA, midY, z0);
      } else if (side === 'north') {  // at z1, faces -z
        m.rotation.y = Math.PI;
        m.position.set(midA, midY, z1);
      } else if (side === 'west') {   // at x0, faces +x
        m.rotation.y = Math.PI / 2;
        m.position.set(x0, midY, midA);
      } else {                        // east: at x1, faces -x
        m.rotation.y = -Math.PI / 2;
        m.position.set(x1, midY, midA);
      }
      group.add(m);

      // Matching collider slab just outside the wall plane.
      if (side === 'south') {
        physics.addBox([s0, vy0, z0 - T], [s1, vy1, z0], 'wall');
      } else if (side === 'north') {
        physics.addBox([s0, vy0, z1], [s1, vy1, z1 + T], 'wall');
      } else if (side === 'west') {
        physics.addBox([x0 - T, vy0, s0], [x0, vy1, s1], 'wall');
      } else {
        physics.addBox([x1, vy0, s0], [x1 + T, vy1, s1], 'wall');
      }
    };

    let cursor = a0;
    for (const op of sorted) {
      const o0 = Math.max(a0, op.center - op.width / 2);
      const o1 = Math.min(a1, op.center + op.width / 2);
      emitSeg(cursor, o0, y0, y1);                       // solid beside
      emitSeg(o0, o1, y0 + op.height, y1);               // header above
      cursor = Math.max(cursor, o1);
    }
    emitSeg(cursor, a1, y0, y1);
  };

  buildSide('south', openings.south);
  buildSide('north', openings.north);
  buildSide('west', openings.west);
  buildSide('east', openings.east);

  group.userData.bounds = spec.bounds;
  return group;
}

// ------------------------------------------------------------------- pipe --
/**
 * Steam pipe run. spec: { axis: 'z'|'x'|'y', x, y, from, to, r, steamAt? } —
 * for axis 'z' the pipe runs along z at lateral position x; for axis 'x' the
 * runs go along x at lateral z given by `x`. Returns { group, steamPoints }
 * where steamPoints are the nozzle mouth positions for the steam emitters.
 */
export function pipe(spec, mats) {
  const group = new THREE.Group();
  const { axis, x, y, from, to } = spec;
  const r = spec.r ?? 0.14;
  const len = to - from;
  const pipeMat = mats.get('pipe');
  const rustMat = mats.get('rust');

  const place = (m, along, lateralOffset = 0) => {
    if (axis === 'z') {
      m.rotation.x = Math.PI / 2;
      m.position.set(x + lateralOffset, y, along);
    } else if (axis === 'x') {
      m.rotation.z = Math.PI / 2;
      m.position.set(along, y, x + lateralOffset);
    } else {
      m.position.set(x, along, y);
    }
    group.add(m);
  };

  // Main run.
  place(mesh(new THREE.CylinderGeometry(r, r, len, 10), pipeMat), (from + to) / 2);

  // Flange collars every ~4 m.
  const flangeGeo = new THREE.CylinderGeometry(r * 1.5, r * 1.5, 0.12, 10);
  for (let t = from + 2; t < to - 0.5; t += 4) {
    place(mesh(flangeGeo, rustMat), t);
  }

  // Valve wheel near the middle: torus + cross spokes + stem.
  const wheel = new THREE.Group();
  const torus = mesh(new THREE.TorusGeometry(r * 2.1, r * 0.22, 8, 18), rustMat);
  wheel.add(torus);
  const spokeGeo = new THREE.BoxGeometry(r * 4.0, r * 0.24, r * 0.24);
  const s1 = mesh(spokeGeo, rustMat); s1.rotation.z = 0;
  const s2 = mesh(spokeGeo, rustMat); s2.rotation.z = Math.PI / 2;
  wheel.add(s1, s2);
  const stem = mesh(new THREE.CylinderGeometry(r * 0.3, r * 0.3, r * 2.4, 8), rustMat);
  stem.position.y = -r * 1.4;
  wheel.add(stem);
  const midT = (from + to) / 2;
  if (axis === 'z') {
    wheel.rotation.y = Math.PI / 2;
    wheel.position.set(x - r * 2.6, y, midT);
  } else if (axis === 'x') {
    wheel.position.set(midT, y, x - r * 2.6);
  } else {
    wheel.position.set(x - r * 2.6, midT, y);
  }
  group.add(wheel);

  // Steam nozzles: little collars whose mouths feed the smoke emitters.
  const steamPoints = [];
  const nozzleGeo = new THREE.CylinderGeometry(r * 0.55, r * 0.55, 0.22, 8);
  for (const s of spec.steamAt ?? []) {
    const nz = mesh(nozzleGeo, rustMat);
    place(nz, s, r * 1.4);
    if (axis === 'z') {
      nz.rotation.set(0, 0, 0);   // point up: overwrite the run orientation
      steamPoints.push(new THREE.Vector3(x + r * 1.4, y + 0.2, s));
    } else if (axis === 'x') {
      nz.rotation.set(0, 0, 0);
      steamPoints.push(new THREE.Vector3(s, y + 0.2, x + r * 1.4));
    } else {
      steamPoints.push(new THREE.Vector3(x + r * 1.4, s, y + 0.2));
    }
    group.add(nz);
  }

  return { group, steamPoints };
}

// -------------------------------------------------------------- panelWall --
/**
 * Glowing trim layer applied a couple of centimetres proud of a shell wall.
 * opts: { stripYs: [heights of light channels], ribEvery }.
 * The group's local origin sits at the wall centre, facing +z; the caller
 * rotates/positions it against the surface it trims.
 */
export function panelWall(mats, width, height, opts = {}) {
  const group = new THREE.Group();
  const metal = mats.get('metal');
  const glow = mats.get(opts.glowMat ?? 'panelGlow');
  const stripYs = opts.stripYs ?? [height * 0.55];

  // Horizontal light channels: dark housing with an inset bright strip.
  for (const sy of stripYs) {
    const housing = mesh(new THREE.BoxGeometry(width, 0.34, 0.06), metal, false, true);
    housing.position.set(0, sy - height / 2, 0.04);
    group.add(housing);
    const strip = mesh(new THREE.BoxGeometry(width * 0.94, 0.1, 0.05), glow, false, false);
    strip.position.set(0, sy - height / 2, 0.075);
    group.add(strip);
  }

  // Vertical ribs breaking the wall into bays.
  const ribEvery = opts.ribEvery ?? 4.5;
  const ribGeo = new THREE.BoxGeometry(0.14, height, 0.1);
  for (let rx = -width / 2 + ribEvery / 2; rx < width / 2; rx += ribEvery) {
    const rib = mesh(ribGeo, metal, false, true);
    rib.position.set(rx, 0, 0.05);
    group.add(rib);
  }
  return group;
}

// ---------------------------------------------------------------- catwalk --
/**
 * Walkway along a control-point spline. spec:
 *   { points: [[x,y,z]...], width, railHeight? }
 * Each span gets a grating deck, railings (top + mid rail, posts) and an AABB
 * collider. Returns { group, colliders }.
 */
export function catwalk(mats, physics, spec) {
  const group = new THREE.Group();
  group.name = 'catwalk';
  const grate = mats.get('grating');
  const railMat = mats.get('rust');
  const width = spec.width ?? 2.0;
  const railH = spec.railHeight ?? 1.05;
  const colliders = [];

  const pts = spec.points.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    const yaw = Math.atan2(dx, dz);
    const mid = a.clone().add(b).multiplyScalar(0.5);

    // Deck: grating strip with a slight structural underside.
    const deck = mesh(
      boxUV(new THREE.BoxGeometry(width, 0.12, len), width, 0.12, len, 2.4),
      grate, true, true);
    deck.position.copy(mid);
    deck.position.y -= 0.06;
    deck.rotation.y = yaw;
    group.add(deck);
    const spine = mesh(new THREE.BoxGeometry(0.3, 0.24, len), railMat);
    spine.position.copy(mid);
    spine.position.y -= 0.24;
    spine.rotation.y = yaw;
    group.add(spine);

    // Railings both sides: top rail, mid rail, posts.
    for (const side of [-1, 1]) {
      const off = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw))
        .multiplyScalar(side * (width / 2 - 0.06));
      for (const ry of [railH, railH * 0.5]) {
        const rail = mesh(new THREE.BoxGeometry(0.055, 0.07, len), railMat);
        rail.position.copy(mid).add(off);
        rail.position.y += ry;
        rail.rotation.y = yaw;
        group.add(rail);
      }
      const postGeo = new THREE.BoxGeometry(0.07, railH, 0.07);
      const posts = Math.max(1, Math.round(len / 2));
      for (let k = 0; k <= posts; k++) {
        const t = k / posts;
        const post = mesh(postGeo, railMat);
        post.position.set(
          a.x + dx * t + off.x, a.y + railH / 2, a.z + dz * t + off.z);
        group.add(post);
      }
    }

    // Collider: axis-aligned bounding slab of the rotated deck (the splines
    // in data/level.js are near-orthogonal so this stays tight).
    const hw = width / 2 + 0.05;
    const minX = Math.min(a.x, b.x) - hw, maxX = Math.max(a.x, b.x) + hw;
    const minZ = Math.min(a.z, b.z) - hw, maxZ = Math.max(a.z, b.z) + hw;
    const minY = Math.min(a.y, b.y) - 0.35;
    const maxY = Math.max(a.y, b.y);
    colliders.push(physics.addBox([minX, minY, minZ], [maxX, maxY, maxZ],
      'floor', { climbable: false }));
  }

  return { group, colliders };
}

// --------------------------------------------------------------- boneSpire --
/**
 * Towering bone growth for the breach chamber. spec: { pos:[3], h, r }.
 * Stacked tapering segments with a seeded wander, plus base spikes.
 */
export function boneSpire(mats, spec, physics) {
  const group = new THREE.Group();
  const boneMat = mats.get('bone');
  const rng = makeRng(Math.round(spec.pos[0] * 73 + spec.pos[2] * 131 + spec.h));
  const { h, r } = spec;
  const segs = 4;

  let y = 0;
  let cr = r;
  let ox = 0;
  let oz = 0;
  const segH = (h / segs) * 1.18;   // overlap hides the seams
  for (let i = 0; i < segs; i++) {
    const geo = new THREE.CylinderGeometry(cr * 0.68, cr, segH, 9, 1);
    const m = mesh(geo, boneMat);
    ox += (rng() - 0.5) * r * 0.5;
    oz += (rng() - 0.5) * r * 0.5;
    m.position.set(ox, y + segH / 2, oz);
    m.rotation.set((rng() - 0.5) * 0.12, rng() * TAU, (rng() - 0.5) * 0.12);
    group.add(m);
    y += segH * 0.92;
    cr *= 0.68;
  }
  // Crown spike.
  const crown = mesh(new THREE.ConeGeometry(cr * 0.9, h * 0.16, 8), boneMat);
  crown.position.set(ox, y + h * 0.07, oz);
  group.add(crown);

  // Base spikes clawing out of the floor.
  const spikes = 3 + Math.floor(rng() * 3);
  for (let i = 0; i < spikes; i++) {
    const a = rng() * TAU;
    const sr = r * (0.9 + rng() * 0.7);
    const sp = mesh(new THREE.ConeGeometry(r * 0.24, r * (1.4 + rng()), 6), boneMat);
    sp.position.set(Math.cos(a) * sr, r * 0.55, Math.sin(a) * sr);
    sp.rotation.set(Math.sin(a) * 0.7, 0, -Math.cos(a) * 0.7);
    group.add(sp);
  }

  const [px, , pz] = spec.pos;
  group.position.set(px, spec.pos[1] ?? 0, pz);
  if (physics) {
    physics.addBox([px - r, 0, pz - r], [px + r, h, pz + r], 'wall',
      { climbable: true });
  }
  return group;
}

// ------------------------------------------------------------------- chain --
/**
 * Hanging chain. spec: { pos: [x, y, z] (anchor), len }. Alternating torus
// links with a seeded sway. Purely decorative (no collider) so it never
// snags fireballs or the player's dash arcs.
 */
export function chain(mats, spec) {
  const group = new THREE.Group();
  const mat = mats.get('rust');
  const linkGeo = new THREE.TorusGeometry(0.14, 0.045, 6, 10);
  const step = 0.24;
  const n = Math.max(2, Math.floor(spec.len / step));
  const rng = makeRng(Math.round(spec.pos[0] * 31 + spec.pos[2] * 17 + spec.len));
  const sway = (rng() - 0.5) * 0.16;

  for (let i = 0; i < n; i++) {
    const link = mesh(linkGeo, mat, true, false);
    link.position.set(sway * i * 0.12, -i * step, sway * i * 0.09);
    link.rotation.y = (i % 2) * Math.PI / 2;
    link.rotation.z = sway * 0.6;
    group.add(link);
  }
  // Heavy anchor ring at the top.
  const anchor = mesh(new THREE.TorusGeometry(0.24, 0.06, 8, 14), mat);
  group.add(anchor);
  group.position.set(spec.pos[0], spec.pos[1], spec.pos[2]);
  return group;
}