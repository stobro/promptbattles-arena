// ============================================================================
// src/entities/weaponview.js
// First-person weapon view models, built entirely from geometry using the
// part specs in data/weapons.js (cylinders, boxes, torus coils/bands, a tooth
// row for the chainsaw bar). The part specs are authored like real firearm
// assemblies — every piece attaches to a neighbour, nothing floats — and
// each model carries a slight inward yaw/roll so the barrel line reads like a
// classic FPS view weapon instead of a slab seen from behind.
// The active weapon hangs off the player camera and is animated every frame:
//  - recoil springs: positional kick back + pitch/roll twist with exponential
//    recovery, fed by fireKick() from the weapon system
//  - walk/sprint bob driven by player velocity, scaled by ground speed
//  - sway lagging against the mouse-look delta
//  - reload keyframe animation (drop, roll, lift) timed to the reload spec
//  - pump slide (with its groove strips) after shotgun blasts, spinning
//    chainsaw teeth, coil glow
//  - muzzle flash: a soft canvas-painted burst on TWO crossed camera-facing
//    quads (so it reads as a volume from any angle) plus a pooled point light
//    with fast decay — never a flat star polygon
// A restrained warm fill light travels with the camera so the gun's PBR
// surfaces read without blowing them out: it is kept very dim (the polymer
// furniture sits centimetres from it, and anything brighter clipped the
// stock and pump into pale white planks on screen).
// Weapon switching raises the new model from below with a switch audio
// sting.
// ============================================================================

import * as THREE from 'three';
import { WEAPONS, WEAPON_ORDER } from '../data/weapons.js';
import { TUNING, COLORS } from '../data/tuning.js';
import { clamp, damp, rand, TAU } from '../core/loop.js';

const P = TUNING.player;

// View-model framing. The part specs are authored at "real" sizes around a
// hip origin; scaled down and seated forward-right-below of the lens the
// models read like classic FPS view weapons instead of scenery slabs. The
// forward seat guarantees even the rearmost authored parts stay a comfortable
// distance from the near plane.
const VIEW_SCALE = 0.5;
const VIEW_OFF = { x: 0.15, y: -0.155, z: -0.5 };

// Slight inward yaw and roll applied to every authored model so the barrel
// line and receiver top are visible from the camera.
const VIEW_ROT = { x: 0.02, y: 0.06, z: -0.03 };

// Muzzle local positions (authored part space) per weapon — the tip of each
// barrel; transformed by VIEW_SCALE/VIEW_OFF in fireKick().
const MUZZLE = {
  shotgun:  [0.10, -0.082, -1.0],
  plasma:   [0.10, -0.07, -0.9],
  rocket:   [0.11, -0.07, -0.9],
  chainsaw: [0.11, -0.115, -0.82],
};

// ----------------------------------------------------------- flash texture
/** Soft radial burst: white-hot core, orange falloff, four flame spikes. */
function makeFlashTexture() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const cx = size / 2;
  const g = ctx.createRadialGradient(cx, cx, 0, cx, cx, size * 0.5);
  g.addColorStop(0.0, 'rgba(255,255,255,1)');
  g.addColorStop(0.18, 'rgba(255,240,200,0.95)');
  g.addColorStop(0.42, 'rgba(255,160,60,0.55)');
  g.addColorStop(0.75, 'rgba(255,90,20,0.16)');
  g.addColorStop(1.0, 'rgba(255,60,10,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  // Flame spikes along the axes for a directional lick of fire.
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + 0.4;
    ctx.save();
    ctx.translate(cx, cx);
    ctx.rotate(a);
    const lg = ctx.createLinearGradient(0, 0, size * 0.48, 0);
    lg.addColorStop(0, 'rgba(255,220,150,0.7)');
    lg.addColorStop(1, 'rgba(255,120,30,0)');
    ctx.fillStyle = lg;
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.045);
    ctx.lineTo(size * 0.48, 0);
    ctx.lineTo(0, size * 0.045);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.needsUpdate = true;
  return t;
}

