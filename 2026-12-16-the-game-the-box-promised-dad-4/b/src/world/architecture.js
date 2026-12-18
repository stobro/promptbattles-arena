// Kit for the city in the painting: pale ribbed domes, stepped violet towers, the citadel.
//
// Every builder returns a THREE.Group standing on y = 0 with userData.bounds (Box3 in the
// local space of the group). Shapes are built once per variant and shared: asking for forty
// towers costs a handful of geometries. Sizes are exact, because shared shapes are scaled.
//
// opts.detail   'near' (default) or 'far', which leaves out railings, stairs and fittings
// opts.variant  picks one look instead of leaving it to the seeded Rng
//
// Anything that moves has userData.tick and is driven by updateProps() of props.js.

import * as THREE from 'three';
import { Rng, TAU, lerp, clamp } from '../core/math.js';
import {
  lathe, taperTube, roundedPath, bevelBox, extrudePanel, superEllipsoid, place, tileUV, projectUV,
} from '../render/geometry.js';
import { PartKit, Parts, rod, hoop, orient, archPoints, createFrond } from './props.js';

const WALL_TILE = 9;            // metres covered by one tile of wall texture

// ================================================================ shared pieces
const walls = (geometry, metres = WALL_TILE) => projectUV(geometry, metres);

const box = (w, h, d, x, y, z, r = 0.12, segments = 2) =>
  place(bevelBox(w, h, d, r, segments), { p: [x, y, z] });

// Round wall with whole windows all the way round.
function windowBand(r0, r1, y, h, segments = 40) {
  const geometry = lathe([[r0, y], [r1, y + h]], segments, { smooth: true });
  const circumference = TAU * (r0 + r1) * 0.5;
  return tileUV(geometry, Math.max(1, Math.round(circumference / 7.8)), Math.max(1, Math.round(h / 1.15)) / 8);
}

// Flat ring with a rounded outer edge: cornices, decks, walkways.
function deckRing(inner, outer, y, t, segments = 40) {
  const b = t * 0.3;
  const geometry = lathe([
    [inner, y], [outer - b, y], [outer, y + b], [outer, y + t - b], [outer - b, y + t], [inner, y + t],
  ], segments);
  return tileUV(geometry, Math.max(1, Math.round((TAU * outer) / 6)), 1);
}

function domeProfile(r, h, y = 0, count = 14) {
  const points = [];
  for (let i = 0; i <= count; i++) {
    const a = (i / count) * Math.PI * 0.5;
    points.push([i === count ? 0 : Math.cos(a) * r, y + Math.sin(a) * h]);
  }
  return points;
}

const domeShell = (r, h, y, segments, ribs = 3) =>
  tileUV(lathe(domeProfile(r, h, y), segments, { smooth: true }), ribs, 1);

function ringRail(parts, r, y, posts, { height = 0.9, thick = 0.05, material = 'plaster', from = 0, to = TAU } = {}) {
  for (let i = 0; i < posts; i++) {
    const a = lerp(from, to, i / posts);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    parts.add(material, rod([x, y, z], [x, y + height, z], thick, 5));
  }
  parts.add(material, hoop(r, thick * 1.2, { y: y + height, seg: 48, radial: 6 }));
  parts.add(material, hoop(r, thick * 0.8, { y: y + height * 0.5, seg: 48, radial: 5 }));
}

// Outline of a flight of stairs that climbs towards +x.
function stairOutline(run, rise, count, thick = 0.5) {
  const points = [[0, 0]];
  const dx = run / count;
  const dy = rise / count;
  for (let i = 0; i < count; i++) {
    points.push([i * dx, (i + 1) * dy], [(i + 1) * dx, (i + 1) * dy]);
  }
  points.push([run, Math.max(dy * 0.2, rise - thick)]);
  points.push([Math.min(run * 0.8, (run * thick) / rise), 0]);
  return points;
}

const stairs = (run, rise, count, width, thick) =>
  walls(extrudePanel(stairOutline(run, rise, count, thick), width, 0.02), 5);

function beacon(parts, x, y, z, r = 0.12) {
  parts.add('steelDark', lathe([[r * 0.8, 0], [r * 0.8, r], [0, r]], 10), { p: [x, y, z] });
  parts.add('warning', superEllipsoid(r, r, r, 1, 1, 10), { p: [x, y + r * 1.7, z] });
}

// ================================================================ dome
function domeParts(parts, rng, r, { detail = 'near', body = 'domeRib' } = {}) {
  const near = detail === 'near';
  const segments = near ? 56 : 28;
  const drum = r * 0.42;
  const height = r * 0.84;

  parts.add('plasterViolet', tileUV(lathe([[r * 1.2, -0.6], [r * 1.18, 0.1], [r * 1.1, 0.34], [r * 1.03, 0.34]], segments), 6, 0.3));
  parts.add('windows', windowBand(r * 1.04, r * 1.02, 0.3, drum - 0.3, segments));
  parts.add('plaster', deckRing(r * 0.94, r * 1.13, drum, r * 0.07, segments));
  parts.add(body, domeShell(r, height, drum + r * 0.06, segments, 3));

  // Lantern
  const top = drum + r * 0.06 + height;
  parts.add('lampWarm', lathe([[r * 0.13, top - r * 0.06], [r * 0.13, top + r * 0.1]], 16, { smooth: true }));
  parts.add('plaster', deckRing(0, r * 0.2, top - r * 0.05, r * 0.05, 24));
  parts.add('domeMustard', lathe([[r * 0.2, top + r * 0.1], [r * 0.19, top + r * 0.14], [r * 0.1, top + r * 0.23], [0.04, top + r * 0.28], [0.03, top + r * 0.5], [0, top + r * 0.52]], 20, { smooth: 50 }));
  if (!near) return;

  // Raised ribs, with one ring tying them together
  const base = drum + r * 0.06;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU + 0.13;
    const path = [];
    for (let k = 0; k <= 9; k++) {
      const b = (k / 9) * Math.PI * 0.46;
      path.push([Math.cos(a) * Math.cos(b) * r * 1.004, base + Math.sin(b) * height * 1.004, Math.sin(a) * Math.cos(b) * r * 1.004]);
    }
    parts.add('plaster', taperTube(path, [r * 0.026, r * 0.014], 6, { linear: true, caps: false }));
  }
  const tie = 0.62;
  parts.add('plaster', hoop(Math.cos(tie) * r * 1.006, r * 0.022, { y: base + Math.sin(tie) * height, seg: 56, radial: 6 }));

  // Portholes between the ribs
  for (let i = 0; i < 12; i++) {
    if (rng.next() < 0.3) continue;
    const a = ((i + 0.5) / 12) * TAU + 0.13;
    const b = 0.33;
    const normal = new THREE.Vector3(Math.cos(a) * Math.cos(b) / r, Math.sin(b) / height, Math.sin(a) * Math.cos(b) / r).normalize();
    const p = [Math.cos(a) * Math.cos(b) * r, base + Math.sin(b) * height, Math.sin(a) * Math.cos(b) * r];
    const size = r * 0.075;
    parts.add('brass', orient(lathe([[size * 0.8, -0.05], [size * 1.25, -0.02], [size * 1.25, 0.06], [size * 0.95, 0.1], [size * 0.8, 0.05]], 18), p, normal));
    parts.add(rng.next() < 0.6 ? 'lampWarm' : 'lens', orient(lathe([[size * 0.9, 0], [size * 0.6, 0.035], [0, 0.05]], 16, { smooth: true }), p, normal));
  }

  // Porch towards the street
  const w = Math.min(1.7, r * 0.4);
  const h = Math.min(2.3, drum * 1.12);
  const z = r * 1.03;
  parts.add('plaster', walls(extrudePanel({ outline: archPoints(w * 1.5, h * 1.18), holes: [archPoints(w, h, 0, 0.04)] }, 0.9, 0.06), 5), { p: [0, 0, z + 0.2] });
  parts.add('doorPaint', walls(extrudePanel(archPoints(w * 0.98, h), 0.1, 0.02), 1.4), { p: [0, 0, z + 0.02] });
  parts.add('lampWarm', superEllipsoid(0.11, 0.11, 0.11, 1, 1, 12), { p: [0, h * 1.05, z + 0.74] });
  parts.add('concrete', walls(bevelBox(w * 1.8, 0.2, 1.5, 0.05, 2), 4), { p: [0, 0.02, z + 0.7] });

  // Cornice railing and two lamps
  ringRail(parts, r * 1.1, drum + r * 0.07, 32, { height: 0.55, thick: 0.028 });
}

