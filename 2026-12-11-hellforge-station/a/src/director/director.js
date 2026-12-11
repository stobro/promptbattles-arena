import * as THREE from 'three';
import { EVENTS } from '../core/events.js';
import { TOUR_DURATION } from '../core/time.js';
import { ARENAS } from '../data/level.js';
import { TOUR_CUES, TOUR_CAPTIONS, ENCOUNTERS } from '../data/waves.js';
import { WEAPON_TUNING } from '../data/tuning.js';
import { clamp, damp, smoothstep } from '../core/math.js';

const _point = new THREE.Vector3();
const _direction = new THREE.Vector3();
const _eye = new THREE.Vector3();
const _cameraCandidate = new THREE.Vector3();
const _cameraBest = new THREE.Vector3();
const _cameraForward = new THREE.Vector3();
const _projection = new THREE.Matrix4();

const TOUR_CAMERA_SHOTS = [
  { time: 0, position: [0, 2.35, 39.5], target: [0, 2.05, 25], fov: 76 },
  { time: 4, position: [-1.15, 2.2, 33], target: [1.5, 1.9, 25], fov: 80 },
  { time: 6.2, position: [-1.4, 2.15, 29], target: [2.75, 1.75, 24.5], fov: 84 },
  { time: 8, position: [0, 2.35, 20], target: [0, 1.9, 10], fov: 84 },
  { time: 10, position: [-8.5, 3.1, 6.5], target: [0, 1.8, -2], fov: 86 },
  { time: 12, position: [9.5, 3.25, 3], target: [-4.5, 1.8, -5], fov: 88 },
  { time: 14, position: [10.5, 3.1, -12], target: [3.5, 1.8, -3], fov: 88 },
  { time: 16, position: [-11, 3.15, -3], target: [3.5, 2, -12], fov: 90 },
  { time: 18, position: [7, 3.5, -17.5], target: [0, 2.1, -5.5], fov: 88 },
  { time: 20, position: [0, 3.2, -19.5], target: [0, 2.7, -32], fov: 86 },
  { time: 22, position: [0, 3.2, -28.5], target: [-15.5, 3.7, -43], fov: 88 },
  { time: 24, position: [7, 4.2, -34], target: [-16, 3.2, -45], fov: 90 },
  { time: 26, position: [7.5, 4.3, -40], target: [16.5, 4, -47], fov: 90 },
  { time: 28, position: [5.5, 3, -48.5], target: [0, 1.8, -58], fov: 86 },
  { time: 30, position: [4.8, 2.75, -52], target: [0, 1.75, -58], fov: 82 },
  { time: 32, position: [3.8, 2.45, -53.5], target: [0, 1.8, -58], fov: 78 },
  { time: 34, position: [0, 3.4, -52], target: [0, 1.8, -46], fov: 90 },
  { time: 36, position: [7, 6.8, -48], target: [0, 1.4, -46], fov: 94 },
  { time: 38, position: [-4, 8.2, -46], target: [2, 2.6, -55], fov: 94 },
  { time: 40, position: [-4, 8.8, -54], target: [7, 2.6, -51], fov: 92 },
  { time: 42, position: [4.5, 8.2, -55], target: [12, 2.4, -47], fov: 92 },
  { time: 44, position: [0, 8.5, -53], target: [0, 1.4, -54], fov: 94 },
  { time: 46, position: [0, 5.8, -57], target: [0, 3.2, -70], fov: 88 },
  { time: 48, position: [0, 3.5, -69], target: [0, 5.5, -92], fov: 84 },
  { time: 50, position: [-10, 5, -75], target: [0, 6, -92], fov: 84 },
  { time: 52, position: [10, 5.5, -78], target: [0, 5.5, -92], fov: 86 },
  { time: 54, position: [-11, 6.2, -80], target: [0, 5.2, -92], fov: 88 },
  { time: 56, position: [8, 5.2, -79], target: [0, 5.2, -92], fov: 86 },
  { time: 57, position: [0, 5, -76], target: [0, 5, -92], fov: 84 },
  { time: 58.5, position: [0, 3.8, -90], target: [0, 4.5, -108], fov: 84 },
  { time: 60, position: [0, 3.5, -100], target: [0, 4, -111], fov: 88 }
].sort((a, b) => a.time - b.time);

// The authored action cues provide detail, but these clock-owned section beats
// are authoritative. Combat performance can never hold the tour in an arena.
const TOUR_SECTIONS = [
  {
    start: 0,
    arena: 'corridor',
    position: [0, 0.08, 38],
    yaw: Math.PI,
    weapon: 'shotgun'
  },
  {
    start: 8,
    arena: 'reactor',
    position: [0, 0.08, 8],
    yaw: Math.PI,
    weapon: 'shotgun',
    demons: [
      ['imp', [-4.5, 0.1, 0.5]],
      ['imp', [4.8, 0.1, -2.5]],
      ['imp', [-7, 0.1, -8]],
      ['skull', [8, 4.6, -12]]
    ]
  },
  {
    start: 20,
    arena: 'foundry',
    position: [0, 0.08, -28],
    yaw: Math.PI,
    weapon: 'plasma',
    demons: [
      ['skull', [-12, 4.2, -39]],
      ['skull', [12, 4.5, -43]],
      ['skull', [-17, 4.1, -48]],
      ['imp', [-5, 0.1, -36]]
    ]
  },
  {
    start: 34,
    arena: 'foundry',
    position: [0, 0.36, -52],
    yaw: Math.PI,
    weapon: 'rocket',
    demons: [
      ['imp', [-5, 0.1, -59]],
      ['imp', [5, 0.1, -59]],
      ['skull', [-13, 4.3, -46]],
      ['skull', [13, 4.3, -48]]
    ]
  },
  {
    start: 48,
    arena: 'breach',
    position: [0, 0.7, -69],
    yaw: Math.PI,
    weapon: 'rocket',
    demons: [
      ['imp', [-12, 0.1, -79]],
      ['imp', [12, 0.1, -80]],
      ['skull', [-16, 5, -86]]
    ]
  }
];

function vector(value, target = new THREE.Vector3()) {
  if (value?.isVector3) return target.copy(value);
  if (value?.position) return vector(value.position, target);
  if (value?.vector) return vector(value.vector, target);
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return target.set(value[0] || 0, value[1] || 0, value[2] || 0);
  }
  if (value && typeof value === 'object') {
    return target.set(value.x || 0, value.y || 0, value.z || 0);
  }
  return target.set(0, 0, 0);
}

