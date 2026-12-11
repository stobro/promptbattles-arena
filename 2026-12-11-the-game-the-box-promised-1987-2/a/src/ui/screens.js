import {
  clamp,
  saturate,
  lerp,
  smoothstep,
  smootherstep,
  wrap
} from '../core/math.js';

import {
  GAME,
  HERO,
  BOSS
} from '../data/tuning.js';

import {
  ZONE_IDS,
  getZoneDefinition
} from '../data/zones.js';

import {
  drawLettering,
  drawTechnicalText,
  drawNumber,
  drawDisplayWord,
  drawTitleMark,
  drawKeycap,
  measureLettering,
  fitLettering
} from './lettering.js';

const COLORS = Object.freeze({
  cream: '#fff5d6',
  white: '#fffef4',
  gold: '#ffcf47',
  amber: '#ff9825',
  hot: '#ff5928',

  blue: '#6ae1ff',
  paleBlue: '#bdeaff',

  muted: '#b2b5da',
  lavender: '#c8b7ed',

  ink: '#100d30',
  dark: '#090923',
  purple: '#261849',

  danger: '#ff543e'
});

const ZONE_NAMES = Object.freeze({
  plains: 'TANGERINE EXPANSE',
  city: 'IVORY JUNCTION',
  tower: 'THE AMETHYST STAIR',
  arena: 'MERIDIAN OBSERVATORY'
});

const ZONE_NUMBERS = Object.freeze({
  plains: '01',
  city: '02',
  tower: '03',
  arena: '04'
});

const CONTROL_GROUPS = Object.freeze([
  Object.freeze({
    keys: ['←↑↓→', 'WASD'],
    label: 'MOVE'
  }),

  Object.freeze({
    keys: ['↓'],
    label: 'CROUCH'
  }),

  Object.freeze({
    keys: ['Z', 'SPACE'],
    label: 'JUMP'
  }),

  Object.freeze({
    keys: ['X', 'J'],
    label: 'FIRE'
  }),

  Object.freeze({
    keys: ['ENTER'],
    label: 'PAUSE'
  })
]);

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function viewportOf(value = {}) {
  const width = Math.max(
    1,
    finite(
      value.width ??
      value.cssWidth ??
      value.logicalWidth,
      1440
    )
  );

  const height = Math.max(
    1,
    finite(
      value.height ??
      value.cssHeight ??
      value.logicalHeight,
      1080
    )
  );

  return {
    ...value,

    width,
    height,

    aspect: width / height,

    portrait: height > width,
    landscape: width >= height,

    centerX: width * 0.5,
    centerY: height * 0.5,

    minDimension: Math.min(width, height),
    maxDimension: Math.max(width, height)
  };
}

function rect(x, y, width, height) {
  return {
    x,
    y,

    left: x,
    top: y,

    width: Math.max(0, width),
    height: Math.max(0, height),

    right: x + width,
    bottom: y + height,

    centerX: x + width * 0.5,
    centerY: y + height * 0.5
  };
}

function gradient(ctx, x0, y0, x1, y1, colors) {
  const paint = ctx.createLinearGradient(
    x0, y0, x1, y1
  );

  for (const [position, color] of colors) {
    paint.addColorStop(position, color);
  }

  return paint;
}

function line(ctx, x0, y0, x1, y1, color, width) {
  ctx.beginPath();

  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);

  ctx.lineWidth = width;
  ctx.strokeStyle = color;

  ctx.stroke();
}

function angledPanel(ctx, box, cut, fill, edge, width = 1) {
  const x = box.x;
  const y = box.y;
  const w = box.width;
  const h = box.height;

  const c = Math.min(cut, w * 0.35, h * 0.41);

  ctx.beginPath();

  ctx.moveTo(x + c, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h - c);
  ctx.lineTo(x + w - c, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + c);

  ctx.closePath();

  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }

  if (edge) {
    ctx.strokeStyle = edge;
    ctx.lineWidth = width;

    ctx.stroke();
  }
}

function shadowText(ctx, text, x, y, size, options = {}) {
  return drawTechnicalText(
    ctx,
    text,
    x,
    y,
    size,
    {
      color: COLORS.cream,

      weight: 10.7,

      outline: '#0b0a29b3',
      outlineWidth: 12,

      tracking: 17,

      ...options
    }
  );
}

function scoreOf(game) {
  const score = game?.score;

  if (Number.isFinite(score)) return score;

  return finite(
    score?.total ??
    score?.value ??
    game?.progress?.score
  );
}

function healthOf(entity, fallback) {
  const maximum = Math.max(
    1,
    finite(
      entity?.maxHealth ??
      entity?.maxHp ??
      entity?.healthMax ??
      entity?.maximumHealth,
      fallback
    )
  );

  const current = clamp(
    finite(
      entity?.health ??
      entity?.hp ??
      entity?.energy,
      maximum
    ),
    0,
    maximum
  );

  return {
    current,
    maximum,
    fraction: current / maximum
  };
}

function zoneName(zone) {
  const id = typeof zone === 'string'
    ? zone
    : zone?.id ?? zone?.zoneId;

  if (ZONE_NAMES[id]) return ZONE_NAMES[id];

  if (zone && typeof zone === 'object') {
    return zone.displayName ??
      zone.name ??
      zone.title ??
      '';
  }

  try {
    const definition = getZoneDefinition(id);

    return definition?.name ??
      definition?.title ??
      '';
  } catch {
    return '';
  }
}

function getMode(game, frame) {
  if (game?.paused) return 'pause';
  if (game?.defeat) return 'defeat';
  if (game?.victory) return 'victory';

  if (
    game?.mode === GAME.modes.TITLE ||
    frame?.shot?.title
  ) return 'title';

  return frame?.shot?.mode ?? 'action';
}

