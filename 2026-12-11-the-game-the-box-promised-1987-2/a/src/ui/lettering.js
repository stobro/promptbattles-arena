import {
  clamp,
  saturate,
  lerp,
  smoothstep,
  wrap
} from '../core/math.js';

// Both alphabets use a 100-unit cap height. The display alphabet has
// filled outlines and counters. The technical alphabet is a collection
// of centerline paths with deliberately clipped corners.

function glyph(width, path) {
  return Object.freeze({ width, path });
}

export const DISPLAY_GLYPHS = Object.freeze({
  A: glyph(83,
    'M0 100L18 13L32 0H66L83 100H59L56 79H29L25 100Z ' +
    'M33 59H53L48 20H41Z'),

  B: glyph(79,
    'M0 0H61L76 14V39L66 49L79 59V84L63 100H0Z ' +
    'M23 19V40H48L54 34V24L49 19Z ' +
    'M23 59V81H50L56 75V65L50 59Z'),

  C: glyph(79,
    'M17 0H79V21H31L23 29V71L31 79H79V100H17L0 83V17Z'),

  D: glyph(82,
    'M0 0H59L82 22V78L59 100H0Z ' +
    'M23 21V79H48L58 69V31L48 21Z'),

  E: glyph(73,
    'M0 0H73V20H23V40H65V59H23V80H73V100H0Z'),

  F: glyph(72,
    'M0 0H72V21H23V42H64V63H23V100H0Z'),

  G: glyph(84,
    'M17 0H82V21H31L23 29V71L31 79H60V60H42V41H84V100H17L0 83V17Z'),

  H: glyph(83,
    'M0 0H23V39H60V0H83V100H60V61H23V100H0Z'),

  I: glyph(39,
    'M0 0H39V17H31V83H39V100H0V83H8V17H0Z'),

  J: glyph(73,
    'M21 0H73V82L55 100H15L0 85V61H22V74L28 80H43L50 73V20H21Z'),

  K: glyph(85,
    'M0 0H23V39H32L57 0H84L51 49L85 100H57L32 61H23V100H0Z'),

  L: glyph(70,
    'M0 0H23V79H70V100H0Z'),

  M: glyph(105,
    'M0 100V0H28L52 43L76 0H105V100H82V35L60 73H44L23 35V100Z'),

  N: glyph(85,
    'M0 100V0H24L62 61V0H85V100H61L23 40V100Z'),

  O: glyph(85,
    'M18 0H67L85 18V82L67 100H18L0 82V18Z ' +
    'M31 21L23 29V71L31 79H54L62 71V29L54 21Z'),

  P: glyph(80,
    'M0 0H63L80 17V50L63 67H23V100H0Z ' +
    'M23 20V47H49L57 39V28L49 20Z'),

  Q: glyph(89,
    'M18 0H67L85 18V75L78 82L89 100H64L60 95L55 100H18L0 82V18Z ' +
    'M31 21L23 29V71L31 79H46L38 65H59L62 69V29L54 21Z'),

  R: glyph(84,
    'M0 0H63L80 17V47L64 63L84 100H57L39 66H23V100H0Z ' +
    'M23 20V46H49L57 38V28L49 20Z'),

  S: glyph(79,
    'M15 0H79V21H29L23 27V36L29 41H63L79 57V84L63 100H0V79H50L56 73V65L50 60H16L0 44V15Z'),

  T: glyph(81,
    'M0 0H81V22H52V100H29V22H0Z'),

  U: glyph(84,
    'M0 0H23V71L31 79H53L61 71V0H84V83L67 100H17L0 83Z'),

  V: glyph(84,
    'M0 0H25L40 77H45L60 0H84L64 89L52 100H30L19 89Z'),

  W: glyph(111,
    'M0 0H23L32 66L46 22H65L79 66L88 0H111L96 100H73L55 53L38 100H15Z'),

  X: glyph(83,
    'M0 0H27L42 31L57 0H83L57 49L83 100H56L41 68L26 100H0L26 49Z'),

  Y: glyph(84,
    'M0 0H26L42 34L58 0H84L54 59V100H30V59Z'),

  Z: glyph(79,
    'M0 0H79V19L31 79H79V100H0V81L48 21H0Z'),

  '0': glyph(78,
    'M17 0H61L78 17V83L61 100H17L0 83V17Z ' +
    'M29 20L22 27V73L29 80H49L56 73V27L49 20Z'),

  '1': glyph(49,
    'M0 17L20 0H39V81H49V100H0V81H16V29L0 39Z'),

  '2': glyph(76,
    'M0 0H60L76 16V44L60 60H28L22 66V80H76V100H0V53L14 40H48L54 34V26L48 20H0Z'),

  '3': glyph(76,
    'M0 0H60L76 16V39L65 50L76 61V84L60 100H0V80H48L54 74V66L48 60H16V40H48L54 34V26L48 20H0Z'),

  '4': glyph(80,
    'M43 0H69V59H80V79H69V100H47V79H0V57Z ' +
    'M23 59H47V26Z'),

  '5': glyph(76,
    'M0 0H76V20H22V40H60L76 56V84L60 100H0V80H48L54 74V66L48 60H0Z'),

  '6': glyph(76,
    'M17 0H76V20H29L22 27V40H60L76 56V84L60 100H16L0 84V17Z ' +
    'M22 60V73L29 80H47L54 73V67L47 60Z'),

  '7': glyph(75,
    'M0 0H75V21L39 100H14L50 21H0Z'),

  '8': glyph(78,
    'M16 0H62L78 16V38L66 50L78 62V84L62 100H16L0 84V62L12 50L0 38V16Z ' +
    'M28 19L22 25V34L28 40H50L56 34V25L50 19Z ' +
    'M28 60L22 66V75L28 81H50L56 75V66L50 60Z'),

  '9': glyph(76,
    'M16 0H60L76 16V83L59 100H0V80H47L54 73V60H16L0 44V16Z ' +
    'M29 20L22 27V33L29 40H54V27L47 20Z'),

  '-': glyph(56, 'M0 41H56V59H0Z'),
  '.': glyph(23, 'M0 78H23V100H0Z'),
  ':': glyph(23, 'M0 21H23V43H0Z M0 65H23V87H0Z'),
  '!': glyph(27, 'M0 0H27L23 69H4Z M2 78H25V100H2Z'),
  '/': glyph(65, 'M0 100L42 0H65L23 100Z'),
  '+': glyph(72, 'M26 15H46V40H72V60H46V85H26V60H0V40H26Z'),
  ' ': glyph(39, '')
});

