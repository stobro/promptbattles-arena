// HOME BY SIX — builders for every object of the painting's world.
//
// Conventions:
//   * Every builder returns a THREE.Group standing on y = 0, centred on x and z, facing +Z
//     (towards the camera) unless noted. The level scales, turns and places it.
//   * buildPlatformBlock is the exception: its origin is the centre of its TOP surface (the walkable
//     plane) and the block hangs down by h. Place it at (x + w / 2, y + h, (front + back) / 2).
//   * Parts are merged per material and the merged geometry is cached by its arguments, so loading
//     a stage again costs nothing. Disposing a cached geometry is safe: it is uploaded again on use.
//   * Animated props set userData.animate(timeSec); palms also expose it as userData.sway.
//     A steam vent carries userData.emitter = {preset, rate, x, y, z, dir, period, duty, phase}
//     (a local position) for the level to feed to the particle system.
//   * PROP_BUILDERS maps the prop types of src/data/levels.js to these builders.

import * as THREE from 'three';
import { PALETTE } from '../data/config.js';
import { ENDING, VILLAIN } from '../data/story.js';
import { RNG, TAU, lerp, clamp } from '../core/engine.js';
import { tex, labelTexture, makeCanvasTexture, drawHalcyonLogo } from '../render/textures.js';
import { MAT, makePBR, makeGlow, makeScreen, makeDecal, tinted } from '../render/materials.js';
import {
  roundedBox, armorPlate, lathe, capsule, ellipsoid, cylinder, torusArc, domeShell, ribbedCylinder,
  tubePath, extrudeShape, scaleUV, worldUV, deform, mergeGeos, mesh, pivot
} from '../render/geo.js';

const FONT = '"Arial Black", "Helvetica Neue", Helvetica, Arial, sans-serif';
const FONT_HAND = '"Comic Sans MS", "Chalkboard SE", "Marker Felt", "Segoe Print", cursive';
const HALF_PI = Math.PI / 2;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _d = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

// ------------------------------------------------------------------ helpers
// Moves a geometry in place: scale, then Euler rotation, then position.
function at(geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  _q.setFromEuler(_e.set(rx, ry, rz));
  geo.applyMatrix4(_m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz)));
  return geo;
}

// A cylinder of radius r from point a to point b.
function strut(r, ax, ay, az, bx, by, bz, seg = 8) {
  _d.set(bx - ax, by - ay, bz - az);
  const len = _d.length() || 0.001;
  _q.setFromUnitVectors(_up, _d.multiplyScalar(1 / len));
  const g = cylinder(r, r, len, seg);
  g.applyMatrix4(_m.compose(_p.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _q, _s.set(1, 1, 1)));
  return g;
}

class Parts {
  constructor() {
    this.by = new Map();
  }

  add(mat, geo) {
    const m = mat || MAT.steel;
    let list = this.by.get(m);
    if (!list) this.by.set(m, (list = []));
    list.push(geo);
    return this;
  }

  finish() {
    const out = [];
    this.by.forEach((list, mat) => out.push({ geo: mergeGeos(list), mat }));
    return out;
  }
}

const _cache = new Map();

// Fills `group` with one mesh per material. make(parts) is only run the first time for a key.
function assemble(group, key, make) {
  let entry = key ? _cache.get(key) : null;
  if (!entry) {
    const parts = new Parts();
    make(parts);
    entry = parts.finish();
    if (key) _cache.set(key, entry);
  }
  for (let i = 0; i < entry.length; i++) {
    const e = entry[i];
    const lit = !e.mat.isMeshBasicMaterial;
    group.add(mesh(e.geo, e.mat, { cast: lit && !e.mat.transparent, receive: lit }));
  }
  return group;
}

// Extra materials that only the props use.
let _lm = null;
function LM() {
  if (_lm) return _lm;
  _lm = {
    orange: makePBR({ color: 0xff6a1a, roughness: 0.55 }),
    white: makePBR({ color: 0xf4f2ee, roughness: 0.5 }),
    red: makePBR({ color: 0xd9342b, roughness: 0.45, metalness: 0.2 }),
    tankPaint: makePBR({ color: 0xf08a24, map: tex('steel'), normalMap: tex('steelN'), normalScale: 0.4, roughness: 0.45, metalness: 0.4 }),
    muniYellow: makePBR({ color: PALETTE.armorYellow, map: tex('steel'), normalMap: tex('steelN'), normalScale: 0.3, roughness: 0.5, metalness: 0.3 }),
    darkGlass: makePBR({ color: 0x18202e, roughness: 0.08, metalness: 0.7 }),
    primer: makePBR({ color: 0x8a8f96, roughness: 0.75, metalness: 0.1 }),
    tyre: makePBR({ color: 0x1c1d22, map: tex('rubber'), roughness: 0.9 }),
    tailRed: makePBR({ color: 0xa01818, roughness: 0.3, emissive: 0x500a0a }),
    navy: makePBR({ color: 0x1c2466, map: tex('steel'), normalMap: tex('steelN'), normalScale: 0.4, roughness: 0.38, metalness: 0.7 }),
    deckDark: makePBR({ color: 0x2a2f78, map: tex('steel'), normalMap: tex('steelN'), normalScale: 0.3, roughness: 0.3, metalness: 0.6 }),
    cabinet: makePBR({ color: 0x7fb09a, roughness: 0.55 }),
    shade: makePBR({ color: 0xe8943a, roughness: 0.6, side: THREE.DoubleSide }),
    meat: makePBR({ color: 0x7a4a32, roughness: 0.7 }),
    mash: makePBR({ color: 0xf2e6c0, roughness: 0.8 }),
    pea: makePBR({ color: 0x6fae4a, roughness: 0.5 }),
    milk: makePBR({ color: 0xfbfaf2, roughness: 0.35 })
  };
  return _lm;
}

const _glows = new Map();
function glowOf(hex, intensity = 4.5) {
  if (intensity === 4.5 && hex === PALETTE.neonRed) return MAT.neonRed;
  if (intensity === 4.5 && hex === PALETTE.neonBlue) return MAT.neonBlue;
  const key = hex + ':' + intensity;
  let m = _glows.get(key);
  if (!m) {
    m = makeGlow(hex, intensity);
    _glows.set(key, m);
  }
  return m;
}

// A cached material carrying a canvas label. kind: 'lit' | 'screen' | 'decal' | 'paper'.
const _labels = new Map();
function labelMat(key, makeTexture, kind = 'lit', intensity = 1.2) {
  let m = _labels.get(key);
  if (!m) {
    const t = makeTexture();
    if (kind === 'screen') m = makeScreen(t, intensity);
    else if (kind === 'decal') m = makeDecal(t);
    else if (kind === 'paper') m = makePBR({ map: t, roughness: 0.9, side: THREE.DoubleSide });
    else m = makePBR({ map: t, roughness: 0.6, metalness: 0.05 });
    _labels.set(key, m);
  }
  return m;
}

const _flats = new Map();
function plane(w, h) {
  const key = 'p' + w + 'x' + h;
  let g = _flats.get(key);
  if (!g) _flats.set(key, (g = new THREE.PlaneGeometry(w, h)));
  return g;
}

function disc(r) {
  const key = 'c' + r;
  let g = _flats.get(key);
  if (!g) _flats.set(key, (g = new THREE.CircleGeometry(r, 28)));
  return g;
}

function wrapText(text, maxChars) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let cur = '';
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (cur && (cur + ' ' + w).length > maxChars) {
      lines.push(cur);
      cur = w;
    } else {
      cur = cur ? cur + ' ' + w : w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function clockFaceTexture(hour, minute) {
  return makeCanvasTexture(256, 256, (ctx, w) => {
    const c = w / 2;
    ctx.fillStyle = '#f6f2e6';
    ctx.fillRect(0, 0, w, w);
    ctx.strokeStyle = '#2a2a30';
    ctx.lineCap = 'round';
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * TAU;
      const big = i % 5 === 0;
      ctx.lineWidth = big ? 5 : 2;
      ctx.beginPath();
      ctx.moveTo(c + Math.sin(a) * (big ? 96 : 104), c - Math.cos(a) * (big ? 96 : 104));
      ctx.lineTo(c + Math.sin(a) * 112, c - Math.cos(a) * 112);
      ctx.stroke();
    }
    ctx.fillStyle = '#2a2a30';
    ctx.font = '900 30px ' + FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const nums = [[12, 0], [3, 1], [6, 2], [9, 3]];
    for (const [label, k] of nums) {
      const a = (k / 4) * TAU;
      ctx.fillText(String(label), c + Math.sin(a) * 76, c - Math.cos(a) * 76 + 2);
    }
    const ha = (((hour % 12) + minute / 60) / 12) * TAU;
    const ma = (minute / 60) * TAU;
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(c - Math.sin(ha) * 10, c + Math.cos(ha) * 10);
    ctx.lineTo(c + Math.sin(ha) * 56, c - Math.cos(ha) * 56);
    ctx.stroke();
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(c - Math.sin(ma) * 14, c + Math.cos(ma) * 14);
    ctx.lineTo(c + Math.sin(ma) * 90, c - Math.cos(ma) * 90);
    ctx.stroke();
    ctx.fillStyle = '#d9342b';
    ctx.beginPath();
    ctx.arc(c, c, 8, 0, TAU);
    ctx.fill();
  }, { repeat: false });
}