export class WeaponView {
  constructor(ctx, camera) {
    this.ctx = ctx;
    this.camera = camera;

    // The camera must live in the scene for its children (the weapons) to
    // render. main.js normally adds it; guard anyway.
    if (!camera.parent) ctx.scene.add(camera);

    this.root = new THREE.Group();
    this.root.position.set(0, 0, 0);
    camera.add(this.root);

    // ------------------------------------------------------------ models --
    this.models = {};
    this.anims = {};
    for (const id of WEAPON_ORDER) {
      const built = this._buildModel(WEAPONS[id]);
      built.group.visible = false;
      this.root.add(built.group);
      this.models[id] = built.group;
      this.anims[id] = built;
    }

    this.current = null;
    this._pending = null;

    // ------------------------------------------------------ muzzle flash --
    // Two crossed quads sharing one additive material: a camera-facing
    // plane plus one rotated about the barrel axis, so the burst reads as a
    // fiery volume from every sway angle.
    this.flashMat = new THREE.MeshBasicMaterial({
      map: makeFlashTexture(),
      color: new THREE.Color(1.0, 0.85, 0.6),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.flash = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.flashMat);
    this.flash.visible = false;
    this.flash.renderOrder = 9;
    this.root.add(this.flash);
    this.flash2 = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.flashMat);
    this.flash2.rotation.y = Math.PI / 2;
    this.flash2.visible = false;
    this.flash2.renderOrder = 9;
    this.root.add(this.flash2);

    // Pooled muzzle light: created once, always in the scene, faded through
    // intensity only (a visibility toggle would change the light count and
    // recompile every shader mid-fight).
    this.muzzleLight = new THREE.PointLight(COLORS.muzzle, 0, 8, 2);
    this.muzzleLight.castShadow = false;
    this.root.add(this.muzzleLight);
    this._muzzleT = 0;
    this._muzzleBase = 0;
    this._flashBase = 0.3;

    // Dedicated view-model fill light: a gentle warm lamp travelling with the
    // camera. Kept VERY dim and seated clear of the furniture: the stock and
    // pump sit centimetres from it, and at its old 0.3 intensity inverse-
    // square falloff plus bloom clipped them into pale white planks. At 0.12
    // it only lifts the metal out of shadow.
    this.viewLight = new THREE.PointLight(0xfff1de, 0.12, 1.7, 2);
    this.viewLight.position.set(0.3, 0.1, -0.42);
    this.viewLight.castShadow = false;
    this.root.add(this.viewLight);

    // ------------------------------------------------------ anim state --
    this.kickZ = 0;            // recoil translate back (+z)
    this.kickPitch = 0;       // recoil pitch up
    this.kickRoll = 0;
    this.kickVelZ = 0;
    this.bobPhase = 0;
    this.swayX = 0;
    this.swayY = 0;
    this.reloadT = -1;        // -1 idle, 0..1 through reload
    this.reloadDur = 1;
    this.switchT = 1;          // 1 = fully raised
    this.pumpT = -1;
    this.time = 0;
    this._glorySpin = 0;

    this.setWeapon('shotgun', true);
  }

  // ------------------------------------------------------------ geometry --
  _partMesh(part, mats) {
    let geo;
    switch (part.shape) {
      case 'cyl':
        geo = new THREE.CylinderGeometry(part.r, part.r, part.len, 14);
        break;
      case 'torus':
        geo = new THREE.TorusGeometry(part.r, part.tube, 8, 22);
        break;
      case 'teeth': {
        // A row of chain teeth along the bar: thin angled boxes.
        geo = null;
        break;
      }
      case 'box':
      default:
        geo = new THREE.BoxGeometry(...part.size);
        break;
    }
    if (!geo) return null;
    const m = new THREE.Mesh(geo, mats.get(part.mat));
    m.castShadow = false;
    m.receiveShadow = false;
    if (part.pos) m.position.set(...part.pos);
    if (part.rot) m.rotation.set(...part.rot);
    return m;
  }

  _buildModel(spec) {
    const mats = this.ctx.mats;
    const group = new THREE.Group();
    group.name = 'view_' + spec.id;
    // View framing: shrink and seat the whole model forward-right-below the
    // lens so it reads as a view weapon, never a wall of geometry. The base
    // yaw/roll exposes the barrel line and the receiver top to the lens.
    group.scale.setScalar(VIEW_SCALE);
    group.position.set(VIEW_OFF.x, VIEW_OFF.y, VIEW_OFF.z);
    group.rotation.set(VIEW_ROT.x, VIEW_ROT.y, VIEW_ROT.z);
    const anim = { group, pump: [], teeth: [], bar: null, spec };

    for (const [key, part] of Object.entries(spec.parts)) {
      if (part.shape === 'teeth') {
        // Tooth row: count boxes spaced along the bar, animated in update().
        const toothGeo = new THREE.BoxGeometry(0.028, 0.045, 0.02);
        const toothMat = mats.get('chainsawTooth');
        const barLen = spec.parts.bar.size[2];
        const [bx, by, bz] = part.pos;
        const spacing = barLen / part.count;
        for (let i = 0; i < part.count; i++) {
          const t = new THREE.Mesh(toothGeo, toothMat);
          t.position.set(bx, by + 0.058, bz + barLen / 2 - spacing * (i + 0.5));
          t.rotation.x = i % 2 ? 0.5 : -0.5;
          group.add(t);
          anim.teeth.push({ mesh: t, offset: i * spacing, spacing });
        }
        anim.teethBarLen = barLen;
        anim.teethOrigin = { x: bx, y: by + 0.058, z: bz - barLen / 2 };
        continue;
      }
      const mesh = this._partMesh(part, mats);
      if (!mesh) continue;
      group.add(mesh);
      // Every part flagged animate:'pump' slides with the pump (the pump
      // body and its groove strips travel together).
      if (part.animate === 'pump') {
        anim.pump.push({ mesh, baseZ: mesh.position.z });
      }
      if (part.animate === 'bar') anim.bar = { mesh, baseZ: mesh.position.z };
    }

    // Slim grip-side forearm block gives each model a grounded silhouette.
    const arm = new THREE.Mesh(
      new THREE.BoxGeometry(0.07, 0.07, 0.3),
      mats.get('gunpolymer'));
    arm.position.set(0.1, -0.3, 0.18);
    arm.rotation.x = 0.5;
    group.add(arm);

    return anim;
  }

