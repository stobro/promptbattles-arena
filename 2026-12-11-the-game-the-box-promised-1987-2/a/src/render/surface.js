import { clamp } from '../core/math.js';
import { RENDER, CAMERA } from '../data/tuning.js';

// All public drawing coordinates are logical CSS pixels. Backing stores
// retain the physical resolution of the display, including fractional DPR.

function timeNow() {
  return typeof performance !== 'undefined'
    ? performance.now()
    : Date.now();
}

function positive(value, fallback = 1) {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function makeCanvas(width, height) {
  if (typeof OffscreenCanvas !== 'undefined') {
    try {
      return new OffscreenCanvas(width, height);
    } catch {
      // A DOM canvas is also suitable for offscreen illustration.
    }
  }

  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  throw new Error('Canvas 2D is unavailable in this environment');
}

function configureContext(ctx, scaleX, scaleY) {
  ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);

  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  ctx.imageSmoothingEnabled = RENDER.imageSmoothing;

  if ('imageSmoothingQuality' in ctx) {
    ctx.imageSmoothingQuality = RENDER.imageSmoothingQuality;
  }

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 4;
  ctx.lineWidth = 1;

  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.shadowColor = 'rgba(0,0,0,0)';

  if ('filter' in ctx) ctx.filter = 'none';

  ctx.setLineDash([]);
  ctx.lineDashOffset = 0;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  ctx.beginPath();
}

function physicalSize(width, height, scale) {
  const logicalWidth = positive(width);
  const logicalHeight = positive(height);
  const ratio = positive(scale);

  const pixelWidth = Math.max(1, Math.ceil(logicalWidth * ratio));
  const pixelHeight = Math.max(1, Math.ceil(logicalHeight * ratio));

  return {
    width: logicalWidth,
    height: logicalHeight,
    scale: ratio,
    scaleX: pixelWidth / logicalWidth,
    scaleY: pixelHeight / logicalHeight,
    pixelWidth,
    pixelHeight,
    pixels: pixelWidth * pixelHeight
  };
}

export function createLayer(width, height, scale = 1) {
  const dimensions = physicalSize(width, height, scale);
  const canvas = makeCanvas(
    dimensions.pixelWidth,
    dimensions.pixelHeight
  );

  const context = canvas.getContext('2d', {
    alpha: true,
    desynchronized: false
  });

  if (!context) {
    throw new Error('Unable to create an offscreen Canvas 2D context');
  }

  const layer = {
    canvas,
    context,
    ctx: context,
    ...dimensions,
    revision: 0,
    inUse: false,
    originX: 0,
    originY: 0
  };

  configureContext(context, layer.scaleX, layer.scaleY);

  return layer;
}

export function resizeLayer(layer, width, height, scale = 1) {
  if (!layer?.canvas || !layer.context) {
    throw new TypeError('resizeLayer expects a valid drawing layer');
  }

  const dimensions = physicalSize(width, height, scale);

  const changed =
    layer.pixelWidth !== dimensions.pixelWidth ||
    layer.pixelHeight !== dimensions.pixelHeight ||
    layer.width !== dimensions.width ||
    layer.height !== dimensions.height ||
    layer.scale !== dimensions.scale;

  if (!changed) return layer;

  if (layer.canvas.width !== dimensions.pixelWidth) {
    layer.canvas.width = dimensions.pixelWidth;
  }

  if (layer.canvas.height !== dimensions.pixelHeight) {
    layer.canvas.height = dimensions.pixelHeight;
  }

  Object.assign(layer, dimensions);

  layer.revision++;
  layer.originX = 0;
  layer.originY = 0;

  configureContext(
    layer.context,
    layer.scaleX,
    layer.scaleY
  );

  clearLayer(layer);

  return layer;
}

export function clearLayer(layer) {
  const ctx = layer.context ?? layer.ctx;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(
    0,
    0,
    layer.canvas.width,
    layer.canvas.height
  );
  ctx.restore();

  ctx.beginPath();

  return layer;
}

function measurePixels(value) {
  if (!value) return 0;

  if (Number.isFinite(value.pixels)) {
    return Math.max(0, Math.ceil(value.pixels));
  }

  if (
    Number.isFinite(value.pixelWidth) &&
    Number.isFinite(value.pixelHeight)
  ) {
    return Math.ceil(value.pixelWidth * value.pixelHeight);
  }

  if (value.canvas) {
    return Math.ceil(value.canvas.width * value.canvas.height);
  }

  if (Array.isArray(value.layers)) {
    return value.layers.reduce(
      (total, layer) => total + measurePixels(layer),
      0
    );
  }

  if (
    Number.isFinite(value.width) &&
    Number.isFinite(value.height) &&
    typeof value.getContext === 'function'
  ) {
    return Math.ceil(value.width * value.height);
  }

  if (Number.isFinite(value.byteLength)) {
    return Math.ceil(value.byteLength / 4);
  }

  return 0;
}