function controlWidth(group, h) {
  let width = 0;

  for (let i = 0; i < group.keys.length; i++) {
    const key = group.keys[i];

    const textWidth = measureLettering(
      key,
      h * 0.477,
      {
        style: 'tech',
        tracking: 11
      }
    ).width;

    width += Math.max(
      h * 1.03,
      textWidth + h * 0.49
    );

    if (i + 1 < group.keys.length) {
      width += h * 0.47;
    }
  }

  width += h * 0.31;

  width += measureLettering(
    group.label,
    h * 0.47,
    {
      style: 'tech',
      tracking: 13
    }
  ).width;

  return width;
}

function controlsRowWidth(groups, h) {
  let width = 0;

  for (const group of groups) {
    width += controlWidth(group, h);
  }

  return width +
    Math.max(0, groups.length - 1) * h * 0.91;
}

export function getControlLayout(viewport) {
  const v = viewportOf(viewport);

  const w = v.width;
  const h = v.height;

  const compact = v.aspect < 1.11;

  const rows = compact
    ? [
      CONTROL_GROUPS.slice(0, 2),
      CONTROL_GROUPS.slice(2)
    ]
    : [CONTROL_GROUPS];

  const maxWidth = w * 0.923;

  const unitWidth = Math.max(
    ...rows.map(groups =>
      controlsRowWidth(groups, 1)
    )
  );

  const keyHeight = Math.min(
    h * (compact ? 0.0327 : 0.037),
    maxWidth / unitWidth,
    v.minDimension * 0.079
  );

  const gap = keyHeight * 0.39;

  const totalHeight = keyHeight *
    rows.length +
    gap * (rows.length - 1);

  const bottom = h -
    Math.max(
      h * 0.026,
      v.minDimension * 0.019
    );

  const top = bottom - totalHeight;

  const result = [];

  for (let i = 0; i < rows.length; i++) {
    const groups = rows[i];

    const rowWidth = controlsRowWidth(
      groups,
      keyHeight
    );

    let x = (w - rowWidth) * 0.5;

    const y = top + i * (keyHeight + gap);

    for (const group of groups) {
      const width = controlWidth(
        group,
        keyHeight
      );

      result.push({
        ...group,

        row: i,

        x, y,

        width,
        height: keyHeight
      });

      x += width + keyHeight * 0.91;
    }
  }

  return {
    ...rect(
      w * 0.03,
      top,
      w * 0.94,
      totalHeight
    ),

    keyHeight,

    rowCount: rows.length,

    groups: result,

    bandTop: top - keyHeight * 0.57,

    fadeTop: top - keyHeight * 1.93
  };
}

export function getTitleLayout(viewport) {
  const v = viewportOf(viewport);

  const w = v.width;
  const h = v.height;

  const portrait = v.aspect < 1.05;

  const blend = 1 - smoothstep(
    0.81,
    1.27,
    v.aspect
  );

  const controls = getControlLayout(v);

  const markWidth = Math.min(
    w * lerp(0.573, 0.921, blend),
    h * lerp(0.893, 1.17, blend)
  );

  const markHeight = Math.min(
    markWidth * 0.387,
    h * lerp(0.319, 0.257, blend)
  );

  const markX = lerp(
    Math.max(
      w * 0.039,
      (w - h * 1.71) * 0.31
    ),
    (w - markWidth) * 0.5,
    blend
  );

  const markY = h * lerp(
    0.081,
    0.063,
    blend
  );

  const title = rect(
    markX,
    markY,
    markWidth,
    markHeight
  );

  const nameSize = Math.min(
    markWidth * 0.037,
    h * 0.027
  );

  const subtitle = rect(
    title.x + title.width * 0.039,
    title.bottom + h * 0.013,
    title.width * 0.917,
    nameSize * 1.23
  );

  const signature = rect(
    portrait
      ? w * 0.071
      : title.x + title.width * 0.039,

    portrait
      ? Math.min(
        controls.fadeTop - h * 0.069,
        h * 0.787
      )
      : h * 0.651,

    portrait
      ? w * 0.857
      : Math.min(title.width * 0.711, w * 0.369),

    Math.min(
      h * 0.091,
      w * 0.147
    )
  );

  const safe = rect(
    w * 0.035,
    h * 0.035,
    w * 0.93,
    h * 0.93
  );

  return {
    viewport: v,

    width: w,
    height: h,

    portrait,
    blend,

    safe,

    title,
    mark: title,

    subtitle,
    signature,

    controls,

    hero: {
      x: w * lerp(0.691, 0.527, blend),
      y: h * lerp(0.857, 0.819, blend),

      height: h * lerp(0.615, 0.467, blend)
    },

    director: rect(
      w * 0.039,
      h * 0.027,
      w * 0.922,
      Math.min(h * 0.019, w * 0.029)
    )
  };
}

