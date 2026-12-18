// Turns the stage data into four places: foreground, play lane and deep parallax layers.
//
// WHAT IT NEEDS FROM ctx
//   scene, camera, pipeline, mats, bus       present when the manager is created
//   textures, physics, arch, props           used if present, otherwise created and put there
//   fx, particles, sky, hero, enemies, audio looked up when needed, may come later
//
// current       data of the stage we are in (an entry of STAGES), or null
// currentId     its id, or null
// enter()       sets up physics, theme, sky and destructibles and clears old effects. The
//               caller spawns the hero, loads the waves and puts out the pickups.
// physics       physics.update(dt) belongs to the fixed step of the game, not to update().
// damageAt()    returns how many destructibles were hit, so a shot knows whether to stop.
//
// Events: 'stageEnter' { id, data, checkpoint }, 'stageLeave' { id },
//         'destroyed' { type, x, y, z, blast }, 'chain' { index, count }

import * as THREE from 'three';
import { Rng, TAU, clamp, lerp, smoothstep } from '../core/math.js';
import { STAGES } from '../data/levels.js';
import {
  bevelBox, lathe, loft, taperTube, superEllipsoid, extrudePanel, place, tileUV, projectUV, mesh,
} from '../render/geometry.js';
import { PhysicsWorld, circleBox } from '../systems/physics.js';
import { ArchitectureKit } from './architecture.js';
import { PropKit, Parts, rod, hoop, archPoints, createFrond, updateProps } from './props.js';

const CHUNK = 24;                 // metres of floor per mesh, so the camera can cull it
const SLICE_MS = 7;               // longest piece of building work between two frames
const SHADOW_DEPTH = -9;          // nothing further back throws a shadow

// A quiet floor for the scenes between the stages.
const REST_LEVEL = {
  solids: [{ x: -80, y: 0, w: 160, h: 4, kind: 'pavement', oneWay: false }],
  bounds: { minX: -80, maxX: 80, minY: -10, maxY: 40 },
  killY: -20,
};

// ================================================================ looks
// front and back are the z extents of the floor.
const FLOORS = {
  pavement: { top: 'pavement', tile: 3.2, body: 'plaster', bodyTile: 5, trim: 'terrace', strip: 'lampWarm', rib: 'plasterViolet', back: -2.9, front: 1.7 },
  terrace: { top: 'terrace', tile: 3.2, body: 'plasterGold', bodyTile: 5, trim: 'plaster', strip: 'lampWarm', rib: 'plaster', back: -2.9, front: 1.7 },
  concrete: { top: 'concrete', tile: 3.6, body: 'tiles', bodyTile: 2.4, trim: 'hazard', strip: 'neonTeal', rib: 'concrete', back: -2.9, front: 1.7 },
  neon: { top: 'gridFloor', tile: 8, body: 'gridFloor', bodyTile: 8, trim: 'neonBlue', strip: 'neonRed', rib: 'machineViolet', back: -3.65, front: 1.8 },
  citadel: { top: 'citadelFloor', tile: 5, body: 'plasterViolet', bodyTile: 6, trim: 'brass', strip: 'lampWarm', rib: 'plaster', back: -2.9, front: 5 },
};

const BACKDROPS = {
  promenade: { z: -120, y: -1, scale: 1.7 },
  waterworks: { z: -66, y: -5, scale: 1.3 },
  grid: { z: -126, y: -1, scale: 1.6 },
  arena: { z: -114, y: -1, scale: 1.6 },
};

// Rates per second; blast = pause between two distant explosions.
const AMBIENCE = {
  promenade: { blast: [1.3, 2.8], size: [4, 8], notices: 1.5, tags: 0.45, embers: 2.5, mist: 0 },
  waterworks: { blast: [2.6, 5], size: [4, 7], notices: 0.6, tags: 0.2, embers: 1.5, mist: 3 },
  grid: { blast: [1.2, 2.6], size: [5, 10], notices: 1.2, tags: 0.4, embers: 4, mist: 0 },
  arena: { blast: [0.9, 2], size: [5, 10], notices: 2, tags: 0.3, embers: 8, mist: 0 },
};

// Fetched one at a time before anything is built, so each texture gets a frame of its own.
const WARM = {
  promenade: ['pavement', 'plaster', 'plasterViolet', 'plasterGold', 'windows', 'domeRib', 'domeMustard', 'palmBark', 'palmLeaf', 'steelDark', 'brass', 'wood', 'cloth', 'water', 'tiles'],
  waterworks: ['concrete', 'tiles', 'pipe', 'catwalk', 'hazard', 'steel', 'steelDark', 'brass', 'vanPaint', 'water', 'waterfall', 'windows', 'plasterViolet'],
  grid: ['gridFloor', 'citadelFloor', 'machineViolet', 'domeMustard', 'domeOrange', 'brass', 'palmBark', 'palmLeaf', 'windows'],
  arena: ['citadelFloor', 'plaster', 'plasterViolet', 'hazard', 'windows', 'domeRib', 'brass', 'steelDark', 'palmLeaf'],
};

// ================================================================ modelling helpers
// Box between world coordinates, textured in metres.
function slab(x0, x1, top, h, z0, z1, metres = 3, r = 0.04) {
  const geometry = bevelBox(x1 - x0, h, z1 - z0, Math.min(r, h * 0.45, (x1 - x0) * 0.45, (z1 - z0) * 0.45), 2);
  place(geometry, { p: [(x0 + x1) / 2, top - h / 2, (z0 + z1) / 2] });
  return projectUV(geometry, metres);
}

// Level ground behind the play lane.
function groundPlane(x0, x1, z0, z1, y, metres) {
  const geometry = new THREE.PlaneGeometry(x1 - x0, z1 - z0, 1, 1).rotateX(-Math.PI / 2);
  geometry.translate((x0 + x1) / 2, y, (z0 + z1) / 2);
  return projectUV(geometry, metres);
}

const bulb = (r, segments = 12) => superEllipsoid(r, r, r, 1, 1, segments);

// Highest massive floor under a point, for legs and columns.
function footing(data, x, y, fallback) {
  let best = null;
  for (const s of data.solids) {
    if (s.oneWay || x < s.x || x > s.x + s.w || s.y > y - 0.3) continue;
    if (best === null || s.y > best) best = s.y;
  }
  return best === null ? fallback : best;
}

// Openings between the massive floors of a street.
function openings(data) {
  const spans = data.solids
    .filter((s) => !s.oneWay && s.h >= 5)
    .map((s) => [s.x, s.x + s.w])
    .sort((a, b) => a[0] - b[0]);
  const out = [];
  let end = spans.length ? spans[0][1] : 0;
  for (const [a, b] of spans) {
    if (a > end + 0.2) out.push([end, a]);
    end = Math.max(end, b);
  }
  return out;
}