export const TECH_GLYPHS = Object.freeze({
  A: glyph(62, 'M5 95L23 5H39L57 95 M12 65H50'),
  B: glyph(62, 'M6 95V5H43L55 17V38L44 49H6 M44 49L56 61V83L44 95H6'),
  C: glyph(60, 'M54 19L40 5H19L6 18V82L19 95H41L54 82'),
  D: glyph(63, 'M6 95V5H39L57 23V77L39 95Z'),
  E: glyph(55, 'M50 5H6V95H50 M6 49H43'),
  F: glyph(54, 'M6 95V5H49 M6 49H41'),
  G: glyph(63, 'M56 19L42 5H19L6 18V82L19 95H43L57 81V55H34'),
  H: glyph(64, 'M6 5V95 M58 5V95 M6 49H58'),
  I: glyph(25, 'M5 5H20 M12.5 5V95 M5 95H20'),
  J: glyph(54, 'M9 5H48V80L33 95H17L5 83V71'),
  K: glyph(61, 'M6 5V95 M55 5L6 56 M26 35L56 95'),
  L: glyph(53, 'M6 5V95H48'),
  M: glyph(78, 'M6 95V5L39 63L72 5V95'),
  N: glyph(65, 'M6 95V5L59 95V5'),
  O: glyph(65, 'M20 5H45L59 19V81L45 95H20L6 81V19Z'),
  P: glyph(60, 'M6 95V5H41L54 18V43L41 56H6'),
  Q: glyph(67, 'M20 5H45L59 19V81L45 95H20L6 81V19Z M37 70L62 97'),
  R: glyph(62, 'M6 95V5H42L55 18V42L42 55H6 M31 55L57 95'),
  S: glyph(59, 'M53 17L41 5H18L6 17V36L18 48H41L53 60V83L41 95H18L6 83'),
  T: glyph(59, 'M5 5H54 M29.5 5V95'),
  U: glyph(64, 'M6 5V81L20 95H44L58 81V5'),
  V: glyph(62, 'M5 5L25 95H37L57 5'),
  W: glyph(82, 'M5 5L15 95H25L41 38L57 95H67L77 5'),
  X: glyph(60, 'M5 5L55 95 M55 5L5 95'),
  Y: glyph(62, 'M5 5L31 51L57 5 M31 51V95'),
  Z: glyph(58, 'M5 5H53L5 95H53'),

  '0': glyph(60, 'M18 5H42L54 17V83L42 95H18L6 83V17Z M8 79L52 21'),
  '1': glyph(39, 'M6 22L23 5V95 M6 95H35'),
  '2': glyph(59, 'M6 18L19 5H41L53 17V37L6 82V95H53'),
  '3': glyph(58, 'M6 5H41L52 16V38L41 49H21 M41 49L52 60V83L40 95H6'),
  '4': glyph(61, 'M45 95V5H37L5 63H56'),
  '5': glyph(58, 'M52 5H6V46H39L52 59V82L39 95H6'),
  '6': glyph(60, 'M51 5H21L6 20V82L19 95H41L54 82V59L41 46H6'),
  '7': glyph(57, 'M5 5H52V18L21 95'),
  '8': glyph(60, 'M18 5H42L54 17V38L42 50H18L6 38V17Z M18 50L6 62V83L18 95H42L54 83V62L42 50'),
  '9': glyph(60, 'M54 53H19L6 40V18L19 5H41L54 18V80L39 95H9'),

  ' ': glyph(34, ''),
  '.': glyph(16, 'M8 90V95'),
  ',': glyph(18, 'M12 88V96L5 105'),
  ':': glyph(17, 'M8 28V33 M8 68V73'),
  ';': glyph(19, 'M10 28V33 M12 68V76L5 85'),
  '-': glyph(42, 'M5 50H37'),
  '_': glyph(55, 'M5 95H50'),
  '+': glyph(54, 'M5 50H49 M27 27V73'),
  '=': glyph(54, 'M5 38H49 M5 62H49'),
  '/': glyph(48, 'M5 95L43 5'),
  '\\': glyph(48, 'M5 5L43 95'),
  '|': glyph(18, 'M9 5V95'),
  '!': glyph(18, 'M9 5V67 M9 89V95'),
  '?': glyph(54, 'M5 18L18 5H36L49 18V36L27 58V68 M27 89V95'),
  "'": glyph(16, 'M9 5V23'),
  '"': glyph(28, 'M7 5V23 M21 5V23'),
  '(': glyph(28, 'M23 5L7 23V77L23 95'),
  ')': glyph(28, 'M5 5L21 23V77L5 95'),
  '[': glyph(27, 'M22 5H6V95H22'),
  ']': glyph(27, 'M5 5H21V95H5'),
  '<': glyph(42, 'M37 13L5 50L37 87'),
  '>': glyph(42, 'M5 13L37 50L5 87'),
  '%': glyph(68, 'M6 95L62 5 M6 5H22V28H6Z M46 72H62V95H46Z'),
  '&': glyph(68, 'M62 95L12 32V15L22 5H39L49 15V28L6 69V83L18 95H36L62 58'),
  '#': glyph(66, 'M24 5L12 95 M54 5L42 95 M6 34H60 M4 66H58'),
  '*': glyph(50, 'M25 22V78 M5 35L45 65 M45 35L5 65'),
  '×': glyph(52, 'M6 29L46 71 M46 29L6 71'),
  '•': glyph(22, 'M11 45V55'),
  '·': glyph(18, 'M9 48V52'),

  '←': glyph(78, 'M6 50H72 M6 50L34 22 M6 50L34 78'),
  '→': glyph(78, 'M6 50H72 M72 50L44 22 M72 50L44 78'),
  '↑': glyph(65, 'M32.5 93V7 M32.5 7L7 35 M32.5 7L58 35'),
  '↓': glyph(65, 'M32.5 7V93 M32.5 93L7 65 M32.5 93L58 65')
});