  // ------------------------------------------------------------- switch --
  setWeapon(id, silent = false) {
    const model = this.models[id];
    if (!model) return;
    if (this.current === id && !silent) return;
    for (const [key, m] of Object.entries(this.models)) {
      m.visible = key === id;
    }
    this.current = id;
    this.spec = WEAPONS[id];
    this.switchT = silent ? 1 : 0;
    this.reloadT = -1;
    this.pumpT = -1;
    if (!silent && this.ctx.audio) {
      this.ctx.audio.play('switch', { vol: 0.7 });
    }
  }

  cycleWeapon(dir) {
    const idx = WEAPON_ORDER.indexOf(this.current);
    const next = (idx + dir + WEAPON_ORDER.length) % WEAPON_ORDER.length;
    this.setWeapon(WEAPON_ORDER[next]);
  }

  // -------------------------------------------------------------- input --
  /** Called by the weapon system on every shot fired. */
  fireKick() {
    const r = this.spec.recoil;
    this.kickVelZ += r.kick * 14 * VIEW_SCALE;
    this.kickPitch += r.pitch;
    this.kickRoll += (rand() - 0.5) * r.roll * 2;
    this._muzzleT = TUNING.fx.muzzleLightTime;
    this._muzzleBase = TUNING.fx.muzzleLightIntensity;
    if (this.spec.id === 'shotgun') this.pumpT = 0;
    if (this.spec.id === 'chainsaw') this._glorySpin = 1;
    // Flash + light live at the framed muzzle position (part space through
    // the view scale + seat offset).
    const m = MUZZLE[this.spec.id];
    const mx = m[0] * VIEW_SCALE + VIEW_OFF.x;
    const my = m[1] * VIEW_SCALE + VIEW_OFF.y;
    const mz = m[2] * VIEW_SCALE + VIEW_OFF.z;
    this.flash.position.set(mx, my, mz - 0.04);
    this.flash2.position.set(mx, my, mz - 0.04);
    this.flash.rotation.z = rand() * TAU;
    this.flash2.rotation.z = rand() * TAU;
    const s = (this.spec.muzzleFlashSize ?? 1) * 0.42 * (0.85 + rand() * 0.4);
    this._flashBase = s;
    this.flash.scale.setScalar(s);
    this.flash2.scale.setScalar(s * 0.8);
    this.flash.visible = true;
    this.flash2.visible = true;
    // Opacity held below full so sustained automatic fire cannot stack the
    // additive quads into a screen wash under bloom.
    this.flashMat.opacity = 0.8;
    this.muzzleLight.position.set(mx, my, mz - 0.15);
    this.muzzleLight.intensity = this._muzzleBase;
  }

  /** Start the reload keyframe animation (weapon system owns the timing). */
  reload() {
    this.reloadDur = this.spec.reloadTime ?? 1;
    this.reloadT = 0;
    this._reloadMid = false;
    if (this.ctx.audio) this.ctx.audio.play('reload1', { vol: 0.8 });
  }

  /** Whether a reload animation is currently playing. */
  get reloading() {
    return this.reloadT >= 0;
  }