// ================================================================ skins for the solids
function skinFloor(parts, s, x0, x1, look) {
  const { back, front } = look;
  const top = s.y;
  parts.add(look.top, slab(x0, x1, top, 0.34, back, front, look.tile, 0.025));
  parts.add(look.body, slab(x0 + 0.02, x1 - 0.02, top - 0.3, s.h - 0.3, back + 0.1, front - 0.22, look.bodyTile, 0.03));
  parts.add(look.trim, slab(x0, x1, top - 0.015, 0.14, front - 0.06, front + 0.07, 1, 0.045));
  parts.add(look.strip, slab(x0 + 0.1, x1 - 0.1, top - 0.4, 0.05, front - 0.24, front - 0.14, 1, 0.015));

  const tall = Math.min(s.h - 0.6, 3.4);
  const first = Math.ceil((x0 + 0.5) / 3);
  for (let k = first; k * 3 < x1 - 0.5; k++) {
    const x = k * 3;
    parts.add(look.rib, slab(x - 0.2, x + 0.2, top - 0.34, tall, front - 0.34, front - 0.04, 3, 0.05));
    parts.add(look.rib, slab(x - 0.27, x + 0.27, top - 0.34, 0.16, front - 0.34, front + 0.02, 3, 0.04));
    const c = x + 1.5;
    if (c > x1 - 0.9) continue;
    const z = front - 0.2;
    const pick = ((k % 3) + 3) % 3;
    if (pick === 0) {
      // Ventilation grille
      parts.add('steelDark', slab(c - 0.62, c + 0.62, top - 0.62, 0.56, z - 0.06, z + 0.03, 2, 0.03));
      for (let i = 0; i < 4; i++) {
        parts.add('steel', place(bevelBox(1.08, 0.045, 0.05, 0.015, 1), { p: [c, top - 0.72 - i * 0.12, z + 0.05], r: [0.5, 0, 0] }));
      }
    } else if (pick === 1) {
      // Round lamp in a brass collar
      const turn = { p: [c, top - 0.9, z], r: [Math.PI / 2, 0, 0] };
      parts.add('brass', lathe([[0.16, -0.02], [0.24, 0], [0.25, 0.06], [0.2, 0.1], [0.16, 0.05]], 24), turn);
      parts.add(look.strip, lathe([[0.18, 0.02], [0.12, 0.06], [0, 0.07]], 20, { smooth: true }), { ...turn });
    } else {
      // Two service pipes that go where such pipes go
      for (const [y, r, material] of [[0.72, 0.07, 'pipeTeal'], [0.95, 0.05, 'brass']]) {
        parts.add(material, rod([x + 0.2, top - y, z + 0.04], [x + 2.8, top - y, z + 0.04], r, 10));
        for (const d of [0.6, 2.4]) parts.add('steelDark', slab(x + d - 0.05, x + d + 0.05, top - y + r + 0.03, r * 2 + 0.06, z - 0.05, z + 0.04 + r, 1, 0.01));
      }
    }
  }
}

function skinStep(parts, s) {
  parts.add('terrace', slab(s.x, s.x + s.w, s.y, 0.36, -2.9, 1.7, 2.6, 0.025));
  parts.add('brass', slab(s.x - 0.015, s.x + 0.05, s.y + 0.004, 0.05, -2.7, 1.6, 1, 0.015));
  parts.add('lampWarm', slab(s.x - 0.01, s.x + 0.02, s.y - 0.1, 0.03, -2.4, 1.3, 1, 0.008));
}

function skinPlanter(parts, s, rng) {
  const c = s.x + s.w / 2;
  parts.add('terrace', slab(s.x, s.x + s.w, s.y, s.h, -0.75, 0.6, 2, 0.06));
  parts.add('plaster', slab(s.x - 0.05, s.x + s.w + 0.05, s.y + 0.005, 0.12, -0.8, 0.65, 2, 0.04));
  parts.add('lampWarm', slab(s.x + 0.15, s.x + s.w - 0.15, s.y - 0.2, 0.04, 0.58, 0.625, 1, 0.01));
  // The plants keep to the back, the front belongs to boots.
  for (let i = 0; i < 9; i++) {
    const frond = createFrond(rng.range(0.4, 0.62), 0.13, { lift: 1.4, droop: 1.2, leaflets: 9, seed: 300 + i });
    parts.add(i % 3 ? 'palmLeaf' : 'palmLeafDark', frond, { p: [c + ((i % 3) - 1) * 0.42, s.y, -0.62], r: [0, (i / 9) * TAU, 0] });
  }
}

function column(parts, x, z, y0, y1, material = 'plaster') {
  const h = y1 - y0;
  parts.add(material, lathe([
    [0.18, 0], [0.18, 0.1], [0.12, 0.18], [0.095, 0.3], [0.085, h - 0.3], [0.14, h - 0.12], [0.17, h - 0.06], [0.17, h],
  ], 16), { p: [x, y0, z] });
}

function skinAwning(parts, s, base) {
  const x0 = s.x;
  const x1 = s.x + s.w;
  for (let i = 0; i < 7; i++) {
    const z = -1.35 + i * 0.315;
    parts.add('wood', slab(x0, x1, s.y - (i % 2) * 0.004, 0.06, z, z + 0.295, 1.1, 0.012));
  }
  for (const z of [-1.3, 0.76]) parts.add('steelDark', rod([x0 + 0.04, s.y - 0.1, z], [x1 - 0.04, s.y - 0.1, z], 0.04, 8));
  const count = Math.max(4, Math.round(s.w / 0.5));
  const w = s.w / count;
  for (let i = 0; i < count; i++) {
    const c = x0 + (i + 0.5) * w;
    const cloth = i % 2 ? 'cloth' : 'clothRed';
    parts.add(cloth, projectUV(bevelBox(w * 0.995, 0.025, 0.52, 0.008, 2), 0.8), { p: [c, s.y - 0.21, 0.98], r: [0.72, 0, 0] });
    parts.add(cloth, superEllipsoid(w * 0.49, 0.15, 0.018, 1, 1, 14), { p: [c, s.y - 0.4, 1.175] });
  }
  parts.add('brass', rod([x0, s.y - 0.37, 1.17], [x1, s.y - 0.37, 1.17], 0.018, 6));
  for (const x of [x0 + 0.2, x1 - 0.2]) {
    parts.add('vanPaint', rod([x, base, -1.25], [x, s.y - 0.08, -1.25], 0.055, 10));
    parts.add('steelDark', rod([x, s.y - 0.75, -1.22], [x, s.y - 0.12, 0.1], 0.028, 8));
    parts.add('steelDark', lathe([[0.13, 0], [0.13, 0.03], [0.06, 0.08]], 14), { p: [x, base, -1.25] });
  }
  const bulbs = Math.round(s.w / 0.9);
  for (let i = 0; i <= bulbs; i++) parts.add('lampWarm', bulb(0.045, 10), { p: [lerp(x0 + 0.1, x1 - 0.1, i / bulbs), s.y - 0.2, 0.72] });
}

function skinBalcony(parts, s, base) {
  const x0 = s.x;
  const x1 = s.x + s.w;
  parts.add('plaster', slab(x0, x1, s.y, 0.2, -1.5, 0.92, 4, 0.05));
  parts.add('plasterViolet', slab(x0 + 0.12, x1 - 0.12, s.y - 0.18, 0.14, -1.4, 0.8, 4, 0.04));
  parts.add('lampWarm', slab(x0 + 0.25, x1 - 0.25, s.y - 0.3, 0.035, 0.66, 0.72, 1, 0.012));
  const count = Math.max(3, Math.round(s.w / 0.5));
  for (let i = 0; i <= count; i++) {
    const x = lerp(x0 + 0.08, x1 - 0.08, i / count);
    parts.add('plaster', lathe([[0.035, 0], [0.05, 0.08], [0.06, 0.3], [0.03, 0.5], [0.03, 0.72], [0.045, 0.8]], 8), { p: [x, s.y, -1.4] });
  }
  parts.add('brass', rod([x0, s.y + 0.83, -1.4], [x1, s.y + 0.83, -1.4], 0.05, 10));
  for (const x of [x0 + 0.3, x1 - 0.3]) {
    column(parts, x, -1.25, base, s.y - 0.3);
    parts.add('lampWarm', bulb(0.1, 14), { p: [x, s.y + 1, -1.4] });
    // Curled bracket
    parts.add('plasterViolet', taperTube([[x, s.y - 1.1, -1.2], [x, s.y - 0.8, -0.95], [x, s.y - 0.42, -0.4], [x, s.y - 0.3, 0.4]], [0.07, 0.05], 8));
  }
}