// One palm frond: a bent, folded blade from the origin outwards along +Z (before the turn by az).
// elev is the starting angle above the horizontal, droop the total bend in radians.
export function frondGeo(len, width, elev = 0.6, droop = 1.8, az = 0) {
  const geo = new THREE.PlaneGeometry(width, len, 2, 8);
  geo.translate(0, len / 2, 0);
  const k = Math.abs(droop) < 0.01 ? 0.01 : droop;
  deform(geo, (v) => {
    const t = v.y / len;
    const a = elev - k * t;
    const out = (len * (Math.sin(elev) - Math.sin(a))) / k;
    const up = (len * (Math.cos(a) - Math.cos(elev))) / k;
    const fold = Math.abs(v.x) * (0.25 + 0.35 * t);
    v.set(-v.x, up - fold, out);
  });
  if (az) geo.rotateY(az);
  return geo;
}

// ------------------------------------------------------------------ the city of the painting
export function buildDome({ r = 3, gold = false, antenna = false, hatch = false } = {}) {
  const g = pivot('dome');
  assemble(g, `dome:${r}:${gold}:${antenna}:${hatch}`, (p) => {
    const shell = gold ? MAT.domeGold : MAT.domePale;
    const trim = gold ? MAT.domePale : MAT.brass;
    const hs = gold ? 0.62 : 0.82;
    const base = r * 0.16, rim = r * 0.05;
    const su = Math.max(2, Math.round(r * 3)), sv = Math.max(1, Math.round(r * 1.2));
    const top = base + rim + r * hs;
    p.add(MAT.concrete, scaleUV(lathe([[r * 1.14, 0], [r * 1.14, base * 0.5], [r * 1.05, base * 0.72], [r * 1.05, base], [0, base]], 36), su, 1));
    p.add(shell, at(scaleUV(domeShell(r, hs, 40, rim), su, sv), 0, base));
    p.add(trim, at(torusArc(r * 1.02, r * 0.035, TAU, 40, 8), 0, base + rim, 0, HALF_PI));
    const ribs = gold ? 4 : 3;
    for (let i = 0; i < ribs; i++) {
      p.add(trim, at(torusArc(r * 1.004, r * 0.02, Math.PI, 28, 6), 0, base + rim, 0, 0, (i / ribs) * Math.PI + 0.3, 0, 1, hs, 1));
    }
    p.add(trim, at(lathe([[r * 0.17, 0], [r * 0.13, r * 0.05], [r * 0.05, r * 0.09], [r * 0.04, r * 0.2], [r * 0.075, r * 0.25], [0, r * 0.31]], 14), 0, top - r * 0.02));
    if (antenna) {
      const ay = top + r * 0.28;
      p.add(MAT.steel, at(cylinder(r * 0.012, r * 0.03, r * 0.9, 6), 0, ay + r * 0.45));
      p.add(MAT.steel, at(torusArc(r * 0.11, r * 0.012, TAU, 14, 5), 0, ay + r * 0.5, 0, HALF_PI));
      p.add(MAT.steel, strut(r * 0.01, -r * 0.16, ay + r * 0.68, 0, r * 0.16, ay + r * 0.68, 0, 5));
      p.add(MAT.glowRed, at(ellipsoid(r * 0.035, r * 0.035, r * 0.035, 8), 0, ay + r * 0.92));
    }
    if (hatch) {
      const dy = r * 0.24;
      const zs = r * Math.sqrt(Math.max(0.05, 1 - Math.pow(dy / (r * hs), 2)));
      p.add(MAT.concrete, at(roundedBox(r * 0.46, r * 0.5, r * 0.4, r * 0.05, 1), 0, base + r * 0.25, zs - r * 0.08));
      p.add(MAT.steelDark, at(armorPlate(r * 0.26, r * 0.38, r * 0.03, r * 0.015, 0, 0.01), 0, base + r * 0.2, zs + r * 0.125));
      p.add(MAT.lampWarm, at(roundedBox(r * 0.14, r * 0.035, r * 0.03, r * 0.01, 1), 0, base + r * 0.44, zs + r * 0.125));
    }
    const n = 5;
    const a = 0.42;
    for (let i = 0; i < n; i++) {
      const az = (i / n) * TAU + (hatch ? TAU / (n * 2) : 0.4);
      p.add(MAT.lampWarm, at(
        ellipsoid(r * 0.06, r * 0.06, r * 0.06, 8),
        r * Math.cos(a) * Math.sin(az) * 0.99, base + rim + r * hs * Math.sin(a), r * Math.cos(a) * Math.cos(az) * 0.99
      ));
    }
  });
  return g;
}

// A flight of steps running out along +Z from the wall plane z = 0, `width` wide.
function stairGeo(run, rise, width, steps) {
  const pts = [[0, 0], [run, 0]];
  for (let k = 0; k < steps; k++) {
    pts.push([run - (k * run) / steps, ((k + 1) * rise) / steps]);
    pts.push([run - ((k + 1) * run) / steps, ((k + 1) * rise) / steps]);
  }
  return at(extrudeShape(pts, width, 0), 0, 0, 0, 0, -HALF_PI, 0);
}

export function buildSteppedTower({ levels = 5, w = 14, h = 20, d = 12, lit = true } = {}) {
  const g = pivot('tower');
  const n = Math.max(1, levels | 0);
  assemble(g, `tower:${n}:${w}:${h}:${d}:${lit}`, (p) => {
    const wall = lit ? MAT.towerWindows : MAT.towerPurple;
    const bodyH = h * 0.84;
    let weights = 0;
    for (let i = 0; i < n; i++) weights += 1 - (0.35 * i) / n;
    const tw = [], td = [], ty = [];
    let y = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const th = (bodyH * (1 - 0.35 * t)) / weights;
      const wi = w * (1 - 0.7 * t), di = d * (1 - 0.6 * t);
      const floors = Math.max(1, Math.round(th / 3.4));
      p.add(wall, at(worldUV(at(roundedBox(wi, th, di, 0.2, 1), 0, th / 2), (th / floors) * 4), 0, y));
      p.add(MAT.towerLilac, at(roundedBox(wi + 0.9, 0.4, di + 0.9, 0.12, 1), 0, y + th + 0.1));
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          p.add(MAT.towerShadow, at(roundedBox(0.5, 1.0, 0.5, 0.1, 1), sx * (wi / 2 + 0.1), y + th + 0.7, sz * (di / 2 + 0.1)));
        }
      }
      if (i === 0) {
        p.add(MAT.towerLilac, at(stairGeo(th * 0.9, th, wi * 0.2, Math.max(4, Math.round(th / 0.35))), 0, 0, di / 2));
        p.add(MAT.towerShadow, at(roundedBox(0.4, th * 0.5, th * 0.9, 0.08, 1), -wi * 0.1 - 0.3, th * 0.25, di / 2 + th * 0.45));
        p.add(MAT.towerShadow, at(roundedBox(0.4, th * 0.5, th * 0.9, 0.08, 1), wi * 0.1 + 0.3, th * 0.25, di / 2 + th * 0.45));
      } else {
        const run = (d * 0.3) / n + 0.35;
        p.add(MAT.towerLilac, at(extrudeShape([[0, 0], [run, 0], [0, th]], wi * 0.16, 0), 0, y, di / 2, 0, -HALF_PI, 0));
      }
      if (lit && (i === 0 || i === n - 2)) {
        p.add(i === 0 ? MAT.neonBlue : MAT.neonRed, at(roundedBox(wi * 0.62, 0.12, 0.12, 0.04, 1), 0, y + th + 0.36, di / 2 + 0.5));
      }
      y += th;
      tw.push(wi);
      td.push(di);
      ty.push(y);
    }
    // a riser pipe climbing the front, terrace by terrace
    const maxI = Math.min(n - 1, 3);
    const path = [[-tw[0] * 0.3, 0, td[0] / 2 + 0.3]];
    for (let i = 0; i < maxI; i++) {
      path.push([-tw[i] * 0.3, ty[i] + 0.8, td[i] / 2 + 0.3]);
      path.push([-tw[i + 1] * 0.3, ty[i] + 0.8, td[i + 1] / 2 + 0.3]);
    }
    path.push([-tw[maxI] * 0.3, ty[maxI] - 0.4, td[maxI] / 2 + 0.3]);
    p.add(MAT.steel, tubePath(path, 0.22, 0, false, 0.5));
    p.add(MAT.steelDark, at(cylinder(0.34, 0.34, 0.2, 12), -tw[0] * 0.3, ty[0] * 0.5, td[0] / 2 + 0.3));
    // crown: a small gold dome, a mast and a beacon
    const rt = Math.min(tw[n - 1], td[n - 1]) * 0.34;
    p.add(MAT.domeGold, at(scaleUV(domeShell(rt, 0.75, 24, rt * 0.08), 6, 2), 0, bodyH + 0.3));
    const mastTop = Math.max(h, bodyH + rt + 1);
    p.add(MAT.steelDark, strut(0.09, 0, bodyH + rt * 0.7, 0, 0, mastTop, 0, 6));
    p.add(MAT.steelDark, strut(0.04, -rt * 0.5, mastTop - 0.9, 0, rt * 0.5, mastTop - 0.9, 0, 5));
    p.add(MAT.glowRed, at(ellipsoid(0.2, 0.2, 0.2, 8), 0, mastTop + 0.1));
  });
  return g;
}