export function getHudLayout(viewport) {
  const v = viewportOf(viewport);

  const w = v.width;
  const h = v.height;

  const compact = v.aspect < 0.97;

  const unit = Math.max(
    0.01,
    Math.min(
      h / 1080,
      w / (compact ? 687 : 1270)
    )
  );

  const marginX = Math.max(
    4,
    Math.min(w * 0.043, 67 * unit)
  );

  const marginY = Math.max(
    4,
    Math.min(h * 0.041, 49 * unit)
  );

  const energyWidth = Math.min(
    w * (compact ? 0.487 : 0.317),
    361 * unit
  );

  const energyHeight = Math.max(
    1,
    Math.min(
      h * 0.087,
      73 * unit
    )
  );

  const scoreWidth = Math.min(
    w * 0.381,
    unit * 279
  );

  const energy = rect(
    marginX,
    marginY,
    energyWidth,
    energyHeight
  );

  const score = rect(
    w - marginX - scoreWidth,
    marginY,
    scoreWidth,
    energyHeight
  );

  const bossWidth = Math.min(
    w * (compact ? 0.837 : 0.491),
    657 * unit
  );

  const boss = rect(
    (w - bossWidth) * 0.5,

    compact
      ? energy.bottom + 21 * unit
      : marginY + 91 * unit,

    bossWidth,

    unit * 49
  );

  const captionHeight = Math.min(
    h * 0.077,
    unit * 73
  );

  const caption = rect(
    marginX,

    h - marginY - captionHeight,

    Math.min(
      w - marginX * 2,
      893 * unit
    ),

    captionHeight
  );

  return {
    viewport: v,

    width: w,
    height: h,

    unit,

    compact,
    portrait: v.portrait,

    marginX,
    marginY,

    energy,
    score,
    boss,
    caption,

    safe: rect(
      marginX,
      marginY,
      w - marginX * 2,
      h - marginY * 2
    )
  };
}

export function getCaptionLayout(viewport, caption = '') {
  const layout = getHudLayout(viewport);

  const box = layout.caption;

  const height = Math.min(
    box.height * 0.49,
    layout.viewport.height * 0.0347
  );

  const maxWidth = box.width -
    height * 0.91;

  const fit = fitLettering(
    caption,
    {
      width: maxWidth,
      height
    },
    {
      style: 'tech',
      tracking: 15,
      weight: 11
    }
  );

  return {
    ...box,

    textSize: Math.min(
      height,
      fit.size
    ),

    textWidth: fit.width,

    maxTextWidth: maxWidth
  };
}

export function getScreenLayout(
  viewport,
  mode = 'action'
) {
  const v = viewportOf(viewport);

  const hud = getHudLayout(v);
  const title = getTitleLayout(v);

  return {
    ...hud,

    mode,

    viewport: v,

    title,
    hud,

    controls: title.controls,

    caption: hud.caption,

    safeRect: hud.safe,

    centerX: v.centerX,
    centerY: v.centerY
  };
}

export class ScreenRenderer {
  constructor(cache = null) {
    this.cache = cache;

    this.viewport = viewportOf();

    this.layout = getScreenLayout(
      this.viewport
    );

    this._lastZone = null;
    this._zoneStart = 0;

    this._lastTime = 0;
    this._lastMode = null;

    this._lastScore = 0;
    this._scoreFlash = 0;

    this._lastHealth = null;
    this._healthTrail = null;

    this._lastFrameTime = null;
    this._frameDelta = 0;

    this._victoryStart = null;
  }

  resize(viewport) {
    this.viewport = viewportOf(viewport);

    this.layout = getScreenLayout(
      this.viewport
    );

    return this.layout;
  }

  _updatePresentation(frame, game) {
    const time = finite(
      frame.time ??
      game.time
    );

    const dt = this._lastFrameTime === null
      ? 0
      : clamp(
        time - this._lastFrameTime,
        0,
        0.1
      );

    this._frameDelta = dt;
    this._lastFrameTime = time;

    if (
      this._lastZone !== game.zoneId ||
      time < this._lastTime
    ) {
      this._lastZone = game.zoneId;
      this._zoneStart = time;

      this._healthTrail = null;
      this._lastHealth = null;

      this._victoryStart = null;
    }

    const score = scoreOf(game);

    if (score > this._lastScore) {
      this._scoreFlash = 1;
    }

    this._lastScore = score;

    this._scoreFlash = Math.max(
      0,
      this._scoreFlash - dt * 3.71
    );

    const hero = game.hero;

    if (hero) {
      const health = healthOf(
        hero,
        HERO.maxHealth ?? HERO.health ?? 8
      );

      if (
        this._healthTrail === null ||
        this._lastHealth === null ||
        health.current > this._lastHealth
      ) {
        this._healthTrail = health.fraction;
      }

      this._healthTrail = Math.max(
        health.fraction,
        this._healthTrail - dt * 0.47
      );

      this._lastHealth = health.current;
    }

    if (game.victory && this._victoryStart === null) {
      this._victoryStart = time;
    }

    if (!game.victory) this._victoryStart = null;

    this._lastTime = time;
  }

