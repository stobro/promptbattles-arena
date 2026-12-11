import {
  clamp,
  saturate,
  lerp,
  smoothstep,
  smootherstep,
  damp,
  hash32,
  noise1
} from '../core/math.js';

import {
  GAME,
  CLOCK,
  WORLD,
  HERO,
  CAMERA
} from '../data/tuning.js';

import {
  ZONE_IDS,
  ARENA_LAYOUT
} from '../data/zones.js';

const STEP = CLOCK.dt;

const HERO_HEIGHT = HERO.visualHeight ??
  HERO.renderHeight ??
  HERO.height ??
  198;

const DEFAULT_HORIZON = CAMERA.horizonRatio ??
  WORLD.horizonRatio ??
  0.559;

const CAMERA_SEED = 0x71c1de87;

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function normalizeViewport(viewport = {}) {
  const width = Math.max(
    1,
    finite(
      viewport.width ??
      viewport.cssWidth ??
      viewport.logicalWidth,
      1440
    )
  );

  const height = Math.max(
    1,
    finite(
      viewport.height ??
      viewport.cssHeight ??
      viewport.logicalHeight,
      1080
    )
  );

  const dpr = Math.max(
    0.1,
    finite(
      viewport.dpr ??
      viewport.pixelRatio ??
      viewport.devicePixelRatio,
      1
    )
  );

  return {
    ...viewport,

    width,
    height,

    cssWidth: width,
    cssHeight: height,

    logicalWidth: width,
    logicalHeight: height,

    dpr,
    pixelRatio: dpr,

    aspect: width / height,

    portrait: height > width,
    landscape: width >= height,

    centerX: width * 0.5,
    centerY: height * 0.5,

    minDimension: Math.min(width, height),
    maxDimension: Math.max(width, height)
  };
}

function heroOf(game) {
  return game?.hero ?? game?.player ?? null;
}

function bossOf(game) {
  return game?.bossController?.entity ??
    game?.boss?.entity ??
    game?.bossEntity ??
    null;
}

function visualHeight(hero) {
  const height = hero?.visualHeight ??
    hero?.renderHeight ??
    HERO_HEIGHT;

  return Math.max(
    1,
    height * (hero?.visualScale ?? 1)
  );
}

function boundsFrom(source) {
  const left = source.left ?? source.x ?? 0;
  const top = source.top ?? source.y ?? 0;

  const right = source.right ??
    left + (source.width ?? 0);

  const bottom = source.bottom ??
    top + (source.height ?? 0);

  return {
    left,
    top,
    right,
    bottom,

    x: left,
    y: top,

    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),

    centerX: (left + right) * 0.5,
    centerY: (top + bottom) * 0.5
  };
}

function copyState(camera) {
  return {
    x: camera.x,
    y: camera.y,

    scale: camera.scale,

    horizonRatio: camera.horizonRatio,

    groundY: camera.groundY,

    shakeX: camera.shakeX,
    shakeY: camera.shakeY,

    lookAhead: camera.lookAhead,

    rotation: camera.rotation,

    anchorX: camera.anchorX,
    anchorY: camera.anchorY
  };
}

function makeTransform(x, y, scale, tx, ty) {
  return {
    x: tx,
    y: ty,

    cameraX: x,
    cameraY: y,

    scale,

    scaleX: scale,
    scaleY: scale,

    translateX: tx,
    translateY: ty,

    a: scale,
    b: 0,
    c: 0,
    d: scale,
    e: tx,
    f: ty,

    matrix: [scale, 0, 0, scale, tx, ty],

    apply(ctx) {
      ctx.transform(
        scale,
        0,
        0,
        scale,
        tx,
        ty
      );

      return ctx;
    }
  };
}

