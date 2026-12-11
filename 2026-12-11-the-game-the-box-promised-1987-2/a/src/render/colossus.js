import {
  TAU,
  HALF_PI,
  clamp,
  saturate,
  lerp,
  smoothstep,
  smootherstep,
  wrap,
  lerpAngle,
  hash32,
  createRng
} from '../core/math.js';

import {
  BOSS,
  RENDER
} from '../data/tuning.js';

import {
  BOSS_PHASES,
  BOSS_COMPONENTS
} from '../data/waves.js';

import {
  ARENA_LAYOUT
} from '../data/zones.js';

import {
  SurfaceCache
} from './surface.js';

import {
  linear,
  radial,
  ellipsePath,
  polygonPath,
  bezierPath,
  roundedPath,
  paintPath,
  rim,
  glow,
  softShadow,
  luminousLine
} from './materials.js';

import {
  MACHINE_FINISHES,
  MACHINE_ART,
  drawMechanicalJoint,
  drawOpticalLens
} from './machines.js';

const PREFIX = 'colossus:';

const {
  alphaColor,
  colorMix,
  stroke,
  line,
  fill,
  wash,
  plate,
  metalBand,
  stud,
  pipe,
  bellows,
  vent,
  arc,
  artwork,
  localLight,
  transformSegment
} = MACHINE_ART;

const F = MACHINE_FINISHES;

// The Regent is a mobile municipal foundry. Its silhouette is built
// around three shapes: the stepped cooling crown, two furnace bells,
// and the large circular aperture of its exposed central crucible.
//
// All illustration coordinates are relative to the bottom center of the
// machine. The observatory floor is a separate, stationary world anchor.

const DESIGN = Object.freeze({
  width: 536,
  height: 418,
  halfWidth: 268,
  eyeX: 0,
  eyeY: -273,
  eyeRadius: 34,
  heartX: 0,
  heartY: -146,
  heartRadius: 43,
  crownX: 0,
  crownY: -352,
  furnaceX: 181,
  furnaceY: -231,
  assemblyX: 164,
  assemblyY: -240,
  footY: 0
});

const CERAMIC = Object.freeze([
  '#261a3d',
  '#4e3864',
  '#806b94',
  '#ad9cb6',
  '#d8cdd1',
  '#f1e6d4',
  '#fff8d9'
]);

const CROWN_GOLD = Object.freeze([
  '#30132c',
  '#60272a',
  '#984724',
  '#c57426',
  '#eca73b',
  '#ffd679',
  '#fff2ae'
]);

const AMETHYST = Object.freeze([
  '#0d0a28',
  '#21123d',
  '#3d205f',
  '#623584',
  '#8f55ac',
  '#bd88d4',
  '#edc9f1'
]);

const CORE_COLORS = Object.freeze([
  '#480e32',
  '#8c1931',
  '#cf3522',
  '#fb671f',
  '#ffab29',
  '#ffe06a',
  '#fff9c0'
]);

const DEFAULT_COMPONENTS = Object.freeze([
  {
    id: 'crown',
    role: 'crown',
    x: 0,
    y: -352,
    width: 185,
    height: 100
  },
  {
    id: 'leftFurnace',
    role: 'furnace',
    side: -1,
    x: -181,
    y: -231,
    width: 97,
    height: 119
  },
  {
    id: 'rightFurnace',
    role: 'furnace',
    side: 1,
    x: 181,
    y: -231,
    width: 97,
    height: 119
  },
  {
    id: 'eye',
    role: 'eye',
    x: 0,
    y: -273,
    width: 76,
    height: 76
  },
  {
    id: 'heart',
    role: 'heart',
    x: 0,
    y: -146,
    width: 91,
    height: 91
  }
]);

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function timeOf(frame) {
  return frame?.time ??
    frame?.state?.time ??
    frame?.seconds ??
    0;
}

function qualityOf(frame) {
  return clamp(
    Math.round(
      frame?.quality?.level ??
      frame?.quality ??
      RENDER.defaultQuality ??
      3
    ),
    0,
    3
  );
}

function asList(value) {
  if (!value) return [];

  if (Array.isArray(value)) return value;

  if (value instanceof Map) {
    return Array.from(value.entries(), ([id, item]) => ({
      id,
      ...item
    }));
  }

  if (typeof value === 'object') {
    return Object.entries(value)
      .filter(([, component]) =>
        component && typeof component === 'object'
      )
      .map(([id, component]) => ({ id, ...component }));
  }

  return [];
}