function skinDeck(parts, s, x0, x1, base, { back = -2.25, front = 1.45, legs = 8, frontLegs = true } = {}) {
  const y = s.y;
  parts.add('catwalk', slab(x0, x1, y, 0.09, back, front, 1.6, 0.015));
  parts.add('hazard', slab(x0, x1, y - 0.012, 0.13, front - 0.03, front + 0.05, 0.6, 0.02));
  for (const z of [back + 0.08, front - 0.1]) {
    parts.add('steelDark', slab(x0, x1, y - 0.08, 0.06, z - 0.12, z + 0.12, 2, 0.015));
    parts.add('steelDark', slab(x0, x1, y - 0.12, 0.3, z - 0.035, z + 0.035, 2, 0.01));
    parts.add('steelDark', slab(x0, x1, y - 0.4, 0.06, z - 0.12, z + 0.12, 2, 0.015));
  }
  for (let x = Math.ceil(x0 / 2) * 2; x < x1 - 0.1; x += 2) {
    parts.add('steelDark', slab(x - 0.05, x + 0.05, y - 0.09, 0.2, back + 0.1, front - 0.1, 2, 0.015));
    if (x % 4 === 0) parts.add('lampCool', slab(x + 0.6, x + 1.4, y - 0.1, 0.05, front - 0.5, front - 0.4, 1, 0.015));
  }
  const count = Math.max(1, Math.round((x1 - x0) / legs));
  const rows = frontLegs ? [back + 0.35, front - 0.35] : [back + 0.2];
  for (let i = 0; i <= count; i++) {
    const x = lerp(x0 + 0.25, x1 - 0.25, i / count);
    for (const z of rows) {
      parts.add('vanPaint', rod([x, base, z], [x, y - 0.4, z], frontLegs ? 0.13 : 0.07, 12));
      parts.add('steelDark', lathe([[0.26, 0], [0.26, 0.06], [0.14, 0.14]], 14), { p: [x, base, z], s: frontLegs ? 1 : 0.6 });
    }
    if (frontLegs) {
      const reach = Math.min(3.2, y - base - 0.6);
      parts.add('steelDark', rod([x, y - 0.5, rows[0]], [x, y - 0.5 - reach, rows[1]], 0.045, 6));
      parts.add('steelDark', rod([x, y - 0.5, rows[1]], [x, y - 0.5 - reach, rows[0]], 0.045, 6));
    }
  }
}

function skinHoverSlab(parts, s, index) {
  const c = s.x + s.w / 2;
  const half = s.w / 2;
  const rim = index % 2 ? 'neonRed' : 'neonBlue';
  parts.add('citadelFloor', slab(s.x, s.x + s.w, s.y, 0.12, -1.35, 0.95, 3, 0.03));
  parts.add('machineViolet', loft([
    { y: -0.62, rx: half * 0.42, rz: 0.36, pow: 4 }, { y: -0.4, rx: half * 0.78, rz: 0.8, pow: 5 }, { y: -0.1, rx: half * 0.985, rz: 1.12, pow: 7 },
  ], 40, { steps: 3, capTop: 'flat', capBottom: 0.05 }), { p: [c, s.y, -0.2] });
  const z0 = -1.4;
  const z1 = 1;
  const y = s.y - 0.07;
  const corners = [[s.x - 0.03, y, z0], [s.x + s.w + 0.03, y, z0], [s.x + s.w + 0.03, y, z1], [s.x - 0.03, y, z1], [s.x - 0.03, y, z0]];
  for (let i = 0; i < 4; i++) parts.add(rim, rod(corners[i], corners[i + 1], 0.03, 8));
  for (const side of [-1, 1]) {
    const x = c + side * half * 0.52;
    parts.add('chrome', lathe([[0.2, -0.78], [0.28, -0.72], [0.25, -0.4], [0.16, -0.3]], 22), { p: [x, s.y, -0.2] });
    parts.add('energyBlue', lathe([[0, -0.82], [0.12, -0.8], [0.2, -0.74], [0.18, -0.7]], 20, { smooth: true }), { p: [x, s.y, -0.2] });
  }
}

function skinPipe(parts, s, base) {
  const x0 = s.x;
  const x1 = s.x + s.w;
  const r = 0.92;
  const y = s.y - r - 0.03;
  const tube = taperTube([[x0 - 0.1, y, 0], [x1 + 0.05, y, 0]], r, 32, { linear: true, caps: false });
  parts.add('pipe', tileUV(tube, 3, Math.max(2, Math.round(s.w / 3.4))));
  for (const x of [x0 + 0.02, x1]) {
    parts.add('steelDark', place(lathe([[0, -0.08], [r * 1.06, -0.08], [r * 1.08, 0], [r * 1.06, 0.08], [0, 0.08]], 32), { p: [x, y, 0], r: [0, 0, Math.PI / 2] }));
  }
  for (let x = x0 + 2.4; x < x1 - 1; x += 3.1) {
    parts.add('brass', place(hoop(r, 0.05, { seg: 36, radial: 8 }), { p: [x, y, 0], r: [0, 0, Math.PI / 2] }));
  }
  // Somebody has bolted a walkway on top. Nobody signed for it.
  parts.add('catwalk', slab(x0, x1, s.y, 0.05, -0.62, 0.5, 1.6, 0.012));
  parts.add('hazard', slab(x0, x1, s.y - 0.008, 0.07, 0.48, 0.54, 0.6, 0.012));
  for (let x = x0 + 0.4; x < x1; x += 1.6) {
    parts.add('steelDark', rod([x, s.y - 0.3, -0.6], [x, s.y + 0.95, -0.6], 0.025, 8));
  }
  parts.add('vanPaint', rod([x0 + 0.2, s.y + 0.95, -0.6], [x1 - 0.2, s.y + 0.95, -0.6], 0.032, 10));
  parts.add('steelDark', rod([x0 + 0.2, s.y + 0.5, -0.6], [x1 - 0.2, s.y + 0.5, -0.6], 0.016, 6));
  for (let x = x0 + 2.5; x < x1; x += 4.9) {
    parts.add('concrete', slab(x - 0.35, x + 0.35, y - r * 0.6, y - r * 0.6 - base, -0.6, 0.6, 3, 0.06));
    parts.add('steelDark', slab(x - 0.5, x + 0.5, y - r * 0.72, 0.18, -0.95, 0.95, 2, 0.04));
  }
}

function skinPier(parts, s) {
  const x0 = s.x;
  const x1 = s.x + s.w;
  parts.add('concrete', slab(x0, x1, s.y, s.h, -2.7, 1.5, 3.6, 0.05));
  parts.add('steelDark', slab(x0 - 0.05, x1 + 0.05, s.y + 0.002, 0.14, -2.75, 1.56, 2, 0.03));
  for (const x of [x0 + 0.08, x1 - 0.08]) parts.add('hazard', slab(x - 0.1, x + 0.1, s.y - 0.16, 3.4, 1.44, 1.54, 0.7, 0.02));
  for (let y = s.y - 1.2; y > s.y - s.h + 1; y -= 2.6) {
    parts.add('steelDark', slab(x0 - 0.04, x1 + 0.04, y, 0.2, -2.74, 1.54, 2, 0.03));
    parts.add('lampCool', slab((x0 + x1) / 2 - 0.28, (x0 + x1) / 2 + 0.28, y - 0.5, 0.09, 1.48, 1.56, 1, 0.03));
  }
}