export function computeComposition(viewport, mode = 'action') {
  const v = normalizeViewport(viewport);

  const aspect = v.aspect;

  const portraitBlend = 1 - smoothstep(
    0.73,
    1.19,
    aspect
  );

  const narrowBlend = 1 - smoothstep(
    0.43,
    0.81,
    aspect
  );

  const wideBlend = smoothstep(
    1.63,
    2.67,
    aspect
  );

  const portrait = v.portrait;

  const safeX = clamp(
    v.width * 0.043,
    7,
    v.minDimension * 0.089
  );

  const safeTop = clamp(
    v.height * 0.059,
    11,
    v.height * 0.117
  );

  const safeBottom = clamp(
    v.height * 0.071,
    13,
    v.height * 0.137
  );

  let heroHeight = lerp(
    0.343,
    0.309,
    portraitBlend
  );

  let anchorX = lerp(
    0.321,
    0.291,
    portraitBlend
  );

  let anchorY = lerp(
    0.805,
    0.777,
    portraitBlend
  );

  let horizon = lerp(
    DEFAULT_HORIZON,
    0.603,
    portraitBlend
  );

  let minimumWorldWidth = lerp(
    623,
    389,
    portraitBlend
  );

  let lookAhead = lerp(
    0.117,
    0.071,
    portraitBlend
  );

  let verticalFollow = 0.41;
  let horizontalRate = 7.9;
  let verticalRate = 6.1;
  let zoomRate = 4.7;

  switch (mode) {
    case 'title':
    case 'cover':
      heroHeight = lerp(
        0.615,
        0.467,
        portraitBlend
      );

      anchorX = lerp(
        0.691,
        0.527,
        portraitBlend
      );

      anchorY = lerp(
        0.857,
        0.819,
        portraitBlend
      );

      horizon = lerp(
        0.584,
        0.619,
        portraitBlend
      );

      minimumWorldWidth = lerp(
        411,
        243,
        portraitBlend
      );

      lookAhead = 0;

      verticalFollow = 0;
      horizontalRate = 3.7;
      verticalRate = 3.7;
      zoomRate = 2.9;
      break;

    case 'platform':
      heroHeight = lerp(
        0.307,
        0.281,
        portraitBlend
      );

      anchorX = lerp(
        0.367,
        0.349,
        portraitBlend
      );

      anchorY = lerp(
        0.743,
        0.717,
        portraitBlend
      );

      horizon = lerp(
        0.577,
        0.613,
        portraitBlend
      );

      minimumWorldWidth = lerp(
        719,
        413,
        portraitBlend
      );

      verticalFollow = 0.91;
      horizontalRate = 7.1;
      verticalRate = 8.7;
      break;

    case 'tower':
      heroHeight = lerp(
        0.317,
        0.291,
        portraitBlend
      );

      anchorX = lerp(
        0.339,
        0.311,
        portraitBlend
      );

      anchorY = lerp(
        0.789,
        0.759,
        portraitBlend
      );

      horizon = lerp(
        0.613,
        0.647,
        portraitBlend
      );

      minimumWorldWidth = lerp(
        691,
        397,
        portraitBlend
      );

      verticalFollow = 0.79;
      horizontalRate = 8.1;
      verticalRate = 7.7;
      break;

    case 'boss':
    case 'arena':
      heroHeight = lerp(
        0.273,
        0.233,
        portraitBlend
      );

      anchorX = lerp(
        0.223,
        0.179,
        portraitBlend
      );

      anchorY = lerp(
        0.849,
        0.789,
        portraitBlend
      );

      horizon = lerp(
        0.601,
        0.633,
        portraitBlend
      );

      minimumWorldWidth = lerp(
        873,
        617,
        portraitBlend
      );

      lookAhead = 0;

      verticalFollow = 0.29;
      horizontalRate = 5.3;
      verticalRate = 4.9;
      zoomRate = 4.1;
      break;

    case 'victory':
      heroHeight = lerp(
        0.469,
        0.397,
        portraitBlend
      );

      anchorX = lerp(
        0.571,
        0.519,
        portraitBlend
      );

      anchorY = lerp(
        0.847,
        0.819,
        portraitBlend
      );

      minimumWorldWidth = lerp(
        481,
        307,
        portraitBlend
      );

      horizon = 0.601;

      lookAhead = 0;

      verticalFollow = 0;
      horizontalRate = 3.9;
      verticalRate = 3.9;
      zoomRate = 3.3;
      break;
  }

  heroHeight *= 1 - narrowBlend * 0.079;

  if (mode === 'action') {
    heroHeight *= 1 + wideBlend * 0.057;
  }

  const safeRect = {
    left: safeX,
    right: v.width - safeX,

    top: safeTop,
    bottom: v.height - safeBottom,

    x: safeX,
    y: safeTop,

    width: Math.max(1, v.width - safeX * 2),
    height: Math.max(1, v.height - safeTop - safeBottom)
  };

  return {
    mode,

    viewport: v,

    width: v.width,
    height: v.height,

    aspect,

    portrait,
    landscape: !portrait,

    portraitBlend,
    narrowBlend,
    wideBlend,

    heroHeight,
    heroHeightRatio: heroHeight,

    anchorX,
    anchorY,

    heroX: v.width * anchorX,
    heroY: v.height * anchorY,

    horizon,
    horizonRatio: horizon,
    horizonY: v.height * horizon,

    minimumWorldWidth,
    minWorldWidth: minimumWorldWidth,

    lookAhead,
    verticalFollow,

    horizontalRate,
    verticalRate,
    zoomRate,

    safeRect,
    safe: safeRect
  };
}

export function fitWorldBounds(
  bounds,
  viewport,
  constraints = {}
) {
  const b = boundsFrom(bounds);
  const v = normalizeViewport(viewport);

  const padding = constraints.padding ?? 0;

  const left = constraints.paddingLeft ??
    constraints.left ??
    padding;

  const right = constraints.paddingRight ??
    constraints.right ??
    padding;

  const top = constraints.paddingTop ??
    constraints.top ??
    padding;

  const bottom = constraints.paddingBottom ??
    constraints.bottom ??
    padding;

  const availableWidth = Math.max(
    1,
    v.width - left - right
  );

  const availableHeight = Math.max(
    1,
    v.height - top - bottom
  );

  const sx = availableWidth /
    Math.max(1, b.width);

  const sy = availableHeight /
    Math.max(1, b.height);

  let scale = constraints.cover
    ? Math.max(sx, sy)
    : Math.min(sx, sy);

  scale = clamp(
    scale,
    constraints.minScale ?? 0.0001,
    constraints.maxScale ?? Infinity
  );

  const screenX = left + availableWidth * (
    constraints.anchorX ?? 0.5
  );

  const screenY = top + availableHeight * (
    constraints.anchorY ?? 0.5
  );

  const centerX = b.centerX +
    (v.width * 0.5 - screenX) / scale;

  const centerY = b.centerY +
    (v.height * 0.5 - screenY) / scale;

  return {
    x: centerX,
    y: centerY,

    centerX,
    centerY,

    scale,
    zoom: scale,

    width: v.width / scale,
    height: v.height / scale,

    worldWidth: v.width / scale,
    worldHeight: v.height / scale,

    left: centerX - v.width * 0.5 / scale,
    right: centerX + v.width * 0.5 / scale,

    top: centerY - v.height * 0.5 / scale,
    bottom: centerY + v.height * 0.5 / scale,

    bounds: b
  };
}

