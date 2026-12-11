import * as THREE from 'three';
import { EVENTS } from '../core/events.js';
import { clamp, damp, smoothstep } from '../core/math.js';

const _eye = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _point = new THREE.Vector3();
const _side = new THREE.Vector3();
const _centre = new THREE.Vector3();

const TOUR_STAGES = [
  { start: 0, arena: 'corridor', name: 'INTRO CORRIDOR' },
  { start: 8, arena: 'reactor', name: 'REACTOR HALL' },
  { start: 20, arena: 'foundry', name: 'FLOODED FOUNDRY' },
  { start: 34, arena: 'foundry', name: 'FOUNDRY AIRBORNE ASSAULT' },
  { start: 48, arena: 'breach', name: 'THE BREACH' }
];

const KILL_TRACK = [
  [0, 0],
  [5.3, 0],
  [8, 4],
  [11.5, 6],
  [15.4, 9],
  [19.1, 11],
  [20, 11],
  [24.8, 16],
  [28, 20],
  [31.45, 29],
  [33, 30],
  [34, 30],
  [38, 36],
  [42, 42],
  [45.8, 47],
  [48, 47],
  [56.85, 48],
  [57.25, 49],
  [60, 49]
];

const FOUNDRY_CAST = [
  ['imp', [-6.5, 0.1, -55.5]],
  ['imp', [5.8, 0.1, -56.5]],
  ['imp', [-8.5, 0.1, -47]],
  ['imp', [8.5, 0.1, -50]],
  ['imp', [-4, 0.1, -37.5]],
  ['imp', [5, 0.1, -39]],
  ['imp', [-11, 5.2, -48]],
  ['imp', [11, 5.2, -43]],
  ['skull', [-13, 4.6, -45]],
  ['skull', [13, 4.8, -47]],
  ['skull', [-5, 5.6, -54]],
  ['skull', [7, 5.2, -41]]
];

function living(enemy) {
  return Boolean(enemy && enemy.alive !== false && !enemy.dead && enemy.health > 0);
}

function sampledKills(time) {
  let value = 0;
  for (let i = 0; i < KILL_TRACK.length - 1; i++) {
    const a = KILL_TRACK[i];
    const b = KILL_TRACK[i + 1];
    if (time >= a[0] && time <= b[0]) {
      const t = smoothstep(a[0], b[0], time);
      value = Math.floor(a[1] + (b[1] - a[1]) * t + 0.001);
      break;
    }
    if (time > b[0]) value = b[1];
  }
  return value;
}

function stageForTime(time) {
  let index = 0;
  for (let i = 1; i < TOUR_STAGES.length; i++) {
    if (time >= TOUR_STAGES[i].start) index = i;
  }
  return index;
}

function waveForTime(director) {
  const t = director.localTime;
  if (director.currentArena === 'reactor') {
    return { wave: t < 11.5 ? 1 : t < 15.4 ? 2 : 3, total: 3 };
  }
  if (director.currentArena === 'foundry') {
    return { wave: t < 25 ? 1 : t < 28 ? 2 : 3, total: 3 };
  }
  if (director.currentArena === 'breach') {
    return { wave: t < 55.5 ? 1 : 3, total: 3 };
  }
  return { wave: 0, total: 0 };
}

function vitalsForTime(time) {
  if (time < 8) return { health: 100, armour: 25 };
  if (time < 20) return { health: 96, armour: 22 };
  if (time < 31.45) return { health: 97, armour: 26 };
  if (time < 34) return { health: 100, armour: 32 };
  if (time < 48) return { health: 94, armour: 31 };
  return { health: 88, armour: 36 };
}

function enemyCentre(enemy, out) {
  out.copy(enemy.body.position);
  if (enemy.type !== 'skull') out.y += (enemy.height || 1.8) * 0.55;
  return out;
}

/**
 * Authored presentation layer for the sixty-second tour. The simulation remains
 * live; this layer supplies deterministic staging, hard section cuts, readable
 * cameras and a properly showcased execution.
 */
