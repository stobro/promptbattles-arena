import { PALETTES } from '../data/codex.js';
import { hash32, clamp } from '../core/math.js';
import { wildProp } from '../art/wilds.js';
import { architectureParts } from '../art/masonry.js';
import { stamp } from '../art/loom.js';
import { makeLayer } from './surface.js';

const paintings = Symbol('panorama');
const compiled = new WeakMap();
const { floor, round, ceil, min, max } = Math;
const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const mod = (x, n) => x - floor(x / n) * n;

function book(r) {
  let b = r.caches.get(paintings);
  if (!b) {
    b = { vistas: new Map(), dispose() { this.vistas.clear(); } };
    r.caches.set(paintings, b);
  }
  return b;
}

/* The wash is deliberately low-frequency. Limit stipple to a few rows
 * between each pair of mixed colours so the negative sky doesn't buzz
 * when a rain stroke travels across it. */
function wash(v) {
  const L = makeLayer(8, 224), p = L.ctx;
  const ramp = PALETTES[v.sky] ?? PALETTES.night;
  const stops = v.skyStops ?? [[0, 0], [130, 4], [223, 2]];
  const rgb = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16));
  const inks = stops.map(([y, index]) => [y, rgb(ramp[index])]);
  for (let y = 0, j = 1; y < 224; y++) {
    while (j < inks.length - 1 && inks[j][0] < y) j++;
    const [y0, a] = inks[j - 1], [y1, b] = inks[j];
    const t = 8 * clamp((y - y0) / max(1, y1 - y0), 0, 1);
    for (let x = 0; x < 8; x++) {
      const u = (floor(t) + (bayer[4 * (y & 3) + (x & 3)] + .5 < (t % 1) * 16 ? 1 : 0)) / 8;
      p.fillStyle = `rgb(${a.map((c, i) => round(c + (b[i] - c) * u)).join(',')})`;
      p.fillRect(x, y, 1, 1);
    }
  }
  return L;
}

function art(room, l) {
  if (room.region === 'road' ||
      ['mourningMoon', 'peakKnife', 'roadMourner'].includes(l.cel))
    return [{ cel: wildProp(l.cel, l.id) }];
  const byId = architectureParts(l.id);
  if (byId?.length) return byId;
  return architectureParts(l.cel, l.w ?? l.period);
}

function plate(r, room, layer, motif) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const stamps = [];
  for (const q of art(room, layer) ?? []) {
    const p = typeof q === 'string' ? { cel: q } : q;
    if (!p.cel || p.visible === false) continue;
    const f = r.frame(p.cel, 0), x = p.x ?? 0, y = p.y ?? 0;
    const b = f.bounds, u = b.x - f.pivot.x, v = b.y - f.pivot.y;
    const left = x + (p.flipX ? -u - b.w : u), top = y + (p.flipY ? -v - b.h : v);
    x0 = min(x0, left); x1 = max(x1, left + b.w);
    y0 = min(y0, top); y1 = max(y1, top + b.h);
    stamps.push({ p, f, x, y });
  }
  if (!stamps.length) return null;
  const reveals = motif && room.spec.props.find(p => p.reveal === layer.id);
  return { layer, stamps, motif, reveals, x0, y0, x1, y1 };
}

function vista(r, room) {
  const v = room.vistaSpec, cache = book(r);
  let b = cache.vistas.get(room.compiled);
  if (b) return b;
  const plates = [], used = new Set();
  const put = (l, unique) => {
    if (used.has(l.id)) return;
    used.add(l.id);
    const p = plate(r, room, l, unique);
    if (p) plates.push(p);
  };
  // Motifs are their own survey list. The moon and the entire west
  // citadel are NOT layers; iterating just v.layers loses them both.
  for (const l of v.layers) {
    for (const m of v.motifs) if (m.before === l.id) put(m, true);
    put(l, false);
    for (const m of v.motifs) if (m.after === l.id) put(m, true);
  }
  for (const m of v.motifs) put(m, true);
  b = { wash: wash(v), patterns: new WeakMap(), plates };
  cache.vistas.set(room.compiled, b); compiled.set(room.compiled, b);
  return b;
}