export function getCameraTransform(camera, viewport = null) {
  const v = normalizeViewport(
    viewport ?? camera.viewport ?? camera
  );

  const scale = Math.max(
    0.0001,
    finite(camera.scale ?? camera.zoom, 1)
  );

  const x = finite(
    camera.x ?? camera.centerX
  );

  const y = finite(
    camera.y ?? camera.centerY
  );

  const tx = v.width * 0.5 -
    x * scale +
    finite(camera.shakeX);

  const ty = v.height * 0.5 -
    y * scale +
    finite(camera.shakeY);

  return makeTransform(
    x,
    y,
    scale,
    tx,
    ty
  );
}

export function getParallaxTransform(camera, depth = 1) {
  const v = normalizeViewport(
    camera.viewport ?? camera
  );

  const options = typeof depth === 'object'
    ? depth
    : { depth };

  const ratio = finite(
    options.parallax ??
    options.depth,
    1
  );

  const vertical = finite(
    options.vertical ??
    options.parallaxY,
    ratio
  );

  const scale = Math.max(
    0.0001,
    finite(camera.scale, 1) *
      finite(options.scale, 1)
  );

  const originX = finite(
    options.originX ??
    camera.parallaxOriginX
  );

  const originY = finite(
    options.originY ??
    camera.parallaxOriginY ??
    WORLD.groundY
  );

  const x = originX +
    (camera.x - originX) * ratio;

  const y = originY +
    (camera.y - originY) * vertical;

  const tx = v.width * 0.5 -
    x * scale +
    finite(camera.shakeX) * ratio;

  const ty = v.height * 0.5 -
    y * scale +
    finite(camera.shakeY) * vertical;

  return {
    ...makeTransform(x, y, scale, tx, ty),

    depth: ratio,
    parallax: ratio,
    parallaxY: vertical
  };
}

export function projectWorldPoint(camera, point) {
  const tr = point?.depth !== undefined &&
    point.depth !== 1
    ? getParallaxTransform(camera, point.depth)
    : getCameraTransform(camera);

  return {
    x: finite(point?.x) * tr.scale + tr.e,
    y: finite(point?.y) * tr.scale + tr.f
  };
}

export class Camera {
  constructor(viewport = {}) {
    this.viewport = normalizeViewport(viewport);

    this.mode = 'action';

    this.composition = computeComposition(
      this.viewport,
      this.mode
    );

    this.game = null;
    this.shot = null;

    this._initialized = false;
    this._cut = false;

    this._zoneId = null;
    this._sceneId = null;

    this.reset();
  }

  get centerX() {
    return this.x;
  }

  get centerY() {
    return this.y;
  }

  get zoom() {
    return this.scale;
  }

  get width() {
    return this.viewport.width;
  }

  get height() {
    return this.viewport.height;
  }

  get worldWidth() {
    return this.viewport.width /
      Math.max(0.0001, this.scale);
  }

  get worldHeight() {
    return this.viewport.height /
      Math.max(0.0001, this.scale);
  }

  get left() {
    return this.x - this.worldWidth * 0.5;
  }

  get right() {
    return this.x + this.worldWidth * 0.5;
  }

  get top() {
    return this.y - this.worldHeight * 0.5;
  }

  get bottom() {
    return this.y + this.worldHeight * 0.5;
  }

  get horizonY() {
    return this.viewport.height * this.horizonRatio;
  }

  get horizon() {
    return this.horizonY;
  }

  get bounds() {
    return this.getVisibleBounds();
  }

  get transform() {
    return getCameraTransform(this);
  }

  reset() {
    this.time = 0;
    this.tick = 0;

    this.x = 0;
    this.y = 0;

    this.scale = Math.max(
      0.0001,
      this.viewport.height *
        this.composition.heroHeight /
        HERO_HEIGHT
    );

    this.targetX = this.x;
    this.targetY = this.y;
    this.targetScale = this.scale;

    this.vx = 0;
    this.vy = 0;

    this.rotation = 0;

    this.anchorX = this.composition.anchorX;
    this.anchorY = this.composition.anchorY;

    this.horizonRatio = this.composition.horizon;
    this.targetHorizon = this.horizonRatio;

    this.groundY = WORLD.groundY ?? 0;
    this._supportY = this.groundY;
    this._lastGroundY = this.groundY;

    this.lookAhead = 0;

    this.shakeX = 0;
    this.shakeY = 0;

    this._trauma = 0;
    this._impulseX = 0;
    this._impulseY = 0;

    this._shakePhase = 0;
    this._shakeSerial = 0;

    this._initialized = false;

    this._cut = false;

    this._previous = copyState(this);

    this.prevX = this.x;
    this.prevY = this.y;
    this.prevScale = this.scale;

    this._zoneId = null;
    this._sceneId = null;

    this.parallaxOriginX = 0;
    this.parallaxOriginY = this.groundY;

    return this;
  }

  resize(viewport) {
    const previous = this.viewport;

    this.viewport = normalizeViewport(viewport);

    this.composition = computeComposition(
      this.viewport,
      this.mode
    );

    if (this.game?.hero) {
      this.cutTo(
        this.shot ?? { mode: this.mode },
        this.game
      );
    } else {
      const ratio = this.viewport.height /
        Math.max(1, previous.height);

      this.scale *= ratio;
      this.targetScale = this.scale;

      this._previous = copyState(this);
    }

    return this;
  }

