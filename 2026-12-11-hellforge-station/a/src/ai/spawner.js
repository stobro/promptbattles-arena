import * as THREE from 'three';
import { EVENTS } from '../core/events.js';
import { ENCOUNTERS, AMBIENT_SPAWNS } from '../data/waves.js';
import { ARENAS } from '../data/level.js';
import { RNG } from '../core/math.js';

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

function spawnPosition(spawn) {
  if (!spawn) return null;
  if (spawn.position) return vector(spawn.position, new THREE.Vector3());
  if (spawn.vector) return vector(spawn.vector, new THREE.Vector3());
  if (spawn.point) return vector(spawn.point, new THREE.Vector3());
  if (Array.isArray(spawn) || spawn.isVector3) return vector(spawn, new THREE.Vector3());
  if (Number.isFinite(spawn.x)) return vector(spawn, new THREE.Vector3());
  return null;
}

export class EncounterSystem {
  constructor(enemies, warden, doors, events) {
    this.enemies = enemies;
    this.warden = warden;
    this.doors = doors;
    this.events = events;
    this.world = enemies?.navigation?.world || null;
    this.rng = new RNG(0xe8c0a7e);
    this.states = new Map();
    this.currentArena = null;
    this.spawnQueue = [];
    this.killCount = 0;
    this.killRecords = new Set();
    this.time = 0;
    this.ambientTime = 0;
    this.subscriptions = [];
    this.bossDefeated = false;
    this.directorMode = false;

    for (const arena of ARENAS) this.states.set(arena.id, this.makeState(arena.id));
    for (const id of Object.keys(ENCOUNTERS)) {
      if (!this.states.has(id)) this.states.set(id, this.makeState(id));
    }

    if (events?.on) {
      this.subscriptions.push(events.on(EVENTS.ENEMY_KILLED, record => this.onKill(record)));
      this.subscriptions.push(events.on(EVENTS.BOSS_DEATH, record => this.onBossDeath(record)));
      this.subscriptions.push(events.on(EVENTS.BOSS_PHASE, record => this.onBossPhase(record)));
      this.subscriptions.push(events.on(EVENTS.GLORY_KILL, record => {
        if (record?.target) this.lastGloryKill = record;
      }));
    }
  }

  makeState(id) {
    const encounter = ENCOUNTERS[id] || null;
    return {
      id,
      encounter,
      started: false,
      active: false,
      cleared: false,
      startTimer: 0,
      waveIndex: -1,
      waveAge: 0,
      waveSpawned: 0,
      clearTimer: 0,
      totalSpawned: 0,
      totalKilled: 0,
      bossSpawned: false,
      bossDead: false,
      announcement: null,
      lastWaveId: null
    };
  }

  arenaData(id) {
    return ARENAS.find(arena => arena.id === id || arena.roomId === id) || null;
  }

  resolveSpawn(id, roomId = null) {
    let spawn = this.world?.getSpawn?.(id) || null;
    if (!spawn && this.world?.spawns?.get) spawn = this.world.spawns.get(id);
    if (!spawn && this.world?.spawns?.[id]) spawn = this.world.spawns[id];
    const position = spawnPosition(spawn);
    if (position) {
      return {
        position,
        yaw: spawn.yaw ?? spawn.rotationY ?? 0,
        roomId: spawn.roomId || roomId,
        options: spawn.options || {}
      };
    }

    const arena = this.arenaData(roomId);
    if (arena) {
      const centre = vector(arena.center || arena.playerStart, new THREE.Vector3());
      centre.y = arena.playerStart?.[1] ?? 0.05;
      centre.x += this.rng.range(-5, 5);
      centre.z += this.rng.range(-5, 5);
      return { position: centre, yaw: 0, roomId, options: {} };
    }
    return {
      position: new THREE.Vector3(0, 0.05, 0),
      yaw: 0,
      roomId,
      options: {}
    };
  }

