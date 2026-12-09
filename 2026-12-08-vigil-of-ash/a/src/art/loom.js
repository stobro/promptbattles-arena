import { makeLayer } from '../render/surface.js';

/*
 * Cel coordinates are native pixel coordinates from top-left. Pivot and
 * sockets are POINTS in this same space, not offsets relative to each
 * other. The default pivot is bottom centre. stamp() places the pivot at
 * the requested world point; mirroring happens about that point.
 *
 * CelSpec:
 *   w,h; pivot?:{x,y}; sockets?:{name:{x,y}}; priority?:number
 *   ramp?:paletteName; ink?:{symbol:colour}; rows?:(string|array)[]
 *   parts?:{cel,x,y,flipX?,flipY?,swap?,onlyInk?}[]
 *   paint?:(pen)=>void
 *
 * Order is rows, parts, paint. Register recipes in any order before baking.
 * Paint is synchronous and deterministic. The pen clips at the cel edge.
 * Colours: '#rgb', '#rrggbb', 'ramp:index', [ramp,index], or a shade
 * number in the spec's ramp. Symbols in indexed rows are translated by
 * the ink table first. '.' / space / null in rows mean DO NOT WRITE.
 * No browser paths, antialiasing, readback or font rasterization.
 *
 * A part's (x,y) is its destination TOP LEFT, even when mirrored. `swap`
 * maps source ramp NAME to destination ramp name, preserving shade index.
 * `onlyInk` restricts writing to existing opaque destination pixels.
 * pen.mask(cel,x,y,fn,opts) clips the callback to the source silhouette.
 *
 * AtlasFrame: {id,page,x,y,w,h,pivot,sockets,bounds,silhouette}.
 * page.canvas is the drawable atlas; x,y address its source rectangle.
 * bounds is the tight cel-local opaque box. silhouette is a Uint16Array
 * of (row,startX,length) triples, including disjoint spans on the same row.
 */

const PAGE = 512;
const GUTTER = 1;
const LIMIT = 4096;
const FLASH = '#fff1d7';
const owns = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function size(n, name) {
  if (!Number.isInteger(n) || n < 1 || n > LIMIT) {
    throw new RangeError(`Invalid cel ${name}: ${n}`);
  }
  return n;
}

function point(p, x, y) {
  if (!p) return { x, y };
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) throw new Error('Nonfinite cel point');
  return { x: p.x, y: p.y };
}