export function installTourPolish(director) {
  if (!director || director.__tourPolished) return;
  director.__tourPolished = true;
  director.tourKillCount = 0;
  director.tourStageIndex = 0;
  director.corridorSpawnIndex = 0;
  director.exitLightPrimed = false;
  director.executionFocus = null;
  director.tourPulseFlags = new Set();

  const start = director.start.bind(director);
  director.start = () => {
    const result = start();
    director.tourKillCount = 0;
    director.tourStageIndex = 0;
    director.corridorSpawnIndex = 0;
    director.exitLightPrimed = false;
    director.executionFocus = null;
    director.tourPulseFlags.clear();
    director.player.health = 100;
    director.player.armour = 25;
    return result;
  };

  const enterTourSection = director.enterTourSection.bind(director);
  director.enterTourSection = (index, force = false) => {
    const result = enterTourSection(index, force);
    director.tourStageIndex = index;
    director.cameraInitialized = false;
    director.hasSafeCameraPosition = false;

    if (index === 3) {
      // A real, visible cast occupies the floor, lava bridges and both catwalks.
      // It is replenished during the airborne sequence instead of leaving an
      // empty room with a fictional hostile count on the HUD.
      for (const [type, position] of FOUNDRY_CAST) {
        director.enemies.spawn(type, position, {
          roomId: 'foundry',
          spawnDuration: type === 'skull' ? 0.18 : 0.28,
          yaw: 0
        });
      }
      director.schedule(38.4, {
        type: 'spawn',
        enemy: 'imp',
        at: 'foundry_catwalk_e_spawn',
        count: 3,
        interval: 0.2
      });
      director.schedule(40.2, {
        type: 'spawn',
        enemy: 'skull',
        at: 'foundry_skull_s',
        count: 3,
        interval: 0.18
      });
      director.schedule(42.2, {
        type: 'spawn',
        enemy: 'imp',
        at: 'foundry_south_r',
        count: 4,
        interval: 0.18,
        spread: 1.4
      });
    }
    return result;
  };

  const update = director.update.bind(director);
  director.update = (dt, time) => {
    const previousTime = director.localTime;
    const previousStage = director.tourStageIndex;
    update(dt, time);

    const looping = director.localTime < previousTime - 1;
    if (looping) {
      director.tourKillCount = 0;
      director.tourPulseFlags.clear();
      director.executionFocus = null;
    }

    const stage = stageForTime(director.localTime);
    if (stage !== previousStage || stage !== director.tourStageIndex) {
      // Section changes are hard editorial cuts. No old arena, target, camera
      // smoothing or caption can leak into the next shot.
      director.tourStageIndex = stage;
      director.cameraInitialized = false;
      director.hasSafeCameraPosition = false;
      director.smoothedTarget.set(0, 0, 0);
      director.captionKey = '';
      director.updateCaption(true);
    }

    director.tourKillCount = looping
      ? sampledKills(director.localTime)
      : Math.max(director.tourKillCount, sampledKills(director.localTime));

    const pulses = [
      [34.42, 'rocketJump', 'ROCKET JUMP'],
      [35.17, 'doubleJump', 'DOUBLE JUMP'],
      [37.42, 'catwalk', 'CATWALK // HEIGHT ADVANTAGE'],
      [31.02, 'execution', 'RIPSAW // GLORY KILL']
    ];
    for (const [at, key, text] of pulses) {
      if (director.localTime >= at && !director.tourPulseFlags.has(key)) {
        director.tourPulseFlags.add(key);
        director.events?.emit(EVENTS.CAPTION, {
          text,
          subtext: '',
          duration: key === 'execution' ? 1.05 : 0.9,
          minor: true
        });
      }
    }

    if (director.localTime >= 57.55 && !director.exitLightPrimed) {
      director.exitLightPrimed = true;
      director.openDoorForCamera('door_exit', 2);
      director.lighting?.setExitLight?.(true, 4, [0, 4.5, -103.5]);
      director.focusOn([0, 4.5, -108], 1.4, 0.42);
    }
    if (director.localTime >= 59) {
      director.exitTarget = Math.max(director.exitTarget, 0.86);
    }
  };

  const getState = director.encounters?.getState?.bind(director.encounters);
  if (getState) {
    director.encounters.getState = () => {
      const state = getState();
      if (!director.active) return state;
      const wave = waveForTime(director);
      let hostiles = 0;
      for (const enemy of director.enemies?.list?.() || []) {
        if (living(enemy) && enemy.roomId === director.currentArena) hostiles++;
      }
      if (director.currentArena === 'breach' && director.warden?.alive) hostiles++;

      state.currentArena = director.currentArena;
      state.id = director.currentArena;
      state.active = director.currentArena !== 'corridor';
      state.cleared = false;
      state.wave = wave.wave;
      state.totalWaves = wave.total;
      state.enemiesAlive = hostiles;
      state.killCount = director.tourKillCount;
      state.pendingSpawns = director.scheduled.filter(entry => entry.cue.type === 'spawn').length;
      state.tourStage = director.tourStageIndex;
      state.tourStageName = TOUR_STAGES[director.tourStageIndex]?.name || state.name;
      return state;
    };
  }

  const spawnOne = director.spawnOne.bind(director);
  director.spawnOne = cue => {
    const roomId = cue.roomId || director.currentArena;
    if (roomId !== 'corridor') return spawnOne(cue);

    // Intro demons pour through the broken wall onto the floor. The old fourth
    // spawn began halfway up an incomplete climb route and read as a floating
    // imp. Wall climbing remains showcased by the reactor vents.
    const slots = [
      [1.65, 0.08, 21.8],
      [2.45, 0.08, 24.1],
      [1.45, 0.08, 26.1],
      [2.65, 0.08, 27.2]
    ];
    const slot = slots[director.corridorSpawnIndex++ % slots.length];
    const adjusted = {
      ...cue,
      at: [slot[0] + 0.25, slot[1], slot[2] + 1.8],
      options: { ...(cue.options || {}), climbing: false }
    };
    const enemy = spawnOne(adjusted);
    if (enemy) {
      enemy.climbing = false;
      enemy.climbComplete = true;
      enemy.climbRoute = null;
      if (enemy.state === 'climb') enemy.state = 'combat';
    }
    return enemy;
  };

  const clearEnemies = director.clearEnemies.bind(director);
  director.clearEnemies = cue => {
    if (cue.style !== 'plasma') return clearEnemies(cue);

    const preserveTags = [...(cue.preserveTags || [])];
    let kept = 0;
    for (const enemy of director.enemies?.list?.() || []) {
      if (!living(enemy) || enemy.roomId !== cue.roomId || enemy.type !== 'skull' || kept >= 2) continue;
      const tag = `tour_plasma_target_${kept++}`;
      enemy.tag = tag;
      director.taggedEnemies.set(tag, enemy.id);
      preserveTags.push(tag);
    }
    return clearEnemies({ ...cue, preserveTags });
  };

  const executeCue = director.executeCue.bind(director);
  director.executeCue = cue => {
    if (cue?.type === 'explosion' && cue.style === 'warden') {
      return executeCue({
        ...cue,
        radius: (cue.radius || 12) * 0.82,
        power: (cue.power || 1) * 0.52
      });
    }

    const result = executeCue(cue);
    if (cue?.type === 'bossRise' && director.warden?.group) {
      // The boss is a true room-dominating creature, not a distant regular
      // humanoid. Gameplay height and aim centre are enlarged with the rig.
      director.warden.group.scale.setScalar(1.22);
      director.warden.height = Math.max(director.warden.height, 11.25);
      director.warden.body.height = director.warden.height;
      director.warden.radius = Math.max(director.warden.radius, 3.05);
      director.warden.body.radius = director.warden.radius;
    }
    return result;
  };

  const tryGloryKill = director.weapons.tryGloryKill.bind(director.weapons);
  director.weapons.tryGloryKill = target => {
    const before = new Set(director.pickups?.records || []);
    const result = tryGloryKill(target);
    if (!result || !director.active) return result;

    const position = target?.body?.position
      ? target.body.position.clone()
      : director.player.body.position.clone();
    position.y += (target?.height || 2.5) * 0.45;
    director.executionFocus = position.clone();

    let index = 0;
    for (const drop of director.pickups?.records || []) {
      if (before.has(drop) || !drop.glory) continue;
      // Delay attraction, not the ballistic simulation. The green crosses arc
      // through the execution shot for more than a second before flying to the
      // player, so the health reward is unmistakable.
      drop.age = -0.9 - index * 0.045;
      drop.lifetime = Math.max(drop.lifetime, 20);
      drop.attractionRange = 8;
      drop.roomId = director.currentArena;
      drop.velocity.x *= 1.35;
      drop.velocity.z *= 1.35;
      drop.velocity.y += 1.8 + (index % 3) * 0.45;
      index++;
    }

    director.lighting?.requestFlash(position, 0x62ff9a, 24, 9, 1.15);
    director.events?.emit(EVENTS.PARTICLE, {
      type: 'embers',
      position: position.toArray(),
      count: 24,
      power: 0.75,
      color: 0x62ff9a,
      speed: [2, 6]
    });
    return result;
  };

  const updatePickups = director.pickups?.update?.bind(director.pickups);
  if (updatePickups) {
    director.pickups.update = (dt, player) => {
      const result = updatePickups(dt, player);
      if (director.active) {
        for (const record of director.pickups.records) {
          if (record.glory && record.object.visible) record.object.scale.multiplyScalar(1.28);
        }
      }
      return result;
    };
  }

  const drivePlayer = director.drivePlayer.bind(director);
  director.drivePlayer = dt => {
    drivePlayer(dt);

    const targets = vitalsForTime(director.localTime);
    director.player.health = clamp(director.player.health, 55, 100);
    director.player.armour = clamp(director.player.armour, 0, 50);
    director.player.health = damp(director.player.health, targets.health, 1.35, dt);
    director.player.armour = damp(director.player.armour, targets.armour, 1.15, dt);

    const body = director.player.body;
    const execution = director.weapons.glory ||
      (director.localTime > 30.45 && director.localTime < 33.2);
    if (execution) return;

    for (const enemy of director.enemies?.list?.() || []) {
      if (!living(enemy) || enemy.roomId !== director.currentArena || enemy.climbing) continue;
      if (enemy.state === 'charge' || enemy.state === 'lunge') continue;

      const minimum = enemy.type === 'brute' ? 3.4 : enemy.type === 'skull' ? 2.35 : 2.8;
      let dx = enemy.body.position.x - body.position.x;
      let dz = enemy.body.position.z - body.position.z;
      let distance = Math.hypot(dx, dz);
      if (distance >= minimum) continue;

      if (distance < 0.001) {
        dx = Math.sin(enemy.yaw || 0);
        dz = Math.cos(enemy.yaw || 0);
        distance = 1;
      }
      enemy.body.position.x = body.position.x + dx / distance * minimum;
      enemy.body.position.z = body.position.z + dz / distance * minimum;
      enemy.body.velocity.x *= 0.3;
      enemy.body.velocity.z *= 0.3;
    }
  };

  director.nearestEnemy = function nearestEnemy(selector = 'nearest') {
    let best = null;
    let bestScore = Infinity;
    const origin = this.player.body.position;
    this.player.getEyePosition(_eye);

    for (const enemy of this.enemies?.list?.() || []) {
      if (!living(enemy) || enemy.roomId !== this.currentArena) continue;
      if (['imp', 'brute', 'skull'].includes(selector) && enemy.type !== selector) continue;

      let score = enemy.body.position.distanceToSquared(origin);
      if (this.weapons.currentName === 'plasma' && enemy.type === 'skull') score *= 0.12;
      if (this.weapons.currentName === 'shotgun' && enemy.type === 'skull') score *= 2.5;

      const centre = this.aimPoint(enemy, new THREE.Vector3());
      const onScreen = this.isOnScreen(centre, enemy.radius || 0.7);
      score *= onScreen ? 0.2 : 5;

      const clear = this.enemies.navigation?.hasLineOfSight?.(_eye, centre) ?? true;
      if (!clear) score *= 18;
      if (score < bestScore) {
        bestScore = score;
        best = enemy;
      }
    }
    return best;
  };

  const scoreCameraPose = director.scoreCameraPose.bind(director);
  director.scoreCameraPose = (position, target, desired) => {
    let score = scoreCameraPose(position, target, desired);
    for (const enemy of director.enemies?.list?.() || []) {
      if (!living(enemy) || enemy.roomId !== director.currentArena) continue;
      const centreY = enemy.body.position.y + (enemy.type === 'skull' ? 0 : (enemy.height || 1.8) * 0.5);
      const dx = position.x - enemy.body.position.x;
      const dy = position.y - centreY;
      const dz = position.z - enemy.body.position.z;
      const clearance = (enemy.radius || 0.6) + 0.82;
      const distanceSquared = dx * dx + dy * dy + dz * dz;
      if (distanceSquared < clearance * clearance) {
        score += 1600 + (clearance * clearance - distanceSquared) * 900;
      }
    }
    return score;
  };

  function actionTarget(cameraPosition, currentTarget) {
    const candidates = [];
    for (const enemy of director.enemies?.list?.() || []) {
      if (!living(enemy) || enemy.roomId !== director.currentArena) continue;
      enemyCentre(enemy, _point);
      const distance = _point.distanceTo(cameraPosition);
      if (distance > 38 || distance < 2.2) continue;
      const clear = director.enemies.navigation?.hasLineOfSight?.(cameraPosition, _point) ?? true;
      if (!clear) continue;
      const currentDistance = _point.distanceTo(currentTarget);
      candidates.push({
        enemy,
        point: _point.clone(),
        score: currentDistance * 0.75 + distance * 0.08 + (enemy.type === 'brute' ? -1.5 : 0)
      });
    }
    candidates.sort((a, b) => a.score - b.score);
    if (!candidates.length) return null;

    _centre.set(0, 0, 0);
    const count = Math.min(4, candidates.length);
    for (let i = 0; i < count; i++) _centre.add(candidates[i].point);
    _centre.multiplyScalar(1 / count);
    _centre.y = clamp(_centre.y, 1.35, director.currentArena === 'foundry' ? 5.4 : 6.5);
    return _centre;
  }

  function cullLensProjectiles(cameraPosition) {
    const projectiles = director.projectiles;
    if (!projectiles?.active) return;
    for (const projectile of [...projectiles.active]) {
      if (projectile.friendly) continue;
      const radius = projectile.type === 'wardenWave' || projectile.type === 'wardenFireball' ? 7 : 5.25;
      if (projectile.body.position.distanceToSquared(cameraPosition) < radius * radius) {
        projectiles.destroy(projectile);
      }
    }
  }

  director.applyCamera = function applyCamera(camera, dt = 1 / 60) {
    if (!camera || !this.active) return;

    const immediate = dt >= 0.5 || !this.cameraInitialized || this.lastCameraArena !== this.currentArena;
    let fov = this.sampleCamera(this.localTime, this.cameraPosition, this.cameraTarget);
    const t = this.localTime;
    const execution = t >= 30.45 && t < 33.2;
    const airborne = t >= 34 && t < 46.6;

    if (t >= 8) {
      this.player.getEyePosition(_eye);
      this.player.getForward(_forward);

      const rocketSection = t >= 34 && t < 48;
      const bossSection = t >= 48;
      const boom = bossSection ? 2.8 : rocketSection ? 2.5 : 1.9;
      const lift = bossSection ? 0.95 : rocketSection ? 0.9 : 0.62;

      this.cameraPosition.copy(_eye).addScaledVector(_forward, -boom);
      this.cameraPosition.y += lift;
      this.cameraTarget.copy(_eye).addScaledVector(_forward, 13);

      if (!bossSection) {
        const composed = actionTarget(this.cameraPosition, this.cameraTarget);
        if (composed) this.cameraTarget.lerp(composed, rocketSection ? 0.84 : 0.58);
        else if (this.currentArena === 'foundry') {
          this.cameraTarget.lerp(_point.set(0, 2.4, -47.5), 0.42);
        }
      }
    }

    if (airborne) {
      // Side-on tracking makes the rocket jump, second jump and catwalk landing
      // readable as physical movement rather than a sequence of ceiling shots.
      if (t < 37.35) {
        const blend = smoothstep(34, 37.35, t);
        this.cameraPosition.set(
          7.2 - blend * 10.2,
          3.9 + blend * 4.5,
          -44.2 - blend * 1.2
        );
        this.cameraTarget.copy(this.player.body.position);
        this.cameraTarget.y += 1.15;
        this.cameraTarget.addScaledVector(_forward, 1.7);
      } else {
        if (t < 40.5) this.cameraPosition.set(-3.8, 8.5, -45.5);
        else if (t < 44) this.cameraPosition.set(1.8, 8.9, -46.8);
        else this.cameraPosition.set(5.4, 9.3, -48.8);

        const composed = actionTarget(this.cameraPosition, this.cameraTarget);
        if (composed) {
          this.cameraTarget.copy(composed);
        } else {
          this.cameraTarget.copy(this.player.body.position);
          this.cameraTarget.y += 1.2;
        }
        if (t >= 44.15 && t < 45.35) {
          this.cameraTarget.lerp(_point.copy(this.player.body.position).add(_side.set(0, 1.3, 0)), 0.72);
        }
      }
      fov = 88;
    } else if (execution) {
      const tagged = this.taggedEnemies.get('gloryBrute');
      const brute = tagged ? this.enemies.get(tagged) : null;
      if (brute) {
        enemyCentre(brute, _point);
        _point.y = brute.body.position.y + 1.5;
        this.executionFocus = this.executionFocus || _point.clone();
      }
      _point.copy(this.executionFocus || _side.set(0, 1.5, -58));
      _side.subVectors(this.player.body.position, _point).setY(0);
      if (_side.lengthSq() < 0.01) _side.set(0, 0, 1);
      else _side.normalize();

      this.cameraPosition.copy(_point)
        .addScaledVector(_side, 3.7);
      this.cameraPosition.x += 3.7;
      this.cameraPosition.y = _point.y + 2.1;
      this.cameraTarget.copy(_point);
      this.cameraTarget.y += 0.12;
      fov = 76;
    } else if (t >= 48 && t < 57.9 && this.warden?.rig) {
      this.warden.centre(_point);
      if (t < 51.2) {
        this.cameraPosition.set(5.2, 2.85, -76);
      } else if (t < 54.2) {
        this.cameraPosition.set(8.5, 3.35, -77);
      } else if (t < 56.85) {
        this.cameraPosition.set(-7.5, 3.75, -77.5);
      } else {
        this.cameraPosition.set(0, 3.45, -76.5);
      }
      this.cameraTarget.copy(_point);
      this.cameraTarget.y = clamp(this.cameraTarget.y + 0.35, 6.8, 8.1);
      fov = t >= 56.85 ? 80 : 83;
    } else if (t >= 57.9) {
      const exitT = smoothstep(57.9, 60, t);
      this.cameraPosition.set(0, 4.4 - exitT * 0.7, -80 - exitT * 19);
      this.cameraTarget.set(0, 4.4, -108.5);
      fov = 82 + exitT * 5;
    }

    if (this.actionFocus && t <= this.actionFocusUntil && !execution && !airborne && t < 57.9) {
      const blend = t < 8
        ? this.actionFocusStrength
        : this.actionFocusStrength * (t >= 48 ? 0.12 : 0.48);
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

    if (immediate) {
      this.smoothedTarget.copy(this.cameraTarget);
    } else {
      const lambda = t < 8 ? 9 : execution ? 20 : airborne ? 13 : 15;
      this.smoothedTarget.x = damp(this.smoothedTarget.x, this.cameraTarget.x, lambda, dt);
      this.smoothedTarget.y = damp(this.smoothedTarget.y, this.cameraTarget.y, lambda, dt);
      this.smoothedTarget.z = damp(this.smoothedTarget.z, this.cameraTarget.z, lambda, dt);
    }

    camera.up.set(0, 1, 0);
    camera.lookAt(this.smoothedTarget);
    const targetFov = fov + Math.sin(t * 1.7) * 0.045;
    camera.fov = immediate ? targetFov : damp(camera.fov, targetFov, 10, Math.max(0.001, dt));
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    cullLensProjectiles(this.cameraPosition);
    this.cameraInitialized = true;
    this.lastCameraArena = this.currentArena;
  };

  const getHudState = director.getHudState.bind(director);
  director.getHudState = () => ({
    ...getHudState(),
    stageIndex: director.tourStageIndex,
    stageName: TOUR_STAGES[director.tourStageIndex]?.name || '',
    orderedStages: TOUR_STAGES.map(stage => stage.name)
  });
}