// ================================================================ hazards
// Each builder returns { root, tick(hazard, dt, now) }.
function buildPress(ctx, z) {
  const c = z.x + z.w / 2;
  const root = new THREE.Group();
  const frame = new Parts(ctx.mats);
  const top = z.y + z.h + 1.5;
  for (const x of [z.x - 0.28, z.x + z.w + 0.28]) {
    frame.add('steelDark', slab(x - 0.13, x + 0.13, top, top - z.y, -1.75, -1.4, 2, 0.04));
    frame.add('hazard', slab(x - 0.15, x + 0.15, z.y + 1, 1, -1.78, -1.37, 0.7, 0.03));
  }
  frame.add('machineMustard', slab(z.x - 0.6, z.x + z.w + 0.6, top + 0.5, 0.7, -1.8, 0.9, 2.4, 0.12));
  frame.add('steelDark', slab(z.x, z.x + z.w, z.y + 0.012, 0.05, -1.2, 1.1, 1.5, 0.01));
  root.add(frame.build());

  const head = new Parts(ctx.mats);
  const w = z.w / 2;
  head.add('hazard', slab(-w, w, 0.34, 0.34, -1.15, 1, 0.8, 0.05));
  head.add('steel', slab(-w * 0.9, w * 0.9, 0.85, 0.55, -1.02, 0.86, 2, 0.1));
  head.add('machineViolet', slab(-w * 0.66, w * 0.66, 1.15, 0.36, -0.8, 0.62, 2, 0.1));
  head.add('chrome', rod([0, 1, -0.1], [0, 5.4, -0.1], 0.2, 20));
  for (const side of [-1, 1]) head.add('brass', rod([side * w * 0.6, 1, -0.5], [side * w * 0.6, 4.8, -0.5], 0.06, 10));
  const moving = head.build();
  moving.position.set(c, z.y + z.h, 0);
  root.add(moving);
  const lamp = mesh(place(bulb(0.1), { p: [c, top - 0.1, 0.96] }), ctx.mats.get('warning'), { cast: false, receive: false });
  root.add(lamp);

  let down = false;
  return {
    root,
    tick(h, dt, now, stages) {
      let drop;
      if (h.active) {
        const k = clamp((h.progress * h.on * h.period) / 0.075, 0, 1);
        drop = k * k;
        if (k >= 1 && !down) {
          down = true;
          if (stages.isNear(c, 12)) {
            stages.shake(0.22);
            stages.sound('stamp', c, 0.7);
            stages.emit('dust', { x: c, y: z.y + 0.1, z: 0.4, count: 10, spread: 3.2, vy: 0.6, size: 0.7 });
            stages.emit('spark', { x: c, y: z.y + 0.1, z: 0.6, count: 8, spread: 5, vy: 2 });
          }
        }
      } else {
        down = false;
        const since = h.period * (1 - h.on) - h.untilActive;
        drop = 1 - smoothstep(0, 0.8, since);
        if (h.warning) drop = 0.035 * Math.abs(Math.sin(now * 46)) * (0.4 + h.progress);
      }
      moving.position.y = lerp(z.y + z.h, z.y + 0.02, drop);
      lamp.visible = h.active || h.warning;
    },
  };
}

function buildSteam(ctx, z) {
  const root = new THREE.Group();
  const c = z.x + z.w / 2;
  const lamp = mesh(place(bulb(0.08), { p: [c - 0.3, z.y + z.h + 0.32, 0.2] }), ctx.mats.get('neonTeal'), { cast: false, receive: false });
  root.add(lamp);
  let timer = 0;
  let was = false;
  return {
    root,
    tick(h, dt, now, stages) {
      lamp.visible = h.active || (h.warning && Math.sin(now * 40) > 0);
      if (!stages.isNear(c, 14)) return;
      if (h.active && !was) stages.sound('steam', c, 0.55);
      was = h.active;
      if (!h.active && !h.warning) return;
      timer -= dt;
      while (timer <= 0) {
        if (h.active) {
          timer += 0.014;
          stages.emit('steam', { x: c, y: z.y + z.h, z: 0.1, vy: -11, spread: 1.1, area: 0.12, count: 1, size: 0.62, life: 0.4, gravity: -3 });
        } else {
          timer += 0.07;
          stages.emit('steam', { x: c, y: z.y + z.h, z: 0.1, vy: -1.6, spread: 0.5, count: 1, size: 0.3, life: 0.4 });
        }
      }
    },
  };
}

function buildSpark(ctx, z) {
  const root = new THREE.Group();
  const parts = new Parts(ctx.mats);
  const c = z.x + z.w / 2;
  parts.add('hazard', slab(z.x - 0.1, z.x + z.w + 0.1, z.y + 0.025, 0.06, -1.1, 0.9, 0.7, 0.015));
  for (const x of [z.x, z.x + z.w]) {
    parts.add('steelDark', lathe([[0.16, 0], [0.16, 0.06], [0.07, 0.12], [0.06, 0.34]], 16), { p: [x, z.y, -0.25] });
    for (let i = 0; i < 3; i++) parts.add('brass', hoop(0.09, 0.022, { y: z.y + 0.14 + i * 0.07, seg: 20, radial: 6 }), { p: [x, 0, -0.25] });
    parts.add('chrome', bulb(0.095, 16), { p: [x, z.y + 0.42, -0.25] });
  }
  root.add(parts.build());

  const rng = new Rng(Math.round(z.x * 71));
  const glow = ctx.mats.neon('#9fd4ff', 4.2);
  const arcs = [];
  for (let v = 0; v < 5; v++) {
    const points = [];
    for (let i = 0; i <= 9; i++) {
      const k = i / 9;
      const bow = Math.sin(k * Math.PI);
      points.push([lerp(z.x, z.x + z.w, k), z.y + 0.42 + bow * (0.12 + rng.range(-0.22, 0.26)), -0.25 + bow * rng.range(-0.12, 0.2)]);
    }
    const arc = mesh(taperTube(points, (t) => 0.012 + 0.014 * Math.sin(t * Math.PI), 5, { linear: true }), glow, { cast: false, receive: false });
    arc.visible = false;
    arcs.push(arc);
    root.add(arc);
  }
  let timer = 0;
  let shown = 0;
  let was = false;
  return {
    root,
    tick(h, dt, now, stages) {
      timer -= dt;
      if (timer <= 0) {
        timer = 0.045;
        shown = rng.int(0, arcs.length - 1);
        const near = stages.isNear(c, 12);
        if (h.active && near) {
          stages.emit('spark', { x: c + rng.range(-0.4, 0.4), y: z.y + 0.4, z: 0, count: 2, spread: 3, vy: 2.4, color: '#bfe4ff' });
          if (!was) {
            stages.sound('zap', c, 0.5);
            stages.flash({ x: c, y: z.y + 0.7, z: 0.8 }, '#8ac8ff', 60, 0.3);
          }
        }
        was = h.active;
      }
      const flicker = h.warning && Math.sin(now * 60) > 0.75;
      arcs.forEach((arc, i) => { arc.visible = (h.active && (i === shown || i === (shown + 2) % arcs.length)) || (flicker && i === shown); });
    },
  };
}

function buildLaser(ctx, z) {
  const root = new THREE.Group();
  const c = z.x + z.w / 2;
  const parts = new Parts(ctx.mats);
  const post = (y, flip) => {
    const turn = { p: [c, y, 0], r: [flip ? Math.PI : 0, 0, 0] };
    parts.add('machineViolet', lathe([[0.42, 0], [0.42, 0.07], [0.3, 0.14], [0.22, 0.3], [0.14, 0.32]], 26), turn);
    parts.add('brass', hoop(0.3, 0.03, { y: 0.15, seg: 26, radial: 8 }), { ...turn });
    parts.add('neonRed', lathe([[0.13, 0.32], [0.09, 0.37], [0, 0.38]], 18, { smooth: true }), { ...turn });
  };
  post(z.y, false);
  post(z.y + z.h + 0.2, true);
  // The upper half hangs from an arm behind the lane.
  parts.add('machineViolet', taperTube([[c, z.y, -1.5], [c, z.y + z.h * 0.6, -1.6], [c, z.y + z.h + 0.35, -1.1], [c, z.y + z.h + 0.3, 0]], [0.14, 0.1], 12));
  root.add(parts.build());

  const length = z.h - 0.2;
  const middle = z.y + 0.2 + length / 2;
  const core = mesh(new THREE.CylinderGeometry(0.045, 0.045, length, 10, 1, true), ctx.mats.neon('#ff6a70', 5), { cast: false, receive: false });
  const halo = mesh(new THREE.CylinderGeometry(0.19, 0.19, length, 18, 1, true), new THREE.MeshBasicMaterial({
    color: new THREE.Color('#ff2430').multiplyScalar(1.5), transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  }), { cast: false, receive: false });
  core.position.set(c, middle, 0);
  halo.position.set(c, middle, 0);
  root.add(core, halo);
  let was = false;
  let timer = 0;
  return {
    root,
    tick(h, dt, now, stages) {
      const thin = h.warning && Math.sin(now * 52) > -0.2;
      core.visible = h.active || thin;
      halo.visible = h.active;
      const beat = 1 + Math.sin(now * 70) * 0.12;
      core.scale.set(h.active ? beat : 0.28, 1, h.active ? beat : 0.28);
      halo.scale.set(beat, 1, beat);
      const near = stages.isNear(c, 12);
      if (h.active && !was && near) {
        stages.sound('laser', c, 0.5);
        stages.flash({ x: c, y: z.y + 1.4, z: 0.9 }, '#ff3040', 90, 0.35);
      }
      was = h.active;
      timer -= dt;
      if (h.active && near && timer <= 0) {
        timer = 0.05;
        stages.emit('spark', { x: c, y: z.y + 0.4, z: 0.1, count: 2, spread: 3, vy: 1.6, color: '#ff8a7a' });
      }
    },
  };
}