export function buildPalm({ h = 7, bend = 0.4, seed = 1, tag = false } = {}) {
  const g = pivot('palm');
  const lean = bend * h * 0.42;
  const bx = (t) => lean * t * t;
  const key = `palm:${h}:${bend}:${seed}:${tag}`;
  assemble(g, key + ':trunk', (p) => {
    const rng = new RNG(seed * 977 + 3);
    const N = Math.max(8, Math.round(h * 2.2));
    const pts = [[0.44, 0], [0.4, 0.12]];
    for (let i = 1; i <= N; i++) {
      const t = i / N;
      const r = lerp(0.3, 0.16, t) + 0.05 * Math.exp(-t * 9);
      pts.push([r * 1.1, t * h - (h / N) * 0.55], [r * 0.94, t * h]);
    }
    pts.push([0, h]);
    const trunk = scaleUV(lathe(pts, 12), 2, Math.max(1, Math.round(h / 2)));
    deform(trunk, (v) => {
      v.x += bx(clamp(v.y / h, 0, 1));
    });
    p.add(MAT.palmTrunk, trunk);
    p.add(MAT.palmTrunk, at(ellipsoid(0.3, 0.36, 0.3, 10), lean, h + 0.05));
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + rng.range(0, 1);
      p.add(MAT.palmTrunk, at(ellipsoid(0.13, 0.15, 0.13, 8), lean + Math.cos(a) * 0.24, h - 0.22, Math.sin(a) * 0.24));
    }
    if (tag) {
      // planted, numbered and owned by Halcyon
      const t = 1.5 / h;
      p.add(MAT.enemyRed, at(cylinder(0.33, 0.34, 0.14, 12), bx(t), 1.5, 0));
      p.add(MAT.paper, at(new THREE.PlaneGeometry(0.3, 0.38), bx(t) + 0.02, 1.22, 0.36, 0, 0, 0.08));
    }
  });
  const tilt = -Math.atan(bend * 0.84);
  const crown = pivot('crown', [lean, h, 0]);
  crown.rotation.z = tilt;
  assemble(crown, key + ':crown', (p) => {
    const rng = new RNG(seed * 131 + 7);
    const n = 11 + rng.int(0, 2);
    const base = Math.min(h * 0.42, 3.8);
    for (let i = 0; i < n; i++) {
      const az = (i / n) * TAU + rng.range(-0.25, 0.25);
      const upper = i % 3 === 0;
      const len = base * rng.range(0.85, 1.1) * (upper ? 0.85 : 1);
      p.add(MAT.palmFrond, frondGeo(len, len * 0.42, upper ? rng.range(1.0, 1.25) : rng.range(0.35, 0.8), rng.range(1.5, 2.1), az));
    }
  });
  g.add(crown);
  const ph = seed * 1.7;
  g.userData.sway = (t) => {
    crown.rotation.z = tilt + Math.sin(t * 0.9 + ph) * 0.045;
    crown.rotation.x = Math.sin(t * 0.63 + ph * 1.3) * 0.035;
  };
  g.userData.animate = g.userData.sway;
  return g;
}

// ------------------------------------------------------------------ pipework and industry
export function buildPipeRun(points, r = 0.3, { flanges = true, valve = false } = {}) {
  const g = pivot('pipeRun');
  const src = points && points.length >= 2 ? points : [[0, 0.5, 0], [4, 0.5, 0]];
  const pts = src.map((q) => (Array.isArray(q) ? [q[0] || 0, q[1] || 0, q[2] || 0] : [q.x || 0, q.y || 0, q.z || 0]));
  const key = 'pipe:' + r + ':' + flanges + ':' + valve + ':' + pts.map((q) => q.join(',')).join(';');
  assemble(g, key, (p) => {
    let total = 0;
    let best = 0, bi = -1;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
      const len = Math.hypot(dx, dy, dz);
      if (len < 1e-4) continue;
      total += len;
      const ux = dx / len, uy = dy / len, uz = dz / len;
      if (flanges && len > r * 5) {
        const n = Math.max(1, Math.floor(len / 2.6));
        const ht = r * 0.22;
        for (let k = 0; k < n; k++) {
          const t = (k + 0.5) / n;
          const cx = a[0] + dx * t, cy = a[1] + dy * t, cz = a[2] + dz * t;
          p.add(MAT.steelDark, strut(r * 1.38, cx - ux * ht, cy - uy * ht, cz - uz * ht, cx + ux * ht, cy + uy * ht, cz + uz * ht, 14));
        }
      }
      const horizontal = Math.abs(uy) < 0.05;
      if (horizontal && a[1] - r > 0.25) {
        const n = Math.max(1, Math.round(len / 4));
        for (let k = 0; k < n; k++) {
          const t = (k + 0.25) / n;
          const cx = a[0] + dx * t, cz = a[2] + dz * t;
          p.add(MAT.steelDark, strut(r * 0.3, cx, 0, cz, cx, a[1] - r * 0.8, cz, 6));
          p.add(MAT.steelDark, at(roundedBox(r * 1.6, r * 0.3, r * 1.6, r * 0.08, 1), cx, a[1] - r * 0.95, cz));
          p.add(MAT.steelDark, at(cylinder(r * 0.6, r * 0.7, 0.06, 8), cx, 0.03, cz));
        }
      }
      if (horizontal && len > best) {
        best = len;
        bi = i;
      }
    }
    p.add(MAT.steel, scaleUV(tubePath(pts, r, 0, false, r * 2.2), Math.max(1, Math.round(total / 2)), 1));
    if (valve && bi >= 0) {
      const a = pts[bi], b = pts[bi + 1];
      const cx = (a[0] + b[0]) / 2 + 0.6, cy = a[1], cz = (a[2] + b[2]) / 2;
      const top = cy + r + 0.42;
      p.add(MAT.steelDark, strut(r * 0.22, cx, cy, cz, cx, top, cz, 8));
      p.add(MAT.steelDark, at(cylinder(r * 0.6, r * 0.75, r * 0.5, 10), cx, cy + r + 0.05, cz));
      p.add(LM().red, at(torusArc(r * 1.1, r * 0.14, TAU, 20, 6), cx, top, cz, HALF_PI));
      p.add(LM().red, strut(r * 0.09, cx - r * 1.1, top, cz, cx + r * 1.1, top, cz, 5));
      p.add(LM().red, strut(r * 0.09, cx, top, cz - r * 1.1, cx, top, cz + r * 1.1, 5));
    }
  });
  return g;
}

function gaugeTexture() {
  return makeCanvasTexture(128, 128, (ctx, w) => {
    const c = w / 2;
    ctx.fillStyle = '#f4f1e6';
    ctx.fillRect(0, 0, w, w);
    ctx.lineWidth = 9;
    ctx.strokeStyle = '#3aa84a';
    ctx.beginPath();
    ctx.arc(c, c, 44, Math.PI * 0.8, Math.PI * 1.6);
    ctx.stroke();
    ctx.strokeStyle = '#d9342b';
    ctx.beginPath();
    ctx.arc(c, c, 44, Math.PI * 1.6, Math.PI * 2.2);
    ctx.stroke();
    ctx.strokeStyle = '#1b1b20';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(c, c);
    ctx.lineTo(c + Math.cos(Math.PI * 2.05) * 40, c + Math.sin(Math.PI * 2.05) * 40);
    ctx.stroke();
    ctx.fillStyle = '#1b1b20';
    ctx.beginPath();
    ctx.arc(c, c, 7, 0, TAU);
    ctx.fill();
  }, { repeat: false });
}

export function buildTank({ r = 1, h = 2.6 } = {}) {
  const g = pivot('tank');
  const leg = h * 0.1, top = h * 0.9;
  const cap = Math.min(r * 0.55, (top - leg) * 0.3);
  const mid = leg + (top - leg) * 0.5;
  assemble(g, `tank:${r}:${h}`, (p) => {
    const L = LM();
    const pts = [];
    for (let i = 0; i <= 6; i++) {
      const a = (i / 6) * HALF_PI;
      pts.push([r * Math.sin(a), leg + cap - cap * Math.cos(a)]);
    }
    for (let i = 0; i <= 6; i++) {
      const a = (i / 6) * HALF_PI;
      pts.push([r * Math.cos(a), top - cap + cap * Math.sin(a)]);
    }
    pts[0][0] = 0;
    pts[pts.length - 1][0] = 0;
    p.add(L.tankPaint, scaleUV(lathe(pts, 28), 3, 2));
    const bandH = h * 0.1;
    p.add(MAT.hazard, at(scaleUV(cylinder(r * 1.015, r * 1.015, bandH, 28, true), Math.max(4, Math.round((TAU * r) / (bandH * 2))), 1), 0, mid - (top - leg) * 0.22));
    p.add(MAT.steelDark, at(torusArc(r * 1.01, 0.035, TAU, 28, 6), 0, leg + cap, 0, HALF_PI));
    p.add(MAT.steelDark, at(torusArc(r * 1.01, 0.035, TAU, 28, 6), 0, top - cap, 0, HALF_PI));
    for (let k = 0; k < 4; k++) {
      const a = k * HALF_PI + Math.PI / 4;
      const cx = Math.cos(a), sz = Math.sin(a);
      p.add(MAT.steelDark, strut(0.07, cx * r * 0.78, 0, sz * r * 0.78, cx * r * 0.55, leg + cap * 0.5, sz * r * 0.55, 8));
      p.add(MAT.steelDark, at(cylinder(0.12, 0.14, 0.05, 10), cx * r * 0.78, 0.025, sz * r * 0.78));
    }
    p.add(MAT.steelDark, at(cylinder(0.17, 0.17, 0.08, 16), 0, mid + (top - leg) * 0.24, r + 0.01, HALF_PI));
    p.add(MAT.steel, at(cylinder(0.12, 0.14, h * 0.08, 12), 0, top + h * 0.03, 0));
    p.add(MAT.steel, tubePath([[0.3 * r, top - cap * 0.4, 0], [0.3 * r, top + h * 0.05, 0], [0.75 * r, top + h * 0.05, 0], [0.75 * r, top - cap, 0]], 0.05, 0, false, 0.1));
    p.add(L.red, at(torusArc(0.2, 0.03, TAU, 16, 6), 0, h - 0.04, 0, HALF_PI));
    p.add(L.red, strut(0.018, -0.2, h - 0.04, 0, 0.2, h - 0.04, 0, 5));
    p.add(L.red, strut(0.018, 0, h - 0.04, -0.2, 0, h - 0.04, 0.2, 5));
  });
  g.add(mesh(disc(0.14), labelMat('gauge', gaugeTexture), { pos: [0, mid + (top - leg) * 0.24, r + 0.055], cast: false, name: 'gauge' }));
  const pw = r * 1.1;
  const sag = r - Math.sqrt(Math.max(0.0001, r * r - (pw / 2) * (pw / 2)));
  let plate = _flats.get('tankPlate:' + r);
  if (!plate) _flats.set('tankPlate:' + r, (plate = armorPlate(pw, 0.34, 0.02, sag, 0, 0.005)));
  const warn = labelMat('flammable', () => labelTexture('FLAMMABLE', {
    w: 512, h: 160, bg: 0xd9342b, fg: '#ffffff', border: 6, sub: 'NO OPEN FLAME · NO PAPERWORK'
  }));
  g.add(mesh(plate, warn, { pos: [0, mid + 0.02, r + 0.012], cast: false, name: 'warning' }));
  return g;
}

