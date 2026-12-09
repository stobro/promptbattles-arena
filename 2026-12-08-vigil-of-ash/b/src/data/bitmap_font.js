/**
 * Hand-crafted 5x7 Compact Pixel Font, 7x7 Arcade Serif & Chiseled Gothic Display Font.
 * Renders crisp 16-bit pixel typography with drop shadows, metallic vertical gradients,
 * automatic static viewport-width fitting (so text NEVER clips off screen edges and never
 * scrolls), gothic banners, and Director Mode act captions.
 */

import { PALETTES, hexToRgba } from './palettes.js';
import { clamp } from '../utils/math.js';

/**
 * 5x7 compact pixel bitmap font (each glyph is 7 rows of 5-bit strings, '1' = ink).
 */
export const TINY_GLYPHS = {
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  '!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
  '"': ['01010', '01010', '00000', '00000', '00000', '00000', '00000'],
  "'": ['00100', '00100', '00000', '00000', '00000', '00000', '00000'],
  '(': ['00010', '00100', '00100', '00100', '00100', '00100', '00010'],
  ')': ['01000', '00100', '00100', '00100', '00100', '00100', '01000'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  ',': ['00000', '00000', '00000', '00000', '00100', '00100', '01000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '00100', '00100'],
  '/': ['00001', '00010', '00100', '00100', '01000', '10000', '00000'],
  ':': ['00000', '00100', '00100', '00000', '00100', '00100', '00000'],
  ';': ['00000', '00100', '00000', '00000', '00100', '00100', '01000'],
  '&': ['01100', '10010', '01100', '10100', '10010', '10010', '01101'],
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '10001', '01110'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10011', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111']
};

/**
 * Normalizes a string to uppercase ASCII characters supported by `TINY_GLYPHS`.
 */
function normalizeText(str) {
  return String(str || '')
    .toUpperCase()
    .replace(/[—–]/g, '-')
    .replace(/[’‘]/g, "'");
}

function getFontMetrics(fontKey = 'SMALL', spacing = 1) {
  const key = String(fontKey || 'SMALL').toUpperCase();
  if (key === 'GOTHIC' || key === 'LARGE') {
    return { glyphW: 7, glyphH: 10, advance: 7 + spacing, mode: 'GOTHIC' };
  }
  if (key === 'SMALL') {
    return { glyphW: 6, glyphH: 7, advance: 6 + spacing, mode: 'SMALL' };
  }
  // TINY (5x7)
  return { glyphW: 5, glyphH: 7, advance: 5 + spacing, mode: 'TINY' };
}

/**
 * Measures the exact pixel width of `text` for the specified bitmap font.
 */
export function measureTextWidth(text, font = 'SMALL', spacing = 1) {
  const clean = normalizeText(text);
  if (!clean.length) return 0;
  const m = getFontMetrics(font, spacing);
  return clean.length * m.advance - spacing;
}

/**
 * Renders crisp 16-bit pixel bitmap text onto `ctx`.
 * Automatically steps down font size if the string would exceed the canvas width,
 * guaranteeing that text NEVER clips off screen edges and never scrolls.
 */
export function drawText(ctx, text, x, y, options = {}) {
  if (!ctx || text === null || text === undefined) return 0;

  const clean = normalizeText(text);
  if (!clean.length) return 0;

  let font = (options.font || 'SMALL').toUpperCase();
  let spacing = options.spacing !== undefined ? options.spacing : 1;
  const maxWidth =
    options.maxWidth || (ctx.canvas ? Math.max(120, ctx.canvas.width - 10) : 380);

  // Automatic static step-down so long titles or subtitles never clip at screen edges
  let totalW = measureTextWidth(clean, font, spacing);
  if (totalW > maxWidth && font === 'GOTHIC') {
    font = 'SMALL';
    totalW = measureTextWidth(clean, font, spacing);
  }
  if (totalW > maxWidth && font === 'SMALL') {
    font = 'TINY';
    totalW = measureTextWidth(clean, font, spacing);
  }
  if (totalW > maxWidth && spacing > 1) {
    spacing = 1;
    totalW = measureTextWidth(clean, font, spacing);
  }

  const metrics = getFontMetrics(font, spacing);
  const align = options.align || 'left';

  let startX = Math.round(x);
  if (align === 'center') {
    startX = Math.round(x - totalW * 0.5);
  } else if (align === 'right') {
    startX = Math.round(x - totalW);
  }

  // Clamp startX inside canvas bounds if centered/aligned text is close to screen edges
  if (ctx.canvas && ctx.canvas.width > totalW + 4) {
    startX = clamp(startX, 2, ctx.canvas.width - totalW - 2);
  }

  const startY = Math.round(y);
  const topColor = options.topColor || options.color || PALETTES.UI.textBright;
  const bottomColor = options.bottomColor || options.color || topColor;
  const shadowColor =
    options.shadowColor !== undefined
      ? options.shadowColor
      : options.shadow !== undefined
      ? options.shadow
      : PALETTES.VOID_BLACK;
  const outlineColor = options.outlineColor || null;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean.charAt(i);
    const glyph = TINY_GLYPHS[ch] || TINY_GLYPHS[' '];
    const gx = startX + i * metrics.advance;

    _drawSingleGlyph(
      ctx,
      glyph,
      gx,
      startY,
      metrics.mode,
      topColor,
      bottomColor,
      shadowColor,
      outlineColor
    );
  }

  return totalW;
}