  _resolveMode(game, shot) {
    if (game?.victory) return 'victory';

    if (
      game?.mode === GAME.modes.TITLE ||
      shot?.title
    ) return 'title';

    if (
      shot?.mode === 'boss' ||
      (
        game?.zoneId === ZONE_IDS.ARENA &&
        !game?.victory
      )
    ) return 'boss';

    if (shot?.mode === 'victory') {
      return game?.victory ? 'victory' : 'boss';
    }

    if (shot?.mode === 'platform') return 'platform';

    if (
      shot?.mode === 'tower' ||
      game?.zoneId === ZONE_IDS.TOWER
    ) return 'tower';

    return 'action';
  }

  _configure(game, shot) {
    const mode = this._resolveMode(game, shot);

    if (mode !== this.mode) {
      this.mode = mode;

      this.composition = computeComposition(
        this.viewport,
        mode
      );
    }

    const c = this.composition;

    const portrait = c.portraitBlend;

    this.anchorX = lerp(
      shot?.anchorX ?? c.anchorX,
      c.anchorX,
      portrait
    );

    this.anchorY = lerp(
      shot?.anchorY ?? c.anchorY,
      c.anchorY,
      portrait
    );

    this.targetHorizon = clamp(
      lerp(
        shot?.horizonRatio ??
          shot?.horizon ??
          c.horizon,

        c.horizon,

        portrait
      ),
      0.29,
      0.79
    );

    this._heightRatio = lerp(
      shot?.heroHeight ?? c.heroHeight,
      c.heroHeight,
      portrait
    );

    this._zoom = clamp(
      finite(shot?.zoom, 1),
      0.61,
      1.57
    );

    this._lookRatio = lerp(
      shot?.lookAhead ?? c.lookAhead,
      c.lookAhead,
      portrait
    );
  }

  _nominalScale(hero) {
    const v = this.viewport;
    const c = this.composition;

    const heightScale = v.height *
      this._heightRatio *
      this._zoom /
      visualHeight(hero);

    const widthScale = v.width /
      Math.max(1, c.minimumWorldWidth);

    const minimumWidthScale = v.width /
      Math.max(
        1,
        visualHeight(hero) * 1.43
      );

    return Math.max(
      0.0001,
      Math.min(
        heightScale,
        Math.max(
          widthScale,
          Math.min(
            heightScale,
            minimumWidthScale
          ) * c.narrowBlend
        )
      )
    );
  }

  _setAnchorTarget(x, y, scale, anchorX, anchorY) {
    const v = this.viewport;

    this.targetScale = Math.max(0.0001, scale);

    this.targetX = x +
      (0.5 - anchorX) * v.width /
      this.targetScale;

    this.targetY = y +
      (0.5 - anchorY) * v.height /
      this.targetScale;
  }

  _updateGround(hero, dt) {
    const grounded = hero.grounded ||
      hero.coverPose ||
      hero.victory;

    if (grounded) {
      const next = finite(
        hero.supportY ??
          hero.groundY,
        hero.y
      );

      this._lastGroundY = hero.y;

      this._supportY = this._cut
        ? hero.y
        : damp(
          this._supportY,
          Math.abs(next - hero.y) < 17
            ? next
            : hero.y,
          hero.platformId != null
            ? 17
            : 11,
          dt
        );
    } else {
      const reported = hero.groundY;

      if (
        Number.isFinite(reported) &&
        Math.abs(reported - this._lastGroundY) < 213
      ) {
        this._lastGroundY = reported;
      }
    }

    this.groundY = this._supportY;
  }

  followHero(game, dt = STEP) {
    const hero = heroOf(game);

    if (!hero) return this;

    const c = this.composition;

    const scale = this._nominalScale(hero);

    const speed = Math.max(
      1,
      HERO.runSpeed ??
      HERO.moveSpeed ??
      345
    );

    const velocityRatio = clamp(
      (hero.vx ?? 0) / speed,
      -1,
      1
    );

    const facing = hero.facing < 0 ? -1 : 1;

    const direction = Math.abs(velocityRatio) > 0.13
      ? velocityRatio
      : facing * 0.17;

    const wantedLook = direction *
      this._lookRatio *
      this.viewport.width /
      scale;

    this.lookAhead = this._cut
      ? wantedLook
      : damp(
        this.lookAhead,
        wantedLook,
        Math.sign(wantedLook) !== Math.sign(this.lookAhead)
          ? 4.1
          : 6.7,
        dt
      );

    const anchor = facing < 0 &&
      !game.directorActive
      ? 1 - this.anchorX
      : this.anchorX;

    const heroHeight = visualHeight(hero);

    const rise = clamp(
      this._supportY - hero.y,
      -heroHeight * 1.7,
      heroHeight * 1.7
    );

    const follow = hero.platformId != null
      ? 1
      : c.verticalFollow;

    const focusY = this._supportY -
      rise * follow;

    const baselineLook = this.viewport.width /
      scale * 0.071;

    const look = clamp(
      this.lookAhead * 0.43,
      -baselineLook,
      baselineLook
    );

    this._setAnchorTarget(
      hero.x + look,
      focusY,
      scale,
      anchor,
      this.anchorY
    );

    return this;
  }