function normalizedName(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function componentRole(component) {
  const name = normalizedName([
    component?.role,
    component?.kind,
    component?.type,
    component?.id,
    component?.name
  ].filter(Boolean).join(' '));

  if (
    name.includes('heart') ||
    name.includes('core') ||
    name.includes('crucible') ||
    name.includes('reactor')
  ) return 'heart';

  if (
    name.includes('eye') ||
    name.includes('optic') ||
    name.includes('lens') ||
    name.includes('oculus')
  ) return 'eye';

  if (
    name.includes('crown') ||
    name.includes('cooling') ||
    name.includes('chimney')
  ) return 'crown';

  if (
    name.includes('furnace') ||
    name.includes('shoulder') ||
    name.includes('arm') ||
    name.includes('bell') ||
    name.includes('emitter') ||
    name.includes('wing') ||
    name.includes('left') ||
    name.includes('right')
  ) return 'furnace';

  if (
    name.includes('mantle') ||
    name.includes('armor') ||
    name.includes('shell')
  ) return 'mantle';

  if (
    name.includes('column') ||
    name.includes('piston') ||
    name.includes('leg')
  ) return 'column';

  return name || 'panel';
}

function componentSide(component) {
  const name = normalizedName(
    `${component?.id ?? ''}${component?.side ?? ''}${component?.name ?? ''}`
  );

  if (component?.side === -1 || name.includes('left')) return -1;
  if (component?.side === 1 || name.includes('right')) return 1;

  const x = component?.offsetX ??
    component?.offset?.x ??
    component?.localX ??
    0;

  return Math.sign(x);
}

function componentDamage(component) {
  if (!component) return 0;

  if (component.destroyed || component.detached || component.broken) return 1;

  const hp = component.health ?? component.hp;
  const maximum = component.maxHealth ?? component.maxHp;

  return saturate(
    component.damageRatio ??
    (Number.isFinite(hp) && maximum > 0 ? 1 - hp / maximum : 0)
  );
}

function componentFlash(component) {
  const value = component?.hitFlash ??
    component?.damageFlash ??
    component?.flash ??
    0;

  return saturate(value > 0 && value <= 0.18 ? value / 0.13 : value);
}

function isDetached(component) {
  return Boolean(
    component?.detached ||
    component?.removed ||
    component?.visible === false ||
    component?.state === 'detached'
  );
}

function phaseIndex(boss) {
  if (Number.isFinite(boss?.phaseIndex)) return boss.phaseIndex;

  if (Number.isFinite(boss?.phase)) return boss.phase;

  if (Number.isFinite(boss?.phase?.index)) return boss.phase.index;

  const id = boss?.phase?.id ?? boss?.phase;
  const phases = asList(BOSS_PHASES);

  return Math.max(0, phases.findIndex(phase => phase.id === id));
}

function bossState(boss) {
  const state = boss?.state ??
    boss?.animation?.state ??
    boss?.status ??
    'active';

  return typeof state === 'string'
    ? state
    : state?.name ?? 'active';
}

function readPosition(boss, alpha) {
  const transform = boss?.transform ?? boss?.position ?? boss ?? {};

  const x = transform.x ??
    boss?.x ??
    ARENA_LAYOUT?.bossX ??
    ARENA_LAYOUT?.boss?.x ??
    0;

  const y = transform.y ??
    boss?.y ??
    ARENA_LAYOUT?.groundY ??
    ARENA_LAYOUT?.boss?.y ??
    0;

  return {
    x: lerp(
      transform.prevX ??
      transform.previousX ??
      transform.previous?.x ??
      boss?.prevX ??
      x,
      x,
      alpha
    ),

    y: lerp(
      transform.prevY ??
      transform.previousY ??
      transform.previous?.y ??
      boss?.prevY ??
      y,
      y,
      alpha
    )
  };
}

function getProgress(boss, current, previous, alpha, fallback) {
  const value = boss?.[current];

  if (!Number.isFinite(value)) return fallback;

  return lerp(
    Number.isFinite(boss?.[previous]) ? boss[previous] : value,
    value,
    alpha
  );
}

function readExposure(boss, state, alpha) {
  const explicit = boss?.emergenceProgress ??
    boss?.riseProgress ??
    boss?.emergence ??
    boss?.rise ??
    boss?.animation?.emergence;

  if (Number.isFinite(explicit)) {
    const previous = boss.prevEmergenceProgress ??
      boss.prevRiseProgress ??
      boss.previousRise ??
      explicit;

    return saturate(lerp(previous, explicit, alpha));
  }

  if (
    state === 'hidden' ||
    state === 'waiting' ||
    state === 'dormant'
  ) return 0;

  if (
    state === 'emerging' ||
    state === 'emergence' ||
    state === 'rising'
  ) {
    const duration = boss?.emergenceDuration ??
      BOSS.emergenceDuration ??
      BOSS.riseDuration ??
      2.42;

    return smootherstep(
      0,
      Math.max(0.001, duration),
      boss?.stateTime ?? boss?.age ?? 0
    );
  }

  return 1;
}

function readCollapse(boss, state, alpha) {
  const value = boss?.collapseProgress ??
    boss?.breakdownProgress ??
    boss?.animation?.collapse;

  if (Number.isFinite(value)) {
    return saturate(lerp(
      boss?.prevCollapseProgress ?? value,
      value,
      alpha
    ));
  }

  if (
    state === 'destroyed' ||
    state === 'dead' ||
    state === 'defeated'
  ) return 1;

  if (
    state === 'collapse' ||
    state === 'collapsing' ||
    state === 'breakdown' ||
    state === 'dying'
  ) {
    return saturate(
      (boss?.collapseTime ?? boss?.stateTime ?? 0) /
      Math.max(
        0.01,
        boss?.collapseDuration ?? BOSS.collapseDuration ?? 2.16
      )
    );
  }

  return 0;
}

function readCharge(boss) {
  const pattern = boss?.pattern ?? boss?.attack ?? {};

  const explicit = boss?.charge ??
    boss?.chargeProgress ??
    pattern?.charge ??
    pattern?.chargeProgress ??
    boss?.telegraphProgress;

  if (Number.isFinite(explicit)) return saturate(explicit);

  const name = normalizedName(pattern?.state ?? boss?.state);

  if (
    name.includes('charge') ||
    name.includes('telegraph') ||
    name.includes('windup')
  ) {
    return saturate(
      (pattern?.time ?? boss?.stateTime ?? 0) /
      Math.max(0.001, pattern?.telegraph ?? 0.73)
    );
  }

  return 0;
}

function lookupComponents(boss) {
  const authored = asList(BOSS_COMPONENTS);
  const live = asList(boss?.components ?? boss?.parts);
  const source = live.length ? live : authored;

  const result = [];

  for (const item of source) {
    const id = item.id ?? item.componentId ?? item.name;
    const base = authored.find(entry => entry.id === id) ?? {};

    const component = {
      ...base,
      ...item,
      id
    };

    component.role = componentRole(component);
    component.side = componentSide(component);
    component.damage = componentDamage(component);
    component.flash = componentFlash(component);

    result.push(component);
  }

  for (const fallback of DEFAULT_COMPONENTS) {
    const exists = result.some(component =>
      component.role === fallback.role &&
      (
        fallback.role !== 'furnace' ||
        component.side === fallback.side
      )
    );

    if (!exists) {
      result.push({
        ...fallback,
        defaultGeometry: true,
        damage: 0,
        flash: 0
      });
    }
  }

  return result;
}

function findComponent(components, role, side = 0) {
  return components.find(component =>
    component.role === role &&
    (side === 0 || component.side === side)
  );
}

function componentCenter(component, pose, fallbackX, fallbackY) {
  if (!component || component.defaultGeometry) {
    return { x: fallbackX, y: fallbackY };
  }

  const explicitWorld = component.worldPosition ??
    component.worldCenter ??
    component.targetPosition;

  const bounds = component.worldBounds ??
    component.collider?.worldBounds;

  let worldX = component.worldX ?? explicitWorld?.x;
  let worldY = component.worldY ?? explicitWorld?.y;

  if (bounds) {
    worldX ??= bounds.centerX ??
      (Number.isFinite(bounds.left) && Number.isFinite(bounds.right)
        ? (bounds.left + bounds.right) * 0.5
        : undefined);

    worldY ??= bounds.centerY ??
      (Number.isFinite(bounds.top) && Number.isFinite(bounds.bottom)
        ? (bounds.top + bounds.bottom) * 0.5
        : undefined);
  }

  if (component.worldSpace || component.space === 'world') {
    worldX ??= component.x;
    worldY ??= component.y;
  }

  if (Number.isFinite(worldX) && Number.isFinite(worldY)) {
    const dx = (worldX - pose.bodyX) / pose.scale;
    const dy = (worldY - pose.bodyY) / pose.scale;

    const c = Math.cos(-pose.rotation);
    const s = Math.sin(-pose.rotation);

    return {
      x: dx * c - dy * s,
      y: dx * s + dy * c
    };
  }

  const designX = component.artX ?? component.designX;
  const designY = component.artY ?? component.designY;

  if (Number.isFinite(designX) && Number.isFinite(designY)) {
    return { x: designX, y: designY };
  }

  const offsetX = component.localX ??
    component.offsetX ??
    component.offset?.x;

  const offsetY = component.localY ??
    component.offsetY ??
    component.offset?.y;

  if (
    Number.isFinite(offsetX) &&
    Number.isFinite(offsetY) &&
    !component.ignoreVisualOffset
  ) {
    let x = offsetX / pose.scale;
    let y = offsetY / pose.scale;

    if (component.anchor === 'center' || pose.componentAnchor === 'center') {
      y -= DESIGN.height * 0.5;
    }

    if (component.space === 'design') {
      x = offsetX;
      y = offsetY;
    }

    if (
      Math.abs(x - fallbackX) < 115 &&
      Math.abs(y - fallbackY) < 112
    ) {
      return { x, y };
    }
  }

  return { x: fallbackX, y: fallbackY };
}

function toWorld(pose, x, y) {
  const c = Math.cos(pose.rotation);
  const s = Math.sin(pose.rotation);

  return {
    x: pose.bodyX + (x * c - y * s) * pose.scale,
    y: pose.bodyY + (x * s + y * c) * pose.scale
  };
}

function makeAssembly(pose, side, component) {
  const phase = pose.time * 1.68 + (side > 0 ? 0.79 : 3.21);

  const extension = smoothstep(0.28, 0.94, pose.rise);
  const localDamage = componentDamage(component);

  const destroyed = component?.destroyed ??
    component?.broken ??
    localDamage >= 1;

  const fallStart = side < 0 ? 0.17 : 0.31;
  const drop = smoothstep(fallStart, fallStart + 0.41, pose.collapse);

  const center = componentCenter(
    component,
    pose,
    side * DESIGN.furnaceX,
    DESIGN.furnaceY
  );

  const offsetX = component?.animation?.offsetX ??
    component?.visualOffsetX ??
    0;

  const offsetY = component?.animation?.offsetY ??
    component?.visualOffsetY ??
    0;

  const x = center.x +
    side * (
      -36 * (1 - extension) +
      Math.sin(phase) * 3.1 +
      drop * 25
    ) + offsetX;

  const y = center.y +
    Math.cos(phase * 0.83) * 4.1 +
    (1 - extension) * 34 +
    drop * drop * 87 +
    offsetY;

  return {
    id: component?.id ?? (side < 0 ? 'leftFurnace' : 'rightFurnace'),
    side,
    component,
    x,
    y,
    extension,
    rotation: side * (
      (1 - extension) * 0.37 +
      Math.sin(phase) * 0.045 +
      pose.charge * 0.11 +
      drop * 0.61
    ),
    piston: 0.5 + 0.5 * Math.sin(phase * 1.71),
    ventOpen: saturate(
      component?.openness ??
      0.24 + pose.charge * 0.55 + pose.phase * 0.11
    ),
    spin: phase * side * 0.94,
    damage: localDamage,
    flash: componentFlash(component),
    destroyed,
    detached: isDetached(component) || drop >= 0.99,
    drop,
    heat: destroyed
      ? 0.14
      : saturate(0.51 + pose.charge * 0.41 +
        Math.sin(phase * 3.6) * 0.09),
    origin: toWorld(pose, x, y)
  };
}

export function solveColossusPose(boss = {}, time = 0, alpha = 1) {
  alpha = saturate(alpha);

  const state = bossState(boss);
  const position = readPosition(boss, alpha);
  const seed = boss.seed ?? 0x1a981;

  const phase = phaseIndex(boss);
  const rise = readExposure(boss, state, alpha);
  const collapse = readCollapse(boss, state, alpha);
  const charge = readCharge(boss);

  const naturalWidth = boss.visualWidth ??
    boss.renderWidth ??
    BOSS.visualWidth ??
    BOSS.width;

  const naturalHeight = boss.visualHeight ??
    boss.renderHeight ??
    BOSS.visualHeight ??
    BOSS.height;

  const scale = Math.max(
    0.01,
    boss.visualScale ??
    (
      Number.isFinite(naturalHeight) && naturalHeight > 0
        ? naturalHeight / DESIGN.height
        : Number.isFinite(naturalWidth) && naturalWidth > 0
          ? naturalWidth / DESIGN.width
          : 1
    )
  );

  const baseX = boss.baseX ?? boss.origin?.x ?? position.x;

  const baseY = boss.baseY ??
    boss.floorY ??
    boss.arena?.groundY ??
    boss.origin?.y ??
    position.y;

  const anchor = boss.anchor ??
    boss.visualAnchor ??
    'base';

  const anchorCorrection = anchor === 'center'
    ? DESIGN.height * scale * 0.5
    : 0;

  const hp = boss.health ?? boss.hp;
  const maxHp = boss.maxHealth ?? boss.maxHp ??
    BOSS.health ?? BOSS.hp;

  const damage = saturate(
    boss.damageRatio ??
    (Number.isFinite(hp) && maxHp > 0 ? 1 - hp / maxHp : 0)
  );

  const hitFlash = boss.hitFlash ?? boss.damageFlash ?? 0;

  const flash = saturate(
    hitFlash > 0 && hitFlash < 0.19 ? hitFlash / 0.14 : hitFlash
  );

  const breathing = Math.sin(time * 1.42 + 0.61);
  const descending = smootherstep(0.44, 1, collapse);

  const motion = boss.motion ?? boss.animation?.motion ?? {};

  const hasAnimatedPosition = Boolean(
    boss.positionIncludesMotion ||
    boss.positionIncludesRise ||
    boss.riseApplied ||
    boss.visualPosition
  );

  const riseOffset = hasAnimatedPosition
    ? 0
    : (1 - rise) * (DESIGN.height + 17) * scale;

  const horizontalSway = finite(
    motion.x ?? boss.swayX,
    Math.sin(time * 0.81 + 0.39) * 3.9 * rise
  );

  const verticalSway = finite(
    motion.y ?? boss.swayY,
    breathing * 2.6 * rise
  );

  const tremor = collapse > 0
    ? Math.sin(time * 38.3) * Math.sin(collapse * Math.PI) * 3.4
    : 0;

  const bodyX = boss.visualPosition?.x ??
    position.x + (
      horizontalSway * (1 - descending) +
      tremor +
      descending * 14
    ) * scale;

  const bodyY = boss.visualPosition?.y ??
    position.y +
    anchorCorrection +
    riseOffset +
    (
      verticalSway +
      descending * 212 +
      Math.sin(time * 31) * collapse * 2.8
    ) * scale;

  const rotation = finite(
    boss.visualRotation ?? motion.rotation,
    Math.sin(time * 0.69 + 0.3) * 0.008 +
      collapse * collapse * 0.16
  );

  const components = lookupComponents(boss);

  const heartComponent = findComponent(components, 'heart');
  const eyeComponent = findComponent(components, 'eye');
  const crownComponent = findComponent(components, 'crown');

  const exposureValue = boss.heartExposure ??
    boss.coreExposure ??
    heartComponent?.exposure ??
    boss.heartOpen;

  const heartOpen = saturate(
    Number.isFinite(exposureValue)
      ? exposureValue
      : boss.heartExposed ||
        boss.coreExposed ||
        heartComponent?.exposed ||
        (boss.exposureTimer ?? 0) > 0
        ? 1
        : 0.085 + phase * 0.075
  );

  const pulse = 0.5 + 0.5 * Math.sin(
    time * (4.2 + phase * 0.8) + 0.12
  );

  const eyeAim = boss.eyeAim ??
    boss.aimDirection ??
    boss.targetDirection ??
    {};

  const eyeAngle = boss.eyeAngle ??
    boss.aimAngle ??
    Math.atan2(eyeAim.y ?? 0.42, eyeAim.x ?? -1);

  const pose = {
    boss,
    seed,
    time,
    alpha,
    state,
    position,
    scale,
    baseX,
    baseY,
    bodyX,
    bodyY,
    x: bodyX,
    y: bodyY,
    width: DESIGN.width * scale,
    height: DESIGN.height * scale,
    floorY: boss.occlusionY ?? boss.domeY ?? baseY + anchorCorrection,
    rotation,
    rise,
    emergence: rise,
    collapse,
    damage,
    flash,
    charge,
    phase,
    pulse,
    breathing,
    descending,
    tremor,
    components,
    componentAnchor: boss.componentAnchor ?? 'base',
    heartComponent,
    eyeComponent,
    crownComponent,
    heartOpen,
    heartIntensity: clamp(
      0.65 + pulse * 0.27 + heartOpen * 0.41 +
        charge * 0.31 + collapse * 0.42,
      0,
      2
    ),
    eyeAngle,
    gazeX: clamp(Math.cos(eyeAngle) * 0.81, -1, 1),
    gazeY: clamp(Math.sin(eyeAngle) * 0.78, -1, 1),
    eyeOpen: saturate(
      boss.eyeOpen ??
      eyeComponent?.openness ??
      smoothstep(0.34, 0.73, rise) *
      (1 - smoothstep(0.67, 0.94, collapse))
    ),
    crownLift: smoothstep(0.14, 0.78, rise),
    mantleOpen: saturate(
      boss.mantleOpen ??
      heartOpen * 0.85 + charge * 0.11
    ),
    spin: boss.coreRotation ??
      time * (0.62 + phase * 0.28),
    visible: boss.visible !== false &&
      boss.removed !== true &&
      !(collapse >= 1 && boss.keepWreck !== true),
    opacity: saturate(boss.opacity ?? 1),
    clipAtFloor: boss.clipAtFloor !== false,
    hatches: boss.hatches ?? null
  };

  pose.eye = componentCenter(
    eyeComponent,
    pose,
    DESIGN.eyeX,
    DESIGN.eyeY
  );

  pose.heart = componentCenter(
    heartComponent,
    pose,
    DESIGN.heartX,
    DESIGN.heartY
  );

  pose.crown = componentCenter(
    crownComponent,
    pose,
    DESIGN.crownX,
    DESIGN.crownY
  );

  pose.eye.world = toWorld(pose, pose.eye.x, pose.eye.y);
  pose.heart.world = toWorld(pose, pose.heart.x, pose.heart.y);

  pose.left = makeAssembly(
    pose,
    -1,
    findComponent(components, 'furnace', -1)
  );

  pose.right = makeAssembly(
    pose,
    1,
    findComponent(components, 'furnace', 1)
  );

  pose.assemblies = [pose.left, pose.right];

  return pose;
}

export function colossusBounds(boss, time = 0, alpha = 1) {
  const pose = boss?.assemblies && boss?.bodyX !== undefined
    ? boss
    : solveColossusPose(boss, time, alpha);

  const points = [];

  for (const x of [-279, 279]) {
    for (const y of [-432, 17]) {
      points.push(toWorld(pose, x, y));
    }
  }

  for (const assembly of pose.assemblies) {
    if (assembly.detached) continue;

    points.push(toWorld(pose, assembly.x - 82, assembly.y - 119));
    points.push(toWorld(pose, assembly.x + 82, assembly.y + 113));
  }

  const left = Math.min(...points.map(p => p.x)) - 10;
  const right = Math.max(...points.map(p => p.x)) + 10;
  const top = Math.min(...points.map(p => p.y)) - 10;

  let bottom = Math.max(...points.map(p => p.y)) + 10;

  if (pose.clipAtFloor) {
    bottom = Math.min(bottom, pose.floorY + 33 * pose.scale);
  }

  const actualTop = Math.min(top, bottom);

  return {
    x: left,
    y: actualTop,
    left,
    right,
    top: actualTop,
    bottom,
    width: right - left,
    height: bottom - actualTop,
    centerX: (left + right) * 0.5,
    centerY: (actualTop + bottom) * 0.5
  };
}

function componentVisualPosition(component, pose) {
  const role = componentRole(component);

  if (role === 'heart') return pose.heart;
  if (role === 'eye') return pose.eye;
  if (role === 'crown') return pose.crown;

  if (role === 'furnace') {
    const assembly = componentSide(component) < 0
      ? pose.left
      : pose.right;

    return { x: assembly.x, y: assembly.y };
  }

  return componentCenter(
    component,
    pose,
    componentSide(component) * 76,
    -186
  );
}

export function getColossusComponentPosition(boss, componentId, time = 0, alpha = 1) {
  const pose = boss?.assemblies
    ? boss
    : solveColossusPose(boss, time, alpha);

  const component = typeof componentId === 'object'
    ? componentId
    : pose.components.find(item => item.id === componentId) ??
      pose.components.find(item =>
        item.role === componentRole({ id: componentId }) &&
        (
          !componentSide({ id: componentId }) ||
          item.side === componentSide({ id: componentId })
        )
      );

  if (!component) return null;

  const local = componentVisualPosition(component, pose);
  const world = toWorld(pose, local.x, local.y);

  return {
    ...world,
    localX: local.x,
    localY: local.y,
    id: component.id,
    role: componentRole(component),
    component
  };
}

export function getColossusComponentBounds(boss, componentId, time = 0, alpha = 1) {
  const pose = boss?.assemblies
    ? boss
    : solveColossusPose(boss, time, alpha);

  const center = getColossusComponentPosition(pose, componentId);

  if (!center) return null;

  const component = center.component;
  const role = center.role;

  const fallback = DEFAULT_COMPONENTS.find(item =>
    item.role === role &&
    (role !== 'furnace' || item.side === componentSide(component))
  );

  const width = component.visualWidth ??
    (fallback?.width ?? 52) * pose.scale;

  const height = component.visualHeight ??
    (fallback?.height ?? 52) * pose.scale;

  return {
    id: center.id,
    x: center.x - width * 0.5,
    y: center.y - height * 0.5,
    left: center.x - width * 0.5,
    right: center.x + width * 0.5,
    top: center.y - height * 0.5,
    bottom: center.y + height * 0.5,
    centerX: center.x,
    centerY: center.y,
    width,
    height
  };
}

export function getColossusComponents(boss, time = 0, alpha = 1) {
  const pose = boss?.assemblies
    ? boss
    : solveColossusPose(boss, time, alpha);

  return pose.components.map(component => ({
    ...component,
    position: getColossusComponentPosition(pose, component),
    bounds: getColossusComponentBounds(pose, component)
  }));
}

const FRAGMENT_LAYOUT = Object.freeze([
  ['spire', 0, -389, 35, 61, 'brass'],
  ['crown', -45, -351, 87, 34, 'brass'],
  ['crown', 45, -351, 87, 34, 'brass'],
  ['crown', 0, -321, 111, 27, 'bronze'],
  ['mantle', -72, -288, 85, 62, 'ivory'],
  ['mantle', 72, -288, 85, 62, 'ivory'],
  ['mantle', -90, -220, 62, 72, 'violet'],
  ['mantle', 90, -220, 62, 72, 'violet'],
  ['bell', -186, -244, 74, 78, 'ivory'],
  ['bell', 186, -244, 74, 78, 'ivory'],
  ['furnace', -187, -214, 47, 47, 'brass'],
  ['furnace', 187, -214, 47, 47, 'brass'],
  ['furnaceFin', -230, -253, 43, 58, 'bronze'],
  ['furnaceFin', 230, -253, 43, 58, 'bronze'],
  ['ring', 0, -273, 69, 69, 'brass'],
  ['eye', 0, -273, 50, 50, 'rose'],
  ['cheek', -53, -234, 48, 51, 'ivory'],
  ['cheek', 53, -234, 48, 51, 'ivory'],
  ['shutter', -34, -151, 39, 63, 'violet'],
  ['shutter', 34, -151, 39, 63, 'violet'],
  ['ring', 0, -146, 96, 96, 'bronze'],
  ['heart', 0, -146, 56, 56, 'rose'],
  ['gear', -109, -152, 35, 35, 'brass'],
  ['gear', 109, -152, 35, 35, 'brass'],
  ['column', -76, -81, 24, 91, 'steel'],
  ['column', 76, -81, 24, 91, 'steel'],
  ['column', -117, -67, 22, 73, 'brass'],
  ['column', 117, -67, 22, 73, 'brass'],
  ['pipe', -141, -170, 50, 57, 'steel'],
  ['pipe', 141, -170, 50, 57, 'steel'],
  ['base', -59, -31, 87, 28, 'ivory'],
  ['base', 59, -31, 87, 28, 'ivory']
]);

export function getColossusPieces(seed = 0x1987, componentId = null) {
  if (typeof seed === 'object') {
    const source = seed;
    seed = source.seed ?? 0x1987;
    componentId ??= source.componentId ?? null;
  }

  const rng = createRng(seed ^ 0xc011055);
  const role = componentId ? componentRole({ id: componentId }) : null;
  const side = componentId ? componentSide({ id: componentId }) : 0;

  return FRAGMENT_LAYOUT.map((item, index) => {
    const [kind, x, y, width, height, material] = item;
    const mass = clamp(width * height / 2400, 0.25, 3.6);

    const owner =
      kind === 'crown' || kind === 'spire' ? 'crown' :
      kind === 'eye' || (kind === 'ring' && y < -200) ? 'eye' :
      kind === 'heart' || kind === 'shutter' || kind === 'ring' ? 'heart' :
      kind === 'bell' || kind === 'furnace' ||
      kind === 'furnaceFin' || kind === 'pipe' ? 'furnace' :
      kind === 'column' || kind === 'base' ? 'column' :
      'mantle';

    return {
      id: `regent-${kind}-${index}`,
      type: 'bossFragment',
      kind,
      part: kind,
      piece: kind,
      sourceType: 'kilnRegent',
      owner,
      index,
      x,
      y,
      offsetX: x,
      offsetY: y,
      offset: { x, y },
      width,
      height,
      radius: Math.max(width, height) * 0.46,
      material,
      color: F[material]?.[4] ?? '#cc9851',
      seed: hash32(seed ^ (index + 1) * 0x2a799),
      mass,
      rotation: rng.range(-0.26, 0.26),
      angularVelocity: rng.range(-5.6, 5.6) / Math.sqrt(mass),
      impulseX: x * 0.93 + rng.range(-83, 83),
      impulseY: rng.range(-346, -107) / Math.sqrt(mass + 0.32),
      lifetime: rng.range(1.18, 2.83),
      bounce: rng.range(0.13, 0.37),
      glow: kind === 'heart' || kind === 'eye' || kind === 'furnace'
    };
  }).filter(part => {
    if (!role) return true;

    return part.owner === role &&
      (side === 0 || Math.sign(part.x) === side);
  });
}

export const getColossusFragments = getColossusPieces;

function colossusLight(frame, pose) {
  const base = frame?.bossLight ??
    frame?.light ??
    frame?.lighting ??
    {};

  const lights = frame?.lights ?? frame?.visible?.lights ?? [];

  let warmth = saturate(
    (base.warmth ?? 0.16) +
    pose.heartOpen * 0.16 +
    pose.collapse * 0.54
  );

  let color = base.color ?? '#ff8533';
  let directionX = base.directionX ?? -0.38;
  let strongest = 0;

  for (const source of lights) {
    if (!source || source.active === false || source.screenSpace) continue;

    const p = source.position ?? source.origin ?? source;

    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;

    const dx = p.x - pose.bodyX;
    const dy = p.y - (pose.bodyY - 186 * pose.scale);
    const distance = Math.hypot(dx, dy);

    const reach = (source.radius ?? 75) * 2.8 + pose.width * 0.35;

    if (distance > reach) continue;

    const power = (1 - smoothstep(0, reach, distance)) *
      (source.intensity ?? 1);

    if (source.warm !== false) warmth += power * 0.29;

    if (power > strongest) {
      strongest = power;
      color = source.color ?? color;
      directionX = dx / Math.max(1, distance);
    }
  }

  return {
    quality: qualityOf(frame),
    time: pose.time,
    warmth: saturate(warmth),
    ambient: base.ambient ?? 1,
    intensity: clamp((base.intensity ?? 1) + pose.charge * 0.12, 0.4, 1.6),
    flash: pose.flash,
    color,
    directionX
  };
}

function beginBody(ctx, pose) {
  ctx.save();

  if (pose.clipAtFloor) {
    ctx.beginPath();

    ctx.rect(
      pose.baseX - pose.width * 1.7,
      pose.floorY - pose.height * 2.15,
      pose.width * 3.4,
      pose.height * 2.15 + 1.2
    );

    ctx.clip();
  }

  ctx.translate(pose.bodyX, pose.bodyY);
  ctx.rotate(pose.rotation);
  ctx.scale(pose.scale, pose.scale);

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.globalAlpha *= pose.opacity;
}

function paintRibbedArc(ctx, x, y, radius, count, start, length, style) {
  const c = Array.isArray(style) ? style : F[style] ?? F.brass;

  for (let i = 0; i < count; i++) {
    const angle = start + length * (i + 0.5) / count;

    ctx.save();

    ctx.translate(x, y);
    ctx.rotate(angle);

    const rib = roundedPath(
      radius - 4.6,
      -1.7,
      9.2,
      3.4,
      0.74
    );

    fill(
      ctx,
      rib,
      linear(ctx, radius - 4.6, 0, radius + 4.6, 0, [
        c[1],
        c[4],
        c[5],
        c[2]
      ]),
      '#170f2d',
      0.53
    );

    ctx.restore();
  }
}

function paintRoundHousing(ctx, radius, style, quality) {
  const r = radius;
  const c = Array.isArray(style) ? style : F[style] ?? F.brass;

  const outer = ellipsePath(0, 0, r, r);

  fill(
    ctx,
    outer,
    linear(ctx, -r * 0.77, -r, r * 0.7, r, [
      [0, c[1]],
      [0.12, c[4]],
      [0.25, c[6]],
      [0.36, c[4]],
      [0.48, c[2]],
      [0.61, c[1]],
      [0.74, c[3]],
      [0.89, c[5]],
      [1, c[1]]
    ]),
    '#0d0c26',
    1.61
  );

  const outerInset = ellipsePath(0, 0, r * 0.91, r * 0.91);

  fill(
    ctx,
    outerInset,
    radial(ctx, -r * 0.17, -r * 0.21, 0, 0, 0, r * 0.94, [
      '#21213e',
      '#12142e',
      '#0a0b24',
      '#392748'
    ]),
    c[2],
    1.13
  );

  arc(ctx, 0, 0, r * 0.965, -2.94, -0.68, c[6], 1.1);
  arc(ctx, 0, 0, r * 0.94, 0.43, 2.21, c[5], 0.79);

  const count = quality >= 2 ? 20 : 12;

  for (let i = 0; i < count; i++) {
    const a = i / count * TAU + 0.16;
    const radius = r * 0.95;

    stud(
      ctx,
      Math.cos(a) * radius,
      Math.sin(a) * radius,
      clamp(r * 0.029, 0.74, 1.91),
      'steel'
    );
  }

  const inner = ellipsePath(0, 0, r * 0.82, r * 0.82);

  metalBand(
    ctx,
    inner,
    [-r * 0.82, -r * 0.82, r * 1.64, r * 1.64],
    'steel'
  );

  fill(
    ctx,
    ellipsePath(0, 0, r * 0.736, r * 0.736),
    '#0c0d25',
    '#4a3d64',
    1.19
  );
}

function paintRearFrame(ctx, quality) {
  const backbone = bezierPath(
    'M-82 -76 L-105 -146 L-114 -241 ' +
    'L-88 -311 L-59 -343 L59 -343 ' +
    'L89 -311 L115 -241 L105 -146 L82 -76 ' +
    'L56 -44 L-56 -44 Z'
  );

  plate(ctx, backbone, [-115, -344, 230, 301], 'midnight', {
    specular: 0.27,
    shade: 0.57,
    rimWidth: 2
  });

  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);

    const buttress = bezierPath(
      'M35 -314 L81 -326 L127 -306 ' +
      'L155 -253 L147 -179 L114 -125 ' +
      'L83 -113 L61 -159 L78 -234 Z'
    );

    plate(ctx, buttress, [34, -327, 123, 215], AMETHYST, {
      specular: 0.32,
      rimWidth: 1.51
    });

    const channel = bezierPath(
      'M75 -308 L113 -291 L135 -251 L127 -194 ' +
      'L98 -151 L85 -159 L110 -209 L113 -253 L94 -280 Z'
    );

    fill(
      ctx,
      channel,
      linear(ctx, 76, -304, 133, -179, [
        '#25153d',
        '#10152e',
        '#37244f'
      ]),
      '#ae7ebd',
      1.04
    );

    for (let i = 0; i < 7; i++) {
      const y = -274 + i * 17;
      const x = 111 + Math.sin(i * 0.61) * 9;

      const brace = roundedPath(x - 11, y, 25, 6.7, 1.57);

      metalBand(ctx, brace, [x - 11, y, 25, 6.7], 'steel');

      stud(ctx, x - 6.2, y + 3.3, 1.02, 'brass');
      stud(ctx, x + 9.2, y + 3.3, 1.02, 'brass');
    }

    pipe(
      ctx,
      'M74 -314 C148 -346 189 -304 187 -261 ' +
        'Q185 -224 158 -204',
      11.3,
      'bronze'
    );

    pipe(
      ctx,
      'M74 -301 C139 -330 174 -291 173 -260 ' +
        'Q172 -232 144 -214',
      7.4,
      'steel'
    );

    pipe(
      ctx,
      'M85 -119 C139 -89 155 -126 154 -165 ' +
        'L150 -220',
      12.7,
      'steel'
    );

    pipe(
      ctx,
      'M77 -115 C122 -80 145 -110 141 -166 ' +
        'L137 -202',
      6.6,
      'brass'
    );

    const elbow = ellipsePath(147, -149, 17.6, 18.8);

    metalBand(ctx, elbow, [129.4, -167.8, 35.2, 37.6], 'bronze');

    drawMechanicalJoint(ctx, 147, -149, 13.1, 'steel', { quality });

    for (let i = 0; i < 4; i++) {
      const y = -205 + i * 14.2;

      const collar = roundedPath(138, y, 22, 8.2, 2.7);

      metalBand(ctx, collar, [138, y, 22, 8.2], 'brass');
    }

    if (quality >= 2) {
      const wires = [
        'M76 -321 Q132 -342 151 -296 Q180 -264 164 -218',
        'M96 -308 Q142 -328 163 -286 Q176 -267 157 -221',
        'M93 -113 Q141 -95 138 -150'
      ];

      for (let i = 0; i < wires.length; i++) {
        pipe(ctx, wires[i], 2.5, i === 1 ? 'teal' : 'violet');
      }
    }

    ctx.restore();
  }

  const spine = roundedPath(-39, -323, 78, 235, 17);

  metalBand(ctx, spine, [-39, -323, 78, 235], 'steel');

  bellows(ctx, 0, -312, 61, 203, 23, 'violet');

  for (let i = 0; i < 5; i++) {
    const y = -291 + i * 38;

    const band = roundedPath(-43, y, 86, 12.3, 3.6);

    metalBand(ctx, band, [-43, y, 86, 12.3], 'bronze');
  }
}