  draw(ctx, frame, game, director = null) {
    const viewport = frame.viewport ??
      this.viewport;

    if (
      viewport.width !== this.viewport.width ||
      viewport.height !== this.viewport.height
    ) {
      this.resize(viewport);
    }

    const mode = getMode(game, frame);

    const shot = frame.shot ?? {};

    this._updatePresentation(frame, game);

    ctx.save();

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    ctx.shadowBlur = 0;
    ctx.shadowColor = 'rgba(0,0,0,0)';

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    if (mode === 'title') {
      this.drawTitle(
        ctx,
        frame,
        this.layout.title
      );
    } else {
      if (
        mode !== 'defeat' &&
        mode !== 'victory'
      ) {
        this.drawHud(ctx, frame, game);
      }

      if (
        director?.active &&
        mode !== 'pause' &&
        mode !== 'defeat' &&
        mode !== 'victory'
      ) {
        const caption = shot.caption ??
          director.getCaption?.() ??
          '';

        if (caption) {
          this.drawCaption(
            ctx,
            caption,

            shot.localTime ??
              director.getSceneTime?.() ??
              0,

            {
              ...this.layout.hud,

              opacity: shot.captionOpacity,

              zoneId: shot.zoneId ??
                game.zoneId,

              sceneId: shot.sceneId
            }
          );
        }
      } else if (
        !director?.active &&
        mode !== 'pause' &&
        mode !== 'defeat' &&
        mode !== 'victory'
      ) {
        const elapsed = this._lastTime -
          this._zoneStart;

        if (elapsed < 2.79) {
          this.drawZoneArrival(
            ctx,
            game.zone ?? game.zoneId,
            elapsed
          );
        }
      }

      if (mode === 'victory') {
        this.drawVictory(
          ctx,
          frame,
          game
        );
      }

      if (mode === 'defeat') {
        this.drawDefeat(ctx, frame);
      }

      if (mode === 'pause') {
        this.drawPause(ctx, frame);
      }
    }

    if (
      director?.active &&
      mode !== 'pause' &&
      mode !== 'defeat'
    ) {
      this.drawDirectorIndicator(
        ctx,
        frame
      );
    }

    if (
      shot.transition?.active &&
      mode !== 'pause'
    ) {
      this.drawTransition(
        ctx,
        shot.transition
      );
    }

    this._lastMode = mode;

    ctx.restore();
  }

  drawTitle(ctx, frame, layout) {
    const v = layout.viewport;

    const w = v.width;
    const h = v.height;

    const time = finite(
      frame.shot?.localTime ??
      frame.time
    );

    const mark = layout.title;

    ctx.save();

    // Atmospheric backing is feathered rather than a rectangular menu.
    const shade = ctx.createRadialGradient(
      mark.x + mark.width * 0.37,
      mark.y + mark.height * 0.39,
      0,

      mark.x + mark.width * 0.37,
      mark.y + mark.height * 0.39,
      mark.width * 0.71
    );

    shade.addColorStop(0, '#0d09374d');
    shade.addColorStop(0.61, '#100d3c21');
    shade.addColorStop(1, '#100d3c00');

    ctx.fillStyle = shade;

    ctx.fillRect(
      0, 0,
      w,
      Math.min(h, mark.bottom + mark.height)
    );

    const breathing = 1 +
      Math.sin(time * 0.91) * 0.0031;

    ctx.save();

    ctx.translate(
      mark.centerX,
      mark.centerY
    );

    ctx.scale(breathing, breathing);

    ctx.translate(
      -mark.centerX,
      -mark.centerY
    );

    drawTitleMark(
      ctx,
      mark,
      time,
      {
        opacity: 1,
        sparkles: frame.quality !== 0
      }
    );

    ctx.restore();

    const subtitle = layout.subtitle;

    const subText = GAME.subtitle ??
      'AGAINST THE EVENING CURRENT';

    const subtitleSize = Math.min(
      subtitle.height * 0.77,
      mark.width * 0.029
    );

    const measured = measureLettering(
      subText,
      subtitleSize,
      {
        style: 'tech',
        tracking: 25
      }
    );

    const ruleSpace = Math.max(
      0,
      (subtitle.width - measured.width) * 0.5 -
        subtitleSize * 0.79
    );

    const ruleY = subtitle.centerY;

    if (ruleSpace > 2) {
      line(
        ctx,
        subtitle.x,
        ruleY,

        subtitle.x + ruleSpace,
        ruleY,

        '#ffb03fbc',

        Math.max(0.7, subtitleSize * 0.071)
      );

      line(
        ctx,
        subtitle.right - ruleSpace,
        ruleY,

        subtitle.right,
        ruleY,

        '#ffb03fbc',

        Math.max(0.7, subtitleSize * 0.071)
      );
    }

    shadowText(
      ctx,
      subText,

      subtitle.centerX,
      subtitle.centerY,

      subtitleSize,

      {
        align: 'center',
        baseline: 'middle',

        tracking: 25,
        weight: 10.3,

        color: '#ffe7a0',

        maxWidth: subtitle.width
      }
    );

    this._drawHeroSignature(
      ctx,
      layout,
      time
    );

    this.drawControls(
      ctx,
      layout.controls,
      time
    );

    ctx.restore();
  }

  _drawHeroSignature(ctx, layout, time) {
    const box = layout.signature;

    const portrait = layout.portrait;

    const size = Math.min(
      box.height * 0.373,
      box.width * 0.079
    );

    const x = portrait
      ? box.centerX
      : box.x + size * 0.57;

    const y = box.y + box.height * 0.083;

    const alpha = 0.93 +
      Math.sin(time * 1.39) * 0.039;

    ctx.save();

    ctx.globalAlpha *= alpha;

    if (!portrait) {
      const flare = gradient(
        ctx,

        box.x - size,
        box.y,

        box.right + size,
        box.y,

        [
          [0, '#09082a00'],
          [0.17, '#09082a75'],
          [0.57, '#09082a53'],
          [1, '#09082a00']
        ]
      );

      ctx.fillStyle = flare;

      ctx.fillRect(
        box.x - size,
        box.y - size * 0.41,
        box.width + size * 2,
        box.height + size * 0.47
      );

      line(
        ctx,

        box.x,
        box.y,

        box.x,
        box.y + size * 1.91,

        '#ffba3f',

        Math.max(1, size * 0.099)
      );
    }

    shadowText(
      ctx,
      GAME.heroName,

      x, y,

      size,

      {
        align: portrait ? 'center' : 'left',

        color: COLORS.cream,

        tracking: 19,

        weight: 11,

        maxWidth: box.width * 0.91
      }
    );

    shadowText(
      ctx,
      GAME.heroOccupation ??
        'MUNICIPAL PRESSURE ENGINEER',

      x,

      y + size * 1.39,

      size * 0.451,

      {
        align: portrait ? 'center' : 'left',

        tracking: 19,

        color: '#ffca63',

        maxWidth: box.width * 0.971
      }
    );

    ctx.restore();
  }