// ================================================================ stepped tower
function towerParts(parts, rng, w, h, tiers, { detail = 'near' } = {}) {
  const near = detail === 'near';
  const weights = Array.from({ length: tiers }, (_, i) => lerp(1.25, 0.8, i / Math.max(1, tiers - 1)) * rng.range(0.9, 1.12));
  const sum = weights.reduce((a, b) => a + b, 0);
  const roof = h * 0.12;
  let tw = w;
  let td = w * 0.74;
  let ox = 0;
  let oz = 0;
  let y = 0;
  let direction = rng.sign();
  const bevel = near ? 4 : 1;

  parts.add('plasterViolet', walls(bevelBox(w * 1.12, 1.5, td * 1.14, 0.3, bevel)), { p: [0, 0.1, 0] });

  for (let i = 0; i < tiers; i++) {
    const th = (weights[i] / sum) * (h - roof);
    const front = oz + td / 2;
    parts.add(i % 3 === 2 ? 'plasterViolet' : 'windows', walls(box(tw, th + 0.2, td, ox, y + th / 2, oz, Math.min(0.55, td * 0.12), bevel)));
    if (i % 3 === 2) {
      // A blank storey with one long lit window
      parts.add('steelDark', box(tw * 0.74, th * 0.34, 0.16, ox, y + th * 0.55, front, 0.06, 1));
      parts.add('lampWarm', box(tw * 0.7, th * 0.1, 0.12, ox, y + th * 0.6, front + 0.06, 0.04, 1));
    }

    const deck = y + th;
    parts.add('plaster', walls(box(tw + 0.9, 0.34, td + 0.9, ox, deck, oz, 0.12, near ? 3 : 1), 6));

    if (near) {
      parts.add('plasterViolet', walls(box(tw + 0.4, 0.22, td + 0.4, ox, deck - 0.26, oz, 0.08, 2), 6));
      // Balcony rail along the street side
      const rail = front + 0.36;
      const left = ox - tw / 2 - 0.3;
      const right = ox + tw / 2 + 0.3;
      const count = Math.max(4, Math.round((right - left) / 0.9));
      for (let k = 0; k <= count; k++) {
        const x = lerp(left, right, k / count);
        parts.add('plaster', rod([x, deck + 0.1, rail], [x, deck + 0.95, rail], 0.04, 5));
      }
      parts.add('plaster', rod([left, deck + 0.95, rail], [right, deck + 0.95, rail], 0.065, 6));
      parts.add('plaster', rod([left, deck + 0.55, rail], [right, deck + 0.55, rail], 0.035, 5));

      // Outside stairs, left and right in turn
      if (i < tiers - 1) {
        const run = Math.min(tw * 0.72, th * 1.35);
        const flight = stairs(run, th, Math.max(6, Math.round(th / 0.32)), 1, 0.55);
        place(flight, { p: [0, y + 0.15, 0] });
        if (direction < 0) place(flight, { r: [0, Math.PI, 0] });
        place(flight, { p: [ox - direction * run * 0.5, 0, front + 0.72] });
        parts.add('plaster', flight);
        const a = ox - direction * run * 0.5;
        parts.add('brass', rod([a, y + 1.05, front + 1.18], [a + direction * run, deck + 1, front + 1.18], 0.04, 6));
        direction = -direction;
      }
      // Awnings over the odd door
      if (rng.next() < 0.6) {
        const x = ox + rng.range(-0.3, 0.3) * tw;
        parts.add(rng.next() < 0.5 ? 'domeMustard' : 'domeOrange', tileUV(bevelBox(1.5, 0.08, 1, 0.03, 2), 0.5), { p: [x, y + Math.min(2.5, th * 0.82), front + 0.36], r: [0.36, 0, 0] });
      }
      parts.add('lampWarm', superEllipsoid(0.1, 0.1, 0.1, 1, 1, 10), { p: [left + 0.1, deck + 1.08, rail] });
      parts.add('lampWarm', superEllipsoid(0.1, 0.1, 0.1, 1, 1, 10), { p: [right - 0.1, deck + 1.08, rail] });
    }

    // Round stair tower leaning against one corner
    if (i === 0 || (i === 2 && near)) {
      const side = i === 0 ? 1 : -1;
      const r = tw * 0.15;
      const x = ox + side * tw * 0.47;
      const z = front - r * 0.2;
      const top = deck + th * 0.24;
      parts.add('windows', windowBand(r, r, y, top - y, near ? 28 : 14), { p: [x, 0, z] });
      parts.add('plaster', deckRing(0, r * 1.16, top, 0.22, near ? 28 : 14), { p: [x, 0, z] });
      parts.add(i === 0 ? 'domeMustard' : 'domeViolet', domeShell(r * 1.02, r * 0.95, top + 0.2, near ? 28 : 14, 2), { p: [x, 0, z] });
      parts.add('brass', rod([x, top + r, z], [x, top + r * 2.1, z], [0.05, 0.015], 6));
    }

    y = deck;
    const next = tw * rng.range(0.72, 0.82);
    ox += rng.range(-0.34, 0.34) * (tw - next);
    const nextDepth = td * 0.8;
    oz -= (td - nextDepth) * 0.24;
    tw = next;
    td = nextDepth;
  }

  // Roof garden of the engineering kind
  const r = Math.min(tw, td) * 0.42;
  parts.add('windows', windowBand(r, r, y, roof * 0.3, near ? 32 : 16), { p: [ox, 0, oz] });
  parts.add('plaster', deckRing(0, r * 1.14, y + roof * 0.3, 0.2, near ? 32 : 16), { p: [ox, 0, oz] });
  parts.add(rng.pick(['domeRib', 'domeMustard', 'domeViolet']), domeShell(r, roof * 0.55, y + roof * 0.3 + 0.15, near ? 36 : 18, 2), { p: [ox, 0, oz] });
  const mast = y + roof * 0.85;
  parts.add('steel', rod([ox, mast - 0.2, oz], [ox, mast + h * 0.09, oz], [0.09, 0.03], 7));
  beacon(parts, ox, mast + h * 0.09, oz, 0.11);

  if (near) {
    // Down-pipes and a lit shop sign nobody has switched off
    const x = -w * 0.43;
    const z = w * 0.37 + 0.16;
    const pipeTop = (weights[0] / sum) * (h - roof) - 0.2;
    parts.add('pipe', tileUV(taperTube(roundedPath([[x, 0, z], [x, pipeTop * 0.6, z], [x + 0.6, pipeTop * 0.75, z], [x + 0.6, pipeTop, z]], 0.3), 0.11, 10, { linear: true }), 1, pipeTop / 2.5));
    parts.add(rng.next() < 0.5 ? 'neonViolet' : 'neonTeal', box(0.14, pipeTop * 0.5, 0.1, w * 0.2, pipeTop * 0.5, w * 0.37 + 0.08, 0.04, 1));
  }
}

