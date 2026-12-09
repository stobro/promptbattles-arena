import { createSurface, fitSurface, disposeSurface, makeLayer } from '../src/render/surface.js';
import { createResources, releaseResources } from '../src/render/resources.js';
import { createLoop, presentFrame, disposeLoop } from '../src/core/loop.js';
import { neutralCommand } from '../src/core/input.js';
import { activeSession } from '../src/systems/director.js';
import { createSession } from '../src/systems/play.js';
import { TAKES, findTake } from '../src/data/reel.js';
import { applyRoomChange } from '../src/world/rooms.js';
import { createScenery, paintScenery, discardScenery } from '../src/render/scenery.js';
import { createWeather, stepWeather, paintWater } from '../src/render/weather.js';

const HZ = 60, PERIOD = 3600;
const defaultCases = [
  { width: 997, height: 641 }, { width: 375, height: 812 }, { width: 2261, height: 681 }
];
const yieldBrowser = () => new Promise(resolve => setTimeout(resolve, 0));
const now = () => performance.now();

/* A host can lend a warmed resources object and/or a document. Never
 * adopt its running loop, visible canvas, input source or storage. Even
 * the takeover probe runs with no audio device and no persistent writer. */
function rig(host = {}, viewport = defaultCases[0]) {
  const began = now(), doc = host?.document ?? document;
  const canvas = doc.createElement('canvas');
  const surface = createSurface(canvas);
  fitSurface(surface, viewport.width, viewport.height);
  const resources = host?.resources ?? createResources();
  let command = neutralCommand(), activityMs = -Infinity;
  const platform = {
    conductor: null, persist: false, progress: null, options: { volume: 0, reducedFlashes: false },
    sample() {
      return { command: { ...command, sweep: command.sweep.slice() }, activityMs };
    },
    acknowledge(scope) {
      if (scope !== 'gameplay') command.pausePressed = false;
      if (scope !== 'pause') {
        for (const key of Object.keys(command)) {
          if (key !== 'pausePressed' && /Pressed$|Released$/.test(key)) command[key] = false;
        }
        command.sweep = []; command.strikeAim = null;
      }
    }
  };
  let loop;
  try { loop = createLoop({ surface, resources, platform, pageOrigin: 0 }); }
  catch (err) {
    disposeSurface(surface);
    if (!host?.resources) releaseResources(resources);
    throw err;
  }
  return {
    began, canvas, surface, resources, platform, loop,
    send(c, ms) { command = { ...neutralCommand(), ...c }; activityMs = ms; },
    draw(ms) { return presentFrame(loop, ms); },
    close() {
      disposeLoop(loop); disposeSurface(surface);
      if (!host?.resources) releaseResources(resources);
    }
  };
}

function image(canvas) {
  return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
}

function audit(img) {
  const colors = new Set(), d = img.data, w = img.width, h = img.height;
  let transparent = 0, blackRows = 0, hash = 2166136261;
  for (let y = 0; y < h; y++) {
    let black = true;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, rgb = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
      if (d[i + 3] !== 255) transparent++;
      if (rgb) black = false;
      colors.add(rgb);
      hash = Math.imul(hash ^ rgb, 16777619);
    }
    if (black) blackRows++;
  }
  return { colors: colors.size, hash: hash >>> 0, blackRows, transparent };
}

function pixelsDifferent(a, b, y0 = 0, y1 = a.height) {
  if (a.width !== b.width || a.height !== b.height) return Infinity;
  let n = 0;
  for (let i = y0 * a.width * 4; i < y1 * a.width * 4; i += 4) {
    if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] ||
        a.data[i + 2] !== b.data[i + 2]) n++;
  }
  return n;
}

