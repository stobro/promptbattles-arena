import { PALETTES as P } from '../data/codex.js';
import { clamp, hash32, sinTurn } from '../core/math.js';
import { makeLayer } from './surface.js';

const { floor, round, ceil, min, max, abs } = Math;
const mod = (v, p) => v - floor(v / p) * p;
const dice = (k, i, salt = 0) => hash32(k, i, salt) / 4294967296;
const EMPTY = Object.freeze([]);

function native(c) {
  c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.imageSmoothingEnabled = false;
  c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
}

function inkLine(c, x, y, u, v) {
  x = round(x); y = round(y); u = round(u); v = round(v);
  const dx = abs(u - x), dy = -abs(v - y), sx = x < u ? 1 : -1, sy = y < v ? 1 : -1;
  let e = dx + dy;
  for (;;) {
    c.fillRect(x, y, 1, 1);
    if (x === u && y === v) return;
    const d = 2 * e;
    if (d >= dy) { e += dy; x += sx; }
    if (d <= dx) { e += dx; y += sy; }
  }
}

export function createWeather(seed = 0x933b) {
  return { seed: seed >>> 0, tick: 0, previousTick: null, room: null, source: null,
    climate: {}, flash: 0, strikeAge: Infinity, strikeSeed: 0, reduced: false,
    rain: 0, fog: 0, wind: 0, gutters: [], lamps: [], floors: [], skyBanks: new Map(),
    wick: null, mirror: null };
}

function survey(w) {
  const s = w.room?.spec;
  w.gutters.length = w.lamps.length = w.floors.length = 0;
  if (!s) return;
  for (const p of s.props) {
    if (/gutter|spout/i.test(p.kind)) w.gutters.push(p);
    else if (p.kind === 'timberHouse')
      w.gutters.push({ id: p.id, x: p.x - p.w * .49, y: p.y - p.h, fall: p.h });
  }
  for (const b of s.breakables) if (b.halo) w.lamps.push(b);
  for (const t of w.room.compiled.tiles)
    if (t.frame === 'room' && t.top && t.top.normal.y < -.6) w.floors.push(t.top);
}

export function stepWeather(w, input, tick, events) {
  const room = input?.room ?? (input?.compiled ? input : null);
  let climate = input?.climate ?? room?.spec.climate ?? input;
  if (typeof climate === 'string') climate = { kind: climate };
  climate ??= {};
  const t = max(0, floor(tick ?? w.tick + 1));
  const contiguous = room === w.room && climate === w.source && w.previousTick != null &&
    t === w.previousTick + 1;
  if (w.room !== room) { w.room = room; survey(w); }
  w.climate = w.source = climate; w.reduced = !!input?.reducedFlashes;
  w.tick = w.previousTick = t;
  w.rain = climate.kind === 'rain' ? climate.density ?? .65 :
    climate.kind === 'forest' ? (climate.density ?? .2) * .7 : 0;
  w.fog = clamp(climate.mist ?? .18, 0, 1);
  w.wind = climate.wind ?? -.44;
  // Climate times are authored room cues; an empty list means SILENCE.
  // Repeat a distant shower only on a long, uninterrupted manual visit.
  const strikes = Array.isArray(climate.lightning) ? climate.lightning : EMPTY;
  const period = max(720, (strikes[strikes.length - 1] ?? 0) + 360);
  const u = mod(t, period), delay = climate.thunderDelay ?? 14;
  w.strikeAge = Infinity;
  for (const at of strikes) {
    if (u >= at && u - at < w.strikeAge) {
      w.strikeAge = u - at; w.strikeSeed = hash32(w.seed, at, floor(t / period));
    }
    if (contiguous && u === at + delay && events) {
      const e = { type: 'thunder', sound: 'thunder', roomId: room?.id, tick: t, gain: .77 };
      if (events.push) events.push(e); else events.emit('thunder', e);
    }
  }
  const age = w.strikeAge;
  w.flash = (age < 3 ? 1 - age * .25 : age < 6 ? .1 : age < 10 ? .45 * (10 - age) / 4 :
    age < 21 ? .11 * (21 - age) / 11 : 0) * (w.reduced ? .19 : 1);
}