function livingEnemy(enemy) {
  return Boolean(enemy && enemy.alive !== false && !enemy.dead && enemy.health > 0);
}

function sectionForTime(time) {
  let index = 0;
  for (let i = 1; i < TOUR_SECTIONS.length; i++) {
    if (time >= TOUR_SECTIONS[i].start) index = i;
  }
  return { index, section: TOUR_SECTIONS[index] };
}

export class Director {
  constructor(context) {
    this.context = context;
    this.player = context.player;
    this.weapons = context.weapons;
    this.rig = context.rig || context.weaponRig;
    this.enemies = context.enemies;
    this.warden = context.warden;
    this.encounters = context.encounters;
    this.projectiles = context.projectiles;
    this.pickups = context.pickups;
    this.doors = context.doors;
    this.world = context.world;
    this.breachSetpiece = context.breachSetpiece;
    this.events = context.events;
    this.effects = context.effects;
    this.lighting = context.lighting;
    this.post = context.post;
    this.time = context.time;

    this.active = false;
    this.localTime = 0;
    this.cueIndex = 0;
    this.loopCount = 0;
    this.caption = null;
    this.currentArena = 'corridor';
    this.sectionIndex = -1;
    this.scriptedWave = 0;
    this.gloryShowcaseDone = false;
    this.cues = [...TOUR_CUES].sort((a, b) => a.time - b.time);
    this.cameraPoints = TOUR_CAMERA_SHOTS;
    this.scheduled = [];
    this.taggedEnemies = new Map();
    this.moveOrder = null;
    this.firing = null;
    this.aimSelector = null;
    this.ballisticUntil = 0;
    this.exitAmount = 0;
    this.exitTarget = 0;
    this.captionKey = '';

    this.cameraPosition = new THREE.Vector3();
    this.cameraTarget = new THREE.Vector3();
    this.smoothedTarget = new THREE.Vector3();
    this.lastSafeCameraPosition = new THREE.Vector3(0, 2.35, 39.5);
    this.hasSafeCameraPosition = false;
    this.cameraInitialized = false;
    this.lastCameraArena = '';
    this.actionFocus = null;
    this.actionFocusUntil = 0;
    this.actionFocusStrength = 0;

    this.frustum = new THREE.Frustum();
    this.visibilitySphere = new THREE.Sphere(new THREE.Vector3(), 1);

    const baseGetState = this.encounters?.getState?.bind(this.encounters);
    if (baseGetState) {
      this.encounters.getState = () => {
        const state = baseGetState();
        if (!this.active) return state;
        const encounter = ENCOUNTERS[this.currentArena];
        state.currentArena = this.currentArena;
        state.id = this.currentArena;
        state.name = this.arena(this.currentArena)?.name || 'INTRO CORRIDOR';
        state.active = this.currentArena !== 'corridor';
        state.cleared = false;
        state.wave = this.currentArena === 'corridor' ? 0 : this.scriptedWave + 1;
        state.totalWaves = encounter?.waves?.length || 0;
        return state;
      };
    }
  }

  resetWorld() {
    this.scheduled.length = 0;
    this.taggedEnemies.clear();
    this.moveOrder = null;
    this.firing = null;
    this.aimSelector = null;
    this.ballisticUntil = 0;
    this.exitAmount = 0;
    this.exitTarget = 0;
    this.caption = null;
    this.captionKey = '';
    this.scriptedWave = 0;
    this.sectionIndex = -1;
    this.gloryShowcaseDone = false;
    this.actionFocus = null;
    this.actionFocusUntil = 0;
    this.actionFocusStrength = 0;
    this.cameraInitialized = false;
    this.hasSafeCameraPosition = false;
    this.lastCameraArena = '';
    this.projectiles?.clear();
    this.encounters?.reset();
    this.effects?.reset();
    this.context.particles?.reset();
    this.context.decals?.reset();
    this.pickups?.reset();
    this.breachSetpiece?.reset();
    this.time?.setScale(1);
    this.lighting?.setExitLight?.(false);
    this.post?.setExitFade?.(0);
    this.post?.setSlowMotion?.(0);
  }

  start() {
    this.resetWorld();
    this.active = true;
    this.localTime = 0;
    this.cueIndex = 0;
    this.currentArena = 'corridor';
    this.time?.resetDirector(0);
    this.player.reset([0, 0.08, 38], Math.PI);
    this.player.godMode = false;
    this.player.cinematicMode = true;
    this.player.controlEnabled = false;
    this.player.movementEnabled = false;
    this.weapons.reset();
    this.rig?.setVisible(true);
    this.lighting?.setArena('corridor');
    this.events?.emit(EVENTS.MUSIC_INTENSITY, { value: 0.3 });
    this.enterTourSection(0, true);
    this.refillAmmo();
    this.updateCaption(true);
    this.processCues();
    return this;
  }

  stop() {
    this.active = false;
    this.firing = null;
    this.scheduled.length = 0;
    this.actionFocus = null;
    this.cameraInitialized = false;
    this.hasSafeCameraPosition = false;
    this.player.godMode = false;
    this.player.cinematicMode = false;
    this.player.controlEnabled = true;
    this.player.movementEnabled = true;
    this.exitAmount = 0;
    this.exitTarget = 0;
    this.post?.setExitFade?.(0);
    this.lighting?.setExitLight?.(false);
    this.time?.setScale(1);
    this.caption = null;
    return this;
  }

  restart() {
    this.loopCount++;
    this.events?.emit(EVENTS.DIRECTOR_LOOP, {
      loop: this.loopCount,
      duration: TOUR_DURATION
    });
    return this.start();
  }

  refillAmmo(fillMagazines = true) {
    if (!this.player?.ammo) return;
    for (const type of Object.keys(this.player.ammo)) {
      this.player.ammo[type] = this.player.maxAmmo?.[type] ?? this.player.ammo[type];
    }
    if (fillMagazines && this.weapons?.magazines) {
      for (const name of Object.keys(this.weapons.magazines)) {
        this.weapons.magazines[name] = WEAPON_TUNING[name]?.magSize ?? this.weapons.magazines[name];
      }
    }
    this.weapons.reloading = false;
    this.weapons.reloadRemaining = 0;
  }