function paintCrownDeck(ctx, width, height, index, quality) {
  const w = width;
  const h = height;
  const left = -w * 0.5;
  const right = w * 0.5;

  const body = bezierPath(
    `M${left + 6} ${-h} ` +
    `Q0 ${-h - 7} ${right - 6} ${-h} ` +
    `L${right} ${-h * 0.3} L${right - 5} 0 ` +
    `Q0 8 ${left + 5} 0 L${left} ${-h * 0.3} Z`
  );

  plate(ctx, body, [left, -h - 4, w, h + 11], CROWN_GOLD, {
    lightX: 0.26,
    lightY: 0.18,
    radiusX: 0.98,
    radiusY: 1.12,
    specular: 0.34,
    specularAngle: -0.04,
    rimWidth: 1.27
  });

  const recess = bezierPath(
    `M${left + 9} ${-h * 0.73} ` +
    `Q0 ${-h * 0.96} ${right - 9} ${-h * 0.73} ` +
    `L${right - 7} ${-h * 0.27} ` +
    `Q0 ${-h * 0.07} ${left + 7} ${-h * 0.27} Z`
  );

  fill(
    ctx,
    recess,
    linear(ctx, left, 0, right, 0, [
      '#291932',
      '#523443',
      '#331e36',
      '#120f2b',
      '#41243b'
    ]),
    '#632f2b',
    0.91
  );

  const count = clamp(Math.floor(w / 9), 5, 28);

  for (let i = 0; i < count; i++) {
    const u = (i + 0.5) / count;
    const x = lerp(left + 8, right - 8, u);

    const y = -h * (
      0.72 + Math.sin(u * Math.PI) * 0.105
    );

    const depth = h * (
      0.45 + Math.sin(u * Math.PI) * 0.17
    );

    const blade = roundedPath(x - 1.9, y, 3.8, depth, 0.8);

    metalBand(
      ctx,
      blade,
      [x - 1.9, y, 3.8, depth],
      i % 4 === 0 ? 'steel' : 'brass'
    );

    if (quality >= 2 && i % 3 === 1) {
      line(ctx, x + 2.7, y + 1, x + 2.7, y + depth - 1, '#ff8030', 0.76);
    }
  }

  const lid = ellipsePath(0, -h, w * 0.48, h * 0.235);

  fill(
    ctx,
    lid,
    linear(ctx, left, -h, right, -h, [
      '#76402e',
      '#db9942',
      '#ffdf85',
      '#c47c34',
      '#6c372c'
    ]),
    '#3d2133',
    1.03
  );

  const glint = new Path2D();

  glint.moveTo(left + 8, -h + 1);
  glint.quadraticCurveTo(0, -h - 8, right - 8, -h + 1);

  stroke(ctx, glint, '#fff1b1', 1.06);

  const lower = new Path2D();

  lower.moveTo(left + 6, -1.6);
  lower.quadraticCurveTo(0, 4.1, right - 6, -1.6);

  stroke(ctx, lower, '#5b292a', 2.12);

  ctx.save();
  ctx.translate(0, -1.14);
  stroke(ctx, lower, '#ffdb78', 0.91);
  ctx.restore();

  for (const side of [-1, 1]) {
    stud(ctx, side * (w * 0.5 - 8.2), -h * 0.47, 1.58, 'steel');
  }

  if (index === 0) {
    const seal = roundedPath(-13, -h + 2.2, 26, h * 0.92, 4.2);

    metalBand(ctx, seal, [-13, -h + 2.2, 26, h * 0.92], 'bronze');

    drawMechanicalJoint(ctx, 0, -h * 0.45, h * 0.36, 'brass', {
      quality
    });
  }
}

function paintCrownSpire(ctx, quality) {
  const housing = bezierPath(
    'M-19 7 L-16 -18 L-10 -27 L-8 -41 ' +
    'Q0 -47 8 -41 L10 -27 L16 -18 L19 7 Z'
  );

  plate(ctx, housing, [-19, -46, 38, 54], CERAMIC, {
    specular: 0.5,
    rimWidth: 1.32
  });

  const chimney = roundedPath(-8.5, -42, 17, 29, 4);

  metalBand(ctx, chimney, [-8.5, -42, 17, 29], 'bronze');

  for (let i = 0; i < 4; i++) {
    const y = -39 + i * 6;

    metalBand(
      ctx,
      roundedPath(-11, y, 22, 3.6, 1.2),
      [-11, y, 22, 3.6],
      'brass'
    );
  }

  const cap = ellipsePath(0, -43, 10.4, 4.1);

  fill(
    ctx,
    cap,
    linear(ctx, -10, -43, 10, -43, [
      '#69452f',
      '#ffdd83',
      '#ffc45f',
      '#64332e'
    ]),
    '#2a1830',
    0.92
  );

  fill(
    ctx,
    ellipsePath(0, -43, 6.8, 2.3),
    '#56192a',
    '#f9a437',
    0.61
  );

  drawMechanicalJoint(ctx, 0, -6, 10.2, 'brass', { quality });

  for (const side of [-1, 1]) {
    pipe(
      ctx,
      `M${side * 9} -9 Q${side * 21} -20 ${side * 15} -30`,
      3.1,
      'steel'
    );
  }
}

function mantleShape() {
  return bezierPath(
    'M-131 -232 Q-148 -258 -137 -284 ' +
    'L-112 -311 Q-86 -329 -49 -330 ' +
    'L-23 -337 L23 -337 L50 -330 ' +
    'Q89 -329 113 -311 L138 -283 ' +
    'Q148 -256 131 -232 L109 -215 ' +
    'L101 -180 L87 -129 L60 -101 ' +
    'L29 -91 L-29 -91 L-60 -101 ' +
    'L-87 -129 L-101 -180 L-109 -215 Z'
  );
}