function bank(w, index) {
  if (w.skyBanks.has(index)) return w.skyBanks.get(index);
  const W = 256, H = 26, L = makeLayer(W, H), p = L.ctx;
  for (let x = 0; x < W; x++) {
    const u = x / W, mean = 13 + 3 * sinTurn(2 * u + index / 4) + 2 * sinTurn(5 * u + .22);
    const thick = max(0, 4 + 4 * sinTurn(u + index * .3) + 2 * sinTurn(u * 3 + .63));
    const y = round(mean - thick * .63);
    p.globalAlpha = .34; p.fillStyle = P.mist[3];
    p.fillRect(x, y, 1, floor(thick * 1.3));
    p.globalAlpha = .31; p.fillStyle = P.mist[4];
    p.fillRect(x, y + 1, 1, floor(thick * .37));
  }
  p.fillStyle = P.mist[5]; p.globalAlpha = .24;
  for (let i = 0; i < 49; i++) {
    const k = hash32(index, i, 42), x = k % W, y = 7 + ((k >>> 9) % 13), len = 1 + ((k >>> 20) % 17);
    p.fillRect(x, y, len, 1);
    if (x + len > W) p.fillRect(x - W, y, len, 1);
  }
  w.skyBanks.set(index, L); return L;
}

function mist(c, w, v, index, baseline, par, strength) {
  if (w.fog <= 0) return;
  const L = bank(w, index), drift = w.tick * (.025 + index * .033) * signWind(w.wind);
  const x0 = floor(mod(-v.left * par + drift, L.width)) - L.width;
  const y = round(baseline - v.top * par + sinTurn(w.tick / 477 + index) * 2 - L.height / 2);
  c.globalAlpha = w.fog * strength;
  for (let x = x0; x < v.pixelWidth; x += L.width) c.drawImage(L.canvas, x, y);
  c.globalAlpha = 1;
}
const signWind = w => w < 0 ? -1 : 1;

function lightning(c, w, v) {
  const light = w.flash;
  if (!light) return;
  c.fillStyle = P.moon[3]; c.globalAlpha = .20 * light;
  c.fillRect(0, 0, v.pixelWidth, v.pixelHeight);
  if (w.reduced || w.strikeAge >= 10) return;
  const key = w.strikeSeed;
  let x = round(v.pixelWidth * (.24 + .48 * dice(key, 0))), y = 0;
  for (let i = 0; y < 89; i++) {
    const u = x + floor(dice(key, i, 1) * 19) - 9, b = y + 6 + floor(dice(key, i, 2) * 10);
    c.globalAlpha = light * .26; c.fillStyle = P.amethyst[4]; inkLine(c, x - 1, y, u - 1, b);
    c.globalAlpha = light * .93; c.fillStyle = P.moon[5]; inkLine(c, x, y, u, b);
    if (i === 2 || i === 4) {
      c.globalAlpha = .55 * light; c.fillStyle = P.mist[5];
      const side = i === 2 ? -1 : 1;
      inkLine(c, u, b, u + side * 9, b + 6);
      inkLine(c, u + side * 9, b + 6, u + side * 14, b + 18);
    }
    x = u; y = b;
  }
}

function rain(c, w, v, near) {
  if (!w.rain) return;
  const W = (near ? 23 : 17) * max(1, v.pixelWidth / 1500), H = near ? 25 : 20;
  const tx = -v.left * (near ? .96 : .43) + w.tick * w.wind * (near ? 1.44 : .88);
  const ty = -v.top * (near ? .92 : .41) + w.tick * (near ? 3.83 : 2.29);
  const key = w.seed ^ (near ? 0x9201 : 0xc392);
  for (let i = floor((-tx - 8) / W); i <= ceil((v.pixelWidth - tx + 8) / W); i++)
    for (let j = floor((-ty - 8) / H); j <= ceil((v.pixelHeight - ty) / H); j++) {
      const k = hash32(key, i, j);
      if ((k & 255) > w.rain * 219) continue;
      const x = round(tx + (i + ((k >>> 8) & 255) / 256) * W);
      const y = round(ty + (j + ((k >>> 16) & 255) / 256) * H);
      if (!near && y > 178) continue;
      const len = (near ? 4 : 2) + ((k >>> 24) & 1);
      c.fillStyle = P.mist[near ? 5 : 4]; c.globalAlpha = (near ? .30 : .18) + w.flash * .17;
      inkLine(c, x, y, x + round(len * w.wind * .47), y + len);
    }
}