function buildWater(ctx, z, theme) {
  const root = new THREE.Group();
  const top = z.y + z.h;
  const wide = z.w > 40;
  const z0 = wide ? -72 : theme === 'grid' ? -3.7 : -42;
  const z1 = wide ? 9 : 1.6;
  const x0 = wide ? z.x - 30 : z.x - 0.05;
  const x1 = wide ? z.x + z.w + 40 : z.x + z.w + 0.05;
  const geometry = new THREE.PlaneGeometry(x1 - x0, z1 - z0, Math.min(120, Math.ceil((x1 - x0) / 1.4)), Math.min(50, Math.ceil((z1 - z0) / 1.6)));
  geometry.rotateX(-Math.PI / 2).translate((x0 + x1) / 2, top, (z0 + z1) / 2);
  if (theme === 'grid') {
    tileUV(geometry, 0.5, 1);
    root.add(mesh(geometry, ctx.mats.get('energyViolet'), { cast: false, receive: false }));
  } else {
    root.add(mesh(projectUV(geometry, 9), ctx.mats.get('water'), { cast: false }));
    const bed = new Parts(ctx.mats);
    bed.add('tiles', groundPlane(x0, x1, z0, z1, top - 1.3, 3));
    if (!wide) {
      bed.add('tiles', slab(x0 - 0.4, x0 + 0.04, -0.42, 4, z0, -2.8, 2.4, 0.03));
      bed.add('tiles', slab(x1 - 0.04, x1 + 0.4, -0.42, 4, z0, -2.8, 2.4, 0.03));
      for (const x of [x0 - 0.18, x1 + 0.18]) bed.add('terrace', slab(x - 0.3, x + 0.3, -0.26, 0.2, z0, -2.9, 2, 0.05));
    }
    root.add(bed.build(false));
  }
  return { root, tick: null };
}

const HAZARD_BUILDERS = { press: buildPress, steam: buildSteam, spark: buildSpark, laser: buildLaser, water: buildWater };

// ================================================================ light shafts
const SHAFT_MATERIAL = () => new THREE.ShaderMaterial({
  name: 'lightShaft',
  uniforms: { uColor: { value: new THREE.Color('#c8b4ff') }, uPower: { value: 0.2 } },
  vertexShader: /* glsl */ `
    varying vec2 vAt;
    void main() {
      vAt = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 uColor;
    uniform float uPower;
    varying vec2 vAt;
    void main() {
      float across = sin( vAt.x * 3.14159 );
      float streak = 0.75 + 0.25 * sin( vAt.x * 31.0 ) * sin( vAt.x * 13.0 );
      float power = across * across * streak * smoothstep( 0.0, 0.55, vAt.y ) * uPower;
      gl_FragColor = vec4( uColor * power, 0.0 );
    }
  `,
  transparent: true,
  premultipliedAlpha: true,
  depthWrite: false,
  side: THREE.DoubleSide,
});

// ================================================================ manager
const breathe = () => new Promise((resolve) => setTimeout(resolve, 0));

export class StageManager {
  constructor(ctx) {
    this.ctx = ctx;
    if (!ctx.physics) ctx.physics = new PhysicsWorld();
    if (!ctx.arch) ctx.arch = new ArchitectureKit(ctx.mats, new Rng(1987));
    if (!ctx.props) ctx.props = new PropKit(ctx.mats, ctx.textures || ctx.mats.textures, new Rng(14));
    this.physics = ctx.physics;
    this.current = null;
    this.currentId = null;
    this.destructibles = [];
    this._record = null;
    this._records = new Map();
    this._queue = Promise.resolve();
    this._rng = new Rng(603);
    this._fired = [];
    this._pending = [];
    this._blast = 1;
    this._drops = { notices: 0, tags: 0, embers: 0, mist: 0, falls: 0 };
    this.physics.setLevel(REST_LEVEL);
    if (ctx.bus) ctx.bus.on('explosion', (e) => this._onExplosion(e));
  }

  get bounds() {
    return this.physics.bounds;
  }

  // ---------------------------------------------------------------- building
  isReady(id) {
    const record = this._records.get(id);
    return !!record && record.ready;
  }

  // Builds a stage in small slices while the picture keeps moving. One stage at a time.
  buildAsync(id) {
    const known = this._records.get(id);
    if (known) return known.promise;
    const data = STAGES[id];
    if (!data) return Promise.reject(new Error(`StageManager: no stage called "${id}"`));

    const root = new THREE.Group();
    root.name = `stage.${id}`;
    root.visible = false;
    const still = new THREE.Group();
    const moving = new THREE.Group();
    root.add(still, moving);
    this.ctx.scene.add(root);
    const record = { id, data, root, still, moving, lifts: [], hazards: [], destructibles: [], falls: [], ready: false, promise: null };
    this._records.set(id, record);
    record.promise = this._queue.then(() => this._build(record));
    this._queue = record.promise.catch((error) => console.error(`StageManager: building "${id}" failed`, error));
    return record.promise;
  }

  async _build(record) {
    let started = performance.now();
    for (const task of this._tasks(record)) {
      task();
      if (performance.now() - started > SLICE_MS) {
        await breathe();
        started = performance.now();
      }
    }
    const pipeline = this.ctx.pipeline;
    if (pipeline) {
      await this._warmGeometry(record.root);
      await pipeline.precompile(record.root);
    }
    record.ready = true;
    return record;
  }

  _tasks(record) {
    const { data, id } = record;
    const mats = this.ctx.mats;
    const tasks = (WARM[data.theme] || []).map((name) => () => mats.get(name));

    const rng = new Rng(id.length * 977 + 5);
    let slabs = 0;
    for (const s of data.solids) {
      const look = FLOORS[s.kind];
      if (look && !s.oneWay) {
        const pieces = Math.max(1, Math.round(s.w / CHUNK));
        for (let i = 0; i < pieces; i++) {
          const x0 = s.x + (s.w * i) / pieces;
          const x1 = s.x + (s.w * (i + 1)) / pieces;
          tasks.push(() => this._addParts(record, (parts) => skinFloor(parts, s, x0, x1, look)));
        }
      } else if (s.kind === 'catwalk' && !s.oneWay) {
        const pieces = Math.max(1, Math.round(s.w / CHUNK));
        for (let i = 0; i < pieces; i++) {
          const x0 = s.x + (s.w * i) / pieces;
          const x1 = s.x + (s.w * (i + 1)) / pieces;
          tasks.push(() => this._addParts(record, (parts) => skinDeck(parts, s, x0, x1, -4.4)));
        }
      } else {
        const index = slabs++;
        tasks.push(() => this._addParts(record, (parts) => this._skin(parts, s, data, rng, index)));
      }
    }

    for (const ladder of data.ladders) {
      tasks.push(() => {
        const group = this.ctx.props.ladder(ladder.y1 - ladder.y0);
        group.position.set(ladder.x, ladder.y0, -0.36);
        this._settle(record.still, group);
      });
    }
    for (const lift of data.lifts) tasks.push(() => this._addLift(record, lift));
    data.hazards.forEach((hazard, index) => tasks.push(() => {
      const builder = HAZARD_BUILDERS[hazard.type];
      if (!builder) return;
      const view = builder(this.ctx, hazard, data.theme);
      record.root.add(view.root);
      if (view.tick) record.hazards.push({ index, tick: view.tick });
    }));
    for (const item of data.props) tasks.push(() => this._addProp(record, item));
    tasks.push(() => this._addGround(record));
    tasks.push(() => this._addBackdrop(record));
    tasks.push(...this._dressing(record));
    return tasks;
  }