  frameAction(game, shot = this.shot, dt = STEP) {
    const hero = heroOf(game);

    if (!hero) return this;

    this.followHero(game, dt);

    const v = this.viewport;
    const c = this.composition;

    const height = visualHeight(hero);

    const candidates = game.activeEnemies ??
      game.entities?.findByType?.('enemy') ??
      [];

    let nearest = null;
    let bestScore = -Infinity;

    for (const enemy of candidates) {
      if (
        !enemy ||
        enemy.dead ||
        enemy.destroyed ||
        enemy.hidden ||
        enemy.visible === false ||
        enemy.active === false
      ) continue;

      const dx = enemy.x - hero.x;
      const dy = enemy.y - hero.y;

      if (
        dx < -137 ||
        dx > 811 ||
        Math.abs(dy) > 491
      ) continue;

      let score = 3 -
        Math.abs(dx - 317) / 211 -
        Math.abs(dy) / 417;

      if (enemy.charging) score += 2;
      if (enemy.flying) score += 0.43;
      if (enemy.id === hero.aimTargetId) score += 3.1;
      if (enemy.state === 'dive') score += 2.1;

      if (score > bestScore) {
        nearest = enemy;
        bestScore = score;
      }
    }

    if (nearest) {
      const enemyHeight = nearest.height ??
        nearest.colliderHeight ??
        97;

      const enemyTop = nearest.flying
        ? nearest.y - enemyHeight * 0.5
        : nearest.y - enemyHeight;

      const left = Math.min(
        hero.x - 67,
        nearest.x - 67
      );

      const right = Math.max(
        hero.x + 91,
        nearest.x + 73
      );

      const top = Math.min(
        hero.y - height - 31,
        enemyTop - 39
      );

      const bottom = Math.max(
        this._supportY + 59,
        hero.y + 37,
        nearest.y + 37
      );

      const fit = fitWorldBounds(
        { left, right, top, bottom },
        v,
        {
          paddingLeft: v.width * 0.061,
          paddingRight: v.width * 0.073,

          paddingTop: v.height * 0.119,
          paddingBottom: v.height * 0.087
        }
      );

      const minimumScale = this.targetScale *
        lerp(0.847, 0.73, c.portraitBlend);

      const scale = Math.max(
        minimumScale,
        Math.min(this.targetScale, fit.scale)
      );

      const scaleChange = scale /
        this.targetScale;

      if (scaleChange < 0.997) {
        const anchorWorldX = hero.x;
        const anchorWorldY = hero.y;

        this.targetX = anchorWorldX +
          (this.targetX - anchorWorldX) /
          scaleChange;

        this.targetY = anchorWorldY +
          (this.targetY - anchorWorldY) /
          scaleChange;

        this.targetScale = scale;
      }

      const threatRight = nearest.x + 61;

      const visibleRight = this.targetX +
        v.width * 0.423 / scale;

      if (threatRight > visibleRight) {
        this.targetX += Math.min(
          threatRight - visibleRight,
          v.width * 0.119 / scale
        );
      }

      if (
        nearest.flying &&
        enemyTop < this.targetY -
          v.height * 0.337 / scale
      ) {
        this.targetY -= Math.min(
          this.targetY -
            v.height * 0.337 / scale -
            enemyTop,

          height * 0.237
        );
      }
    }

    if (this.mode === 'tower') {
      const ascent = Math.max(
        0,
        -(hero.vy ?? 0)
      );

      this.targetY -= clamp(
        ascent * 0.061,
        0,
        39
      );
    }

    if (
      shot?.sceneId === 'collapse' ||
      shot?.id === 'collapse'
    ) {
      this.targetX -= Math.min(
        43,
        v.width * 0.071 / this.targetScale
      );
    }

    return this;
  }

  frameTitle(game, shot = this.shot, dt = STEP) {
    const hero = heroOf(game);

    if (!hero) return this;

    const v = this.viewport;

    const time = shot?.localTime ??
      shot?.time ??
      this.time;

    const victory = this.mode === 'victory';

    const scale = this._nominalScale(hero);

    const driftX = Math.sin(
      time * 0.577
    ) * (victory ? 1.9 : 3.1);

    const driftY = Math.sin(
      time * 0.471 + 0.91
    ) * (victory ? 1.3 : 2.1);

    this.lookAhead = 0;

    this._setAnchorTarget(
      hero.x + driftX,
      hero.y + driftY,
      scale,
      this.anchorX,
      this.anchorY
    );

    const maximumHeroWidth = v.width * (
      v.portrait ? 0.837 : 0.461
    );

    const estimatedWidth = visualHeight(hero) * 0.851;

    const widthScale = maximumHeroWidth /
      Math.max(1, estimatedWidth);

    if (this.targetScale > widthScale) {
      this._setAnchorTarget(
        hero.x + driftX,
        hero.y + driftY,
        widthScale,
        this.anchorX,
        this.anchorY
      );
    }

    return this;
  }