// Packed as 0xffRRGGBB; integer zero means transparent. Convert to RGBA
// bytes explicitly on upload, independently of CPU endianness.
function hexWord(s) {
  if (/^#[0-9a-f]{3}$/i.test(s)) {
    s = '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
  }
  if (!/^#[0-9a-f]{6}$/i.test(s)) throw new Error(`Expected opaque hex colour: ${s}`);
  return (0xff000000 | parseInt(s.slice(1), 16)) >>> 0;
}

export function createLoom(palettes) {
  const ramps = new Map(), colours = new Map();
  for (const [name, ramp] of Object.entries(palettes)) {
    ramps.set(name, Uint32Array.from(ramp, (hex, i) => {
      const c = hexWord(hex);
      colours.set(hex, c);
      colours.set(`${name}:${i}`, c);
      return c;
    }));
  }
  return {
    palettes, ramps, colours,
    recipes: new Map(), clips: new Map(), frames: new Map(),
    masters: new Map(), building: new Set(), pages: [],
    queue: [], dirty: false, serial: 0, remaining: 0
  };
}

function colour(l, value, defaultRamp) {
  if (typeof value === 'string') {
    let c = l.colours.get(value);
    if (c !== undefined) return c;
    if (value[0] === '#') {
      c = hexWord(value);
      l.colours.set(value, c);
      return c;
    }
    if (/^\d+$/.test(value)) value = Number(value);
  }
  const arr = Array.isArray(value);
  const ramp = arr ? value[0] : defaultRamp;
  const n = arr ? value[1] : value;
  const table = l.ramps.get(ramp);
  if (!Number.isInteger(n) || !table || n < 0 || n >= table.length) {
    throw new Error(`Unknown cel ink: ${JSON.stringify(value)} (ramp ${ramp})`);
  }
  return table[n];
}

function checkName(l, id) {
  if (typeof id !== 'string' || !id || l.recipes.has(id) || l.clips.has(id)) {
    throw new Error(`Invalid or duplicate atlas name: ${id}`);
  }
}

export function defineCel(l, id, spec) {
  checkName(l, id);
  const w = size(spec.w, 'width'), h = size(spec.h, 'height');
  const sockets = Object.create(null);
  for (const [name, p] of Object.entries(spec.sockets || {})) {
    sockets[name] = Object.freeze(point(p, 0, 0));
  }
  const recipe = {
    ...spec, id, w, h, ramp: spec.ramp ?? 'ink',
    pivot: Object.freeze(point(spec.pivot, w >> 1, h)),
    sockets: Object.freeze(sockets),
    priority: Number.isFinite(spec.priority) ? spec.priority : 100,
    serial: l.serial++
  };
  l.recipes.set(id, recipe);
  l.queue.push(recipe);
  l.dirty = true;
  l.remaining++;
}

/*
 * Clip frames are cel IDs (one tick), [cel,ticks], or {cel,ticks}.
 * Default is a loop. {frames:[...],loop:false} latches the last cel for
 * a recoil, death or landing. All timing is in simulation ticks.
 */
export function defineClip(l, id, frames) {
  checkName(l, id);
  const sequence = Array.isArray(frames) ? frames : frames.frames;
  if (!Array.isArray(sequence) || !sequence.length) throw new Error(`Empty clip: ${id}`);
  let duration = 0;
  const cels = sequence.map(f => {
    const cel = typeof f === 'string' ? f : Array.isArray(f) ? f[0] : f.cel;
    const ticks = typeof f === 'string' ? 1 : (Array.isArray(f) ? f[1] : f.ticks) ?? 1;
    if (typeof cel !== 'string' || !Number.isSafeInteger(ticks) || ticks <= 0) {
      throw new Error(`Invalid exposure in ${id}`);
    }
    duration += ticks;
    return { cel, end: duration };
  });
  l.clips.set(id, { cels, duration, loop: frames.loop !== false });
}

function swaps(l, spec) {
  if (!spec) return null;
  const map = new Map();
  for (const [from, to] of Object.entries(spec)) {
    const a = l.ramps.get(from), b = l.ramps.get(to);
    if (!a || !b || a.length !== b.length) throw new Error(`Incompatible ramps ${from}/${to}`);
    for (let i = 0; i < a.length; i++) map.set(a[i], b[i]);
  }
  return map;
}

function pencil(l, r, pixels) {
  const { w, h } = r;
  const ink = c => colour(l, c, r.ramp);
  let clip = null;

  function put(x, y, c) {
    if (x < 0 || x >= w || y < 0 || y >= h || (clip && !clip(x,y))) return;
    pixels[y * w + x] = c;
  }

  // Half-open interval, including for adjoining stone faces. A shared
  // boundary is painted once; it cannot leave a transparent hairline.
  function run(x0, x1, y, c) {
    if (y < 0 || y >= h) return;
    x0 = Math.max(0, x0);
    x1 = Math.min(w, x1);
    if (x1 <= x0) return;
    if (!clip) pixels.fill(c, y * w + x0, y * w + x1);
    else for (let x = x0; x < x1; x++) if (clip(x,y)) pixels[y * w + x] = c;
  }

  function fill(x, y, width, height, c) {
    const x0 = Math.round(x), y0 = Math.round(y);
    const x1 = Math.round(x + width), y1 = Math.min(h, Math.round(y + height));
    for (let j = Math.max(0,y0); j < y1; j++) run(x0, x1, j, c);
  }

  function source(cel) {
    bake(l, cel);
    return l.masters.get(cel);
  }

  const pen = {
    w, h,
    pixel(x, y, c) {
      put(Math.round(x), Math.round(y), ink(c));
    },
    rect(x, y, width, height, c) {
      fill(x, y, width, height, ink(c));
    },
    erase(x, y, width = 1, height = 1) {
      fill(x, y, width, height, 0);
    },
    hline(x1, x2, y, c) {
      run(Math.round(Math.min(x1,x2)), Math.round(Math.max(x1,x2)) + 1, Math.round(y), ink(c));
    },
    line(x0, y0, x1, y1, c) {
      if (![x0,y0,x1,y1].every(Number.isFinite)) throw new Error(`Nonfinite line in ${r.id}`);
      x0 = Math.round(x0); x1 = Math.round(x1);
      y0 = Math.round(y0); y1 = Math.round(y1);
      const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
      const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
      const v = ink(c);
      let err = dx + dy;
      for (;;) {
        put(x0, y0, v);
        if (x0 === x1 && y0 === y1) break;
        const twice = 2 * err;
        if (twice >= dy) { err += dy; x0 += sx; }
        if (twice <= dx) { err += dx; y0 += sy; }
      }
    },
    // Vertices lie on pixel edges. Scan through pixel centres with an
    // even/odd fill, so concave cloak hems need no triangulation.
    poly(points, c) {
      if (points.length < 3) return;
      const pts = points.map(q => Array.isArray(q) ? q : [q.x,q.y]);
      let lo = h, hi = 0;
      for (const [,y] of pts) {
        lo = Math.min(lo, Math.ceil(y - 0.5));
        hi = Math.max(hi, Math.ceil(y - 0.5));
      }
      const v = ink(c), crossings = [];
      for (let y = Math.max(0,lo); y < Math.min(h,hi); y++) {
        crossings.length = 0;
        const scan = y + 0.5;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const [ax,ay] = pts[j], [bx,by] = pts[i];
          if ((ay <= scan) === (by <= scan)) continue;
          crossings.push(ax + (bx - ax) * (scan - ay) / (by - ay));
        }
        crossings.sort((a,b) => a - b);
        for (let i = 1; i < crossings.length; i += 2) {
          run(Math.ceil(crossings[i-1] - 0.5), Math.ceil(crossings[i] - 0.5), y, v);
        }
      }
    },
    // For curved pixel clusters the centre itself is a pixel coordinate.
    ellipse(cx, cy, rx, ry, c) {
      if (rx < 0 || ry < 0) return;
      if (ry === 0) { pen.hline(cx-rx, cx+rx, cy, c); return; }
      const v = ink(c);
      for (let y = Math.max(0,Math.ceil(cy-ry)); y <= Math.min(h-1,Math.floor(cy+ry)); y++) {
        const d = (y - cy) / ry;
        const a = rx * Math.sqrt(Math.max(0, 1 - d*d));
        run(Math.ceil(cx-a), Math.floor(cx+a) + 1, y, v);
      }
    },
    rows(x, y, rows, symbols = r.ink) {
      x = Math.round(x); y = Math.round(y);
      const resolved = new Map();
      for (let j = Math.max(0,-y); j < rows.length && y+j < h; j++) {
        const row = rows[j];
        for (let i = Math.max(0,-x); i < row.length && x+i < w; i++) {
          const k = row[i];
          if (k == null || k === '.' || k === ' ') continue;
          let v = resolved.get(k);
          if (v === undefined) {
            v = ink(symbols && owns(symbols,k) ? symbols[k] : k);
            resolved.set(k,v);
          }
          put(x+i, y+j, v);
        }
      }
    },
    part(cel, x, y, opts = {}) {
      const src = source(cel), map = swaps(l, opts.swap);
      x = Math.round(x); y = Math.round(y);
      for (let j = Math.max(0,-y); j < src.h && y+j < h; j++) {
        const row = (opts.flipY ? src.h-1-j : j) * src.w;
        for (let i = Math.max(0,-x); i < src.w && x+i < w; i++) {
          const c = src.pixels[row + (opts.flipX ? src.w-1-i : i)];
          if (!c || (opts.onlyInk && !pixels[(y+j)*w+x+i])) continue;
          put(x+i, y+j, map?.get(c) ?? c);
        }
      }
    },
    mask(cel, x, y, fn, opts = {}) {
      const src = source(cel);
      const before = clip;
      x = Math.round(x); y = Math.round(y);
      clip = (px, py) => {
        if (before && !before(px,py)) return false;
        let i = px-x, j = py-y;
        if (opts.flipX) i = src.w-1-i;
        if (opts.flipY) j = src.h-1-j;
        const inMask = i >= 0 && i < src.w && j >= 0 && j < src.h &&
          !!src.pixels[j*src.w+i];
        return opts.invert ? !inMask : inMask;
      };
      try { fn(pen); }
      finally { clip = before; }
    }
  };
  return pen;
}