  drawControls(ctx, layout, time = 0) {
    const controls = layout.groups
      ? layout
      : layout.controls;

    if (!controls) return;

    const v = this.viewport;

    const w = v.width;
    const h = v.height;

    const keyHeight = controls.keyHeight;

    ctx.save();

    const band = gradient(
      ctx,
      0, controls.fadeTop,
      0, h,
      [
        [0, '#08062600'],
        [0.31, '#09072b53'],
        [0.57, '#090729be'],
        [0.77, '#080824e1'],
        [1, '#080721ed']
      ]
    );

    ctx.fillStyle = band;

    ctx.fillRect(
      0,
      controls.fadeTop,
      w,
      h - controls.fadeTop
    );

    const ruleY = controls.bandTop;

    const rule = gradient(
      ctx,
      0, ruleY,
      w, ruleY,
      [
        [0, '#f6992700'],
        [0.13, '#f699275e'],
        [0.5, '#ffdf7da1'],
        [0.87, '#f699275e'],
        [1, '#f6992700']
      ]
    );

    line(
      ctx,

      w * 0.037,
      ruleY,

      w * 0.963,
      ruleY,

      rule,

      Math.max(0.61, keyHeight * 0.031)
    );

    for (const group of controls.groups) {
      let x = group.x;
      const y = group.y;

      for (let i = 0; i < group.keys.length; i++) {
        const key = group.keys[i];

        const measurement = measureLettering(
          key,
          keyHeight * 0.477,
          {
            style: 'tech',
            tracking: 11
          }
        );

        const keyWidth = Math.max(
          keyHeight * 1.03,
          measurement.width + keyHeight * 0.49
        );

        drawKeycap(
          ctx,
          key,
          {
            x, y,

            width: keyWidth,
            height: keyHeight
          },
          {
            border: '#a9acd7',
            color: '#fff6d4'
          }
        );

        x += keyWidth;

        if (i + 1 < group.keys.length) {
          drawTechnicalText(
            ctx,
            '/',

            x + keyHeight * 0.235,

            y + keyHeight * 0.479,

            keyHeight * 0.39,

            {
              align: 'center',
              baseline: 'middle',

              color: '#888ab9',

              weight: 10
            }
          );

          x += keyHeight * 0.47;
        }
      }

      x += keyHeight * 0.31;

      drawTechnicalText(
        ctx,
        group.label,

        x,

        y + keyHeight * 0.477,

        keyHeight * 0.47,

        {
          baseline: 'middle',

          tracking: 13,

          weight: 10.1,

          color: '#f5e9d7'
        }
      );
    }

    ctx.restore();
  }

  drawHud(ctx, frame, game) {
    const layout = this.layout.hud;

    const v = layout.viewport;

    const topShadeHeight = Math.min(
      v.height * 0.193,
      layout.energy.bottom * 1.93
    );

    const shade = gradient(
      ctx,
      0, 0,
      0, topShadeHeight,
      [
        [0, '#0806218b'],
        [0.47, '#09082a39'],
        [1, '#09082a00']
      ]
    );

    ctx.fillStyle = shade;

    ctx.fillRect(
      0,
      0,
      v.width,
      topShadeHeight
    );

    this.drawEnergy(
      ctx,
      layout.energy,
      game.hero,
      frame.time
    );

    this.drawScore(
      ctx,
      layout.score,
      scoreOf(game)
    );

    const boss = game.boss?.entity ??
      game.bossController?.entity ??
      frame.boss;

    if (
      boss &&
      !boss.defeated &&
      boss.active !== false &&
      boss.state !== 'hidden' &&
      !game.victory
    ) {
      this.drawBossStatus(
        ctx,
        layout.boss,
        boss,
        frame.time
      );
    }

    if (
      !game.directorActive &&
      Number.isFinite(game.lives)
    ) {
      const box = layout.energy;

      const size = box.height * 0.201;

      shadowText(
        ctx,

        `SUITS × ${Math.max(0, game.lives)}`,

        box.x,
        box.bottom + size * 0.63,

        size,

        {
          weight: 9.7,
          tracking: 13,
          color: '#dddcf3'
        }
      );
    }

    const chain = game.chain ??
      game.combo ??
      game.progress?.chain ??
      0;

    if (
      Number.isFinite(chain) &&
      chain > 1
    ) {
      const box = layout.score;

      shadowText(
        ctx,

        `CHAIN × ${Math.floor(chain)}`,

        box.right,
        box.bottom + box.height * 0.13,

        box.height * 0.213,

        {
          align: 'right',

          color: '#ffbf48',

          tracking: 15,

          weight: 10
        }
      );
    }
  }