function paintMantle(ctx, quality) {
  const silhouette = mantleShape();

  plate(ctx, silhouette, [-145, -337, 290, 248], AMETHYST, {
    lightX: 0.26,
    lightY: 0.19,
    radiusX: 0.94,
    radiusY: 1.04,
    specular: 0.39,
    shade: 0.5,
    rimWidth: 2.1,
    outlineWidth: 2.1,
    wear: quality >= 2 ? 0.42 : 0,
    seed: 0x31187
  });

  ctx.save();
  ctx.clip(silhouette);

  wash(ctx, -73, -298, 115, 61, '#bb92ce', 0.36, -0.45);
  wash(ctx, 86, -252, 72, 124, '#393679', 0.61, 0.18);
  wash(ctx, 0, -105, 143, 54, '#ff672d', 0.24);

  ctx.restore();

  const center = bezierPath(
    'M-82 -266 Q-64 -310 0 -315 ' +
    'Q64 -310 82 -266 L76 -195 ' +
    'L59 -126 Q0 -90 -59 -126 L-76 -195 Z'
  );

  fill(
    ctx,
    center,
    radial(ctx, -14, -256, 0, 0, -222, 129, [
      '#493461',
      '#2b2247',
      '#15132f',
      '#100e29'
    ]),
    '#9074a6',
    1.45
  );

  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);

    const shoulder = bezierPath(
      'M31 -328 Q82 -340 117 -312 ' +
      'L138 -285 Q150 -257 132 -238 ' +
      'L113 -229 L96 -238 L79 -257 ' +
      'Q67 -285 40 -294 L23 -313 Z'
    );

    plate(ctx, shoulder, [23, -335, 123, 108], CERAMIC, {
      lightX: side < 0 ? 0.66 : 0.22,
      lightY: 0.23,
      radiusX: 0.86,
      radiusY: 1.03,
      specular: 0.5,
      specularAngle: side * 0.32,
      rimWidth: 1.89,
      outlineWidth: 1.55,
      wear: quality >= 2 ? 0.51 : 0,
      texture: quality >= 2 ? 0.035 : 0,
      seed: side < 0 ? 0x3317 : 0x3417
    });

    ctx.save();
    ctx.clip(shoulder);

    wash(ctx, 111, -263, 47, 80, '#635887', 0.48, -0.34);
    wash(ctx, 73, -318, 74, 21, '#fff9dc', 0.28, 0.24);

    const band = bezierPath(
      'M68 -326 L96 -316 Q127 -295 137 -270 ' +
      'L133 -254 L122 -258 Q106 -291 81 -301 L60 -309 Z'
    );

    fill(
      ctx,
      band,
      linear(ctx, 62, -318, 132, -254, [
        '#211336',
        '#553565',
        '#875a8d',
        '#462a51',
        '#1b1736'
      ]),
      '#715878',
      1.04
    );

    for (let i = 0; i < 6; i++) {
      const x = 74 + i * 9;
      const y = -315 + i * i * 1.33;

      line(ctx, x, y, x + 6.7, y - 4.6, '#ffbf44', 2.07);
    }

    ctx.restore();

    stroke(
      ctx,
      'M36 -323 Q74 -336 111 -309 ' +
      'Q135 -288 139 -268',
      '#fff9df',
      1.43
    );

    stroke(
      ctx,
      'M46 -311 Q77 -318 98 -300 Q118 -284 127 -261',
      '#8b7295',
      1.01
    );

    stroke(
      ctx,
      'M46 -310 Q77 -317 98 -299 Q117 -283 126 -260',
      '#f8e5d1',
      0.68
    );

    const epaulette = bezierPath(
      'M98 -249 Q117 -247 131 -258 ' +
      'L135 -242 L115 -221 L94 -225 L87 -238 Z'
    );

    plate(ctx, epaulette, [86, -259, 51, 39], CROWN_GOLD, {
      specular: 0.44,
      rimWidth: 1.41
    });

    drawMechanicalJoint(ctx, 110, -239, 11.5, 'bronze', { quality });

    const cheek = bezierPath(
      'M40 -285 L69 -280 Q86 -273 91 -248 ' +
      'L83 -217 L60 -198 L43 -204 ' +
      'L29 -218 L36 -243 Z'
    );

    plate(ctx, cheek, [29, -285, 63, 89], CERAMIC, {
      specular: 0.44,
      rimWidth: 1.51
    });

    const inset = bezierPath(
      'M53 -271 L70 -264 L77 -247 ' +
      'L72 -229 L58 -220 L48 -226 L49 -249 Z'
    );

    plate(ctx, inset, [48, -271, 30, 52], AMETHYST, {
      specular: 0.34,
      rimWidth: 0.91
    });

    vent(ctx, 54, -252, 16.2, 20.8, 6, 'brass');

    const rail = bezierPath(
      'M78 -235 Q99 -218 94 -192 L84 -153 ' +
      'L69 -128 L55 -128 L48 -148 ' +
      'Q70 -185 65 -206 Z'
    );

    plate(ctx, rail, [48, -236, 49, 109], CROWN_GOLD, {
      specular: 0.43,
      radiusY: 1.19,
      rimWidth: 1.37
    });

    const trough = bezierPath(
      'M74 -216 Q89 -202 80 -175 L71 -151 ' +
      'L62 -151 L69 -180 Q74 -197 68 -204 Z'
    );

    fill(
      ctx,
      trough,
      linear(ctx, 62, -202, 82, -173, [
        '#573038',
        '#24182f',
        '#47233a'
      ]),
      '#f0bb6f',
      0.8
    );

    for (let i = 0; i < 5; i++) {
      const y = -203 + i * 9.4;
      const x = 73.7 + Math.sin(i * 0.86) * 3.2;

      line(ctx, x - 4.1, y, x + 4.2, y + 1.1, '#8d624e', 2.7);
      line(ctx, x - 4.1, y - 0.6, x + 4.2, y + 0.5, '#f6ba6b', 0.7);
    }

    const lowerPanel = bezierPath(
      'M88 -169 L107 -183 L111 -150 ' +
      'L99 -115 L74 -91 L49 -91 ' +
      'L39 -110 L56 -123 Z'
    );

    plate(ctx, lowerPanel, [39, -183, 74, 94], AMETHYST, {
      specular: 0.38,
      rimWidth: 1.47
    });

    const trim = bezierPath(
      'M99 -155 L100 -134 L87 -112 L65 -100 ' +
      'L54 -101 L76 -119 L91 -146 Z'
    );

    metalBand(ctx, trim, [54, -155, 47, 55], 'brass');

    drawMechanicalJoint(ctx, 92, -143, 12.1, 'brass', { quality });

    for (const [x, y, radius] of [
      [45, -316, 1.8],
      [67, -322, 1.6],
      [110, -301, 1.9],
      [130, -275, 1.7],
      [115, -260, 1.3],
      [74, -265, 1.4],
      [77, -221, 1.5],
      [92, -203, 1.8],
      [84, -129, 1.5],
      [66, -113, 1.4]
    ]) {
      stud(ctx, x, y, radius, 'steel');
    }

    if (quality >= 2) {
      stroke(ctx, 'M34 -316 L42 -312 L58 -314', '#fffcde', 0.73);
      stroke(ctx, 'M51 -280 Q73 -274 78 -260', '#fff4d6', 0.83);
      stroke(ctx, 'M54 -207 L68 -219 L76 -218', '#9f73bc', 0.71);

      for (let i = 0; i < 3; i++) {
        const x = 92 + i * 6;
        const y = -290 + i * 5.3;

        line(ctx, x, y, x + 2.5, y + 0.81, '#ffecc4', 0.68);
      }
    }

    ctx.restore();
  }

  const brow = bezierPath(
    'M-72 -294 Q-60 -320 -30 -317 ' +
    'L0 -311 L30 -317 Q60 -320 72 -294 ' +
    'L62 -281 L41 -283 Q0 -301 -41 -283 ' +
    'L-62 -281 Z'
  );

  plate(ctx, brow, [-72, -319, 144, 40], CROWN_GOLD, {
    specular: 0.43,
    specularAngle: -0.08,
    rimWidth: 1.45
  });

  const centralSeal = bezierPath(
    'M-12 -321 L0 -329 L12 -321 L9 -302 ' +
    'L0 -295 L-9 -302 Z'
  );

  plate(ctx, centralSeal, [-12, -329, 24, 34], AMETHYST, {
    specular: 0.36,
    rimWidth: 1.12
  });

  drawMechanicalJoint(ctx, 0, -311, 7.1, 'brass', { quality });

  const bridge = bezierPath(
    'M-46 -222 Q-22 -237 0 -232 Q22 -237 46 -222 ' +
    'L44 -202 L25 -190 L-25 -190 L-44 -202 Z'
  );

  plate(ctx, bridge, [-46, -235, 92, 45], CERAMIC, {
    specular: 0.4,
    rimWidth: 1.47
  });

  const grille = roundedPath(-31, -221.5, 62, 21.3, 5.1);

  fill(
    ctx,
    grille,
    linear(ctx, 0, -221.5, 0, -200, [
      '#140e26',
      '#361e39',
      '#0b0e26'
    ]),
    '#a97a62',
    1.01
  );

  for (let i = 0; i < 11; i++) {
    const x = -27 + i * 5.4;

    const slat = roundedPath(x - 1.32, -219.2, 2.64, 16.8, 0.8);

    metalBand(ctx, slat, [x - 1.32, -219.2, 2.64, 16.8], 'brass');
  }

  stroke(ctx, 'M-35 -198 Q0 -188 35 -198', '#fff3cf', 1.09);
}

function paintFurnaceShell(ctx, quality) {
  const rear = bezierPath(
    'M-47 -26 Q-55 -53 -36 -75 L-9 -88 ' +
    'Q18 -91 36 -71 L50 -42 L48 9 ' +
    'L36 49 L19 66 L-16 65 L-38 44 Z'
  );

  plate(ctx, rear, [-54, -90, 106, 158], AMETHYST, {
    specular: 0.41,
    rimWidth: 1.94
  });

  const bell = bezierPath(
    'M-42 -39 Q-35 -72 -10 -76 Q18 -79 35 -55 ' +
    'L42 -25 L48 13 L39 35 Q16 49 -12 43 ' +
    'L-38 29 L-49 6 Z'
  );

  plate(ctx, bell, [-49, -78, 99, 125], CERAMIC, {
    lightX: 0.26,
    lightY: 0.18,
    radiusX: 0.91,
    radiusY: 1.14,
    specular: 0.48,
    specularAngle: -0.37,
    rimWidth: 1.83,
    outlineWidth: 1.51,
    wear: quality >= 2 ? 0.56 : 0,
    seed: 0x101947
  });

  const cap = bezierPath(
    'M-46 -25 Q-39 -67 -12 -73 ' +
    'Q19 -77 38 -44 L34 -29 ' +
    'Q22 -44 -1 -44 Q-26 -43 -38 -20 Z'
  );

  plate(ctx, cap, [-46, -75, 85, 56], CROWN_GOLD, {
    specular: 0.51,
    rimWidth: 1.39
  });

  const capInset = bezierPath(
    'M-35 -41 Q-27 -64 -5 -65 Q16 -65 28 -47 ' +
    'L22 -44 Q0 -55 -27 -39 Z'
  );

  fill(
    ctx,
    capInset,
    linear(ctx, -35, -55, 28, -55, [
      '#32203a',
      '#724849',
      '#36243a',
      '#15152d'
    ]),
    '#fbc763',
    0.85
  );

  for (let i = 0; i < 7; i++) {
    const u = i / 6;
    const x = lerp(-28, 21, u);
    const y = -46 - Math.sin(u * Math.PI) * 11.3;

    line(ctx, x, y - 3.1, x + 1.3, y + 4.1, '#d3a35d', 2.3);
    line(ctx, x - 0.51, y - 3.1, x + 0.8, y + 4.1, '#ffe69b', 0.58);
  }

  const skirt = bezierPath(
    'M-42 22 Q0 49 43 24 L39 45 L23 61 ' +
    'Q-1 70 -26 55 L-40 43 Z'
  );

  plate(ctx, skirt, [-42, 22, 86, 47], 'bronze', {
    specular: 0.37,
    rimWidth: 1.27
  });

  for (let i = 0; i < 6; i++) {
    const x = -29 + i * 11.6;
    const y = 43.3 + Math.cos((i - 2.5) * 0.64) * 6.3;

    const slot = roundedPath(x - 3.6, y - 4.4, 7.2, 10.2, 1.42);

    fill(
      ctx,
      slot,
      linear(ctx, x, y - 4, x, y + 6, [
        '#26102a',
        '#8d3126',
        '#ff8329'
      ]),
      '#e6b06a',
      0.64
    );
  }

  const outerGuard = bezierPath(
    'M27 -53 L43 -39 L57 -7 L58 19 ' +
    'L47 42 L33 45 L37 29 L40 5 L32 -24 Z'
  );

  plate(ctx, outerGuard, [26, -53, 34, 99], AMETHYST, {
    specular: 0.42,
    rimWidth: 1.23
  });

  vent(ctx, 43, -12, 10.2, 26.5, 7, 'brass');

  for (const [x, y] of [
    [-31, -35],
    [-30, 27],
    [30, -31],
    [33, 29],
    [42, -25],
    [49, 23],
    [-15, -62],
    [16, -58]
  ]) {
    stud(ctx, x, y, 1.6, 'steel');
  }

  if (quality >= 2) {
    stroke(ctx, 'M-36 -27 Q-33 -54 -17 -62', '#fff4b5', 1.03);
    stroke(ctx, 'M-42 -16 Q-46 3 -36 15', '#fff9dc', 1.1);
    stroke(ctx, 'M46 -28 L52 -6 L52 12', '#bd90d1', 0.83);
  }
}

function paintFurnaceFin(ctx, quality) {
  const fin = bezierPath(
    'M-7 0 L-6 -35 Q-1 -56 12 -68 ' +
    'L21 -71 L22 -45 L18 -15 L9 7 Z'
  );

  plate(ctx, fin, [-8, -72, 32, 80], CROWN_GOLD, {
    specular: 0.51,
    specularAngle: -0.77,
    radiusY: 1.12,
    rimWidth: 1.42
  });

  const slot = bezierPath(
    'M1 -13 L1 -34 Q4 -51 15 -60 ' +
    'L14 -37 L10 -18 Z'
  );

  fill(
    ctx,
    slot,
    linear(ctx, 0, -50, 14, -28, [
      '#331c39',
      '#663442',
      '#261532'
    ]),
    '#ffdb81',
    0.8
  );

  for (let i = 0; i < 4; i++) {
    const y = -43 + i * 7;
    const x = 5.8 - i * 0.61;

    line(ctx, x, y, 12.5, y - 3.1, '#fa9e38', 1.38);
  }

  drawMechanicalJoint(ctx, 3, -3, 7.6, 'steel', { quality });
}

function paintHeartShutter(ctx, quality) {
  const shutter = bezierPath(
    'M-6 -50 L-20 -54 Q-41 -48 -51 -25 ' +
    'L-55 2 Q-55 29 -36 44 L-20 54 ' +
    'L-5 45 L-10 24 Q-21 7 -15 -10 ' +
    'L-7 -25 Z'
  );

  plate(ctx, shutter, [-56, -54, 52, 109], AMETHYST, {
    specular: 0.51,
    specularAngle: -0.65,
    rimWidth: 1.57,
    outlineWidth: 1.26
  });

  const gold = bezierPath(
    'M-18 -48 Q-32 -42 -40 -24 ' +
    'L-45 -3 Q-47 18 -31 37 L-16 45 ' +
    'L-20 34 Q-38 9 -29 -15 L-17 -34 Z'
  );

  plate(ctx, gold, [-46, -48, 31, 94], CROWN_GOLD, {
    specular: 0.41,
    rimWidth: 0.97
  });

  const edge = bezierPath(
    'M-10 -44 L-12 -23 Q-27 2 -14 23 L-8 42'
  );

  stroke(ctx, edge, '#270e2d', 4.7);
  stroke(ctx, edge, '#fd9f34', 2.2);
  stroke(ctx, edge, '#ffea8f', 0.59);

  for (let i = 0; i < 5; i++) {
    const y = -29 + i * 14.5;
    const x = -33.5 - Math.cos((i - 2) * 0.67) * 7.2;

    const strap = roundedPath(x - 7.1, y - 2.3, 14.2, 4.6, 1.6);

    metalBand(ctx, strap, [x - 7.1, y - 2.3, 14.2, 4.6], 'steel');

    if (quality >= 2) {
      stud(ctx, x - 3.5, y, 0.9);
      stud(ctx, x + 3.5, y, 0.9);
    }
  }
}

function paintLowerApron(ctx, quality) {
  const apron = bezierPath(
    'M-115 -117 L-86 -137 L-58 -119 ' +
    'Q0 -85 58 -119 L86 -137 L115 -117 ' +
    'L106 -79 L80 -58 L48 -48 L-48 -48 ' +
    'L-80 -58 L-106 -79 Z'
  );

  plate(ctx, apron, [-115, -137, 230, 90], AMETHYST, {
    specular: 0.37,
    radiusY: 1.17,
    rimWidth: 1.66
  });

  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);

    const cheek = bezierPath(
      'M39 -102 L81 -125 L104 -110 L98 -86 ' +
      'L79 -70 L41 -64 L31 -81 Z'
    );

    plate(ctx, cheek, [31, -125, 74, 62], CERAMIC, {
      specular: 0.39,
      rimWidth: 1.34
    });

    vent(ctx, 53, -99, 34, 20, 5, 'brass');

    const trim = bezierPath(
      'M37 -69 L77 -76 L99 -94 L96 -82 ' +
      'L80 -64 L41 -59 Z'
    );

    metalBand(ctx, trim, [37, -94, 62, 35], 'bronze');

    drawMechanicalJoint(ctx, 89, -105, 8.8, 'brass', { quality });

    ctx.restore();
  }

  const belt = roundedPath(-45, -88, 90, 27, 7.2);

  metalBand(ctx, belt, [-45, -88, 90, 27], 'bronze');

  const inset = roundedPath(-37, -82, 74, 15, 3.5);

  fill(ctx, inset, '#24152d', '#e4ae59', 0.86);

  for (let i = 0; i < 9; i++) {
    const x = -32 + i * 8;

    const cell = roundedPath(x - 2.4, -79.7, 4.8, 10.3, 1.1);

    fill(
      ctx,
      cell,
      linear(ctx, x, -80, x, -69, [
        '#6e242a',
        '#e95924',
        '#ffbc40',
        '#8d2b2a'
      ]),
      '#191129',
      0.47
    );
  }
}