// ================================================================ citadel
const BUTTRESSES = [0.42, 1.07, 2.07, 2.72, 3.5, 4.2, 4.95, 5.75];

function citadelParts(parts, rng) {
  // Flared foot
  parts.add('plasterViolet', tileUV(lathe([[25, -3], [23, 0], [20, 3.6], [17.4, 7.2], [15, 11], [14, 13]], 72, { smooth: true }), 14, 2));
  parts.add('plaster', deckRing(18, 24.6, 0, 0.9, 72));
  parts.add('plaster', deckRing(14, 18.7, 6.2, 0.6, 72));
  parts.add('windowsBright', windowBand(18.35, 17.9, 4.4, 1.3, 72));

  // Sloping buttresses, the strongest lines of the painting
  for (const a of BUTTRESSES) {
    const rotate = { r: [0, -a, 0] };
    const slab = walls(extrudePanel([[10, 13.6], [14.8, 13.6], [16.2, 12.5], [31.5, -2.6], [19, -2.6]], 3.5, 0.28), 8);
    parts.add('plaster', slab, rotate);
    const slope = Math.atan2(-15.1, 15.3);
    for (const side of [-1, 1]) {
      const trim = place(bevelBox(20.6, 0.4, 0.5, 0.12, 2), { p: [24, 5.1, side * 1.5], r: [0, 0, slope] });
      parts.add('plasterViolet', walls(trim, 6), rotate);
    }
    for (let k = 0; k < 4; k++) {
      const t = 0.16 + k * 0.2;
      const slit = place(bevelBox(1.5, 0.16, 0.7, 0.06, 1), {
        p: [lerp(16.2, 31.5, t) + 0.02, lerp(12.5, -2.6, t) + 0.04, 0], r: [0, 0, slope],
      });
      parts.add(k % 2 ? 'steelDark' : 'lampWarm', slit, rotate);
    }
    parts.add('domeMustard', domeShell(0.9, 0.8, 13.6, 20, 1), { p: [Math.cos(a) * 13.4, 0, Math.sin(a) * 13.4] });
  }

  // Shingled skirt and stacked ring decks
  parts.add('domeViolet', tileUV(lathe([[16.7, 12.7], [17, 13.1], [12.4, 16.4], [11.4, 16.5]], 72), 9, 1));
  parts.add('lampWarm', hoop(16.5, 0.09, { y: 12.75, seg: 72, radial: 6 }));
  const decks = [
    { r: 11.4, y: 16.4, h: 3.4, deck: 13.5, material: 'windows' },
    { r: 9.6, y: 20.2, h: 2.8, deck: 11.4, material: 'windowsBright' },
    { r: 7.3, y: 23.4, h: 2.5, deck: 9.4, material: 'windows' },
    { r: 5.1, y: 26.3, h: 2.1, deck: 6.4, material: 'windowsBright' },
  ];
  for (const d of decks) {
    parts.add(d.material, windowBand(d.r, d.r * 0.98, d.y, d.h, 60));
    const top = d.y + d.h;
    parts.add('plasterViolet', tileUV(lathe([[d.r * 0.95, top - 0.7], [d.deck - 0.5, top]], 60, { smooth: true }), 8, 0.4));
    parts.add('plaster', deckRing(d.r * 0.5, d.deck, top, 0.42, 60));
    ringRail(parts, d.deck - 0.25, top + 0.42, Math.round(d.deck * 3), { height: 0.8, thick: 0.05 });
    const pods = Math.round(d.deck * 0.8);
    for (let i = 0; i < pods; i++) {
      if (rng.next() < 0.45) continue;
      const a = (i / pods) * TAU + rng.range(-0.1, 0.1);
      const r = d.r + (d.deck - d.r) * 0.35;
      const s = rng.range(0.45, 0.8);
      parts.add(rng.pick(['domeMustard', 'domeRib', 'plasterGold']), domeShell(s, s * 0.9, top + 0.4, 16, 1), { p: [Math.cos(a) * r, 0, Math.sin(a) * r] });
    }
  }

  // Saucer and crown
  parts.add('domeMustard', tileUV(lathe([[5, 28.6], [7.5, 29.5], [7.9, 29.9], [7.5, 30.3], [5.6, 30.9], [4.6, 31]], 60, { smooth: 40 }), 4, 1));
  parts.add('lampWarm', hoop(7.82, 0.1, { y: 29.7, seg: 60, radial: 6 }));
  parts.add('windowsBright', windowBand(4.5, 4.4, 30.9, 1.2, 48));
  parts.add('plaster', deckRing(3, 5, 32.1, 0.3, 48));
  parts.add('domeRib', domeShell(4.3, 2.5, 32.3, 48, 2));
  parts.add('brass', lathe([[0.8, 34.6], [0.8, 35.1], [0.4, 35.4], [0.16, 36], [0.06, 39], [0, 39.1]], 18));
  beacon(parts, 0, 39, 0, 0.2);
  for (const [x, z, height] of [[2.9, 1.4, 4.2], [-2.6, 2, 3.2], [3.3, -1.2, 2.6]]) {
    parts.add('steel', rod([x, 32.2, z], [x, 32.2 + height, z], [0.1, 0.04], 6));
    parts.add('neonRed', superEllipsoid(0.13, 0.13, 0.13, 1, 1, 8), { p: [x, 32.3 + height, z] });
  }
  parts.add('paintWhite', walls(bevelBox(1.9, 1, 0.06, 0.02, 1), 3), { p: [3.9, 35.8, 1.4] });

  // Square service tower on the right, with its scaffolding
  const tx = 13.6;
  const tz = 5;
  parts.add('plasterViolet', walls(box(7.4, 8, 6.6, tx, 11, tz, 0.5, 3)));
  for (let i = 0; i < 5; i++) {
    const s = 1 - i * 0.07;
    const y = 15 + i * 3.2;
    parts.add(i % 2 ? 'windowsBright' : 'windows', walls(box(6 * s, 3.1, 5.4 * s, tx, y + 1.5, tz, 0.35, 3)));
    parts.add('plaster', walls(box(6.8 * s + 0.6, 0.34, 6.2 * s + 0.5, tx, y + 3.1, tz, 0.12, 2), 6));
    const x0 = tx + 3 * s;
    const x1 = x0 + 4.6 - i * 0.35;
    const z1 = tz + 2.6 * s;
    parts.add('brass', rod([x0, y + 3.1, z1], [x1, y + 3.1, z1], 0.1, 6));
    parts.add('brass', rod([x0, y + 3.1, z1 - 2.4], [x1, y + 3.1, z1 - 2.4], 0.1, 6));
    parts.add('brass', rod([x0, y + 0.8, z1], [x1, y + 3.1, z1], 0.07, 6));
    parts.add('catwalk', tileUV(box(x1 - x0, 0.12, 2.5, (x0 + x1) / 2, y + 3.2, z1 - 1.2, 0.04, 1), 2, 1));
    if (i > 0) parts.add('brass', rod([x1 - 0.2, y - 0.1, z1], [x1 - 0.2, y + 3.1, z1], 0.09, 6));
  }
  const crane = 31.6;
  parts.add('machineMustard', rod([tx, crane, tz], [tx, crane + 3, tz], 0.26, 8));
  parts.add('machineMustard', rod([tx - 2.6, crane + 2.6, tz], [tx + 7.5, crane + 3.2, tz], [0.24, 0.12], 8));
  parts.add('steel', rod([tx, crane + 4.2, tz], [tx + 6.8, crane + 3.2, tz], 0.04, 4));
  parts.add('steel', rod([tx + 7, crane + 3.1, tz], [tx + 7, crane - 1.6, tz], 0.04, 4));
  beacon(parts, tx, crane + 3, tz, 0.16);

  // Glass egg on the left, held in a cup
  const egg = [-12.8, 20.4, 5.4];
  parts.add('glassGreen', superEllipsoid(2.9, 3.5, 2.9, 1, 1, 32), { p: egg });
  for (let i = 0; i < 6; i++) {
    const loop = new THREE.TorusGeometry(1, 0.03, 6, 40);
    parts.add('plaster', loop, { p: egg, r: [0, (i / 6) * Math.PI, 0], s: [2.94, 3.54, 2.94] });
  }
  for (const k of [-0.55, 0, 0.55]) {
    parts.add('plaster', hoop(2.94 * Math.sqrt(1 - k * k), 0.1, { y: 0, seg: 40, radial: 6 }), { p: [egg[0], egg[1] + k * 3.5, egg[2]] });
  }
  parts.add('plasterViolet', tileUV(lathe([[1.5, 12], [1.1, 14.4], [2.2, 16.8], [2.7, 18.2], [2.2, 18.3]], 32), 2, 1), { p: [egg[0], 0, egg[2]] });
  parts.add('lampWarm', superEllipsoid(0.8, 0.8, 0.8, 1, 1, 16), { p: [egg[0], egg[1] - 1.6, egg[2]] });

  // Round wells at the foot
  for (const [x, z, r, y] of [[-19.5, 14, 3.4, 5], [20.5, 13, 2.8, 4]]) {
    parts.add('windows', windowBand(r, r * 0.97, -1, y, 36), { p: [x, 0, z] });
    parts.add('plaster', tileUV(lathe([[r, y - 1], [r * 1.18, y - 0.4], [r * 1.18, y + 0.3], [r * 0.82, y + 0.3], [r * 0.74, y - 0.8]], 36), 4, 1), { p: [x, 0, z] });
    parts.add('energyOrange', lathe([[r * 0.8, y - 0.7], [0, y - 0.6]], 32), { p: [x, 0, z] });
  }

  // Grand stairs to the front gate
  parts.add('plaster', stairs(14, 8.4, 28, 5.4, 2.4), { p: [0, -1.6, 31.5], r: [0, Math.PI / 2, 0] });
  for (const side of [-1, 1]) {
    parts.add('plasterViolet', rod([side * 3, -0.6, 31.5], [side * 3, 7.6, 17.6], 0.36, 8));
    parts.add('lampWarm', superEllipsoid(0.3, 0.3, 0.3, 1, 1, 12), { p: [side * 3, 0.2, 31.4] });
  }
  parts.add('plaster', walls(extrudePanel({ outline: archPoints(6.4, 6.2), holes: [archPoints(3.6, 4.6, 0, 0.1)] }, 2.2, 0.16), 6), { p: [0, 6.7, 16.6] });
  parts.add('lampWarm', extrudePanel(archPoints(3.4, 4.5), 0.12, 0.02), { p: [0, 6.7, 15.9] });
  for (let i = -2; i <= 2; i++) parts.add('steelDark', box(0.16, 4.2, 0.16, i * 0.62, 8.7, 16.2, 0.04, 1));

  // A collar of small domes
  for (let i = 0; i < 13; i++) {
    const a = (i / 13) * TAU + 0.2;
    if (Math.abs(a - Math.PI / 2) < 0.28) continue;
    const r = rng.range(1.5, 2.7);
    const at = { p: [Math.cos(a) * 27.5, 0, Math.sin(a) * 27.5] };
    parts.add('windows', windowBand(r, r, -1.4, r * 0.5 + 1.4, 24), at);
    parts.add('plaster', deckRing(0, r * 1.12, r * 0.5, 0.2, 24), at);
    parts.add(rng.pick(['domeRib', 'domeMustard', 'domeViolet', 'domeRib']), domeShell(r, r * 0.85, r * 0.5 + 0.16, 28, 2), at);
  }
}