  drawEnergy(ctx, box, hero, time = 0) {
    if (!hero) return;

    const health = healthOf(
      hero,

      HERO.maxHealth ??
      HERO.health ??
      8
    );

    const h = box.height;
    const w = box.width;

    const titleSize = h * 0.293;

    const danger = health.fraction <= 0.25;

    const pulse = danger
      ? 0.73 + Math.sin(time * 9.1) * 0.23
      : 1;

    ctx.save();

    shadowText(
      ctx,
      GAME.heroName,

      box.x,
      box.y,

      titleSize,

      {
        maxWidth: w * 0.81,

        color: COLORS.cream,

        weight: 11,

        tracking: 17
      }
    );

    const bar = rect(
      box.x,
      box.y + h * 0.49,
      w,
      h * 0.423
    );

    angledPanel(
      ctx,
      bar,
      bar.height * 0.31,
      '#090928df',
      '#8888b7ab',
      Math.max(0.7, h * 0.017)
    );

    const inset = Math.max(
      0.5,
      h * 0.057
    );

    const count = clamp(
      Math.round(health.maximum),
      5,
      20
    );

    const gap = Math.max(
      0.47,
      h * 0.039
    );

    const cellWidth = (
      bar.width - inset * 2 - gap * (count - 1)
    ) / count;

    const cellHeight = bar.height - inset * 2;

    const energyColor = danger
      ? [
        [0, '#fff4a3'],
        [0.27, '#ff9b43'],
        [0.71, '#fa492f'],
        [1, '#b32448']
      ]
      : [
        [0, '#ffffcd'],
        [0.19, '#fff58c'],
        [0.49, '#ffd83c'],
        [0.73, '#ffad18'],
        [1, '#e78018']
      ];

    const fill = gradient(
      ctx,

      0, bar.y + inset,

      0, bar.bottom - inset,

      energyColor
    );

    for (let i = 0; i < count; i++) {
      const x = bar.x + inset +
        i * (cellWidth + gap);

      const y = bar.y + inset;

      const fraction = saturate(
        health.fraction * count - i
      );

      const trail = saturate(
        (this._healthTrail ?? health.fraction) *
          count - i
      );

      ctx.fillStyle = '#31305a';

      ctx.fillRect(
        x, y,
        cellWidth,
        cellHeight
      );

      if (trail > fraction) {
        ctx.fillStyle = '#de5549';

        ctx.fillRect(
          x, y,
          cellWidth * trail,
          cellHeight
        );
      }

      if (fraction > 0) {
        ctx.save();

        ctx.globalAlpha *= pulse;

        ctx.fillStyle = fill;

        ctx.fillRect(
          x, y,
          cellWidth * fraction,
          cellHeight
        );

        ctx.restore();
      }
    }

    if (
      (hero.invulnerability ?? hero.invulnerableTime ?? 0) > 0
    ) {
      ctx.save();

      ctx.globalAlpha *= 0.39 +
        Math.sin(time * 27) * 0.23;

      line(
        ctx,

        bar.x,
        bar.bottom + inset,

        bar.right,
        bar.bottom + inset,

        COLORS.blue,

        Math.max(1, h * 0.031)
      );

      ctx.restore();
    }

    ctx.restore();
  }

  drawScore(ctx, box, score) {
    const h = box.height;

    const flash = this._scoreFlash;

    shadowText(
      ctx,
      'SCORE',

      box.right,
      box.y,

      h * 0.231,

      {
        align: 'right',

        tracking: 23,

        color: '#e5d9f1',

        weight: 9.7
      }
    );

    drawNumber(
      ctx,
      score,
      {
        x: box.x,

        y: box.y + h * 0.367,

        width: box.width,
        height: h * 0.567
      },
      {
        digits: GAME.scoreDigits ?? 7,

        tabular: true,

        color: flash > 0.57
          ? '#ffffff'
          : '#ffdc64',

        outline: '#120c36ce',
        outlineWidth: 11,

        weight: 11,

        tracking: 13,

        align: 'right'
      }
    );
  }

  drawBossStatus(ctx, box, boss, time = 0) {
    const h = box.height;

    const health = healthOf(
      boss,

      BOSS.maxHealth ??
      BOSS.health ??
      100
    );

    const dying = boss.dying ||
      boss.state === 'collapsing';

    const exposed = boss.heartExposed ||
      boss.coreExposed ||
      boss.heart?.exposed;

    ctx.save();

    ctx.globalAlpha *= dying
      ? 0.53
      : 1;

    const label = exposed
      ? 'KILN REGENT / HEART EXPOSED'
      : GAME.bossName;

    shadowText(
      ctx,
      label,

      box.centerX,
      box.y,

      h * 0.339,

      {
        align: 'center',

        tracking: 19,

        weight: 10,

        maxWidth: box.width,

        color: exposed
          ? '#fff09d'
          : '#ffd7ac'
      }
    );

    const bar = rect(
      box.x,
      box.y + h * 0.57,
      box.width,
      h * 0.339
    );

    angledPanel(
      ctx,
      bar,

      bar.height * 0.31,

      '#150b2be9',
      '#ef945b97',

      Math.max(0.7, h * 0.027)
    );

    const inset = Math.max(0.7, h * 0.051);

    const width = Math.max(
      0,
      bar.width - inset * 2
    );

    const filled = width * (
      dying ? 0 : health.fraction
    );

    ctx.fillStyle = gradient(
      ctx,

      bar.x, 0,

      bar.right, 0,

      [
        [0, '#bd2945'],
        [0.31, '#f44a31'],
        [0.71, '#ff8c25'],
        [1, '#ffe778']
      ]
    );

    ctx.fillRect(
      bar.x + inset,
      bar.y + inset,

      filled,

      Math.max(0, bar.height - inset * 2)
    );

    const segments = 12;

    for (let i = 1; i < segments; i++) {
      const x = bar.x +
        bar.width * i / segments;

      line(
        ctx,

        x,
        bar.y + inset,

        x,
        bar.bottom - inset,

        '#27103a85',

        Math.max(0.61, h * 0.031)
      );
    }

    if (filled > 0) {
      const edgeX = bar.x + inset + filled;

      ctx.globalAlpha *= exposed
        ? 0.71 + Math.sin(time * 13) * 0.27
        : 0.79;

      line(
        ctx,

        edgeX,
        bar.y + inset,

        edgeX,
        bar.bottom - inset,

        '#fffbd2',

        Math.max(1, h * 0.057)
      );
    }

    ctx.restore();
  }