function paintColumnFoot(ctx, quality) {
  const foot = bezierPath(
    'M-30 -24 L-22 -35 L17 -35 L29 -23 ' +
    'L34 -9 L29 -1 L-29 -1 L-35 -8 Z'
  );

  plate(ctx, foot, [-35, -35, 70, 35], CERAMIC, {
    specular: 0.4,
    rimWidth: 1.42
  });

  const lower = roundedPath(-35, -11, 70, 10.4, 2.8);

  metalBand(ctx, lower, [-35, -11, 70, 10.4], 'steel', true);

  for (let i = 0; i < 7; i++) {
    const x = -26 + i * 8.8;

    line(ctx, x, -9, x + 2.3, -2, '#10142f', 1.83);

    if (quality >= 2) {
      line(ctx, x + 1.1, -9, x + 3.4, -2, '#9baac0', 0.72);
    }
  }

  const top = roundedPath(-24, -31, 48, 12, 3.1);

  metalBand(ctx, top, [-24, -31, 48, 12], 'brass');

  for (const side of [-1, 1]) {
    stud(ctx, side * 19, -23.8, 1.8);
  }
}

function drawConcentricHeat(ctx, radius, time, power, quality) {
  const r = radius;

  const body = ellipsePath(0, 0, r, r);

  fill(
    ctx,
    body,
    radial(ctx, -r * 0.19, -r * 0.18, 0, 0, 0, r, [
      [0, '#fffce0'],
      [0.16, '#fff08a'],
      [0.33, '#ffb12c'],
      [0.49, '#ff6d17'],
      [0.64, '#cd351a'],
      [0.79, '#ff7b21'],
      [0.92, '#8d2030'],
      [1, '#30102c']
    ]),
    '#42142c',
    1.23
  );

  ctx.save();
  ctx.clip(body);
  ctx.globalCompositeOperation = 'lighter';

  const count = quality >= 2 ? 11 : 7;

  for (let i = 0; i < count; i++) {
    const a = i / count * TAU + time * 0.48;
    const orbit = r * (0.34 + Math.sin(i * 1.36 + time * 1.9) * 0.16);

    const x = Math.cos(a) * orbit;
    const y = Math.sin(a) * orbit;

    wash(
      ctx,
      x,
      y,
      r * 0.42,
      r * 0.22,
      i % 3 === 0 ? '#ffed74' : '#ff7621',
      power * 0.19,
      a + HALF_PI
    );
  }

  ctx.restore();

  const countRings = quality >= 2 ? 4 : 3;

  for (let i = 0; i < countRings; i++) {
    const phase = wrap(time * 0.44 + i / countRings, 1);
    const ringRadius = r * lerp(0.17, 0.94, phase);

    const a = time * 0.89 + i * 1.3;
    const alpha = Math.sin(phase * Math.PI) * 0.69;

    arc(
      ctx,
      0,
      0,
      ringRadius,
      a,
      a + 4.57,
      alphaColor('#ffec8e', alpha * power),
      Math.max(0.61, r * 0.054 * (1 - phase * 0.53))
    );
  }

  const white = ellipsePath(0, 0, r * 0.24, r * 0.24);

  fill(
    ctx,
    white,
    radial(ctx, -r * 0.04, -r * 0.05, 0, 0, 0, r * 0.24, [
      '#ffffff',
      '#fffed1',
      '#ffdd57'
    ])
  );

  glow(ctx, 0, 0, r * 1.69, '#ff792a', power * 0.4);

  if (power > 0.82) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    wash(ctx, 0, 0, r * 1.63, r * 0.13, '#ffa332', (power - 0.64) * 0.39);
    wash(ctx, 0, 0, r * 0.21, r * 1.21, '#ffbf49', (power - 0.69) * 0.17);

    ctx.restore();
  }
}

function drawFaults(ctx, shape, bounds, damage, seed, time, quality) {
  const amount = saturate(damage);

  if (amount < 0.08) return;

  const rng = createRng(hash32(seed ^ 0xbaad713));
  const [x, y, w, h] = bounds;

  const count = Math.ceil(amount * (quality >= 2 ? 22 : 11));

  ctx.save();
  ctx.clip(shape);

  for (let i = 0; i < count; i++) {
    const cx = x + rng.range(0.04, 0.96) * w;
    const cy = y + rng.range(0.04, 0.96) * h;
    const r = rng.range(3, 14);
    const angle = rng.range(-Math.PI, Math.PI);
    const phase = rng.range(0, TAU);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);

    wash(ctx, 0, 0, r * 1.61, r, '#21122d', amount * 0.87);

    const crack = new Path2D();

    crack.moveTo(-r, 0);
    crack.lineTo(-r * 0.46, -r * 0.17);
    crack.lineTo(-r * 0.19, r * 0.13);
    crack.lineTo(r * 0.13, -r * 0.26);
    crack.lineTo(r * 0.41, -r * 0.12);
    crack.lineTo(r, -r * 0.38);

    stroke(ctx, crack, '#100d24', 2.54);

    const hot = i % 3 === 0 && amount > 0.41;

    stroke(
      ctx,
      crack,
      hot
        ? alphaColor('#ff9b32', 0.71 + Math.sin(time * 12 + phase) * 0.27)
        : '#985f58',
      hot ? 1.19 : 0.7
    );

    ctx.translate(0, 1.14);
    stroke(ctx, crack, alphaColor('#ffeba6', amount * 0.62), 0.51);

    if (hot && quality >= 2) {
      glow(ctx, 0, 0, r * 1.41, '#ff6823', amount * 0.39);
    }

    ctx.restore();
  }

  ctx.restore();
}

function beamEndpoints(beam) {
  const start = beam.start ??
    beam.origin ??
    beam.from ??
    beam.a ??
    {};

  const end = beam.end ??
    beam.target ??
    beam.to ??
    beam.b ??
    {};

  const x0 = start.x ?? beam.x0 ?? beam.x1 ?? beam.x ?? 0;
  const y0 = start.y ?? beam.y0 ?? beam.y1 ?? beam.y ?? 0;

  const angle = beam.angle ?? HALF_PI;
  const length = beam.length ?? 800;

  const x1 = end.x ??
    beam.endX ??
    beam.x2 ??
    x0 + Math.cos(angle) * length;

  const y1 = end.y ??
    beam.endY ??
    beam.y2 ??
    y0 + Math.sin(angle) * length;

  return { x0, y0, x1, y1 };
}

function beamStrength(beam) {
  if (Number.isFinite(beam.opacity)) return saturate(beam.opacity);

  const duration = Math.max(0.001, beam.duration ?? beam.life ?? 1);
  const age = beam.age ?? beam.time;

  if (!Number.isFinite(age)) return 1;

  const start = smoothstep(0, Math.min(0.055, duration * 0.2), age);
  const end = 1 - smoothstep(duration * 0.81, duration, age);

  return saturate(start * end);
}

export class ColossusRenderer {
  constructor(cache = new SurfaceCache()) {
    this.cache = cache;

    this._prefix = PREFIX;
    this._quality = RENDER.defaultQuality ?? 3;
    this._revision = 0;

    this._lastBoss = null;
    this._lastPose = null;
    this._lastTime = -Infinity;
    this._lastAlpha = -1;
  }

  _piece(ctx, name, bounds, light, draw, budget = 1150000) {
    return artwork(
      this.cache,
      ctx,
      PREFIX,
      name,
      bounds,
      light.quality ?? this._quality,
      draw,
      budget
    );
  }

  _poseFor(boss, frame) {
    if (boss?.assemblies && boss?.bodyX !== undefined) return boss;

    const time = timeOf(frame);
    const alpha = saturate(frame?.alpha ?? 1);

    if (
      this._lastBoss === boss &&
      this._lastTime === time &&
      this._lastAlpha === alpha &&
      this._lastPose
    ) {
      return this._lastPose;
    }

    const pose = solveColossusPose(boss, time, alpha);

    this._lastBoss = boss;
    this._lastPose = pose;
    this._lastTime = time;
    this._lastAlpha = alpha;

    return pose;
  }

  drawRearAssembly(ctx, frame = {}, boss) {
    if (!boss) return null;

    const pose = this._poseFor(boss, frame);

    if (!pose.visible || pose.rise <= 0.001) return pose;

    const light = colossusLight(frame, pose);

    this._quality = light.quality;

    ctx.save();

    ctx.translate(pose.baseX, pose.floorY);
    ctx.scale(pose.scale, pose.scale);

    const reveal = smoothstep(0, 0.68, pose.rise);
    const opacity = reveal * pose.opacity;

    softShadow(ctx, 0, 3, 242, 25, 0.76 * opacity);
    softShadow(ctx, 0, 5, 164, 13, 0.84 * opacity);

    const hot = 0.38 + pose.charge * 0.31 +
      pose.collapse * 0.63;

    wash(ctx, 0, -14, 220, 59, '#ff4c21', hot * opacity * 0.63);
    wash(ctx, 0, -4, 155, 17, '#ff9a2a', hot * opacity * 0.72);

    const pit = ellipsePath(0, -1.1, 201, 20.2);

    fill(
      ctx,
      pit,
      radial(ctx, -25, -6, 0, 0, -1, 201, [
        '#ffba42',
        '#fa5e1b',
        '#803127',
        '#27132c',
        '#100d25'
      ]),
      '#c27842',
      1.26
    );

    ctx.restore();

    beginBody(ctx, pose);

    for (const side of [-1, 1]) {
      const x = side * 112;

      ctx.save();

      ctx.translate(x, -248);

      const exhaust = 0.23 + pose.pulse * 0.11 +
        (1 - pose.rise) * 0.49 + pose.collapse * 0.46;

      ctx.globalCompositeOperation = 'lighter';

      wash(
        ctx,
        side * 41,
        -37,
        91,
        133,
        '#fe6d25',
        exhaust * 0.29,
        side * 0.16
      );

      ctx.restore();
    }

    this.drawColumns(ctx, pose, light);

    this._piece(
      ctx,
      'rear-frame',
      [-205, -364, 410, 337],
      light,
      paintRearFrame,
      1450000
    );

    for (const assembly of pose.assemblies) {
      if (assembly.detached) continue;

      const side = assembly.side;
      const end = { x: assembly.x, y: assembly.y };
      const start = { x: side * 91, y: -263 };

      const elbow = {
        x: side * 141 + Math.sin(pose.time * 1.57 + side) * 3.2,
        y: -274 + (1 - assembly.extension) * 38 +
          assembly.piston * 6
      };

      const cable = new Path2D();

      cable.moveTo(start.x, start.y);
      cable.bezierCurveTo(
        side * 135,
        -346,
        end.x + side * 19,
        end.y - 86,
        end.x + side * 14,
        end.y - 27
      );

      pipe(ctx, cable, 9.3, 'steel');

      const cable2 = new Path2D();

      cable2.moveTo(start.x, -241);
      cable2.bezierCurveTo(
        side * 148,
        -305,
        end.x - side * 9,
        end.y - 66,
        end.x - side * 9,
        end.y - 27
      );

      pipe(ctx, cable2, 5.1, 'brass');

      transformSegment(ctx, start, elbow, 63, () => {
        metalBand(
          ctx,
          roundedPath(-14, -3, 28, 67, 5.4),
          [-14, -3, 28, 67],
          'bronze'
        );

        bellows(ctx, 0, 11, 24, 39, 8, 'violet');

        for (const y of [3, 49]) {
          metalBand(
            ctx,
            roundedPath(-16.9, y, 33.8, 9.3, 2.4),
            [-16.9, y, 33.8, 9.3],
            'steel'
          );
        }
      });

      transformSegment(ctx, elbow, end, 58, () => {
        pipe(ctx, 'M-7 0 L-7 58', 8, 'steel');
        pipe(ctx, 'M7 0 L7 58', 8, 'brass');

        const brace = roundedPath(-13, 8, 26, 36, 5);

        plate(ctx, brace, [-13, 8, 26, 36], AMETHYST, {
          specular: 0.31
        });

        vent(ctx, -7, 15, 14, 21, 5);
      });

      drawMechanicalJoint(ctx, elbow.x, elbow.y, 19, 'brass', light);
      drawMechanicalJoint(ctx, end.x, end.y, 22, 'steel', light);
    }

    ctx.restore();

    return pose;
  }

  drawColumns(ctx, pose, light = {}) {
    const quality = light.quality ?? 3;

    const anchors = [
      { x: -123, top: -145, foot: -145, width: 27, far: true },
      { x: 123, top: -145, foot: 145, width: 27, far: true },
      { x: -69, top: -123, foot: -77, width: 34, far: false },
      { x: 69, top: -123, foot: 77, width: 34, far: false },
      { x: 0, top: -128, foot: 0, width: 45, far: true }
    ];

    for (let i = 0; i < anchors.length; i++) {
      const column = anchors[i];

      const side = Math.sign(column.x) || 1;

      const flex = Math.sin(
        pose.time * 1.53 + i * 1.19
      ) * 2.13;

      const collapse = smoothstep(
        0.31 + i * 0.035,
        0.81 + i * 0.021,
        pose.collapse
      );

      const start = {
        x: column.x,
        y: column.top + flex
      };

      const foot = {
        x: column.foot + side * collapse * 23,
        y: -24 + collapse * 43
      };

      const mid = {
        x: lerp(start.x, foot.x, 0.51) +
          side * (column.far ? 9 : 15) +
          side * collapse * 30,
        y: lerp(start.y, foot.y, 0.47) -
          collapse * 23
      };

      const w = column.width;

      ctx.save();

      if (column.far) ctx.globalAlpha *= 0.91;

      const hose = new Path2D();

      hose.moveTo(start.x - side * 7, start.y);
      hose.bezierCurveTo(
        mid.x - side * 33,
        mid.y - 20,
        foot.x - side * 31,
        foot.y - 11,
        foot.x,
        foot.y
      );

      pipe(ctx, hose, 5.3, 'bronze');

      transformSegment(ctx, start, mid, 60, () => {
        metalBand(
          ctx,
          roundedPath(-w * 0.48, -4, w * 0.96, 65, 6.2),
          [-w * 0.48, -4, w * 0.96, 65],
          'steel'
        );

        bellows(ctx, 0, 3, w, 44, 8, 'violet');

        for (const y of [0, 41, 49]) {
          metalBand(
            ctx,
            roundedPath(-w * 0.58, y, w * 1.16, 8.5, 2.3),
            [-w * 0.58, y, w * 1.16, 8.5],
            'brass'
          );
        }
      });

      transformSegment(ctx, mid, foot, 49, () => {
        const rod = roundedPath(-w * 0.39, -4, w * 0.78, 56, 3.2);

        metalBand(ctx, rod, [-w * 0.39, -4, w * 0.78, 56], 'steel');

        for (const sign of [-1, 1]) {
          const x = sign * w * 0.36;

          pipe(ctx, `M${x} 0 L${x} 47`, 4.2, 'brass');
        }

        const shin = bezierPath(
          `M${-w * 0.51} 8 L${w * 0.51} 8 ` +
          `L${w * 0.41} 35 L${w * 0.23} 44 ` +
          `L${-w * 0.28} 44 L${-w * 0.47} 34 Z`
        );

        plate(
          ctx,
          shin,
          [-w * 0.51, 8, w * 1.02, 36],
          column.far ? 'steel' : CERAMIC,
          { specular: 0.38, rimWidth: 1.22 }
        );

        vent(ctx, -w * 0.28, 16, w * 0.56, 16, 4, 'brass');
      });

      drawMechanicalJoint(
        ctx,
        mid.x,
        mid.y,
        w * 0.57,
        column.far ? 'bronze' : 'brass',
        light
      );

      ctx.save();

      ctx.translate(foot.x, foot.y + 24);
      ctx.rotate(side * collapse * 0.22);
      ctx.scale(column.far ? 0.78 : 1, column.far ? 0.86 : 1);

      this._piece(
        ctx,
        'column-foot',
        [-42, -41, 84, 49],
        light,
        paintColumnFoot
      );

      ctx.restore();

      if (quality >= 2 && !column.far) {
        line(
          ctx,
          start.x - w * 0.25,
          start.y + 7,
          mid.x - w * 0.18,
          mid.y - 7,
          '#d0e9f7',
          0.76
        );
      }

      ctx.restore();
    }
  }