// ================================================================ arcade
function arcadeParts(parts, rng, length, height, { detail = 'near' } = {}) {
  const near = detail === 'near';
  const bays = Math.max(2, Math.round(length / 2.8));
  const bay = length / bays;
  const twoRows = height > 5;
  const lower = twoRows ? height * 0.56 : height * 0.82;
  const depth = 3.4;
  const holes = [];
  for (let i = 0; i < bays; i++) {
    const x = -length / 2 + (i + 0.5) * bay;
    holes.push(archPoints(bay * 0.66, lower * 0.86, x, 0.2));
    if (twoRows) {
      for (const side of [-1, 1]) holes.push(archPoints(bay * 0.28, height * 0.24, x + side * bay * 0.21, lower + height * 0.08, 6));
    }
  }
  const outline = [[-length / 2, -0.8], [length / 2, -0.8], [length / 2, height], [-length / 2, height]];
  parts.add('plaster', walls(extrudePanel({ outline, holes }, 0.55, 0.07), 6));
  parts.add('windowsBright', walls(box(length - 0.2, height, 0.3, 0, height / 2 - 0.4, -depth, 0.05, 1), 10));
  parts.add('plasterViolet', walls(box(length, 0.3, depth + 0.3, 0, -0.05, -depth / 2, 0.06, 1), 5));
  if (twoRows) parts.add('plasterViolet', walls(box(length - 0.2, 0.24, depth, 0, lower + 0.1, -depth / 2, 0.06, 1), 5));
  for (const side of [-1, 1]) {
    parts.add('plasterViolet', walls(box(0.4, height + 0.8, depth, side * (length / 2 - 0.2), height / 2 - 0.4, -depth / 2, 0.08, 1)));
  }
  parts.add('plaster', walls(box(length + 0.6, 0.36, depth + 1, 0, height + 0.1, -depth / 2, 0.13, 3), 6));
  if (twoRows) parts.add('plaster', walls(box(length + 0.2, 0.22, 0.4, 0, lower + 0.06, 0.28, 0.08, 2), 6));

  // Every bay wears its own little vault
  for (let i = 0; i < bays; i++) {
    const x = -length / 2 + (i + 0.5) * bay;
    const r = bay * (i % 2 ? 0.33 : 0.43);
    parts.add(i % 2 ? 'domeMustard' : 'domeRib', domeShell(r, r * 0.86, height + 0.24, near ? 28 : 14, 2), { p: [x, 0, -depth / 2] });
    if (near) {
      parts.add('brass', rod([x, height + r, -depth / 2], [x, height + r * 1.7, -depth / 2], [0.05, 0.012], 6));
      parts.add('steelDark', rod([x, lower * 0.86, -0.9], [x, lower * 0.66, -0.9], 0.02, 4));
      parts.add('lampWarm', superEllipsoid(0.14, 0.17, 0.14, 1, 1, 12), { p: [x, lower * 0.62, -0.9] });
    }
  }
  if (near) {
    for (let i = 0; i <= bays; i++) {
      const x = clamp(-length / 2 + i * bay, -length / 2 + 0.24, length / 2 - 0.24);
      const top = lower * 0.6;
      parts.add('plaster', lathe([
        [0.3, -0.4], [0.3, 0.16], [0.23, 0.24], [0.2, 0.34], [0.18, top - 0.22], [0.24, top - 0.12], [0.31, top], [0.31, top + 0.14], [0, top + 0.14],
      ], 16), { p: [x, 0, 0.3] });
    }
  }
}