  drawCaption(ctx, caption, time, layout) {
    if (!caption) return;

    const v = layout.viewport ?? this.viewport;

    const box = getCaptionLayout(
      v,
      caption
    );

    const opacity = saturate(
      layout.opacity ??
      (
        smoothstep(0.013, 0.239, time) *
        (1 - smoothstep(2.11, 2.79, time))
      )
    );

    if (opacity <= 0.001) return;

    const size = box.textSize;

    if (!(size > 0)) return;

    const entry = smootherstep(
      0,
      0.317,
      time
    );

    const offset = (1 - entry) *
      size * 0.71;

    const textX = box.x + size * 0.91;
    const textY = box.centerY;

    const backingWidth = Math.min(
      v.width,

      box.x +
      box.textWidth +
      size * 5.71
    );

    ctx.save();

    ctx.globalAlpha *= opacity;

    ctx.translate(-offset, 0);

    const backing = gradient(
      ctx,

      0, 0,

      backingWidth, 0,

      [
        [0, '#090828c9'],
        [0.47, '#090828bd'],
        [0.79, '#120e34a1'],
        [1, '#120e3400']
      ]
    );

    ctx.fillStyle = backing;

    ctx.fillRect(
      0,

      box.y - size * 0.13,

      backingWidth,

      box.height + size * 0.26
    );

    const accentX = box.x + size * 0.079;

    ctx.fillStyle = '#ffb632';

    ctx.beginPath();

    ctx.moveTo(accentX + size * 0.27, textY - size * 0.73);
    ctx.lineTo(accentX + size * 0.51, textY - size * 0.73);
    ctx.lineTo(accentX + size * 0.23, textY + size * 0.73);
    ctx.lineTo(accentX - size * 0.01, textY + size * 0.73);

    ctx.closePath();
    ctx.fill();

    shadowText(
      ctx,
      caption,

      textX,
      textY,

      size,

      {
        baseline: 'middle',

        color: '#fff4d0',

        tracking: 15,

        weight: 11,

        maxWidth: box.maxTextWidth
      }
    );

    const ruleWidth = Math.min(
      box.textWidth * entry,
      box.maxTextWidth
    );

    line(
      ctx,

      textX,
      textY + size * 0.827,

      textX + ruleWidth,
      textY + size * 0.827,

      gradient(
        ctx,

        textX, 0,

        textX + Math.max(1, ruleWidth), 0,

        [
          [0, '#ffcc56cd'],
          [0.57, '#ff9b3c7b'],
          [1, '#ff963700']
        ]
      ),

      Math.max(0.61, size * 0.039)
    );

    ctx.restore();
  }

  drawZoneArrival(ctx, zone, time) {
    const name = zoneName(zone);

    if (!name) return;

    const id = typeof zone === 'string'
      ? zone
      : zone?.id ?? zone?.zoneId;

    const number = ZONE_NUMBERS[id];

    const caption = number && id !== ZONE_IDS.ARENA
      ? `${number} / ${name}`
      : name;

    this.drawCaption(
      ctx,
      caption,
      time,
      {
        ...this.layout.hud,

        zoneId: id,

        opacity: smoothstep(
          0,
          0.271,
          time
        ) * (
          1 - smoothstep(2.07, 2.79, time)
        )
      }
    );
  }

  _drawModal(ctx, title, subtitle, accent, options = {}) {
    const v = this.viewport;

    const w = v.width;
    const h = v.height;

    const panelWidth = Math.min(
      w * 0.891,
      h * 1.057
    );

    const panelHeight = Math.min(
      h * 0.311,
      panelWidth * 0.379
    );

    const panel = rect(
      (w - panelWidth) * 0.5,

      (h - panelHeight) * 0.5,

      panelWidth,
      panelHeight
    );

    ctx.save();

    ctx.fillStyle = options.backdrop ??
      '#09062273';

    ctx.fillRect(0, 0, w, h);

    const backing = gradient(
      ctx,

      panel.x, panel.y,

      panel.x, panel.bottom,

      [
        [0, '#151341eb'],
        [0.49, '#0b0b2be9'],
        [1, '#25143ee9']
      ]
    );

    angledPanel(
      ctx,

      panel,

      panelHeight * 0.109,

      backing,
      '#bdacdd6b',

      Math.max(0.79, panelHeight * 0.0057)
    );

    const ruleInset = panelWidth * 0.079;

    line(
      ctx,

      panel.x + ruleInset,
      panel.y,

      panel.right - ruleInset,
      panel.y,

      accent,

      Math.max(1, panelHeight * 0.009)
    );

    drawDisplayWord(
      ctx,
      title,
      {
        x: panel.x + panelWidth * 0.079,

        y: panel.y + panelHeight * 0.137,

        width: panelWidth * 0.842,

        height: panelHeight * 0.49
      },
      {
        depth: 7,
        outlineWidth: 7,

        shadow: false,

        maxAspect: 1.37,

        minAspect: 0.73
      }
    );

    shadowText(
      ctx,

      subtitle,

      panel.centerX,

      panel.y + panelHeight * 0.769,

      panelHeight * 0.081,

      {
        align: 'center',
        baseline: 'middle',

        tracking: 21,

        color: COLORS.cream,

        maxWidth: panelWidth * 0.839
      }
    );

    ctx.restore();

    return panel;
  }

  drawPause(ctx, frame) {
    this._drawModal(
      ctx,

      'PAUSED',

      'ENTER / RESUME',

      '#78dfff'
    );
  }