// Least-recently-used artwork cache. A new entry is constructed before
// eviction so a failed builder cannot invalidate an existing illustration.
export class SurfaceCache {
  constructor(pixelBudget = RENDER.cachePixelBudget) {
    this.pixelBudget = Math.max(0, Math.floor(pixelBudget));
    this.entries = new Map();

    this.pixels = 0;
    this.peakPixels = 0;
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
    this.revision = 0;

    this.maxEntries = 1024;
    this._building = new Set();
  }

  get(key, build) {
    const existing = this.entries.get(key);

    if (existing) {
      this.hits++;

      existing.lastUsed = timeNow();
      existing.hits++;

      // Reinsertion moves the entry to the most-recently-used end.
      this.entries.delete(key);
      this.entries.set(key, existing);

      return existing.value;
    }

    if (typeof build !== 'function') return undefined;

    if (this._building.has(key)) {
      throw new Error(`Recursive artwork cache request: ${String(key)}`);
    }

    this.misses++;
    this._building.add(key);

    let value;

    try {
      value = build(key);
    } finally {
      this._building.delete(key);
    }

    if (value === undefined || value === null) return value;

    const pixels = measurePixels(value);

    // Oversized transient surfaces remain usable by their caller without
    // evicting every smaller cached character and architectural plate.
    if (pixels > this.pixelBudget || this.pixelBudget === 0) {
      return value;
    }

    const entry = {
      key,
      value,
      pixels,
      lastUsed: timeNow(),
      hits: 0
    };

    this.entries.set(key, entry);
    this.pixels += pixels;
    this.peakPixels = Math.max(this.peakPixels, this.pixels);

    this.trim();

    return value;
  }

  has(key) {
    return this.entries.has(key);
  }

  _remove(key) {
    const entry = this.entries.get(key);

    if (!entry) return false;

    this.entries.delete(key);
    this.pixels = Math.max(0, this.pixels - entry.pixels);

    return true;
  }

  invalidate(prefix = '') {
    let removed = 0;

    for (const key of this.entries.keys()) {
      const match = typeof prefix === 'function'
        ? prefix(key, this.entries.get(key).value)
        : String(key).startsWith(String(prefix));

      if (match && this._remove(key)) removed++;
    }

    if (removed) this.revision++;

    return removed;
  }

  trim() {
    let removed = 0;

    while (
      this.entries.size > 0 &&
      (
        this.pixels > this.pixelBudget ||
        this.entries.size > this.maxEntries
      )
    ) {
      const oldest = this.entries.keys().next().value;

      if (!this._remove(oldest)) break;

      this.evictions++;
      removed++;
    }

    if (removed) this.revision++;

    return removed;
  }

  clear() {
    this.entries.clear();
    this.pixels = 0;
    this.revision++;

    return this;
  }

  get size() {
    return this.entries.size;
  }

  get stats() {
    return {
      entries: this.entries.size,
      pixels: this.pixels,
      pixelBudget: this.pixelBudget,
      peakPixels: this.peakPixels,
      bytes: this.pixels * 4,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      revision: this.revision
    };
  }
}

const qualityStates = new WeakMap();

function initialQuality(viewport) {
  const pixels =
    viewport?.pixels ??
    (viewport?.pixelWidth ?? 1) *
    (viewport?.pixelHeight ?? 1);

  if (pixels > RENDER.maxFullResolutionPixels * 1.65) return 1;
  if (pixels > RENDER.maxFullResolutionPixels) return 2;

  return RENDER.defaultQuality;
}

