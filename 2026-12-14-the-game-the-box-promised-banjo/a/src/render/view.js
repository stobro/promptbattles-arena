import * as THREE from 'three';

import {
  TAU, DEG, clamp, saturate, lerp, smooth, smoother,
  damp, pulse, createRandom, hash32
} from '../core/math.js';

import { GAME, FLIGHT } from '../data/game.js';

import {
  getStage, sampleEnvironment
} from '../data/route.js';

import { EVENT, ENTITY_KIND } from '../sim/entities.js';

import {
  buildHollis,
  createPerformancePose,
  updatePickingPose
} from '../cast/hollis.js';

import { buildClementine } from '../cast/hound.js';

import { buildPorch } from '../cast/porch.js';

import { createSky } from '../world/sky.js';
import { createRoute } from '../world/route.js';

import {
  createFleetAssets,
  buildPickup,
  buildRecoveryTug
} from '../fleet/ships.js';

import { buildDeedholder } from '../fleet/deedholder.js';

import { createParticleEngine } from '../fx/particles.js';
import { createEffects } from '../fx/effects.js';

const V3 = THREE.Vector3;
const Q = THREE.Quaternion;
const M4 = THREE.Matrix4;

const DEFAULT_SEED = GAME.directorSeed;

const HERO_CENTER_Y = 0.867;
const EYE_HEIGHT = 1.502;
const DOG_CENTER_Y = 0.267;

const X_AXIS = new V3(1, 0, 0);
const Y_AXIS = new V3(0, 1, 0);
const Z_AXIS = new V3(0, 0, 1);

const ZERO = new V3();

function number(...values) {
  for (const value of values) {
    if (Number.isFinite(value)) return value;
  }

  return 0;
}

function objectOf(value) {
  if (value?.isObject3D) return value;

  return value?.root ??
    value?.object ??
    value?.group ??
    value?.mesh ??
    value?.model ??
    null;
}

function positionOf(value, out, fallback) {
  if (typeof value === 'function') {
    const result = value(out);

    if (result && result !== out) {
      return positionOf(result, out, fallback);
    }

    return out;
  }

  if (value?.isVector3) return out.copy(value);

  if (value?.isObject3D) {
    return value.getWorldPosition(out);
  }

  if (value?.root?.isObject3D) {
    return value.root.getWorldPosition(out);
  }

  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return out.set(
      value[0] ?? 0,
      value[1] ?? 0,
      value[2] ?? 0
    );
  }

  if (Number.isFinite(value?.x)) {
    return out.set(
      value.x, value.y ?? 0, value.z ?? 0
    );
  }

  if (value?.position) {
    return positionOf(value.position, out, fallback);
  }

  if (fallback) return positionOf(fallback, out);

  return out.set(0, 0, 0);
}

function anchorOf(source, names) {
  for (const name of names) {
    const value = source?.anchors?.[name] ??
      source?.[name];

    if (value != null) return value;
  }

  return null;
}

function makeGroup(name, parent) {
  const root = new THREE.Group();

  root.name = name;

  parent?.add(root);

  return root;
}

function disposeGeometryTree(root, includeMaterials = false) {
  if (!root) return;

  const geometries = new Set();
  const materials = new Set();

  root.traverse(object => {
    if (object.geometry) geometries.add(object.geometry);

    if (includeMaterials && object.material) {
      const list = Array.isArray(object.material)
        ? object.material : [object.material];

      for (const material of list) materials.add(material);
    }
  });

  for (const geometry of geometries) geometry.dispose();

  for (const material of materials) material.dispose();

  root.removeFromParent();
}

function qualityLevel(value) {
  const level = typeof value === 'number'
    ? value : value?.level ?? value?.detail ?? 2;

  if (typeof level === 'string') {
    if (/low|mobile/.test(level)) return 0;
    if (/medium|balanced/.test(level)) return 1;
    return 2;
  }

  return clamp(Math.round(level), 0, 2);
}

function makeFlightFrame() {
  return {
    origin: new V3(),
    right: new V3(1, 0, 0),
    forward: new V3(1, 0, 0),
    up: new V3(0, 1, 0),
    normal: new V3(0, 0, 1),
    depth: new V3(0, 0, 1),

    xAxis: new V3(1, 0, 0),
    yAxis: new V3(0, 1, 0),
    zAxis: new V3(0, 0, 1),

    matrix: new M4(),
    quaternion: new Q(),
    scale: 1
  };
}

export function mapFlightPosition(
  position,
  flightFrame,
  out = new V3()
) {
  const x = position?.x ?? position?.[0] ?? 0;
  const y = position?.y ?? position?.[1] ?? 0;
  const z = position?.z ?? position?.[2] ?? 0;

  if (!flightFrame) return out.set(x, y, z);

  if (flightFrame.matrix?.isMatrix4) {
    return out.set(x, y, z).applyMatrix4(flightFrame.matrix);
  }

  const scale = flightFrame.scale ?? 1;

  out.copy(flightFrame.origin ?? ZERO);

  out.addScaledVector(
    flightFrame.right ?? flightFrame.xAxis ?? X_AXIS,
    x * scale
  );

  out.addScaledVector(
    flightFrame.up ?? flightFrame.yAxis ?? Y_AXIS,
    y * scale
  );

  out.addScaledVector(
    flightFrame.normal ??
      flightFrame.depth ?? flightFrame.zAxis ?? Z_AXIS,
    z * scale
  );

  return out;
}

function entityKey(entity) {
  return `${entity.kind ?? 'enemy'}:${entity.id}:${entity.generation ?? 0}`;
}

// The registry owns presentation leases, never simulation handles. A pooled
// mesh is returned as soon as its simulation generation disappears.
export function createViewRegistry(fleetAssets) {
  const active = new Map();
  const seen = new Set();

  let frameIndex = 0;
  let disposed = false;

  function begin() {
    seen.clear();
    frameIndex++;
  }

  function release(record) {
    if (!record) return;

    const root = record.root;

    if (root) {
      root.visible = false;
      root.removeFromParent();
    }

    if (record.release) {
      record.release(record.view);
    } else {
      fleetAssets?.releaseView?.(record.view);
    }

    active.delete(record.key);
  }

  function acquire(entity, factory, releaseFunction) {
    if (disposed || !entity) return null;

    const key = entityKey(entity);

    seen.add(key);

    let record = active.get(key);

    if (record && record.type !== entity.type) {
      release(record);
      record = null;
    }

    if (!record) {
      const view = factory
        ? factory(entity)
        : fleetAssets.spawnView(entity.type);

      const root = objectOf(view);

      if (!root) {
        throw new Error(
          `No renderable view for ${entity.kind}:${entity.type}.`
        );
      }

      record = {
        key,
        id: entity.id,
        generation: entity.generation ?? 0,
        type: entity.type,
        kind: entity.kind,
        view,
        root,
        release: releaseFunction ?? null,
        firstFrame: frameIndex,
        lastFrame: frameIndex
      };

      active.set(key, record);
    }

    record.lastFrame = frameIndex;
    record.root.visible = true;

    return record;
  }

  function end() {
    for (const [key, record] of active) {
      if (!seen.has(key)) release(record);
    }
  }

  function reset() {
    for (const record of [...active.values()]) {
      release(record);
    }

    active.clear();
    seen.clear();
    frameIndex = 0;
  }

  function dispose() {
    if (disposed) return;

    reset();
    disposed = true;
  }

  return {
    active,
    begin,
    acquire,
    get: acquire,
    release,
    end,
    reset,
    dispose,

    getById(id) {
      for (const record of active.values()) {
        if (record.id === id) return record;
      }

      return null;
    },

    get count() { return active.size; },
    get frame() { return frameIndex; }
  };
}