let _turrets = 0;
export function buildTurretDeco() {
  const g = pivot('turretDeco');
  assemble(g, 'turretBase', (p) => {
    p.add(MAT.concrete, scaleUV(lathe([[1.5, 0], [1.5, 0.35], [1.25, 0.5], [1.1, 1.3], [1.2, 1.45], [1.2, 1.6], [0, 1.6]], 24), 4, 1));
    p.add(MAT.hazard, at(scaleUV(cylinder(1.52, 1.52, 0.18, 24, true), 24, 1), 0, 0.2));
    p.add(MAT.steelDark, at(torusArc(1.12, 0.06, TAU, 28, 6), 0, 1.62, 0, HALF_PI));
  });
  const head = pivot('head', [0, 1.6, 0]);
  assemble(head, 'turretHead', (p) => {
    p.add(MAT.towerLilac, scaleUV(domeShell(1.0, 0.8, 24, 0.12), 3, 1));
    p.add(MAT.steel, at(roundedBox(0.9, 0.6, 0.9, 0.12, 2), 0.72, 0.5, 0, 0, 0, 0.35));
    for (const sz of [-0.2, 0.2]) {
      p.add(MAT.steelDark, strut(0.09, 0.9, 0.56, sz, 2.7, 1.22, sz, 10));
      p.add(MAT.steel, strut(0.13, 2.5, 1.147, sz, 2.75, 1.238, sz, 10));
      p.add(MAT.steel, strut(0.12, 1.2, 0.67, sz, 1.5, 0.78, sz, 10));
    }
    p.add(MAT.lampWarm, at(ellipsoid(0.12, 0.12, 0.08, 10), 0.5, 0.72, 0.62));
    p.add(MAT.steelDark, at(cylinder(0.3, 0.34, 0.1, 14), -0.15, 0.9, 0));
    p.add(MAT.steelDark, strut(0.02, -0.5, 0.8, -0.3, -0.7, 1.9, -0.3, 5));
  });
  g.add(head);
  const ph = _turrets++ * 1.9;
  g.userData.animate = (t) => {
    head.rotation.y = Math.sin(t * 0.35 + ph) * 0.7;
  };
  return g;
}

export function buildLadder(h = 5) {
  const g = pivot('ladder');
  assemble(g, 'ladder:' + h, (p) => {
    const hw = 0.3, top = h + 1.0;
    for (const s of [-1, 1]) {
      p.add(MAT.steel, strut(0.045, s * hw, 0, 0, s * hw, top, 0, 8));
      p.add(MAT.steel, at(torusArc(0.3, 0.045, HALF_PI, 8, 6), s * hw, top, -0.3, 0, -HALF_PI, 0));
      p.add(MAT.steel, strut(0.045, s * hw, top + 0.3, -0.3, s * hw, top + 0.3, -0.75, 8));
      for (let y = 0.6; y < h; y += 2.1) p.add(MAT.steelDark, strut(0.03, s * hw, y, 0, s * hw, y, -0.35, 6));
    }
    for (let y = 0.3; y < h + 0.6; y += 0.36) p.add(MAT.steelDark, strut(0.032, -hw, y, 0, hw, y, 0, 6));
  });
  return g;
}

export function buildRailing(w = 4) {
  const g = pivot('railing');
  assemble(g, 'railing:' + w, (p) => {
    const n = Math.max(1, Math.round(w / 1.6));
    for (let i = 0; i <= n; i++) {
      const x = -w / 2 + (i * w) / n;
      p.add(MAT.steelDark, strut(0.05, x, 0, 0, x, 1.05, 0, 8));
      p.add(MAT.steelDark, at(cylinder(0.09, 0.11, 0.06, 10), x, 0.03, 0));
      p.add(MAT.brass, at(ellipsoid(0.075, 0.075, 0.075, 8), x, 1.09, 0));
    }
    p.add(MAT.steel, strut(0.04, -w / 2, 1.0, 0, w / 2, 1.0, 0, 8));
    p.add(MAT.steel, strut(0.028, -w / 2, 0.58, 0, w / 2, 0.58, 0, 6));
    p.add(MAT.steel, strut(0.028, -w / 2, 0.2, 0, w / 2, 0.2, 0, 6));
  });
  return g;
}

export function buildGantry(w = 5, h = 2.8) {
  const g = pivot('gantry');
  assemble(g, `gantry:${w}:${h}`, (p) => {
    const hw = w / 2 - 0.25, top = h - 0.32;
    for (const s of [-1, 1]) {
      const x = s * hw;
      for (const z of [-0.35, 0.35]) {
        p.add(MAT.steelDark, strut(0.07, x, 0, z, x, top, z, 8));
        p.add(MAT.steelDark, at(roundedBox(0.3, 0.05, 0.3, 0.015, 1), x, 0.025, z));
      }
      let flip = 1;
      for (let y = 0.1; y < top - 0.5; y += 0.9) {
        p.add(MAT.steel, strut(0.03, x, y, -0.35 * flip, x, Math.min(y + 0.9, top), 0.35 * flip, 6));
        flip = -flip;
      }
    }
    for (const z of [-0.35, 0.35]) p.add(MAT.steelDark, at(roundedBox(w, 0.16, 0.12, 0.03, 1), 0, top + 0.08, z));
    p.add(MAT.steel, strut(0.035, -hw, 0.3, -0.35, hw, top - 0.2, -0.35, 6));
    p.add(MAT.steel, strut(0.035, hw, 0.3, -0.35, -hw, top - 0.2, -0.35, 6));
    p.add(MAT.hazard, at(scaleUV(roundedBox(w * 0.5, 0.14, 0.03, 0.01, 1), 6, 1), 0, top - 0.14, 0.42));
  });
  return g;
}

export function buildVent() {
  const g = pivot('vent');
  assemble(g, 'vent', (p) => {
    p.add(MAT.steel, at(worldUV(roundedBox(1.1, 0.8, 0.9, 0.08, 2), 1.2), 0, 0.4));
    for (let i = 0; i < 5; i++) p.add(MAT.steelDark, at(roundedBox(0.8, 0.05, 0.07, 0.02, 1), 0, 0.2 + i * 0.12, 0.45, 0.5));
    p.add(MAT.steelDark, at(cylinder(0.22, 0.25, 0.5, 14), 0.2, 1.05, 0));
    p.add(MAT.steel, at(lathe([[0.42, 0], [0.38, 0.1], [0.12, 0.22], [0, 0.24]], 16), 0.2, 1.3, 0));
    p.add(MAT.steelDark, tubePath([[-0.5, 0.5, 0], [-0.85, 0.5, 0], [-0.85, 0.03, 0]], 0.09, 0, false, 0.15));
    p.add(MAT.hazard, at(scaleUV(roundedBox(1.14, 0.1, 0.94, 0.03, 1), 6, 1), 0, 0.06));
  });
  return g;
}

export function buildLamp(theme = 'esplanade') {
  const g = pivot('lamp');
  const kind = theme === 'stacks' ? 'stacks' : theme === 'grid' || theme === 'arena' ? 'grid' : 'esplanade';
  assemble(g, 'lamp:' + kind, (p) => {
    if (kind === 'esplanade') {
      p.add(MAT.steelDark, lathe([[0.2, 0], [0.2, 0.12], [0.11, 0.3], [0.08, 0.7], [0.06, 3.7], [0.09, 3.76], [0.05, 3.9], [0, 3.9]], 12));
      for (const s of [-1, 1]) {
        p.add(MAT.steelDark, tubePath([[0, 3.6, 0], [s * 0.3, 4.2, 0], [s * 0.75, 4.3, 0], [s * 0.95, 4.02, 0]], 0.03));
        p.add(MAT.brass, at(cylinder(0.05, 0.16, 0.08, 12), s * 0.95, 3.98, 0));
        p.add(MAT.lampWarm, at(ellipsoid(0.17, 0.2, 0.17, 12), s * 0.95, 3.78, 0));
      }
      p.add(MAT.brass, at(ellipsoid(0.07, 0.1, 0.07, 8), 0, 3.98, 0));
    } else if (kind === 'stacks') {
      p.add(MAT.steelDark, at(roundedBox(0.14, 3.6, 0.14, 0.03, 1), 0, 1.8, 0));
      p.add(MAT.hazard, at(roundedBox(0.2, 0.5, 0.2, 0.03, 1), 0, 0.25, 0));
      p.add(MAT.steelDark, strut(0.03, 0, 3.4, 0, 0.6, 3.75, 0.2, 6));
      p.add(MAT.steel, at(roundedBox(0.5, 0.24, 0.32, 0.05, 1), 0.7, 3.75, 0.25, 0.5, 0, -0.2));
      p.add(MAT.glowWhite, at(roundedBox(0.42, 0.03, 0.26, 0.01, 1), 0.68, 3.63, 0.31, 0.5, 0, -0.2));
      p.add(MAT.glowCyan, at(ellipsoid(0.06, 0.08, 0.06, 8), 0, 3.66, 0));
    } else {
      p.add(LM().navy, lathe([[0.22, 0], [0.22, 0.1], [0.1, 0.25], [0.07, 4.3], [0.11, 4.36], [0.11, 4.5], [0, 4.5]], 8));
      p.add(MAT.neonBlue, at(capsule(0.04, 1.5, 8), -0.14, 3.3, 0.02));
      p.add(MAT.neonRed, at(capsule(0.04, 1.5, 8), 0.14, 3.3, 0.02));
      p.add(MAT.glowWhite, at(ellipsoid(0.2, 0.07, 0.2, 12), 0, 4.55, 0));
      p.add(MAT.steelDark, at(torusArc(0.24, 0.025, TAU, 16, 6), 0, 4.5, 0, HALF_PI));
    }
  });
  return g;
}

