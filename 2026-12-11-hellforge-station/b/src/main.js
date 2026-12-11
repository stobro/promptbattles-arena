// ============================================================================
// src/main.js
// Bootstrap for HELLFORGE STATION. Builds the shared ctx object and wires
// every system together in dependency order:
//   renderer -> material lib -> post fx -> physics -> particles/decals/
//   explosions -> HUD -> player -> weapon view -> pickups -> weapons ->
//   level (build + bind) -> spawner -> input -> audio -> director -> loop
// Then starts the director-mode tour immediately (the base is alive within
// the first frame) and runs the fixed-timestep simulation:
//   input -> materials clock -> director (tour) or player (free play) ->
//   weapons -> spawner -> level -> pickups -> particles/decals/explosions
// with slow-motion pitch on the audio bus. The render step animates the
// weapon view, updates the audio listener and HUD weapon glyph, and draws
// the post chain. First user gesture unlocks WebAudio and starts the music;
// during the tour, E or a click hands control to the player.
// ============================================================================

import * as THREE from 'three';
import { Loop, Emitter } from './core/loop.js';
import { Input } from './input/input.js';
import { Renderer } from './render/renderer.js';
import { PostFX } from './render/postfx.js';
import { MaterialLib } from './render/materials.js';
import { AudioSys } from './audio/audio.js';
import { Music } from './audio/music.js';
import { Physics } from './physics/physics.js';
import { Particles } from './fx/particles.js';
import { Decals } from './fx/decals.js';
import { Explosions } from './fx/explosions.js';
import { HUD } from './ui/hud.js';
import { Player } from './entities/player.js';
import { WeaponView } from './entities/weaponview.js';
import { WeaponSystem } from './entities/weapons.js';
import { Pickups } from './entities/pickups.js';
import { Level } from './world/level.js';
import { Spawner } from './ai/spawner.js';
import { Director } from './camera/director.js';

// Asset-kit HDR sky for image-based lighting (feeds metal reflections; the
// interiors stay lit by their own fires).
const HDR_URL =
  'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r180/examples/textures/equirectangular/venice_sunset_1k.hdr';

// Ammo label under the reserve count, per weapon family.
const AMMO_LABEL = { shotgun: 'SHELLS', plasma: 'CELLS', rocket: 'ROCKETS' };

const canvas = document.getElementById('game');
const ctx = { emitter: new Emitter() };

// ------------------------------------------------------------ rendering --
const renderer = new Renderer(canvas);
ctx.renderer = renderer;
ctx.scene = renderer.scene;
ctx.camera = renderer.camera;
// Async IBL: resolves whenever the HDR arrives (or fails soft offline).
// Materials carry envMap = null so scene.environment applies to them all.
renderer.setEnv(HDR_URL);

ctx.mats = new MaterialLib(renderer.renderer, null);

const postfx = new PostFX(renderer.renderer, ctx.scene, ctx.camera);
ctx.postfx = postfx;
// Renderer handles its own resize; keep the post chain's targets in step.
window.addEventListener('resize', () => postfx.resize());

// ------------------------------------------------------- physics & fx --
ctx.physics = new Physics();
ctx.particles = new Particles(ctx.scene);
ctx.decals = new Decals(ctx.scene, ctx.physics);
ctx.explosions = new Explosions(ctx);

// ----------------------------------------------------------- entities --
ctx.hud = new HUD();
ctx.player = new Player(ctx);
ctx.weaponView = new WeaponView(ctx, ctx.camera);
ctx.pickups = new Pickups(ctx);
ctx.weapons = new WeaponSystem(ctx);

// ------------------------------------------------------------- world --
ctx.level = new Level(ctx);
ctx.level.build();
ctx.level.bind();

ctx.spawner = new Spawner(ctx);
ctx.input = new Input(canvas);
ctx.audio = new AudioSys();
ctx.director = new Director(ctx);
ctx.loop = new Loop();

// -------------------------------------------------- initial HUD state --
ctx.hud.setHealth(ctx.player.health);
ctx.hud.setArmor(ctx.player.armor);
ctx.hud.setWeapon('shotgun', 'SHELLS');