// ================================================================ greenhouse
function greenhouseParts(parts, rng, r) {
  const h = r * 1.35;
  const y = h * 0.82;
  parts.add('plaster', tileUV(lathe([[r * 1.05, -0.5], [r * 1.05, 0.35], [r * 0.98, 0.5], [r * 0.78, 0.5], [r * 0.76, 0.2]], 40), 4, 0.4));
  parts.add('rust', tileUV(lathe([[r * 0.8, 0.3], [0, 0.42]], 28), 2));
  parts.add('glassGreen', superEllipsoid(r, h, r, 1, 1, 40), { p: [0, y, 0] });
  for (let i = 0; i < 7; i++) {
    parts.add('plaster', new THREE.TorusGeometry(1, 0.018, 6, 48), { p: [0, y, 0], r: [0, (i / 7) * Math.PI, 0], s: [r * 1.005, h * 1.005, r * 1.005] });
  }
  for (const k of [-0.45, 0, 0.45, 0.8]) {
    parts.add('plaster', hoop(r * 1.005 * Math.sqrt(1 - k * k), r * 0.022, { y: y + k * h, seg: 48, radial: 6 }));
  }
  parts.add('brass', lathe([[r * 0.16, y + h - 0.06], [r * 0.12, y + h + 0.1], [0.04, y + h + 0.2], [0, y + h + 0.7]], 14));
  parts.add('lampWarm', superEllipsoid(0.16, 0.16, 0.16, 1, 1, 12), { p: [0, y + h * 0.62, 0] });
  // What is left of the botanical garden
  for (let p = 0; p < 4; p++) {
    const a = (p / 4) * TAU + 0.5;
    const d = p === 0 ? 0 : r * 0.42;
    const base = [Math.cos(a) * d, 0.4, Math.sin(a) * d];
    const stem = p === 0 ? r * 0.75 : r * rng.range(0.15, 0.35);
    parts.add('palmBark', tileUV(rod(base, [base[0], base[1] + stem, base[2]], [0.1, 0.07], 8), 1, 0.6));
    for (let k = 0; k < 7; k++) {
      const frond = createFrond(r * rng.range(0.42, 0.56), r * 0.16, { lift: rng.range(0.6, 1), droop: 0.95, leaflets: 9, seed: p * 17 + k });
      parts.add(k % 3 ? 'palmLeaf' : 'palmLeafDark', frond, { p: [base[0], base[1] + stem, base[2]], r: [0, (k / 7) * TAU + p, 0] });
    }
  }
}

// ================================================================ industry
function coolingParts(parts, rng, r, h, { detail = 'near' } = {}) {
  const near = detail === 'near';
  const seg = near ? 60 : 32;
  const foot = h * 0.1;
  const radius = (t) => r * (0.62 + 0.38 * ((t - 0.72) / 0.72) ** 2);
  const outside = [];
  const inside = [];
  for (let i = 0; i <= 16; i++) outside.push([radius(i / 16), lerp(foot, h, i / 16)]);
  for (let i = 16; i >= 9; i--) inside.push([radius(i / 16) - 0.3, lerp(foot, h, i / 16) - (i === 16 ? 0.02 : 0)]);
  parts.add('plasterViolet', tileUV(lathe([...outside, ...inside], seg, { smooth: 50 }), Math.round(r * 1.3), 4));
  for (const [t, material] of [[0.985, 'paintRed'], [0.9, 'paintWhite'], [0.5, 'plaster'], [0.02, 'plaster']]) {
    const y = lerp(foot, h, t);
    const rr = radius(t);
    parts.add(material, tileUV(lathe([[rr, y - 0.4], [rr + 0.16, y - 0.3], [rr + 0.16, y + 0.3], [rr, y + 0.4]], seg), 8, 0.2));
  }
  const legs = near ? 22 : 12;
  for (let i = 0; i < legs; i++) {
    for (const side of [-1, 1]) {
      const a = (i / legs) * TAU;
      const b = a + (side * Math.PI) / legs;
      parts.add('plaster', rod([Math.cos(a) * r * 1.05, -1, Math.sin(a) * r * 1.05], [Math.cos(b) * r * 0.99, foot + 0.2, Math.sin(b) * r * 0.99], 0.2, 6));
    }
  }
  parts.add('concrete', tileUV(lathe([[r * 1.2, -2], [r * 1.2, 0.5], [r * 1.12, 0.6], [r * 1.1, 0.1]], seg), 8, 0.5));
  parts.add('neonTeal', hoop(r * 0.96, 0.08, { y: foot + 0.1, seg, radial: 6 }));
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU + 0.6;
    beacon(parts, Math.cos(a) * radius(1), h + 0.1, Math.sin(a) * radius(1), 0.2);
  }
  if (near) {
    // Ladder that follows the waist
    for (let i = 0; i < 16; i++) {
      for (const x of [-0.3, 0.3]) {
        parts.add('brass', rod([x, outside[i][1], outside[i][0] + 0.2], [x, outside[i + 1][1], outside[i + 1][0] + 0.2], 0.05, 5));
      }
      for (let k = 0; k < 3; k++) {
        const t = k / 3;
        const y = lerp(outside[i][1], outside[i + 1][1], t);
        const z = lerp(outside[i][0], outside[i + 1][0], t) + 0.2;
        parts.add('brass', rod([-0.3, y, z], [0.3, y, z], 0.035, 4));
      }
    }
  }
}