// ------------------------------------------------------------------ signs, crates, billboards
const SIGN_STYLES = {
  municipal: { w: 2.6, h: 0.8, bg: 0x1d3b9a, fg: 0xffffff, border: 0xf2b21a, posts: 2, y: 2.3 },
  street: { w: 1.9, h: 0.42, bg: 0x1f7a5a, fg: 0xffffff, border: 0xffffff, posts: 1, y: 2.9 },
  halcyon: { w: 2.4, h: 0.9, bg: 0xf2f0f7, fg: 0x7a3df0, border: 0xff2d55, posts: 2, y: 2.2 },
  hazard: { w: 2.0, h: 0.7, bg: 0xf2b21a, fg: 0x16171c, border: 0x16171c, posts: 2, y: 2.0 },
  neon: { w: 3.0, h: 0.8, bg: 0x0a0c2a, fg: 0x6ff0ff, border: 0xff2a3a, posts: 2, y: 2.6, glow: true }
};

export function buildSign(text = '', style = 'municipal') {
  const st = SIGN_STYLES[style] || SIGN_STYLES.municipal;
  const g = pivot('sign');
  const label = String(text);
  const w = Math.round(clamp(0.7 + label.length * 0.085, st.w * 0.6, st.w * 1.5) * 10) / 10;
  const y = st.y;
  assemble(g, `sign:${style}:${w}`, (p) => {
    p.add(MAT.steelDark, at(roundedBox(w + 0.1, st.h + 0.1, 0.07, 0.03, 1), 0, y, 0));
    if (st.posts === 1) {
      p.add(MAT.steel, strut(0.045, 0, 0, -0.07, 0, y + st.h / 2 + 0.25, -0.07, 8));
      p.add(MAT.brass, at(ellipsoid(0.07, 0.07, 0.07, 8), 0, y + st.h / 2 + 0.3, -0.07));
      p.add(MAT.steelDark, at(cylinder(0.1, 0.13, 0.08, 10), 0, 0.04, -0.07));
    } else {
      for (const s of [-1, 1]) {
        const x = s * (w / 2 - 0.2);
        p.add(MAT.steel, strut(0.045, x, 0, -0.07, x, y + st.h / 2, -0.07, 8));
        p.add(MAT.steelDark, at(cylinder(0.1, 0.13, 0.08, 10), x, 0.04, -0.07));
      }
    }
  });
  const mat = labelMat(`sign:${style}:${label}`, () => labelTexture(label, {
    w: Math.min(1024, Math.round((160 * w) / st.h)), h: 160, bg: st.bg, fg: st.fg, border: 6, borderColor: st.border
  }), st.glow ? 'screen' : 'lit', 1.6);
  g.add(mesh(plane(w, st.h), mat, { pos: [0, y, 0.04], cast: false, name: 'face' }));
  return g;
}

export function buildCrate(s = 1) {
  const g = pivot('crate');
  const a = 1.1 * s;
  assemble(g, 'crate:' + s, (p) => {
    const frame = tinted(MAT.wood, 0xb09a7a);
    const e = a / 2 - 0.045 * s, b = 0.09 * s;
    p.add(MAT.wood, at(worldUV(roundedBox(a * 0.94, a * 0.94, a * 0.94, 0.02, 1), 1), 0, a / 2, 0));
    for (const i of [-1, 1]) {
      for (const j of [-1, 1]) {
        p.add(frame, at(roundedBox(b, b, a, 0.015, 1), i * e, a / 2 + j * e, 0));
        p.add(frame, at(roundedBox(a, b, b, 0.015, 1), 0, a / 2 + j * e, i * e));
        p.add(frame, at(roundedBox(b, a, b, 0.015, 1), i * e, a / 2, j * e));
        for (const k of [-1, 1]) p.add(MAT.steelDark, at(roundedBox(b * 1.25, b * 1.25, b * 1.25, 0.02, 1), i * e, a / 2 + j * e, k * e));
      }
    }
    for (const sz of [-1, 1]) p.add(frame, at(roundedBox(a * 1.22, b * 0.8, 0.03, 0.01, 1), 0, a / 2, sz * (a / 2 - 0.012), 0, 0, (sz * Math.PI) / 4));
  });
  const mat = labelMat('crateLabel', () => labelTexture('MMW\nYARD 6', { w: 256, h: 128, bg: null, fg: '#2a2018' }), 'decal');
  g.add(mesh(plane(0.5, 0.25), mat, { pos: [0.12 * s, a * 0.72, a / 2 + 0.006], rot: [0, 0, -0.06], scale: s, cast: false, name: 'stencil' }));
  return g;
}