  frameBoss(game, shot = this.shot, dt = STEP) {
    const hero = heroOf(game);
    const boss = bossOf(game);

    if (!hero) return this;

    if (!boss) {
      return this.frameAction(game, shot, dt);
    }

    const v = this.viewport;
    const c = this.composition;

    const floor = finite(
      boss.floorY ??
      ARENA_LAYOUT.floorY ??
      boss.groundY,
      hero.y
    );

    const bossX = finite(
      boss.x,
      hero.x + 391
    );

    const bossWidth = clamp(
      finite(
        boss.visualWidth ??
        boss.width ??
        ARENA_LAYOUT.bossWidth,
        447
      ),
      241,
      857
    );

    const bossHeight = clamp(
      finite(
        boss.visualHeight ??
        boss.height ??
        ARENA_LAYOUT.bossHeight,
        427
      ),
      257,
      791
    );

    const height = visualHeight(hero);

    const emergence = saturate(
      boss.emergenceProgress ??
      boss.riseProgress ??
      (
        boss.state === 'hidden' ? 0 : 1
      )
    );

    const revealHeight = bossHeight *
      lerp(
        0.791,
        1,
        smootherstep(0, 0.93, emergence)
      );

    const bossTop = Math.min(
      floor - revealHeight,
      Number.isFinite(boss.eyeY)
        ? boss.eyeY - 97
        : floor - revealHeight
    );

    const minX = Math.min(
      hero.x - 83,
      bossX - bossWidth * 0.541
    );

    const maxX = Math.max(
      hero.x + 103,
      bossX + bossWidth * 0.541
    );

    const minY = Math.min(
      hero.y - height - 43,
      bossTop - 39
    );

    const maxY = Math.max(
      floor + 51,
      hero.y + 49
    );

    const horizontalMargin = lerp(
      0.053,
      0.027,
      c.portraitBlend
    );

    const fit = fitWorldBounds(
      {
        left: minX,
        right: maxX,
        top: minY,
        bottom: maxY
      },
      v,
      {
        paddingLeft: v.width * horizontalMargin,
        paddingRight: v.width * horizontalMargin,

        paddingTop: v.height * 0.109,

        paddingBottom: v.height *
          lerp(0.091, 0.171, c.portraitBlend)
      }
    );

    const nominal = v.height *
      this._heightRatio *
      this._zoom /
      height;

    const scale = Math.max(
      0.0001,
      Math.min(
        nominal,
        fit.scale * (
          1 + c.portraitBlend * 0.031
        )
      )
    );

    const anchorCenterX = hero.x +
      (0.5 - this.anchorX) *
      v.width / scale;

    const anchorCenterY = floor +
      (0.5 - this.anchorY) *
      v.height / scale;

    const halfWidth = v.width * 0.5 / scale;
    const halfHeight = v.height * 0.5 / scale;

    const rightLimit = minX +
      halfWidth -
      v.width * horizontalMargin / scale;

    const leftLimit = maxX -
      halfWidth +
      v.width * horizontalMargin / scale;

    const upperLimit = maxY -
      halfHeight +
      v.height * 0.071 / scale;

    const lowerLimit = minY +
      halfHeight -
      v.height * 0.097 / scale;

    this.targetX = leftLimit <= rightLimit
      ? clamp(
        lerp(anchorCenterX, fit.x, 0.49),
        leftLimit,
        rightLimit
      )
      : fit.x;

    this.targetY = upperLimit <= lowerLimit
      ? clamp(
        anchorCenterY,
        upperLimit,
        lowerLimit
      )
      : fit.y;

    this.targetScale = scale;

    this.lookAhead = 0;

    const jumpOffset = Math.min(
      29,
      Math.max(0, floor - hero.y) * 0.139
    );

    this.targetY -= jumpOffset;

    return this;
  }

  _keepHeroVisible(game) {
    const hero = heroOf(game);

    if (!hero) return;

    const v = this.viewport;

    const scale = Math.max(
      0.0001,
      this.scale
    );

    const safe = this.composition.safeRect;

    const height = visualHeight(hero);

    const leftExtent = height * 0.317;
    const rightExtent = height * 0.473;

    const screenX = (hero.x - this.x) *
      scale + v.width * 0.5;

    const screenY = (hero.y - this.y) *
      scale + v.height * 0.5;

    const left = screenX -
      (
        hero.facing < 0
          ? rightExtent
          : leftExtent
      ) * scale;

    const right = screenX +
      (
        hero.facing < 0
          ? leftExtent
          : rightExtent
      ) * scale;

    const top = screenY - height * scale;
    const bottom = screenY + 7 * scale;

    const minimumX = Math.min(
      safe.left,
      v.width * 0.031
    );

    const maximumX = Math.max(
      safe.right,
      v.width * 0.969
    );

    const minimumY = this.mode === 'title'
      ? v.height * 0.111
      : v.height * 0.081;

    const maximumY = v.height * 0.937;

    if (left < minimumX) {
      this.x -= (minimumX - left) / scale;
    } else if (right > maximumX) {
      this.x += (right - maximumX) / scale;
    }

    if (top < minimumY) {
      this.y -= (minimumY - top) / scale;
    } else if (bottom > maximumY) {
      this.y += (bottom - maximumY) / scale;
    }
  }

  applyImpulse(impulse = 0) {
    const options = typeof impulse === 'number'
      ? { intensity: impulse }
      : impulse ?? {};

    const magnitude = clamp(
      finite(
        options.intensity ??
        options.strength ??
        options.amount,
        0.31
      ),
      0,
      2
    );

    const radius = options.radius ?? 0;

    const weighted = magnitude *
      clamp(
        radius > 0 ? radius / 137 : 1,
        0.39,
        1.71
      );

    this._trauma = clamp(
      this._trauma + weighted * 0.47,
      0,
      1
    );

    this._impulseX = clamp(
      this._impulseX +
      finite(
        options.dx ??
        options.direction?.x,
        0
      ) * weighted * 3.71,
      -17,
      17
    );

    this._impulseY = clamp(
      this._impulseY +
      finite(
        options.dy ??
        options.direction?.y,
        -0.43
      ) * weighted * 4.71,
      -17,
      17
    );

    this._shakeSerial++;

    return this;
  }