function reflectProbe(r) {
  const t = TAKES.find(q =>
    r.atlas.specs.get(q.entry.room)?.props?.some(p => p.id === 'investiture-glass'));
  if (!t) throw new Error('No royal window in the reel');
  const s = createSession(r, t.entry, t.seed);
  const window = s.room.spec.props.find(p => p.id === 'investiture-glass');
  const w = 192, h = 224, line = 142;
  const l = makeLayer(w, h), cx = window.x, top = window.y - line + 1;
  const view = { left: cx - w / 2, right: cx + w / 2, top, bottom: top + h,
    x: cx - w / 2, y: top, width: w, height: h, w, h, centreX: cx,
    centreY: top + h / 2, zoom: 1, tx: -(cx - w / 2), ty: -top, pixelWidth: w, pixelHeight: h };
  const scenery = createScenery(r);
  // Place the same strip of water immediately below the sill for both
  // exposures. There are no shards, weather changes or moving figures
  // between them. Only the state of the real surveyed pane differs.
  const span = { id: 'test-cistern', x: view.left, y: top + line, w, h: h - line,
    left: view.left, right: view.right, surfaceY: top + line, depth: h - line };
  function exposure() {
    const ctx = l.ctx;
    const weather = createWeather(91);
    stepWeather(weather, { room: s.room, climate: 'crypt' }, 11, null);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#25283a'; ctx.fillRect(0, 0, w, h);
    paintScenery(ctx, scenery, s, view, 'glass', 1);
    paintWater(ctx, weather, [span], view);
    return image(l.canvas);
  }
  try {
    const glazed = exposure();
    applyRoomChange(s.room, { kind: 'shatter', windowId: window.id });
    const broken = exposure();
    return {
      windowPixels: pixelsDifferent(glazed, broken, 0, line),
      reflectionPixels: pixelsDifferent(glazed, broken, line, h)
    };
  } finally { discardScenery(scenery); }
}

function visibleHero(loop) {
  const b = loop.exclusions.find(x => x.kind === 'face');
  if (!b) return false;
  const w = loop.viewport.visibleWidth, h = loop.viewport.height;
  return b.x + b.w * .5 >= 0 && b.x + b.w * .5 < w &&
    b.y + b.h * .5 >= 0 && b.y + b.h * .5 < h;
}

function sizeTest(g, size) {
  const result = fitSurface(g.surface, size.width, size.height);
  const target = 224 * size.width / size.height;
  const bound = g.canvas.width, cssW = parseFloat(g.canvas.style.width);
  const cssH = parseFloat(g.canvas.style.height);
  const crop = cssW - size.width;
  return {
    width: size.width, height: size.height, backing: [bound, g.canvas.height],
    visibleWidth: result?.visibleWidth ?? target, crop,
    pass: g.canvas.height === 224 && bound === Math.ceil(target) &&
      Math.abs(cssW / bound - cssH / 224) < .001 &&
      crop >= -.01 && crop < cssH / 224 + .01
  };
}

function tally(checks, name, pass, details) {
  checks.push({ name, pass: !!pass, details });
}

