import * as THREE from 'three';
import { Time } from './core/time.js';
import { EventBus, EVENTS } from './core/events.js';
import { clamp, RNG } from './core/math.js';
import { RENDER_TUNING, EFFECT_TUNING } from './data/tuning.js';
import { LEVEL, DOOR_SPECS, LAVA_VOLUMES, ROOM_BOUNDS } from './data/level.js';
import { createTextureLibrary, disposeTextureLibrary } from './render/textures.js';
import { createMaterialLibrary, updateMaterials } from './render/materials.js';
import { createSky } from './render/sky.js';
import { LightingRig } from './render/lighting.js';
import { createPost } from './render/post.js';
import { createRenderer, configureCamera } from './render/renderer.js';
import { LevelBuilder } from './world/levelbuilder.js';
import { DoorSystem } from './world/doors.js';
import { PhysicsWorld } from './systems/physics.js';
import { Input, ACTIONS } from './systems/input.js';
import { ParticleSystem } from './systems/particles.js';
import { DecalSystem } from './systems/decals.js';
import { EffectsSystem } from './systems/effects.js';
import { AudioSystem } from './systems/audio.js';
import { PickupSystem } from './entities/pickups.js';
import { ProjectileSystem } from './entities/projectiles.js';
import { WeaponRig } from './entities/weaponmodels.js';
import { WeaponSystem } from './entities/weapons.js';
import { Player } from './entities/player.js';
import { EnemyFactory } from './entities/enemyfactory.js';
import { installDemonPolish, installWeaponPolish } from './entities/polish.js';
import { createBreachSetpiece } from './world/breach.js';
import { Navigation } from './ai/navigation.js';
import { EnemySystem } from './ai/enemies.js';
import { Warden } from './ai/warden.js';
import { EncounterSystem } from './ai/spawner.js';
import { HUD } from './ui/hud.js';
import { Director } from './director/director.js';

const _position = new THREE.Vector3();

export class Game {
  constructor(container, hudRoot) {
    this.container = typeof container === 'string' ? document.querySelector(container) : container;
    this.hudRoot = typeof hudRoot === 'string' ? document.querySelector(hudRoot) : hudRoot;
    if (!this.container) throw new Error('Game container was not found.');

    this.initialized = false;
    this.started = false;
    this.disposed = false;
    this.mode = 'director';
    this.time = new Time(1 / 60);
    this.events = new EventBus();
    this.rng = new RNG(0x771122);
    this.subscriptions = [];
    this.domListeners = [];
    this.slowMotionRemaining = 0;
    this.slowMotionScale = 1;
    this.deathTimer = 0;
    this.ambientTimer = 0;
    this.frameHandle = 0;
    this.lastRenderTime = 0;
    this.manualSpawn = [0, 0.05, 36];
    this.boundFrame = now => this.frame(now);
  }