  startArena(id) {
    const state = this.states.get(id) || this.makeState(id);
    this.states.set(id, state);
    if (state.started && !state.cleared) {
      this.currentArena = id;
      state.active = true;
      return state;
    }
    if (state.cleared) return state;

    const encounter = state.encounter || ENCOUNTERS[id] || { waves: [] };
    state.encounter = encounter;
    state.started = true;
    state.active = true;
    state.cleared = false;
    state.startTimer = encounter.startDelay ?? 0.5;
    state.waveIndex = -1;
    state.waveAge = 0;
    state.waveSpawned = 0;
    state.clearTimer = 0;
    state.totalSpawned = 0;
    state.totalKilled = 0;
    state.bossSpawned = false;
    state.bossDead = false;
    state.announcement = null;
    this.currentArena = id;
    this.spawnQueue = this.spawnQueue.filter(entry => entry.arenaId !== id);

    for (const doorId of encounter.lockDoors || []) this.doors?.lock?.(doorId);
    const arena = this.arenaData(id);
    this.events?.emit(EVENTS.ARENA_START, {
      id,
      arena,
      encounter,
      name: arena?.name || id.toUpperCase(),
      musicIntensity: arena?.musicIntensity ?? 0.65
    });
    this.events?.emit(EVENTS.MUSIC_INTENSITY, {
      value: arena?.musicIntensity ?? 0.65
    });
    return state;
  }

  spawnWave(wave, arenaId = null) {
    if (!wave) return 0;
    const id = arenaId || wave.arenaId || this.currentArena ||
      Object.keys(ENCOUNTERS).find(key => ENCOUNTERS[key].waves?.includes(wave));
    const state = this.states.get(id) || this.makeState(id);
    this.states.set(id, state);
    const roomId = this.arenaData(id)?.roomId || id;
    let count = 0;

    for (const spawn of wave.spawns || []) {
      const total = Math.max(1, spawn.count || 1);
      for (let index = 0; index < total; index++) {
        const resolved = this.resolveSpawn(spawn.at, roomId);
        const spread = spawn.spread || 0;
        if (spread > 0 && total > 1) {
          const angle = (index / total) * Math.PI * 2 + this.rng.range(-0.35, 0.35);
          const radius = spread * this.rng.range(0.35, 1);
          resolved.position.x += Math.cos(angle) * radius;
          resolved.position.z += Math.sin(angle) * radius;
        }
        if (spawn.type === 'skull') {
          resolved.position.y = Math.max(resolved.position.y, spawn.height ?? 3.2);
        }
        const options = {
          ...resolved.options,
          ...(spawn.options || {}),
          roomId,
          yaw: spawn.options?.yaw ?? resolved.yaw,
          waveId: wave.id
        };
        this.spawnQueue.push({
          arenaId: id,
          roomId,
          type: spawn.type,
          position: resolved.position,
          options,
          remaining: (wave.delay || 0) + index * (spawn.interval || 0),
          waveId: wave.id
        });
        count++;
      }
    }

    if (wave.boss) {
      const resolved = this.resolveSpawn(wave.boss.at, roomId);
      if (resolved.position.y < 1) resolved.position.y = 1.25;
      this.spawnQueue.push({
        arenaId: id,
        roomId,
        type: wave.boss.type || 'warden',
        position: resolved.position,
        options: { ...resolved.options, ...(wave.boss.options || {}), roomId },
        remaining: (wave.delay || 0) + (wave.boss.delay || 0),
        waveId: wave.id
      });
      count++;
    }

    this.spawnQueue.sort((a, b) => a.remaining - b.remaining);
    state.lastWaveId = wave.id;
    state.waveAge = 0;
    state.waveSpawned++;
    this.events?.emit(EVENTS.ARENA_WAVE, {
      id: wave.id,
      wave,
      arenaId: id,
      index: state.waveIndex,
      count,
      announcement: wave.announcement || null
    });
    if (wave.announcement) {
      this.events?.emit(EVENTS.CAPTION, {
        text: wave.announcement,
        subtext: this.arenaData(id)?.name || '',
        duration: 2.2,
        minor: true
      });
    }
    return count;
  }

