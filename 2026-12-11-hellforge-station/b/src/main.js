// ============================================================================
// src/main.js
// Bootstrap for HELLFORGE STATION. Builds the shared ctx object and wires
// every system together in dependency order:
//   renderer -> material lib -> post fx -> physics -> particles/decals/
//   explosions -> HUD -> player -> weapon view -> pickups -> weapons ->
//   level (build + bind) -> spawner -> input -> audio -> director -> loop
// Before the tour starts, warmup() builds EVERY material, spawns one of each
// enemy (including the warden), fires one of each projectile, detonates an
// explosion, sprays every particle storage, places every decal type and every
// pickup type, then renders one real frame per arena with a different weapon
// drawn (muzzle flash included) — so every shader program, GPU buffer and
// texture is compiled and uploaded during load. Pooled lights (explosions,
// portals, muzzle) are created up front and stay permanently visible at
// intensity 0, so the light count NEVER changes at runtime and no shader
// ever recompiles during play. Then the director-mode tour starts
// immediately and the fixed-timestep simulation runs:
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

// --------------------------------------------------------------- warmup --
/**
 * Build and warm EVERYTHING once, during load, so nothing is created,
 * compiled or uploaded for the first time while the tour is running:
 *  - every material in the library (no first-use texture bakes mid-fight)
 *  - one imp, brute and fire skull plus the warden (all demon programs)
 *  - one plasma bolt, rocket and fireball from each projectile pool
 *  - a full explosion (fireball shader, shock ring, pooled flash light,
 *    every particle storage: point sprites, casings, debris, every decal)
 *  - one pickup of every type
 *  - one real post-chain frame per arena with a different weapon drawn and
 *    its muzzle flash lit, so every shader variant compiles with the FINAL
 *    light set (pooled lights are always visible at intensity 0, so the
 *    light count never changes again and nothing ever recompiles).
 * The stage is then stripped and the tour starts on a clean world.
 */
function warmup() {
  try {
    const R = renderer.renderer;

    // Every material, so no first-use build happens during play.
    const MAT_NAMES = [
      'metal', 'grating', 'panelWall', 'concrete', 'basalt', 'fusedWall',
      'flesh', 'bone', 'lava', 'water', 'panelGlow', 'panelGlowDim',
      'warning', 'lavaCrustGlow', 'portalPad', 'fireball', 'exitLight',
      'gunmetal', 'gunSteel', 'gunSight', 'gunpolymer', 'gunwood',
      'gunaccent', 'gunLed', 'plasmaCoil', 'plasmaCell', 'chainsawTooth',
      'rust', 'pipe', 'crate', 'demonHide', 'demonArmor', 'demonBone',
      'skullBone', 'wardenHide', 'eyeGlow', 'eyeGlowRed', 'wardenCore',
    ];
    for (const n of MAT_NAMES) ctx.mats.get(n);

    // One demon of each type plus the warden, staged inside the breach so
    // the breach camera pass renders (and thus compiles) all of them.
    ctx.spawner.spawnEnemy('imp', [2.5, 0.4, 58], { silent: true });
    ctx.spawner.spawnEnemy('brute', [-3.5, 0.4, 60], { silent: true });
    ctx.spawner.spawnEnemy('skull', [0.5, 2.4, 58], { silent: true });
    ctx.spawner.spawnBoss();

    // One projectile from every pool (plasma bolt, rocket, demon fireball).
    const flySpec = (kind) => ({
      speed: 2, life: 8, damage: 0, splash: 0, knockback: 0,
      lightIntensity: 2, trailRate: 2, kind,
      orient: kind === 'rocket',
    });
    ctx.weapons.plasmaPool.fire(
      new THREE.Vector3(1.5, 2, 60), new THREE.Vector3(0, 0, -1),
      flySpec('plasma'));
    ctx.weapons.rocketPool.fire(
      new THREE.Vector3(-1.5, 2, 60), new THREE.Vector3(0, 0, -1),
      flySpec('rocket'));
    ctx.weapons.fireballPool.fire(
      new THREE.Vector3(0, 3.2, 60), new THREE.Vector3(0, 0, -1),
      flySpec('fireball'));

    // A full explosion: fireball shader mesh, shock ring, pooled flash
    // light, sparks/embers/smoke/debris and a scorch decal. Plus the other
    // particle storages and decal types the boom does not cover.
    ctx.explosions.boom([0, 1, 55], 3, 0, {
      noShake: true, lowFlash: true, floorY: 0,
    });
    ctx.particles.spawn('spark', [0, 2, 58], { count: 4 });
    ctx.particles.spawn('blood', [0, 2, 58], { count: 4 });
    ctx.particles.spawn('plasmaTrail', [0, 2, 58], { count: 4 });
    ctx.particles.spawn('casing', [0, 1.5, 58], {});
    ctx.decals.add('bullethole', [2, 1, 62], [0, 1, 0], 0.25);
    ctx.decals.add('bloodsplat', [-2, 0.05, 62], [0, 1, 0], 1);

    // One pickup of every type (model + emissive material programs).
    const PTYPES = [
      'healthSmall', 'healthLarge', 'armorShard', 'armorLarge',
      'ammoShells', 'ammoCells', 'ammoRockets',
    ];
    PTYPES.forEach((t, i) => ctx.pickups.spawn(t, [-6 + i * 2, 1.2, 56]));

    // Pre-compile the whole graph, then one REAL frame per arena (each
    // arena's materials only compile when its geometry is actually drawn),
    // drawing a different weapon each pass with its muzzle flash lit so the
    // flash material and view-light program warm too.
    R.compile(ctx.scene, ctx.camera);
    const VIEWS = [
      ['shotgun', [0, 2.4, -60], [0, 1.8, -46]],
      ['plasma', [0, 3, -41], [0, 5, -24]],
      ['rocket', [0, 3, 2], [0, 2, 20]],
      ['chainsaw', [0, 3, 44], [0, 4, 66]],
    ];
    for (const [wid, pos, look] of VIEWS) {
      ctx.weapons.select(wid, true);
      ctx.camera.position.set(pos[0], pos[1], pos[2]);
      ctx.camera.lookAt(look[0], look[1], look[2]);
      ctx.weaponView.fireKick();
      postfx.render(1 / 60);
      postfx.render(1 / 60);
    }

    // Quiet the view-model flash state the warm shots left behind.
    ctx.weaponView._muzzleT = 0;
    ctx.weaponView.muzzleLight.intensity = 0;
    ctx.weaponView.flashMat.opacity = 0;
    ctx.weaponView.flash.visible = false;
    ctx.weaponView.flash2.visible = false;
    ctx.weaponView.pumpT = -1;

    // Strip the stage: the tour starts on a clean world.
    ctx.spawner.clearAll();
    ctx.pickups.clear();
    ctx.particles.clear();
    ctx.decals.clear();
    ctx.explosions.clear();
    ctx.weapons.reset();
    ctx.weapons.select('shotgun', true);
    ctx.hud.bossBar(false, 0);
  } catch (err) {
    // A warmup failure must never take the game down; it only means some
    // program may compile lazily later.
    console.warn('[warmup] failed (game continues):', err);
    try {
      ctx.spawner.clearAll();
      ctx.pickups.clear();
      ctx.particles.clear();
      ctx.decals.clear();
      ctx.explosions.clear();
      ctx.weapons.reset();
    } catch (e2) { /* already clean */ }
  }
}
warmup();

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