export const GLYPH_METRICS = Object.freeze({
  display: Object.freeze({
    capHeight: 100,
    tracking: 5,
    shear: 0.205,
    stroke: 0,
    space: 39
  }),

  tech: Object.freeze({
    capHeight: 100,
    tracking: 16,
    shear: 0,
    stroke: 9,
    space: 34
  }),

  technical: Object.freeze({
    capHeight: 100,
    tracking: 16,
    shear: 0,
    stroke: 9,
    space: 34
  })
});

const glyphCache = new Map();
const wordCache = new Map();

const MAX_WORD_CACHE = 192;

function styleName(style) {
  return style === 'display' ||
    style === 'title' ||
    style === 'headline'
    ? 'display'
    : 'tech';
}

function optionsOf(options) {
  return typeof options === 'string'
    ? { style: options }
    : options ?? {};
}

function normalText(value) {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[–—]/g, '-')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\t/g, '   ');
}

function glyphOf(character, style) {
  const bank = style === 'display'
    ? DISPLAY_GLYPHS
    : TECH_GLYPHS;

  return bank[character] ??
    bank['?'] ??
    bank[' '];
}

function rectOf(rect) {
  return {
    x: rect?.x ?? rect?.left ?? 0,
    y: rect?.y ?? rect?.top ?? 0,

    width: Math.max(
      0,
      rect?.width ??
      rect?.w ??
      ((rect?.right ?? 0) - (rect?.left ?? 0))
    ),

    height: Math.max(
      0,
      rect?.height ??
      rect?.h ??
      ((rect?.bottom ?? 0) - (rect?.top ?? 0))
    )
  };
}

function stops(ctx, x0, y0, x1, y1, colors) {
  const gradient = ctx.createLinearGradient(
    x0, y0, x1, y1
  );

  for (const [at, color] of colors) {
    gradient.addColorStop(at, color);
  }

  return gradient;
}

