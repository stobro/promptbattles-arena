/*
 * One world pixel is one backing-store pixel at unit camera zoom. Device
 * pixel ratio is deliberately NOT a factor in the size of the backing.
 *
 * At 1000 x 700 CSS pixels the display scale is 700/224; the backing is
 * 320 x 224. At a fractional aspect the last native column may be partly
 * outside the window. Size the element from the SAME scale on both axes;
 * letting CSS squeeze that column back into 100vw distorts every stamp.
 */

const LINES = 224;

function context2D(canvas, opaque) {
  const ctx = canvas.getContext('2d', { alpha: !opaque });
  if (!ctx) throw new Error('Mournglass needs a Canvas 2D rendering context');
  ctx.imageSmoothingEnabled = false;
  return ctx;
}

function dimension(n) {
  if (!Number.isFinite(n) || n <= 0) throw new RangeError('Invalid pixel layer size');
  return Math.ceil(n);
}

/** CanvasLayer is also used for atlas pages. Pass layer.canvas, not layer,
 * to drawImage(). No off-screen layer ever needs a DOM insertion or style. */
export function makeLayer(width, height) {
  const w = dimension(width), h = dimension(height);
  let canvas, ctx;
  if (typeof OffscreenCanvas === 'function') {
    try {
      canvas = new OffscreenCanvas(w, h);
      ctx = context2D(canvas, false);
    } catch {
      // Some browsers expose the constructor but not the offscreen 2D mode.
      canvas = null;
    }
  }
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    ctx = context2D(canvas, false);
  }
  return { canvas, ctx, width: w, height: h };
}

function windowBox(win, doc) {
  const v = win.visualViewport;
  // At normal page zoom this also follows the retracting browser chrome.
  // A pinch should magnify the page rather than repeatedly resize its art.
  if (v && v.scale === 1 && v.width > 0 && v.height > 0) {
    return [v.width, v.height];
  }
  return [
    win.innerWidth || doc.documentElement.clientWidth || 1,
    win.innerHeight || doc.documentElement.clientHeight || 1
  ];
}

export function createSurface(canvas) {
  if (!canvas?.getContext || !canvas.style) throw new TypeError('Expected display canvas');
  const doc = canvas.ownerDocument;
  const win = doc.defaultView;
  const ctx = context2D(canvas, true);
  const previousStyle = {
    width: canvas.style.width,
    height: canvas.style.height,
    imageRendering: canvas.style.imageRendering
  };
  const s = {
    canvas, ctx, width: canvas.width, height: canvas.height,
    win, previousStyle, dead: false,
    viewport: {
      width: 0, height: LINES, visibleWidth: 0,
      cssWidth: 0, cssHeight: 0, scale: 1, portrait: false, revision: 0
    },
    resize: null
  };

  canvas.style.imageRendering = 'pixelated';
  s.resize = () => {
    if (s.dead) return;
    const [w,h] = windowBox(win, doc);
    fitSurface(s, w, h);
  };
  win.addEventListener('resize', s.resize, { passive: true });
  win.visualViewport?.addEventListener('resize', s.resize, { passive: true });
  s.resize();
  return s;
}

/*
 * All viewport dimensions except those explicitly named `css` are native
 * pixels. Use width for painting (it includes the clipped column) and
 * visibleWidth for framing, safe areas, and right-aligned lettering.
 * Keep viewport identity stable for camera/HUD objects observing revision.
 */
export function fitSurface(s, cssWidth, cssHeight) {
  const v = s.viewport;
  if (s.dead) return v;
  if (!Number.isFinite(cssWidth) || !Number.isFinite(cssHeight)) {
    throw new TypeError('Nonfinite viewport');
  }
  // A browser can momentarily report an empty layout during a tab move.
  if (v.revision && (cssWidth <= 0 || cssHeight <= 0)) return v;
  const w = Math.max(1, cssWidth), h = Math.max(1, cssHeight);
  if (v.cssWidth === w && v.cssHeight === h) return v;

  const scale = h / LINES;
  const exact = w * LINES / h;
  const columns = Math.max(1, Math.ceil(exact));
  if (s.canvas.width !== columns) s.canvas.width = columns;
  if (s.canvas.height !== LINES) s.canvas.height = LINES;
  // Changing a canvas dimension resets the rendering state even when the
  // same context object survives.
  s.ctx.imageSmoothingEnabled = false;
  s.canvas.style.width = `${columns * scale}px`;
  s.canvas.style.height = `${h}px`;
  s.width = columns;
  s.height = LINES;
  Object.assign(v, {
    width: columns, height: LINES, visibleWidth: exact,
    cssWidth: w, cssHeight: h, scale, portrait: h > w,
    revision: v.revision + 1
  });
  return v;
}

/*
 * The stage paints an opaque sky first; no clearRect/transparent frame
 * between the old room and the new. Clip regions are explicitly scoped by
 * their owners with save()/restore(), never inherited across passes.
 */
export function beginPixels(s) {
  const ctx = s.ctx;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.imageSmoothingEnabled = false;
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  if ('filter' in ctx && ctx.filter !== 'none') ctx.filter = 'none';
  ctx.beginPath();
  return ctx;
}

export function disposeSurface(s) {
  if (s.dead) return;
  s.dead = true;
  s.win.removeEventListener('resize', s.resize);
  s.win.visualViewport?.removeEventListener('resize', s.resize);
  Object.assign(s.canvas.style, s.previousStyle);
  s.resize = null;
}