  async init() {
    if (this.initialized) return this;

    this.scene = new THREE.Scene();
    this.scene.name = 'HELLFORGE_STATION';
    this.scene.background = new THREE.Color(RENDER_TUNING.fogColor);
    this.scene.fog = new THREE.FogExp2(RENDER_TUNING.fogColor, RENDER_TUNING.fogDensity);

    this.camera = new THREE.PerspectiveCamera();
    configureCamera(this.camera);
    this.camera.name = 'active_first_person_camera';
    this.scene.add(this.camera);

    const rendering = createRenderer(this.container);
    this.renderer = rendering.renderer;
    this.canvas = rendering.canvas;
    this.rendering = rendering;

    this.textures = createTextureLibrary(this.renderer);
    if (this.textures?.then) this.textures = await this.textures;
    this.materials = createMaterialLibrary(this.textures);
    if (this.materials?.then) this.materials = await this.materials;

    this.sky = createSky(this.renderer, this.scene, this.materials);
    this.lighting = new LightingRig(this.scene);

    this.levelBuilder = new LevelBuilder(this.scene, this.materials, this.lighting);
    this.world = this.levelBuilder.build(LEVEL);
    this.physics = this.world?.physics || new PhysicsWorld(this.world || LEVEL);
    if (this.world && !this.world.physics) this.world.physics = this.physics;
    this.breachSetpiece = createBreachSetpiece(this.world, this.materials);

    this.doors = new DoorSystem(this.scene, this.world, this.materials, this.events);
    this.doors.build(DOOR_SPECS);

    this.input = new Input(this.canvas);
    this.input.attach();
    this.input.pointerLockOnClick = false;
    this.particles = new ParticleSystem(this.scene, this.camera, this.materials);
    this.decals = new DecalSystem(this.scene, this.materials, EFFECT_TUNING.maxDecals);
    this.post = createPost(this.renderer, this.scene, this.camera);
    this.effects = new EffectsSystem(
      this.scene,
      this.events,
      this.particles,
      this.decals,
      this.lighting,
      this.post
    );
    this.audio = new AudioSystem(this.events);

    this.player = new Player(this.physics, this.events);
    this.pickups = new PickupSystem(this.scene, this.materials, this.events);
    this.projectiles = new ProjectileSystem(this.scene, this.physics, this.events, this.materials);
    this.projectiles.setLighting(this.lighting);

    this.rig = new WeaponRig(this.camera, this.materials);
    installWeaponPolish(this.rig);
    this.weapons = new WeaponSystem(
      this.player,
      this.rig,
      this.projectiles,
      this.physics,
      this.events,
      this.pickups
    );

    this.enemyFactory = new EnemyFactory(this.materials);
    installDemonPolish(this.enemyFactory);
    this.navigation = new Navigation(this.world, this.world?.navLinks || LEVEL.navLinks || []);
    this.enemies = new EnemySystem(
      this.scene,
      this.enemyFactory,
      this.navigation,
      this.physics,
      this.projectiles,
      this.events
    );
    this.warden = new Warden(this.enemyFactory, this.scene, this.projectiles, this.events);
    this.encounters = new EncounterSystem(this.enemies, this.warden, this.doors, this.events);
    this.encounters.directorMode = true;

    this.weapons.setCombatTargets(this.enemies, this.warden);
    this.projectiles.setCombatTargets(this.player, this.enemies, this.warden);
    this.hud = new HUD(this.hudRoot);
    this.hud.bind(this.player, this.weapons, this.encounters);

    this.director = new Director({
      player: this.player,
      weapons: this.weapons,
      rig: this.rig,
      weaponRig: this.rig,
      enemies: this.enemies,
      warden: this.warden,
      encounters: this.encounters,
      projectiles: this.projectiles,
      pickups: this.pickups,
      particles: this.particles,
      decals: this.decals,
      doors: this.doors,
      world: this.world,
      breachSetpiece: this.breachSetpiece,
      events: this.events,
      effects: this.effects,
      lighting: this.lighting,
      post: this.post,
      time: this.time,
      camera: this.camera
    });

    this.bindEvents();
    this.spawnInitialPickups();
    this.player.reset(this.manualSpawn, Math.PI);
    this.weapons.reset();
    this.resize();
    this.initialized = true;
    return this;
  }