function allocate(l, w, h) {
  // Stable shelves: slots never move, even while drawing a clip whose
  // next frame has yet to bake. Keep one transparent texel at each side.
  const aw = w + GUTTER * 2, ah = h + GUTTER * 2;
  for (const page of l.pages) {
    if (aw > page.width || ah > page.height) continue;
    let best = null;
    for (const shelf of page.shelves) {
      if (ah <= shelf.height && shelf.cursor + aw <= page.width &&
          (!best || shelf.height < best.height)) best = shelf;
    }
    if (!best && page.usedY + ah <= page.height) {
      best = { y: page.usedY, height: ah, cursor: 0 };
      page.shelves.push(best);
      page.usedY += ah;
    }
    if (best) {
      const x = best.cursor + GUTTER;
      best.cursor += aw;
      return { page, x, y: best.y + GUTTER };
    }
  }

  const page = makeLayer(Math.max(PAGE,aw), Math.max(PAGE,ah));
  page.shelves = [{ y: 0, height: ah, cursor: aw }];
  page.usedY = ah;
  page.flash = null;
  page.flashes = new Set();
  l.pages.push(page);
  return { page, x: GUTTER, y: GUTTER };
}

function finish(l, r, pixels) {
  const { w,h } = r;
  const slot = allocate(l,w,h);
  const ctx = slot.page.ctx;
  const image = ctx.createImageData(w,h), dst = image.data;
  const spans = [];
  let left = w, right = 0, top = h, bottom = 0;
  for (let y = 0; y < h; y++) {
    let start = -1;
    for (let x = 0; x <= w; x++) {
      const i = y*w+x;
      const c = x < w ? pixels[i] : 0;
      if (c) {
        if (start < 0) start = x;
        dst[4*i] = (c >>> 16) & 255;
        dst[4*i+1] = (c >>> 8) & 255;
        dst[4*i+2] = c & 255;
        dst[4*i+3] = 255;
      } else if (start >= 0) {
        spans.push(y,start,x-start);
        left = Math.min(left,start); right = Math.max(right,x);
        top = Math.min(top,y); bottom = y+1;
        start = -1;
      }
    }
  }
  ctx.putImageData(image, slot.x, slot.y);
  return {
    ...slot, id: r.id, w,h, pivot: r.pivot, sockets: r.sockets,
    bounds: spans.length ? { x:left, y:top, w:right-left, h:bottom-top } :
      { x:0, y:0, w:0, h:0 },
    silhouette: Uint16Array.from(spans)
  };
}

