import {
  TAU, clamp, saturate, smooth
} from '../core/math.js';

import { EVENT } from '../sim/entities.js';

const PAPER = '#fff8e7';
const IVORY = '#fff1cf';
const GOLD = '#ffcb78';
const BLUE = '#9beaff';
const MINT = '#9dffd0';
const RED = '#ff7966';

const SANS = 'Arial, Helvetica, sans-serif';
const MONO = '"Courier New", monospace';

const GLYPHS = {
  N: [76, 'M0 100V0H19L57 60V0H76V100H57L19 40V100Z'],
  I: [31, 'M0 0H31V10L25 12V88L31 90V100H0V90L6 88V12L0 10Z'],
  E: [65, 'M0 0H65V17H20V40H56V57H20V83H65V100H0Z'],
  M: [93, 'M0 100V0H22L46.5 46L71 0H93V100H73V35L49 80H44L20 35V100Z'],

  O: [82, [
    'M41 -1C67 -1 82 16 82 50C82 84 67 101 41 101',
    'C15 101 0 84 0 50C0 16 15 -1 41 -1Z',
    'M41 17C28 17 21 26 21 50C21 74 28 83 41 83',
    'C54 83 61 74 61 50C61 26 54 17 41 17Z'
  ].join(' ')],

  R: [76, [
    'M0 100V0H38C61 0 73 11 73 31C73 45 67 54 55 59',
    'L76 100H53L35 63H20V100Z',
    'M20 17V46H37C48 46 53 42 53 31C53 21 48 17 37 17Z'
  ].join(' ')],

  U: [78, [
    'M0 0H21V62C21 77 27 83 39 83C51 83 57 77 57 62',
    'V0H78V63C78 89 64 101 39 101C14 101 0 89 0 63Z'
  ].join(' ')],

  T: [72, 'M0 0H72V18H46V100H26V18H0Z'],

  S: [70, [
    'M64 10L56 26C48 20 41 17 32 17C23 17 19 21 19 27',
    'C19 34 24 37 39 42C61 49 70 57 70 72',
    'C70 90 57 101 34 101C20 101 8 96 0 89',
    'L8 72C17 79 26 83 35 83C45 83 50 80 50 73',
    'C50 67 46 64 29 58C9 51 0 43 0 28',
    'C0 10 13 -1 34 -1C46 -1 56 3 64 10Z'
  ].join(' ')]
};

const PATHS = new Map();

function line(ctx, x0, y0, x1, y1, color, width = 1) {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function star(ctx, x, y, r, color) {
  ctx.beginPath();

  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4 - Math.PI / 2;
    const k = i % 2 ? r * 0.23 : r;
    const px = x + Math.cos(a) * k;
    const py = y + Math.sin(a) * k;

    if (!i) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }

  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function clockMark(ctx, x, y, radius, time = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.13 + time * 0.035);

  ctx.strokeStyle = GOLD;
  ctx.lineWidth = Math.max(0.8, radius * 0.069);

  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.62, 0, TAU);
  ctx.stroke();

  for (let i = 0; i < 18; i++) {
    const a = TAU * i / 18;
    const outer = radius * (i % 3 === 0 ? 1.15 : 0.96);

    line(ctx,
      Math.cos(a) * radius * 0.76,
      Math.sin(a) * radius * 0.76,
      Math.cos(a) * outer,
      Math.sin(a) * outer,
      GOLD,
      Math.max(0.7, radius * 0.045)
    );
  }

  line(ctx, 0, 0, 0, -radius * 0.43, GOLD, radius * 0.084);
  line(ctx, 0, 0, radius * 0.39, -radius * 0.083, GOLD, radius * 0.084);

  ctx.restore();
}