  bindEvents() {
    const on = (type, listener) => {
      const unsubscribe = this.events.on(type, listener);
      if (typeof unsubscribe === 'function') this.subscriptions.push(unsubscribe);
    };

    on(EVENTS.SHELL, payload => {
      this.particles.spawnShell(payload.position, payload.velocity);
    });
    on(EVENTS.WEAPON_FIRE, payload => {
      const colours = {
        shotgun: 0xffb15a,
        plasma: 0x39cfff,
        rocket: 0xff6b24,
        chainsaw: 0xff4c20
      };
      this.lighting.requestFlash(
        payload.position,
        colours[payload.weapon] || 0xffa050,
        payload.weapon === 'rocket' ? 105 : 52,
        payload.weapon === 'rocket' ? 13 : 8,
        payload.weapon === 'plasma' ? 0.055 : 0.09
      );
    });
    on(EVENTS.PROJECTILE_IMPACT, payload => {
      if (payload.type === 'plasma') {
        this.lighting.requestFlash(payload.position, 0x28bfff, 70, 6, 0.12);
      }
    });
    on(EVENTS.LAVA_SPLASH, payload => {
      this.particles.burst('lavaSplash', payload.position, [0, 1, 0], 12, 0.75);
      this.lighting.requestFlash(payload.position, 0xff3b0b, 65, 7, 0.22);
    });
    on(EVENTS.WALL_BURST, payload => {
      this.breachSetpiece?.burst(payload);
    });
    on(EVENTS.SLOW_MOTION, payload => {
      this.slowMotionScale = clamp(payload.scale ?? 0.3, 0.08, 1);
      this.slowMotionRemaining = Math.max(this.slowMotionRemaining, payload.duration ?? 1);
      this.time.setScale(this.slowMotionScale);
      this.audio.setSlowMotion(true);
    });
    on(EVENTS.PLAYER_DEATH, () => {
      this.deathTimer = 0;
      this.input?.setEnabled(false);
    });
    on(EVENTS.ARENA_START, payload => {
      this.lighting.setArena(payload.id);
      this.audio.setArena(payload.id);
      this.audio.setIntensity(payload.musicIntensity ?? 0.65);
    });
    on(EVENTS.MUSIC_INTENSITY, payload => {
      this.audio.setIntensity(payload.value ?? payload.intensity ?? 0.5);
    });
    on(EVENTS.BOSS_DEATH, () => {
      this.hud.setBoss(this.warden);
    });

    const unlock = () => this.audio.unlock();
    for (const type of ['pointerdown', 'keydown', 'touchstart']) {
      window.addEventListener(type, unlock, { passive: true });
      this.domListeners.push(() => window.removeEventListener(type, unlock));
    }

    const canvasClick = () => {
      this.audio.unlock();
      if (this.mode === 'player') this.input.requestPointerLock();
    };
    this.canvas.addEventListener('click', canvasClick);
    this.domListeners.push(() => this.canvas.removeEventListener('click', canvasClick));
  }

  spawnInitialPickups() {
    const sources = LEVEL.pickups || this.world?.data?.pickups || [];
    const list = Array.isArray(sources) ? sources : Object.values(sources);
    for (const pickup of list) {
      if (!pickup?.type) continue;
      this.pickups.spawn(pickup.type, pickup.position || [0, 0.4, 0], pickup.amount, {
        ...pickup.options,
        id: pickup.id,
        roomId: pickup.roomId,
        initial: true,
        respawn: pickup.respawn ?? true
      });
    }
  }

  start() {
    if (!this.initialized || this.started || this.disposed) return this;
    this.started = true;
    this.mode = 'director';
    this.encounters.directorMode = true;
    this.input.pointerLockOnClick = false;
    this.hud.setMode('director');
    this.input.setEnabled(true);
    this.director.start();
    this.director.applyCamera(this.camera, 1);
    this.rig.update(0, 0, {});
    this.frameHandle = requestAnimationFrame(this.boundFrame);
    return this;
  }

  handleGlobalInput() {
    if (!this.input) return;
    if (this.input.consume(ACTIONS.TOGGLE_DIRECTOR)) this.toggleDirector();
    if (this.input.consume(ACTIONS.RESTART)) this.restart();
    if (this.mode !== 'player') return;

    if (this.input.consume(ACTIONS.WEAPON_1)) this.weapons.select('shotgun');
    if (this.input.consume(ACTIONS.WEAPON_2)) this.weapons.select('plasma');
    if (this.input.consume(ACTIONS.WEAPON_3)) this.weapons.select('rocket');
    if (this.input.consume(ACTIONS.WEAPON_4)) this.weapons.select('chainsaw');
    if (this.input.consume(ACTIONS.NEXT_WEAPON)) this.weapons.cycle(1);
    if (this.input.consume(ACTIONS.PREVIOUS_WEAPON)) this.weapons.cycle(-1);
    if (this.input.consume(ACTIONS.RELOAD)) this.weapons.reload();
    if (this.input.consume(ACTIONS.ALT_FIRE)) this.weapons.altFire();
  }