function bake(l, id) {
  const done = l.frames.get(id);
  if (done) return done;
  const r = l.recipes.get(id);
  if (!r) throw new Error(`Undefined cel: ${id}`);
  if (l.building.has(id)) {
    throw new Error(`Recursive cel overlay: ${[...l.building, id].join(' -> ')}`);
  }
  l.building.add(id);
  try {
    const pixels = new Uint32Array(r.w * r.h);
    const p = pencil(l,r,pixels);
    if (r.rows) p.rows(0,0,r.rows);
    if (r.parts) for (const part of r.parts) p.part(part.cel,part.x,part.y,part);
    if (r.paint) r.paint(p);
    const f = finish(l,r,pixels);
    // Retain the CPU master for exact palette exchanges and compositing
    // future cels. Never call getImageData on a live atlas page.
    l.masters.set(id, { w:r.w, h:r.h, pixels });
    l.frames.set(id,f);
    l.remaining--;
    return f;
  } finally {
    l.building.delete(id);
  }
}

export function bakeNow(l, ids) {
  for (const id of typeof ids === 'string' ? [ids] : ids) {
    const clip = l.clips.get(id);
    if (clip) for (const f of clip.cels) bake(l,f.cel);
    else bake(l,id);
  }
}

// true means the atelier has no outstanding recipes. The smallest unit
// of work is a complete cel; compose expensive panoramas out of separate
// stamps so callers need not finish an entire room inside one budget.
export function bakeBudget(l, milliseconds) {
  if (!l.remaining) return true;
  if (!(milliseconds > 0)) return false;
  const until = performance.now() + milliseconds;
  if (l.dirty) {
    l.queue.sort((a,b) => b.priority-a.priority || b.serial-a.serial);
    l.dirty = false;
  }
  while (l.remaining && l.queue.length && performance.now() < until) {
    const r = l.queue[l.queue.length-1];
    bake(l,r.id);
    l.queue.pop();
  }
  if (!l.remaining) l.queue.length = 0;
  return l.remaining === 0;
}