const TANK_LOOKS = ['steel', 'pipeTeal', 'pipeGold', 'domeViolet'];

function tankParts(parts, rng, r, h, variant) {
  const seg = 44;
  const body = h - r * 0.5;
  parts.add('concrete', tileUV(lathe([[r * 1.14, -1], [r * 1.14, 0.3], [r * 1.06, 0.4], [0, 0.4]], seg), 4, 0.5));
  parts.add(TANK_LOOKS[variant % TANK_LOOKS.length], tileUV(lathe([[r, 0.3], [r, body]], seg, { smooth: true }), 4, Math.max(1, Math.round(body / 3.2))));
  parts.add('plasterViolet', domeShell(r, r * 0.5, body, seg, 2));
  for (const t of [0.06, 0.36, 0.68, 0.985]) {
    const y = lerp(0.4, body, t);
    parts.add('steelDark', tileUV(lathe([[r, y - 0.13], [r + 0.08, y - 0.1], [r + 0.08, y + 0.1], [r, y + 0.13]], seg), 6, 0.1));
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * TAU;
      parts.add('brass', superEllipsoid(0.05, 0.05, 0.05, 1, 1, 6), { p: [Math.cos(a) * (r + 0.09), y, Math.sin(a) * (r + 0.09)] });
    }
  }
  // Walkway and the ladder up to it
  const deck = body * 0.78;
  parts.add('catwalk', tileUV(deckRing(r, r + 0.75, deck, 0.1, seg), 3, 1));
  ringRail(parts, r + 0.7, deck + 0.1, 22, { height: 0.85, thick: 0.025, material: 'vanPaint' });
  const z = r + 0.34;
  for (const x of [-0.24, 0.24]) parts.add('vanPaint', rod([x - r * 0.3, 0.2, z], [x - r * 0.3, deck + 0.9, z], 0.035, 6));
  for (let y = 0.5; y < deck; y += 0.34) parts.add('vanPaint', rod([-0.24 - r * 0.3, y, z], [0.24 - r * 0.3, y, z], 0.024, 5));

  // Sight glass, gauge, relief pipe
  const gx = r * 0.42;
  const gz = Math.sqrt(r * r - gx * gx) + 0.1;
  parts.add('neonTeal', rod([gx, 1, gz], [gx, body * 0.46, gz], 0.06, 8));
  parts.add('chrome', rod([gx, 0.8, gz], [gx, body * 0.56, gz - 0.06], 0.085, 8));
  parts.add('brass', lathe([[0.26, 0], [0.28, 0.08], [0.22, 0.12], [0, 0.12]], 22), { p: [gx, body * 0.6, gz - 0.06], r: [Math.PI / 2, 0, 0] });
  parts.add('paintWhite', lathe([[0.21, 0], [0, 0.005]], 20), { p: [gx, body * 0.6, gz + 0.07], r: [Math.PI / 2, 0, 0] });
  parts.add('paintRed', bevelBox(0.02, 0.16, 0.012, 0.004, 1), { p: [gx + 0.04, body * 0.6 + 0.05, gz + 0.09], r: [0, 0, -0.7] });
  const top = h - 0.1;
  parts.add('pipe', tileUV(taperTube(roundedPath([[0, top - 0.2, 0], [0, top + 0.8, 0], [r * 1.35, top + 0.8, 0], [r * 1.35, 0, 0]], 0.5), 0.17, 12, { linear: true }), 1, (h + r * 2) / 2.5));
  beacon(parts, -r * 0.4, body + r * 0.45, 0, 0.1);

  // Stencilled number, bent round the shell
  const label = parts.mats.textures.label(`9-${'ABCDEFGH'[rng.int(0, 7)]}`, { w: 256, h: 128, bg: null, fg: '#fff3d8', wear: 0.6 });
  const arc = 1.7 / r;
  const decal = new THREE.CylinderGeometry(r + 0.015, r + 0.015, 0.95, 16, 1, true, -arc / 2, arc);
  parts.add(parts.mats.decal(label), decal, { p: [0, body * 0.52, 0] });
}

function antennaParts(parts, rng, h) {
  const foot = h * 0.055;
  const tip = 0.1;
  const legs = 3;
  const lattice = h * 0.8;
  const corner = (i, y) => {
    const a = (i / legs) * TAU + 0.4;
    const r = lerp(foot, tip, y / lattice);
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  };
  parts.add('concrete', tileUV(lathe([[foot * 1.7, -1], [foot * 1.7, 0.24], [foot * 1.5, 0.34], [0, 0.34]], 20), 1));
  const levels = Math.max(5, Math.round(h / 1.1));
  for (let i = 0; i < legs; i++) {
    parts.add('paintRed', rod(corner(i, 0), corner(i, lattice), [0.07, 0.04], 6));
    for (let k = 0; k < levels; k++) {
      const a = (k / levels) * lattice;
      const b = ((k + 1) / levels) * lattice;
      parts.add(k % 2 ? 'paintWhite' : 'paintRed', rod(corner(i, a), corner((i + 1) % legs, b), 0.026, 4));
      parts.add('paintWhite', rod(corner(i, b), corner((i + 1) % legs, b), 0.026, 4));
    }
  }
  parts.add('steel', rod([0, lattice - 0.2, 0], [0, h, 0], [0.055, 0.02], 7));
  beacon(parts, 0, h, 0, 0.12);
  for (const [t, size] of [[0.86, 0.9], [0.91, 0.65], [0.95, 0.42]]) {
    parts.add('steel', rod([-size, h * t, 0], [size, h * t, 0], 0.024, 5));
    for (const side of [-1, 1]) parts.add('steel', rod([side * size, h * t - 0.16, 0], [side * size, h * t + 0.16, 0], 0.018, 4));
  }
  for (const [t, a, size] of [[0.56, 0.9, 0.75], [0.7, 2.4, 0.52]]) {
    const normal = new THREE.Vector3(Math.cos(a), 0.25, Math.sin(a)).normalize();
    const at = new THREE.Vector3(0, h * t, 0).addScaledVector(normal, 0.5);
    parts.add('plaster', orient(lathe([[0, 0], [size * 0.5, size * 0.07], [size, size * 0.3], [size * 0.98, size * 0.34], [size * 0.48, size * 0.12], [0, size * 0.05]], 26, { smooth: 50 }), at, normal));
    const focus = at.clone().addScaledVector(normal, size * 0.55);
    parts.add('steel', rod([0, h * t, 0], focus, 0.03, 5));
    parts.add('domeMustard', superEllipsoid(0.07, 0.07, 0.07, 1, 1, 8), { p: focus });
  }
}