  // ------------------------------------------------------------ update ---
  update(dt, playerVel, lookDelta) {
    this.time += dt;

    // ----------------------------------------------------- recoil spring --
    // Positional kick is a damped spring returning to rest.
    this.kickVelZ += -this.kickZ * this.spec.recoil.recover * 9 * dt;
    this.kickVelZ *= Math.max(0, 1 - 7 * dt);
    this.kickZ += this.kickVelZ * dt;
    if (Math.abs(this.kickZ) < 0.0005 && Math.abs(this.kickVelZ) < 0.001) {
      this.kickZ = 0; this.kickVelZ = 0;
    }
    const rec = this.spec.recoil.recover;
    this.kickPitch = damp(this.kickPitch, 0, rec, dt);
    this.kickRoll = damp(this.kickRoll, 0, rec * 0.8, dt);

    // -------------------------------------------------------------- bob --
    const hSpeed = playerVel ? Math.hypot(playerVel.x, playerVel.z) : 0;
    const sprint = hSpeed > P.walkSpeed * 1.1;
    const moveFrac = clamp(hSpeed / (P.walkSpeed * P.sprintMult), 0, 1);
    const freq = sprint ? P.bobFreqSprint : P.bobFreqWalk;
    const amp = (sprint ? P.bobAmpSprint : P.bobAmpWalk) * moveFrac;
    this.bobPhase += dt * freq * (0.4 + 0.6 * moveFrac);
    const bobX = Math.sin(this.bobPhase) * amp;
    const bobY = -Math.abs(Math.cos(this.bobPhase)) * amp * 1.2;

    // -------------------------------------------------------------- sway --
    if (lookDelta) {
      this.swayX = damp(this.swayX, -lookDelta[0] * 1.6, 10, dt);
      this.swayY = damp(this.swayY, lookDelta[1] * 1.2, 10, dt);
    }

    // ----------------------------------------------------- switch raise --
    if (this.switchT < 1) {
      this.switchT = Math.min(1, this.switchT + dt / 0.28);
    }
    const raise = 1 - smooth01(this.switchT);

    // -------------------------------------------------------- reload anim --
    let reloadY = 0, reloadPitch = 0, reloadRoll = 0;
    if (this.reloadT >= 0) {
      this.reloadT += dt / this.reloadDur;
      const t = this.reloadT;
      if (t >= 1) {
        this.reloadT = -1;
      } else {
        // Three-phase keyframe: dip + roll (insert), hold, lift back.
        const k = Math.sin(Math.min(1, t) * Math.PI);
        reloadY = -0.22 * k;
        reloadPitch = 0.85 * k;
        reloadRoll = 0.4 * Math.sin(t * Math.PI * 2) * k;
        if (!this._reloadMid && t > 0.55) {
          this._reloadMid = true;
          if (this.ctx.audio) this.ctx.audio.play('reload2', { vol: 0.8 });
        }
      }
    }

    // --------------------------------------------------- pump / teeth ----
    const anim = this.anims[this.current];
    if (anim) {
      if (anim.pump.length) {
        if (this.pumpT >= 0) {
          this.pumpT += dt;
          const pd = this.spec.pumpTime ?? 0.45;
          const k = Math.sin(clamp(this.pumpT / pd, 0, 1) * Math.PI);
          for (const p of anim.pump) p.mesh.position.z = p.baseZ + k * 0.14;
          if (this.pumpT > pd) {
            this.pumpT = -1;
            for (const p of anim.pump) p.mesh.position.z = p.baseZ;
          }
        }
      }
      if (anim.teeth.length) {
        // Teeth circulate along the bar while the saw revs.
        const revving = this._glorySpin > 0 || this._sawHeld;
        const speed = revving ? 3.4 : 0.25;
        this._teethPhase = ((this._teethPhase ?? 0) + dt * speed) % anim.teethBarLen;
        for (const t of anim.teeth) {
          const along = (t.offset + this._teethPhase) % anim.teethBarLen;
          t.mesh.position.z = anim.teethOrigin.z + along;
        }
        this._glorySpin = Math.max(0, this._glorySpin - dt);
      }
    }

    // ------------------------------------------------------- compose pose --
    this.root.position.set(
      bobX + this.swayX * 0.02,
      bobY + reloadY + this.swayY * 0.015 - raise * 0.5,
      this.kickZ + 0.02);
    this.root.rotation.set(
      this.kickPitch + reloadPitch + this.swayY * 0.05 - raise * 0.6,
      this.swayX * 0.06,
      this.kickRoll + reloadRoll + bobX * 0.4);

    // ------------------------------------------------------ muzzle decay --
    if (this._muzzleT > 0) {
      this._muzzleT -= dt;
      const k = clamp(this._muzzleT / TUNING.fx.muzzleLightTime, 0, 1);
      this.muzzleLight.intensity = this._muzzleBase * k;
      this.flashMat.opacity = 0.8 * k;
      // Brief swell capped at 12% so the flash never balloons.
      this.flash.scale.setScalar(this._flashBase * (1.12 - 0.12 * k));
      this.flash2.scale.setScalar(this._flashBase * 0.8 * (1.12 - 0.12 * k));
      if (this._muzzleT <= 0) {
        this.flash.visible = false;
        this.flash2.visible = false;
        this.muzzleLight.intensity = 0;
      }
    }
  }

  /** Toggle held-saw state (chainsaw trigger held => teeth at full rev). */
  setSawHeld(held) {
    this._sawHeld = !!held;
  }
}

function smooth01(t) {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
}