  spawnEntry(entry) {
    if (entry.type === 'warden' || entry.type === 'boss') {
      const state = this.states.get(entry.arenaId);
      if (state) state.bossSpawned = true;
      this.bossDefeated = false;
      this.warden?.spawn(entry.position, {
        ...entry.options,
        roomId: entry.roomId
      });
      return this.warden;
    }
    const enemy = this.enemies.spawn(entry.type, entry.position, entry.options);
    const state = this.states.get(entry.arenaId);
    if (state) state.totalSpawned++;
    return enemy;
  }

  beginNextWave(state) {
    const waves = state.encounter?.waves || [];
    const nextIndex = state.waveIndex + 1;
    if (nextIndex >= waves.length || waves[nextIndex]?.manual) return false;
    state.waveIndex = nextIndex;
    this.spawnWave(waves[nextIndex], state.id);
    return true;
  }

  updateState(state, dt) {
    if (!state.started || !state.active || state.cleared) return;
    const waves = state.encounter?.waves || [];

    if (state.startTimer > 0) {
      state.startTimer -= dt;
      if (state.startTimer <= 0) this.beginNextWave(state);
      return;
    }

    state.waveAge += dt;
    const pendingForArena = this.spawnQueue.some(entry => entry.arenaId === state.id);
    const alive = this.enemies.aliveCount(this.arenaData(state.id)?.roomId || state.id);
    const allWavesStarted = state.waveIndex >= waves.length - 1;

    if (!allWavesStarted && !pendingForArena) {
      const nextWave = waves[state.waveIndex + 1];
      if (!nextWave?.manual) {
        const quietEnough = alive === 0 || alive <= Math.max(1, nextWave?.maxAliveBeforeStart ?? 2);
        const timedReinforcement = state.waveAge >= (nextWave?.maxWait ?? 9.5);
        if (quietEnough || timedReinforcement) {
          const delay = nextWave?.delay ?? state.encounter?.reinforcementDelay ?? 0;
          if (delay <= 0 || state.waveAge >= delay) this.beginNextWave(state);
        }
      }
    }

    const bossRequired = state.id === 'breach' || state.encounter?.boss;
    const bossAlive = this.warden?.alive || this.warden?.state === 'dying';
    const bossSatisfied = !bossRequired || state.bossDead || this.bossDefeated;
    const complete = allWavesStarted && !pendingForArena && alive === 0 && !bossAlive && bossSatisfied;

    if (complete) {
      const arena = this.arenaData(state.id);
      state.clearTimer += dt;
      if (state.clearTimer >= (arena?.clearDelay ?? 1.5)) this.clearArena(state);
    } else {
      state.clearTimer = 0;
    }
  }

  clearArena(state) {
    if (state.cleared) return;
    state.cleared = true;
    state.active = false;
    const arena = this.arenaData(state.id);
    const encounter = state.encounter || {};
    for (const doorId of encounter.clearOpens || (arena?.exitDoor ? [arena.exitDoor] : [])) {
      this.doors?.unlock?.(doorId);
      this.doors?.open?.(doorId, state.id === 'breach' ? 2 : 1);
    }
    this.events?.emit(EVENTS.ARENA_CLEARED, {
      id: state.id,
      arena,
      killCount: this.killCount,
      totalKilled: state.totalKilled,
      nextArena: arena?.nextArena || null
    });
    this.events?.emit(EVENTS.MUSIC_INTENSITY, {
      value: state.id === 'breach' ? 0.25 : 0.38
    });
    this.events?.emit(EVENTS.CAPTION, {
      text: state.id === 'breach' ? 'BREACH SEALED' : 'ARENA CLEARED',
      subtext: arena?.nextArena ? 'PROCEED TO THE NEXT SECTOR' : 'HELLFORGE STATION LIBERATED',
      duration: 3.2
    });
  }