  serviceWeapon() {
    if (!this.weapons || this.firing || this.weapons.glory || this.weapons.reloading) return;
    const name = this.weapons.currentName;
    const tuning = WEAPON_TUNING[name];
    if (!tuning?.magSize || !tuning.ammoType) return;

    const magazine = this.weapons.magazines[name] || 0;
    const reserve = this.player.ammo[tuning.ammoType] || 0;
    if (magazine > Math.max(2, Math.floor(tuning.magSize * 0.28)) || reserve <= 0) return;
    if (this.weapons.reload()) {
      const duration = name === 'shotgun' ? 0.46 : name === 'rocket' ? 0.62 : 0.82;
      this.weapons.reloadRemaining = Math.min(this.weapons.reloadRemaining, duration);
    }
  }

  schedule(time, cue) {
    this.scheduled.push({ time, cue });
    this.scheduled.sort((a, b) => a.time - b.time);
  }

  arena(id) {
    return ARENAS.find(arena => arena.id === id) || null;
  }

  expectedArena() {
    return sectionForTime(this.localTime).section.arena;
  }

  resolvePosition(value, fallback = [0, 0.05, 0]) {
    if (typeof value === 'string') {
      const spawn = this.world?.getSpawn?.(value) || this.world?.spawns?.get?.(value);
      if (spawn) return vector(spawn, new THREE.Vector3());
    }
    return vector(value || fallback, new THREE.Vector3());
  }

  focusOn(point, duration = 1.25, strength = 0.6) {
    if (!point) return;
    this.actionFocus = vector(point, new THREE.Vector3());
    this.actionFocusUntil = this.localTime + duration;
    this.actionFocusStrength = clamp(strength, 0, 0.92);
  }

  retireOtherRooms(id) {
    for (const enemy of [...(this.enemies?.list?.() || [])]) {
      if (enemy.roomId && enemy.roomId !== id) this.enemies.remove(enemy);
    }
    if (this.encounters?.spawnQueue) this.encounters.spawnQueue.length = 0;
  }

  finishTourDemons() {
    const origin = this.player?.body?.position || _eye.set(0, 0, 0);
    for (const enemy of [...(this.enemies?.list?.() || [])]) {
      if (livingEnemy(enemy)) {
        const point = this.aimPoint(enemy, new THREE.Vector3());
        const direction = point.clone().sub(origin).normalize();
        this.enemies.kill(enemy, {
          point,
          normal: direction.clone().multiplyScalar(-1),
          direction,
          source: this.player,
          weapon: 'director',
          amount: enemy.maxHealth + enemy.maxArmour + 1,
          gore: false
        });
      }
      this.enemies.remove(enemy);
    }
    if (this.encounters?.spawnQueue) this.encounters.spawnQueue.length = 0;
  }

  enterTourSection(index, force = false) {
    if (!force && index === this.sectionIndex) return;
    const section = TOUR_SECTIONS[index];
    if (!section) return;

    this.finishTourDemons();
    this.projectiles?.clear();
    this.scheduled.length = 0;
    this.taggedEnemies.clear();
    this.moveOrder = null;
    this.firing = null;
    this.aimSelector = null;
    this.ballisticUntil = 0;
    this.actionFocus = null;
    this.actionFocusUntil = 0;
    this.sectionIndex = index;
    this.currentArena = section.arena;

    if (index < 4 && this.warden?.rig) this.warden.reset();

    this.player.spawn(section.position, section.yaw);
    this.player.godMode = false;
    this.player.cinematicMode = true;
    this.player.controlEnabled = false;
    this.player.movementEnabled = false;
    this.player.health = Math.max(this.player.health, 70);
    this.player.armour = Math.max(this.player.armour, 15);

    this.enterArena(section.arena);
    this.ensureWeapon(section.weapon, true);
    this.refillAmmo();

    for (const [type, position] of section.demons || []) {
      this.enemies.spawn(type, position, {
        roomId: section.arena,
        yaw: 0,
        spawnDuration: type === 'skull' ? 0.24 : 0.32
      });
    }

    this.cameraInitialized = false;
    this.hasSafeCameraPosition = false;
    this.lastCameraArena = '';
  }

  enterArena(id) {
    if (id !== 'corridor') this.retireOtherRooms(id);
    this.currentArena = id;
    this.scriptedWave = 0;
    this.actionFocus = null;
    this.actionFocusUntil = 0;
    const arena = this.arena(id);
    this.lighting?.setArena(id);
    this.events?.emit(EVENTS.MUSIC_INTENSITY, {
      value: arena?.musicIntensity ?? (id === 'corridor' ? 0.3 : 0.7)
    });

    const state = this.encounters?.states?.get(id);
    if (state) {
      const waves = state.encounter?.waves || ENCOUNTERS[id]?.waves || [];
      state.encounter = state.encounter || ENCOUNTERS[id] || { waves: [] };
      state.started = true;
      state.active = true;
      state.cleared = false;
      state.startTimer = 0;
      state.waveIndex = Math.max(-1, waves.length - 1);
      state.waveAge = 0;
      state.clearTimer = 0;
      this.encounters.currentArena = id;
    }

    if (arena?.entryDoor && id !== 'reactor') this.openDoorForCamera(arena.entryDoor);
    this.events?.emit(EVENTS.ARENA_START, {
      id,
      arena,
      name: arena?.name || (id === 'corridor' ? 'INTRO CORRIDOR' : id.toUpperCase()),
      musicIntensity: arena?.musicIntensity ?? 0.3,
      director: true
    });
    this.refillAmmo();
  }

  spawnOne(cue) {
    const spawn = typeof cue.at === 'string'
      ? this.world?.getSpawn?.(cue.at) || this.world?.spawns?.get?.(cue.at)
      : null;
    const position = this.resolvePosition(cue.at || cue.position, [0, 0.05, -10]);
    const enemyType = cue.enemy || cue.demon || 'imp';
    if (enemyType === 'skull') position.y = Math.max(position.y, cue.height || 3.2);

    // Keep the intro breach readable: the demons emerge into the corridor in
    // front of the lens rather than spawning inside it and filling the frame.
    if ((spawn?.roomId || cue.roomId || this.currentArena) === 'corridor') {
      position.z -= 1.8;
      position.x -= 0.25;
    }

    const options = {
      roomId: spawn?.roomId || cue.roomId || this.currentArena,
      yaw: cue.options?.yaw ?? spawn?.yaw,
      ...(cue.options || {}),
      tag: cue.tag || cue.options?.tag || null
    };
    if (options.roomId === 'corridor' && !Number.isFinite(options.speed)) options.speed = 3.5;

    const enemy = this.enemies?.spawn(enemyType, position, options);
    if (enemy && cue.tag) {
      enemy.tag = cue.tag;
      this.taggedEnemies.set(cue.tag, enemy.id);
      this.focusOn(this.aimPoint(enemy, new THREE.Vector3()), 2.2, 0.48);
    }
    return enemy;
  }