export function resolvePerformancePose(
  snapshot,
  presentation = {},
  musicEvents = [],
  out = createPerformancePose()
) {
  const hero = snapshot.hero ?? {};
  const dog = snapshot.dog ?? {};
  const special = snapshot.special ?? {};

  const phase = snapshot.phase ?? presentation.phase ?? 'title';

  const t = snapshot.simulationTime ?? snapshot.time ?? 0;

  const flight = number(
    snapshot.flight, presentation.flight, 0
  );

  const portrait = phase === 'title' ||
    phase === 'epilogue' || phase === 'victory';

  const aiming = !portrait && (
    phase === 'stage' ||
    phase === 'boss' ||
    phase === 'crossing'
  );

  const launch = phase === 'launch';
  const capture = phase === 'capture';

  const speed = number(
    snapshot.speedNormalized, flight, 0
  );

  const aimAngle = clamp(
    hero.aimAngle ?? 0, -1.09, 1.09
  );

  const targetX = number(
    hero.targetX, hero.muzzleX,
    (hero.x ?? 0) + 5
  );

  const targetY = number(
    hero.targetY, hero.muzzleY,
    (hero.y ?? 0) + 0.31
  );

  const glance = presentation.hero === 'glance' ||
    presentation.cueId === 'snag';

  const squinting = presentation.hero === 'squint' ||
    presentation.cueId === 'unimpressed';

  const specialProgress = special.active
    ? saturate(special.progress ?? 0) : 0;

  const strum = special.active
    ? pulse(specialProgress, 0.17, 0.17) : 0;

  const recoil = clamp(hero.recoil ?? 0, 0, 1);

  const pick = clamp(
    Math.max(
      hero.picking ?? 0,
      presentation.muzzleFlash ?? 0,
      musicEvents.length ? 0.79 : 0
    ),
    0, 1
  );

  const wind = number(
    presentation.wind,
    flight * 0.93,
    0
  );

  const gazeX = glance
    ? 0.91
    : aiming
      ? clamp(
          0.57 + Math.cos(aimAngle) * 0.21,
          -1, 1
        )
      : portrait
        ? 0.13 + Math.sin(t * 0.47) * 0.091
        : 0.43;

  const gazeY = glance
    ? -0.19
    : aiming
      ? clamp(
          Math.sin(aimAngle) * 0.83 - 0.071,
          -0.83, 0.83
        )
      : portrait
        ? -0.31 + Math.sin(t * 0.73) * 0.057
        : 0.037;

  const pose = out;

  Object.assign(pose, {
    time: t,
    simulationTime: t,
    presentationTime:
      presentation.presentationTime ?? snapshot.presentationTime ?? t,

    phase,
    mode: snapshot.mode,
    state: hero.state ?? phase,
    action: presentation.hero ?? hero.behavior ?? 'picking',

    portrait,
    resting: portrait,
    playing: !hero.dead,
    aiming,
    firing: Boolean(hero.fireHeld),
    fireHeld: Boolean(hero.fireHeld),

    flight,
    flightAmount: flight,
    speed,
    speedNormalized: speed,

    bank: hero.bank ?? 0,
    pitch: hero.pitch ?? 0,
    vx: hero.vx ?? 0,
    vy: hero.vy ?? 0,
    ax: hero.ax ?? 0,
    ay: hero.ay ?? 0,

    steeringX: hero.steeringX ?? 0,
    steeringY: hero.steeringY ?? 0,

    lean: clamp(
      (hero.vx ?? 0) * 0.027 -
      flight * 0.037 +
      strum * 0.071,
      -0.19, 0.19
    ),

    recoil,
    impact: hero.impact ?? 0,
    hitFlash: hero.hitFlash ?? 0,

    aim: aimAngle,
    aimAngle,
    aimX: Math.cos(aimAngle),
    aimY: Math.sin(aimAngle),

    targetX,
    targetY,
    targetId: hero.targetId ?? null,

    gazeX,
    gazeY,
    lookX: gazeX,
    lookY: gazeY,

    headYaw: glance ? 0.23 :
      aiming ? 0.117 + aimAngle * 0.039 : 0.037,

    headPitch: aiming
      ? -aimAngle * 0.13
      : portrait ? 0.071 : 0.019,

    squint: squinting
      ? 0.79
      : aiming
        ? 0.23 + Math.min(0.29, flight * 0.13)
        : 0.057,

    brow: squinting ? -0.43 : glance ? 0.23 : -0.071,

    blink: 0,
    glance: glance ? 1 : 0,
    unimpressed: squinting ? 1 : 0,

    breath: Math.sin(t * 1.63) * 0.5 + 0.5,
    breathing: Math.sin(t * 1.63),

    picking: pick,
    pick,
    pickStrength: pick,
    pluck: pick,

    lastString: hero.lastString ?? 0,
    shotIndex: hero.shotIndex ?? 0,
    lastShotTime: hero.lastShotTime ?? -100,

    wind,
    windStrength: wind,
    windX: -1,
    windY: clamp(-(hero.vy ?? 0) * 0.073, -0.47, 0.47),
    windZ: -0.13,

    launch: launch ? snapshot.launchProgress ?? 0 : 0,
    capture: capture ? 1 : 0,
    tension: presentation.tension ?? 0,
    boost: presentation.boost ?? 0,

    special: special.active ? specialProgress : 0,
    specialActive: Boolean(special.active),
    specialProgress,
    longRest: special.active ? specialProgress : 0,
    strum,

    fetch: dog.fetching ? dog.fetchProgress : 0,
    dogFetching: Boolean(dog.fetching),

    notes: musicEvents,
    musicEvents
  });

  if (pose.gaze?.isVector2 || pose.gaze?.isVector3) {
    if (pose.gaze.isVector3) {
      pose.gaze.set(gazeX, gazeY, 1);
    } else {
      pose.gaze.set(gazeX, gazeY);
    }
  } else {
    pose.gaze ??= {};

    if (typeof pose.gaze === 'object') {
      pose.gaze.x = gazeX;
      pose.gaze.y = gazeY;
      pose.gaze.z = 1;
    }
  }

  if (pose.target?.isVector3) {
    pose.target.set(
      targetX - (hero.x ?? 0),
      targetY - (hero.y ?? 0),
      1
    );
  }

  return pose;
}