  update(dt, player) {
    this.time += dt;

    for (let i = this.spawnQueue.length - 1; i >= 0; i--) {
      const entry = this.spawnQueue[i];
      entry.remaining -= dt;
      if (entry.remaining <= 0) {
        this.spawnQueue.splice(i, 1);
        this.spawnEntry(entry);
      }
    }

    // The director owns its spawns, waves, doors and captions. Running the
    // autonomous clear logic alongside it produced false "ARENA CLEARED"
    // banners in the next room while freshly scripted enemies were visible.
    if (this.directorMode) return;

    for (const state of this.states.values()) this.updateState(state, dt);

    if (player && this.world?.getRoomAt) {
      const room = this.world.getRoomAt(player.body?.position || player.position);
      const roomId = room?.id || room;
      const arena = ARENAS.find(item => item.roomId === roomId || item.id === roomId);
      if (arena) {
        const state = this.states.get(arena.id);
        if (state && !state.started) this.startArena(arena.id);
        if (state && !state.cleared) this.currentArena = arena.id;
      }
    }

    this.ambientTime += dt;
    const ambientDefinitions = Array.isArray(AMBIENT_SPAWNS)
      ? AMBIENT_SPAWNS
      : Object.entries(AMBIENT_SPAWNS || {}).map(([roomId, definition]) => ({ ...definition, roomId }));
    for (const ambient of ambientDefinitions) {
      if (!ambient?.enabled || ambient.once === false) continue;
      if (ambient.activeOnly && !this.states.get(ambient.roomId)?.active) continue;
      if (ambient.requiresBossPhase && (this.warden?.phase || 0) < ambient.requiresBossPhase) continue;
      const alive = this.enemies.aliveCount(ambient.roomId);
      if (alive >= (ambient.budget ?? 5)) continue;
      ambient._hellforgeElapsed = (ambient._hellforgeElapsed || 0) + dt;
      const interval = Array.isArray(ambient.interval)
        ? ambient.interval[0] + (ambient.interval[1] - ambient.interval[0]) * 0.5
        : ambient.interval ?? 6;
      if (ambient._hellforgeElapsed < interval) continue;
      ambient._hellforgeElapsed = 0;

      const groups = ambient.groups || [];
      const spawnId = this.world?.spawns
        ? [...this.world.spawns.values()].filter(spawn => groups.includes(spawn.group))
        : [];
      if (!spawnId.length) continue;
      const spawn = spawnId[Math.floor(this.rng.next() * spawnId.length)];
      const types = ambient.types || [{ type: 'imp', weight: 1 }];
      const totalWeight = types.reduce((sum, entry) => sum + (entry.weight || 1), 0);
      let roll = this.rng.next() * totalWeight;
      let selected = types[0]?.type || 'imp';
      for (const entry of types) {
        roll -= entry.weight || 1;
        if (roll <= 0) {
          selected = entry.type;
          break;
        }
      }
      const resolved = this.resolveSpawn(spawn.id, ambient.roomId);
      this.enemies.spawn(selected, resolved.position, {
        ...(ambient.options || {}),
        roomId: ambient.roomId
      });
    }
  }

  onKill(record) {
    if (!record) return;
    const key = record.id || record.enemy?.id;
    if (key && this.killRecords.has(key)) return;
    if (key) this.killRecords.add(key);
    this.killCount++;

    const arenaId = record.roomId || record.enemy?.roomId;
    for (const state of this.states.values()) {
      const roomId = this.arenaData(state.id)?.roomId || state.id;
      if (state.started && roomId === arenaId) state.totalKilled++;
    }
    return record;
  }