  _skin(parts, s, data, rng, index) {
    const water = data.theme === 'waterworks' ? -4.4 : s.y - 6;
    const base = footing(data, s.x + s.w / 2, s.y, water);
    switch (s.kind) {
      case 'stair': skinStep(parts, s); break;
      case 'planter': skinPlanter(parts, s, rng); break;
      case 'awning': skinAwning(parts, s, base); break;
      case 'balcony': skinBalcony(parts, s, base); break;
      case 'catwalk': skinDeck(parts, s, s.x, s.x + s.w, base, { back: -1.5, front: 0.95, legs: 4, frontLegs: false }); break;
      case 'hoverSlab': skinHoverSlab(parts, s, index); break;
      case 'pipe': skinPipe(parts, s, -4.4); break;
      case 'pier': skinPier(parts, s); break;
      default: parts.add('concrete', slab(s.x, s.x + s.w, s.y, s.h, -1.5, 1, 3, 0.05));
    }
  }

  _addParts(record, fill, cast = true) {
    const parts = new Parts(this.ctx.mats);
    fill(parts);
    const group = parts.build(cast);
    this._settle(record.still, group);
    return group;
  }

  // Things that never move do not need their matrices looked at again.
  _settle(parent, group) {
    parent.add(group);
    group.traverse((node) => {
      node.updateMatrix();
      node.matrixAutoUpdate = false;
    });
  }

  _addProp(record, item) {
    const { arch, props, mats } = this.ctx;
    const kit = arch.has(item.type) ? arch : props;
    const opts = { ...(item.opts || {}) };
    if (item.z < -30 && opts.detail === undefined) opts.detail = 'far';
    const group = kit.create(item.type, opts);
    const scale = item.s || 1;
    group.position.set(item.x, item.y, item.z);
    group.rotation.y = item.ry || 0;
    group.scale.setScalar(scale);
    if (item.z < SHADOW_DEPTH || item.z > 3) {
      group.traverse((node) => { node.castShadow = false; });
    }

    if (item.hp) {
      // Private materials, so that only the tank that is hit lights up.
      const flashes = [];
      group.traverse((node) => {
        if (!node.isMesh || !node.material.userData.look) return;
        node.material = mats.instance(node.material);
        flashes.push(node.material.userData.uniforms.uFlash);
      });
      const box = group.userData.bounds;
      const radius = group.userData.radius || (box.max.x - box.min.x) / 2;
      const height = group.userData.height || box.max.y;
      record.destructibles.push({
        type: item.type, x: item.x, y: item.y, z: item.z, w: radius * 2 * scale, h: height * scale,
        hp: item.hp, maxHp: item.hp, blast: item.blast || 2, alive: true, flash: 0, flashes, group,
      });
      record.root.add(group);
    } else if (typeof group.userData.tick === 'function') {
      record.moving.add(group);
    } else {
      this._settle(record.still, group);
    }
  }

  _addLift(record, lift) {
    const group = this.ctx.props.lift(lift.w);
    group.position.set(lift.x + lift.w / 2, lift.y, -0.2);
    record.root.add(group);
    record.lifts.push(group);
    this._addParts(record, (parts) => {
      const x0 = lift.x;
      const x1 = lift.x + lift.w;
      if (lift.dy) {
        const low = Math.min(lift.y, lift.y + lift.dy) - 0.7;
        const high = Math.max(lift.y, lift.y + lift.dy) + 1.2;
        for (const x of [x0 + 0.2, x1 - 0.2]) {
          parts.add('steelDark', slab(x - 0.06, x + 0.06, high, high - low, -1.5, -1.32, 2, 0.02));
          for (let y = low + 0.2; y < high; y += 0.5) parts.add('steel', slab(x - 0.1, x + 0.1, y, 0.05, -1.35, -1.26, 1, 0.012));
        }
        parts.add('hazard', slab(x0, x1, high + 0.16, 0.2, -1.55, -1.25, 0.8, 0.04));
      } else {
        const from = Math.min(lift.x, lift.x + lift.dx);
        const to = Math.max(lift.x, lift.x + lift.dx) + lift.w;
        parts.add('neonTeal', rod([from, lift.y - 0.8, -0.2], [to, lift.y - 0.8, -0.2], 0.025, 6));
      }
    });
  }

  // ---------------------------------------------------------------- ground and horizon
  _addGround(record) {
    const { data } = record;
    const mats = this.ctx.mats;
    if (data.theme === 'promenade') {
      const plaza = mats.character('plazaGround', { tex: 'pavement', color: '#c4a4dc', rim: 0.05 });
      const x0 = -110;
      const x1 = data.length + 110;
      let from = x0;
      for (const [a, b] of openings(data)) {
        this._addParts(record, (parts) => parts.add(plaza, groundPlane(from, a - 0.3, -42, -2.8, -0.42, 4)), false);
        from = b + 0.3;
      }
      this._addParts(record, (parts) => {
        parts.add(plaza, groundPlane(from, x1, -42, -2.8, -0.42, 4));
        parts.add(plaza, groundPlane(x0, x1, -230, -42, -0.5, 8));
      }, false);
    } else if (data.theme === 'arena') {
      this._addParts(record, (parts) => {
        parts.add('citadelFloor', groundPlane(-90, 130, -36, -2.8, -0.06, 6));
        parts.add('brass', slab(-90, 130, -0.02, 0.3, -36.4, -36, 3, 0.08));
      }, false);
    }
  }

  _addBackdrop(record) {
    const plan = BACKDROPS[record.data.theme];
    if (!plan) return;
    const row = this.ctx.arch.skyline(record.data.theme, (record.data.length + 170) / plan.scale, 1);
    row.position.set(record.data.length / 2, plan.y, plan.z);
    row.scale.setScalar(plan.scale);
    this._settle(record.still, row);
  }

  // ---------------------------------------------------------------- what makes each place itself
  _dressing(record) {
    switch (record.data.theme) {
      case 'promenade': return this._dressPromenade(record);
      case 'waterworks': return this._dressWaterworks(record);
      case 'grid': return this._dressGrid(record);
      case 'arena': return this._dressArena(record);
      default: return [];
    }
  }

  // Lights and pennants from lamp to lamp, left over from a nicer week.
  _dressPromenade(record) {
    const tasks = [];
    const cloths = ['clothRed', 'domeMustard', 'armorBlue', 'cloth'];
    for (let x = 4.5; x < record.data.length - 6; x += 11) {
      tasks.push(() => this._addParts(record, (parts) => {
        const at = (k) => [lerp(x, x + 11, k), 3.42 - Math.sin(k * Math.PI) * 0.75, -2.4];
        parts.add('steelDark', taperTube([0, 0.25, 0.5, 0.75, 1].map(at), 0.012, 5));
        for (let i = 1; i < 14; i++) {
          const p = at(i / 14);
          if (i % 2) parts.add('lampWarm', bulb(0.05, 10), { p: [p[0], p[1] - 0.06, p[2]] });
          else parts.add(cloths[(i / 2) % cloths.length], extrudePanel([[-0.13, 0], [0, -0.3], [0.13, 0]], 0.012, 0.002), { p: [p[0], p[1], p[2]], r: [0.1, 0, 0] });
        }
      }));
    }
    return tasks;
  }