// Mustard pad of the painting: a fat dome on a glossy rim, balanced on a turned foot.
function domePadParts(parts, r) {
  const s = (list) => list.map(([a, b]) => [a * r, b * r]);
  parts.add('domeMustard', tileUV(lathe(domeProfile(r, r * 0.46, r * 0.46, 16), 56, { smooth: true }), 1, 1));
  parts.add('brass', tileUV(lathe(s([[0.94, 0.3], [1.02, 0.33], [1.045, 0.39], [1.03, 0.45], [0.99, 0.475]]), 56, { smooth: true }), 4, 0.2));
  parts.add('domeOrange', tileUV(lathe(s([[0.26, 0.12], [0.6, 0.18], [0.86, 0.25], [0.96, 0.31]]), 48, { smooth: true }), 2, 1));
  parts.add('brass', lathe(s([[0.42, -0.14], [0.42, 0.015], [0.4, 0.035], [0.24, 0.045], [0.3, 0.07], [0.3, 0.085], [0.19, 0.1], [0.27, 0.125], [0.27, 0.14]]), 32, { smooth: 40 }));
  parts.add('lampWarm', hoop(r * 0.66, r * 0.014, { y: r * 0.186, seg: 44, radial: 6 }));
  // Two raised seams, off centre, as the painter saw them
  for (const a of [0.9, 2.5, 4.3]) {
    const path = [];
    for (let k = 0; k <= 10; k++) {
      const b = (k / 10) * Math.PI * 0.5;
      path.push([Math.cos(a) * Math.cos(b) * r, r * 0.463 + Math.sin(b) * r * 0.46, Math.sin(a) * Math.cos(b) * r]);
    }
    parts.add('domeOrange', taperTube(path, r * 0.014, 6, { linear: true, caps: false }));
  }
  parts.add('brass', lathe(s([[0.09, 0.9], [0.09, 0.93], [0.05, 0.955], [0, 0.96]]), 16));
}

// ================================================================ skylines per theme
const SKYLINES = {
  title: { kinds: ['tower', 'dome', 'tower', 'arcade', 'tower', 'dome'], height: [12, 24], step: 13 },
  promenade: { kinds: ['tower', 'dome', 'tower', 'dome', 'arcade'], height: [12, 24], step: 13 },
  waterworks: { kinds: ['cooling', 'tower', 'tank', 'tower', 'cooling'], height: [18, 34], step: 15 },
  grid: { kinds: ['tower', 'dome', 'tower'], height: [14, 30], step: 19 },
  arena: { kinds: ['tower', 'tower', 'dome', 'tower'], height: [18, 36], step: 15 },
  home: { kinds: ['arcade', 'dome', 'tower', 'arcade'], height: [8, 15], step: 14 },
};

export const ARCHITECTURE_TYPES = [
  'dome', 'steppedTower', 'citadel', 'arcade', 'greenhouse', 'pipeRun', 'turret', 'antenna', 'domePad', 'coolingTower', 'tank',
];

// ================================================================ kit
export class ArchitectureKit extends PartKit {
  constructor(mats, rng) {
    super(mats, rng || new Rng(1987));
  }

  has(type) {
    return ARCHITECTURE_TYPES.includes(type);
  }

  // Same named arguments as in data/levels.js.
  create(type, opts = {}) {
    switch (type) {
      case 'dome': return this.dome(opts.r, opts);
      case 'steppedTower': return this.steppedTower(opts.w, opts.h, opts.tiers, opts);
      case 'citadel': return this.citadel(opts.scale, opts);
      case 'arcade': return this.arcade(opts.length, opts.height, opts);
      case 'greenhouse': return this.greenhouse(opts.r);
      case 'pipeRun': return this.pipeRun(opts.points, opts.r, opts);
      case 'turret': return this.turret(opts.s);
      case 'antenna': return this.antenna(opts.h);
      case 'domePad': return this.domePad(opts.r);
      case 'coolingTower': return this.coolingTower(opts.r, opts.h, opts);
      case 'tank': return this.tank(opts.r, opts.h, opts);
      default:
        console.warn(`ArchitectureKit: nothing called "${type}"`);
        return this.finish(new THREE.Group());
    }
  }

  dome(r = 4.5, { detail = 'near', variant, body } = {}) {
    const v = variant ?? this.rng.int(0, 3);
    const look = body || ['domeRib', 'domeRib', 'domeMustard', 'domeViolet'][v % 4];
    const size = r > 6 ? 7 : 4.5;
    const k = r / size;
    return this.cached(`dome/${size}/${v}/${look}/${detail}`, (parts, rng) => domeParts(parts, rng, size, { detail, body: look }), {
      scale: [k, k, k], cast: detail === 'near',
    });
  }

  steppedTower(w = 8, h = 16, tiers = 5, { detail = 'near', variant } = {}) {
    const v = variant ?? this.rng.int(0, 1);
    const qw = Math.max(4, Math.round(w / 2) * 2);
    const qh = Math.max(6, Math.round(h / 4) * 4);
    return this.cached(`tower/${qw}/${qh}/${tiers}/${v}/${detail}`, (parts, rng) => towerParts(parts, rng, qw, qh, tiers, { detail }), {
      scale: [w / qw, h / qh, w / qw], cast: detail === 'near',
    });
  }

  // About 63 m across and 39 m high at scale 1.
  citadel(scale = 1, { cast = false } = {}) {
    return this.cached('citadel', (parts, rng) => citadelParts(parts, rng), { scale: [scale, scale, scale], cast });
  }

  // Centred on its origin; the front wall stands on z = 0, the building lies behind it.
  arcade(length = 14, height = 5.5, { detail = 'near' } = {}) {
    return this.cached(`arcade/${length}/${height}/${detail}`, (parts, rng) => arcadeParts(parts, rng, length, height, { detail }), {
      cast: detail === 'near',
    });
  }

  greenhouse(r = 2.6) {
    const k = r / 2.6;
    return this.cached('greenhouse', (parts, rng) => greenhouseParts(parts, rng, 2.6), { scale: [k, k, k] });
  }