  drawDefeat(ctx, frame) {
    this._drawModal(
      ctx,

      'SUIT OFFLINE',

      'MOVE OR FIRE TO RESTART',

      '#ff783d',

      {
        backdrop: '#19092983'
      }
    );
  }

  drawVictory(ctx, frame, game) {
    const v = this.viewport;

    const w = v.width;
    const h = v.height;

    const time = Math.max(
      0,

      finite(
        game.victoryTime,

        frame.time -
          (this._victoryStart ?? frame.time)
      )
    );

    const progress = smootherstep(
      0,
      0.53,
      time
    );

    const opacity = lerp(0.31, 1, progress);

    const width = Math.min(
      w * 0.913,
      h * 1.197
    );

    const height = Math.min(
      h * 0.137,
      width * 0.151
    );

    const y = h * 0.101 -
      (1 - progress) * h * 0.019;

    const x = (w - width) * 0.5;

    ctx.save();

    ctx.globalAlpha *= opacity;

    const shade = gradient(
      ctx,

      0, 0,

      0, h * 0.391,

      [
        [0, '#09062787'],
        [0.53, '#100c3631'],
        [1, '#100c3600']
      ]
    );

    ctx.fillStyle = shade;

    ctx.fillRect(
      0, 0,
      w, h * 0.391
    );

    drawDisplayWord(
      ctx,

      'MERIDIAN RESTORED',

      {
        x, y,

        width,
        height
      },

      {
        depth: 8.9,

        outlineWidth: 8.1,

        tracking: 5,

        minAspect: 0.69,
        maxAspect: 1.17,

        gleam: saturate(time * 0.71)
      }
    );

    shadowText(
      ctx,

      'THE KILN REGENT HAS FALLEN',

      w * 0.5,

      y + height + h * 0.023,

      Math.min(
        h * 0.023,
        w * 0.029
      ),

      {
        align: 'center',

        tracking: 23,

        color: '#ffe29a',

        maxWidth: w * 0.871
      }
    );

    const score = scoreOf(game);

    const scoreSize = Math.min(
      h * 0.029,
      w * 0.039
    );

    const scoreText = String(
      Math.floor(score)
    ).padStart(
      GAME.scoreDigits ?? 7,
      '0'
    );

    shadowText(
      ctx,

      `FINAL SCORE / ${scoreText}`,

      w * 0.5,

      h * 0.901,

      scoreSize,

      {
        align: 'center',

        baseline: 'middle',

        weight: 11,

        tracking: 17,

        color: COLORS.cream,

        maxWidth: w * 0.891
      }
    );

    if (!game.directorActive) {
      shadowText(
        ctx,

        'MOVE OR FIRE TO PLAY AGAIN',

        w * 0.5,

        h * 0.951,

        scoreSize * 0.571,

        {
          align: 'center',

          tracking: 19,

          color: '#ffcc67',

          maxWidth: w * 0.91
        }
      );
    }

    ctx.restore();
  }

  drawDirectorIndicator(ctx, frame) {
    const shot = frame.shot ?? {};

    const title = shot.title ||
      shot.mode === 'title';

    const victory = shot.victory ||
      shot.mode === 'victory';

    if (victory) return;

    const v = this.viewport;

    const hud = this.layout.hud;

    const size = Math.min(
      v.height * 0.0157,
      v.width * 0.021,
      17 * Math.max(0.57, hud.unit)
    );

    if (size <= 0.5) return;

    const text = title
      ? 'LIVE DEMONSTRATION'
      : 'DIRECTOR';

    const x = v.width - hud.marginX;

    const y = title
      ? Math.max(
        v.height * 0.027,
        size * 1.17
      )
      : v.height -
        hud.marginY -
        size * 0.47;

    if (
      !title &&
      hud.compact &&
      (shot.captionOpacity ?? 0) > 0.13
    ) return;

    const measured = measureLettering(
      text,
      size,
      {
        style: 'tech',
        tracking: 17
      }
    );

    const pulse = 0.67 +
      Math.sin(
        (frame.time ?? 0) * 3.71
      ) * 0.23;

    ctx.save();

    ctx.globalAlpha *= title ? 0.89 : 0.77;

    shadowText(
      ctx,
      text,

      x, y,

      size,

      {
        baseline: 'middle',
        align: 'right',

        tracking: 17,

        color: '#e3dbea',

        weight: 9.7
      }
    );

    const dotX = x -
      measured.width -
      size * 0.79;

    ctx.globalAlpha *= pulse;

    ctx.beginPath();

    ctx.arc(
      dotX,
      y,
      size * 0.239,
      0,
      Math.PI * 2
    );

    ctx.fillStyle = '#ff9d37';
    ctx.fill();

    ctx.restore();
  }

  drawTransition(ctx, transition) {
    const opacity = clamp(
      transition?.opacity ?? 0,
      0,
      0.23
    );

    if (opacity <= 0.001) return;

    const v = this.viewport;

    ctx.save();

    ctx.globalAlpha *= opacity;

    ctx.globalCompositeOperation = 'screen';

    const gradientFill = gradient(
      ctx,

      0, v.height * 0.71,

      v.width, v.height * 0.29,

      [
        [0, '#ed5331'],
        [0.43, transition.color ?? '#ffb449'],
        [0.57, '#ffe89b'],
        [1, '#935feb']
      ]
    );

    ctx.fillStyle = gradientFill;

    ctx.fillRect(
      0, 0,
      v.width, v.height
    );

    ctx.restore();
  }
}

export const SCREEN_COLORS = COLORS;
export const CONTROL_BINDINGS = CONTROL_GROUPS;