  _dressWaterworks(record) {
    const tasks = [];
    const mats = this.ctx.mats;
    const falls = [[11.8, 13, -6.4, 2.6], [41, 15, -7, 3.4], [60.5, 18, -6.6, 2.4], [81.4, 19, -6.8, 3], [104, 20, -7, 3.2]];
    for (const [x, top, z, w] of falls) {
      tasks.push(() => {
        const foot = -3.4;
        const h = top - foot;
        const sheet = new THREE.PlaneGeometry(w, h, 10, 18);
        const position = sheet.attributes.position;
        for (let i = 0; i < position.count; i++) {
          const k = position.getY(i) / h + 0.5;
          position.setZ(i, Math.cos((position.getX(i) / w) * Math.PI) * 0.4 + (1 - k) * 0.5 - Math.pow(k, 14) * 1.3);
        }
        sheet.computeVertexNormals();
        const fall = mesh(sheet, mats.get('waterfall'), { cast: false, receive: false });
        fall.position.set(x, foot + h / 2, z);
        this._settle(record.still, fall);
        record.falls.push({ x, y: foot, z: z + 0.6, w });
        this._addParts(record, (parts) => {
          // The sluice it comes out of
          parts.add('concrete', slab(x - w / 2 - 0.6, x + w / 2 + 0.6, top + 1.5, 1.7, z - 2.6, z - 0.6, 3, 0.12));
          parts.add('pipeTeal', slab(x - w / 2 - 0.2, x + w / 2 + 0.2, top + 0.12, 0.2, z - 1.4, z - 0.1, 2, 0.05));
          for (const side of [-1, 1]) parts.add('hazard', slab(x + side * (w / 2 + 0.2) - 0.14, x + side * (w / 2 + 0.2) + 0.14, top + 0.9, 1, z - 0.9, z - 0.2, 0.8, 0.04));
        }, false);
      });
    }
    tasks.push(() => {
      const material = SHAFT_MATERIAL();
      const rng = new Rng(41);
      for (let i = 0; i < 9; i++) {
        const shaft = mesh(new THREE.PlaneGeometry(rng.range(2.4, 4.6), 30), material, { cast: false, receive: false });
        shaft.position.set(4 + i * 12.5 + rng.range(-2, 2), 9, rng.range(-11, -5.5));
        shaft.rotation.z = -0.36 + rng.range(-0.04, 0.04);
        shaft.renderOrder = 2;
        this._settle(record.still, shaft);
      }
    });
    // Cables, with the slack of many years
    for (let x = 0; x < record.data.length; x += 18) {
      tasks.push(() => this._addParts(record, (parts) => {
        const level = x < 24 ? 0 : x < 60 ? 5 : 10;
        for (let i = 0; i < 3; i++) {
          const y = level + 5.2 + i * 0.35;
          const z = -2.6 - i * 0.4;
          parts.add('rubber', taperTube([[x, y, z], [x + 6, y - 0.7 - i * 0.2, z], [x + 12, y - 0.6, z], [x + 18, y, z]], 0.035, 6));
        }
        parts.add('steelDark', slab(x - 0.12, x + 0.12, level + 6.4, 1.6, -3.7, -2.4, 2, 0.04));
      }, false));
    }
    return tasks;
  }

  _dressGrid(record) {
    const tasks = [];
    let index = 0;
    for (let x = 4; x < record.data.length + 10; x += 16) {
      const first = index++ % 2 === 0;
      tasks.push(() => this._addParts(record, (parts) => {
        const gate = (w, h, r, z) => taperTube(archPoints(w, h, x, 0, 16).map(([a, b]) => [a, b, z]), r, 8, { linear: true });
        parts.add(first ? 'neonRed' : 'neonBlue', gate(6.4, 6.6, 0.06, -4.6));
        parts.add(first ? 'neonBlue' : 'neonRed', gate(5.5, 6, 0.035, -4.75));
        for (const side of [-1, 1]) {
          parts.add('machineViolet', loft([
            { y: 0, rx: 0.62, rz: 0.5, pow: 4 }, { y: 0.3, rx: 0.55, rz: 0.44, pow: 4 }, { y: 1.3, rx: 0.3, rz: 0.28, pow: 4 },
          ], 24, { steps: 3, capBottom: 'flat' }), { p: [x + side * 3, 0, -4.7] });
          parts.add('brass', hoop(0.36, 0.035, { y: 1.12, seg: 24, radial: 8 }), { p: [x + side * 3, 0, -4.7] });
        }
      }, false));
    }
    return tasks;
  }