  drawBody(ctx, frame = {}, boss) {
    if (!boss) return null;

    const pose = this._poseFor(boss, frame);

    if (!pose.visible || pose.rise <= 0.001) return pose;

    const light = colossusLight(frame, pose);

    this._quality = light.quality;

    beginBody(ctx, pose);

    this.drawCrown(ctx, pose, light);

    for (const assembly of pose.assemblies) {
      this.drawSideAssembly(ctx, assembly, pose, light);
    }

    this.drawMantle(ctx, pose, pose.damage, light);

    this._piece(
      ctx,
      'lower-apron',
      [-126, -146, 252, 109],
      light,
      paintLowerApron
    );

    this.drawHeart(ctx, pose, pose.heartIntensity, light);
    this.drawEye(ctx, pose, pose.phase, light);

    for (const component of pose.components) {
      const role = componentRole(component);

      if (
        role === 'eye' ||
        role === 'heart' ||
        role === 'furnace' ||
        role === 'crown' ||
        role === 'mantle' ||
        role === 'column'
      ) continue;

      this.drawComponent(ctx, component, pose, light);
    }

    this.drawDamage(ctx, boss, pose, frame);

    ctx.restore();

    return pose;
  }

  drawComponent(ctx, component, pose, light = {}) {
    if (!component || isDetached(component)) return;

    const role = componentRole(component);

    if (role === 'eye') {
      this.drawEye(ctx, pose, pose.phase, light);
      return;
    }

    if (role === 'heart') {
      this.drawHeart(ctx, pose, pose.heartIntensity, light);
      return;
    }

    if (role === 'crown') {
      this.drawCrown(ctx, pose, light);
      return;
    }

    if (role === 'furnace') {
      this.drawSideAssembly(
        ctx,
        componentSide(component) < 0 ? pose.left : pose.right,
        pose,
        light
      );

      return;
    }

    if (role === 'mantle') {
      this.drawMantle(ctx, pose, componentDamage(component), light);
      return;
    }

    if (role === 'column') {
      this.drawColumns(ctx, pose, light);
      return;
    }

    const center = componentVisualPosition(component, pose);

    const w = clamp(
      (component.visualWidth ?? component.width ?? 34) / pose.scale,
      12,
      75
    );

    const h = clamp(
      (component.visualHeight ?? component.height ?? 38) / pose.scale,
      12,
      88
    );

    ctx.save();

    ctx.translate(center.x, center.y);
    ctx.rotate(component.rotation ?? 0);

    const shape = roundedPath(-w * 0.5, -h * 0.5, w, h, Math.min(w, h) * 0.21);

    plate(ctx, shape, [-w * 0.5, -h * 0.5, w, h], CERAMIC, {
      specular: 0.37,
      rimWidth: 1.09
    });

    drawMechanicalJoint(
      ctx,
      0,
      0,
      Math.min(w, h) * 0.34,
      'brass',
      light
    );

    localLight(ctx, shape, [-w * 0.5, -h * 0.5, w, h], {
      ...light,
      flash: Math.max(light.flash ?? 0, componentFlash(component))
    });

    ctx.restore();
  }

  drawMantle(ctx, pose, damage = 0, light = {}) {
    this._piece(
      ctx,
      'mantle',
      [-157, -350, 314, 273],
      light,
      paintMantle,
      1750000
    );

    const shape = mantleShape();

    localLight(ctx, shape, [-146, -339, 292, 251], light);

    const quality = light.quality ?? 3;

    if (damage > 0.08) {
      drawFaults(
        ctx,
        shape,
        [-139, -332, 278, 237],
        damage,
        pose.seed,
        pose.time,
        quality
      );
    }

    const signal = 0.46 + pose.pulse * 0.23 + pose.charge * 0.31;

    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side, 1);

      for (let i = 0; i < 5; i++) {
        const x = 74.8 + Math.sin(i * 0.86) * 3.2;
        const y = -202.3 + i * 9.4;

        const intensity = signal *
          (0.63 + 0.37 * Math.sin(pose.time * 5.71 - i * 0.94 + side));

        line(
          ctx,
          x - 2.8,
          y,
          x + 2.8,
          y + 0.61,
          alphaColor('#ffb239', intensity),
          1.23
        );

        if (quality >= 2 && intensity > 0.42) {
          glow(ctx, x, y, 5.1, '#ff8b27', intensity * 0.37);
        }
      }

      if (pose.charge > 0.01) {
        const channel = bezierPath(
          'M93 -257 Q80 -238 83 -215 ' +
          'L77 -189 Q72 -171 59 -157'
        );

        stroke(ctx, channel, alphaColor('#ff6728', pose.charge * 0.53), 3.4);
        stroke(ctx, channel, alphaColor('#ffdc6d', pose.charge * 0.85), 0.87);
      }