  controlState(snapshot) {
    const state = snapshot || {};
    const value = (action, ...names) => {
      for (const name of names) if (state[name] !== undefined) return state[name];
      if (state.actions?.[action] !== undefined) return state.actions[action];
      if (state.held?.[action] !== undefined) return state.held[action];
      return false;
    };
    const pressed = (action, ...names) => {
      for (const name of names) if (state[name] !== undefined) return state[name];
      return Boolean(state.pressed?.[action] || state.edges?.[action]);
    };

    return {
      forward: Boolean(value(ACTIONS.FORWARD, 'forward')),
      backward: Boolean(value(ACTIONS.BACKWARD, 'backward')),
      left: Boolean(value(ACTIONS.LEFT, 'left')),
      right: Boolean(value(ACTIONS.RIGHT, 'right')),
      moveX: state.moveX,
      moveY: state.moveY,
      sprint: Boolean(value(ACTIONS.SPRINT, 'sprint')),
      jump: Boolean(value(ACTIONS.JUMP, 'jump')),
      jumpPressed: Boolean(pressed(ACTIONS.JUMP, 'jumpPressed')),
      dash: Boolean(value(ACTIONS.DASH, 'dash')),
      dashPressed: Boolean(pressed(ACTIONS.DASH, 'dashPressed')),
      fire: Boolean(value(ACTIONS.FIRE, 'fire', 'mouseDown')),
      firePressed: Boolean(pressed(ACTIONS.FIRE, 'firePressed')),
      lookX: state.lookX ?? state.mouseX ?? 0,
      lookY: state.lookY ?? state.mouseY ?? 0,
      yaw: state.yaw,
      pitch: state.pitch
    };
  }

  fixedUpdate(dt) {
    if (this.player.dead) this.deathTimer += dt;

    if (this.mode === 'director') {
      this.director.update(dt, this.time);
      this.player.update(dt);
      this.weapons.update(dt);
      this.encounters.update(dt, this.player);
    } else {
      const controls = this.controlState(this.input.snapshot());
      this.player.applyInput(controls, dt, this.camera);
      this.weapons.fire(controls.fire, controls.firePressed);
      this.player.update(dt);
      this.weapons.update(dt);
      this.encounters.update(dt, this.player);
    }

    this.enemies.update(dt, this.player);
    const room = this.world?.getRoomAt?.(this.warden.position);
    const arena = this.encounters.currentArena
      ? {
          id: this.encounters.currentArena,
          enemies: this.enemies,
          center: this.arenaCenter(this.encounters.currentArena),
          bounds: ROOM_BOUNDS[this.encounters.currentArena]
        }
      : { id: 'breach', enemies: this.enemies, bounds: room?.bounds };
    this.warden.update(dt, this.player, arena);
    this.projectiles.update(dt);
    this.pickups.update(dt, this.player);
    this.doors.update(dt, this.time.elapsed);

    if (this.player.dead && this.mode === 'player' && this.deathTimer > 4.5) {
      this.restart();
    }
  }

  arenaCenter(id) {
    return LEVEL.rooms?.find(room => room.id === id)?.kind === 'bossArena'
      ? [0, 1.25, -91]
      : id === 'foundry'
        ? [0, 0, -45]
        : id === 'reactor'
          ? [0, 0, -6]
          : [0, 0, -91];
  }