  _dressArena(record) {
    const { boss } = record.data;
    return [
      // The lid in the floor. The sign on it says not to stand here.
      () => this._addParts(record, (parts) => {
        const at = { p: [boss.x, boss.y, boss.z] };
        parts.add('hazard', tileUV(lathe([[6.1, -0.2], [6.1, 0.05], [6.8, 0.05], [6.86, -0.2]], 80), 26, 0.6), at);
        parts.add('steelDark', tileUV(lathe([[6.12, 0.018], [0, 0.026]], 64), 8, 4), { ...at });
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * TAU;
          parts.add('neonRed', place(bevelBox(5.2, 0.03, 0.07, 0.012, 1), { p: [3.3, 0.035, 0] }), { p: at.p, r: [0, a, 0] });
        }
        parts.add('brass', tileUV(lathe([[1, 0.02], [1, 0.07], [0.6, 0.1], [0, 0.11]], 32), 4, 1), { ...at });
      }),
      () => this._addParts(record, (parts) => {
        for (let x = -10; x <= 54; x += 16) {
          column(parts, x, -5, -0.06, 6.4, 'plasterViolet');
          parts.add('domeMustard', tileUV(lathe([[0.55, 0], [0.5, 0.2], [0.3, 0.42], [0, 0.5]], 26, { smooth: true }), 1), { p: [x, 6.3, -5] });
          parts.add('energyOrange', bulb(0.3, 18), { p: [x, 7, -5] });
          parts.add('brass', hoop(0.42, 0.04, { y: 7, seg: 28, radial: 8 }), { p: [x, 0, -5] });
        }
      }, false),
    ];
  }

  // Sends every vertex buffer to the graphics card before the stage is shown, a few per
  // task, by drawing it once into a picture four pixels wide.
  async _warmGeometry(root) {
    const renderer = this.ctx.pipeline.renderer;
    const geometries = new Set();
    root.traverse((node) => { if (node.isMesh) geometries.add(node.geometry); });
    const target = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false });
    const material = new THREE.MeshBasicMaterial({ colorWrite: false, depthTest: false, depthWrite: false });
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 10);
    const list = [...geometries];
    for (let i = 0; i < list.length; i += 10) {
      const scene = new THREE.Scene();
      for (const geometry of list.slice(i, i + 10)) {
        const item = new THREE.Mesh(geometry, material);
        item.frustumCulled = false;
        scene.add(item);
      }
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(previous);
      await breathe();
    }
    target.dispose();
    material.dispose();
  }

  // ---------------------------------------------------------------- coming and going
  enter(id, checkpointName = null) {
    const data = STAGES[id];
    if (!data) {
      console.warn(`StageManager: no stage called "${id}"`);
      return { x: 0, y: 0 };
    }
    if (!this._records.has(id)) {
      this.buildAsync(id).catch((error) => console.error(error));
    }
    if (this._record && this._record.id !== id) this._record.root.visible = false;
    const record = this._records.get(id);
    this._record = record;
    this.current = data;
    this.currentId = id;
    this.destructibles = record.destructibles;
    record.root.visible = true;

    const { pipeline, sky, fx, particles, bus } = this.ctx;
    if (fx) fx.clear();
    if (particles) particles.clear();
    if (pipeline) pipeline.setTheme(data.theme, { instant: true });
    if (sky) sky.setTheme(data.theme);
    this.physics.setLevel(data);

    for (const d of record.destructibles) {
      d.alive = true;
      d.hp = d.maxHp;
      d.flash = 0;
      d.group.visible = true;
      for (const u of d.flashes) u.value = 0;
    }
    this._pending.length = 0;
    const at = (checkpointName && data.checkpoints[checkpointName]) || data.spawn;
    this._fired = data.chains.map((chain) => chain.triggerX > -900 && chain.triggerX < at.x - 0.5);
    this._blast = 0.4;
    if (bus) bus.emit('stageEnter', { id, data, checkpoint: checkpointName });
    return { x: at.x, y: at.y };
  }

  leave() {
    if (!this._record) return;
    const id = this.currentId;
    this._record.root.visible = false;
    this._record = null;
    this.current = null;
    this.currentId = null;
    this.destructibles = [];
    this._pending.length = 0;
    this.physics.setLevel(REST_LEVEL);
    if (this.ctx.bus) this.ctx.bus.emit('stageLeave', { id });
  }

  // ---------------------------------------------------------------- frame
  update(dt, time) {
    const record = this._record;
    if (!record) return;
    const now = typeof time === 'number' ? time : time.now;

    record.lifts.forEach((group, i) => {
      const lift = this.physics.lifts[i];
      if (lift) group.position.set(lift.x + lift.w / 2, lift.y, -0.2);
    });
    for (const view of record.hazards) {
      const state = this.physics.hazards[view.index];
      if (state) view.tick(state, dt, now, this);
    }
    updateProps(record.moving, dt, now);

    for (const d of record.destructibles) {
      if (d.flash <= 0) continue;
      d.flash = Math.max(0, d.flash - dt * 9);
      for (const u of d.flashes) u.value = d.flash;
    }
    for (let i = this._pending.length - 1; i >= 0; i--) {
      const item = this._pending[i];
      item.delay -= dt;
      if (item.delay <= 0) {
        this._pending.splice(i, 1);
        this._burst(item.target);
      }
    }

    const hero = this.ctx.hero;
    if (hero) {
      record.data.chains.forEach((chain, i) => {
        if (!this._fired[i] && hero.x >= chain.triggerX) this.triggerChain(i);
      });
    }
    this._ambience(record, dt);
  }

  // Returns the seconds until its last explosion.
  triggerChain(index) {
    const chain = this.current && this.current.chains[index];
    if (!chain) return 0;
    this._fired[index] = true;
    if (this.ctx.fx) this.ctx.fx.chain(chain.points);
    if (this.ctx.bus) this.ctx.bus.emit('chain', { index, count: chain.points.length });
    return chain.points.reduce((longest, p) => Math.max(longest, p[4] || 0), 0);
  }

  // ---------------------------------------------------------------- things that break
  damageAt(x, y, r, amount = 1) {
    let hits = 0;
    for (const d of this.destructibles) {
      if (!d.alive) continue;
      const box = { x: d.x, y: d.y, w: d.w, h: d.h };
      if (!circleBox(x, y, r, box)) continue;
      hits++;
      this._damage(d, amount, 0);
    }
    return hits;
  }

  _damage(d, amount, delay) {
    d.hp -= amount;
    d.flash = 1;
    for (const u of d.flashes) u.value = 1;
    if (d.hp > 0) return;
    d.alive = false;
    if (delay > 0) this._pending.push({ target: d, delay });
    else this._burst(d);
  }

  _burst(d) {
    d.group.visible = false;
    const { fx, enemies, bus } = this.ctx;
    const y = d.y + d.h * 0.45;
    if (fx) fx.explode(d.x, y, d.z, d.blast, { debris: 12 });
    if (enemies) enemies.hitCircle(d.x, y, d.blast, 6, 'blast');
    if (bus) bus.emit('destroyed', { type: d.type, x: d.x, y: d.y, z: d.z, blast: d.blast });
  }

  // Big explosions on the lane set off whatever stands next to them.
  _onExplosion(e) {
    if (!this._record || e.z < -4 || e.size < 1.8) return;
    for (const d of this.destructibles) {
      if (!d.alive) continue;
      const distance = Math.hypot(e.x - d.x, e.y - (d.y + d.h * 0.5));
      if (distance < e.size * 0.9 + d.w * 0.5) this._damage(d, 2, 0.13);
    }
  }

  // ---------------------------------------------------------------- ambience
  _ambience(record, dt) {
    const plan = AMBIENCE[record.data.theme];
    const camera = this.ctx.camera;
    if (!plan || !camera || dt <= 0) return;
    const rng = this._rng;
    const cx = camera.position.x;
    const cy = camera.position.y;

    this._blast -= dt;
    if (this._blast <= 0 && this.ctx.fx) {
      this._blast = rng.range(plan.blast[0], plan.blast[1]);
      const z = rng.range(-56, -32);
      this.ctx.fx.explode(cx + rng.range(-0.62, 0.62) * -z, Math.max(1, cy - 3) + rng.range(0, 9), z, rng.range(plan.size[0], plan.size[1]), { debris: false, silent: true });
    }

    this._drip('notices', plan.notices, dt, () => this.emit('notice', {
      x: cx + rng.range(-8, 9), y: cy + rng.range(1.5, 4.5), z: rng.range(-6.5, 0.6), vx: rng.range(-1.4, 0.4), vy: -0.3, count: 1,
    }));
    this._drip('tags', plan.tags, dt, () => this.emit('priceTag', {
      x: cx + rng.range(-7, 8), y: cy + rng.range(1.5, 4), z: rng.range(-5, 0.4), vx: rng.range(-1.5, 0.5), count: 1,
    }));
    this._drip('embers', plan.embers, dt, () => this.emit('ember', {
      x: cx + rng.range(-8, 8), y: cy + rng.range(-2.6, 1.5), z: rng.range(-6, 1), vx: rng.range(-0.6, 0.6), vy: rng.range(0.4, 1.2), count: 1,
    }));
    this._drip('mist', plan.mist, dt, () => this.emit('steam', {
      x: cx + rng.range(-12, 12), y: Math.max(-3, cy - rng.range(3.4, 6)), z: rng.range(-9, -4.2), vx: rng.range(-0.3, 0.3), vy: 0.35, count: 1, size: rng.range(2, 3.4), life: 3.2, spread: 0.2, gravity: 0,
    }));
    if (record.falls.length) {
      this._drip('falls', 16, dt, () => {
        const fall = record.falls[rng.int(0, record.falls.length - 1)];
        if (Math.abs(fall.x - cx) > 16 || cy > 11) return;
        const x = fall.x + rng.range(-0.5, 0.5) * fall.w;
        this.emit('steam', { x, y: fall.y + 0.3, z: fall.z, vy: 1.1, spread: 0.8, count: 1, size: 1.3, life: 1.1 });
        this.emit('water', { x, y: fall.y + 0.2, z: fall.z, vy: 3.4, spread: 1.6, count: 2 });
      });
    }
  }

  _drip(key, rate, dt, action) {
    if (rate <= 0) return;
    this._drops[key] += rate * dt;
    while (this._drops[key] >= 1) {
      this._drops[key] -= 1;
      action();
    }
  }

  // ---------------------------------------------------------------- small services for the hazards
  isNear(x, distance) {
    const camera = this.ctx.camera;
    return !camera || Math.abs(camera.position.x - x) < distance;
  }

  emit(type, options) {
    if (this.ctx.particles) this.ctx.particles.emit(type, options);
  }

  sound(name, x, gain = 1) {
    if (this.ctx.audio) this.ctx.audio.sfx(name, { x, gain });
  }

  flash(position, color, intensity, seconds) {
    if (this.ctx.pipeline) this.ctx.pipeline.flashLight(position, color, intensity, seconds);
  }

  shake(amount) {
    const rig = this.ctx.rig || this.ctx.cameraRig;
    if (rig) rig.shake(amount);
  }
}