function makeLayout(text, options = {}) {
  const style = styleName(
    options.style ?? options.font
  );

  const metrics = GLYPH_METRICS[style];

  const tracking = options.tracking ??
    options.letterSpacing ??
    metrics.tracking;

  const shear = options.shear ??
    options.italic ??
    metrics.shear;

  const slant = shear === true
    ? 0.205
    : shear === false
      ? 0
      : Number(shear) || 0;

  const characters = Array.from(
    normalText(text)
  );

  const records = [];

  let x = 0;

  for (let i = 0; i < characters.length; i++) {
    const character = characters[i];

    const definition = glyphOf(
      character,
      style
    );

    let width = definition.width;

    if (
      options.tabular &&
      character >= '0' &&
      character <= '9'
    ) {
      width = style === 'display' ? 80 : 60;
    }

    records.push({
      character,
      definition,
      x: x + (width - definition.width) * 0.5,
      width
    });

    x += width;

    if (i + 1 < characters.length) {
      x += tracking;
    }
  }

  return {
    text: characters.join(''),
    style,
    tracking,
    shear: slant,

    records,

    advance: x,

    width: x + (
      characters.length
        ? Math.abs(slant) * 100
        : 0
    ),

    height: characters.length ? 100 : 0
  };
}

export function buildGlyphPath(
  character,
  style = 'display'
) {
  const name = styleName(
    typeof style === 'object'
      ? style.style
      : style
  );

  const symbol = Array.from(
    normalText(character)
  )[0] ?? ' ';

  const key = `${name}:${symbol}`;

  if (!glyphCache.has(key)) {
    const definition = glyphOf(symbol, name);

    glyphCache.set(
      key,
      new Path2D(definition.path)
    );
  }

  return glyphCache.get(key);
}

function pathForLayout(layout) {
  const key = [
    layout.style,
    layout.tracking,
    layout.shear,
    layout.width,
    layout.text
  ].join('|');

  const cacheable = layout.text.length <= 44 &&
    !/^\d{4,}$/.test(layout.text);

  if (cacheable && wordCache.has(key)) {
    return wordCache.get(key);
  }

  const path = new Path2D();

  const shift = Math.max(0, layout.shear) * 100;

  for (const record of layout.records) {
    if (!record.definition.path) continue;

    path.addPath(
      buildGlyphPath(
        record.character,
        layout.style
      ),
      {
        a: 1,
        b: 0,
        c: -layout.shear,
        d: 1,
        e: record.x + shift,
        f: 0
      }
    );
  }

  if (cacheable) {
    if (wordCache.size >= MAX_WORD_CACHE) {
      const oldest = wordCache.keys().next().value;
      wordCache.delete(oldest);
    }

    wordCache.set(key, path);
  }

  return path;
}

export function measureLettering(
  text,
  size = 16,
  options = {}
) {
  options = optionsOf(options);

  const layout = makeLayout(text, options);

  const scale = Math.max(0, size) / 100;

  const width = layout.width *
    scale *
    (options.scaleX ?? 1);

  const height = layout.height *
    scale *
    (options.scaleY ?? 1);

  return {
    width,
    height,

    advance: layout.advance * scale,

    ascent: height,
    descent: 0,

    capHeight: height,

    size,

    units: layout.width,

    characters: layout.records.length,

    valueOf() {
      return this.width;
    }
  };
}

function alignedOrigin(x, y, width, height, options) {
  const align = options.align ??
    options.textAlign ??
    'left';

  const baseline = options.baseline ??
    options.textBaseline ??
    'top';

  if (align === 'center') x -= width * 0.5;

  if (align === 'right' || align === 'end') {
    x -= width;
  }

  if (
    baseline === 'middle' ||
    baseline === 'center'
  ) y -= height * 0.5;

  if (
    baseline === 'bottom' ||
    baseline === 'alphabetic'
  ) y -= height;

  return { x, y };
}