export function paintSkyWeather(c, w, v) {
  native(c);
  try {
    mist(c, w, v, 0, w.room?.vistaSpec?.horizon ?? 114, .2, w.rain ? .84 : .4);
    lightning(c, w, v); rain(c, w, v, false);
  } finally { c.restore(); }
}

function pin(w, p) {
  if (!p.frame || p.frame === 'room') return p;
  const m = w.room.framePose(p.frame, 1).matrix;
  return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f };
}

function halo(w) {
  if (w.wick) return w.wick;
  const L = makeLayer(37, 37), p = L.ctx;
  for (let y = -18; y <= 18; y++) for (let x = -18; x <= 18; x++) {
    const fall = 1 - Math.hypot(x / 18, y / 18);
    if (fall <= 0) continue;
    const k = floor(fall * 9);
    p.globalAlpha = .004 * (1 + k) ** 2; p.fillStyle = P.ember[k > 6 ? 4 : 2];
    p.fillRect(x + 18, y + 18, 1, 1);
  }
  return w.wick = L;
}

function runoff(c, w, v) {
  if (!w.climate.runoff) return;
  c.fillStyle = P.water[5];
  for (const g of w.gutters) {
    const q = pin(w, g), x = round(q.x * v.zoom + v.tx), y = round(q.y * v.zoom + v.ty);
    if (x < -3 || x > v.pixelWidth + 3) continue;
    const k = hash32(w.seed, g.id), t = mod(w.tick + (k >>> 12), 20 + k % 19);
    const d = .079 * t * t;
    if (d > (g.fall ?? 30)) continue;
    c.globalAlpha = .67; c.fillRect(x + round(w.wind * t * .1), y + round(d * v.zoom), 1,
      clamp(round(t * .2 * v.zoom), 1, 5));
  }
  if (!w.rain) return;
  for (const f of w.floors) {
    const l = max(v.left - 3, f.a.x), r = min(v.right + 3, f.b.x);
    if (l >= r) continue;
    for (let i = floor(l / 25); i <= floor(r / 25); i++) {
      const k = hash32(w.seed, f.id, i), t = mod(w.tick + (k >>> 8), 39 + k % 13);
      if (t > 5) continue;
      const x = i * 25 + 2 + (k >>> 4) % 21;
      if (x < l || x >= r) continue;
      const y = f.a.y + (f.b.y - f.a.y) * (x - f.a.x) / (f.b.x - f.a.x);
      const sx = round(x * v.zoom + v.tx), sy = round(y * v.zoom + v.ty);
      c.globalAlpha = .48 - .055 * t;
      c.fillRect(sx - (t >> 1), sy - (t < 3 ? t : 5 - t), 1, 1);
      c.fillRect(sx + (t >> 1) + 1, sy - 1, 1, 1);
    }
  }
}