  _updateShake(dt) {
    this._shakePhase += dt;

    this._trauma = Math.max(
      0,
      this._trauma - dt * 1.97
    );

    this._impulseX = damp(
      this._impulseX,
      0,
      13.7,
      dt
    );

    this._impulseY = damp(
      this._impulseY,
      0,
      13.7,
      dt
    );

    const scale = clamp(
      this.viewport.minDimension / 791,
      0.39,
      1.71
    );

    const strength = this._trauma *
      this._trauma *
      (this.shot?.shakeScale ?? 1);

    const amplitude = Math.min(
      this.viewport.minDimension * 0.011,
      9.1 * scale
    );

    const nx = noise1(
      this._shakePhase * 29.1,
      CAMERA_SEED
    );

    const ny = noise1(
      this._shakePhase * 33.7,
      CAMERA_SEED ^ 0x3791
    );

    this.shakeX = nx * amplitude * strength +
      this._impulseX * scale;

    this.shakeY = ny * amplitude *
      strength * 0.79 +
      this._impulseY * scale;

    if (
      strength < 0.0001 &&
      Math.abs(this._impulseX) < 0.001 &&
      Math.abs(this._impulseY) < 0.001
    ) {
      this.shakeX = 0;
      this.shakeY = 0;
    }
  }

  update(game, shot = null, dt = STEP) {
    if (!game || !heroOf(game)) return this;

    if (typeof shot === 'number') {
      dt = shot;
      shot = null;
    }

    dt = clamp(finite(dt, STEP), 0, 0.25);

    this.game = game;

    this.shot = shot ??
      game.director?.getShot?.(0) ??
      { mode: 'action' };

    if (game.camera !== this) {
      game.camera = this;
    }

    if (!this._initialized) {
      return this.cutTo(this.shot, game);
    }

    if (game.paused || !(dt > 0)) {
      return this;
    }

    const hero = heroOf(game);

    const teleport =
      Math.abs(hero.x - this.x) >
        Math.max(1200, this.worldWidth * 1.71) ||
      Math.abs(hero.y - this.y) >
        Math.max(1100, this.worldHeight * 1.91);

    const sceneChange = this.shot.cut &&
      this.shot.sceneId !== this._sceneId;

    if (teleport || sceneChange) {
      return this.cutTo(this.shot, game);
    }

    this._previous = copyState(this);

    this.prevX = this.x;
    this.prevY = this.y;
    this.prevScale = this.scale;

    this.time += dt;
    this.tick++;

    this._cut = false;

    this._configure(game, this.shot);
    this._updateGround(hero, dt);

    switch (this.mode) {
      case 'title':
      case 'victory':
        this.frameTitle(game, this.shot, dt);
        break;

      case 'boss':
        this.frameBoss(game, this.shot, dt);
        break;

      default:
        this.frameAction(game, this.shot, dt);
        break;
    }

    const c = this.composition;

    const oldX = this.x;
    const oldY = this.y;

    this.scale = damp(
      this.scale,
      this.targetScale,
      c.zoomRate,
      dt
    );

    const horizontalError = Math.abs(
      this.targetX - this.x
    );

    const verticalError = Math.abs(
      this.targetY - this.y
    );

    const horizontalRate = c.horizontalRate +
      smoothstep(
        this.worldWidth * 0.119,
        this.worldWidth * 0.391,
        horizontalError
      ) * 11;

    const verticalRate = c.verticalRate +
      smoothstep(
        this.worldHeight * 0.147,
        this.worldHeight * 0.331,
        verticalError
      ) * 9;

    this.x = damp(
      this.x,
      this.targetX,
      horizontalRate,
      dt
    );

    this.y = damp(
      this.y,
      this.targetY,
      verticalRate,
      dt
    );

    this.horizonRatio = damp(
      this.horizonRatio,
      this.targetHorizon,
      5.1,
      dt
    );

    this._keepHeroVisible(game);

    this.vx = (this.x - oldX) /
      Math.max(0.0001, dt);

    this.vy = (this.y - oldY) /
      Math.max(0.0001, dt);

    this._updateShake(dt);

    this._zoneId = game.zoneId;
    this._sceneId = this.shot.sceneId ??
      this.shot.id;

    return this;
  }

  cutTo(shot = {}, game = this.game) {
    if (!game || !heroOf(game)) return this;

    this.game = game;
    game.camera = this;

    this.shot = shot ?? {};

    this._cut = true;

    this._configure(game, this.shot);

    const hero = heroOf(game);

    this._lastGroundY = finite(
      hero.groundY,
      hero.y
    );

    this._supportY = hero.grounded
      ? hero.y
      : this._lastGroundY;

    this.groundY = this._supportY;

    this.lookAhead = 0;

    this._trauma = 0;

    this._impulseX = 0;
    this._impulseY = 0;

    this.shakeX = 0;
    this.shakeY = 0;

    switch (this.mode) {
      case 'title':
      case 'victory':
        this.frameTitle(game, this.shot, STEP);
        break;

      case 'boss':
        this.frameBoss(game, this.shot, STEP);
        break;

      default:
        this.frameAction(game, this.shot, STEP);
        break;
    }

    this.x = this.targetX;
    this.y = this.targetY;

    this.scale = this.targetScale;

    this.horizonRatio = this.targetHorizon;

    this._keepHeroVisible(game);

    this.prevX = this.x;
    this.prevY = this.y;
    this.prevScale = this.scale;

    this.vx = 0;
    this.vy = 0;

    this._previous = copyState(this);

    this._zoneId = game.zoneId;
    this._sceneId = this.shot.sceneId ??
      this.shot.id;

    this.parallaxOriginX = game.zone?.startX ??
      game.zone?.left ??
      game.zone?.bounds?.left ??
      0;

    this.parallaxOriginY = game.zone?.groundY ??
      WORLD.groundY ??
      0;

    this._initialized = true;
    this._cut = false;

    return this;
  }