export async function runPresentationChecks(testHost = {}, viewportCases = defaultCases) {
  const checks = [], sequences = [], resizes = [];
  const cases = viewportCases.length ? viewportCases : defaultCases;
  const g = rig(testHost, cases[0]);
  try {
    const loop = g.draw(0);
    const firstMs = now() - g.began, first = audit(image(g.canvas));
    tally(checks, 'opaque native opening at module startup',
      first.colors > 48 && !first.blackRows && !first.transparent && firstMs < 1000,
      { firstMs, ...first });
    tally(checks, 'opening lettering over a real subject',
      loop.cue.title && loop.overlay.wordmark && loop.overlay.legend && visibleHero(loop));
    const x0 = loop.session.hunter.x;
    let movingAt = null;
    let lastHash = first.hash;
    const sampleFrames = new Set([60, 575, 1400, 2090, 2900, 3599]);
    const segments = [[0, 360], [360, 1080], [1080, 1800], [1800, 2520], [2520, 3600]]
      .map(([from, to]) => ({ from, to, frames: 0, inFrame: 0, correctTake: true,
        chain: false, machinery: false, rotor: false, boss: false, clear: false }));
    for (let i = 1; i < PERIOD; i++) {
      const ms = i * 1000 / HZ + .00001;
      g.draw(ms);
      const s = activeSession(loop.director), segment = segments.find(b => i >= b.from && i < b.to);
      segment.frames++; segment.inFrame += Number(visibleHero(loop));
      segment.correctTake &&= loop.cue.takeId === findTake(ms * .001).id;
      segment.chain ||= s.hunter.arsenal.phase !== 'idle';
      segment.machinery ||= s.machines.list.some(m => m.visible);
      segment.rotor ||= s.machines.list.some(m => m.kind === 'rotor' && m.local.turn !== m.prevLocal.turn);
      segment.boss ||= !!s.boss;
      segment.clear ||= s.cleared && !!loop.overlay.stageClear;
      if (movingAt == null && i < 60 && i % 3 === 0 && Math.abs(s.hunter.x - x0) > .5) {
        if (audit(image(g.canvas)).hash !== first.hash) movingAt = ms;
      }
      if (sampleFrames.has(i)) {
        const frame = audit(image(g.canvas));
        tally(checks, `live exposure ${i}`, frame.hash !== lastHash && !frame.blackRows &&
          frame.colors > 48 && visibleHero(loop), { take: loop.cue.takeId, ...frame });
        lastHash = frame.hash;
        for (const size of cases) {
          const metrics = sizeTest(g, size);
          const tick = s.tick;
          g.draw(ms);
          const framed = visibleHero(loop);
          resizes.push({ ...metrics, frame: i, framed });
          tally(checks, `resize ${size.width}x${size.height} at ${i}`,
            metrics.pass && s.tick === tick && framed &&
            Math.abs(loop.viewport.visibleWidth - 224 * size.width / size.height) < .02, metrics);
        }
        fitSurface(g.surface, cases[0].width, cases[0].height);
      }
      if (i % 90 === 0) await yieldBrowser();
    }
    segments.forEach((v, i) => {
      const content = [movingAt !== null, v.chain, v.machinery, v.rotor, v.boss && v.clear][i];
      tally(checks, `edit ${i + 1}`, content && v.correctTake && v.inFrame === v.frames, v);
      sequences.push(v);
    });
    tally(checks, 'silent autoplay moves before one second',
      movingAt != null && movingAt < 1000 && !g.platform.conductor, { movingAt });
    g.draw(60000.001);
    tally(checks, 'one-minute loop restores wordmark', loop.cue.title && !loop.cue.stageClear);
    const owner = loop.session, tick = owner.tick;
    g.send({ aimY: -1, strike: true, strikePressed: true, strikeAim: { x: 0, y: -1 } }, 60002);
    g.draw(60002);
    tally(checks, 'zero-step down takes the actual shot', owner === loop.session &&
      loop.cue.manual && owner.tick === tick && loop.timing.steps === 0);
    g.draw(60017);
    tally(checks, 'next due tick receives exact down aim',
      owner.tick === tick + 1 && owner.lastCommand.strikePressed && owner.lastCommand.strikeAim?.y === -1);
    g.draw(60034);
    tally(checks, 'edge not applied twice', !owner.lastCommand.strikePressed);
    const reflection = reflectProbe(g.resources);
    tally(checks, 'removed panes also leave the water',
      reflection.windowPixels > 20 && reflection.reflectionPixels > 4, reflection);
  } catch (error) {
    tally(checks, 'presentation exception', false, {
      message: String(error), stack: error.stack, frame: g.loop.presentCount
    });
  } finally { g.close(); }
  return { ok: checks.every(c => c.pass), checks, sequences, resizes };
}

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = p => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
  return {
    n: sorted.length, meanMs: sorted.reduce((a, b) => a + b, 0) / sorted.length,
    medianMs: percentile(.5), p95Ms: percentile(.95), p99Ms: percentile(.99),
    worstMs: percentile(1), overBudget: sorted.filter(t => t > 1000 / HZ).length
  };
}

export async function profileReel(testHost = {}, cycles = 2) {
  if (!Number.isInteger(cycles) || cycles < 1) throw new RangeError('cycles must be a positive integer');
  const g = rig(testHost, testHost?.viewport ?? defaultCases[0]), reports = [];
  try {
    for (let c = 0; c < cycles; c++) {
      const total = [], sim = [], paint = [], warm = [];
      let worst = { ms: -1 };
      for (let i = 0; i < PERIOD; i++) {
        const ms = (c * PERIOD + i) * 1000 / HZ + .00001, before = now();
        g.draw(ms);
        const elapsed = now() - before, costs = g.loop.costs;
        total.push(elapsed); sim.push(costs.simulation); paint.push(costs.painting);
        warm.push(costs.warming);
        if (elapsed > worst.ms) worst = { ms: elapsed, frame: i, take: g.loop.cue.takeId };
        if (i % 60 === 59) await yieldBrowser();
      }
      reports.push({ pass: c + 1, cache: c ? 'warm' : testHost?.resources ? 'borrowed' : 'cold',
        total: stats(total), simulation: stats(sim), painting: stats(paint), warming: stats(warm), worst });
    }
    return { targetHz: HZ, viewport: g.loop.viewport, cycles: reports };
  } finally { g.close(); }
}