// Quality affects decorative complexity, not the surface's resolution.
// Hysteresis keeps a busy explosion from repeatedly rebuilding caches.
export function getRenderQuality(frameStats, viewport) {
  const ceiling = initialQuality(viewport);

  if (!frameStats || typeof frameStats !== 'object') {
    return ceiling;
  }

  let state = qualityStates.get(frameStats);

  const now = frameStats.lastNow ?? timeNow();

  if (!state) {
    const requested = Number.isFinite(frameStats.quality)
      ? frameStats.quality
      : ceiling;

    state = {
      level: clamp(Math.round(requested), 0, ceiling),
      lastChange: now,
      lastFrame: -1,
      slow: 0,
      fast: 0
    };

    qualityStates.set(frameStats, state);
  }

  if (state.level > ceiling) {
    state.level = ceiling;
    state.lastChange = now;
    state.fast = 0;
    state.slow = 0;
  }

  const frame = frameStats.frames ?? 0;

  if (frame === state.lastFrame) {
    return state.level;
  }

  state.lastFrame = frame;

  if (frame < 20) {
    frameStats.quality = state.level;
    return state.level;
  }

  const average = frameStats.averageMs ?? RENDER.targetFrameMs;
  const renderTime = frameStats.renderMs ?? 0;
  const p95 = frameStats.p95Ms ?? average;

  const overloaded =
    average > RENDER.qualityDropMs ||
    renderTime > RENDER.targetFrameMs * 1.12 ||
    (
      average > RENDER.targetFrameMs * 1.085 &&
      p95 > RENDER.targetFrameMs * 1.85
    );

  const comfortable =
    average < RENDER.qualityRaiseMs ||
    (
      average < RENDER.targetFrameMs * 1.055 &&
      renderTime > 0 &&
      renderTime < RENDER.targetFrameMs * 0.68 &&
      p95 < RENDER.targetFrameMs * 1.3
    );

  state.slow = overloaded
    ? Math.min(180, state.slow + 1)
    : Math.max(0, state.slow - 2);

  state.fast = comfortable
    ? Math.min(360, state.fast + 1)
    : Math.max(0, state.fast - 3);

  if (now < state.lastChange) state.lastChange = now;

  const cooldown = RENDER.qualityCooldown * 1000;
  const elapsed = now - state.lastChange;

  if (
    state.level > 0 &&
    state.slow >= 19 &&
    elapsed >= cooldown
  ) {
    state.level--;
    state.lastChange = now;
    state.slow = 0;
    state.fast = 0;
  } else if (
    state.level < ceiling &&
    state.fast >= 150 &&
    elapsed >= cooldown * 2
  ) {
    state.level++;
    state.lastChange = now;
    state.slow = 0;
    state.fast = 0;
  }

  frameStats.quality = state.level;

  return state.level;
}

export class Surface {
  constructor(canvas) {
    if (!canvas || typeof canvas.getContext !== 'function') {
      throw new TypeError('Surface requires an HTML canvas');
    }

    this.canvas = canvas;

    this.window = canvas.ownerDocument?.defaultView ??
      (typeof window !== 'undefined' ? window : null);

    this.document = canvas.ownerDocument ??
      (typeof document !== 'undefined' ? document : null);

    this._context = canvas.getContext('2d', {
      alpha: RENDER.alpha,
      desynchronized: RENDER.desynchronized
    });

    if (!this._context) {
      throw new Error('CINDER MERIDIAN requires Canvas 2D');
    }

    this._viewport = null;
    this._callbacks = new Set();
    this._scratch = [];
    this._scratchPixels = 0;
    this._scratchSerial = 0;

    this._frameOpen = false;
    this._destroyed = false;
    this._resizing = false;
    this._pendingResize = false;

    this._resizeObserver = null;
    this._resolutionQuery = null;
    this._watchedDpr = 0;

    this.frameNumber = 0;
    this.revision = 0;

    this._onResize = () => {
      if (!this._destroyed) this.resize();
    };

    this._onResolutionChange = () => {
      if (this._destroyed) return;
      this._watchResolution();
      this.resize();
    };

    if (canvas.style) {
      canvas.style.display = 'block';
      canvas.style.position = 'fixed';
      canvas.style.left = '0';
      canvas.style.top = '0';
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.margin = '0';
      canvas.style.padding = '0';
      canvas.style.border = '0';
      canvas.style.touchAction = 'none';
      canvas.style.userSelect = 'none';
      canvas.style.imageRendering = 'auto';
    }

    this.resize();
    this._attach();
  }

  _attach() {
    this.window?.addEventListener('resize', this._onResize);
    this.window?.addEventListener('orientationchange', this._onResize);

    this.window?.visualViewport?.addEventListener(
      'resize',
      this._onResize
    );

    if (
      typeof ResizeObserver !== 'undefined' &&
      this.document?.documentElement
    ) {
      this._resizeObserver = new ResizeObserver(this._onResize);
      this._resizeObserver.observe(this.document.documentElement);
    }

    this._watchResolution();
  }