export function drawLettering(
  ctx,
  text,
  x,
  y,
  size = 16,
  options = {}
) {
  options = optionsOf(options);

  const layout = makeLayout(text, options);

  if (!layout.records.length || !(size > 0)) {
    return { x, y, width: 0, height: 0 };
  }

  let sx = size / 100 *
    (options.scaleX ?? 1);

  let sy = size / 100 *
    (options.scaleY ?? 1);

  const maxWidth = options.maxWidth ?? Infinity;

  const maxHeight = options.maxHeight ?? Infinity;

  const fit = Math.min(
    1,
    maxWidth / Math.max(0.0001, sx * layout.width),
    maxHeight / Math.max(0.0001, sy * 100)
  );

  sx *= fit;
  sy *= fit;

  const width = layout.width * sx;
  const height = 100 * sy;

  const origin = alignedOrigin(
    x,
    y,
    width,
    height,
    options
  );

  const path = pathForLayout(layout);

  ctx.save();

  ctx.translate(origin.x, origin.y);
  ctx.scale(sx, sy);

  ctx.globalAlpha *= saturate(
    options.opacity ?? options.alpha ?? 1
  );

  ctx.lineCap = options.lineCap ?? 'square';
  ctx.lineJoin = options.lineJoin ?? 'round';

  const color = options.color ??
    options.fill ??
    '#fff4d3';

  if (options.shadowColor) {
    ctx.shadowColor = options.shadowColor;

    ctx.shadowBlur = options.shadowBlur ?? 4;

    ctx.shadowOffsetX = options.shadowX ?? 0;
    ctx.shadowOffsetY = options.shadowY ?? 1;
  }

  if (layout.style === 'display') {
    if (options.outline || options.stroke) {
      ctx.lineWidth = options.outlineWidth ??
        options.strokeWidth ??
        6;

      ctx.strokeStyle = options.outline ??
        options.stroke;

      ctx.stroke(path);
    }

    ctx.fillStyle = color;
    ctx.fill(path, 'evenodd');
  } else {
    const strokeWidth = options.weight ??
      options.strokeWidth ??
      GLYPH_METRICS.tech.stroke;

    if (options.outline) {
      ctx.strokeStyle = options.outline;

      ctx.lineWidth = strokeWidth +
        (options.outlineWidth ?? 7);

      ctx.stroke(path);
    }

    ctx.strokeStyle = color;
    ctx.lineWidth = strokeWidth;

    ctx.stroke(path);
  }

  ctx.restore();

  return {
    x: origin.x,
    y: origin.y,

    width,
    height,

    right: origin.x + width,
    bottom: origin.y + height,

    size: height,

    path
  };
}

export function drawTechnicalText(
  ctx,
  text,
  x,
  y,
  size = 16,
  options = {}
) {
  return drawLettering(
    ctx,
    text,
    x,
    y,
    size,
    {
      style: 'tech',
      tracking: 15,
      weight: 9,
      ...optionsOf(options)
    }
  );
}