function billboardTexture(text) {
  return makeCanvasTexture(1024, 640, (ctx, w, h) => {
    ctx.fillStyle = '#f4f1fa';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#7a3df0';
    ctx.fillRect(0, 0, w, 120);
    drawHalcyonLogo(ctx, 70, 60, 42, '#ffffff');
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 54px ' + FONT;
    ctx.fillText(VILLAIN.company.toUpperCase(), 136, 64);
    const lines = wrapText(text, 18);
    let px = Math.min(128, Math.floor(360 / lines.length / 1.1));
    ctx.font = 'italic 900 ' + px + 'px ' + FONT;
    let widest = 1;
    for (const l of lines) widest = Math.max(widest, ctx.measureText(l).width);
    if (widest > w - 90) {
      px = Math.floor((px * (w - 90)) / widest);
      ctx.font = 'italic 900 ' + px + 'px ' + FONT;
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = '#2a1a5a';
    const y0 = 120 + (400 - lines.length * px * 1.1) / 2 + px * 0.55;
    lines.forEach((l, i) => ctx.fillText(l, w / 2, y0 + i * px * 1.1));
    ctx.fillStyle = '#ff2d55';
    ctx.fillRect(0, h - 110, w, 110);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 44px ' + FONT;
    ctx.fillText('A HALCYON PROPERTY · DO NOT OBSTRUCT', w / 2, h - 52, w - 60);
  }, { repeat: false });
}

// The panel spans 4.0 x 2.6 m and starts 2.2 m above the base (DESTRUCTIBLE_DEFS.billboard).
export function buildBillboard(text = VILLAIN.slogan) {
  const g = pivot('billboard');
  const W = 4.0, H = 2.6, lift = 2.2;
  assemble(g, 'billboard', (p) => {
    for (const s of [-1, 1]) {
      p.add(MAT.steelDark, strut(0.09, s * 1.4, 0, -0.12, s * 1.4, lift + H * 0.9, -0.12, 10));
      p.add(MAT.steelDark, at(cylinder(0.2, 0.26, 0.12, 12), s * 1.4, 0.06, -0.12));
      p.add(MAT.steel, strut(0.04, s * 1.4, 0.3, -0.12, -s * 1.4, lift - 0.2, -0.12, 6));
    }
    p.add(MAT.steelDark, at(roundedBox(W + 0.16, H + 0.16, 0.14, 0.05, 1), 0, lift + H / 2, 0));
    p.add(MAT.steel, at(roundedBox(W, 0.06, 0.4, 0.02, 1), 0, lift - 0.12, 0.2));
    for (const x of [-1.2, 0, 1.2]) {
      p.add(MAT.steelDark, tubePath([[x, lift + H + 0.05, 0], [x, lift + H + 0.35, 0.1], [x, lift + H + 0.3, 0.5]], 0.025));
      p.add(MAT.lampWarm, at(ellipsoid(0.07, 0.05, 0.07, 8), x, lift + H + 0.26, 0.5));
    }
  });
  const mat = labelMat('bb:' + text, () => billboardTexture(text), 'screen', 1.1);
  g.add(mesh(plane(W, H), mat, { pos: [0, lift + H / 2, 0.075], cast: false, receive: false, name: 'face' }));
  return g;
}

export function buildGridPylon(h = 7, colorHex = PALETTE.neonRed) {
  const g = pivot('pylon');
  assemble(g, `pylon:${h}:${colorHex}`, (p) => {
    const glow = glowOf(colorHex);
    p.add(LM().navy, lathe([[0.55, 0], [0.55, 0.18], [0.4, 0.3], [0.26, 0.5], [0.2, h * 0.5], [0.12, h - 0.4], [0.16, h - 0.3], [0.16, h - 0.1], [0, h - 0.1]], 8));
    for (const t of [0.22, 0.5, 0.78]) p.add(glow, at(torusArc(lerp(0.27, 0.15, t) + 0.05, 0.03, TAU, 16, 6), 0, h * t, 0, HALF_PI));
    p.add(glow, at(capsule(0.035, h * 0.4, 8), 0, h * 0.5, 0.25));
    p.add(glow, at(ellipsoid(0.14, 0.2, 0.14, 10), 0, h + 0.12, 0));
    p.add(MAT.steelDark, at(torusArc(0.3, 0.035, TAU, 16, 6), 0, h - 0.05, 0, HALF_PI));
  });
  return g;
}

// ------------------------------------------------------------------ walkable blocks and platforms
const BLOCK_STYLES = {
  esplanade: { body: 'towerPurple', cap: 'domePale', trim: 'domeGold', tile: 4, capTile: 4, ribs: 'towerLilac' },
  plaza: { body: 'towerLilac', cap: 'domePale', trim: 'domeGold', tile: 4, capTile: 4, ribs: 'towerPurple' },
  planter: { body: 'towerLilac', cap: 'domeGold', trim: 'domePale', tile: 3, capTile: 3 },
  steps: { body: 'towerPurple', cap: 'domePale', trim: 'domeGold', tile: 4, capTile: 4 },
  bridge: { body: 'steelDark', cap: 'steel', trim: 'hazard', tile: 2, capTile: 2, ribs: 'steel' },
  steel: { body: 'steelDark', cap: 'steel', trim: 'hazard', tile: 2, capTile: 2, ribs: 'steel' },
  tower: { body: 'towerWindows', cap: 'towerLilac', trim: 'towerShadow', tile: 14, capTile: 3 },
  shaft: { body: 'towerShadow', cap: 'steelDark', trim: 'hazard', tile: 3, capTile: 2 },
  causeway: { body: 'navy', cap: 'deckDark', trim: null, tile: 2, capTile: 2, ribs: 'deckDark', glowA: PALETTE.neonBlue, glowB: PALETTE.neonRed },
  neonBlock: { body: 'navy', cap: 'deckDark', trim: null, tile: 2, capTile: 2, outline: PALETTE.neonBlue },
  arena: { body: 'navy', cap: 'deckDark', trim: 'domeGold', tile: 2, capTile: 2, ribs: 'deckDark', glowA: PALETTE.neonRed, glowB: PALETTE.neonBlue },
  awning: { thin: true, body: 'domePale', trim: 'domeGold', tile: 2, posts: 'brass' },
  gantry: { thin: true, body: 'steel', trim: 'hazard', tile: 2 },
  landing: { thin: true, body: 'steel', trim: 'hazard', tile: 2 },
  neon: { thin: true, body: 'navy', trim: null, tile: 2, glowA: PALETTE.neonBlue, under: PALETTE.neonRed }
};

// The low main across terrace C: a fat pipe running front to back.
function pipeBlock(p, w, h, d) {
  const r = Math.min(w, h) * 0.46;
  p.add(MAT.steel, at(worldUV(roundedBox(w, h, d, r, 3), 2), 0, -h / 2, 0));
  for (let z = -d / 2 + 0.8; z < d / 2 - 0.3; z += 1.9) p.add(MAT.steelDark, at(roundedBox(w + 0.14, h + 0.14, 0.22, r, 2), 0, -h / 2, z));
  p.add(MAT.hazard, at(scaleUV(roundedBox(w + 0.04, h + 0.04, 0.5, r, 2), 4, 1), 0, -h / 2, d / 2 - 0.55));
  p.add(MAT.steelDark, at(roundedBox(w * 0.7, h * 0.7, 0.1, r * 0.6, 2), 0, -h / 2, d / 2 + 0.02));
  for (const s of [-1, 1]) p.add(MAT.steelDark, strut(0.06, s * w * 0.3, -h, -d / 2 + 0.6, s * w * 0.3, -h - 1.2, -d / 2 + 0.6, 8));
}

// origin: centre of the top surface; the block hangs down by h and is d deep.
export function buildPlatformBlock(w, h, d, skin = 'esplanade') {
  const g = pivot('block:' + skin);
  const st = BLOCK_STYLES[skin] || BLOCK_STYLES.esplanade;
  assemble(g, `block:${skin}:${w}:${h}:${d}`, (p) => {
    const M = (name) => MAT[name] || LM()[name] || MAT.concrete;
    if (skin === 'pipe') {
      pipeBlock(p, w, h, d);
      return;
    }
    if (st.thin) {
      p.add(M(st.body), worldUV(at(roundedBox(w, h, d, Math.min(0.05, h * 0.3), 1), 0, -h / 2, 0), st.tile));
      if (st.trim) p.add(M(st.trim), at(scaleUV(roundedBox(w + 0.02, h * 0.6, 0.05, 0.015, 1), Math.max(1, Math.round(w / 0.5)), 1), 0, -h * 0.5, d / 2 + 0.015));
      if (st.glowA) p.add(glowOf(st.glowA), at(roundedBox(w, 0.05, 0.05, 0.02, 1), 0, -h * 0.5, d / 2 + 0.03));
      if (st.under) {
        p.add(glowOf(st.under), at(roundedBox(w * 0.8, 0.04, d * 0.4, 0.015, 1), 0, -h - 0.02, 0));
        for (const s of [-1, 1]) {
          p.add(MAT.steelDark, at(cylinder(0.24, 0.14, 0.22, 12), s * (w / 2 - 0.5), -h - 0.11, 0));
          p.add(glowOf(st.under), at(cylinder(0.11, 0.11, 0.03, 10), s * (w / 2 - 0.5), -h - 0.235, 0));
        }
      } else {
        const nb = Math.max(2, Math.round(w / 1.6));
        for (let i = 0; i < nb; i++) p.add(MAT.steelDark, at(roundedBox(0.1, 0.12, d * 0.9, 0.02, 1), -w / 2 + ((i + 0.5) * w) / nb, -h - 0.05, 0));
      }
      if (st.posts) {
        for (const s of [-1, 1]) {
          const x = s * (w / 2 - 0.25), z = -d / 2 + 0.15;
          p.add(M(st.posts), strut(0.05, x, -h, z, x, -h - 2.75, z, 8));
          p.add(M(st.posts), strut(0.03, x, -h - 0.7, z, x, -h - 0.05, d / 2 - 0.25, 6));
        }
      }
      return;
    }
    const capH = 0.24;
    p.add(M(st.body), worldUV(at(roundedBox(w, Math.max(0.1, h - 0.1), d, 0.1, 1), 0, -h / 2 - 0.05, 0), st.tile));
    p.add(M(st.cap), worldUV(at(roundedBox(w, capH, d + 0.2, 0.05, 1), 0, -capH / 2, 0), st.capTile));
    if (st.trim) p.add(M(st.trim), at(scaleUV(roundedBox(w, 0.14, 0.06, 0.02, 1), Math.max(1, Math.round(w / 0.5)), 1), 0, -capH - 0.12, d / 2 + 0.02));
    const ph = Math.min(h - capH - 0.5, 3.0);
    const nr = Math.floor(w / 4);
    if (st.ribs && nr >= 1 && ph > 0.4) {
      for (let i = 0; i < nr; i++) p.add(M(st.ribs), at(roundedBox(0.4, ph, 0.16, 0.05, 1), -w / 2 + ((i + 0.5) * w) / nr, -capH - 0.3 - ph / 2, d / 2 + 0.04));
    }
    if (st.glowA) p.add(glowOf(st.glowA), at(roundedBox(w, 0.06, 0.06, 0.02, 1), 0, -0.09, d / 2 + 0.13));
    if (st.glowB) p.add(glowOf(st.glowB), at(roundedBox(w, 0.06, 0.06, 0.02, 1), 0, -capH - 0.45, d / 2 + 0.03));
    if (st.outline) {
      const glow = glowOf(st.outline);
      for (const s of [-1, 1]) {
        p.add(glow, at(roundedBox(w, 0.05, 0.05, 0.02, 1), 0, -0.03, s * (d / 2 + 0.1)));
        p.add(glow, at(roundedBox(0.05, 0.05, d + 0.2, 0.02, 1), s * (w / 2 - 0.02), -0.03, 0));
        p.add(glow, at(roundedBox(0.05, h, 0.05, 0.02, 1), s * (w / 2 - 0.03), -h / 2, d / 2 + 0.02));
      }
    }
  });
  return g;
}

// ------------------------------------------------------------------ the yard where the day begins
// userData: card (the time card in the slot), lever (pivot to pull), slot (local Vector3).
export function buildPunchClock() {
  const g = pivot('punchClock');
  assemble(g, 'punchClock', (p) => {
    const L = LM();
    p.add(MAT.concrete, at(cylinder(0.24, 0.28, 0.1, 14), 0, 0.05, 0));
    p.add(MAT.steelDark, strut(0.055, 0, 0.1, 0, 0, 1.05, 0, 10));
    p.add(L.muniYellow, at(roundedBox(0.46, 0.6, 0.26, 0.05, 2), 0, 1.32, 0));
    p.add(MAT.steelDark, at(roundedBox(0.56, 0.05, 0.38, 0.02, 1), 0, 1.66, 0.03, 0.12));
    p.add(MAT.steelDark, at(roundedBox(0.26, 0.05, 0.1, 0.01, 1), 0, 1.12, 0.14));
    p.add(MAT.steelDark, at(torusArc(0.165, 0.018, TAU, 24, 6), 0, 1.44, 0.132));
    p.add(MAT.hazard, at(scaleUV(roundedBox(0.47, 0.06, 0.27, 0.01, 1), 3, 1), 0, 1.05, 0));
  });
  g.add(mesh(disc(0.15), labelMat('clock:16:47', () => clockFaceTexture(16, 47)), { pos: [0, 1.44, 0.133], cast: false, name: 'dial' }));
  const plate = labelMat('punchPlate', () => labelTexture('MMW · TIME CLOCK', { w: 384, h: 80, bg: 0x16297a, fg: '#ffffff' }));
  g.add(mesh(plane(0.36, 0.075), plate, { pos: [0, 1.22, 0.132], cast: false, name: 'plate' }));
  const lever = pivot('lever', [0.25, 1.3, 0]);
  assemble(lever, 'punchLever', (p) => {
    p.add(MAT.steel, strut(0.02, 0, 0, 0, 0.03, 0.22, 0.1, 6));
    p.add(LM().red, at(ellipsoid(0.045, 0.045, 0.045, 10), 0.03, 0.24, 0.11));
  });
  g.add(lever);
  const card = mesh(plane(0.2, 0.3), MAT.paperBlank, { pos: [0, 1.26, 0.17], rot: [-0.12, 0, 0], name: 'card' });
  g.add(card);
  g.userData.card = card;
  g.userData.lever = lever;
  g.userData.slot = new THREE.Vector3(0, 1.14, 0.17);
  return g;
}

// A tired hatchback with one grey door. The nose points along +X.
export function buildHatchback() {
  const g = pivot('hatchback');
  assemble(g, 'hatchback', (p) => {
    const L = LM();
    const prof = [[-1.95, 0.32], [1.93, 0.32], [1.98, 0.66], [1.8, 0.9], [0.85, 1.0], [0.15, 1.46], [-1.45, 1.4], [-1.88, 0.98], [-1.98, 0.62]];
    p.add(MAT.carPaint, extrudeShape(prof, 1.62, 0.09));
    p.add(L.tyre, at(roundedBox(0.22, 0.2, 1.7, 0.07, 1), 1.93, 0.45, 0));
    p.add(L.tyre, at(roundedBox(0.2, 0.2, 1.7, 0.07, 1), -1.95, 0.46, 0, 0.05, 0, 0.06));
    for (const sx of [-1.22, 1.22]) {
      for (const sz of [-1, 1]) {
        p.add(L.tyre, at(scaleUV(ribbedCylinder(0.31, 0.22, 3, 0.012, 20), 6, 1), sx, 0.31, sz * 0.74, HALF_PI));
        p.add(MAT.steel, at(cylinder(0.17, 0.17, 0.24, 14), sx, 0.31, sz * 0.74, HALF_PI));
        p.add(L.tyre, at(torusArc(0.37, 0.045, Math.PI, 14, 6), sx, 0.33, sz * 0.83));
      }
    }
    for (const sz of [-1, 1]) {
      p.add(L.darkGlass, at(extrudeShape([[-1.28, 1.04], [-0.42, 1.04], [-0.42, 1.37], [-1.02, 1.36]], 0.02, 0), 0, 0, sz * 0.815));
      p.add(L.darkGlass, at(extrudeShape([[-0.32, 1.04], [0.7, 1.04], [0.12, 1.38], [-0.32, 1.37]], 0.02, 0), 0, 0, sz * 0.815));
      p.add(L.white, at(ellipsoid(0.07, 0.09, 0.16, 10), 1.93, 0.72, sz * 0.55));
      p.add(L.tailRed, at(roundedBox(0.05, 0.12, 0.3, 0.02, 1), -1.97, 0.74, sz * 0.55));
      p.add(MAT.carPaint, at(ellipsoid(0.09, 0.06, 0.05, 8), 0.78, 1.06, sz * 0.88));
    }
    p.add(L.darkGlass, at(roundedBox(0.8, 0.03, 1.36, 0.01, 1), 0.511, 1.247, 0, 0, 0, Math.atan2(0.46, -0.7)));
    p.add(L.darkGlass, at(roundedBox(0.5, 0.03, 1.3, 0.01, 1), -1.679, 1.204, 0, 0, 0, Math.atan2(0.42, 0.43)));
    p.add(L.primer, at(roundedBox(1.02, 0.6, 0.03, 0.03, 1), 0.2, 0.72, 0.81));
    p.add(MAT.steel, at(roundedBox(0.14, 0.03, 0.03, 0.01, 1), -0.15, 0.9, 0.835));
    p.add(L.white, at(roundedBox(0.02, 0.13, 0.4, 0.005, 1), -2.02, 0.56, 0));
    p.add(MAT.steelDark, strut(0.008, -1.2, 1.4, 0.5, -1.5, 1.95, 0.5, 4));
  });
  g.userData.door = new THREE.Vector3(0.2, 0, 0.95);
  g.userData.dash = new THREE.Vector3(0.95, 1.03, 0.3);
  return g;
}

export function buildCone() {
  const g = pivot('cone');
  assemble(g, 'cone', (p) => {
    const L = LM();
    p.add(L.tyre, at(roundedBox(0.42, 0.05, 0.42, 0.02, 1), 0, 0.025, 0));
    p.add(L.orange, lathe([[0.15, 0.05], [0.035, 0.62], [0.03, 0.66], [0, 0.66]], 16));
    p.add(L.white, lathe([[0.122, 0.3], [0.096, 0.44]], 16));
  });
  return g;
}

let _barriers = 0;
export function buildBarrier() {
  const g = pivot('barrier');
  assemble(g, 'barrier', (p) => {
    for (const s of [-1, 1]) {
      const x = s * 0.78;
      p.add(MAT.steelDark, strut(0.03, x, 0, 0.32, x, 1.0, 0, 6));
      p.add(MAT.steelDark, strut(0.03, x, 0, -0.32, x, 1.0, 0, 6));
      p.add(MAT.steelDark, strut(0.02, x, 0.35, 0.2, x, 0.35, -0.2, 6));
    }
    p.add(MAT.hazard, at(scaleUV(roundedBox(1.9, 0.24, 0.05, 0.02, 1), 8, 1), 0, 0.88, 0.05));
    p.add(MAT.hazard, at(scaleUV(roundedBox(1.9, 0.16, 0.05, 0.02, 1), 12, 1), 0, 0.5, 0.19));
    p.add(MAT.steelDark, at(cylinder(0.05, 0.06, 0.08, 8), 0.7, 1.05, 0));
  });
  const lamp = pivot('flasher');
  assemble(lamp, 'barrierLamp', (p) => p.add(MAT.glowOrange, at(ellipsoid(0.07, 0.08, 0.07, 10), 0.7, 1.15, 0)));
  g.add(lamp);
  const ph = (_barriers++ * 0.37) % 1;
  g.userData.animate = (t) => {
    lamp.visible = (t * 1.4 + ph) % 1 < 0.5;
  };
  return g;
}

let _vents = 0;
export function buildSteamVent() {
  const g = pivot('steamVent');
  assemble(g, 'steamVent', (p) => {
    p.add(MAT.steelDark, at(cylinder(0.16, 0.2, 0.08, 12), 0, 0.04, 0));
    p.add(MAT.steel, at(ribbedCylinder(0.1, 0.42, 3, 0.015, 12), 0, 0.28, 0));
    p.add(MAT.brass, at(lathe([[0.11, 0], [0.13, 0.05], [0.06, 0.14], [0.07, 0.2]], 12), 0, 0.48, 0));
    p.add(MAT.steelDark, strut(0.015, 0.1, 0.3, 0, 0.2, 0.3, 0, 5));
    p.add(LM().red, at(torusArc(0.11, 0.018, TAU, 14, 6), 0.2, 0.3, 0, 0, HALF_PI, 0));
  });
  g.userData.emitter = { preset: 'steam', rate: 16, x: 0, y: 0.72, z: 0, dir: { x: 0, y: 1, z: 0 }, period: 2.6, duty: 0.55, phase: (_vents++ * 0.9) % 2.6 };
  return g;
}

// ------------------------------------------------------------------ home
export function buildStickyNote(text = ENDING.note, size = 0.1) {
  const g = pivot('stickyNote');
  const label = String(text).replace(/\s{2,}/g, '\n');
  const mat = labelMat('note:' + label, () => labelTexture(label, {
    w: 256, h: 256, bg: '#ffe45a', fg: '#2a3a8a', font: FONT_HAND, weight: '700', pad: 0.12
  }), 'paper');
  let geo = _flats.get('note');
  if (!geo) {
    geo = new THREE.PlaneGeometry(1, 1, 1, 4);
    deform(geo, (v) => {
      const t = 0.5 - v.y;
      v.z += t * t * 0.14;
    });
    _flats.set('note', geo);
  }
  g.add(mesh(geo, mat, { scale: size, rot: [0, 0, 0.05], cast: false, name: 'note' }));
  return g;
}

function milkTexture() {
  return makeCanvasTexture(256, 512, (ctx, w, h) => {
    const parts = String(ENDING.carton).split(' ');
    ctx.fillStyle = '#fbfaf4';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#d9342b';
    ctx.fillRect(0, 0, w, 96);
    ctx.fillRect(0, h - 70, w, 70);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 40px ' + FONT;
    ctx.fillText('MERIDIA DAIRY', w / 2, 50, w - 20);
    ctx.fillStyle = '#d9342b';
    ctx.font = '900 150px ' + FONT;
    ctx.fillText(parts[0] || '2%', w / 2, 220, w - 16);
    ctx.font = '900 84px ' + FONT;
    ctx.fillText(parts[1] || 'MILK', w / 2, 350, w - 16);
    ctx.fillStyle = '#2a2a30';
    ctx.font = '700 26px ' + FONT;
    ctx.fillText('NOT THE BLUE ONE', w / 2, 414, w - 20);
  }, { repeat: false });
}

export function buildMilkCarton() {
  const g = pivot('milkCarton');
  let body = _flats.get('milkBody');
  if (!body) _flats.set('milkBody', (body = at(roundedBox(0.095, 0.2, 0.095, 0.008, 1), 0, 0.1, 0)));
  g.add(mesh(body, labelMat('milk', milkTexture), { name: 'carton' }));
  assemble(g, 'milkTop', (p) => {
    p.add(LM().white, at(extrudeShape([[-0.0475, 0], [0.0475, 0], [0, 0.045]], 0.095, 0), 0, 0.2, 0));
    p.add(LM().white, at(roundedBox(0.008, 0.02, 0.095, 0.002, 1), 0, 0.252, 0));
  });
  return g;
}

export function buildWallClock(hour = 18, minute = 4) {
  const g = pivot('wallClock');
  assemble(g, 'wallClock', (p) => {
    p.add(LM().shade, at(cylinder(0.19, 0.19, 0.05, 28), 0, 0, 0.025, HALF_PI));
    p.add(MAT.chrome, at(torusArc(0.18, 0.014, TAU, 28, 6), 0, 0, 0.05));
  });
  g.add(mesh(disc(0.168), labelMat(`clock:${hour}:${minute}`, () => clockFaceTexture(hour, minute)), { pos: [0, 0, 0.052], cast: false, name: 'face' }));
  return g;
}

// Meatloaf, mash and peas, still warm; a fork and a glass of milk beside it.
export function buildDinnerPlate() {
  const g = pivot('dinnerPlate');
  assemble(g, 'dinnerPlate', (p) => {
    const L = LM();
    p.add(MAT.ceramic, lathe([[0, 0], [0.09, 0], [0.14, 0.02], [0.13, 0.024], [0.085, 0.009], [0, 0.009]], 24));
    p.add(L.meat, at(roundedBox(0.11, 0.045, 0.07, 0.015, 2), -0.02, 0.032, -0.02, 0, 0.3, 0));
    p.add(L.mash, at(ellipsoid(0.045, 0.03, 0.04, 10), 0.05, 0.03, 0.03));
    for (let i = 0; i < 8; i++) p.add(L.pea, at(ellipsoid(0.008, 0.008, 0.008, 6), -0.03 + Math.cos(i * 2.4) * 0.03, 0.017, 0.055 + Math.sin(i * 2.4) * 0.02));
    p.add(MAT.chrome, at(roundedBox(0.012, 0.004, 0.17, 0.002, 1), 0.18, 0.004, 0));
    p.add(MAT.glass, at(cylinder(0.035, 0.03, 0.12, 14), 0.24, 0.06, 0.16));
    p.add(L.milk, at(cylinder(0.031, 0.027, 0.085, 12), 0.24, 0.047, 0.16));
  });
  return g;
}

function chairParts(p, x, facing) {
  const wood = tinted(MAT.wood, 0xd8c0a0);
  p.add(wood, at(roundedBox(0.44, 0.04, 0.42, 0.015, 1), x, 0.45, 0));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.add(wood, at(roundedBox(0.04, 0.43, 0.04, 0.01, 1), x + sx * 0.19, 0.215, sz * 0.18));
  for (const sz of [-1, 1]) p.add(wood, at(roundedBox(0.04, 0.58, 0.04, 0.01, 1), x - facing * 0.2, 0.74, sz * 0.18));
  for (const y of [0.72, 0.92]) p.add(wood, at(roundedBox(0.03, 0.1, 0.36, 0.01, 1), x - facing * 0.2, y, 0));
}

// The kitchen at 6:04 PM. Floor at y = 0; Walt sits at the origin facing +X.
// userData: seat, lamp, look (Vector3), tableY, and the plate, milk, note, drawing and clock objects.
export function buildKitchen() {
  const g = pivot('kitchen');
  assemble(g, 'kitchen', (p) => {
    const L = LM();
    p.add(MAT.wood, worldUV(at(roundedBox(8, 0.2, 4.4, 0.02, 1), 0, -0.1, 0.5), 1.6));
    p.add(MAT.wallpaper, worldUV(at(roundedBox(8, 3.2, 0.2, 0.02, 1), 0, 1.6, -1.8), 1.1));
    p.add(MAT.wallpaper, worldUV(at(roundedBox(0.2, 3.2, 4.4, 0.02, 1), -4.0, 1.6, 0.5), 1.1));
    p.add(MAT.wallpaper, worldUV(at(roundedBox(0.2, 3.2, 4.4, 0.02, 1), 4.0, 1.6, 0.5), 1.1));
    p.add(L.white, at(roundedBox(8, 0.14, 0.04, 0.01, 1), 0, 0.07, -1.68));
    // counter and cupboards
    p.add(L.cabinet, at(roundedBox(2.4, 0.86, 0.6, 0.03, 1), 2.6, 0.43, -1.38));
    p.add(MAT.ceramic, at(roundedBox(2.5, 0.05, 0.66, 0.02, 1), 2.6, 0.885, -1.36));
    p.add(L.cabinet, at(roundedBox(2.4, 0.7, 0.36, 0.03, 1), 2.6, 2.05, -1.5));
    for (const x of [1.8, 2.6, 3.4]) p.add(MAT.chrome, at(ellipsoid(0.02, 0.02, 0.02, 8), x, 0.6, -1.06));
    // fridge
    p.add(MAT.ceramic, at(roundedBox(0.78, 1.72, 0.7, 0.06, 2), -1.25, 0.86, -1.33));
    p.add(MAT.steelDark, at(roundedBox(0.74, 0.015, 0.02, 0.005, 1), -1.25, 1.18, -0.975));
    p.add(MAT.chrome, at(roundedBox(0.03, 0.36, 0.04, 0.01, 1), -0.95, 1.44, -0.955));
    p.add(MAT.chrome, at(roundedBox(0.03, 0.5, 0.04, 0.01, 1), -0.95, 0.8, -0.955));
    // table
    p.add(MAT.wood, worldUV(at(roundedBox(1.3, 0.05, 0.85, 0.02, 1), 0.98, 0.735, 0), 0.9));
    p.add(MAT.wood, at(roundedBox(1.14, 0.08, 0.7, 0.01, 1), 0.98, 0.67, 0));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.add(MAT.wood, at(roundedBox(0.06, 0.71, 0.06, 0.015, 1), 0.98 + sx * 0.57, 0.355, sz * 0.35));
    chairParts(p, -0.02, 1);
    chairParts(p, 1.98, -1);
    // window with the last of the evening, pendant lamp
    p.add(L.white, at(roundedBox(1.22, 1.02, 0.06, 0.02, 1), 0.85, 1.5, -1.69));
    p.add(glowOf(0xff9a5a, 1.3), at(roundedBox(1.08, 0.88, 0.02, 0.005, 1), 0.85, 1.5, -1.655));
    p.add(L.white, at(roundedBox(0.04, 0.9, 0.03, 0.005, 1), 0.85, 1.5, -1.645));
    p.add(L.white, at(roundedBox(1.1, 0.04, 0.03, 0.005, 1), 0.85, 1.5, -1.645));
    p.add(MAT.steelDark, strut(0.008, 0.98, 3.2, 0, 0.98, 1.95, 0, 5));
    p.add(L.shade, at(lathe([[0.05, 0.24], [0.1, 0.2], [0.3, 0], [0.31, 0]], 20), 0.98, 1.72, 0));
    p.add(MAT.lampWarm, at(ellipsoid(0.07, 0.08, 0.07, 10), 0.98, 1.8, 0));
    // magnets
    for (const m of [[-1.44, 1.52], [-1.06, 1.52]]) p.add(L.red, at(ellipsoid(0.02, 0.02, 0.012, 8), m[0], m[1], -0.972));
  });
  const plate = buildDinnerPlate();
  plate.position.set(0.62, 0.76, 0.02);
  const milk = buildMilkCarton();
  milk.position.set(1.14, 0.76, -0.18);
  milk.rotation.y = -0.5;
  const clock = buildWallClock(18, 4);
  clock.position.set(-0.3, 1.82, -1.7);
  const note = buildStickyNote(ENDING.note, 0.16);
  note.position.set(-1.0, 0.96, -0.972);
  const drawing = mesh(plane(0.44, 0.33), MAT.kidDrawing, { pos: [-1.25, 1.4, -0.974], rot: [0, 0, 0.06], cast: false, name: 'drawing' });
  g.add(plate, milk, clock, note, drawing);
  Object.assign(g.userData, {
    seat: new THREE.Vector3(0, 0.47, 0), facing: 1, tableY: 0.76,
    lamp: new THREE.Vector3(0.98, 1.78, 0), look: new THREE.Vector3(0.3, 1.0, 0),
    plate, milk, clock, note, drawing
  });
  return g;
}

// ------------------------------------------------------------------ registry
// type (src/data/levels.js) -> (args) => Group
export const PROP_BUILDERS = {
  dome: (a = {}) => buildDome(a),
  tower: (a = {}) => buildSteppedTower(a),
  palm: (a = {}) => buildPalm(a),
  pipe: (a = {}) => buildPipeRun(a.points, a.r, a),
  tank: (a = {}) => buildTank(a),
  turretDeco: () => buildTurretDeco(),
  ladder: (a = {}) => buildLadder(a.h || 5),
  railing: (a = {}) => buildRailing(a.w || 4),
  gantry: (a = {}) => buildGantry(a.w || 5, a.h || 2.8),
  vent: () => buildVent(),
  lamp: (a = {}) => buildLamp(a.theme),
  sign: (a = {}) => buildSign(a.text, a.style),
  crate: (a = {}) => buildCrate(a.s || 1),
  billboard: (a = {}) => buildBillboard(a.text),
  pylon: (a = {}) => buildGridPylon(a.h, a.color),
  punchClock: () => buildPunchClock(),
  hatchback: () => buildHatchback(),
  cone: () => buildCone(),
  barrier: () => buildBarrier(),
  steam: () => buildSteamVent()
};

// Builds a prop by type; unknown types give an empty group instead of throwing.
export function buildProp(type, args) {
  const fn = PROP_BUILDERS[type];
  if (!fn) return pivot('unknown:' + type);
  try {
    return fn(args || {});
  } catch (err) {
    console.error('[props] could not build "' + type + '":', err);
    return pivot('failed:' + type);
  }
}