  onBossPhase(record) {
    const phase = record?.phase || 0;
    const state = this.states.get('breach');
    if (!state?.started || state.cleared) return;
    const waves = state.encounter?.waves || [];
    for (let i = state.waveIndex + 1; i < waves.length; i++) {
      const wave = waves[i];
      if (!wave.manual || !wave.bossPhase || wave.bossPhase > phase) continue;
      state.waveIndex = i;
      this.spawnWave(wave, 'breach');
      break;
    }
  }

  onBossDeath(record) {
    this.bossDefeated = true;
    const key = record?.id || 'hellforge_warden';
    if (!this.killRecords.has(key)) {
      this.killRecords.add(key);
      this.killCount++;
    }
    for (const state of this.states.values()) {
      if (state.id === 'breach' || state.bossSpawned) {
        state.bossDead = true;
        state.totalKilled++;
      }
    }
  }

  forceClear(id) {
    const state = this.states.get(id) || this.makeState(id);
    this.states.set(id, state);
    state.started = true;
    this.spawnQueue = this.spawnQueue.filter(entry => entry.arenaId !== id);
    for (const enemy of this.enemies.list().slice()) {
      const roomId = this.arenaData(id)?.roomId || id;
      if (enemy.roomId === roomId && enemy.alive) this.enemies.remove(enemy);
    }
    if (id === 'breach' && (this.warden?.alive || this.warden?.state === 'dying')) {
      this.warden.beginDeath({ ignoreInvulnerability: true });
      state.bossDead = true;
    }
    this.clearArena(state);
    return state;
  }

  reset() {
    this.spawnQueue.length = 0;
    this.currentArena = null;
    this.killCount = 0;
    this.killRecords.clear();
    this.time = 0;
    this.ambientTime = 0;
    this.bossDefeated = false;
    this.lastGloryKill = null;
    for (const [id, state] of this.states) Object.assign(state, this.makeState(id));

    const ambientSpawns = Array.isArray(AMBIENT_SPAWNS)
      ? AMBIENT_SPAWNS
      : Object.values(AMBIENT_SPAWNS || {});
    for (const ambient of ambientSpawns) {
      if (ambient && typeof ambient === 'object') {
        delete ambient._hellforgeElapsed;
        delete ambient._hellforgeSpawned;
      }
    }

    this.enemies.reset();
    this.warden?.reset();
    this.doors?.reset();
  }

  getState() {
    const current = this.currentArena ? this.states.get(this.currentArena) : null;
    const roomId = current ? this.arenaData(current.id)?.roomId || current.id : null;
    const waves = current?.encounter?.waves || [];
    return {
      currentArena: this.currentArena,
      id: this.currentArena,
      name: this.arenaData(this.currentArena)?.name || 'INTRO CORRIDOR',
      active: Boolean(current?.active),
      cleared: Boolean(current?.cleared),
      wave: current ? Math.min(waves.length, Math.max(0, current.waveIndex + 1)) : 0,
      waveIndex: current?.waveIndex ?? -1,
      totalWaves: waves.length,
      waveId: current?.lastWaveId || null,
      enemiesAlive: roomId ? this.enemies.aliveCount(roomId) : this.enemies.aliveCount(),
      pendingSpawns: this.spawnQueue.length,
      killCount: this.killCount,
      bossSpawned: Boolean(current?.bossSpawned),
      bossDefeated: this.bossDefeated,
      arenas: Array.from(this.states.values()).map(state => ({
        id: state.id,
        started: state.started,
        active: state.active,
        cleared: state.cleared,
        wave: state.waveIndex + 1,
        totalWaves: state.encounter?.waves?.length || 0,
        totalSpawned: state.totalSpawned,
        totalKilled: state.totalKilled
      }))
    };
  }

  dispose() {
    for (const unsubscribe of this.subscriptions) unsubscribe?.();
    this.subscriptions.length = 0;
    this.spawnQueue.length = 0;
    this.states.clear();
  }
}