// Initial camera pose: the tour's first keyframe, so even the very first
// rendered frame (before the first sim tick) already frames the corridor.
ctx.camera.position.set(0, 2.5, -64.5);
ctx.camera.lookAt(0, 1.8, -46);

// ------------------------------------------------- free-play arming --
// Crossing an arena boundary in free play arms its wave list. The director
// drives its own spawns during the tour, so ignore boundary events then.
ctx.emitter.on('arenaEntered', (name) => {
  if (ctx.director.active || name === 'corridor') return;
  if (!ctx.spawner.cleared(name) && ctx.spawner.arena !== name) {
    ctx.spawner.startArena(name);
  }
});

// -------------------------------------------------- audio unlock ------
// Autoplay policy: WebAudio starts on the first gesture; the metal band
// spins up with it.
let audioArmed = false;
function armAudio() {
  if (audioArmed) return;
  audioArmed = true;
  ctx.audio.init();
  ctx.music = new Music(ctx.audio.ac);
  ctx.music.start();
  ctx.music.setIntensity(1);
}
window.addEventListener('pointerdown', armAudio);
window.addEventListener('keydown', armAudio);
canvas.addEventListener('click', () => ctx.input.requestLock());

// ------------------------------------------------------------- pause --
let paused = false;
function togglePause() {
  paused = !paused;
  ctx.hud.showPause(paused);
  if (!paused) ctx.input.requestLock();
}

// -------------------------------------------------------- simulation --
function simStep(dt) {
  ctx.input.update();
  ctx.mats.update(ctx.loop.elapsed);

  if (paused) {
    ctx.input.endStep();
    return;
  }
  if (ctx.input.pressed('pause')) {
    togglePause();
    ctx.input.endStep();
    return;
  }

  // ---------------------------------------------------- control mode --
  if (ctx.director.active) {
    // The tour hands over the moment the player reaches for the controls.
    if (ctx.input.pressed('interact') || ctx.input.pressed('fire')) {
      ctx.director.stopTour();
      ctx.hud.caption('FREE PLAY — PURGE THE STATION', 3);
      ctx.input.requestLock();
    } else {
      ctx.director.update(dt);
    }
  }
  if (!ctx.director.active) {
    ctx.player.update(dt, ctx.input);
  }

  // Weapons keep simulating during the tour (projectiles, glory sequences)
  // but receive no input unless the player is in control.
  ctx.weapons.update(dt, ctx.director.active ? null : ctx.input);

  ctx.spawner.update(dt);
  ctx.level.update(dt);
  ctx.pickups.update(dt);
  ctx.particles.update(dt);
  ctx.decals.update(dt);
  ctx.explosions.update(dt);

  // Slow motion drops the whole soundscape with it.
  ctx.audio.setPitchScale(ctx.loop.timeScale);

  ctx.input.endStep();
}

// ------------------------------------------------------------ render --
const _dir = new THREE.Vector3();
const NO_LOOK = [0, 0];
let lastWeaponId = null;

function renderStep(alpha, frameDt) {
  // Weapon animation follows scaled time so bobbing slows in slow motion.
  const dt = frameDt * ctx.loop.timeScale;
  const look = ctx.director.active ? NO_LOOK : ctx.player.lookDelta;
  ctx.weaponView.update(dt, ctx.player.velocity, look);

  ctx.camera.getWorldDirection(_dir);
  ctx.audio.setListener(ctx.camera.position, _dir);

  // Sync the HUD weapon glyph when the slot changes.
  const w = ctx.weapons.current;
  if (w !== lastWeaponId) {
    lastWeaponId = w;
    ctx.hud.setWeapon(w, AMMO_LABEL[w]);
  }

  ctx.postfx.render(frameDt);
}

// --------------------------------------------------------------- go --
ctx.director.startTour();
ctx.loop.start(simStep, renderStep);

// A gentle nudge, after the opening caption has had its moment.
setTimeout(() => {
  if (ctx.director.active && !paused) {
    ctx.hud.caption('DIRECTOR MODE — CLICK OR PRESS E TO TAKE CONTROL', 3);
  }
}, 1600);