      ctx.restore();
    }

    if (pose.heartOpen > 0.1) {
      const intensity = pose.heartOpen * 0.34;

      ctx.save();
      ctx.globalCompositeOperation = 'screen';

      wash(ctx, pose.heart.x, pose.heart.y, 112, 92, '#ff7224', intensity);

      ctx.restore();
    }
  }

  drawCrown(ctx, pose, light = {}) {
    const component = pose.crownComponent;

    if (isDetached(component)) return;

    const collapse = smoothstep(0.1, 0.63, pose.collapse);

    if (collapse > 0.98) return;

    const quality = light.quality ?? 3;
    const exposure = pose.crownLift;

    ctx.save();

    ctx.translate(
      pose.crown.x + collapse * 14,
      pose.crown.y + (1 - exposure) * 42 + collapse * 43
    );

    ctx.rotate(collapse * -0.23);

    const crownLight = {
      ...light,
      flash: Math.max(light.flash ?? 0, componentFlash(component))
    };

    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side, 1);

      const stackX = 62;

      const stack = roundedPath(stackX - 12, -30, 24, 65, 6.2);

      metalBand(ctx, stack, [stackX - 12, -30, 24, 65], 'bronze');

      for (let i = 0; i < 5; i++) {
        const y = -25 + i * 9;

        const ring = roundedPath(stackX - 15, y, 30, 5.3, 1.7);

        metalBand(ctx, ring, [stackX - 15, y, 30, 5.3], 'brass');
      }

      const mouth = ellipsePath(stackX, -30, 13.3, 5.6);

      fill(
        ctx,
        mouth,
        radial(ctx, stackX - 2, -32, 0, stackX, -30, 13, [
          '#ffce57',
          '#fa6c27',
          '#622331',
          '#1b102d'
        ]),
        '#f0bc6a',
        1.04
      );

      const heat = 0.41 + pose.pulse * 0.19 +
        pose.charge * 0.41 + pose.collapse * 0.42;

      glow(ctx, stackX, -30, 24, '#ff7226', heat * 0.46);

      if (quality >= 1) {
        for (let i = 0; i < 3; i++) {
          const t = wrap(pose.time * 0.76 + i / 3 + side * 0.2, 1);

          const x = stackX +
            Math.sin(t * 3.7 + pose.time * 1.4 + side) * t * 8;

          const y = -32 - t * 31;
          const r = 5 + t * 13;

          wash(
            ctx,
            x,
            y,
            r,
            r * 1.27,
            i % 2 === 0 ? '#d69bac' : '#ffac60',
            Math.sin(t * Math.PI) * heat * 0.16,
            0.24
          );
        }
      }

      ctx.restore();
    }

    const tiers = [
      { width: 192, height: 27, y: 37 },
      { width: 160, height: 24, y: 17 },
      { width: 127, height: 22, y: -1 },
      { width: 93, height: 19, y: -17 }
    ];

    for (let i = 0; i < tiers.length; i++) {
      const tier = tiers[i];

      ctx.save();

      const compression = (1 - exposure) * i * 5.1;
      const shift = collapse * i * 3.7;

      ctx.translate(shift, tier.y + compression);

      this._piece(
        ctx,
        `crown-tier-${i}`,
        [
          -tier.width * 0.5 - 6,
          -tier.height - 12,
          tier.width + 12,
          tier.height + 26
        ],
        crownLight,
        (p, q) => paintCrownDeck(p, tier.width, tier.height, i, q)
      );

      if (pose.charge > 0.02) {
        const n = 5 + i;

        for (let j = 0; j < n; j++) {
          const x = lerp(
            -tier.width * 0.39,
            tier.width * 0.39,
            (j + 0.5) / n
          );

          const strength = pose.charge *
            (0.52 + 0.46 * Math.sin(pose.time * 9 - j * 0.61));

          line(
            ctx,
            x,
            -tier.height * 0.7,
            x,
            -tier.height * 0.28,
            alphaColor('#ffb43c', strength),
            1.24
          );
        }
      }

      ctx.restore();
    }

    ctx.save();

    ctx.translate(0, -23 + (1 - exposure) * 14);

    this._piece(
      ctx,
      'spire',
      [-28, -53, 56, 69],
      crownLight,
      paintCrownSpire
    );

    const signal = 0.43 + pose.pulse * 0.31 + pose.charge * 0.38;

    glow(ctx, 0, -43, 19, '#ff8829', signal);

    ctx.restore();

    if (componentDamage(component) > 0.2) {
      drawFaults(
        ctx,
        roundedPath(-91, -36, 182, 73, 12),
        [-91, -36, 182, 73],
        componentDamage(component),
        pose.seed ^ 0x6a71,
        pose.time,
        quality
      );
    }

    ctx.restore();
  }

  drawSideAssembly(ctx, assembly, pose, light = {}) {
    if (!assembly || assembly.detached) return;

    const side = assembly.side;
    const quality = light.quality ?? 3;

    const local = {
      ...light,
      directionX: (light.directionX ?? 0.5) * side,
      flash: Math.max(light.flash ?? 0, assembly.flash)
    };

    ctx.save();

    ctx.translate(assembly.x, assembly.y);
    ctx.rotate(assembly.rotation);
    ctx.scale(side, 1);

    for (let i = 0; i < 3; i++) {
      ctx.save();

      ctx.translate(23 + i * 9, -31 + i * 15);

      const fold = (1 - assembly.extension) * 0.67;

      ctx.rotate(
        0.12 + i * 0.24 + fold +
        Math.sin(pose.time * 1.83 + i * 0.67) * 0.022 +
        assembly.ventOpen * 0.19
      );

      ctx.scale(1 - i * 0.07, 1 - i * 0.12);

      this._piece(
        ctx,
        'furnace-fin',
        [-15, -79, 46, 97],
        local,
        paintFurnaceFin
      );

      ctx.restore();
    }

    const strut = bezierPath(
      'M-56 -24 Q-72 -14 -66 14 L-49 32 L-25 18 L-27 -17 Z'
    );

    plate(ctx, strut, [-69, -25, 46, 59], 'bronze', {
      specular: 0.35,
      rimWidth: 1.11
    });

    drawMechanicalJoint(ctx, -51, 1, 15.6, 'steel', local);

    this._piece(
      ctx,
      'furnace-shell',
      [-61, -98, 132, 177],
      local,
      paintFurnaceShell,
      850000
    );

    const shell = bezierPath(
      'M-45 -39 Q-39 -79 -8 -81 ' +
      'Q27 -79 40 -46 L48 14 L38 45 ' +
      'L18 65 L-15 65 L-39 43 L-50 3 Z'
    );

    localLight(ctx, shell, [-50, -82, 101, 149], local);

    if (assembly.damage > 0.11) {
      drawFaults(
        ctx,
        shell,
        [-49, -79, 99, 145],
        assembly.damage,
        pose.seed ^ (side < 0 ? 0x31 : 0x49),
        pose.time,
        quality
      );
    }

    ctx.save();
    ctx.translate(-4, -3);

    this._piece(
      ctx,
      'furnace-ring',
      [-41, -41, 82, 82],
      local,
      (p, q) => paintRoundHousing(p, 35.4, 'brass', q)
    );

    if (!assembly.destroyed) {
      const heat = assembly.heat;

      drawConcentricHeat(
        ctx,
        24.2,
        pose.time * side + assembly.spin,
        heat,
        quality
      );

      const open = assembly.ventOpen;

      for (let i = 0; i < 8; i++) {
        ctx.save();

        ctx.rotate(i / 8 * TAU + assembly.spin * 0.18);

        const distance = 15 + open * 8.3;

        ctx.translate(0, -distance);

        const blade = bezierPath(
          'M-9 -7 L7 -8 L10 -3 L7 6 L-3 5 L-10 1 Z'
        );

        fill(
          ctx,
          blade,
          linear(ctx, -9, -7, 9, 6, [
            '#30223d',
            '#c0a075',
            '#776078',
            '#221735'
          ]),
          '#1d132e',
          0.72
        );

        line(ctx, -5.6, -5.8, 4.9, -6.1, '#ffe5a3', 0.72);

        ctx.restore();
      }

      glow(ctx, 0, 0, 48, '#ff5920', heat * 0.44);

      if (pose.charge > 0.15) {
        const energy = pose.charge * heat;

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';

        wash(ctx, 0, 0, 47, 3.3, '#ffad34', energy * 0.63);

        ctx.restore();
      }
    } else {
      fill(
        ctx,
        ellipsePath(0, 0, 25, 25),
        radial(ctx, -7, -5, 0, 0, 0, 25, [
          '#6d3034',
          '#361832',
          '#171027',
          '#0a0c22'
        ])
      );

      for (let i = 0; i < 5; i++) {
        const a = i / 5 * TAU + 0.4;

        ctx.save();
        ctx.rotate(a);

        const torn = polygonPath([
          [-5, -26],
          [2, -24],
          [8, -14],
          [1, -18],
          [-5, -15]
        ]);

        plate(ctx, torn, [-5, -26, 14, 12], 'steel', {
          specular: 0.28,
          rimWidth: 0.72
        });

        ctx.restore();
      }

      const ember = 0.37 + Math.sin(pose.time * 9.7 + side) * 0.21;

      glow(ctx, 1, 5, 21, '#ff5821', ember);
    }

    ctx.restore();

    for (let i = 0; i < 6; i++) {
      const x = -29 + i * 11.6;
      const y = 43.3 + Math.cos((i - 2.5) * 0.64) * 6.3;

      const intensity = assembly.heat * (
        0.72 + Math.sin(pose.time * 7.8 + i * 1.8) * 0.28
      );

      if (quality >= 1) {
        glow(ctx, x, y, 7.3, '#ff7127', intensity * 0.52);
      }

      line(
        ctx,
        x,
        y - 2.1,
        x,
        y + 3.2,
        alphaColor('#ffcf59', intensity),
        1.05
      );
    }

    if (assembly.destroyed || pose.collapse > 0.19) {
      const intensity = assembly.destroyed ? 0.71 : pose.collapse;

      for (let i = 0; i < (quality >= 2 ? 5 : 3); i++) {
        const t = wrap(
          pose.time * 0.64 + i * 0.23 + (side > 0 ? 0.21 : 0),
          1
        );

        const x = 8 + Math.sin(i * 2.11 + t * 3) * 21;
        const y = -19 - t * 81;
        const radius = 9 + t * 27;

        wash(
          ctx,
          x,
          y,
          radius,
          radius * 1.17,
          i % 2 ? '#342342' : '#8d5371',
          intensity * Math.sin(t * Math.PI) * 0.44,
          -0.13
        );
      }
    }

    ctx.restore();
  }

  drawHeart(ctx, pose, intensity = 1, light = {}) {
    const component = pose.heartComponent;

    if (isDetached(component)) return;

    const quality = light.quality ?? 3;

    const opened = clamp(
      pose.heartOpen + pose.collapse * 0.78,
      0,
      1
    );

    const damage = componentDamage(component);

    const heartLight = {
      ...light,
      flash: Math.max(light.flash ?? 0, componentFlash(component))
    };

    ctx.save();

    ctx.translate(pose.heart.x, pose.heart.y);

    const shell = ellipsePath(0, 0, 62.2, 62.2);

    plate(ctx, shell, [-62.2, -62.2, 124.4, 124.4], 'bronze', {
      specular: 0.45,
      rimWidth: 1.79,
      outlineWidth: 1.48
    });

    this._piece(
      ctx,
      'crucible-frame',
      [-66, -66, 132, 132],
      heartLight,
      (p, q) => {
        paintRoundHousing(p, 57, CROWN_GOLD, q);

        paintRibbedArc(
          p,
          0,
          0,
          48.2,
          q >= 2 ? 28 : 18,
          0,
          TAU,
          'steel'
        );

        for (let i = 0; i < 8; i++) {
          const a = i / 8 * TAU + 0.39;

          const x = Math.cos(a) * 58;
          const y = Math.sin(a) * 58;

          drawMechanicalJoint(p, x, y, 5.3, 'brass', { quality: q });
        }
      }
    );

    ctx.save();

    const throat = ellipsePath(0, 0, 43.3, 43.3);
    ctx.clip(throat);

    drawConcentricHeat(
      ctx,
      43.3,
      pose.time * 1.37,
      intensity,
      quality
    );

    ctx.rotate(pose.spin);

    for (let i = 0; i < 12; i++) {
      ctx.save();

      ctx.rotate(i / 12 * TAU);

      const vane = bezierPath(
        'M-6 -43 Q6 -44 12 -38 ' +
        'Q18 -29 12 -21 L6 -18 ' +
        'Q8 -30 -6 -43 Z'
      );

      fill(
        ctx,
        vane,
        linear(ctx, -6, -43, 11, -19, [
          '#661a28',
          '#ca4e20',
          '#ffb234',
          '#ffe275'
        ]),
        '#722027',
        0.81
      );

      stroke(ctx, 'M-2 -41 Q12 -34 9 -23', '#fff19c', 0.79);

      ctx.restore();
    }

    ctx.restore();

    const corePulse = 0.5 + 0.5 * Math.sin(
      pose.time * (6.87 + pose.phase * 1.6)
    );

    const centralRadius = 18.4 + corePulse * 2.2;

    fill(
      ctx,
      ellipsePath(0, 0, centralRadius, centralRadius),
      radial(
        ctx,
        -4,
        -4,
        0,
        0,
        0,
        centralRadius,
        [
          '#ffffff',
          '#fffed7',
          '#fff076',
          '#ffac28',
          '#f5521d'
        ]
      ),
      '#fff0a1',
      1.04
    );

    const whiteRadius = 7.2 + corePulse * 2.6;

    fill(
      ctx,
      ellipsePath(0, 0, whiteRadius, whiteRadius),
      '#fffbed'
    );

    const irisRotation = -pose.spin * 0.47;

    for (let i = 0; i < 6; i++) {
      const a = i / 6 * TAU + irisRotation;

      arc(
        ctx,
        0,
        0,
        39.4,
        a,
        a + 0.68,
        '#ffdb78',
        1.91
      );

      arc(
        ctx,
        0,
        0,
        41.1,
        a,
        a + 0.68,
        '#fff3b8',
        0.64
      );
    }

    for (const side of [-1, 1]) {
      ctx.save();

      ctx.scale(side, 1);
      ctx.translate(-opened * 24.6 + 1.8, 0);
      ctx.rotate(-opened * 0.16);

      this._piece(
        ctx,
        'heart-shutter',
        [-64, -63, 73, 126],
        heartLight,
        paintHeartShutter
      );

      ctx.restore();
    }

    if (opened < 0.97) {
      for (const side of [-1, 1]) {
        const x = side * (12.8 + opened * 18.4);
        const r = 5.9;

        drawMechanicalJoint(ctx, x, -43, r, 'brass', heartLight);
        drawMechanicalJoint(ctx, x, 43, r, 'brass', heartLight);
      }
    }

    if (heartLight.flash > 0.01) {
      ctx.save();
      ctx.clip(shell);
      ctx.globalCompositeOperation = 'screen';

      wash(ctx, 0, 0, 73, 73, '#fff5d2', heartLight.flash * 0.92);

      ctx.restore();
    }

    const halo = intensity * (0.26 + opened * 0.51);

    glow(ctx, 0, 0, 87, '#ff6120', halo * 0.51);
    glow(ctx, 0, 0, 46, '#ffb638', halo * 0.44);

    if (opened > 0.28 || pose.collapse > 0.1) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      wash(ctx, 0, 0, 100, 3.6, '#ffaf32', halo * 0.32);
      wash(ctx, 0, 0, 37, 1.37, '#fff6bc', halo * 0.46);

      ctx.restore();
    }

    if (damage > 0.19) {
      const outer = new Path2D();

      outer.arc(0, 0, 61, 0, TAU);
      outer.arc(0, 0, 43.5, 0, TAU, true);

      drawFaults(
        ctx,
        outer,
        [-61, -61, 122, 122],
        damage,
        pose.seed ^ 0xaa63,
        pose.time,
        quality
      );
    }

    ctx.restore();
  }

  drawEye(ctx, pose, phase = 0, light = {}) {
    const component = pose.eyeComponent;

    if (isDetached(component)) return;

    const quality = light.quality ?? 3;

    const damage = componentDamage(component);
    const rotation = pose.time * (0.31 + phase * 0.13);

    const eyeLight = {
      ...light,
      flash: Math.max(light.flash ?? 0, componentFlash(component))
    };

    ctx.save();

    ctx.translate(pose.eye.x, pose.eye.y);

    this._piece(
      ctx,
      'eye-housing',
      [-65, -65, 130, 130],
      eyeLight,
      (p, q) => {
        const housing = ellipsePath(0, 0, 55.6, 54.1);

        plate(
          p,
          housing,
          [-55.6, -54.1, 111.2, 108.2],
          AMETHYST,
          {
            specular: 0.47,
            rimWidth: 1.72,
            outlineWidth: 1.57
          }
        );

        paintRoundHousing(p, 49.2, CROWN_GOLD, q);

        for (let i = 0; i < 12; i++) {
          const a = i / 12 * TAU;

          const x = Math.cos(a) * 52;
          const y = Math.sin(a) * 51;

          drawMechanicalJoint(p, x, y, 3.9, 'brass', { quality: q });
        }

        arc(p, 0, 0, 53.2, -2.91, -0.52, '#f1c2e7', 1.07);
        arc(p, 0, 0, 51.1, 0.32, 2.63, '#392153', 1.19);
      }
    );

    const outer = ellipsePath(0, 0, 55, 54);

    localLight(ctx, outer, [-55, -54, 110, 108], eyeLight);

    const open = pose.eyeOpen;

    for (let i = 0; i < 16; i++) {
      const a = i / 16 * TAU + rotation;
      const strength = 0.51 + pose.charge * 0.41 +
        Math.sin(i * 1.31 + pose.time * 3.9) * 0.14;

      arc(
        ctx,
        0,
        0,
        40.9,
        a,
        a + 0.17,
        alphaColor(i % 4 === 0 ? '#fff4a4' : '#ff8b2d', strength),
        2.4
      );
    }

    const color = phase >= 2
      ? '#ff4827'
      : pose.charge > 0.55
        ? '#ff972c'
        : '#ff6428';

    const intensity = 0.73 +
      pose.pulse * 0.18 +
      pose.charge * 0.92 +
      pose.collapse * 0.43;

    drawOpticalLens(
      ctx,
      0,
      0,
      30.7,
      color,
      intensity,
      {
        quality,
        gazeX: pose.gazeX,
        gazeY: pose.gazeY,
        phase: -rotation * 2.1,
        open,
        slit: phase >= 1
      }
    );

    ctx.save();

    const aperture = ellipsePath(0, 0, 35.6, 35.6);
    ctx.clip(aperture);

    for (let i = 0; i < 12; i++) {
      ctx.save();

      ctx.rotate(i / 12 * TAU + open * 0.43);

      const inner = lerp(1.9, 30.7, open);

      const blade = bezierPath(
        `M-12 -41 L10 -42 L18 ${-inner - 6} ` +
        `Q12 ${-inner - 1} 3 ${-inner} ` +
        `L-10 ${-inner - 4} Z`
      );

      fill(
        ctx,
        blade,
        linear(ctx, -12, -41, 13, -inner, [
          '#211a37',
          '#97879c',
          '#d5c3b7',
          '#665271',
          '#31203d'
        ]),
        '#100c28',
        0.86
      );

      line(
        ctx,
        3,
        -inner - 0.5,
        13,
        -inner - 4.4,
        '#ffe3a1',
        0.72
      );

      ctx.restore();
    }

    ctx.restore();

    const guard = bezierPath(
      'M-48 -27 Q-31 -50 0 -51 ' +
      'Q31 -50 48 -27 L44 -21 ' +
      'Q26 -38 0 -39 Q-26 -38 -44 -21 Z'
    );

    plate(ctx, guard, [-48, -51, 96, 31], CERAMIC, {
      specular: 0.44,
      specularAngle: -0.19,
      rimWidth: 1.32
    });

    stroke(ctx, 'M-39 -30 Q0 -57 39 -30', '#fff8dc', 0.87);

    if (pose.charge > 0.02) {
      const power = pose.charge;

      for (let i = 0; i < 4; i++) {
        const a = -pose.time * 2.93 + i / 4 * TAU;

        arc(
          ctx,
          0,
          0,
          45.1,
          a,
          a + 0.34,
          alphaColor('#ffdf68', power),
          2.09
        );
      }

      glow(ctx, 0, 0, 76, '#ff5b20', power * 0.57);

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      wash(ctx, 0, 0, 83, 3.1, '#ffb63b', power * 0.68);
      wash(ctx, 0, 0, 37, 1.13, '#fff8cf', power * 0.78);

      ctx.restore();
    }

    if (damage > 0.21) {
      const outerRing = new Path2D();

      outerRing.arc(0, 0, 55, 0, TAU);
      outerRing.arc(0, 0, 34.7, 0, TAU, true);

      drawFaults(
        ctx,
        outerRing,
        [-55, -55, 110, 110],
        damage,
        pose.seed ^ 0xa17,
        pose.time,
        quality
      );
    }

    ctx.restore();
  }

  drawEnergySweep(ctx, beam, frame = {}) {
    if (!beam || beam.visible === false || beam.removed) return;

    const time = timeOf(frame);
    const quality = qualityOf(frame);
    const { x0, y0, x1, y1 } = beamEndpoints(beam);

    const dx = x1 - x0;
    const dy = y1 - y0;
    const distance = Math.hypot(dx, dy);

    if (distance < 0.01) return;

    const angle = Math.atan2(dy, dx);
    const width = Math.max(0.7, beam.width ?? (beam.radius * 2 || 9));

    const state = normalizedName(beam.state ?? beam.phase ?? beam.kind);

    const warning = Boolean(
      beam.warning ||
      beam.telegraph === true ||
      state.includes('telegraph') ||
      state.includes('warning') ||
      state.includes('charge')
    );

    const strength = beamStrength(beam);

    if (strength <= 0.001) return;

    const cool = beam.element === 'electric' || beam.cool;

    const color = beam.color ?? (cool ? '#59ceff' : '#ff4127');
    const inner = beam.innerColor ?? (cool ? '#b8faff' : '#ffbe3c');
    const core = beam.coreColor ?? '#fffbe2';

    const seed = beam.seed ?? 0x4b11;

    ctx.save();

    ctx.translate(x0, y0);
    ctx.rotate(angle);
    ctx.globalAlpha *= strength;

    if (warning) {
      const pulse = 0.54 + 0.46 * Math.sin(time * 14.6);

      const progress = saturate(
        beam.progress ??
        beam.telegraphProgress ??
        (beam.age ?? 0) / Math.max(0.01, beam.duration ?? 0.74)
      );

      ctx.save();

      const spread = width * (0.84 + (1 - progress) * 1.36);

      ctx.globalCompositeOperation = 'lighter';

      const washGradient = linear(ctx, 0, -spread, 0, spread, [
        [0, alphaColor(color, 0)],
        [0.5, alphaColor(color, 0.12 + progress * 0.14)],
        [1, alphaColor(color, 0)]
      ]);

      ctx.fillStyle = washGradient;
      ctx.fillRect(0, -spread, distance, spread * 2);

      ctx.setLineDash([13, 10]);
      ctx.lineDashOffset = -time * 72;

      line(
        ctx,
        0,
        0,
        distance,
        0,
        alphaColor(inner, 0.49 + pulse * 0.43),
        Math.max(0.76, width * 0.14)
      );

      ctx.setLineDash([]);

      for (const sign of [-1, 1]) {
        line(
          ctx,
          0,
          sign * spread * 0.47,
          distance,
          sign * spread * 0.47,
          alphaColor(color, 0.19 + progress * 0.22),
          0.67
        );
      }

      ctx.restore();

      const targetRadius = width * (1.2 + (1 - progress) * 1.38);

      for (let i = 0; i < 4; i++) {
        const a = time * 2.9 + i / 4 * TAU;

        arc(
          ctx,
          distance,
          0,
          targetRadius,
          a,
          a + 0.82,
          alphaColor(inner, 0.56 + pulse * 0.37),
          1.34
        );
      }

      glow(ctx, 0, 0, width * 3.6, color, 0.37 + progress * 0.5);
      glow(ctx, distance, 0, width * 2.9, color, pulse * 0.34);

      ctx.restore();

      return;
    }

    const pulse = 0.88 + Math.sin(time * 43.6 + seed) * 0.08 +
      Math.sin(time * 71.2) * 0.04;

    const r = width * 0.5 * pulse;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    const haloWidth = width * (quality >= 2 ? 3.9 : 2.8);

    ctx.fillStyle = linear(ctx, 0, -haloWidth, 0, haloWidth, [
      [0, alphaColor(color, 0)],
      [0.18, alphaColor(color, 0.045)],
      [0.38, alphaColor(color, 0.23)],
      [0.5, alphaColor(inner, 0.68)],
      [0.62, alphaColor(color, 0.23)],
      [0.82, alphaColor(color, 0.045)],
      [1, alphaColor(color, 0)]
    ]);

    ctx.fillRect(0, -haloWidth, distance, haloWidth * 2);

    const outer = polygonPath([
      [0, -r * 1.51],
      [distance, -r * 1.12],
      [distance, r * 1.12],
      [0, r * 1.51]
    ]);

    fill(
      ctx,
      outer,
      linear(ctx, 0, -r * 1.5, 0, r * 1.5, [
        alphaColor(color, 0.32),
        color,
        inner,
        color,
        alphaColor(color, 0.32)
      ])
    );

    line(ctx, 0, 0, distance, 0, inner, r * 1.44);
    line(ctx, 0, 0, distance, 0, core, Math.max(0.91, r * 0.69));

    if (quality >= 1) {
      const count = clamp(Math.floor(distance / 51), 3, 26);

      for (let i = 0; i < count; i++) {
        const u = wrap(
          i / count + time * 1.87 + seed * 0.000031,
          1
        );

        const x = distance * u;
        const y = Math.sin(i * 3.9 + time * 17.4) * r * 0.81;
        const length = lerp(7, 27, (i % 4) / 3);

        line(
          ctx,
          Math.max(0, x - length),
          y,
          x,
          y,
          alphaColor(core, 0.37 + 0.41 * Math.sin(u * Math.PI)),
          Math.max(0.51, width * 0.086)
        );
      }
    }

    if (quality >= 2) {
      for (const sign of [-1, 1]) {
        const path = new Path2D();
        const count = clamp(Math.floor(distance / 20), 4, 42);

        for (let i = 0; i <= count; i++) {
          const u = i / count;

          const y = sign * r * (
            1.17 +
            Math.sin(i * 1.74 + time * 27.1) * 0.31 +
            Math.cos(i * 2.13 + time * 16.9) * 0.19
          );

          if (i === 0) path.moveTo(0, y);
          else path.lineTo(distance * u, y);
        }

        stroke(ctx, path, alphaColor(inner, 0.61), 0.73);
      }
    }

    wash(ctx, 0, 0, width * 4.3, width * 3.2, color, 0.82);
    wash(ctx, distance, 0, width * 3.1, width * 2.5, inner, 0.81);

    for (const x of [0, distance]) {
      fill(
        ctx,
        ellipsePath(x, 0, width * 0.91, width * 0.79),
        radial(ctx, x, 0, 0, x, 0, width, [
          '#ffffff',
          core,
          inner,
          alphaColor(color, 0)
        ])
      );
    }

    ctx.restore();

    const impact = beam.impact !== false;

    if (impact) {
      const count = quality >= 2 ? 12 : 6;

      for (let i = 0; i < count; i++) {
        const a = i / count * TAU +
          Math.sin(i * 4.93 + seed) * 0.21;

        const t = wrap(time * 4.9 + i * 0.317, 1);
        const reach = width * (1.46 + t * 2.4);

        line(
          ctx,
          distance + Math.cos(a) * reach * 0.46,
          Math.sin(a) * reach * 0.46,
          distance + Math.cos(a) * reach,
          Math.sin(a) * reach,
          alphaColor(i % 2 ? inner : core, 1 - t),
          0.61 + (1 - t) * 1.2
        );
      }
    }

    ctx.restore();
  }

  drawDamage(ctx, boss, pose, frame = {}) {
    const quality = qualityOf(frame);
    const damage = Math.max(pose.damage, pose.collapse);

    if (damage < 0.13 && pose.flash < 0.01) return;

    const rng = createRng(pose.seed ^ 0x6b371);

    const sites = [
      [-101, -288],
      [89, -238],
      [-73, -174],
      [75, -132],
      [24, -319],
      [-42, -227],
      [-89, -96],
      [49, -272],
      [25, -123],
      [-13, -347]
    ];

    const count = Math.min(
      sites.length,
      Math.floor(damage * 11) + (pose.collapse > 0 ? 2 : 0)
    );

    for (let i = 0; i < count; i++) {
      const [x, y] = sites[i];

      const phase = rng.range(0, TAU);
      const rate = rng.range(0.6, 1.3);
      const size = rng.range(0.77, 1.38);

      const pulse = 0.5 + 0.5 * Math.sin(
        pose.time * (9.1 + rate * 3) + phase
      );

      const strength = damage *
        (0.46 + pulse * 0.54);

      wash(ctx, x, y, 17 * size, 12 * size, '#25102d', damage * 0.64);

      const scar = new Path2D();

      scar.moveTo(x - 7 * size, y + 2);
      scar.lineTo(x - 3, y - 3 * size);
      scar.lineTo(x + 1, y + 0.7);
      scar.lineTo(x + 4, y - 5);
      scar.lineTo(x + 8 * size, y - 3);

      stroke(ctx, scar, '#140c25', 3.1);
      stroke(ctx, scar, alphaColor('#ff9a32', strength), 1.31);

      glow(ctx, x, y, 18 * size, '#ff6824', strength * 0.53);

      if (quality >= 1 && damage > 0.32) {
        const n = quality >= 2 ? 4 : 2;

        for (let j = 0; j < n; j++) {
          const t = wrap(
            pose.time * rate * 0.68 + j / n + phase,
            1
          );

          const radius = (5 + t * 19) * size;

          const px = x + Math.sin(phase + t * 4.1) * t * 14;
          const py = y - t * 58 * size;

          wash(
            ctx,
            px,
            py,
            radius,
            radius * 1.28,
            j % 2 ? '#40243e' : '#8e515d',
            Math.sin(t * Math.PI) * damage * 0.32,
            -0.14
          );
        }
      }

      if (quality >= 2 && pulse > 0.69) {
        for (let j = 0; j < 3; j++) {
          const t = wrap(pose.time * 4.13 + phase + j * 0.31, 1);
          const a = -HALF_PI + Math.sin(j * 3.14 + phase) * 1.3;
          const distance = t * 25 * size;

          const px = x + Math.cos(a) * distance;
          const py = y + Math.sin(a) * distance + 11 * t * t;

          line(
            ctx,
            px,
            py,
            px - Math.cos(a) * 4,
            py - Math.sin(a) * 4,
            alphaColor('#ffdf76', (1 - t) * damage),
            0.93
          );
        }
      }
    }

    if (pose.collapse > 0.02) {
      const collapse = pose.collapse;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      const points = [
        [-118, -255, 0.07],
        [127, -218, 0.19],
        [-51, -300, 0.31],
        [56, -158, 0.43],
        [3, -245, 0.57],
        [-11, -134, 0.68]
      ];

      for (const [x, y, delay] of points) {
        const t = (collapse - delay) / 0.29;

        if (t < 0 || t > 1) continue;

        const amplitude = Math.sin(t * Math.PI);
        const radius = 18 + smootherstep(0, 1, t) * 73;

        wash(ctx, x, y, radius, radius, '#ff5c1d', amplitude * 0.67);
        wash(ctx, x, y, radius * 0.52, radius * 0.52, '#ffc239', amplitude * 0.86);

        if (t < 0.58) {
          fill(
            ctx,
            ellipsePath(x, y, radius * 0.21, radius * 0.19),
            alphaColor('#fff9cf', amplitude)
          );
        }
      }

      ctx.restore();
    }

    if (pose.flash > 0.02) {
      ctx.save();
      ctx.globalCompositeOperation = 'screen';

      wash(
        ctx,
        pose.heart.x,
        pose.heart.y,
        143,
        133,
        '#fff1b8',
        pose.flash * 0.34
      );

      ctx.restore();
    }
  }

  drawFragment(ctx, fragment, light = {}) {
    if (!fragment) return;

    const kind = fragment.part ??
      fragment.piece ??
      fragment.kind ??
      'mantle';

    const width = Math.max(1, fragment.width ?? fragment.size ?? 43);
    const height = Math.max(1, fragment.height ?? fragment.size ?? 37);

    const material = fragment.material ?? 'brass';
    const quality = light.quality ?? this._quality;
    const seed = fragment.seed ?? 0x871;

    ctx.save();

    if (fragment.applyTransform || fragment.worldSpace) {
      ctx.translate(fragment.x ?? 0, fragment.y ?? 0);
      ctx.rotate(fragment.rotation ?? fragment.angle ?? 0);
    }

    const flip = Math.max(0.12, Math.abs(fragment.tumble ?? fragment.flip ?? 1));

    ctx.scale(width / 60 * flip, height / 60);

    this._piece(
      ctx,
      `fragment:${kind}:${material}:${seed & 7}`,
      [-39, -39, 78, 78],
      { ...light, quality },
      (p, q) => {
        if (kind === 'eye') {
          paintRoundHousing(p, 29, 'brass', q);

          drawOpticalLens(p, 0, 0, 17, '#ff7730', 0.63, {
            quality: q
          });

          return;
        }

        if (kind === 'heart' || kind === 'furnace') {
          paintRoundHousing(p, 29, 'bronze', q);
          drawConcentricHeat(p, 19, 0.7, 0.83, q);

          return;
        }

        if (kind === 'gear' || kind === 'ring') {
          paintRoundHousing(p, 28, material, q);

          paintRibbedArc(p, 0, 0, 21.8, 12, 0, TAU, 'brass');

          fill(
            p,
            ellipsePath(0, 0, 13.2, 13.2),
            '#0e0f29',
            '#b79865',
            1.08
          );

          return;
        }

        if (kind === 'pipe') {
          pipe(
            p,
            'M-24 27 Q-28 -8 -12 -18 Q4 -28 24 -16',
            14,
            material
          );

          drawMechanicalJoint(p, -22, 20, 9.1, 'brass', { quality: q });
          drawMechanicalJoint(p, 21, -17, 8.1, 'steel', { quality: q });

          return;
        }

        if (kind === 'column' || kind === 'spire') {
          const cylinder = roundedPath(-16, -29, 32, 58, 6);

          metalBand(p, cylinder, [-16, -29, 32, 58], material);

          bellows(p, 0, -18, 32, 31, 6, 'violet');

          for (const y of [-26, 13, 21]) {
            const collar = roundedPath(-21, y, 42, 7.2, 2.3);

            metalBand(p, collar, [-21, y, 42, 7.2], 'brass');
          }

          return;
        }

        if (kind === 'crown') {
          p.save();
          p.translate(0, 13);
          p.scale(0.74, 1.4);

          paintCrownDeck(p, 72, 24, 1, q);

          p.restore();

          return;
        }

        const rng = createRng(seed & 7);

        const jag = polygonPath([
          [-28, -13],
          [-18, -27],
          [5, -30],
          [24, -20],
          [30, 2],
          [19, 24],
          [4, 29],
          [-7, 22],
          [-18, rng.range(14, 26)],
          [-26, 6]
        ]);

        plate(p, jag, [-30, -30, 60, 60], material, {
          specular: 0.48,
          rimWidth: 1.71
        });

        const inset = bezierPath(
          'M-20 -12 Q-8 -23 10 -21 ' +
          'L20 -10 L16 3 L-3 12 L-19 6 Z'
        );

        plate(p, inset, [-20, -22, 40, 36], 'bronze', {
          specular: 0.38,
          rimWidth: 0.86
        });

        if (kind === 'bell' || kind === 'cheek') {
          vent(p, -12, -14, 24, 17, 5, 'steel');
        } else {
          drawMechanicalJoint(p, -2, -5, 10.3, 'brass', { quality: q });
        }

        const breakLine = bezierPath(
          'M-22 9 L-12 14 L-6 11 L-1 18 L7 14 L16 21 L22 12'
        );

        stroke(p, breakLine, '#1e112c', 2.61);

        p.save();
        p.translate(0, -1.1);
        stroke(p, breakLine, '#ffc769', 0.93);
        p.restore();

        for (const [x, y] of [[-21, -6], [17, -13], [9, 6]]) {
          stud(p, x, y, 1.74);
        }
      },
      260000
    );

    if (fragment.glow || kind === 'heart' || kind === 'eye') {
      const age = fragment.age ?? 0;
      const strength = Math.max(0, 1 - age / 1.3);

      glow(ctx, 0, 0, 42, '#ff7927', strength * 0.52);
    }

    if ((light.warmth ?? 0) > 0.11) {
      wash(
        ctx,
        5,
        14,
        29,
        16,
        light.color ?? '#ff8b35',
        light.warmth * 0.29
      );
    }

    ctx.restore();
  }

  drawFrontOcclusion(ctx, frame = {}, boss) {
    if (!boss) return null;

    const pose = this._poseFor(boss, frame);

    if (
      pose.rise <= 0.001 ||
      boss.removed ||
      boss.visible === false
    ) return pose;

    const quality = qualityOf(frame);
    const time = pose.time;

    const opening = saturate(
      boss.domeOpen ??
      boss.domeProgress ??
      boss.observatory?.openness ??
      smoothstep(0, 0.47, pose.rise)
    );

    if (opening <= 0.003) return pose;

    ctx.save();

    ctx.translate(pose.baseX, pose.floorY);
    ctx.scale(pose.scale, pose.scale);

    const rx = lerp(54, 203, opening);
    const ry = lerp(8, 21, opening);

    const lip = new Path2D();

    lip.moveTo(-rx, -2);

    lip.bezierCurveTo(
      -rx * 0.81,
      ry * 1.19,
      rx * 0.81,
      ry * 1.19,
      rx,
      -2
    );

    lip.lineTo(rx - 2, 8);

    lip.bezierCurveTo(
      rx * 0.76,
      ry * 1.91,
      -rx * 0.76,
      ry * 1.91,
      -rx + 2,
      8
    );

    lip.closePath();

    fill(
      ctx,
      lip,
      linear(ctx, 0, -2, 0, ry * 1.62, [
        [0, '#fde6ad'],
        [0.14, '#d89e53'],
        [0.32, '#886048'],
        [0.54, '#4f3650'],
        [0.79, '#251b3a'],
        [1, '#15122e']
      ]),
      '#160f2a',
      1.34
    );

    const hotRail = new Path2D();

    hotRail.moveTo(-rx + 2, -1.1);

    hotRail.bezierCurveTo(
      -rx * 0.81,
      ry * 1.13,
      rx * 0.81,
      ry * 1.13,
      rx - 2,
      -1.1
    );

    stroke(ctx, hotRail, '#6c2b31', 4.1);
    stroke(ctx, hotRail, '#ff8932', 2.14);
    stroke(ctx, hotRail, '#ffdf83', 0.86);

    const count = quality >= 2 ? 27 : 17;

    for (let i = 0; i < count; i++) {
      const u = (i + 0.5) / count;
      const x = lerp(-rx * 0.95, rx * 0.95, u);
      const curve = 1 - Math.pow(x / rx, 2);

      const y = 3.1 + ry * 0.91 * curve;

      const size = 1.3 + curve * 0.76;

      stud(ctx, x, y, size, i % 4 === 0 ? 'brass' : 'steel');

      if (i % 3 === 1) {
        const power = 0.49 +
          Math.sin(time * 5.8 - i * 0.77) * 0.31;

        fill(
          ctx,
          roundedPath(x - 3.8, y + 3.2, 7.6, 1.72, 0.61),
          alphaColor('#ff9b34', power)
        );

        if (quality >= 2) {
          glow(ctx, x, y + 3.6, 7.2, '#ff7426', power * 0.41);
        }
      }
    }

    for (const side of [-1, 1]) {
      const x = side * (rx - 3);

      ctx.save();

      ctx.translate(x, 0);
      ctx.scale(side, 1);

      const stop = bezierPath(
        'M-12 -6 L-8 -14 L11 -12 L18 -5 ' +
        'L14 9 L-7 12 L-15 6 Z'
      );

      plate(ctx, stop, [-15, -14, 34, 27], CERAMIC, {
        specular: 0.31,
        rimWidth: 1.06
      });

      drawMechanicalJoint(ctx, 1.5, -1.6, 8.3, 'brass', { quality });

      ctx.restore();
    }

    const rising = 1 - smoothstep(0.72, 1, pose.rise);

    if (rising > 0.01 || pose.collapse > 0.01) {
      const amount = Math.max(rising, pose.collapse);
      const particles = quality >= 2 ? 17 : 9;

      for (let i = 0; i < particles; i++) {
        const seed = hash32(pose.seed ^ i * 0x4a73);
        const phase = (seed & 65535) / 65535;

        const t = wrap(time * (0.67 + phase * 0.48) + phase, 1);
        const side = i % 2 === 0 ? 1 : -1;

        const x = side * rx * (0.31 + phase * 0.62) +
          Math.sin(t * 4.2 + phase * TAU) * 9;

        const y = -t * (29 + phase * 53);

        const radius = 8 + t * 23;

        wash(
          ctx,
          x,
          y,
          radius,
          radius * 1.23,
          i % 3 === 0 ? '#ffa34c' : '#b57c86',
          Math.sin(t * Math.PI) * amount * 0.31,
          side * 0.17
        );
      }
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    const power = 0.29 + pose.charge * 0.19 +
      rising * 0.23 + pose.collapse * 0.52;

    wash(
      ctx,
      0,
      ry * 0.52,
      rx * 0.93,
      12,
      '#ff6824',
      power * 0.42
    );

    wash(
      ctx,
      0,
      ry * 1.16,
      rx * 1.1,
      32,
      '#ef442d',
      power * 0.21
    );

    ctx.restore();
    ctx.restore();

    return pose;
  }

  invalidate() {
    this.cache.invalidate(this._prefix);

    this._lastBoss = null;
    this._lastPose = null;
    this._lastTime = -Infinity;
    this._lastAlpha = -1;

    this._revision++;

    return this;
  }
}