function buildMinePrototype() {
  const root = makeGroup('Bell • released resonator mine');

  const brass = new THREE.MeshStandardMaterial({
    color: 0xdca45f,
    roughness: 0.31,
    metalness: 0.79
  });

  const enamel = new THREE.MeshStandardMaterial({
    color: 0x783b49,
    roughness: 0.29,
    metalness: 0.47
  });

  const dark = new THREE.MeshStandardMaterial({
    color: 0x25354e,
    roughness: 0.43,
    metalness: 0.73
  });

  const hot = new THREE.MeshStandardMaterial({
    color: 0xff7043,
    emissive: 0xff3617,
    emissiveIntensity: 3.71,
    metalness: 0.19,
    roughness: 0.23
  });

  const profile = [
    [0.017, -0.153],
    [0.079, -0.137],
    [0.111, -0.091],
    [0.129, -0.031],
    [0.119, 0.023],
    [0.091, 0.079],
    [0.071, 0.119],
    [0.039, 0.139],
    [0.013, 0.143]
  ].map(([r, y]) => new THREE.Vector2(r, y));

  const body = new THREE.Mesh(
    new THREE.LatheGeometry(profile, 24),
    enamel
  );

  body.rotation.x = Math.PI * 0.5;

  root.add(body);

  const rimGeometry = new THREE.TorusGeometry(
    0.119, 0.013, 8, 32
  );

  const outerGeometry = new THREE.TorusGeometry(
    0.163, 0.009, 8, 32
  );

  const rim = new THREE.Mesh(rimGeometry, brass);
  const outer = new THREE.Mesh(outerGeometry, dark);

  root.add(rim, outer);

  const luminous = new THREE.Mesh(
    new THREE.TorusGeometry(0.071, 0.013, 7, 24),
    hot
  );

  luminous.position.z = 0.113;
  luminous.name = 'Mine • warning iris';

  root.add(luminous);

  const finShape = new THREE.Shape();

  finShape.moveTo(-0.023, 0.091);
  finShape.lineTo(0.023, 0.091);
  finShape.lineTo(0.039, 0.171);
  finShape.lineTo(0.009, 0.231);
  finShape.lineTo(-0.013, 0.207);
  finShape.lineTo(-0.031, 0.151);
  finShape.closePath();

  const finGeometry = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.029,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: 0.005,
    bevelThickness: 0.005,
    curveSegments: 8
  });

  for (let i = 0; i < 8; i++) {
    const fin = new THREE.Mesh(
      finGeometry, i % 2 ? brass : dark
    );

    fin.rotation.z = i / 8 * TAU;
    fin.position.z = -0.013;

    root.add(fin);
  }

  return root;
}

function createClonePool(prototype) {
  const free = [];
  const all = new Set();

  function acquire() {
    let root = free.pop();

    if (!root) {
      root = prototype.clone(true);
      all.add(root);
    }

    root.visible = true;
    root.position.set(0, 0, 0);
    root.quaternion.identity();
    root.scale.copy(prototype.scale);

    return root;
  }

  function release(root) {
    if (!root) return;

    root.visible = false;
    root.removeFromParent();

    if (!free.includes(root)) free.push(root);
  }

  function dispose() {
    for (const root of all) {
      root.removeFromParent();
    }

    all.clear();
    free.length = 0;
  }

  return { prototype, acquire, release, dispose };
}

function makeAnchors(flightFrame) {
  const heroCenter = new V3();
  const face = new V3();
  const muzzle = new V3();

  const dogFocus = new V3();
  const dogMouth = new V3();

  const bossFocus = new V3();
  const hook = new V3();
  const tug = new V3();

  return {
    flightFrame,

    heroCenter,
    heroFocus: heroCenter,
    hollisFocus: heroCenter,
    hero: heroCenter,
    player: heroCenter,

    face,
    faceFocus: face,
    eyes: face,
    headFocus: face,
    head: face,

    muzzle,
    banjoMuzzle: muzzle,
    instrument: muzzle,

    dogFocus,
    dogCenter: dogFocus,
    clementine: dogFocus,
    dog: dogFocus,

    dogMouth,
    mouth: dogMouth,
    mouthAnchor: dogMouth,

    bossFocus,
    bossCenter: bossFocus,
    deedholder: bossFocus,
    boss: bossFocus,

    hook,
    hookFocus: hook,
    recoveryHook: hook,

    tug,
    tugHook: tug,
    recoveryTug: tug,
    netOrigin: tug,

    lantern: new V3(),
    porchCenter: new V3(),
    chair: new V3(),
    dogHome: new V3(),
    target: new V3(),
    sun: new V3(),

    upper: new V3(),
    lower: new V3(),
    core: new V3()
  };
}