  updateAmbient(dt) {
    this.ambientTimer -= dt;
    if (this.ambientTimer > 0) return;
    this.ambientTimer = 0.09;
    const centre = this.camera.position;
    const lava = Array.isArray(LAVA_VOLUMES) ? LAVA_VOLUMES : Object.values(LAVA_VOLUMES || {});
    if (lava.length) {
      const volume = lava[Math.floor(this.rng.next() * lava.length)];
      if (volume?.min && volume?.max) {
        const position = [
          this.rng.range(volume.min[0], volume.max[0]),
          (volume.surfaceY ?? volume.max[1]) + this.rng.range(0.1, 1.4),
          this.rng.range(volume.min[2], volume.max[2])
        ];
        if (_position.fromArray(position).distanceToSquared(centre) < 90 * 90) {
          this.particles.emit('embers', position, {
            count: 2,
            power: 0.25,
            velocity: [this.rng.range(-0.3, 0.3), this.rng.range(0.5, 1.5), this.rng.range(-0.3, 0.3)]
          });
        }
      }
    }
    if (this.rng.next() < 0.45) {
      this.particles.emit('embers', [
        centre.x + this.rng.range(-14, 14),
        Math.max(0.4, centre.y + this.rng.range(-4, 5)),
        centre.z + this.rng.range(-14, 14)
      ], { count: 1, power: 0.15 });
    }
  }

  updatePresentation(dt) {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    const elapsed = this.time.realElapsed;

    if (this.slowMotionRemaining > 0) {
      this.slowMotionRemaining -= safeDt;
      if (this.slowMotionRemaining <= 0) {
        this.time.setScale(1);
        this.audio.setSlowMotion(false);
      }
    }

    this.effects.restoreCamera(this.camera);
    if (this.mode === 'director') {
      this.director.applyCamera(this.camera, Math.max(0.001, safeDt));
    } else {
      this.player.updateCamera(this.camera, safeDt, this.time.alpha);
      this.weapons.applyRecoil(this.camera);
    }

    this.effects.applyCamera(this.camera, safeDt);
    this.rig.setMovement(this.player.horizontalSpeed, this.player.grounded);
    this.rig.update(safeDt * this.time.scale, elapsed, this.mode === 'player' ? this.input.snapshot() : {});
    this.camera.updateMatrixWorld(true);

    this.updateAmbient(safeDt);
    this.particles.update(safeDt * this.time.scale, elapsed, this.camera);
    this.decals.update(safeDt);
    this.effects.update(safeDt, elapsed);
    this.lighting.update(safeDt, elapsed, this.camera);
    this.sky?.update(elapsed);
    updateMaterials(this.materials, elapsed, this.camera);
    this.world?.update?.(safeDt, elapsed, this.camera);
    this.audio.update(safeDt, this.camera);

    const encounterState = this.encounters.getState();
    this.hud.update(safeDt, {
      player: this.player,
      weapons: this.weapons,
      encounters: encounterState,
      killCount: encounterState.killCount,
      mode: this.mode,
      director: this.director.getHudState(),
      warden: this.warden.rig ? this.warden : null
    });

    this.post.update(safeDt);
    this.events.clearFrame();
  }

  frame(now) {
    if (!this.started || this.disposed) return;
    this.frameHandle = requestAnimationFrame(this.boundFrame);

    try {
      this.time.advance(now);
      this.input.beginFrame();
      this.handleGlobalInput();

      let steps = 0;
      while (this.time.consumeStep()) {
        this.fixedUpdate(this.time.dt);
        steps++;
        if (steps > 8) break;
      }

      this.updatePresentation(this.time.realDelta);
      this.post.render(this.time.realDelta);
      this.input.endFrame();
      this.lastRenderTime = now;
    } catch (error) {
      console.error('Hellforge frame failure', error);
      if (!this.frameErrorReported) {
        this.frameErrorReported = true;
        window.dispatchEvent(new CustomEvent('hellforge-error', { detail: error }));
      }
    }
  }