  // points are local [x, y, z]. Corners get a bend, long runs get collars and hangers.
  pipeRun(points, r = 0.4, { material, collars = true } = {}) {
    const look = material || ['pipe', 'pipeTeal', 'pipe', 'pipeGold'][this.rng.int(0, 3)];
    const key = `pipe/${r}/${look}/${collars}/${JSON.stringify(points.map((p) => (p.isVector3 ? p.toArray() : p)))}`;
    return this.cached(key, (parts) => {
      const path = roundedPath(points, Math.max(r * 2.2, 0.5), 9);
      const tube = taperTube(path, r, r > 0.6 ? 28 : 20, { linear: true });
      const length = tube.userData.length;
      parts.add(look, tileUV(tube, Math.max(1, Math.round(r * 3)), Math.max(1, Math.round(length / Math.max(2.4, r * 5)))));
      if (!collars) return;
      const corners = points.map((p) => (p.isVector3 ? p.clone() : new THREE.Vector3(p[0], p[1], p[2] || 0)));
      const flange = () => lathe([
        [r * 0.98, -r * 0.2], [r * 1.26, -r * 0.2], [r * 1.3, -r * 0.14], [r * 1.3, -0.015], [r * 1.22, 0], [r * 1.3, 0.015], [r * 1.3, r * 0.14], [r * 1.26, r * 0.2], [r * 0.98, r * 0.2],
      ], 26);
      for (let i = 0; i < corners.length - 1; i++) {
        const a = corners[i];
        const b = corners[i + 1];
        const direction = b.clone().sub(a);
        const span = direction.length();
        direction.normalize();
        const margin = Math.max(r * 2.3, 0.55);
        if (span < margin * 2.2) continue;
        const places = [margin, span - margin];
        for (let d = margin + 6; d < span - margin - 3; d += 6) places.push(d);
        for (const d of places) {
          const at = a.clone().addScaledVector(direction, d);
          parts.add('steelDark', orient(flange(), at, direction));
          if (Math.abs(direction.y) < 0.3 && d > margin && d < span - margin) {
            parts.add('steelDark', rod([at.x, at.y, at.z], [at.x, at.y + r + 1.1, at.z - 0.6], r * 0.14, 6));
          }
        }
      }
    });
  }

  // Municipal defence turret. It looks round all day and has never been given permission.
  turret(s = 1) {
    const base = this.cached('turret/base', (parts) => {
      parts.add('plasterViolet', tileUV(lathe([[0.92, -0.5], [0.92, 0.16], [0.74, 0.3], [0.6, 0.72], [0.66, 0.84], [0, 0.84]], 36), 2, 0.5));
      parts.add('brass', hoop(0.66, 0.045, { y: 0.84, seg: 36, radial: 8 }));
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        parts.add('steelDark', place(bevelBox(0.4, 0.14, 0.16, 0.04, 2), { p: [0.82, 0.22, 0] }), { r: [0, a, 0] });
      }
      parts.add('lampWarm', bevelBox(0.3, 0.1, 0.06, 0.02, 1), { p: [0, 0.52, 0.68] });
    }, { scale: [s, s, s] });
    const head = this.cached('turret/head', (parts) => {
      parts.add('domeMustard', domeShell(0.62, 0.56, 0.08, 36, 1));
      parts.add('machineViolet', lathe([[0.5, -0.04], [0.67, 0], [0.67, 0.1], [0.6, 0.14]], 36));
      for (const side of [-1, 1]) {
        parts.add('steelDark', lathe([[0.1, 0], [0.11, 0.3], [0.075, 0.36], [0.065, 1.05], [0.1, 1.08], [0.1, 1.26], [0.055, 1.28], [0.05, 1.1]], 18), { p: [0.32, 0.28, side * 0.22], r: [0, 0, -Math.PI / 2] });
        parts.add('machineViolet', superEllipsoid(0.26, 0.15, 0.13, 0.6, 0.6, 18), { p: [0.42, 0.28, side * 0.22] });
      }
      parts.add('lens', superEllipsoid(0.1, 0.12, 0.12, 1, 1, 16), { p: [0.54, 0.44, 0] });
      parts.add('brass', rod([-0.2, 0.55, 0], [-0.24, 1.05, 0], [0.025, 0.01], 6));
      parts.add('warning', superEllipsoid(0.045, 0.045, 0.045, 1, 1, 8), { p: [-0.24, 1.08, 0] });
    }, { scale: [s, s, s] });
    head.position.y = 0.86 * s;
    const group = new THREE.Group();
    group.name = 'turret';
    group.add(base, head);
    const phase = this.rng.range(0, TAU);
    this.finish(group);
    group.userData.head = head;
    group.userData.tick = (dt, now) => {
      head.rotation.y = -0.9 + Math.sin(now * 0.45 + phase) * 1.1 + Math.sin(now * 1.3 + phase * 2) * 0.12;
    };
    return group;
  }

  antenna(h = 10) {
    const q = Math.max(4, Math.round(h / 3) * 3);
    const k = h / q;
    return this.cached(`antenna/${q}`, (parts, rng) => antennaParts(parts, rng, q), { scale: [k, k, k] });
  }

  domePad(r = 2) {
    const k = r / 2;
    return this.cached('domePad', (parts) => domePadParts(parts, 2), { scale: [k, k, k] });
  }

  coolingTower(r = 6, h = 20, { detail = 'near' } = {}) {
    return this.cached(`cooling/${detail}`, (parts, rng) => coolingParts(parts, rng, 6, 20, { detail }), {
      scale: [r / 6, h / 20, r / 6], cast: detail === 'near',
    });
  }

  tank(r = 2.2, h = 9, { variant } = {}) {
    const v = variant ?? this.rng.int(0, 3);
    const qh = Math.max(4, Math.round(h / 3) * 3);
    const k = r / 2.2;
    return this.cached(`tank/${qh}/${v}`, (parts, rng) => tankParts(parts, rng, 2.2, qh, v), { scale: [k, h / qh, k] });
  }

  // Rows of distant buildings, merged to a few draw calls per layer. The first layer stands
  // on z = 0, each further one 26 m behind and a little taller.
  skyline(theme = 'promenade', width = 160, depthLayers = 2) {
    const plan = SKYLINES[theme] || SKYLINES.promenade;
    const group = new THREE.Group();
    group.name = `skyline.${theme}`;
    for (let layer = 0; layer < depthLayers; layer++) {
      const key = `skyline/${theme}/${width}/${layer}`;
      const row = this.cached(key, (parts, rng) => {
        let index = rng.int(0, plan.kinds.length - 1);
        const step = plan.step * (1 + layer * 0.16);
        for (let x = -width / 2; x <= width / 2; x += step * rng.range(0.8, 1.15)) {
          const kind = plan.kinds[index++ % plan.kinds.length];
          const h = rng.range(plan.height[0], plan.height[1]) * (1 + layer * 0.28);
          const one = new Parts(this.mats);
          if (kind === 'dome') domeParts(one, rng, h * 0.28, { detail: 'far', body: rng.pick(['domeRib', 'domeViolet', 'domeMustard']) });
          else if (kind === 'arcade') arcadeParts(one, rng, step * 0.9, h * 0.4, { detail: 'far' });
          else if (kind === 'cooling') coolingParts(one, rng, h * 0.27, h * 0.9, { detail: 'far' });
          else if (kind === 'tank') tankParts(one, rng, h * 0.13, h * 0.5, rng.int(0, 3));
          else towerParts(one, rng, h * 0.44, h, rng.int(4, 6), { detail: 'far' });
          parts.append(one, { p: [x, -0.5, rng.range(-5, 5)], r: [0, rng.range(-0.35, 0.35), 0] });
        }
      }, { cast: false });
      row.position.z = -26 * layer;
      group.add(row);
    }
    return this.finish(group);
  }
}