function drawSpark(ctx, x, y, radius, strength) {
  if (strength <= 0.001) return;

  ctx.save();

  ctx.globalCompositeOperation = 'lighter';

  ctx.globalAlpha *= saturate(strength);

  const halo = ctx.createRadialGradient(
    x, y, 0,
    x, y, radius
  );

  halo.addColorStop(0, '#fffde3');
  halo.addColorStop(0.13, '#ffe98ab5');
  halo.addColorStop(0.39, '#ffb53e42');
  halo.addColorStop(1, '#ff972000');

  ctx.fillStyle = halo;

  ctx.fillRect(
    x - radius,
    y - radius,
    radius * 2,
    radius * 2
  );

  ctx.translate(x, y);
  ctx.rotate(0.23);

  ctx.fillStyle = '#fffce3';

  ctx.beginPath();

  ctx.moveTo(-radius, 0);
  ctx.lineTo(-radius * 0.089, -radius * 0.063);
  ctx.lineTo(0, -radius * 0.79);
  ctx.lineTo(radius * 0.071, -radius * 0.067);
  ctx.lineTo(radius, 0);
  ctx.lineTo(radius * 0.071, radius * 0.067);
  ctx.lineTo(0, radius * 0.79);
  ctx.lineTo(-radius * 0.089, radius * 0.063);

  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

export function drawDisplayWord(
  ctx,
  text,
  rect,
  style = {}
) {
  const options = optionsOf(style);
  const box = rectOf(rect);

  const layout = makeLayout(text, {
    style: 'display',

    tracking: options.tracking ?? 5,

    shear: options.shear ?? 0.205,

    tabular: options.tabular
  });

  if (
    !layout.records.length ||
    box.width <= 0 ||
    box.height <= 0
  ) return box;

  const path = pathForLayout(layout);

  const depth = options.depth ?? 8.7;
  const outline = options.outlineWidth ?? 8.1;

  const totalHeight = 100 + depth + outline;
  const totalWidth = layout.width + outline + depth * 0.37;

  let sy = box.height / totalHeight;
  let sx = box.width / totalWidth;

  if (!options.stretch) {
    const ratio = clamp(
      sx / Math.max(0.0001, sy),
      options.minAspect ?? 0.79,
      options.maxAspect ?? 1.17
    );

    sy = Math.min(
      sy,
      sx / ratio
    );

    sx = sy * ratio;
  }

  const width = totalWidth * sx;
  const height = totalHeight * sy;

  const align = options.align ?? 'center';

  const left = box.x +
    (box.width - width) *
    (align === 'left' ? 0 : align === 'right' ? 1 : 0.5);

  const top = box.y +
    (box.height - height) *
    (options.verticalAlign === 'top' ? 0 : 0.5);

  const face = options.colors ?? [
    [0, '#fffef1'],
    [0.068, '#fffbb7'],
    [0.19, '#ffe465'],
    [0.39, '#ffc126'],
    [0.48, '#f39416'],
    [0.515, '#ffdf4e'],
    [0.69, '#ffbd1a'],
    [0.89, '#f58a11'],
    [1, '#ffbc37']
  ];

  ctx.save();

  ctx.globalAlpha *= saturate(
    options.opacity ?? 1
  );

  ctx.translate(
    left + (outline * 0.5 + depth * 0.37) * sx,
    top + outline * 0.5 * sy
  );

  ctx.scale(sx, sy);

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (options.shadow !== false) {
    ctx.save();

    ctx.translate(
      -depth * 0.47,
      depth + 3.5
    );

    ctx.fillStyle = '#100a35';

    ctx.strokeStyle = '#140b37';

    ctx.lineWidth = outline + 5;

    ctx.shadowColor = '#090423bb';
    ctx.shadowBlur = Math.max(1, sy * 10);

    ctx.stroke(path);
    ctx.fill(path, 'evenodd');

    ctx.restore();
  }

  const sideColors = [
    '#49154b',
    '#762044',
    '#a92c28',
    '#dc4818',
    '#f66b16',
    '#ff9830'
  ];

  const steps = Math.max(
    1,
    Math.ceil(depth)
  );

  for (let i = steps; i >= 1; i--) {
    const fraction = i / steps;

    ctx.save();

    ctx.translate(
      -fraction * depth * 0.37,
      fraction * depth
    );

    if (i === steps) {
      ctx.lineWidth = outline + 1;

      ctx.strokeStyle = options.outerEdge ??
        '#161248';

      ctx.stroke(path);
    }

    const colorIndex = clamp(
      Math.floor(
        (1 - fraction) * sideColors.length
      ),
      0,
      sideColors.length - 1
    );

    ctx.fillStyle = sideColors[colorIndex];

    ctx.strokeStyle = sideColors[colorIndex];

    ctx.lineWidth = outline * 0.43;

    ctx.stroke(path);
    ctx.fill(path, 'evenodd');

    ctx.restore();
  }

  ctx.strokeStyle = options.outerEdge ??
    '#1a164e';

  ctx.lineWidth = outline;

  ctx.stroke(path);

  ctx.strokeStyle = options.bevelColor ??
    '#ffd458';

  ctx.lineWidth = outline * 0.51;

  ctx.stroke(path);

  ctx.strokeStyle = '#a24517';
  ctx.lineWidth = 2.9;

  ctx.stroke(path);

  ctx.fillStyle = stops(
    ctx,
    0,
    0,
    0,
    100,
    face
  );

  ctx.fill(path, 'evenodd');

  ctx.save();

  ctx.clip(path, 'evenodd');

  ctx.translate(0, 2.7);

  ctx.strokeStyle = '#fffed5';
  ctx.lineWidth = 3.9;

  ctx.stroke(path);

  ctx.translate(0, -5.7);

  ctx.strokeStyle = '#a83d1ac9';
  ctx.lineWidth = 3.1;

  ctx.stroke(path);

  ctx.restore();

  ctx.save();

  ctx.clip(path, 'evenodd');

  ctx.globalCompositeOperation = 'screen';

  const horizon = stops(
    ctx,
    0,
    39,
    0,
    57,
    [
      [0, '#ffffd900'],
      [0.45, '#fff7b000'],
      [0.5, '#fff7b09d'],
      [0.58, '#ffdf5b26'],
      [1, '#ffaa2200']
    ]
  );

  ctx.fillStyle = horizon;

  ctx.fillRect(
    -2,
    38,
    layout.width + 4,
    21
  );

  if (Number.isFinite(options.gleam)) {
    const progress = options.gleam;

    const center = lerp(
      -117,
      layout.width + 117,
      progress
    );

    const gleam = stops(
      ctx,
      center - 61,
      0,
      center + 47,
      39,
      [
        [0, '#fffde000'],
        [0.31, '#fffde00d'],
        [0.47, '#fffde05a'],
        [0.52, '#ffffdfaf'],
        [0.68, '#fffde021'],
        [1, '#fffde000']
      ]
    );

    ctx.fillStyle = gleam;

    ctx.fillRect(
      0,
      0,
      layout.width,
      100
    );
  }

  ctx.restore();

  ctx.restore();

  return {
    x: left,
    y: top,

    width,
    height,

    right: left + width,
    bottom: top + height,

    scaleX: sx,
    scaleY: sy
  };
}

function drawTitleWing(ctx, x, y, width, height) {
  if (width <= 0 || height <= 0) return;

  ctx.save();

  ctx.translate(x, y);

  for (let i = 0; i < 3; i++) {
    const h = height * (0.31 - i * 0.039);

    const top = height * i * 0.33;

    const extension = width * (1 - i * 0.19);

    const offset = h * 0.47;

    ctx.beginPath();

    ctx.moveTo(offset, top);
    ctx.lineTo(extension, top);
    ctx.lineTo(extension - offset, top + h);
    ctx.lineTo(0, top + h);

    ctx.closePath();

    ctx.strokeStyle = '#241349';
    ctx.lineWidth = Math.max(1, height * 0.071);
    ctx.lineJoin = 'round';

    ctx.stroke();

    ctx.fillStyle = stops(
      ctx,
      0, top,
      0, top + h,
      [
        [0, '#fff6a8'],
        [0.39, '#ffd33f'],
        [0.43, '#f4a815'],
        [1, '#ed6414']
      ]
    );

    ctx.fill();
  }

  ctx.restore();
}

export function drawTitleMark(
  ctx,
  rect,
  time = 0,
  options = {}
) {
  const box = rectOf(rect);

  const w = box.width;
  const h = box.height;

  if (w <= 0 || h <= 0) return box;

  const phase = wrap(
    time * 0.273 + 0.071,
    1
  );

  const gleam = clamp(
    phase * 1.71,
    0,
    1
  );

  const gleamLower = clamp(
    phase * 1.71 - 0.109,
    0,
    1
  );

  ctx.save();

  ctx.globalAlpha *= saturate(
    options.opacity ?? 1
  );

  const upper = drawDisplayWord(
    ctx,
    'CINDER',
    {
      x: box.x + w * 0.093,
      y: box.y,

      width: w * 0.807,
      height: h * 0.531
    },
    {
      align: 'left',
      shear: 0.237,
      tracking: 6.3,
      depth: 9.3,
      outlineWidth: 8.3,

      minAspect: 0.79,
      maxAspect: 1.31,

      gleam,

      colors: [
        [0, '#fffef2'],
        [0.11, '#fffbc9'],
        [0.31, '#ffe877'],
        [0.47, '#ffbd2b'],
        [0.5, '#fff4a3'],
        [0.61, '#ffdb53'],
        [0.89, '#f69616'],
        [1, '#ffbf33']
      ]
    }
  );

  const wingWidth = Math.min(
    w * 0.131,
    box.x + w - upper.right - w * 0.009
  );

  drawTitleWing(
    ctx,
    upper.right + w * 0.009,
    upper.y + upper.height * 0.147,
    wingWidth,
    upper.height * 0.51
  );

  const lower = drawDisplayWord(
    ctx,
    'MERIDIAN',
    {
      x: box.x,

      y: box.y + h * 0.449,

      width: w,
      height: h * 0.551
    },
    {
      align: 'center',
      tracking: 4.7,

      shear: 0.237,

      depth: 10.7,
      outlineWidth: 8.7,

      minAspect: 0.79,
      maxAspect: 1.29,

      gleam: gleamLower
    }
  );

  const sparkPhase = wrap(
    time * 0.51 + 0.17,
    1
  );

  const sparkle = Math.pow(
    Math.max(
      0,
      Math.sin(sparkPhase * Math.PI)
    ),
    17
  );

  if (options.sparkles !== false) {
    drawSpark(
      ctx,
      upper.x + upper.width * 0.19,
      upper.y + upper.height * 0.057,
      h * 0.119,
      sparkle
    );

    drawSpark(
      ctx,
      lower.x + lower.width * 0.817,
      lower.y + lower.height * 0.511,
      h * 0.089,
      Math.pow(
        Math.max(
          0,
          Math.sin(time * 1.73 + 0.19)
        ),
        19
      ) * 0.79
    );
  }

  ctx.restore();

  return {
    ...box,

    upper,
    lower,

    right: box.x + w,
    bottom: box.y + h
  };
}

export function drawNumber(
  ctx,
  value,
  rect,
  options = {}
) {
  const box = rectOf(rect);

  const digits = Math.max(
    0,
    Math.floor(options.digits ?? 0)
  );

  const numeric = Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : 0;

  const text = String(numeric).padStart(
    digits,
    '0'
  );

  const settings = {
    style: 'tech',

    tracking: 13,
    weight: 11,

    tabular: true,

    color: '#fff4cd',

    ...options
  };

  const fit = fitLettering(
    text,
    box,
    settings
  );

  const align = settings.align ?? 'right';

  return drawLettering(
    ctx,
    text,

    box.x + box.width * (
      align === 'center'
        ? 0.5
        : align === 'right'
          ? 1
          : 0
    ),

    box.y + box.height * 0.5,

    Math.min(
      fit.size,
      settings.size ?? Infinity
    ),

    {
      ...settings,

      align,
      baseline: 'middle'
    }
  );
}

function keyShape(ctx, x, y, w, h, corner) {
  const c = clamp(
    corner,
    0,
    Math.min(w, h) * 0.47
  );

  ctx.beginPath();

  ctx.moveTo(x + c, y);
  ctx.lineTo(x + w - c, y);

  ctx.quadraticCurveTo(
    x + w, y,
    x + w, y + c
  );

  ctx.lineTo(x + w, y + h - c);

  ctx.quadraticCurveTo(
    x + w, y + h,
    x + w - c, y + h
  );

  ctx.lineTo(x + c, y + h);

  ctx.quadraticCurveTo(
    x, y + h,
    x, y + h - c
  );

  ctx.lineTo(x, y + c);

  ctx.quadraticCurveTo(
    x, y,
    x + c, y
  );

  ctx.closePath();
}

export function drawKeycap(
  ctx,
  label,
  rect,
  options = {}
) {
  const box = rectOf(rect);

  const { x, y, width: w, height: h } = box;

  if (w <= 0 || h <= 0) return box;

  const pressed = Boolean(options.pressed);

  const depth = pressed
    ? 0
    : Math.max(0.7, h * 0.087);

  const radius = Math.min(
    h * 0.157,
    w * 0.157
  );

  ctx.save();

  ctx.globalAlpha *= saturate(
    options.opacity ?? 1
  );

  if (depth > 0) {
    keyShape(
      ctx,
      x,
      y + depth,
      w,
      h - depth,
      radius
    );

    ctx.fillStyle = '#091332';
    ctx.fill();
  }

  const frontY = y + (
    pressed ? h * 0.057 : 0
  );

  keyShape(
    ctx,
    x,
    frontY,
    w,
    h - depth,
    radius
  );

  ctx.fillStyle = options.fill ??
    stops(
      ctx,
      x, frontY,
      x, frontY + h,
      pressed
        ? [
          [0, '#ee941f'],
          [1, '#af4820']
        ]
        : [
          [0, '#393862'],
          [0.37, '#292b54'],
          [1, '#171a3b']
        ]
    );

  ctx.fill();

  ctx.strokeStyle = options.border ??
    (pressed ? '#fff1ac' : '#b5b8dc');

  ctx.lineWidth = Math.max(
    0.75,
    h * 0.037
  );

  ctx.stroke();

  ctx.beginPath();

  ctx.moveTo(
    x + radius * 1.17,
    frontY + h * 0.071
  );

  ctx.lineTo(
    x + w - radius * 1.17,
    frontY + h * 0.071
  );

  ctx.strokeStyle = '#fff9e74d';
  ctx.lineWidth = Math.max(0.5, h * 0.031);

  ctx.stroke();

  const text = normalText(label);

  const arrows = /^[←→↑↓]+$/.test(text);

  drawTechnicalText(
    ctx,
    text,

    x + w * 0.5,

    frontY + (h - depth) * 0.493,

    h * (
      arrows ? 0.59 : 0.477
    ),

    {
      align: 'center',
      baseline: 'middle',

      weight: arrows ? 11 : 10.7,

      tracking: arrows ? 3 : 11,

      maxWidth: w * 0.79,

      color: options.color ?? '#fff8dc'
    }
  );

  ctx.restore();

  return box;
}

export function fitLettering(
  text,
  bounds,
  style = {}
) {
  const options = optionsOf(style);

  const box = rectOf(bounds);

  const layout = makeLayout(
    text,
    options
  );

  const padding = Math.max(
    0,
    options.padding ?? 0
  );

  const width = Math.max(
    0,
    box.width - padding * 2
  );

  const height = Math.max(
    0,
    box.height - padding * 2
  );

  const sx = width /
    Math.max(0.0001, layout.width);

  const sy = height / 100;

  const size = Math.max(
    0,
    Math.min(
      sx * 100,
      sy * 100,
      options.maxSize ?? Infinity
    )
  );

  const measured = measureLettering(
    text,
    size,
    options
  );

  return {
    ...measured,

    size,

    x: box.x + padding +
      (width - measured.width) * 0.5,

    y: box.y + padding +
      (height - measured.height) * 0.5,

    scale: size / 100,

    bounds: box
  };
}

export function wrapLettering(
  text,
  width,
  size = 16,
  options = {}
) {
  const paragraphs = normalText(text).split('\n');

  const lines = [];

  const fits = value =>
    measureLettering(
      value,
      size,
      options
    ).width <= width;

  for (const paragraph of paragraphs) {
    const words = paragraph.trim().split(/\s+/);

    let line = '';

    for (const word of words) {
      if (!word) continue;

      const candidate = line
        ? `${line} ${word}`
        : word;

      if (fits(candidate)) {
        line = candidate;
        continue;
      }

      if (line) {
        lines.push(line);
        line = '';
      }

      if (fits(word)) {
        line = word;
        continue;
      }

      for (const character of Array.from(word)) {
        const fragment = line + character;

        if (line && !fits(fragment)) {
          lines.push(line);
          line = character;
        } else {
          line = fragment;
        }
      }
    }

    if (line || !paragraph.trim()) {
      lines.push(line);
    }
  }

  return lines;
}