  _watchResolution() {
    if (this._resolutionQuery) {
      if (this._resolutionQuery.removeEventListener) {
        this._resolutionQuery.removeEventListener(
          'change',
          this._onResolutionChange
        );
      } else {
        this._resolutionQuery.removeListener?.(
          this._onResolutionChange
        );
      }
    }

    this._resolutionQuery = null;

    if (!this.window?.matchMedia) return;

    this._watchedDpr = positive(this.window.devicePixelRatio);

    this._resolutionQuery = this.window.matchMedia(
      `(resolution: ${this._watchedDpr}dppx)`
    );

    if (this._resolutionQuery.addEventListener) {
      this._resolutionQuery.addEventListener(
        'change',
        this._onResolutionChange
      );
    } else {
      this._resolutionQuery.addListener?.(
        this._onResolutionChange
      );
    }
  }

  resize() {
    if (this._destroyed) return false;

    if (this._resizing) {
      this._pendingResize = true;
      return false;
    }

    const win = this.window;
    const root = this.document?.documentElement;
    const visual = win?.visualViewport;

    const layoutWidth = positive(
      win?.innerWidth,
      root?.clientWidth || this.canvas.clientWidth || 1
    );

    const layoutHeight = positive(
      win?.innerHeight,
      root?.clientHeight || this.canvas.clientHeight || 1
    );

    // A pinch-zoomed visual viewport is a magnification of the layout,
    // rather than a request to stretch the world to a different aspect.
    const useVisual =
      visual &&
      Math.abs((visual.scale ?? 1) - 1) < 0.001;

    const width = positive(
      useVisual ? visual.width : layoutWidth,
      layoutWidth
    );

    const height = positive(
      useVisual ? visual.height : layoutHeight,
      layoutHeight
    );

    const dpr = positive(win?.devicePixelRatio, 1);

    const dimensions = physicalSize(width, height, dpr);
    const old = this._viewport;

    if (
      old &&
      old.width === width &&
      old.height === height &&
      old.dpr === dpr &&
      this.canvas.width === dimensions.pixelWidth &&
      this.canvas.height === dimensions.pixelHeight
    ) {
      return false;
    }

    this._resizing = true;

    try {
      if (this._frameOpen) this.endFrame();

      if (this.canvas.style) {
        this.canvas.style.width = `${width}px`;
        this.canvas.style.height = `${height}px`;
      }

      if (this.canvas.width !== dimensions.pixelWidth) {
        this.canvas.width = dimensions.pixelWidth;
      }

      if (this.canvas.height !== dimensions.pixelHeight) {
        this.canvas.height = dimensions.pixelHeight;
      }

      this.revision++;

      const aspect = width / height;
      const shortSide = Math.min(width, height);
      const longSide = Math.max(width, height);

      const viewport = {
        ...dimensions,
        dpr,
        pixelRatio: dpr,
        cssWidth: width,
        cssHeight: height,
        physicalWidth: dimensions.pixelWidth,
        physicalHeight: dimensions.pixelHeight,
        centerX: width * 0.5,
        centerY: height * 0.5,
        halfWidth: width * 0.5,
        halfHeight: height * 0.5,
        aspect,
        aspectRatio: aspect,
        shortSide,
        longSide,
        portrait: aspect < CAMERA.portraitThreshold,
        landscape: aspect >= 1,
        ultrawide: aspect > CAMERA.ultrawideThreshold,
        orientation: height > width ? 'portrait' : 'landscape',
        diagonal: Math.hypot(width, height),
        revision: this.revision,
        safe: {
          left: width * CAMERA.safeMargin,
          right: width * (1 - CAMERA.safeMargin),
          top: height * CAMERA.safeMargin,
          bottom: height * (1 - CAMERA.safeMargin)
        }
      };

      this._viewport = viewport;

      configureContext(
        this._context,
        viewport.scaleX,
        viewport.scaleY
      );

      this._context.fillStyle = '#080b2d';
      this._context.fillRect(0, 0, width, height);

      if (this._watchedDpr && this._watchedDpr !== dpr) {
        this._watchResolution();
      }

      for (const callback of this._callbacks) {
        callback(viewport, old);
      }
    } finally {
      this._resizing = false;
    }

    if (this._pendingResize) {
      this._pendingResize = false;
      this.resize();
    }

    return true;
  }

  beginFrame() {
    if (this._destroyed) {
      throw new Error('Cannot begin a frame on a destroyed surface');
    }

    if (this._frameOpen) this.endFrame();

    const currentDpr = positive(
      this.window?.devicePixelRatio,
      1
    );

    if (currentDpr !== this._viewport.dpr) {
      this.resize();
    }

    const ctx = this._context;
    const viewport = this._viewport;

    ctx.save();

    configureContext(
      ctx,
      viewport.scaleX,
      viewport.scaleY
    );

    this._frameOpen = true;
    this.frameNumber++;

    return ctx;
  }