  isOnScreen(point, radius = 1) {
    const camera = this.context.camera;
    if (!camera || !point) return true;
    camera.updateMatrixWorld();
    _projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(_projection);
    this.visibilitySphere.center.copy(point);
    this.visibilitySphere.radius = Math.max(0.5, radius);
    if (!this.frustum.intersectsSphere(this.visibilitySphere)) return false;
    camera.getWorldDirection(_cameraForward);
    _direction.subVectors(point, camera.position);
    return _direction.dot(_cameraForward) > -radius;
  }

  nearestEnemy(selector = 'nearest') {
    const list = this.enemies?.list?.() || [];
    let best = null;
    let bestScore = Infinity;
    const origin = this.player.body.position;

    for (const enemy of list) {
      if (!livingEnemy(enemy) || enemy.roomId !== this.currentArena) continue;
      if (typeof selector === 'string' && ['imp', 'brute', 'skull'].includes(selector) && enemy.type !== selector) {
        continue;
      }

      let score = enemy.body.position.distanceToSquared(origin);
      if (this.weapons.currentName === 'plasma' && enemy.type === 'skull') score *= 0.12;
      if (this.weapons.currentName === 'shotgun' && enemy.type === 'skull') score *= 2.5;
      const centre = this.aimPoint(enemy, _point);
      if (this.isOnScreen(centre, enemy.radius || 0.7)) score *= 0.22;
      else score *= 5;
      if (score < bestScore) {
        bestScore = score;
        best = enemy;
      }
    }
    return best;
  }

  findTarget(selector = 'nearest') {
    if (selector?.isWarden) return selector.alive && selector.health > 0 ? selector : null;
    if (selector?.body && livingEnemy(selector)) return selector;
    if (selector === 'warden') return this.warden?.alive ? this.warden : null;
    if (typeof selector === 'string' && this.taggedEnemies.has(selector)) {
      const enemy = this.enemies.get(this.taggedEnemies.get(selector));
      return livingEnemy(enemy) ? enemy : null;
    }
    return this.nearestEnemy(selector);
  }

  aimPoint(target, out = new THREE.Vector3()) {
    if (!target) return out.copy(this.player.body.position).add(new THREE.Vector3(0, 1, -12));
    if (target.isWarden) return target.centre(out);
    out.copy(target.body?.position || target.position);
    if (target.type !== 'skull') out.y += (target.height || 1.8) * 0.55;
    return out;
  }

  targetPoint(cue, out = new THREE.Vector3()) {
    if (cue.target === 'warden' && this.warden?.alive) return this.warden.centre(out);
    if (cue.position && cue.target !== 'nearest' && !this.taggedEnemies.has(cue.target)) {
      return vector(cue.position, out);
    }
    const target = this.findTarget(cue.target || 'nearest');
    return target ? this.aimPoint(target, out) : null;
  }

  aimAt(point) {
    if (!point) return;
    this.player.getEyePosition(_eye);
    _direction.subVectors(point, _eye);
    const horizontal = Math.hypot(_direction.x, _direction.z);
    this.player.yaw = Math.atan2(_direction.x, _direction.z);
    this.player.pitch = clamp(Math.atan2(_direction.y, Math.max(0.001, horizontal)), -1.35, 1.35);
  }

  ensureWeapon(name, immediate = false) {
    if (!WEAPON_TUNING[name]) return;
    const changed = this.weapons.currentName !== name;
    if (changed) {
      this.weapons.select(name);
      this.weapons.magazines[name] = WEAPON_TUNING[name].magSize ?? this.weapons.magazines[name];
    }
    if (immediate) this.rig?.select(name, true);
    this.weapons.equipRemaining = 0;
    this.weapons.overheatRemaining = 0;
    if (changed) {
      this.weapons.reloading = false;
      this.weapons.reloadRemaining = 0;
    }
  }

  fireSingle(cue) {
    const weapon = cue.weapon || this.weapons.currentName;
    const scriptedTarget = this.findTarget(cue.target || 'nearest');
    const point = this.targetPoint(cue, new THREE.Vector3());
    if (!point) return false;

    this.ensureWeapon(weapon, cue.immediate !== false);
    this.refillAmmo(false);
    this.weapons.cooldown = 0;

    const required = WEAPON_TUNING[weapon]?.ammoPerShot || 1;
    if ((this.weapons.magazines[weapon] || 0) < required) {
      if (this.weapons.reloading) return false;
      if (this.weapons.reload()) {
        this.weapons.reloadRemaining = Math.min(
          this.weapons.reloadRemaining,
          weapon === 'rocket' ? 0.38 : 0.3
        );
      }
      return false;
    }
    if (this.weapons.reloading) {
      if (weapon === 'shotgun' && (this.weapons.magazines[weapon] || 0) >= required) {
        this.weapons.cancelReload();
      } else {
        return false;
      }
    }

    this.aimAt(point);
    this.focusOn(point, cue.gore ? 1.45 : 0.9, cue.gore ? 0.72 : 0.48);
    const fired = this.weapons.fireAt(point, { force: true, weapon });
    if (fired && cue.explosionPower && this.projectiles?.active?.length) {
      const projectile = this.projectiles.active[this.projectiles.active.length - 1];
      if (projectile?.owner === this.player) projectile.options.explosionPower = cue.explosionPower;
    }

    if (fired && cue.gore && scriptedTarget && !scriptedTarget.isWarden && livingEnemy(scriptedTarget)) {
      const hitPoint = this.aimPoint(scriptedTarget, new THREE.Vector3());
      const direction = hitPoint.clone().sub(this.player.body.position).normalize();
      this.enemies.damageEnemy(scriptedTarget.id, scriptedTarget.maxHealth * 1.2 + 100, {
        point: hitPoint,
        normal: direction.clone().multiplyScalar(-1),
        direction,
        source: this.player,
        weapon,
        knockback: 18,
        bypassArmour: true,
        goreAmount: 1.7
      });
      if (livingEnemy(scriptedTarget)) {
        this.enemies.kill(scriptedTarget, {
          point: hitPoint,
          normal: direction.clone().multiplyScalar(-1),
          direction,
          source: this.player,
          weapon,
          amount: 180,
          knockback: 18,
          goreAmount: 1.7
        });
      }
    }
    return fired;
  }