export function createView(
  pipeline,
  materials,
  options = {}
) {
  const scene = pipeline.scene;
  const renderer = pipeline.renderer;
  const camera = pipeline.camera;

  const seed = options.seed ?? DEFAULT_SEED;

  const root = makeGroup(
    'Nine More Minutes • performance and flight',
    scene
  );

  const vehicle = makeGroup(
    'Hollis Rusk • surviving front porch',
    root
  );

  const vehicleBank = makeGroup(
    'Porch • inertial flight mount',
    vehicle
  );

  const detachedDog = makeGroup(
    'Clementine • flight trajectory',
    root
  );

  const fleetRoot = makeGroup(
    'Meridian Trust • local collection office',
    root
  );

  const pickupRoot = makeGroup(
    'Upgrades • useful salvage',
    root
  );

  const hazardRoot = makeGroup(
    'Bell • resonator pods',
    root
  );

  const bossMount = makeGroup(
    'The Deedholder • orbital position',
    root
  );

  const tugMount = makeGroup(
    'Meridian Trust • recovery tug approach',
    root
  );

  const flightFrame = makeFlightFrame();
  const anchors = makeAnchors(flightFrame);

  const pose = createPerformancePose();

  const temp = new V3();
  const tempB = new V3();
  const tempC = new V3();

  const homePosition = new V3();
  const homeQuaternion = new Q();
  const homeScale = new V3();

  const flightQuaternion = new Q();
  const dogQuaternion = new Q();
  const offsetQuaternion = new Q();

  const mappedPosition = new V3();

  const musicNotes = [];
  const liveNotes = [];

  const pickupPools = new Map();
  const pickupPrototypes = new Map();

  let porch = null;
  let hollis = null;
  let clementine = null;

  let heroSocket = null;
  let dogSocket = null;
  let dogHomeSocket = null;

  let sky = null;
  let route = null;
  let fleet = null;
  let registry = null;
  let deedholder = null;
  let tug = null;
  let tugRoot = null;

  let particles = null;
  let effects = null;

  let minePrototype = null;
  let minePool = null;

  let stageId = 0;
  let routeStageId = 0;
  let previousPhase = '';
  let previousEpoch = -1;

  let initialized = false;
  let prepared = false;
  let disposed = false;

  let preparationIndex = 0;

  let detail = qualityLevel(
    options.quality ?? pipeline.quality
  );

  let viewport = {
    width: 1440,
    height: 1080,
    dpr: 1,
    aspect: 4 / 3
  };

  let currentFrame = null;
  let currentSnapshot = null;
  let currentPresentation = null;

  let lastTime = 0;
  let lastShotId = null;
  let lastBarkTime = -100;
  let attachedDog = true;
  let lastHookRelease = false;

  let warmLight = null;
  let borrowedLamp = false;

  const lightingTarget = new V3();
  const lampPosition = new V3();

  const frameData = {
    camera,
    scene,
    renderer,
    anchors,
    flightFrame,
    musicEvents: musicNotes,
    notes: musicNotes,
    position: anchors.heroCenter,
    heroPosition: anchors.heroCenter,
    heroFocus: anchors.heroCenter,
    lampPosition: anchors.lantern,
    lanternPosition: anchors.lantern
  };

  const porchState = {};
  const dogState = {};

  function map(position, out = new V3()) {
    return mapFlightPosition(position, flightFrame, out);
  }

  function initializeOpening() {
    if (disposed || initialized) return api;

    const environment = materials.environment;

    if (environment?.isTexture) {
      scene.environment = environment;
    } else if (environment?.texture?.isTexture) {
      scene.environment = environment.texture;
    }

    sky = createSky(scene, renderer, {
      seed: hash32(seed ^ 0x5ca7),
      stage: 1,
      quality: detail,
      detail,
      camera
    });

    sky.setStage(1, 0);
    sky.setQuality?.(detail);

    stageId = 1;

    porch = buildPorch(materials, {
      seed: hash32(seed ^ 0x31409),
      quality: detail,
      detail
    });

    vehicleBank.add(porch.root);

    hollis = buildHollis(materials, {
      seed: hash32(seed ^ 0x40119),
      quality: detail,
      detail
    });

    heroSocket = objectOf(porch.heroMount) ??
      objectOf(porch.chair) ??
      porch.root;

    heroSocket.add(hollis.root);

    clementine = buildClementine(materials, {
      seed: hash32(seed ^ 0xcea1109),
      quality: detail,
      detail
    });

    dogHomeSocket = objectOf(porch.dogMount) ??
      objectOf(porch.quilt) ??
      porch.root;

    dogSocket = makeGroup(
      'Clementine • quilt attachment',
      dogHomeSocket
    );

    if (dogHomeSocket === porch.root) {
      dogSocket.position.set(0.906, 0.185, 0.156);
    }

    dogSocket.add(clementine.root);

    const existingLamp = pipeline.lights?.lamp ??
      pipeline.lights?.porchLamp ??
      pipeline.lights?.lantern;

    if (existingLamp?.isPointLight) {
      warmLight = existingLamp;
      borrowedLamp = true;
    } else {
      warmLight = new THREE.PointLight(
        0xffb15c, 0.71, 2.91, 2
      );

      warmLight.name = 'Porch • lantern bounce';
      warmLight.castShadow = false;

      root.add(warmLight);
    }

    hollis.setDetail?.(detail);
    clementine.setDetail?.(detail);

    vehicle.position.set(0, -HERO_CENTER_Y, 0);

    root.updateMatrixWorld(true);

    anchors.heroCenter.set(0, 0, 0);
    anchors.face.set(0, EYE_HEIGHT - HERO_CENTER_Y, 0.13);

    anchors.dogFocus.set(
      0.906, DOG_CENTER_Y + 0.185 - HERO_CENTER_Y, 0.156
    );

    anchors.muzzle.set(0.59, 0.31, 0.31);

    anchors.hook.set(1.19, -0.23, -0.43);
    anchors.tug.set(7.9, 2.19, -2.31);

    initialized = true;

    return api;
  }

  function prepareParticles() {
    if (particles) return;

    particles = createParticleEngine(scene, renderer, {
      seed: hash32(seed ^ 0xa917),
      materials,
      quality: detail,
      capacity: options.particleCapacity ?? 7168,
      smokeCapacity: options.smokeCapacity ?? 896,
      debrisCapacity: options.debrisCapacity ?? 384
    });

    effects = createEffects(
      scene, materials, particles, {
        seed: hash32(seed ^ 0xe771),
        quality: detail,
        camera,
        lightCount: options.effectLights ??
          (detail === 0 ? 1 : 2),
        mapPosition: map,
        updateParticles: true
      }
    );
  }

  function prepareTug() {
    if (tug) return;

    tug = buildRecoveryTug(materials);

    tugRoot = objectOf(tug);

    if (tugRoot) {
      tugMount.add(tugRoot);
    }

    tugMount.visible = false;
  }

  function prepareRoute() {
    if (route) return;

    route = createRoute(scene, materials, {
      seed: hash32(seed ^ 0x481f),
      quality: detail,
      detail,
      camera,
      renderer
    });

    route.setQuality?.(detail);

    route.setStage(
      currentSnapshot?.stage ?? 1,
      currentSnapshot?.stageProgress ?? 0
    );

    routeStageId = currentSnapshot?.stage ?? 1;
  }

  function prepareFleet() {
    if (fleet) return;

    fleet = createFleetAssets(materials, {
      seed: hash32(seed ^ 0x7331),
      quality: detail,
      detail
    });

    registry = createViewRegistry(fleet);

    minePrototype = buildMinePrototype();
    minePool = createClonePool(minePrototype);
  }

  function preparePickups() {
    if (pickupPools.size) return;

    for (const type of ['winding', 'tea', 'capo']) {
      const prototype = buildPickup(type, materials);
      const model = objectOf(prototype);

      if (!model) {
        throw new Error(`Missing procedural pickup model: ${type}`);
      }

      pickupPrototypes.set(type, prototype);
      pickupPools.set(type, createClonePool(model));
    }
  }

  function prepareBoss() {
    if (deedholder) return;

    deedholder = buildDeedholder(materials, {
      seed: hash32(seed ^ 0xdeed1904),
      quality: detail,
      detail
    });

    bossMount.add(deedholder.root);
    bossMount.visible = false;

    deedholder.reset?.();
  }

  const preparationJobs = [
    prepareParticles,
    prepareTug,
    prepareRoute,
    prepareFleet,
    preparePickups,
    prepareBoss
  ];

  function prepareStages(budget = Infinity) {
    if (disposed) return false;

    if (!initialized) initializeOpening();

    if (prepared) return true;

    const jobs = typeof budget === 'object'
      ? budget.jobs ?? 1 : budget;

    let completed = 0;

    while (
      preparationIndex < preparationJobs.length &&
      completed < jobs
    ) {
      preparationJobs[preparationIndex++]();
      completed++;
    }

    prepared = preparationIndex >= preparationJobs.length;

    return prepared;
  }

  function handleEvent(event, snapshot = currentSnapshot) {
    if (disposed || !event) return;

    if (!initialized) initializeOpening();

    if (event.type === EVENT.RESET) {
      reset(event.seed ?? seed);

      previousEpoch = event.epoch ??
        snapshot?.epoch ?? previousEpoch;

      return;
    }

    switch (event.type) {
      case EVENT.PLUCK: {
        const note = {
          ...event,
          time: event.simulationTime ??
            snapshot?.simulationTime ?? lastTime,
          source: 'combat',
          stringIndex: event.string ?? 0
        };

        liveNotes.push(note);

        if (liveNotes.length > 24) liveNotes.shift();

        hollis.perform?.(note);

        lastShotId = event.id;
        break;
      }

      case EVENT.SHOT:
        if (!event.harmony && event.id !== lastShotId) {
          lastShotId = event.id;
        }
        break;

      case EVENT.HERO_HIT:
      case EVENT.SPECIAL_START:
      case EVENT.SPECIAL_PULSE:
      case EVENT.SPECIAL_END:
      case EVENT.HOOK_ATTACH:
      case EVENT.LAUNCH:
      case EVENT.BOOST:
        hollis.perform?.(event);
        break;

      case EVENT.DOG_BARK:
        lastBarkTime = event.simulationTime ??
          snapshot?.simulationTime ?? lastTime;

        clementine.bark?.(lastBarkTime);
        break;

      case EVENT.HOOK_RELEASE:
        if (!lastHookRelease) {
          porch.releaseHook?.();
        }

        lastHookRelease = true;
        break;

      case EVENT.STAGE_START:
      case EVENT.CROSSING:
        if (!prepared) prepareStages();
        break;

      case EVENT.BOSS_START:
        prepareBoss();
        deedholder.reset?.();
        bossMount.visible = true;
        break;

      case EVENT.BOSS_PART_DESTROYED:
        if (event.part !== 'core') {
          deedholder?.detachPart?.(
            event.partId ?? event.part
          );
        }
        break;

      case EVENT.EPILOGUE:
        bossMount.visible = false;
        tugMount.visible = false;
        break;
    }

    effects?.handleEvent(event, {
      snapshot,
      anchors,
      muzzle: anchors.muzzle,
      bossRig: deedholder,
      deedholder,
      flightFrame,
      mapPosition: map
    });
  }

  function updateFrameData(frame, snapshot, presentation) {
    const simTime = number(
      snapshot.simulationTime,
      snapshot.time,
      frame.simulationTime,
      lastTime
    );

    const paused = Boolean(
      frame.paused ?? presentation.paused ?? snapshot.paused
    );

    const delta = paused ? 0 : clamp(
      number(
        frame.simulationDelta,
        simTime - lastTime,
        frame.dt,
        0
      ),
      0, 0.17
    );

    lastTime = simTime;

    Object.assign(frameData, frame, {
      time: simTime,
      simulationTime: simTime,

      presentationTime: number(
        presentation.presentationTime,
        frame.presentationTime,
        snapshot.presentationTime,
        simTime
      ),

      directorTime: number(
        presentation.directorTime,
        snapshot.directorTime,
        0
      ),

      dt: delta,
      delta,
      simulationDelta: delta,
      frameDelta: frame.frameDelta ?? delta,
      presentationDelta: frame.presentationDelta ??
        presentation.presentationDelta ?? delta,

      paused,

      snapshot,
      presentation,

      phase: snapshot.phase,
      mode: snapshot.mode,

      stage: snapshot.stage,
      stageId: snapshot.stage,
      stageProgress: snapshot.stageProgress,
      stageTime: snapshot.stageElapsed,
      stageElapsed: snapshot.stageElapsed,

      flight: snapshot.flight ?? 0,
      speed: snapshot.speed ?? 0,
      speedNormalized: snapshot.speedNormalized ?? 0,

      distance: snapshot.distance ?? 0,
      travelDistance: snapshot.travelDistance ??
        snapshot.distance ?? 0,

      environment: snapshot.environment,
      camera,
      renderer,
      scene,

      hero: snapshot.hero,
      dog: snapshot.dog,
      boss: snapshot.boss,
      special: snapshot.special,

      wind: presentation.wind ?? snapshot.flight ?? 0,
      boost: presentation.boost ?? 0,
      crossing: presentation.crossing ?? 0,

      timeScale: presentation.timeScale ?? 1,

      viewport,
      quality: detail,
      detail,

      anchors,
      flightFrame,

      musicEvents: musicNotes,
      notes: musicNotes
    });
  }

  function updateMusic(frame, snapshot) {
    musicNotes.length = 0;

    const provided = frame.musicEvents ??
      frame.pickingEvents ?? [];

    const simulationTime = frameData.simulationTime;

    for (const event of provided) {
      const note = {
        ...event,

        type: 'pluck',
        source: 'score',
        musical: true,

        time: simulationTime,
        simulationTime,

        string: event.string ?? event.stringIndex ?? 0,
        stringIndex: event.stringIndex ?? event.string ?? 0,

        velocity: event.velocity ?? 0.73
      };

      musicNotes.push(note);

      // Combat plucks own the picking hand while shots are being played.
      // The accompaniment still supplies the fretting choreography.
      if (
        !snapshot.hero?.fireHeld ||
        snapshot.phase === 'title' ||
        snapshot.phase === 'epilogue' ||
        simulationTime - (snapshot.hero?.lastShotTime ?? -100) > 0.117
      ) {
        hollis.perform?.(note);
      }
    }

    for (let i = liveNotes.length - 1; i >= 0; i--) {
      const event = liveNotes[i];

      if (simulationTime - event.time > 0.23) {
        liveNotes.splice(i, 1);
      }
    }

    if (liveNotes.length) {
      musicNotes.push(...liveNotes);
    }

    musicNotes.sort((a, b) => a.time - b.time);
  }

  function updatePorch(snapshot, presentation) {
    const h = snapshot.hero ?? {};
    const flight = snapshot.flight ?? 0;

    map(h, vehicle.position);

    vehicle.position.y -= HERO_CENTER_Y;

    const rest = snapshot.phase === 'title' ||
      snapshot.phase === 'epilogue';

    const time = frameData.simulationTime;

    const float = rest
      ? Math.sin(time * 0.73) * 0.009
      : h.hover ?? 0;

    vehicle.position.y += float;

    vehicle.quaternion.copy(flightFrame.quaternion);

    const bank = h.bank ?? 0;
    const pitch = h.pitch ?? 0;

    vehicleBank.rotation.set(
      -pitch * 0.23,
      rest ? 0.037 : -0.043 - Math.min(flight, 1) * 0.039,
      -bank * 0.37,
      'YXZ'
    );

    Object.assign(porchState, h, {
      hero: h,
      dog: snapshot.dog,
      phase: snapshot.phase,
      mode: snapshot.mode,

      time,
      simulationTime: time,

      speed: snapshot.speed ?? 0,
      speedNormalized: flight,
      flight,
      flightAmount: flight,

      wind: presentation.wind ?? flight,
      tension: presentation.tension ?? 0,
      boost: presentation.boost ?? 0,

      launch: snapshot.launchProgress ?? 0,
      launchProgress: snapshot.launchProgress ?? 0,

      hook: snapshot.hookState,
      hookState: snapshot.hookState,
      hookMode: snapshot.hookState,
      hookProgress: snapshot.hookProgress ?? 0,
      hookReleased: snapshot.hookReleased ?? false,

      bank,
      pitch,

      recoil: h.recoil ?? 0,
      impact: h.impact ?? 0,

      rocking: rest ? 1 : 0.47,
      resting: rest,
      portrait: rest,

      special: snapshot.special,
      specialProgress: snapshot.special?.progress ?? 0
    });

    porch.setFlight?.(flight);
    porch.update(porchState, frameData);

    if (snapshot.hookReleased && !lastHookRelease) {
      porch.releaseHook?.();
      lastHookRelease = true;
    }
  }

  function updateHero(snapshot, presentation) {
    resolvePerformancePose(
      snapshot,
      presentation,
      musicNotes,
      pose
    );

    if (musicNotes.length) {
      updatePickingPose(
        pose, musicNotes, frameData.simulationTime
      );
    }

    frameData.pose = pose;

    hollis.update(pose, frameData);

    hollis.root.updateWorldMatrix(true, true);

    // A fixed torso-space center avoids a camera feedback loop in which
    // the moving banjo or hat changes the apparent vehicle location.
    temp.set(0, HERO_CENTER_Y, 0);

    hollis.root.localToWorld(temp);

    anchors.heroCenter.copy(temp);

    if (hollis.head?.root?.isObject3D) {
      temp.set(0, 0.193, 0.113);
      hollis.head.root.localToWorld(temp);

      anchors.face.copy(temp);
    } else {
      temp.set(0, EYE_HEIGHT, 0.13);

      hollis.root.localToWorld(temp);
      anchors.face.copy(temp);
    }

    if (typeof hollis.getMuzzle === 'function') {
      const result = hollis.getMuzzle(anchors.muzzle);

      if (result && result !== anchors.muzzle) {
        positionOf(result, anchors.muzzle);
      }
    } else {
      const muzzle = anchorOf(hollis.banjo, ['muzzle']);

      if (muzzle) {
        positionOf(muzzle, anchors.muzzle);
      } else {
        anchors.muzzle.copy(anchors.heroCenter)
          .add(temp.set(0.59, 0.31, 0.19));
      }
    }

    const h = snapshot.hero ?? {};

    map({
      x: h.targetX ?? (h.x ?? 0) + 5.71,
      y: h.targetY ?? (h.y ?? 0) + 0.31,
      z: 0
    }, anchors.target);
  }

  function updateDog(snapshot, presentation) {
    const d = snapshot.dog ?? {};
    const h = snapshot.hero ?? {};

    dogHomeSocket.updateWorldMatrix(true, false);

    dogHomeSocket.matrixWorld.decompose(
      homePosition, homeQuaternion, homeScale
    );

    if (dogHomeSocket === porch.root) {
      homePosition.set(0.906, 0.185, 0.156);
      dogHomeSocket.localToWorld(homePosition);
    }

    anchors.dogHome.copy(homePosition);

    const fetching = Boolean(d.fetching);

    const progress = saturate(d.fetchProgress ?? 0);

    if (fetching) {
      if (attachedDog) {
        detachedDog.add(dogSocket);

        dogSocket.position.set(0, 0, 0);
        dogSocket.quaternion.identity();

        attachedDog = false;
      }

      map(d, mappedPosition);

      mappedPosition.y -= DOG_CENTER_Y;

      const departing = smoother(0, 0.113, progress);
      const landing = 1 - smoother(0.87, 1, progress);

      const weight = departing * landing;

      dogSocket.position.lerpVectors(
        homePosition, mappedPosition, weight
      );

      dogSocket.position.z +=
        Math.sin(progress * Math.PI) * 0.071;

      const facing = d.returning ? -1 : 1;

      const yaw = facing * 1.17;

      const turn = smooth(0.43, 0.57, progress);

      const departureYaw = lerp(
        1.17, -1.17, turn
      );

      offsetQuaternion.setFromEuler(
        new THREE.Euler(
          clamp((d.angle ?? 0) * -0.27, -0.39, 0.39),
          Number.isFinite(departureYaw) ? departureYaw : yaw,
          clamp((d.angle ?? 0) * 0.27, -0.31, 0.31),
          'YXZ'
        )
      );

      flightQuaternion.copy(
        flightFrame.quaternion
      ).multiply(offsetQuaternion);

      dogQuaternion.copy(homeQuaternion).slerp(
        flightQuaternion, weight
      );

      dogSocket.quaternion.copy(dogQuaternion);
      dogSocket.scale.copy(homeScale);
    } else if (!attachedDog) {
      dogHomeSocket.add(dogSocket);

      dogSocket.position.set(0, 0, 0);
      dogSocket.quaternion.identity();
      dogSocket.scale.set(1, 1, 1);

      if (dogHomeSocket === porch.root) {
        dogSocket.position.set(0.906, 0.185, 0.156);
      }

      attachedDog = true;
    }

    const sleeping = snapshot.phase === 'title' ||
      snapshot.phase === 'epilogue' ||
      snapshot.phase === 'victory' ||
      Boolean(d.sleeping);

    const mode = sleeping
      ? 'sleep'
      : fetching
        ? d.returning ? 'return' : 'fetch'
        : d.mode ?? d.state ?? presentation.dog ?? 'ride';

    Object.assign(dogState, d, {
      mode,
      state: mode,
      behavior: mode,

      sleeping,
      asleep: sleeping,
      awake: !sleeping,

      fetching,
      running: fetching,
      returning: Boolean(d.returning),

      fetchProgress: progress,
      progress,

      leap: d.leap ?? 0,
      carrying: Boolean(d.carrying),

      flight: snapshot.flight ?? 0,
      speed: snapshot.speedNormalized ?? 0,
      speedNormalized: snapshot.speedNormalized ?? 0,

      wind: presentation.wind ?? snapshot.flight ?? 0,

      bank: h.bank ?? 0,
      pitch: h.pitch ?? 0,
      impact: h.impact ?? 0,

      bark: Math.max(
        d.bark ?? 0,
        Math.exp(
          -Math.max(0, frameData.simulationTime - lastBarkTime) * 7.3
        )
      ),

      barkTime: lastBarkTime,

      time: frameData.simulationTime,
      simulationTime: frameData.simulationTime
    });

    clementine.update(dogState, frameData);

    dogSocket.updateWorldMatrix(true, true);

    temp.set(
      0,
      sleeping ? 0.217 : DOG_CENTER_Y,
      sleeping ? 0.079 : 0.11
    );

    clementine.root.localToWorld(temp);

    anchors.dogFocus.copy(temp);

    if (typeof clementine.getMouthPoint === 'function') {
      const result = clementine.getMouthPoint(anchors.dogMouth);

      if (result && result !== anchors.dogMouth) {
        positionOf(result, anchors.dogMouth);
      }
    } else {
      positionOf(
        clementine.mouthAnchor,
        anchors.dogMouth,
        anchors.dogFocus
      );
    }
  }

  function updatePorchAnchors(snapshot) {
    porch.root.updateWorldMatrix(true, true);

    const lamp = anchorOf(porch, [
      'lamp', 'lampLight', 'light',
      'lanternLight', 'flame', 'lantern'
    ]);

    if (lamp) {
      positionOf(lamp, anchors.lantern);
    } else {
      temp.set(-0.641, 0.734, 0.302);

      porch.root.localToWorld(temp);
      anchors.lantern.copy(temp);
    }

    const hook = anchorOf(porch, [
      'hook', 'hookAnchor', 'hookPoint',
      'recoveryHook', 'cable'
    ]);

    if (hook) {
      positionOf(hook, anchors.hook);
    } else {
      anchors.hook.copy(anchors.heroCenter)
        .add(temp.set(1.19, -0.23, -0.43));
    }

    const chair = anchorOf(porch, [
      'chair', 'chairPivot', 'heroMount'
    ]);

    positionOf(chair, anchors.chair, anchors.heroCenter);

    temp.set(0.29, 0.13, 0);

    porch.root.localToWorld(temp);

    anchors.porchCenter.copy(temp);

    if (warmLight) {
      lampPosition.copy(anchors.lantern);

      if (!borrowedLamp) {
        lampPosition.y += 0.13;
        lampPosition.z += 0.17;

        warmLight.intensity =
          0.79 +
          Math.sin(frameData.time * 17.31) * 0.039 +
          Math.sin(frameData.time * 31.71) * 0.021;
      }

      warmLight.position.copy(lampPosition);
    }

    frameData.heroPosition = anchors.heroCenter;
    frameData.heroFocus = anchors.heroCenter;
    frameData.lampPosition = anchors.lantern;
    frameData.lanternPosition = anchors.lantern;
  }

  function updateTug(snapshot, presentation) {
    const hookMode = snapshot.hookState;

    const active =
      snapshot.phase === 'capture' ||
      snapshot.phase === 'launch';

    if (!active || snapshot.hookReleased) {
      tugMount.visible = false;

      anchors.tug.copy(anchors.heroCenter)
        .add(temp.set(7.9, 2.19, -2.31));

      return;
    }

    if (!tug) prepareTug();

    const progress = snapshot.launchProgress ?? 0;
    const hookProgress = snapshot.hookProgress ?? 0;

    const approach = hookMode === 'approach'
      ? smoother(0, 1, hookProgress)
      : 1;

    const departure = smoother(0.53, 1, progress);

    tugMount.visible = true;

    tugMount.position.copy(anchors.heroCenter);

    tugMount.position.x += lerp(2.91, 1.79, approach) +
      departure * 4.71;

    tugMount.position.y += lerp(1.37, 0.79, approach) +
      Math.sin(frameData.time * 1.39) * 0.071 +
      departure * 0.91;

    tugMount.position.z -= lerp(3.71, 1.91, approach) +
      departure * 1.71;

    tugMount.rotation.set(
      0.19,
      -0.31 + departure * 0.23,
      -0.13 + Math.sin(frameData.time * 1.31) * 0.043,
      'YXZ'
    );

    const scale = 0.67 + departure * 0.31;

    tugMount.scale.setScalar(scale);

    tug.update?.({
      active: true,
      type: 'tug',
      age: snapshot.phaseTime ?? 0,
      progress,
      charge: presentation.tension ?? 0,
      tension: presentation.tension ?? 0,
      telegraph: presentation.tension ?? 0,
      flight: snapshot.flight ?? 0,
      time: frameData.time
    }, frameData);

    tugMount.updateWorldMatrix(true, true);

    const cable = anchorOf(tug, [
      'hook', 'spool', 'cable',
      'towPoint', 'muzzle', 'origin'
    ]);

    if (cable) {
      positionOf(cable, anchors.tug);
    } else {
      temp.set(-0.39, -0.071, 0.13);
      tugMount.localToWorld(temp);
      anchors.tug.copy(temp);
    }
  }

  function updateFleet(snapshot) {
    const enemies = snapshot.enemies ?? [];
    const pickups = snapshot.pickups ?? [];
    const hazards = snapshot.hazards ?? [];

    if (!registry && (
      enemies.length || pickups.length || hazards.length
    )) {
      prepareFleet();
    }

    if (!registry) return;

    registry.begin();

    for (const entity of enemies) {
      const record = registry.acquire(entity);

      if (!record) continue;

      const model = record.root;

      if (model.parent !== fleetRoot) {
        fleetRoot.add(model);
      }

      fleet.updateView(record.view, entity, frameData);

      map(entity, model.position);

      const bank = number(
        entity.bank, entity.roll, 0
      );

      const tilt = clamp(
        (entity.vy ?? 0) * -0.047,
        -0.31, 0.31
      );

      const angle = number(
        entity.rotationZ,
        entity.renderAngle,
        entity.angle,
        0
      );

      const facingCorrected = Math.abs(angle) > Math.PI * 0.53
        ? Math.atan2(-Math.sin(angle), -Math.cos(angle))
        : angle;

      model.rotation.order = 'YXZ';

      model.rotation.x = clamp(
        bank * 0.43 +
          Math.sin(frameData.time * 2.13 +
            (Number(entity.id) || 0)) * 0.029,
        -0.47, 0.47
      );

      model.rotation.y = clamp(
        (entity.vx ?? 0) * -0.013,
        -0.19, 0.19
      );

      model.rotation.z = clamp(
        facingCorrected + tilt, -0.73, 0.73
      );

      model.visible = entity.visible !== false &&
        !entity.destroyed && !entity.dead;
    }

    if (pickups.length && !pickupPools.size) {
      preparePickups();
    }

    for (const entity of pickups) {
      const type = entity.pickupType ?? entity.type;

      const pool = pickupPools.get(type) ??
        pickupPools.get('winding');

      if (!pool) continue;

      const record = registry.acquire(
        entity,
        () => pool.acquire(),
        model => pool.release(model)
      );

      const model = record.root;

      if (model.parent !== pickupRoot) {
        pickupRoot.add(model);
      }

      map(entity, model.position);

      const age = entity.age ?? frameData.time;

      model.position.y += Math.sin(
        age * 5.71 + (entity.phaseOffset ?? 0)
      ) * 0.039;

      model.rotation.set(
        Math.sin(age * 2.13) * 0.19,
        Math.sin(age * 1.73) * 0.43,
        Math.sin(age * 3.13) * 0.13,
        'YXZ'
      );

      const life = entity.life ?? 7;
      const remaining = life - age;

      const fade = remaining < 0.71
        ? 0.71 + Math.sin(age * 31.3) * 0.23
        : 1;

      const scale = (
        1 + Math.sin(age * 5.31) * 0.057
      ) * fade;

      model.scale.copy(pool.prototype.scale)
        .multiplyScalar(scale);
    }

    for (const entity of hazards) {
      const record = registry.acquire(
        entity,
        () => minePool.acquire(),
        model => minePool.release(model)
      );

      const model = record.root;

      if (model.parent !== hazardRoot) {
        hazardRoot.add(model);
      }

      map(entity, model.position);

      const age = entity.age ?? 0;
      const charge = saturate(entity.charge ?? 0);

      model.rotation.set(
        Math.sin(age * 1.93) * 0.29,
        Math.cos(age * 2.41) * 0.31,
        (entity.spin ?? age * 2.13) + charge * 0.71,
        'YXZ'
      );

      model.scale.setScalar(
        (entity.armed ? 1 : 0.79) +
          Math.sin(age * 13.7) * 0.037 +
          charge * 0.23
      );

      const iris = model.getObjectByName(
        'Mine • warning iris'
      );

      if (iris) {
        iris.visible = entity.armed !== false ||
          Math.sin(age * 17.3) > 0;

        iris.scale.setScalar(
          0.87 + charge * 0.47 +
          Math.sin(age * 11.7) * 0.091
        );
      }
    }

    registry.end();
  }

  function updateBoss(snapshot) {
    const boss = snapshot.boss ?? {};

    const active = boss.active && (
      snapshot.phase === 'boss' ||
      snapshot.phase === 'victory' ||
      boss.breakingApart
    );

    if (!active) {
      bossMount.visible = false;

      map({
        x: boss.x ?? 3.31,
        y: boss.y ?? 0,
        z: boss.z ?? -0.43
      }, anchors.bossFocus);

      return;
    }

    if (!deedholder) prepareBoss();

    bossMount.visible = boss.visible !== false;

    map(boss, bossMount.position);

    bossMount.quaternion.copy(flightFrame.quaternion);

    deedholder.update(boss, frameData);

    // World translation remains the responsibility of this mount. The
    // procedural vessel retains its local mechanical animation underneath.
    const local = deedholder.root.position;

    if (
      Math.abs(local.x - (boss.x ?? 0)) < 0.00001 &&
      Math.abs(local.y - (boss.y ?? 0)) < 0.00001
    ) {
      local.set(0, 0, 0);
    }

    bossMount.updateWorldMatrix(true, true);

    anchors.bossFocus.copy(bossMount.position);

    for (const name of ['upper', 'lower', 'core']) {
      const part = boss[name] ??
        boss.parts?.find(item => item.id === name);

      if (typeof deedholder.getPartPosition === 'function') {
        const result = deedholder.getPartPosition(
          name, anchors[name]
        );

        if (result && result !== anchors[name]) {
          positionOf(result, anchors[name]);
        }
      } else if (part) {
        map(part, anchors[name]);
      } else {
        anchors[name].copy(anchors.bossFocus);
      }
    }

    if (deedholder.sun) {
      positionOf(
        deedholder.sun, anchors.sun, anchors.bossFocus
      );
    }
  }

  function updateTransforms(
    frame = {},
    snapshot = {},
    presentation = frame.presentation ?? {}
  ) {
    if (disposed) return anchors;

    if (!initialized) initializeOpening();

    const epoch = snapshot.epoch ?? 0;

    if (previousEpoch !== -1 && epoch !== previousEpoch) {
      reset(snapshot.seed ?? seed);
    }

    previousEpoch = epoch;

    currentFrame = frame;
    currentSnapshot = snapshot;
    currentPresentation = presentation;

    if (!prepared && (
      snapshot.phase === 'stage' ||
      snapshot.phase === 'boss'
    )) {
      prepareStages();
    }

    updateFrameData(frame, snapshot, presentation);
    updateMusic(frame, snapshot);

    updatePorch(snapshot, presentation);

    vehicle.updateWorldMatrix(true, true);

    updateHero(snapshot, presentation);

    updateDog(snapshot, presentation);

    updatePorchAnchors(snapshot);
    updateTug(snapshot, presentation);

    updateFleet(snapshot);
    updateBoss(snapshot);

    root.updateMatrixWorld(true);

    previousPhase = snapshot.phase;

    return anchors;
  }

  function updateEnvironment(
    frame = currentFrame ?? {},
    cameraState = {}
  ) {
    if (disposed || !initialized || !currentSnapshot) return null;

    const snapshot = currentSnapshot;
    const presentation = currentPresentation ?? {};

    const stage = clamp(
      Math.round(snapshot.stage ?? 1), 1, 3
    );

    const progress = saturate(snapshot.stageProgress ?? 0);

    const environment = snapshot.environment ??
      sampleEnvironment(stage, progress);

    const data = getStage(stage);

    const palette = environment?.palette ??
      (environment?.sky != null ? environment : data.palette);

    if (stage !== stageId) {
      sky.setStage(
        stage,
        snapshot.phase === 'epilogue' ? 0 : 0.43
      );

      stageId = stage;
    }

    if (route && stage !== routeStageId) {
      route.setStage(stage, progress);
      routeStageId = stage;
    }

    frameData.cameraState = cameraState;
    frameData.camera = camera;
    frameData.environment = environment;
    frameData.palette = palette;
    frameData.stageData = data;

    frameData.exposure = environment?.exposure ??
      data.exposure ?? 1;

    frameData.portrait = snapshot.portrait;
    frameData.combat = snapshot.combat;

    frameData.sunReleased = snapshot.sunReleased;
    frameData.release = presentation.release ?? 0;

    frameData.hookState = snapshot.hookState;
    frameData.heroPosition = anchors.heroCenter;
    frameData.lampPosition = anchors.lantern;

    materials.updateLighting?.(
      palette, frameData.simulationTime
    );

    pipeline.setEnvironment?.(palette);

    sky.update(
      frameData, camera, environment
    );

    if (route) {
      const resting = snapshot.phase === 'title' ||
        snapshot.phase === 'epilogue';

      frameData.routeProgress = progress;
      frameData.routeStage = stage;

      route.update(frameData, cameraState);

      if (route.root) {
        route.root.visible = !resting ||
          snapshot.phase === 'epilogue' ||
          options.showOpeningRoute === true;
      }
    }

    let effectState = null;

    if (effects) {
      effectState = effects.update(
        frameData, snapshot, anchors
      );
    }

    if (warmLight) {
      warmLight.position.copy(
        borrowedLamp ? anchors.lantern : lampPosition
      );
    }

    return {
      environment,
      palette,
      effects: effectState,
      frame: frameData
    };
  }

  function resize(value, height, dpr) {
    const next = typeof value === 'number'
      ? { width: value, height, dpr }
      : value ?? {};

    viewport = {
      width: Math.max(1, next.width ?? viewport.width),
      height: Math.max(1, next.height ?? viewport.height),
      dpr: next.dpr ?? next.pixelRatio ?? viewport.dpr,
      aspect: Math.max(1, next.width ?? viewport.width) /
        Math.max(1, next.height ?? viewport.height)
    };

    sky?.resize?.(viewport);
    route?.resize?.(viewport);

    return viewport;
  }

  function setQuality(value) {
    detail = qualityLevel(value);

    hollis?.setDetail?.(detail);
    clementine?.setDetail?.(detail);

    sky?.setQuality?.(detail);
    route?.setQuality?.(detail);

    fleet?.setQuality?.(detail);
    deedholder?.setQuality?.(detail);

    effects?.setQuality?.(detail);
    particles?.setQuality?.(detail);

    return detail;
  }

  function reset(nextSeed = seed) {
    if (disposed) return;

    lastTime = 0;
    lastShotId = null;
    lastBarkTime = -100;
    lastHookRelease = false;

    previousPhase = '';
    previousEpoch = -1;

    musicNotes.length = 0;
    liveNotes.length = 0;

    registry?.reset();

    if (dogSocket && !attachedDog) {
      dogHomeSocket.add(dogSocket);

      dogSocket.position.set(0, 0, 0);
      dogSocket.quaternion.identity();
      dogSocket.scale.set(1, 1, 1);

      if (dogHomeSocket === porch?.root) {
        dogSocket.position.set(0.906, 0.185, 0.156);
      }

      attachedDog = true;
    }

    porch?.reset?.();
    hollis?.reset?.();
    clementine?.reset?.();

    deedholder?.reset?.();

    route?.reset?.(hash32(nextSeed ^ 0x481f));

    effects?.reset?.(hash32(nextSeed ^ 0xe771));

    vehicle.position.set(0, -HERO_CENTER_Y, 0);
    vehicle.quaternion.identity();
    vehicleBank.quaternion.identity();

    bossMount.visible = false;
    tugMount.visible = false;

    if (sky) {
      sky.setStage(1, 0);
      stageId = 1;
    }

    if (route) {
      route.setStage(1, 0);
      routeStageId = 1;
    }

    Object.assign(pose, createPerformancePose());
  }

  function dispose() {
    if (disposed) return;

    disposed = true;

    registry?.dispose();

    for (const pool of pickupPools.values()) {
      pool.dispose();
    }

    for (const prototype of pickupPrototypes.values()) {
      if (typeof prototype.dispose === 'function') {
        prototype.dispose();
      } else {
        disposeGeometryTree(objectOf(prototype));
      }
    }

    pickupPools.clear();
    pickupPrototypes.clear();

    minePool?.dispose();

    if (minePrototype) {
      disposeGeometryTree(minePrototype, true);
    }

    effects?.dispose();
    particles?.dispose();

    sky?.dispose();
    route?.dispose();

    fleet?.dispose();
    deedholder?.dispose();

    if (tug?.dispose) tug.dispose();
    else disposeGeometryTree(tugRoot);

    clementine?.dispose();
    hollis?.dispose();
    porch?.dispose();

    if (warmLight && !borrowedLamp) {
      warmLight.removeFromParent();
      warmLight.dispose?.();
    }

    root.removeFromParent();

    musicNotes.length = 0;
    liveNotes.length = 0;

    currentFrame = null;
    currentSnapshot = null;
    currentPresentation = null;
  }

  const api = {
    root,
    vehicle,
    vehicleBank,
    bossMount,
    tugMount,

    initializeOpening,
    prepareStages,
    handleEvent,
    updateTransforms,
    updateEnvironment,

    getAnchors() { return anchors; },
    getFlightFrame() { return flightFrame; },

    getCameraImpulse() {
      return effects?.getCameraImpulse() ?? {
        amount: 0,
        strength: 0,
        flash: 0,
        direction: ZERO
      };
    },

    getFrameData() { return frameData; },

    mapPosition: map,

    resize,
    setQuality,
    reset,
    dispose,

    get initialized() { return initialized; },
    get prepared() { return prepared; },
    get preparationIndex() { return preparationIndex; },
    get preparationCount() { return preparationJobs.length; },

    get quality() { return detail; },
    get viewport() { return viewport; },

    get porch() { return porch; },
    get hollis() { return hollis; },
    get clementine() { return clementine; },

    get sky() { return sky; },
    get route() { return route; },

    get fleet() { return fleet; },
    get registry() { return registry; },
    get boss() { return deedholder; },
    get deedholder() { return deedholder; },

    get particles() { return particles; },
    get effects() { return effects; },

    getMetrics() {
      return {
        initialized,
        prepared,
        preparationIndex,
        stage: stageId,
        quality: detail,
        activeViews: registry?.count ?? 0,
        attachedDog,
        phase: previousPhase,
        effects: effects?.getMetrics?.() ?? null
      };
    }
  };

  return api;
}