function registration(p, room, v) {
  const l = p.layer, rate = l.parallax, z = 1 + (v.zoom - 1) * rate;
  const w = v.pixelWidth;
  let x;
  if (!p.motif) {
    x = -((room.originX + v.left) * rate) * z;
  } else if (p.reveals) {
    // The opening and the moon have one designed sight line when the
    // camera faces the throne. At other positions the moon drifts behind
    // the jamb rather than sticking to the wall like a painted medallion.
    x = (p.reveals.x - v.left) * v.zoom +
      (v.centreX - p.reveals.x) * .26 * v.zoom;
  } else {
    x = w / 2 + (l.x - 160) * min(1, w / 320) * z - v.left * rate * z;
    if (l.safeBand) x = clamp(x, l.safeBand[0] * w, l.safeBand[1] * w);
  }
  const y = (l.y - v.top * rate * .6) * z;
  return { x: round(x), y: round(y), z };
}

function stars(ctx, room, v, seconds) {
  const x0 = round((room.originX + v.left) * .032), y0 = round(v.top * .055);
  for (let i = floor(x0 / 32); i <= floor((v.pixelWidth + x0) / 32); i++) {
    for (let j = 0; j < 7; j++) {
      const k = hash32(i, j, 0x4455);
      if ((k & 7) < 4) continue;
      const x = i * 32 - x0 + ((k >>> 5) & 31), y = j * 13 - y0 + ((k >>> 11) % 13);
      const bright = mod(floor(seconds * 4) + (k >>> 16), 47) < 2;
      ctx.fillStyle = bright ? PALETTES.moon[3] : PALETTES.mist[2 + (k & 1)];
      ctx.fillRect(x, y, 1, 1);
    }
  }
}

export function paintPanorama(ctx, resources, room, view, simTime = 0) {
  const b = vista(resources, room);
  ctx.save();
  try {
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = false; ctx.globalAlpha = 1;
    let pattern = b.patterns.get(ctx);
    if (!pattern) {
      pattern = ctx.createPattern(b.wash.canvas, 'repeat-x');
      b.patterns.set(ctx, pattern);
    }
    ctx.fillStyle = pattern; ctx.fillRect(0, 0, view.pixelWidth, view.pixelHeight);
    if (room.region === 'road' || room.vistaSpec.id === 'bridge-crossing') stars(ctx, room, view, simTime);
    for (const p of b.plates) {
      const { x, y, z } = registration(p, room, view);
      const period = p.motif ? 1 : max(1, p.layer.period);
      const first = p.motif ? 0 : ceil((-x / z - p.x1) / period);
      const last = p.motif ? 0 : floor(((view.pixelWidth - x) / z - p.x0) / period);
      ctx.setTransform(z, 0, 0, z, x, y);
      for (let i = first; i <= last; i++)
        for (const q of p.stamps) stamp(ctx, q.f, i * period + q.x, q.y, q.p);
    }
  } finally { ctx.restore(); }
}

export function vistaInterests(room, view) {
  const out = [];
  for (const p of compiled.get(room.compiled)?.plates ?? []) {
    if (!p.motif) continue;
    const { x, y, z } = registration(p, room, view);
    const castle = p.layer.cel.startsWith('castle'), moon = p.layer.cel === 'mourningMoon';
    if (!moon && !castle) continue;
    const b = { x: x + p.x0 * z, y: y + p.y0 * z, w: (p.x1 - p.x0) * z,
      h: (p.y1 - p.y0) * z * (castle ? .7 : 1), kind: castle ? 'castle' : 'moon',
      weight: castle ? 1.15 : 1.5 };
    if (b.x + b.w > 0 && b.x < view.pixelWidth && b.y + b.h > 0 && b.y < view.pixelHeight)
      out.push(b);
  }
  return out;
}