  updateContinuousFire() {
    if (!this.firing) {
      this.weapons.fireHeld = false;
      return;
    }
    const target = this.findTarget(this.firing.target || 'nearest');
    if (!target) {
      this.weapons.fireHeld = false;
      return;
    }
    this.ensureWeapon(this.firing.weapon);
    const point = this.aimPoint(target, _point);
    this.aimAt(point);
    this.focusOn(point, 0.22, 0.64);
    this.refillAmmo(false);
    this.weapons.fire(true, true, { target: point });
  }

  drivePlayer(dt) {
    const body = this.player.body;
    this.player.godMode = false;
    this.player.cinematicMode = true;
    this.player.controlEnabled = false;
    this.player.movementEnabled = false;

    const ballistic = this.localTime < this.ballisticUntil;
    if (!ballistic && this.player.dashRemaining <= 0) {
      if (this.moveOrder) {
        const to = this.moveOrder.to;
        const dx = to.x - body.position.x;
        const dz = to.z - body.position.z;
        const distance = Math.hypot(dx, dz);
        if (distance < 0.12) {
          body.position.x = to.x;
          body.position.z = to.z;
          body.velocity.x = 0;
          body.velocity.z = 0;
          this.moveOrder = null;
        } else {
          const speed = this.moveOrder.speed;
          body.velocity.x = dx / distance * speed;
          body.velocity.z = dz / distance * speed;
          this.player.sprinting = this.moveOrder.sprint;
        }
      } else {
        body.velocity.x = damp(body.velocity.x, 0, 10, dt);
        body.velocity.z = damp(body.velocity.z, 0, 10, dt);
        this.player.sprinting = false;
      }
    }

    if (this.firing) {
      const target = this.findTarget(this.firing.target || 'nearest');
      if (target) this.aimAt(this.aimPoint(target, _point));
    } else if (this.aimSelector) {
      const target = this.findTarget(this.aimSelector);
      if (target) this.aimAt(this.aimPoint(target, _point));
    }
    this.player.horizontalSpeed = Math.hypot(body.velocity.x, body.velocity.z);
    this.player.speed = body.velocity.length();
    this.rig?.setMovement(this.player.horizontalSpeed, body.grounded);
  }

  clearEnemies(cue) {
    const preserved = new Set(cue.preserveTags || []);
    const roomId = cue.roomId || this.currentArena;
    this.scheduled = this.scheduled.filter(entry => {
      if (entry.cue.type !== 'spawn') return true;
      const spawn = this.world?.getSpawn?.(entry.cue.at);
      return (spawn?.roomId || entry.cue.roomId || this.currentArena) !== roomId;
    });

    let focused = false;
    for (const enemy of [...(this.enemies?.list?.() || [])]) {
      if (!livingEnemy(enemy) || enemy.roomId !== roomId || preserved.has(enemy.tag)) continue;
      const point = this.aimPoint(enemy, new THREE.Vector3());
      const visible = this.isOnScreen(point, (enemy.radius || 0.6) * 2.2);
      if (!visible) {
        this.enemies.remove(enemy);
        continue;
      }

      if (!focused) {
        this.focusOn(point, 1.15, 0.66);
        focused = true;
      }
      const direction = point.clone().sub(this.player.body.position).normalize();
      this.enemies.kill(enemy, {
        point,
        normal: direction.clone().multiplyScalar(-1),
        direction,
        source: this.player,
        weapon: cue.style || 'shotgun',
        amount: 180,
        knockback: cue.style === 'explosion' ? 17 : 10,
        goreAmount: cue.style === 'plasma' ? 0.85 : 1.5
      });
      if (cue.style === 'explosion') {
        this.events?.emit(EVENTS.EXPLOSION, {
          position: point.toArray(),
          normal: [0, 1, 0],
          radius: 3.2,
          power: 0.45,
          style: 'rocket',
          damageHandled: true,
          physicsHandled: true
        });
      }
    }
  }

  openDoorForCamera(id, intensity = 1) {
    this.doors?.open(id, intensity);
    const door = this.doors?.get(id);
    if (!door) return;
    door.progress = 1;
    door.target = 1;
    door.moving = false;
    if (door.collider) door.collider.enabled = false;
    if (door.field) door.field.visible = false;
    this.doors.applyPose(door, true);
  }