  endFrame() {
    if (!this._frameOpen) return;

    this._context.restore();
    this._context.beginPath();

    this._frameOpen = false;

    for (const layer of this._scratch) {
      if (layer.inUse) {
        this.releaseScratch(layer);
      }
    }

    this._trimScratch();
  }

  // Temporary compositing layers may use arbitrary logical dimensions.
  // The main canvas never changes resolution when scratch memory is scarce.
  acquireScratch(width, height, scale = this._viewport.dpr) {
    const dimensions = physicalSize(width, height, scale);

    let layer = null;
    let bestCost = Infinity;

    for (const candidate of this._scratch) {
      if (candidate.inUse) continue;

      const cost =
        Math.abs(candidate.pixelWidth - dimensions.pixelWidth) +
        Math.abs(candidate.pixelHeight - dimensions.pixelHeight);

      if (cost < bestCost) {
        bestCost = cost;
        layer = candidate;
      }
    }

    if (!layer) {
      layer = createLayer(width, height, scale);

      layer.scratchId = ++this._scratchSerial;

      this._scratch.push(layer);
      this._scratchPixels += layer.pixels;
    } else {
      const previous = layer.pixels;

      resizeLayer(layer, width, height, scale);

      this._scratchPixels += layer.pixels - previous;

      configureContext(
        layer.context,
        layer.scaleX,
        layer.scaleY
      );

      clearLayer(layer);
    }

    layer.inUse = true;
    layer.lastUsed = this.frameNumber;

    layer.context.save();

    return layer;
  }

  releaseScratch(layer) {
    if (!layer?.inUse) return;

    layer.context.restore();
    layer.context.beginPath();
    layer.inUse = false;
    layer.lastUsed = this.frameNumber;
  }

  _trimScratch() {
    this._scratch.sort(
      (a, b) => (b.lastUsed ?? 0) - (a.lastUsed ?? 0)
    );

    for (let i = this._scratch.length - 1; i >= 0; i--) {
      const layer = this._scratch[i];

      if (layer.inUse) continue;

      const expired = this.frameNumber - (layer.lastUsed ?? 0) > 240;
      const oversized =
        this._scratchPixels > RENDER.scratchPixelBudget;

      if (!expired && !oversized) continue;

      this._scratchPixels -= layer.pixels;
      this._scratch.splice(i, 1);

      layer.canvas.width = 1;
      layer.canvas.height = 1;
    }
  }

  clip(rect, draw) {
    const ctx = this._context;

    const x = rect.left ?? rect.x ?? 0;
    const y = rect.top ?? rect.y ?? 0;

    const width = rect.width ??
      rect.w ??
      ((rect.right ?? this._viewport.width) - x);

    const height = rect.height ??
      rect.h ??
      ((rect.bottom ?? this._viewport.height) - y);

    ctx.save();

    try {
      ctx.beginPath();
      ctx.rect(x, y, width, height);
      ctx.clip();

      return draw(ctx);
    } finally {
      ctx.restore();
      ctx.beginPath();
    }
  }

  watchResize(callback) {
    if (typeof callback !== 'function') {
      throw new TypeError('watchResize expects a function');
    }

    this._callbacks.add(callback);

    return () => {
      this._callbacks.delete(callback);
    };
  }

  get viewport() {
    return this._viewport;
  }

  get context() {
    return this._context;
  }

  destroy() {
    if (this._destroyed) return;

    if (this._frameOpen) this.endFrame();

    this._destroyed = true;

    this.window?.removeEventListener('resize', this._onResize);

    this.window?.removeEventListener(
      'orientationchange',
      this._onResize
    );

    this.window?.visualViewport?.removeEventListener(
      'resize',
      this._onResize
    );

    this._resizeObserver?.disconnect();
    this._resizeObserver = null;

    if (this._resolutionQuery?.removeEventListener) {
      this._resolutionQuery.removeEventListener(
        'change',
        this._onResolutionChange
      );
    } else {
      this._resolutionQuery?.removeListener?.(
        this._onResolutionChange
      );
    }

    this._resolutionQuery = null;
    this._callbacks.clear();

    for (const layer of this._scratch) {
      layer.canvas.width = 1;
      layer.canvas.height = 1;
    }

    this._scratch.length = 0;
    this._scratchPixels = 0;
  }
}