  sample(alpha = 1) {
    const t = saturate(alpha);
    const previous = this._previous ?? this;

    const v = this.viewport;

    const x = lerp(previous.x, this.x, t);
    const y = lerp(previous.y, this.y, t);

    const scale = Math.max(
      0.0001,
      lerp(previous.scale, this.scale, t)
    );

    const worldWidth = v.width / scale;
    const worldHeight = v.height / scale;

    const horizonRatio = lerp(
      previous.horizonRatio,
      this.horizonRatio,
      t
    );

    const shakeX = lerp(
      previous.shakeX,
      this.shakeX,
      t
    );

    const shakeY = lerp(
      previous.shakeY,
      this.shakeY,
      t
    );

    const bounds = {
      left: x - worldWidth * 0.5,
      right: x + worldWidth * 0.5,

      top: y - worldHeight * 0.5,
      bottom: y + worldHeight * 0.5,

      x: x - worldWidth * 0.5,
      y: y - worldHeight * 0.5,

      width: worldWidth,
      height: worldHeight
    };

    const result = {
      x,
      y,

      centerX: x,
      centerY: y,

      prevX: previous.x,
      prevY: previous.y,

      vx: this.vx,
      vy: this.vy,

      scale,
      zoom: scale,

      viewport: v,

      width: v.width,
      height: v.height,

      screenWidth: v.width,
      screenHeight: v.height,

      worldWidth,
      worldHeight,

      aspect: v.aspect,

      left: bounds.left,
      right: bounds.right,
      top: bounds.top,
      bottom: bounds.bottom,

      bounds,

      horizon: v.height * horizonRatio,
      horizonY: v.height * horizonRatio,
      horizonRatio,

      groundY: lerp(
        previous.groundY,
        this.groundY,
        t
      ),

      shakeX,
      shakeY,

      rotation: 0,

      mode: this.mode,

      anchorX: this.anchorX,
      anchorY: this.anchorY,

      lookAhead: lerp(
        previous.lookAhead,
        this.lookAhead,
        t
      ),

      parallaxOriginX: this.parallaxOriginX,
      parallaxOriginY: this.parallaxOriginY,

      time: this.time,
      tick: this.tick,

      alpha: t,

      composition: this.composition,

      zoneId: this._zoneId,

      interpolated: true
    };

    result.transform = getCameraTransform(result);

    result.offsetX = result.transform.e;
    result.offsetY = result.transform.f;

    result.screenGroundY = result.groundY *
      scale + result.offsetY;

    result.worldToScreen = (px, py, depth = 1) =>
      projectWorldPoint(
        result,
        typeof px === 'object'
          ? px
          : { x: px, y: py, depth }
      );

    result.screenToWorld = (px, py) => ({
      x: (px - result.offsetX) / scale,
      y: (py - result.offsetY) / scale
    });

    result.getVisibleBounds = (margin = 0) => ({
      left: bounds.left - margin,
      right: bounds.right + margin,

      top: bounds.top - margin,
      bottom: bounds.bottom + margin,

      x: bounds.left - margin,
      y: bounds.top - margin,

      width: worldWidth + margin * 2,
      height: worldHeight + margin * 2
    });

    result.getHorizon = () => result.horizonY;

    return result;
  }

  worldToScreen(x, y, depth = 1) {
    const point = typeof x === 'object'
      ? {
        ...x,
        depth: x.depth ?? depth
      }
      : { x, y, depth };

    return projectWorldPoint(this, point);
  }

  screenToWorld(x, y) {
    if (typeof x === 'object') {
      y = x.y;
      x = x.x;
    }

    const tr = getCameraTransform(this);

    return {
      x: (x - tr.e) / tr.scale,
      y: (y - tr.f) / tr.scale
    };
  }

  getVisibleBounds(margin = 0) {
    const padding = typeof margin === 'number'
      ? {
        left: margin,
        right: margin,
        top: margin,
        bottom: margin
      }
      : {
        left: margin?.left ?? margin?.x ?? 0,
        right: margin?.right ?? margin?.x ?? 0,
        top: margin?.top ?? margin?.y ?? 0,
        bottom: margin?.bottom ?? margin?.y ?? 0
      };

    const left = this.left - padding.left;
    const right = this.right + padding.right;

    const top = this.top - padding.top;
    const bottom = this.bottom + padding.bottom;

    return {
      x: left,
      y: top,

      left,
      right,
      top,
      bottom,

      width: right - left,
      height: bottom - top,

      centerX: (left + right) * 0.5,
      centerY: (top + bottom) * 0.5
    };
  }

  getSafeRect() {
    const rect = this.composition.safeRect;

    const topLeft = this.screenToWorld(
      rect.left,
      rect.top
    );

    const bottomRight = this.screenToWorld(
      rect.right,
      rect.bottom
    );

    return {
      ...rect,

      world: {
        left: topLeft.x,
        top: topLeft.y,

        right: bottomRight.x,
        bottom: bottomRight.y,

        width: bottomRight.x - topLeft.x,
        height: bottomRight.y - topLeft.y
      }
    };
  }

  getHorizon() {
    return this.horizonY;
  }
}