  executeCue(cue) {
    if (!cue) return;
    switch (cue.type) {
      case 'resetTour':
        break;
      case 'arena':
        this.enterArena(cue.id);
        break;
      case 'door':
        if (cue.action === 'open') {
          this.openDoorForCamera(cue.id, cue.intensity || 1);
          if (cue.id === 'door_exit') this.focusOn([0, 4.5, -108], 2.2, 0.7);
        } else if (cue.action === 'lock') {
          if (cue.id !== 'door_reactor' && cue.id !== 'door_breach') this.doors?.lock(cue.id);
        } else if (cue.action === 'unlock') this.doors?.unlock(cue.id);
        else if (cue.action === 'close') this.doors?.close(cue.id);
        break;
      case 'weapon':
        this.ensureWeapon(cue.weapon, Boolean(cue.immediate));
        break;
      case 'reload':
        this.ensureWeapon(cue.weapon || this.weapons.currentName, true);
        this.firing = null;
        this.weapons.fireHeld = false;
        if (this.weapons.reload()) {
          this.weapons.reloadRemaining = Math.min(this.weapons.reloadRemaining, cue.duration || 0.56);
        }
        break;
      case 'damagePlayer': {
        const direction = vector(cue.direction || [0.3, 0, 1], new THREE.Vector3()).normalize();
        this.player.damage(cue.amount || 15, {
          sourcePosition: cue.sourcePosition || this.player.body.position.clone()
            .addScaledVector(direction, 8).toArray(),
          direction: direction.toArray(),
          damageType: cue.damageType || 'fireball',
          ignoreInvulnerability: true
        });
        break;
      }
      case 'move': {
        const destination = vector(cue.to, new THREE.Vector3());
        if (this.currentArena === 'corridor' && this.localTime < 8) {
          destination.z = Math.max(destination.z, 24);
        }
        this.moveOrder = {
          to: destination,
          speed: cue.speed || 8,
          sprint: Boolean(cue.sprint)
        };
        this.ballisticUntil = 0;
        break;
      }
      case 'teleport': {
        const position = this.resolvePosition(cue.position);
        this.player.spawn(position, cue.yaw ?? Math.PI);
        this.player.godMode = false;
        this.player.cinematicMode = true;
        this.player.controlEnabled = false;
        this.player.movementEnabled = false;
        this.moveOrder = null;
        this.ballisticUntil = 0;
        break;
      }
      case 'flicker':
        this.lighting?.setFlicker(cue.roomId, cue.strength, cue.duration);
        break;
      case 'sound':
        this.events?.emit(EVENTS.SOUND, {
          name: cue.name,
          position: cue.position,
          power: cue.power,
          pitch: cue.pitch
        });
        break;
      case 'wallBurst':
        this.breachSetpiece?.burst(cue);
        this.events?.emit(EVENTS.WALL_BURST, {
          position: cue.position,
          normal: cue.normal,
          roomId: cue.roomId,
          power: cue.power || 1
        });
        this.focusOn(cue.position, 1.6, 0.64);
        break;
      case 'spawn': {
        const count = Math.max(1, cue.count || 1);
        for (let i = 0; i < count; i++) {
          this.schedule(this.localTime + i * (cue.interval || 0), { ...cue, count: 1 });
        }
        break;
      }
      case 'spawnOne':
        this.spawnOne(cue);
        break;
      case 'aim':
        this.aimSelector = cue.target || 'nearest';
        break;
      case 'fire':
        this.fireSingle(cue);
        break;
      case 'fireStart':
        this.ensureWeapon(cue.weapon, true);
        this.weapons.magazines[cue.weapon] = WEAPON_TUNING[cue.weapon]?.magSize || 60;
        this.firing = { weapon: cue.weapon, target: cue.target || 'nearest' };
        break;
      case 'fireStop':
        this.firing = null;
        this.weapons.fireHeld = false;
        break;
      case 'fireAt':
        this.fireSingle(cue);
        break;
      case 'enemyAttack': {
        const enemy = this.findTarget(cue.tag || cue.enemy || 'nearest');
        if (!enemy) break;
        this.focusOn(this.aimPoint(enemy, new THREE.Vector3()), 1.6, 0.64);
        if (cue.attack === 'charge') {
          enemy.attackCooldown = 0;
          enemy.chargeCooldown = 0;
          this.enemies.beginCharge(enemy, this.player);
        } else if (cue.attack === 'fireball') {
          enemy.attackCooldown = 0;
          const projectile = this.enemies.launchFireball(enemy, this.player, 'fireball');
          if (projectile && cue.speed) projectile.velocity.setLength(cue.speed);
        }
        break;
      }
      case 'dash':
        this.player.dashCooldownRemaining = 0;
        this.player.performDash(vector(cue.direction || [1, 0, 0], new THREE.Vector3()));
        break;
      case 'captionPulse':
        this.events?.emit(EVENTS.CAPTION, {
          text: cue.text,
          subtext: '',
          duration: 0.75,
          minor: true
        });
        break;
      case 'damageEnemy': {
        const enemy = this.findTarget(cue.tag);
        if (!enemy) break;
        const point = this.aimPoint(enemy, new THREE.Vector3());
        this.enemies.damageEnemy(enemy.id, enemy.maxHealth * (cue.ratio || 0.5), {
          point,
          normal: [0, 1, 0],
          direction: point.clone().sub(this.player.body.position).normalize(),
          source: this.player,
          weapon: 'shotgun',
          stagger: Boolean(cue.stagger),
          knockback: 4
        });
        if (cue.stagger) this.enemies.stagger(enemy, 3);
        this.focusOn(point, 2.5, 0.76);
        break;
      }
      case 'gloryKill': {
        const enemy = this.findTarget(cue.tag);
        if (!enemy) break;
        enemy.staggered = true;
        enemy.staggerRemaining = 3;
        const offset = this.player.body.position.clone().sub(enemy.body.position);
        offset.y = 0;
        if (offset.lengthSq() < 0.01) offset.set(0, 0, 1);
        offset.normalize();
        if (this.player.body.position.distanceTo(enemy.body.position) > 3) {
          this.player.body.position.copy(enemy.body.position).addScaledVector(offset, 2.05);
          this.player.body.previousPosition.copy(this.player.body.position);
        }
        const point = this.aimPoint(enemy, new THREE.Vector3());
        this.aimAt(point);
        this.focusOn(point, 2.5, 0.88);
        this.ensureWeapon('chainsaw', true);
        this.weapons.cooldown = 0;
        if (this.weapons.tryGloryKill(enemy)) this.gloryShowcaseDone = true;
        this.moveOrder = null;
        break;
      }
      case 'clearEnemies':
        this.clearEnemies(cue);
        break;
      case 'rocketJump':
        this.fireSingle({
          weapon: 'rocket',
          position: cue.position || [
            this.player.body.position.x,
            this.player.body.position.y + 0.1,
            this.player.body.position.z - 1.2
          ],
          explosionPower: 1.3
        });
        this.player.addImpulse(cue.impulse || [0, 15.5, -4.5]);
        this.player.body.grounded = false;
        this.ballisticUntil = this.localTime + 3.2;
        this.moveOrder = null;
        this.focusOn(this.player.body.position.clone().add(new THREE.Vector3(0, 2, 0)), 1.6, 0.42);
        break;
      case 'doubleJump':
        this.player.body.grounded = false;
        this.player.airJumpsUsed = 0;
        this.player.performJump(true);
        if (cue.impulse) this.player.addImpulse([cue.impulse[0] || 0, 0, cue.impulse[2] || 0]);
        this.ballisticUntil = Math.max(this.ballisticUntil, this.localTime + 1.1);
        this.focusOn(this.player.body.position.clone().add(new THREE.Vector3(0, 1.2, 0)), 1.1, 0.4);
        break;
      case 'landOn': {
        const position = this.resolvePosition(cue.position);
        this.player.body.position.copy(position);
        this.player.body.previousPosition.copy(position);
        this.player.body.velocity.set(0, 0, 0);
        this.player.body.grounded = true;
        this.player.grounded = true;
        this.player.airJumpsUsed = 0;
        this.ballisticUntil = 0;
        this.moveOrder = null;
        break;
      }
      case 'rocketBarrage': {
        const count = cue.count || 6;
        for (let i = 0; i < count; i++) {
          this.schedule(this.localTime + i * (cue.interval || 0.4), {
            type: 'fire',
            weapon: 'rocket',
            target: cue.target || 'warden',
            explosionPower: 1.25
          });
        }
        break;
      }
      case 'bossRise': {
        const position = this.resolvePosition(cue.at || 'breach_warden', [0, 1.25, -92]);
        position.y = Math.max(1.25, position.y);
        this.warden.deathDuration = 3.15;
        this.warden.spawn(position, {
          baseY: position.y,
          riseDuration: 2.65,
          maxHealth: 5200,
          yaw: 0
        });
        const state = this.encounters?.states?.get('breach');
        if (state) state.bossSpawned = true;
        this.lighting?.setArena('breach');
        this.focusOn(this.warden.centre(new THREE.Vector3()), 9.5, 0.76);
        break;
      }
      case 'bossAttack':
        if (this.warden?.alive && !this.warden.attack && this.warden.state !== 'rising') {
          this.warden.startAttack(cue.attack, this.player);
          this.focusOn(this.warden.centre(new THREE.Vector3()), 1.8, 0.74);
        }
        break;
      case 'bossVulnerable':
        if (this.warden) this.warden.coreExposure = cue.active ? 999 : 0;
        break;
      case 'bossPhase':
        if (this.warden?.rig) {
          this.warden.health = Math.min(this.warden.health, this.warden.maxHealth * 0.3);
          this.warden.setPhase(cue.phase);
        }
        break;
      case 'bossDeath':
        if (this.warden?.alive) {
          this.warden.deathDuration = 1.55;
          this.warden.beginDeath({ source: this.player });
          this.focusOn(this.warden.centre(new THREE.Vector3()), 3.2, 0.9);
        }
        break;
      case 'explosion':
        this.events?.emit(EVENTS.EXPLOSION, {
          position: cue.position,
          normal: [0, 1, 0],
          radius: cue.radius || 7,
          power: cue.power || 1,
          style: cue.style || 'rocket',
          physicsHandled: true,
          damageHandled: true
        });
        break;
      case 'slowMotion':
        this.events?.emit(EVENTS.SLOW_MOTION, {
          scale: cue.scale || 0.2,
          duration: cue.duration || 1.7
        });
        break;
      case 'exitLight':
        this.lighting?.setExitLight?.(cue.active, cue.intensity || 1, [0, 4.5, -106.5]);
        break;
      case 'fadeExit':
        this.exitTarget = cue.amount || 0;
        break;
      case 'shake':
        this.events?.emit(EVENTS.SHAKE, {
          amount: cue.amount || 0.5,
          duration: cue.duration || 0.5
        });
        break;
      default:
        this.context.executeDirectorCue?.(cue);
        break;
    }
  }