export function getFrame(l, clip, tick = 0) {
  const sequence = l.clips.get(clip);
  if (!sequence) return bake(l,clip);
  const { cels, duration, loop } = sequence;
  let t = Number.isFinite(tick) ? Math.floor(tick) : 0;
  if (loop) {
    t %= duration;
    if (t < 0) t += duration;
  } else t = Math.min(duration-1, Math.max(0,t));
  let lo = 0, hi = cels.length-1;
  while (lo < hi) {
    const mid = (lo+hi) >>> 1;
    if (t < cels[mid].end) hi = mid;
    else lo = mid+1;
  }
  return bake(l,cels[lo].cel);
}

function flashImage(f) {
  const page = f.page;
  if (!page.flash) page.flash = makeLayer(page.width,page.height);
  if (!page.flashes.has(f.id)) {
    const ctx = page.flash.ctx, spans = f.silhouette;
    ctx.fillStyle = FLASH;
    for (let i = 0; i < spans.length; i += 3) {
      ctx.fillRect(f.x+spans[i+1], f.y+spans[i], spans[i+2], 1);
    }
    page.flashes.add(f.id);
  }
  return page.flash.canvas;
}

/*
 * Fast flags: 1 flipX, 2 flipY, 4 hit flash. Object form additionally
 * accepts alpha, uniform scale, turn (clockwise turns) and snap:false.
 * This composes with the caller's camera/room transform. Hit flashes use
 * a cached silhouette; the transparent gaps in a rib cage remain holes.
 */
export function stamp(ctx, f, x, y, flags = 0) {
  const obj = typeof flags === 'object' && flags !== null;
  const flipX = obj ? flags.flipX : flags & 1;
  const flipY = obj ? flags.flipY : flags & 2;
  const flash = obj ? flags.flash : flags & 4;
  const scale = obj ? flags.scale ?? 1 : 1;
  const turn = obj ? flags.turn ?? 0 : 0;
  const alpha = obj ? Math.min(1,Math.max(0,flags.alpha ?? 1)) : 1;
  if (!scale || alpha === 0) return;
  if (!obj || flags.snap !== false) {
    x = Math.round(x);
    y = Math.round(y);
  }
  const image = flash ? flashImage(f) : f.page.canvas;
  if (!flipX && !flipY && scale === 1 && !turn && alpha === 1) {
    ctx.drawImage(image, f.x,f.y,f.w,f.h, x-f.pivot.x,y-f.pivot.y,f.w,f.h);
    return;
  }
  ctx.save();
  ctx.translate(x,y);
  if (turn) ctx.rotate(turn * 2 * Math.PI);
  ctx.scale(flipX ? -scale : scale, flipY ? -scale : scale);
  ctx.globalAlpha *= alpha;
  ctx.drawImage(image, f.x,f.y,f.w,f.h, -f.pivot.x,-f.pivot.y,f.w,f.h);
  ctx.restore();
}