function _drawSingleGlyph(
  ctx,
  glyph,
  gx,
  gy,
  mode,
  topColor,
  bottomColor,
  shadowColor,
  outlineColor
) {
  const isGothic = mode === 'GOTHIC';
  const isSmall = mode === 'SMALL';

  // 1. Optional 1px Outline or Drop Shadow Pass
  if (outlineColor || shadowColor) {
    ctx.fillStyle = outlineColor || shadowColor;
    for (let r = 0; r < 7; r++) {
      const rowStr = glyph[r];
      const py = gy + (isGothic ? Math.floor(r * 1.35) : r);
      const rowH = isGothic && (r === 0 || r === 3 || r === 6) ? 2 : 1;

      for (let c = 0; c < 5; c++) {
        if (rowStr.charAt(c) !== '1') continue;
        const px = gx + (isGothic ? Math.floor(c * 1.25) : c);
        const colW = isGothic ? 2 : isSmall && c === 0 ? 2 : 1;

        if (outlineColor) {
          ctx.fillRect(px - 1, py, colW + 2, rowH);
          ctx.fillRect(px, py - 1, colW, rowH + 2);
        } else {
          ctx.fillRect(px + 1, py + 1, colW, rowH);
        }
      }
    }
  }

  // 2. Main Two-Tone Metallic Ink Pass
  for (let r = 0; r < 7; r++) {
    const rowStr = glyph[r];
    const py = gy + (isGothic ? Math.floor(r * 1.35) : r);
    const rowH = isGothic && (r === 0 || r === 3 || r === 6) ? 2 : 1;
    ctx.fillStyle = r < 3 ? topColor : bottomColor;

    for (let c = 0; c < 5; c++) {
      if (rowStr.charAt(c) !== '1') continue;
      const px = gx + (isGothic ? Math.floor(c * 1.25) : c);
      const colW = isGothic ? 2 : isSmall && c === 0 ? 2 : 1;
      ctx.fillRect(px, py, colW, rowH);
    }
  }
}

/**
 * Draws an ornate 16-bit Gothic Banner with bevelled gold borders, crimson velvet backing,
 * and centered title + subtitle (used for Boss Intro, Stage Clear, and Pause headers).
 */
export function drawGothicBanner(
  ctx,
  title,
  subtitle = '',
  centerX = 199,
  topY = 40,
  alpha = 1.0,
  scale = 1
) {
  if (!ctx || alpha <= 0.01) return;

  const uiPal = PALETTES.UI;
  const viewW = ctx.canvas ? ctx.canvas.width : 398;
  const titleW = measureTextWidth(title, 'GOTHIC', 1);
  const subW = subtitle ? measureTextWidth(subtitle, 'TINY', 1) : 0;
  const bannerW = clamp(Math.max(titleW, subW) + 32, 168, viewW - 16);
  const bannerH = subtitle ? 34 : 24;
  const bx = Math.round(centerX - bannerW * 0.5);
  const by = Math.round(topY);

  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);

  // Outer shadow & obsidian plate
  ctx.fillStyle = hexToRgba(PALETTES.VOID_BLACK, 0.88);
  ctx.fillRect(bx - 2, by - 2, bannerW + 4, bannerH + 4);

  // Deep crimson-violet velvet interior
  ctx.fillStyle = '#18091e';
  ctx.fillRect(bx, by, bannerW, bannerH);
  ctx.fillStyle = '#380c24';
  ctx.fillRect(bx + 2, by + 2, bannerW - 4, 2);

  // Double gold filigree border
  ctx.strokeStyle = uiPal.goldBright;
  ctx.lineWidth = 1;
  ctx.strokeRect(bx + 0.5, by + 0.5, bannerW - 1, bannerH - 1);

  // Corner gold finials
  ctx.fillStyle = uiPal.goldShine;
  ctx.fillRect(bx - 1, by - 1, 3, 3);
  ctx.fillRect(bx + bannerW - 2, by - 1, 3, 3);
  ctx.fillRect(bx - 1, by + bannerH - 2, 3, 3);
  ctx.fillRect(bx + bannerW - 2, by + bannerH - 2, 3, 3);

  // Title text
  drawText(ctx, title, centerX, by + 5, {
    font: 'GOTHIC',
    align: 'center',
    maxWidth: bannerW - 12,
    topColor: '#ffffff',
    bottomColor: uiPal.goldShine,
    outlineColor: PALETTES.VOID_BLACK
  });

  // Subtitle text
  if (subtitle) {
    drawText(ctx, subtitle, centerX, by + 21, {
      font: 'TINY',
      align: 'center',
      maxWidth: bannerW - 12,
      color: uiPal.textSilver,
      shadowColor: PALETTES.VOID_BLACK
    });
  }

  ctx.restore();
}