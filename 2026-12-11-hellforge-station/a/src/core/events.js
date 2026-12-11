export const EVENTS = Object.freeze({
  PLAYER_DAMAGE: 'player:damage',
  PLAYER_DEATH: 'player:death',
  PLAYER_HEAL: 'player:heal',
  PLAYER_ARMOUR: 'player:armour',
  PLAYER_LAND: 'player:land',
  PLAYER_DASH: 'player:dash',
  PLAYER_JUMP: 'player:jump',
  WEAPON_FIRE: 'weapon:fire',
  WEAPON_EMPTY: 'weapon:empty',
  WEAPON_RELOAD: 'weapon:reload',
  WEAPON_SWITCH: 'weapon:switch',
  WEAPON_HIT: 'weapon:hit',
  HITSCAN: 'weapon:hitscan',
  SHELL: 'weapon:shell',
  PROJECTILE_SPAWN: 'projectile:spawn',
  PROJECTILE_IMPACT: 'projectile:impact',
  EXPLOSION: 'effect:explosion',
  PARTICLE: 'effect:particle',
  DECAL: 'effect:decal',
  SHAKE: 'camera:shake',
  DAMAGE_FLASH: 'camera:damageFlash',
  SLOW_MOTION: 'time:slowMotion',
  ENEMY_SPAWN: 'enemy:spawn',
  ENEMY_DAMAGE: 'enemy:damage',
  ENEMY_KILLED: 'enemy:killed',
  ENEMY_ATTACK: 'enemy:attack',
  ENEMY_STAGGER: 'enemy:stagger',
  GLORY_KILL: 'enemy:gloryKill',
  PICKUP_SPAWN: 'pickup:spawn',
  PICKUP_COLLECT: 'pickup:collect',
  DOOR_LOCK: 'door:lock',
  DOOR_UNLOCK: 'door:unlock',
  DOOR_OPEN: 'door:open',
  ARENA_START: 'arena:start',
  ARENA_WAVE: 'arena:wave',
  ARENA_CLEARED: 'arena:cleared',
  WALL_BURST: 'world:wallBurst',
  LAVA_SPLASH: 'world:lavaSplash',
  BOSS_SPAWN: 'boss:spawn',
  BOSS_DAMAGE: 'boss:damage',
  BOSS_PHASE: 'boss:phase',
  BOSS_DEATH: 'boss:death',
  CAPTION: 'ui:caption',
  HIT_MARKER: 'ui:hitMarker',
  SOUND: 'audio:sound',
  MUSIC_INTENSITY: 'audio:intensity',
  DIRECTOR_LOOP: 'director:loop',
  GAME_RESET: 'game:reset'
});

/**
 * Synchronous signals plus drainable per-frame queues. Gameplay systems can
 * listen immediately while presentation systems batch events once per frame.
 */
export class EventBus {
  constructor() {
    this.listeners = new Map();
    this.queues = new Map();
    this.sequence = 0;
  }

  on(type, listener) {
    if (typeof listener !== 'function') throw new TypeError('Event listener must be a function');
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
    return () => this.off(type, listener);
  }

  off(type, listener) {
    const set = this.listeners.get(type);
    if (!set) return false;
    const removed = set.delete(listener);
    if (!set.size) this.listeners.delete(type);
    return removed;
  }

  emit(type, payload = {}) {
    const record = payload && payload.__eventRecord
      ? payload
      : { ...payload, type, eventTime: performance.now() * 0.001, sequence: this.sequence++ };

    let queue = this.queues.get(type);
    if (!queue) {
      queue = [];
      this.queues.set(type, queue);
    }
    queue.push(record);

    const set = this.listeners.get(type);
    if (set) {
      for (const listener of [...set]) {
        try {
          listener(record, type);
        } catch (error) {
          console.error(`Event listener failed for "${type}"`, error);
        }
      }
    }

    const all = this.listeners.get('*');
    if (all) {
      for (const listener of [...all]) {
        try {
          listener(record, type);
        } catch (error) {
          console.error('Wildcard event listener failed', error);
        }
      }
    }
    return record;
  }

  drain(type) {
    const queue = this.queues.get(type);
    if (!queue) return [];
    this.queues.delete(type);
    return queue;
  }

  peek(type) {
    return this.queues.get(type) || [];
  }

  clearFrame() {
    this.queues.clear();
  }

  clearListeners() {
    this.listeners.clear();
  }

  dispose() {
    this.clearFrame();
    this.clearListeners();
  }
}