  processCues() {
    while (this.cueIndex < this.cues.length && this.cues[this.cueIndex].time <= this.localTime + 1e-5) {
      const cue = this.cues[this.cueIndex++];
      try {
        this.executeCue(cue);
      } catch (error) {
        console.error(`Director cue failed at ${cue.time}s (${cue.type})`, error);
      }
    }

    while (this.scheduled.length && this.scheduled[0].time <= this.localTime + 1e-5) {
      const entry = this.scheduled.shift();
      try {
        if (entry.cue.type === 'spawn') this.spawnOne(entry.cue);
        else this.executeCue(entry.cue);
      } catch (error) {
        console.error(`Scheduled director cue failed (${entry.cue.type})`, error);
      }
    }
  }

  updateCaption(force = false) {
    const data = TOUR_CAPTIONS.find(item =>
      this.localTime >= item.start && this.localTime < item.end
    ) || null;
    const key = data ? `${data.start}:${data.text}` : '';
    if (!force && key === this.captionKey) return;
    this.captionKey = key;
    this.caption = data;
    if (data) {
      this.events?.emit(EVENTS.CAPTION, {
        text: data.text,
        subtext: data.subtext,
        duration: data.duration ?? Math.min(2.8, data.end - data.start)
      });
    }
  }

  syncScriptedProgress() {
    if (this.currentArena === 'reactor') {
      this.scriptedWave = this.localTime < 11.5 ? 0 : this.localTime < 15.4 ? 1 : 2;
    } else if (this.currentArena === 'foundry') {
      this.scriptedWave = this.localTime < 25 ? 0 : this.localTime < 28 ? 1 : 2;
    } else if (this.currentArena === 'breach') {
      this.scriptedWave = this.localTime < 55.5 ? 0 : 2;
    } else {
      this.scriptedWave = 0;
    }
  }

  timelineFailsafe() {
    const expected = sectionForTime(this.localTime);
    if (expected.index !== this.sectionIndex) {
      this.enterTourSection(expected.index, true);
    } else if (expected.section.arena !== this.currentArena) {
      this.enterTourSection(expected.index, true);
    }

    const t = this.localTime;
    if (!this.weapons.glory) {
      if (this.sectionIndex === 1 && this.weapons.currentName !== 'shotgun') {
        this.ensureWeapon('shotgun', true);
      } else if (this.sectionIndex === 2 && t < 30.8 && this.weapons.currentName !== 'plasma') {
        this.ensureWeapon('plasma', true);
      } else if (this.sectionIndex === 2 && t >= 32.45 && this.weapons.currentName !== 'plasma') {
        this.ensureWeapon('plasma', true);
      } else if (this.sectionIndex >= 3 && this.weapons.currentName !== 'rocket') {
        this.ensureWeapon('rocket', true);
      }
    }

    if (t >= 31.4 && t < 32.25 && !this.gloryShowcaseDone && !this.weapons.glory) {
      let brute = this.findTarget('gloryBrute');
      if (!brute) {
        brute = this.enemies.spawn('brute', [0, 0.1, -58], {
          roomId: 'foundry',
          tag: 'gloryBrute',
          spawnDuration: 0.05
        });
        brute.tag = 'gloryBrute';
        this.taggedEnemies.set('gloryBrute', brute.id);
      }
      brute.armour = 0;
      brute.health = Math.min(brute.health, brute.maxHealth * 0.24);
      this.enemies.stagger(brute, 3);
      this.executeCue({ type: 'gloryKill', tag: 'gloryBrute', healthDrops: 7 });
    }

    if (t >= 48.2 && !this.warden?.rig) {
      this.executeCue({ type: 'bossRise', at: 'breach_warden' });
    }
    if (t >= 56.85 && this.warden?.alive) {
      this.executeCue({ type: 'bossDeath' });
    }
    if (t >= 58.1) {
      const exit = this.doors?.get('door_exit');
      if (exit && exit.progress < 0.99) {
        this.openDoorForCamera('door_exit', 2);
        this.lighting?.setExitLight?.(true, 4, [0, 4.5, -106.5]);
      }
    }
  }

  finalizeBossForTour() {
    const warden = this.warden;
    if (
      this.localTime < 58.35 ||
      !warden ||
      warden.state !== 'dying' ||
      warden.deathReported
    ) return;
    warden.deathTime = warden.deathDuration;
    warden.deathExplosionIndex = 6;
    warden.updateDeath(0);
  }