  toggleDirector() {
    if (!this.initialized) return;
    if (this.mode === 'director') {
      this.director.stop();
      this.mode = 'player';
      this.encounters.directorMode = false;
      this.input.pointerLockOnClick = true;
      this.time.setScale(1);
      this.slowMotionRemaining = 0;
      this.encounters.reset();
      this.projectiles.clear();
      this.effects.reset();
      this.particles.reset();
      this.decals.reset();
      this.breachSetpiece?.reset();
      this.player.reset(this.manualSpawn, Math.PI);
      this.player.controlEnabled = true;
      this.player.movementEnabled = true;
      this.player.godMode = false;
      this.weapons.reset();
      this.pickups.reset();
      this.hud.reset();
      this.hud.setMode('player');
      this.lighting.setArena('corridor');
      this.audio.setArena('corridor');
      this.audio.setIntensity(0.35);
      this.hud.setCaption('RIP AND TEAR', 'CLICK THE VIEWPORT FOR MOUSE CONTROL', 3.4);
      this.input.setEnabled(true);
    } else {
      this.input.setEnabled(true);
      this.input.pointerLockOnClick = false;
      if (document.pointerLockElement) document.exitPointerLock?.();
      this.mode = 'director';
      this.encounters.directorMode = true;
      this.time.resetDirector();
      this.hud.reset();
      this.hud.setMode('director');
      this.director.start();
    }
  }

  restart() {
    if (!this.initialized) return;
    this.deathTimer = 0;
    this.slowMotionRemaining = 0;
    this.time.setScale(1);
    this.encounters.directorMode = this.mode === 'director';
    this.input.pointerLockOnClick = this.mode === 'player';

    if (this.mode === 'director') {
      this.time.resetDirector();
      this.hud.reset();
      this.director.start();
      this.hud.setMode('director');
    } else {
      this.projectiles.clear();
      this.encounters.reset();
      this.effects.reset();
      this.particles.reset();
      this.decals.reset();
      this.pickups.reset();
      this.breachSetpiece?.reset();
      this.weapons.reset();
      this.player.reset(this.manualSpawn, Math.PI);
      this.hud.reset();
      this.player.controlEnabled = true;
      this.player.movementEnabled = true;
      this.player.godMode = false;
      this.hud.setMode('player');
      this.lighting.setArena('corridor');
    }
    this.input.setEnabled(true);
  }

  resize() {
    if (!this.renderer) return;
    this.camera.aspect = Math.max(0.1, window.innerWidth / Math.max(1, window.innerHeight));
    this.camera.updateProjectionMatrix();
    if (this.rendering?.resize) this.rendering.resize(this.camera, this.post);
    else {
      this.rendering?.setSize?.();
      const ratio = this.renderer.getPixelRatio();
      this.post?.setSize(window.innerWidth * ratio, window.innerHeight * ratio);
    }
  }

  getDiagnostics() {
    return {
      mode: this.mode,
      directorTime: this.director?.localTime || 0,
      elapsed: this.time.elapsed,
      frame: this.time.frame,
      health: this.player?.health,
      armour: this.player?.armour,
      enemies: this.enemies?.aliveCount() || 0,
      projectiles: this.projectiles?.activeCount() || 0,
      kills: this.encounters?.killCount || 0,
      drawCalls: this.renderer?.info.render.calls || 0,
      triangles: this.renderer?.info.render.triangles || 0,
      environmentReady: Boolean(this.sky?.environmentReady),
      droppedSteps: this.time.droppedSteps
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.started = false;
    cancelAnimationFrame(this.frameHandle);
    for (const remove of this.domListeners) remove();
    this.domListeners.length = 0;
    for (const unsubscribe of this.subscriptions) unsubscribe?.();
    this.subscriptions.length = 0;

    this.input?.dispose();
    this.audio?.dispose();
    this.encounters?.dispose();
    this.enemies?.dispose();
    this.warden?.dispose();
    this.projectiles?.dispose();
    this.pickups?.dispose();
    if (this.weapons) this.weapons.glory = null;
    this.rig?.dispose();
    this.particles?.dispose?.();
    this.decals?.dispose?.();
    this.effects?.dispose?.();
    this.breachSetpiece?.dispose();
    this.levelBuilder?.dispose();
    this.sky?.dispose();
    this.hud?.dispose();
    this.post?.dispose?.();
    this.materials?.dispose?.();
    disposeTextureLibrary(this.textures);
    this.rendering?.dispose?.();
    this.scene?.clear();
  }
}