function text(ctx, value, x, y, size, color, options = {}) {
  const {
    align = 'left',
    font = SANS,
    weight = 700,
    maxWidth = Infinity,
    tracking = 0,
    shadow = true
  } = options;

  const string = String(value ?? '');

  if (!string || size <= 0 || maxWidth <= 0) return;

  ctx.save();

  ctx.font = `${weight} ${size}px ${font}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = align;
  ctx.fillStyle = color;

  if (shadow) {
    ctx.shadowColor = 'rgba(5,8,24,0.94)';
    ctx.shadowBlur = Math.max(2, size * 0.22);
    ctx.shadowOffsetY = Math.max(0.7, size * 0.071);
  }

  if (tracking <= 0) {
    if (Number.isFinite(maxWidth)) ctx.fillText(string, x, y, maxWidth);
    else ctx.fillText(string, x, y);
  } else {
    let width = Math.max(0, string.length - 1) * tracking;

    for (const letter of string) width += ctx.measureText(letter).width;

    ctx.translate(x, y);
    ctx.scale(Math.min(1, maxWidth / Math.max(1, width)), 1);
    ctx.textAlign = 'left';

    let cursor = align === 'center'
      ? -width * 0.5 : align === 'right' ? -width : 0;

    for (const letter of string) {
      ctx.fillText(letter, cursor, 0);
      cursor += ctx.measureText(letter).width + tracking;
    }
  }

  ctx.restore();
}

function panel(ctx, x, y, w, h, opacity = 0.83) {
  ctx.save();

  ctx.beginPath();

  if (ctx.roundRect) ctx.roundRect(x, y, w, h, Math.min(7, h * 0.18));
  else ctx.rect(x, y, w, h);

  ctx.fillStyle = `rgba(8,15,35,${opacity})`;
  ctx.fill();

  ctx.strokeStyle = 'rgba(230,216,179,0.21)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.restore();
}

function edgeShade(ctx, x, y, w, h, right = false) {
  const gradient = ctx.createLinearGradient(
    right ? x + w : x, 0,
    right ? x : x + w, 0
  );

  gradient.addColorStop(0, 'rgba(5,10,27,0.49)');
  gradient.addColorStop(0.53, 'rgba(5,10,27,0.25)');
  gradient.addColorStop(1, 'rgba(5,10,27,0)');

  ctx.fillStyle = gradient;
  ctx.fillRect(x, y, w, h);
}

export function drawGlyph(ctx, glyph, transform = {}) {
  const letter = typeof glyph === 'string' ? glyph : glyph?.letter;
  const definition = GLYPHS[letter];

  if (!definition) return 0;

  if (!PATHS.has(letter)) PATHS.set(letter, new Path2D(definition[1]));

  const path = PATHS.get(letter);
  const sx = transform.scaleX ?? transform.scale ?? 1;
  const sy = transform.scaleY ?? transform.scale ?? 1;
  const gold = Boolean(transform.gold);

  ctx.save();
  ctx.translate(transform.x ?? 0, transform.y ?? 0);
  ctx.scale(sx, sy);
  ctx.transform(1, 0, transform.shear ?? -0.043, 1, 0, 0);
  ctx.lineJoin = 'round';

  if (transform.shadow !== false) {
    ctx.save();
    ctx.translate(1.9, 4.5);
    ctx.strokeStyle = '#140f20';
    ctx.lineWidth = 6.2;
    ctx.stroke(path);
    ctx.fillStyle = '#371e25';
    ctx.fill(path, 'evenodd');
    ctx.restore();
  }

  for (let i = 4; i > 0; i--) {
    ctx.save();
    ctx.translate(i * 0.24, i * 0.75);
    ctx.fillStyle = i > 2 ? '#854028' : '#bb7339';
    ctx.strokeStyle = '#4d2a24';
    ctx.lineWidth = 1.13;
    ctx.stroke(path);
    ctx.fill(path, 'evenodd');
    ctx.restore();
  }

  const face = ctx.createLinearGradient(0, 0, 0, 100);

  if (gold) {
    face.addColorStop(0, '#fff3bf');
    face.addColorStop(0.29, '#ffdc8b');
    face.addColorStop(0.61, '#f6ab51');
    face.addColorStop(0.83, '#ffd178');
    face.addColorStop(1, '#ed9941');
  } else {
    face.addColorStop(0, '#fffef5');
    face.addColorStop(0.31, '#fff5d5');
    face.addColorStop(0.62, '#ffe5ac');
    face.addColorStop(0.83, '#fff3d1');
    face.addColorStop(1, '#e7b36b');
  }

  ctx.fillStyle = face;
  ctx.fill(path, 'evenodd');

  ctx.strokeStyle = gold ? '#ffda89' : '#fff3ce';
  ctx.lineWidth = 1.14;
  ctx.stroke(path);

  ctx.save();
  ctx.clip(path, 'evenodd');

  const shine = ctx.createLinearGradient(0, 0, 0, 100);

  shine.addColorStop(0, 'rgba(255,255,255,0.56)');
  shine.addColorStop(0.065, 'rgba(255,255,255,0)');
  shine.addColorStop(0.92, 'rgba(124,57,12,0)');
  shine.addColorStop(1, 'rgba(124,57,12,0.33)');

  ctx.fillStyle = shine;
  ctx.fillRect(-8, -3, definition[0] + 16, 106);

  ctx.globalAlpha *= 0.1;

  for (let i = 0; i < 12; i++) {
    const y = 4 + i * 8.2;

    line(ctx, -4, y + 0.5, definition[0] + 4, y - 0.5,
      i % 2 ? '#fffcdc' : '#85431b', 0.47);
  }

  ctx.restore();
  ctx.restore();

  return definition[0] * sx;
}

function word(ctx, value, x, y, width, height, gold, time) {
  const tracking = gold ? 5.7 : 8;

  let natural = Math.max(0, value.length - 1) * tracking;

  for (const letter of value) natural += GLYPHS[letter]?.[0] ?? 31;

  const sx = width / natural;
  const sy = height / 100;

  let cursor = x;

  for (const letter of value) {
    if (letter === ' ') {
      cursor += (31 + tracking) * sx;
      continue;
    }

    const advance = drawGlyph(ctx, letter, {
      x: cursor,
      y,
      scaleX: sx,
      scaleY: sy,
      gold
    });

    if (letter === 'O') {
      clockMark(
        ctx,
        cursor + advance * 0.47,
        y + height * 0.5,
        Math.min(advance, height) * 0.17,
        time
      );
    }

    cursor += advance + tracking * sx;
  }
}

export function drawTitle(ctx, bounds, time = 0) {
  const w = bounds.width ?? bounds.w ?? 640;
  const h = bounds.height ?? bounds.h ?? 390;

  ctx.save();
  ctx.translate(bounds.x ?? bounds.left ?? 0, bounds.y ?? bounds.top ?? 0);

  const glow = ctx.createRadialGradient(
    w * 0.5, h * 0.45, 0,
    w * 0.5, h * 0.45, Math.max(w, h) * 0.69
  );

  glow.addColorStop(0, 'rgba(12,13,34,0.51)');
  glow.addColorStop(0.65, 'rgba(12,13,34,0.24)');
  glow.addColorStop(1, 'rgba(12,13,34,0)');

  ctx.fillStyle = glow;
  ctx.fillRect(-w * 0.21, -h * 0.21, w * 1.42, h * 1.42);

  const crest = Math.min(w * 0.041, h * 0.072);
  const cy = h * 0.068;

  const rule = ctx.createLinearGradient(w * 0.1, 0, w * 0.9, 0);

  rule.addColorStop(0, 'rgba(255,195,106,0)');
  rule.addColorStop(0.25, GOLD);
  rule.addColorStop(0.75, GOLD);
  rule.addColorStop(1, 'rgba(255,195,106,0)');

  line(ctx, w * 0.1, cy, w * 0.5 - crest * 1.55, cy, rule, 1.3);
  line(ctx, w * 0.5 + crest * 1.55, cy, w * 0.9, cy, rule, 1.3);

  clockMark(ctx, w * 0.5, cy, crest, time);

  star(ctx, w * 0.19, cy, crest * 0.31, GOLD);
  star(ctx, w * 0.81, cy, crest * 0.31, GOLD);

  if (bounds.compact) {
    word(ctx, 'NINE MORE',
      w * 0.041, h * 0.18,
      w * 0.918, h * 0.309,
      false, time);

    word(ctx, 'MINUTES',
      w * 0.018, h * 0.538,
      w * 0.964, h * 0.342,
      true, time);
  } else {
    word(ctx, 'NINE',
      w * 0.132, h * 0.17,
      w * 0.736, h * 0.249,
      false, time);

    word(ctx, 'MORE',
      w * 0.071, h * 0.454,
      w * 0.858, h * 0.232,
      false, time);

    word(ctx, 'MINUTES',
      w * 0.015, h * 0.731,
      w * 0.97, h * 0.177,
      true, time);
  }

  ctx.strokeStyle = rule;
  ctx.lineWidth = Math.max(1.1, h * 0.0047);

  ctx.beginPath();
  ctx.moveTo(w * 0.025, h * 0.966);
  ctx.bezierCurveTo(
    w * 0.31, h * 1.025,
    w * 0.67, h * 0.993,
    w * 0.975, h * 0.929
  );
  ctx.stroke();

  ctx.shadowColor = GOLD;
  ctx.shadowBlur = 9;

  star(ctx,
    w * (0.65 + Math.sin(time * 0.79) * 0.12),
    h * 0.97, h * 0.028, PAPER);

  ctx.restore();
}

export function drawControls(ctx, bounds) {
  const width = bounds.width ?? 900;
  const height = bounds.height ?? 72;
  const x = bounds.x ?? 0;
  const y = bounds.y ?? 0;
  const compact = bounds.compact ?? width < 710;

  const rows = compact ? [
    [
      ['←↑↓→ / WASD', 'MOVE', 7.2, 3.37],
      ['SPACE', 'FIRE', 4.1, 2.76]
    ],
    [
      ['X', 'LONG REST', 1.67, 5.68],
      ['ENTER', 'PAUSE', 4.01, 3.83]
    ]
  ] : [[
    ['←↑↓→ / WASD', 'MOVE', 7.2, 3.37],
    ['SPACE', 'PICK / FIRE', 4.1, 5.71],
    ['X', 'LONG REST', 1.67, 5.68],
    ['ENTER', 'PAUSE', 4.01, 3.83]
  ]];

  const gap = compact ? 1.12 : 1.81;

  const rowWidth = row => row.reduce(
    (total, item) => total + item[2] + item[3] + 0.55,
    gap * (row.length - 1)
  );

  const maximum = Math.max(...rows.map(rowWidth));

  const u = Math.max(0.1, Math.min(
    bounds.unit ?? 17,
    (width - 12) / (maximum + 1.4),
    height / (compact ? 4.65 : 2.64)
  ));

  const w = Math.min(width, (maximum + 1.75) * u);
  const h = u * (compact ? 4.53 : 2.57);

  const left = x + (width - w) * 0.5;
  const top = y + (height - h) * 0.5;

  panel(ctx, left, top, w, h, 0.76);

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];

    let cursor = x + (width - rowWidth(row) * u) * 0.5;

    const cy = top + h * 0.5 +
      (r - (rows.length - 1) * 0.5) * u * 2.01;

    for (const [key, label, keyWidth, labelWidth] of row) {
      const capWidth = keyWidth * u;
      const capHeight = 1.47 * u;

      ctx.beginPath();

      if (ctx.roundRect) {
        ctx.roundRect(cursor, cy - capHeight / 2,
          capWidth, capHeight, u * 0.19);
      } else {
        ctx.rect(cursor, cy - capHeight / 2, capWidth, capHeight);
      }

      ctx.fillStyle = '#202e46';
      ctx.fill();
      ctx.strokeStyle = '#d8bc8e';
      ctx.lineWidth = Math.max(1, u * 0.061);
      ctx.stroke();

      text(ctx, key, cursor + capWidth / 2, cy,
        u * 0.88, PAPER, {
          align: 'center',
          maxWidth: capWidth - u * 0.31,
          shadow: false
        });

      cursor += (keyWidth + 0.55) * u;

      text(ctx, label, cursor, cy, u * 0.91, IVORY, {
        tracking: u * 0.035,
        maxWidth: labelWidth * u,
        shadow: false
      });

      cursor += (labelWidth + gap) * u;
    }
  }
}

export function drawCaption(ctx, caption, progress = 0, bounds = {}) {
  const title = typeof caption === 'string'
    ? caption : caption?.text ?? caption?.title ?? caption?.label ?? '';

  const subtitle = typeof caption === 'string'
    ? '' : caption?.subtitle ?? caption?.secondary ?? '';

  if (!title || bounds.opacity === 0) return;

  const u = bounds.unit ?? 16;
  const width = bounds.width ?? 700;
  const center = (bounds.x ?? 0) + width / 2;

  const titleSize = u * (bounds.large ? 1.09 : 1.02);
  const subSize = u * 0.72;
  const bottom = bounds.bottom ?? (bounds.y ?? 0) + u * 2.9;
  const baseline = bottom - (subtitle ? 1.71 : 0.73) * u;

  ctx.save();

  ctx.globalAlpha *= saturate(bounds.opacity ?? 1);
  ctx.font = `800 ${titleSize}px ${SANS}`;

  const titleWidth = ctx.measureText(title).width +
    title.length * u * 0.073;

  ctx.font = `700 ${subSize}px ${SANS}`;

  const subWidth = ctx.measureText(subtitle).width +
    subtitle.length * u * 0.035;

  const span = Math.min(width, Math.max(titleWidth, subWidth) + 3.5 * u);

  const shade = ctx.createLinearGradient(
    center - span * 0.5, 0, center + span * 0.5, 0
  );

  shade.addColorStop(0, 'rgba(6,9,24,0)');
  shade.addColorStop(0.17, 'rgba(6,9,24,0.61)');
  shade.addColorStop(0.5, 'rgba(6,9,24,0.68)');
  shade.addColorStop(0.83, 'rgba(6,9,24,0.61)');
  shade.addColorStop(1, 'rgba(6,9,24,0)');

  ctx.fillStyle = shade;
  ctx.fillRect(
    center - span / 2,
    baseline - u * 0.85,
    span,
    u * (subtitle ? 2.71 : 1.71)
  );

  const ruleWidth = Math.min(span * 0.33, u * 7.1);

  const rule = ctx.createLinearGradient(
    center - ruleWidth, 0, center + ruleWidth, 0
  );

  rule.addColorStop(0, 'rgba(255,200,110,0)');
  rule.addColorStop(0.5, GOLD);
  rule.addColorStop(1, 'rgba(255,200,110,0)');

  line(ctx,
    center - ruleWidth, baseline - u * 0.8,
    center + ruleWidth, baseline - u * 0.8,
    rule, 1.1);

  text(ctx, String(title).toUpperCase(),
    center, baseline, titleSize, PAPER, {
      align: 'center',
      weight: 800,
      tracking: u * 0.073,
      maxWidth: width - u * 1.8
    });

  if (subtitle) {
    text(ctx, String(subtitle).toUpperCase(),
      center, baseline + u * 1.19,
      subSize, GOLD, {
        align: 'center',
        tracking: u * 0.035,
        maxWidth: width - u
      });
  }

  ctx.restore();
}

export function computeHUDLayout(width, height, safeBounds = {}) {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const aspect = w / h;

  const compact = aspect < 1.07;
  const portrait = aspect < 0.91;

  const u = clamp(Math.min(w / 69, h / 51), 10.5, 21);

  const mx = Math.max(8, Math.min(w * 0.023, 37));
  const my = Math.max(8, Math.min(h * 0.024, 31));

  const useSafe = Number.isFinite(safeBounds.right) &&
    safeBounds.right > w * 0.55 &&
    safeBounds.bottom > h * 0.55;

  const left = useSafe
    ? clamp(safeBounds.left ?? mx, mx, w * 0.07) : mx;

  const right = useSafe
    ? clamp(safeBounds.right, w * 0.93, w - mx) : w - mx;

  const top = useSafe
    ? clamp(safeBounds.top ?? my, my, h * 0.07) : my;

  const bottom = useSafe
    ? clamp(safeBounds.bottom, h * 0.93, h - my) : h - my;

  const safeWidth = Math.max(1, right - left);
  const safeHeight = Math.max(1, bottom - top);

  let title;

  if (compact) {
    const tw = Math.min(safeWidth * 0.95, h * 0.77);
    const th = Math.min(tw * 0.435, h * 0.218);

    title = {
      x: (w - tw) / 2,
      y: top + h * 0.007,
      width: tw,
      height: th,
      compact: true
    };
  } else {
    const tw = Math.min(safeWidth * 0.436, h * 0.83);
    const th = Math.min(tw * 0.83, h * 0.449);

    title = {
      x: right - tw - w * 0.01,
      y: Math.max(top + h * 0.067, h * 0.304 - th * 0.5),
      width: tw,
      height: th,
      compact: false
    };
  }

  const twoRows = w < 745 || aspect < 1.03;
  const controlUnit = clamp(
    Math.min(w / (twoRows ? 23 : 49), h / 40),
    10, 22
  );

  const controlHeight = controlUnit * (twoRows ? 4.83 : 2.83);

  const healthWidth = Math.min(safeWidth * 0.44, u * 11.7);
  const scoreWidth = Math.min(safeWidth * 0.38, u * 8.9);
  const bossWidth = Math.min(safeWidth * 0.29, u * 12.4);

  return {
    width: w,
    height: h,
    aspect,
    portrait,
    compact,
    unit: u,
    left,
    right,
    top,
    bottom,
    safeWidth,
    safeHeight,
    title,

    controls: {
      x: left,
      y: bottom - controlHeight,
      width: safeWidth,
      height: controlHeight,
      unit: controlUnit,
      compact: twoRows
    },

    caption: {
      x: left,
      bottom: bottom - u * 0.09,
      width: safeWidth,
      unit: clamp(Math.min(w / 57, h / 44), 11, 22)
    },

    health: {
      x: left,
      y: top,
      width: healthWidth,
      height: u * 2.9
    },

    score: {
      x: right - scoreWidth,
      y: top,
      width: scoreWidth,
      height: u * 2.6
    },

    boss: {
      x: right - bossWidth,
      y: bottom - u * 2.09,
      width: bossWidth,
      height: u * 1.9
    }
  };
}

function drawHealth(ctx, layout, snapshot, damage) {
  const h = snapshot.hero ?? {};
  const a = layout.health;
  const u = Math.min(layout.unit, a.width / 10.7);

  const max = Math.max(1, h.maxHp ?? 7);
  const hp = clamp(h.hp ?? max, 0, max);

  const x = a.x;
  const y = a.y;

  const ready = h.specialReady ?? false;
  const special = snapshot.special ?? {};

  const fraction = special.active
    ? 1 - saturate(special.progress ?? 0)
    : saturate((h.charge ?? 0) / Math.max(1, h.maxCharge ?? 100));

  const color = damage > 0.49 ? PAPER : hp <= max * 0.3 ? RED : GOLD;

  edgeShade(ctx, 0, 0, a.width + x + u * 3, a.height + y);

  text(ctx, 'PORCH', x, y + u * 0.45, u * 0.78, IVORY, {
    tracking: 0.073 * u
  });

  text(ctx, `${Math.ceil(hp)}/${Math.ceil(max)}`,
    x + u * 6.95, y + u * 0.45,
    u * 0.79, color, { font: MONO, align: 'right' });

  const segments = clamp(Math.ceil(max), 1, 18);
  const gap = Math.min(u * 0.113, u * 2.4 / segments);
  const sw = (u * 6.95 - gap * (segments - 1)) / segments;

  for (let i = 0; i < segments; i++) {
    const px = x + i * (sw + gap);
    const fill = saturate(hp / max * segments - i);

    ctx.fillStyle = 'rgba(15,22,43,0.85)';
    ctx.fillRect(px, y + u * 1.13, sw, u * 0.29);

    ctx.fillStyle = color;
    ctx.fillRect(px, y + u * 1.13, sw * fill, u * 0.29);
  }

  const cx = x + u * 8.41;
  const cy = y + u * 0.96;
  const r = u * 0.84;

  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.strokeStyle = 'rgba(14,25,46,0.9)';
  ctx.lineWidth = u * 0.21;
  ctx.stroke();

  if (fraction > 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + TAU * fraction);
    ctx.strokeStyle = ready ? '#d7fcff' : BLUE;
    ctx.lineWidth = u * 0.133;
    ctx.stroke();
  }

  text(ctx, 'X', cx, cy, u * 0.83, ready ? PAPER : BLUE, {
    align: 'center'
  });

  text(ctx,
    special.active ? 'REST' : ready ? 'READY' :
      `${Math.floor(fraction * 100)}%`,
    cx + u * 1.16, cy,
    u * 0.66, BLUE, {
      tracking: u * 0.035,
      maxWidth: a.width - u * 9.59
    });
}

function drawScore(ctx, layout, snapshot, pulse) {
  const a = layout.score;
  const u = Math.min(layout.unit, a.width / 7.5);
  const combo = snapshot.combo ?? 0;
  const factor = snapshot.comboMultiplier ?? 1;
  const x = layout.right;

  edgeShade(ctx,
    a.x - u * 2,
    0,
    a.width + u * 2 + layout.width - layout.right,
    a.height + a.y,
    true
  );

  text(ctx,
    String(Math.max(0, Math.floor(snapshot.score ?? 0))).padStart(7, '0'),
    x, a.y + u * 0.63,
    u * (1.31 + pulse * 0.039),
    pulse > 0.71 ? '#ffffff' : PAPER,
    {
      align: 'right',
      font: MONO,
      maxWidth: a.width
    });

  text(ctx,
    combo > 1 ? `${combo} CHAIN  ×${factor}` : 'SCORE',
    x, a.y + u * 1.83,
    u * 0.72, combo > 1 ? GOLD : IVORY, {
      align: 'right',
      tracking: u * 0.041,
      maxWidth: a.width
    });

  if (combo > 1) {
    const fraction = saturate((snapshot.comboTime ?? 0) / 2.11);

    line(ctx,
      x - a.width * 0.89 * fraction,
      a.y + u * 2.39,
      x,
      a.y + u * 2.39,
      GOLD, Math.max(1.2, u * 0.093)
    );
  }
}

function drawBoss(ctx, layout, boss, damage) {
  if (!boss?.active || boss.destroyed) return;

  const a = layout.boss;
  const u = Math.min(layout.unit, a.width / 10.9);

  const fraction = saturate(
    boss.healthNormalized ?? boss.hp / Math.max(1, boss.maxHp)
  );

  const x = a.x;
  const y = layout.compact
    ? layout.top + layout.score.height + u * 0.84 : a.y;

  const width = a.width;

  text(ctx, 'THE DEEDHOLDER',
    x + width, y + u * 0.31, u * 0.74, PAPER, {
      align: 'right',
      tracking: u * 0.069,
      maxWidth: width
    });

  const barY = y + u * 1.01;

  ctx.fillStyle = 'rgba(29,13,32,0.87)';
  ctx.fillRect(x, barY, width, u * 0.29);

  const g = ctx.createLinearGradient(x, 0, x + width, 0);

  g.addColorStop(0, '#ed5342');
  g.addColorStop(0.67, '#ff9860');
  g.addColorStop(1, '#ffd17e');

  ctx.fillStyle = damage > 0.79 ? PAPER : g;
  ctx.fillRect(x, barY, width * fraction, u * 0.29);

  const parts = boss.parts ?? [];

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];

    const cx = x + width - (parts.length - 1 - i) * u * 0.73;

    star(ctx, cx, barY + u * 0.66,
      part.vulnerable ? u * 0.25 : u * 0.17,
      part.destroyed ? '#865967' : part.vulnerable ? BLUE : GOLD);
  }
}

function drawUpgrades(ctx, layout, snapshot, notifications) {
  const h = snapshot.hero ?? {};
  const u = layout.unit;

  const active = [];

  if (h.winding > 0) active.push({
    text: `WINDING ${Math.ceil(h.winding)}s`,
    color: '#ffbf85',
    key: 'winding'
  });

  if (h.capo > 0) active.push({
    text: `CAPO ${Math.ceil(h.capo)}s`,
    color: GOLD,
    key: 'capo'
  });

  const short = notifications.find(item =>
    !active.some(effect => effect.key === item.key)
  );

  const compact = layout.compact;
  const maxWidth = compact
    ? layout.safeWidth * 0.49
    : Math.min(layout.safeWidth * 0.29, u * 16.1);

  const x = layout.left;
  const y = compact
    ? layout.top + u * 3.03
    : layout.bottom - u * 0.67;

  if (active.length) {
    const label = active.map(item => item.text).join('   /   ');

    text(ctx, label, x, y, u * 0.72, GOLD, {
      maxWidth,
      tracking: u * 0.019
    });
  }

  if (short) {
    ctx.save();
    ctx.globalAlpha *= 1 - smooth(
      0.73, 1, short.age / short.duration
    );

    text(ctx,
      short.text,
      x,
      y + (active.length ? compact ? 1 : -1 : 0) * u * 1.19,
      u * 0.76,
      short.color,
      { maxWidth, tracking: u * 0.029 }
    );

    ctx.restore();
  }
}

function drawPause(ctx, layout) {
  const u = layout.unit;
  const w = layout.width;
  const h = layout.height;

  ctx.save();

  ctx.fillStyle = 'rgba(6,10,26,0.42)';
  ctx.fillRect(0, 0, w, h);

  const width = Math.min(layout.safeWidth, u * 22);
  const height = u * 9.6;

  panel(ctx, (w - width) / 2, (h - height) / 2, width, height, 0.94);

  clockMark(ctx, w * 0.5, h * 0.5 - u * 2.65, u * 1.08);

  text(ctx, 'PAUSED',
    w * 0.5, h * 0.5, u * 2.14, PAPER, {
      align: 'center',
      tracking: u * 0.21,
      weight: 800,
      maxWidth: width - u * 2
    });

  text(ctx, 'ENTER TO RESUME',
    w * 0.5, h * 0.5 + u * 2.31, u * 0.93, GOLD, {
      align: 'center',
      tracking: u * 0.079,
      maxWidth: width - u * 2
    });

  ctx.restore();
}

function drawEndCard(ctx, layout, snapshot) {
  const u = layout.unit;
  const x = layout.width * 0.5;
  const y = layout.height * 0.5;

  const width = Math.min(layout.safeWidth, u * 31);
  const height = u * 8.7;

  panel(ctx, x - width / 2, y - height / 2, width, height, 0.94);

  text(ctx,
    snapshot.victory ? 'SUNSET RESTORED' : 'END OF THE LINE',
    x, y - u * 2.11, u * 1.68, PAPER, {
      align: 'center',
      tracking: u * 0.11,
      weight: 800,
      maxWidth: width - u * 2
    });

  text(ctx,
    `${String(snapshot.score ?? 0).padStart(7, '0')}  /  ` +
      `${snapshot.bestCombo ?? 0} BEST CHAIN`,
    x, y + u * 0.13, u * 1.03, GOLD, {
      align: 'center',
      font: MONO,
      maxWidth: width - u * 2
    });

  if ((snapshot.restartTimer ?? 0) <= 0) {
    text(ctx, 'SPACE TO PLAY AGAIN',
      x, y + u * 2.43, u * 0.87, PAPER, {
        align: 'center',
        tracking: u * 0.071,
        maxWidth: width - u * 2
      });
  }
}

export function createHUD(canvas, options = {}) {
  const ctx = canvas.getContext('2d', {
    alpha: true,
    desynchronized: false
  });

  if (!ctx) throw new Error('A 2D HUD context is required.');

  let width = 1;
  let height = 1;
  let dpr = 1;
  let layout = computeHUDLayout(1, 1);

  let frame = {};
  let snapshot = {};
  let presentation = {};

  let disposed = false;
  let audioAvailable = false;
  let time = 0;
  let damage = 0;
  let bossDamage = 0;
  let scorePulse = 0;

  let titleCanvas = null;
  let cacheKey = '';
  let cacheTime = -100;
  let safeKey = '';

  const notifications = [];

  function resize(w, h, pixelRatio = 1) {
    width = Math.max(1, Math.round(w));
    height = Math.max(1, Math.round(h));

    dpr = clamp(pixelRatio || 1, 0.75, options.maxDpr ?? 2);

    const pw = Math.max(1, Math.round(width * dpr));
    const ph = Math.max(1, Math.round(height * dpr));

    if (canvas.width !== pw) canvas.width = pw;
    if (canvas.height !== ph) canvas.height = ph;

    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    layout = computeHUDLayout(width, height);
    safeKey = '';
    cacheKey = '';

    return layout;
  }

  function cacheTitle(t) {
    const a = layout.title;
    const padding = Math.ceil(Math.max(a.width, a.height) * 0.22);
    const w = Math.ceil(a.width + padding * 2);
    const h = Math.ceil(a.height + padding * 2);

    const key = `${w}:${h}:${a.compact}:${dpr}`;

    if (!titleCanvas) titleCanvas = document.createElement('canvas');

    if (key !== cacheKey || t < cacheTime || t - cacheTime > 1 / 15) {
      if (key !== cacheKey) {
        titleCanvas.width = Math.ceil(w * dpr);
        titleCanvas.height = Math.ceil(h * dpr);
      }

      const target = titleCanvas.getContext('2d');

      target.setTransform(dpr, 0, 0, dpr, 0, 0);
      target.clearRect(0, 0, w + 1, h + 1);

      drawTitle(target, { ...a, x: padding, y: padding }, t);

      cacheKey = key;
      cacheTime = t;
    }

    ctx.drawImage(
      titleCanvas,
      Math.round((a.x - padding) * dpr) / dpr,
      Math.round((a.y - padding) * dpr) / dpr,
      titleCanvas.width / dpr,
      titleCanvas.height / dpr
    );
  }

  function message(key, value, color, duration = 1.42) {
    const existing = notifications.find(item => item.key === key);

    if (existing) {
      existing.text = value;
      existing.age = 0;
      existing.duration = duration;
      existing.color = color;
      return;
    }

    notifications.unshift({
      key, text: value, color, duration, age: 0
    });

    if (notifications.length > 3) notifications.length = 3;
  }

  function notify(event) {
    if (disposed || !event) return;

    switch (event.type) {
      case EVENT.RESET:
        reset();
        break;

      case EVENT.HERO_HIT:
        damage = 1;
        break;

      case EVENT.BOSS_HIT:
        bossDamage = 1;
        break;

      case EVENT.SCORE:
        scorePulse = 1;
        break;

      case EVENT.PICKUP:
        if (event.pickupType === 'tea') {
          message('tea', event.repaired > 0
            ? `SWEET TEA  +${event.repaired}`
            : 'SWEET TEA  •  CHARGE', MINT);
        }
        break;

      case EVENT.GRAZE:
        if (snapshot.mode === 'player') {
          message('graze', `GRAZE  +${event.bonus ?? 45}`, BLUE, 0.79);
        }
        break;

      case EVENT.FETCH_END:
        if ((event.hits ?? 0) > 1) {
          message('fetch', `FETCH  ×${event.hits}`, GOLD, 1.57);
        }
        break;

      case EVENT.BOSS_PART_DESTROYED:
        if (event.part !== 'core') {
          message('receiver', 'RECEIVER OFFLINE', GOLD, 1.31);
        }
        break;

      case EVENT.BOSS_DESTROYED:
      case EVENT.EPILOGUE:
        notifications.length = 0;
        break;
    }
  }

  function update(nextFrame = {}, nextSnapshot = {},
    nextPresentation = {}, cameraState = {}) {
    if (disposed) return;

    frame = nextFrame;
    snapshot = nextSnapshot;
    presentation = nextPresentation;

    const safe = cameraState.safeBounds ?? {};

    const nextSafeKey = [
      width, height, safe.left, safe.top, safe.right, safe.bottom
    ].join(':');

    if (nextSafeKey !== safeKey) {
      layout = computeHUDLayout(width, height, safe);
      safeKey = nextSafeKey;
    }

    const paused = Boolean(frame.paused || presentation.paused);

    const dt = paused ? 0 : clamp(
      frame.presentationDelta ?? frame.frameDelta ?? frame.dt ?? 0,
      0, 0.5
    );

    time = presentation.directorTime ??
      frame.directorTime ??
      presentation.presentationTime ??
      frame.presentationTime ??
      time + dt;

    damage *= Math.exp(-dt * 7.3);
    bossDamage *= Math.exp(-dt * 18);
    scorePulse *= Math.exp(-dt * 15);

    for (let i = notifications.length - 1; i >= 0; i--) {
      notifications[i].age += dt;

      if (notifications[i].age >= notifications[i].duration) {
        notifications.splice(i, 1);
      }
    }

    return layout;
  }

  function drawDamage() {
    if (damage < 0.02) return;

    const gradient = ctx.createRadialGradient(
      width / 2, height / 2,
      Math.min(width, height) * 0.34,
      width / 2, height / 2,
      Math.hypot(width, height) * 0.51
    );

    gradient.addColorStop(0, 'rgba(255,78,32,0)');
    gradient.addColorStop(0.72, 'rgba(255,78,32,0.03)');
    gradient.addColorStop(1, 'rgba(255,78,32,0.32)');

    ctx.save();
    ctx.globalAlpha = damage;
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  function draw() {
    if (disposed) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;

    ctx.clearRect(0, 0, width + 1, height + 1);

    const mode = presentation.mode ?? snapshot.mode ?? 'director';
    const director = mode === 'director';

    const explicitTime = presentation.directorTime ??
      frame.directorTime;

    const title = director && (
      Number.isFinite(explicitTime)
        ? explicitTime >= 0 && explicitTime < 6
        : snapshot.phase == null ||
          snapshot.phase === 'title' ||
          presentation.phase === 'title' ||
          Boolean(presentation.title)
    );

    if (title) {
      cacheTitle(time);
      drawControls(ctx, layout.controls);

      if (!audioAvailable) {
        const u = layout.unit;

        const x = layout.compact
          ? width * 0.5
          : layout.title.x + layout.title.width / 2;

        const y = layout.compact
          ? layout.controls.y - u * 0.95
          : layout.title.y + layout.title.height + u * 1.19;

        text(ctx, 'SOUND  •  CLICK OR PRESS A KEY',
          x, y, u * 0.72, IVORY, {
            align: 'center',
            maxWidth: layout.compact
              ? layout.safeWidth : layout.title.width,
            tracking: u * 0.039
          });
      }
    } else {
      const combat = snapshot.combat ||
        snapshot.phase === 'crossing' ||
        (!snapshot.phase && presentation.combat);

      if (combat && !snapshot.finished) {
        drawDamage();

        drawHealth(ctx, layout, snapshot, damage);
        drawScore(ctx, layout, snapshot, scorePulse);
        drawBoss(ctx, layout, snapshot.boss, bossDamage);

        if (!snapshot.boss?.destroyed) {
          drawUpgrades(ctx, layout, snapshot, notifications);
        }
      }

      if (presentation.caption && !snapshot.finished) {
        const constrained = combat && !layout.compact;

        const available = constrained
          ? layout.safeWidth * 0.43 : layout.safeWidth;

        drawCaption(ctx,
          presentation.caption,
          presentation.captionProgress ?? 0.5,
          {
            ...layout.caption,
            x: (width - available) * 0.5,
            width: available,
            opacity: presentation.captionOpacity ?? 1,
            large: snapshot.phase === 'capture' ||
              snapshot.phase === 'epilogue'
          });
      }

      if (!director && snapshot.finished) {
        drawEndCard(ctx, layout, snapshot);
      }
    }

    if (frame.paused || presentation.paused || snapshot.paused) {
      drawPause(ctx, layout);
    }
  }

  function reset() {
    notifications.length = 0;
    time = 0;
    damage = 0;
    bossDamage = 0;
    scorePulse = 0;
    cacheTime = -100;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    notifications.length = 0;

    if (titleCanvas) {
      titleCanvas.width = 1;
      titleCanvas.height = 1;
      titleCanvas = null;
    }

    ctx.clearRect(0, 0, width + 1, height + 1);
  }

  resize(
    options.width ?? canvas.clientWidth ?? 1,
    options.height ?? canvas.clientHeight ?? 1,
    options.dpr ?? globalThis.devicePixelRatio ?? 1
  );

  return {
    resize,
    update,
    draw,
    notify,
    reset,
    dispose,

    setAudioAvailable(value) {
      audioAvailable = Boolean(value);
    },

    get layout() { return layout; },
    get context() { return ctx; },
    get audioAvailable() { return audioAvailable; }
  };
}