export function paintNearWeather(c, w, v) {
  native(c);
  try {
    mist(c, w, v, 1, 170, .70, w.climate.kind === 'crypt' ? .73 : .45);
    c.globalCompositeOperation = 'lighter';
    for (const p of w.lamps) {
      if (w.room.destroyed.has(p.id)) continue;
      const q = pin(w, p), l = p.halo;
      const x = round((q.x + l.x) * v.zoom + v.tx), y = round((q.y + l.y) * v.zoom + v.ty);
      const r = max(3, round(l.radius * v.zoom));
      if (x + r < 0 || x - r >= v.pixelWidth) continue;
      c.globalAlpha = .79 + .14 * sinTurn(w.tick / 38 + dice(w.seed, p.id)) +
        .07 * dice(w.seed, p.id, floor(w.tick / 3));
      c.drawImage(halo(w).canvas, x - r, y - r, 2 * r + 1, 2 * r + 1);
    }
    c.globalCompositeOperation = 'source-over';
    if (!w.rain || w.climate.kind === 'forest') {
      const scroll = v.left * .75 - w.tick * .05;
      for (let i = floor(scroll / 33); i <= ceil((v.pixelWidth + scroll) / 33); i++) {
        const k = hash32(w.seed, i), a = w.tick / (149 + k % 61) + dice(k, 1);
        const x = round(i * 33 + k % 29 - scroll + 4 * sinTurn(a));
        const y = round(29 + ((k >>> 9) % 145) - v.top * .54 + 6 * sinTurn(a * .75));
        c.fillStyle = w.climate.kind === 'crypt' ? P.teal[4] : P.wax[3];
        c.globalAlpha = .36 + .22 * sinTurn(a * .8); c.fillRect(x, y, 1, 1);
      }
    }
    rain(c, w, v, true);
    runoff(c, w, v);
  } finally { c.restore(); }
}

/* Reflect one exposure, including the actors and the current pane mask.
 * Never read pixels back to the CPU. Source coordinates are clipped,
 * even when the waterline is just outside a portrait camera's crop. */
export function paintWater(c, w, spans, v) {
  if (!spans?.length) return;
  const W = c.canvas.width, H = c.canvas.height;
  let captured = false;
  native(c);
  try {
    for (const span of spans) {
      const b = span.bounds ?? span, pos = pin(w, b);
      const x = round(pos.x * v.zoom + v.tx), y = round(pos.y * v.zoom + v.ty);
      const l = max(0, x), r = min(W, round((pos.x + b.w) * v.zoom + v.tx));
      const top = max(0, y), bot = min(H, round((pos.y + (b.depth ?? b.h)) * v.zoom + v.ty));
      if (l >= r || top >= bot) continue;
      if (!captured) {
        if (!w.mirror || w.mirror.width !== W || w.mirror.height !== H) w.mirror = makeLayer(W, H);
        w.mirror.ctx.globalCompositeOperation = 'copy';
        w.mirror.ctx.drawImage(c.canvas, 0, 0);
        captured = true;
      }
      const palette = P[b.ramp] ?? P.water, speed = span.flow ?? .19;
      const key = hash32(w.seed, span.id);
      c.save();
      try {
        c.beginPath(); c.rect(l, top, r - l, bot - top); c.clip();
        c.globalAlpha = .95; c.fillStyle = palette[1]; c.fillRect(l, top, r - l, bot - top);
        for (let j = top; j < bot; j += 2) {
          const d = j - y, src = y - 1 - floor(d * .90) - (span.sampleLift ?? 0);
          if (src < 0 || src >= H) continue;
          const shift = round((sinTurn(d * .077 + w.tick * speed * .01) +
            .61 * sinTurn(d * .11 - w.tick * .006)) * min(3.4, .45 + .11 * d));
          c.globalAlpha = max(.17, .67 - .009 * d);
          c.drawImage(w.mirror.canvas, 0, src, W, 1, shift, j, W, min(2, bot - j));
        }
        for (let j = top + 1; j < bot; j += 3) {
          const off = v.tx + w.tick * speed * (.3 + mod(j - y, 13) * .016);
          for (let i = floor((l - off) / 21) - 1; i <= ceil((r - off) / 21); i++) {
            const k = hash32(key, i, j - y);
            if ((k & 15) > 4) continue;
            const glow = .5 + .5 * sinTurn(w.tick / 106 + (k >>> 7) / 32);
            c.fillStyle = palette[3 + (k & 1)]; c.globalAlpha = .21 + glow * .39;
            c.fillRect(round(off + i * 21 + (k >>> 5) % 17), j, 1 + round(glow * (k % 8)), 1);
          }
        }
        c.globalAlpha = .69; c.fillStyle = palette[3]; c.fillRect(l, y, r - l, 1);
      } finally { c.restore(); }
    }
  } finally { c.restore(); }
}