  update(dt, time) {
    if (!this.active) return;
    const clock = time?.directorTime;
    if (Number.isFinite(clock)) {
      if (clock + 1 < this.localTime) {
        this.restart();
        return;
      }
      this.localTime = clock;
    } else {
      this.localTime += dt;
      if (this.localTime >= TOUR_DURATION) {
        this.restart();
        return;
      }
    }

    const expected = sectionForTime(this.localTime);
    if (expected.index !== this.sectionIndex) this.enterTourSection(expected.index);

    this.processCues();
    this.timelineFailsafe();
    this.syncScriptedProgress();
    this.serviceWeapon();
    this.drivePlayer(dt);
    this.updateContinuousFire();
    this.updateCaption();
    this.finalizeBossForTour();
    this.exitAmount = damp(this.exitAmount, this.exitTarget, 3.5, dt);
    this.post?.setExitFade?.(this.exitAmount);
  }

  sampleCamera(time, outPosition, outTarget) {
    const points = this.cameraPoints;
    let index = points.length - 2;
    for (let i = 0; i < points.length - 1; i++) {
      if (time >= points[i].time && time < points[i + 1].time) {
        index = i;
        break;
      }
    }
    const a = points[index];
    const b = points[index + 1];
    const t = smoothstep(a.time, b.time, time);
    vector(a.position, outPosition).lerp(vector(b.position, _point), t);
    vector(a.target, outTarget).lerp(vector(b.target, _point), t);
    return THREE.MathUtils.lerp(a.fov || 84, b.fov || 84, t);
  }

  scoreCameraPose(position, target, desired) {
    const physics = this.world?.physics;
    if (!physics) return position.distanceToSquared(desired) * 0.01;
    if (physics.overlapsSphere?.(position, 0.42)) return 10000;

    let score = position.distanceToSquared(desired) * 0.012;
    _direction.subVectors(target, position);
    const distance = _direction.length();
    if (distance > 0.1 && physics.raycast) {
      _direction.multiplyScalar(1 / distance);
      const hit = physics.raycast(position, _direction, distance, 0xffffffff);
      if (hit && hit.distance < distance - 1.15) {
        score += 80 + (distance - hit.distance) * 2;
      }
      if (hit && hit.distance < 0.5) score += 5000;
    }
    return score;
  }

  fallbackCameraPosition(target, desired, out) {
    if (this.currentArena === 'corridor') out.set(-0.8, 2.3, 31);
    else out.copy(desired).add(_point.set(0, 1.2, 1.4));
    return out;
  }

  resolveCameraPose(desired, target, out) {
    const physics = this.world?.physics;
    if (!physics) return out.copy(desired);

    let bestScore = this.scoreCameraPose(desired, target, desired);
    _cameraBest.copy(desired);
    if (bestScore < 1) return out.copy(_cameraBest);

    const offsets = [
      [0, 0.55, 0],
      [0, 1.1, 0],
      [0.65, 0.4, 0],
      [-0.65, 0.4, 0],
      [0, 0.4, 0.8],
      [0, 0.4, -0.8]
    ];
    for (const offset of offsets) {
      _cameraCandidate.copy(desired).add(_point.set(offset[0], offset[1], offset[2]));
      const score = this.scoreCameraPose(_cameraCandidate, target, desired);
      if (score < bestScore) {
        bestScore = score;
        _cameraBest.copy(_cameraCandidate);
      }
    }
    if (bestScore >= 4500) {
      this.fallbackCameraPosition(target, desired, _cameraCandidate);
      const fallbackScore = this.scoreCameraPose(_cameraCandidate, target, desired);
      if (fallbackScore < bestScore) _cameraBest.copy(_cameraCandidate);
    }
    return out.copy(_cameraBest);
  }

  applyCamera(camera, dt = 1 / 60) {
    if (!camera || !this.active) return;
    const immediate = dt >= 0.5 || !this.cameraInitialized || this.lastCameraArena !== this.currentArena;
    const fov = this.sampleCamera(this.localTime, this.cameraPosition, this.cameraTarget);

    if (this.localTime >= 8) {
      this.player.getEyePosition(_eye);
      this.cameraPosition.copy(_eye);
      this.player.getForward(_cameraForward);
      this.cameraTarget.copy(_eye).addScaledVector(_cameraForward, 14);

      if (this.localTime >= 48 && this.localTime < 51.2) {
        this.cameraPosition.y += 0.3;
        this.cameraPosition.z += 0.6;
      }
    }

    if (this.actionFocus && this.localTime <= this.actionFocusUntil) {
      const blend = this.localTime < 8
        ? this.actionFocusStrength
        : this.actionFocusStrength * 0.68;
      this.cameraTarget.lerp(this.actionFocus, blend);
    }

    this.resolveCameraPose(this.cameraPosition, this.cameraTarget, this.cameraPosition);
    const physics = this.world?.physics;
    const obstructed = physics?.overlapsSphere?.(this.cameraPosition, 0.36);
    if (obstructed && this.hasSafeCameraPosition) {
      this.cameraPosition.copy(this.lastSafeCameraPosition);
    } else if (!obstructed) {
      this.lastSafeCameraPosition.copy(this.cameraPosition);
      this.hasSafeCameraPosition = true;
    }
    camera.position.copy(this.cameraPosition);

    if (immediate) this.smoothedTarget.copy(this.cameraTarget);
    else {
      const lambda = this.localTime < 8 ? 9 : 16;
      this.smoothedTarget.x = damp(this.smoothedTarget.x, this.cameraTarget.x, lambda, dt);
      this.smoothedTarget.y = damp(this.smoothedTarget.y, this.cameraTarget.y, lambda, dt);
      this.smoothedTarget.z = damp(this.smoothedTarget.z, this.cameraTarget.z, lambda, dt);
    }

    camera.up.set(0, 1, 0);
    camera.lookAt(this.smoothedTarget);
    const breathing = Math.sin(this.localTime * 1.7) * 0.06;
    const targetFov = fov + breathing;
    camera.fov = immediate ? targetFov : damp(camera.fov, targetFov, 10, Math.max(0.001, dt));
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    this.cameraInitialized = true;
    this.lastCameraArena = this.currentArena;
  }

  getHudState() {
    return {
      active: this.active,
      mode: 'director',
      localTime: this.localTime,
      progress: this.localTime / TOUR_DURATION,
      loop: this.loopCount,
      caption: this.caption,
      arena: this.currentArena,
      text: this.caption?.text || '',
      subtext: this.caption?.subtext || ''
    };
  }
}