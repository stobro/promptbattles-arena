import * as THREE from 'three';
import {
  beveledBox,
  pipeBetween,
  mergeStatic,
  setShadowRecursive
} from '../render/geometry.js';
import { WEAPON_TUNING, RENDER_TUNING, PLAYER_TUNING } from '../data/tuning.js';
import { clamp, damp, lerp, smoothstep } from '../core/math.js';

const _muzzleDirection = new THREE.Vector3(0, 0, -1);
const _muzzleQuaternion = new THREE.Quaternion();
const _muzzlePosition = new THREE.Vector3();

function material(materials, name) {
  return materials?.get?.(name) || materials?.[name] || materials?.get?.('metal');
}

function part(group, geometry, mat, position = null, rotation = null, scale = null) {
  const mesh = new THREE.Mesh(geometry, mat);
  if (position) mesh.position.fromArray(position);
  if (rotation) mesh.rotation.set(rotation[0] || 0, rotation[1] || 0, rotation[2] || 0);
  if (typeof scale === 'number') mesh.scale.setScalar(scale);
  else if (scale) mesh.scale.fromArray(scale);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  group.add(mesh);
  return mesh;
}

function hardSurface(group, entries, mat) {
  const mesh = part(group, mergeStatic(entries), mat);
  for (const entry of entries) entry.geometry.dispose();
  return mesh;
}

function screw(group, materials, x, y, z, radius = 0.018) {
  return part(
    group,
    new THREE.CylinderGeometry(radius, radius, 0.012, 8),
    material(materials, 'brass'),
    [x, y, z],
    [Math.PI / 2, 0, 0]
  );
}

function makeMuzzle(group, materials, position, radius = 0.09) {
  const muzzle = new THREE.Object3D();
  muzzle.name = 'weapon_muzzle';
  muzzle.position.fromArray(position);
  group.add(muzzle);

  const flash = part(
    muzzle,
    new THREE.IcosahedronGeometry(radius, 1),
    material(materials, 'lightWhite'),
    [0, 0, -radius * 0.8],
    null,
    [0.65, 0.65, 2.8]
  );
  flash.name = 'muzzle_flash_geometry';
  flash.visible = false;
  flash.frustumCulled = false;
  muzzle.userData.flash = flash;
  group.userData.muzzle = muzzle;
  return muzzle;
}

function addArmAndHand(group, materials, position, rotation, mirrored = false) {
  const hand = new THREE.Group();
  hand.position.fromArray(position);
  hand.rotation.set(rotation[0] || 0, rotation[1] || 0, rotation[2] || 0);
  if (mirrored) hand.scale.x = -1;
  group.add(hand);

  part(hand, beveledBox(0.14, 0.13, 0.24, 0.035), material(materials, 'rubber'), [0, 0, 0]);
  part(hand, beveledBox(0.16, 0.065, 0.16, 0.025), material(materials, 'armour'), [0, 0.055, 0.025]);
  part(
    hand,
    new THREE.CapsuleGeometry(0.075, 0.24, 3, 8),
    material(materials, 'blackMetal'),
    [0.015, -0.055, 0.26],
    [Math.PI / 2.5, 0, 0.08]
  );
  part(
    hand,
    beveledBox(0.14, 0.07, 0.15, 0.025),
    material(materials, 'armour'),
    [0.015, -0.095, 0.34],
    [0.45, 0, 0]
  );

  for (let i = 0; i < 4; i++) {
    part(
      hand,
      new THREE.CapsuleGeometry(0.018, 0.085, 2, 6),
      material(materials, 'rubber'),
      [-0.052 + i * 0.034, -0.03, -0.105],
      [Math.PI / 2.15, 0, 0]
    );
    part(
      hand,
      beveledBox(0.027, 0.025, 0.055, 0.008),
      material(materials, 'armour'),
      [-0.052 + i * 0.034, 0.02, -0.075]
    );
  }
  part(
    hand,
    new THREE.CapsuleGeometry(0.025, 0.09, 2, 6),
    material(materials, 'rubber'),
    [0.095, -0.015, -0.015],
    [0.3, 0, -0.75]
  );
  return hand;
}

function addVentBank(group, materials, x, y, z, count = 5, vertical = false) {
  for (let i = 0; i < count; i++) {
    part(
      group,
      beveledBox(vertical ? 0.022 : 0.055, vertical ? 0.12 : 0.018, 0.025, 0.005),
      material(materials, 'blackMetal'),
      [x + (vertical ? 0 : (i - (count - 1) * 0.5) * 0.075), y + (vertical ? (i - (count - 1) * 0.5) * 0.055 : 0), z]
    );
  }
}

export function buildShotgun(materials) {
  const group = new THREE.Group();
  group.name = 'viewmodel_combat_shotgun';

  hardSurface(group, [
    { geometry: beveledBox(0.27, 0.25, 0.82, 0.045), position: [0, 0, -0.28] },
    { geometry: beveledBox(0.23, 0.17, 0.45, 0.035), position: [0, 0.055, -0.83] },
    { geometry: beveledBox(0.25, 0.22, 0.34, 0.04), position: [0, -0.015, 0.29] },
    { geometry: beveledBox(0.19, 0.34, 0.17, 0.035), position: [0, -0.22, 0.15], rotation: [-0.28, 0, 0] },
    { geometry: beveledBox(0.16, 0.18, 0.45, 0.035), position: [0, -0.03, 0.61], rotation: [-0.08, 0, 0] }
  ], material(materials, 'blackMetal'));

  hardSurface(group, [
    { geometry: beveledBox(0.285, 0.075, 0.57, 0.018), position: [0, 0.145, -0.25] },
    { geometry: beveledBox(0.04, 0.17, 0.48, 0.012), position: [-0.145, 0.015, -0.35] },
    { geometry: beveledBox(0.04, 0.17, 0.48, 0.012), position: [0.145, 0.015, -0.35] },
    { geometry: beveledBox(0.19, 0.04, 0.22, 0.01), position: [0, 0.19, -0.57] }
  ], material(materials, 'paintedMetal'));

  for (const x of [-0.068, 0.068]) {
    part(group, new THREE.CylinderGeometry(0.047, 0.047, 1.12, 20), material(materials, 'metal'),
      [x, 0.065, -0.87], [Math.PI / 2, 0, 0]);
    part(group, new THREE.TorusGeometry(0.049, 0.012, 8, 20), material(materials, 'brass'),
      [x, 0.065, -1.43]);
  }

  part(group, new THREE.CylinderGeometry(0.055, 0.055, 0.94, 16), material(materials, 'blackMetal'),
    [0, -0.075, -0.79], [Math.PI / 2, 0, 0]);

  const pump = new THREE.Group();
  pump.name = 'shotgun_pump';
  pump.position.set(0, -0.075, -0.79);
  group.add(pump);
  part(pump, beveledBox(0.25, 0.19, 0.36, 0.035), material(materials, 'rubber'));
  for (let i = 0; i < 7; i++) {
    part(pump, beveledBox(0.265, 0.2, 0.018, 0.005), material(materials, 'blackMetal'),
      [0, 0, -0.145 + i * 0.048]);
  }
  group.userData.pump = pump;

  const bolt = part(group, beveledBox(0.12, 0.09, 0.31, 0.02), material(materials, 'metal'),
    [0.145, 0.07, -0.15]);
  group.userData.bolt = bolt;

  part(group, beveledBox(0.035, 0.1, 0.035, 0.008), material(materials, 'emissiveOrange'),
    [0, 0.24, -1.28]);
  part(group, beveledBox(0.12, 0.075, 0.035, 0.012), material(materials, 'blackMetal'),
    [0, 0.19, -0.06]);
  part(group, beveledBox(0.035, 0.035, 0.02, 0.005), material(materials, 'emissiveCyan'),
    [0, 0.205, -0.081]);

  addVentBank(group, materials, 0.151, 0.015, -0.58, 6, true);
  for (const x of [-0.105, 0.105]) {
    screw(group, materials, x, 0.08, -0.05);
    screw(group, materials, x, 0.08, -0.43);
  }

  addArmAndHand(group, materials, [0.03, -0.23, -0.79], [-0.18, 0, 0], false);
  addArmAndHand(group, materials, [-0.03, -0.3, 0.11], [-0.4, 0, 0], true);
  makeMuzzle(group, materials, [0, 0.065, -1.48], 0.13);
  group.userData.swayWeight = 1;
  return group;
}

export function buildPlasma(materials) {
  const group = new THREE.Group();
  group.name = 'viewmodel_plasma_rifle';

  hardSurface(group, [
    { geometry: beveledBox(0.34, 0.3, 0.92, 0.055), position: [0, 0, -0.31] },
    { geometry: beveledBox(0.29, 0.23, 0.5, 0.045), position: [0, 0.015, -0.99] },
    { geometry: beveledBox(0.25, 0.24, 0.33, 0.04), position: [0, 0, 0.31] },
    { geometry: beveledBox(0.17, 0.38, 0.18, 0.035), position: [0, -0.25, 0.12], rotation: [-0.25, 0, 0] },
    { geometry: beveledBox(0.3, 0.08, 0.67, 0.025), position: [0, 0.19, -0.39] }
  ], material(materials, 'paintedMetal'));

  hardSurface(group, [
    { geometry: beveledBox(0.055, 0.22, 0.83, 0.015), position: [-0.19, 0, -0.4] },
    { geometry: beveledBox(0.055, 0.22, 0.83, 0.015), position: [0.19, 0, -0.4] },
    { geometry: beveledBox(0.22, 0.06, 0.42, 0.015), position: [0, -0.18, -0.77] },
    { geometry: beveledBox(0.2, 0.08, 0.19, 0.015), position: [0, 0.22, -0.09] }
  ], material(materials, 'blackMetal'));

  const cage = new THREE.Group();
  cage.position.set(0, 0.025, -1.04);
  group.add(cage);
  for (let i = 0; i < 4; i++) {
    const angle = i * Math.PI * 0.5 + Math.PI * 0.25;
    const x = Math.cos(angle) * 0.115;
    const y = Math.sin(angle) * 0.115;
    part(cage, pipeBetween([x, y, -0.36], [x, y, 0.3], 0.022, 8), material(materials, 'metal'));
  }
  for (const z of [-0.34, 0.27]) {
    part(cage, new THREE.TorusGeometry(0.14, 0.025, 8, 24), material(materials, 'brass'), [0, 0, z]);
  }

  const accelerator = new THREE.Group();
  accelerator.name = 'plasma_accelerator';
  accelerator.position.set(0, 0.025, -1.08);
  group.add(accelerator);
  part(accelerator, new THREE.CylinderGeometry(0.075, 0.075, 0.63, 20), material(materials, 'plasmaCell'),
    [0, 0, 0], [Math.PI / 2, 0, 0]);
  for (let i = 0; i < 5; i++) {
    part(accelerator, new THREE.TorusGeometry(0.083, 0.012, 8, 20), material(materials, 'emissiveCyan'),
      [0, 0, -0.25 + i * 0.125]);
  }
  group.userData.accelerator = accelerator;

  const cells = [];
  for (const side of [-1, 1]) {
    const cell = new THREE.Group();
    cell.position.set(side * 0.205, 0.03, -0.24);
    group.add(cell);
    part(cell, new THREE.CylinderGeometry(0.065, 0.065, 0.48, 14), material(materials, 'plasmaCell'),
      [0, 0, 0], [Math.PI / 2, 0, 0]);
    for (const z of [-0.24, 0.24]) {
      part(cell, new THREE.CylinderGeometry(0.077, 0.077, 0.045, 14), material(materials, 'metal'),
        [0, 0, z], [Math.PI / 2, 0, 0]);
    }
    cells.push(cell);
  }
  group.userData.cells = cells;

  const heatVents = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      const vent = part(group, beveledBox(0.025, 0.12, 0.045, 0.007), material(materials, 'emissiveCyan'),
        [side * 0.225, 0.015, -0.75 + i * 0.12]);
      heatVents.push(vent);
    }
  }
  group.userData.heatVents = heatVents;

  part(group, beveledBox(0.16, 0.09, 0.03, 0.012), material(materials, 'blackMetal'), [0, 0.235, -0.42]);
  part(group, beveledBox(0.12, 0.045, 0.018, 0.006), material(materials, 'emissiveCyan'), [0, 0.238, -0.44]);
  addArmAndHand(group, materials, [-0.02, -0.25, -0.72], [-0.2, 0, 0], true);
  addArmAndHand(group, materials, [0.035, -0.32, 0.12], [-0.35, 0, 0], false);
  makeMuzzle(group, materials, [0, 0.025, -1.46], 0.1);
  group.userData.swayWeight = 0.82;
  return group;
}

export function buildRocket(materials) {
  const group = new THREE.Group();
  group.name = 'viewmodel_rocket_launcher';

  hardSurface(group, [
    { geometry: beveledBox(0.39, 0.35, 0.85, 0.065), position: [0, 0, -0.32] },
    { geometry: beveledBox(0.29, 0.27, 0.35, 0.045), position: [0, -0.015, 0.28] },
    { geometry: beveledBox(0.19, 0.43, 0.19, 0.035), position: [0, -0.29, 0.05], rotation: [-0.2, 0, 0] },
    { geometry: beveledBox(0.32, 0.08, 0.56, 0.02), position: [0, 0.22, -0.33] }
  ], material(materials, 'blackMetal'));

  part(group, new THREE.CylinderGeometry(0.165, 0.165, 1.24, 24), material(materials, 'paintedMetal'),
    [0, 0.035, -0.83], [Math.PI / 2, 0, 0]);
  for (const z of [-0.29, -0.78, -1.37]) {
    part(group, new THREE.TorusGeometry(0.177, 0.027, 10, 28), material(materials, 'metal'), [0, 0.035, z]);
  }
  part(group, new THREE.CylinderGeometry(0.135, 0.135, 0.025, 24), material(materials, 'scorched'),
    [0, 0.035, -1.46], [Math.PI / 2, 0, 0]);

  const drum = new THREE.Group();
  drum.name = 'rocket_drum';
  drum.position.set(0, -0.22, -0.23);
  group.add(drum);
  part(drum, new THREE.CylinderGeometry(0.24, 0.24, 0.29, 20), material(materials, 'metal'),
    [0, 0, 0], [0, 0, Math.PI / 2]);
  for (let i = 0; i < 4; i++) {
    const angle = i * Math.PI * 0.5;
    part(drum, new THREE.CylinderGeometry(0.055, 0.055, 0.34, 12), material(materials, 'hotMetal'),
      [0, Math.sin(angle) * 0.15, Math.cos(angle) * 0.15], [0, 0, Math.PI / 2]);
  }
  group.userData.drum = drum;

  for (const side of [-1, 1]) {
    part(group, beveledBox(0.055, 0.24, 0.62, 0.015), material(materials, 'armour'),
      [side * 0.225, 0.015, -0.5]);
    addVentBank(group, materials, side * 0.255, 0.015, -0.43, 5, true);
  }

  part(group, beveledBox(0.1, 0.18, 0.08, 0.018), material(materials, 'blackMetal'), [0, 0.32, -0.77]);
  part(group, new THREE.TorusGeometry(0.055, 0.012, 8, 20), material(materials, 'emissiveOrange'), [0, 0.39, -0.79]);
  part(group, beveledBox(0.13, 0.06, 0.025, 0.008), material(materials, 'emissiveOrange'), [0, 0.245, -0.13]);

  addArmAndHand(group, materials, [-0.04, -0.27, -0.65], [-0.15, 0, 0], true);
  addArmAndHand(group, materials, [0.03, -0.37, 0.13], [-0.35, 0, 0], false);
  makeMuzzle(group, materials, [0, 0.035, -1.51], 0.17);
  group.userData.swayWeight = 1.25;
  return group;
}

export function buildChainsaw(materials) {
  const group = new THREE.Group();
  group.name = 'viewmodel_ripsaw';

  // Compact motor housing behind a long, unmistakable chain blade. Separate
  // silver guide rails, dark chain track and individual teeth replace the old
  // stack of boxes that read as another gun.
  hardSurface(group, [
    { geometry: beveledBox(0.32, 0.3, 0.5, 0.065), position: [0, -0.02, 0.02] },
    { geometry: beveledBox(0.25, 0.23, 0.3, 0.05), position: [0, 0.015, 0.39] },
    { geometry: beveledBox(0.15, 0.37, 0.17, 0.035), position: [0, -0.28, 0.22], rotation: [-0.3, 0, 0] },
    { geometry: beveledBox(0.31, 0.075, 0.4, 0.025), position: [0, 0.18, 0.02] }
  ], material(materials, 'paintedMetal'));

  part(group, new THREE.CylinderGeometry(0.15, 0.15, 0.29, 24), material(materials, 'blackMetal'),
    [0.19, -0.005, 0.03], [0, 0, Math.PI / 2]);
  const motor = part(group, new THREE.CylinderGeometry(0.105, 0.105, 0.32, 20), material(materials, 'hotMetal'),
    [0.215, -0.005, 0.03], [0, 0, Math.PI / 2]);
  group.userData.motor = motor;

  part(group, pipeBetween([-0.19, 0.16, 0.32], [-0.19, 0.16, -0.22], 0.035, 10), material(materials, 'blackMetal'));
  part(group, pipeBetween([-0.19, 0.16, -0.22], [-0.08, 0.16, -0.34], 0.035, 10), material(materials, 'blackMetal'));
  addVentBank(group, materials, 0.18, 0.015, 0.24, 5, true);

  const blade = new THREE.Group();
  blade.name = 'ripsaw_blade';
  blade.position.set(0, 0.035, -0.29);
  group.add(blade);

  part(blade, beveledBox(0.14, 0.07, 1.08, 0.03), material(materials, 'metal'), [0, 0, -0.54]);
  part(blade, beveledBox(0.082, 0.078, 1.02, 0.018), material(materials, 'blackMetal'), [0, -0.002, -0.55]);
  part(blade, beveledBox(0.036, 0.084, 0.94, 0.009), material(materials, 'scorched'), [0, -0.003, -0.55]);

  const nose = part(blade, new THREE.CylinderGeometry(0.071, 0.071, 0.074, 18), material(materials, 'metal'),
    [0, 0, -1.075], null, [1, 1, 1]);
  nose.rotation.x = 0;

  const teeth = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 18; i++) {
      const tooth = part(
        blade,
        beveledBox(0.048, 0.052, 0.068, 0.008),
        material(materials, i % 4 === 0 ? 'hotMetal' : 'metal'),
        [side * 0.092, 0, -i * 0.058],
        [0, side * 0.25, 0]
      );
      tooth.userData.chainSide = side;
      tooth.userData.chainIndex = i;
      teeth.push(tooth);
    }
  }
  for (let i = 0; i < 7; i++) {
    const angle = -Math.PI * 0.5 + (i / 6) * Math.PI;
    const tooth = part(
      blade,
      beveledBox(0.045, 0.052, 0.064, 0.008),
      material(materials, 'metal'),
      [Math.sin(angle) * 0.09, 0, -1.075 - Math.cos(angle) * 0.07],
      [0, -angle, 0]
    );
    tooth.userData.chainNose = true;
    teeth.push(tooth);
  }
  group.userData.teeth = teeth;

  const driveWheel = part(group, new THREE.TorusGeometry(0.115, 0.026, 10, 24), material(materials, 'brass'),
    [0, 0.035, -0.285]);
  group.userData.driveWheel = driveWheel;
  part(group, beveledBox(0.13, 0.045, 0.18, 0.012), material(materials, 'emissiveRed'), [0, 0.205, -0.055]);

  addArmAndHand(group, materials, [0.035, -0.32, 0.2], [-0.35, 0, 0], false);
  addArmAndHand(group, materials, [-0.2, 0.08, -0.12], [0.05, 0, -0.42], true);
  makeMuzzle(group, materials, [0, 0.035, -1.43], 0.04);
  group.userData.swayWeight = 0.9;
  return group;
}

export class WeaponRig {
  constructor(camera, materials) {
    this.camera = camera;
    this.materials = materials;
    this.group = new THREE.Group();
    this.group.name = 'first_person_weapon_rig';
    this.group.position.set(0.37, -0.37, -0.6);
    this.group.scale.setScalar(0.74);
    this.camera.add(this.group);

    this.models = new Map();
    this.currentName = 'shotgun';
    this.current = null;
    this.pendingName = null;
    this.switchTimer = 0;
    this.switchDuration = 0.34;
    this.switchSwapped = false;
    this.visible = true;

    this.recoil = 0;
    this.recoilVelocity = 0;
    this.flashRemaining = 0;
    this.flashDuration = 0.07;
    this.moveSpeed = 0;
    this.grounded = true;
    this.bobPhase = 0;
    this.swayX = 0;
    this.swayY = 0;
    this.state = {
      firing: false,
      reloading: false,
      reloadProgress: 0,
      pump: 0,
      heat: 0,
      glory: false,
      equip: 1,
      idle: true
    };

    this.muzzleLight = new THREE.PointLight(0xffb05a, 0, RENDER_TUNING.muzzleLightDistance, 2);
    this.muzzleLight.name = 'first_person_muzzle_light';
    this.muzzleLight.castShadow = false;
    this.muzzleLight.visible = false;
    this.buildAll();
    this.select('shotgun', true);
  }

  buildAll() {
    const builders = {
      shotgun: buildShotgun,
      plasma: buildPlasma,
      rocket: buildRocket,
      chainsaw: buildChainsaw
    };
    for (const [name, builder] of Object.entries(builders)) {
      if (this.models.has(name)) continue;
      const model = builder(this.materials);
      model.visible = false;
      model.userData.basePosition = new THREE.Vector3();
      model.userData.baseRotation = new THREE.Euler();
      setShadowRecursive(model, false, false);
      this.models.set(name, model);
      this.group.add(model);
    }
    return this;
  }

  attachMuzzleLight(model) {
    this.muzzleLight.removeFromParent();
    const muzzle = model?.userData?.muzzle;
    if (muzzle) {
      muzzle.add(this.muzzleLight);
      this.muzzleLight.position.set(0, 0, -0.06);
    } else {
      this.group.add(this.muzzleLight);
      this.muzzleLight.position.set(0, 0.05, -1.2);
    }
  }

  select(name, immediate = false) {
    if (!this.models.has(name)) return false;
    if (this.currentName === name && this.current && !this.pendingName) return true;
    const tuning = WEAPON_TUNING[name];
    if (immediate || !this.current) {
      for (const model of this.models.values()) model.visible = false;
      this.currentName = name;
      this.current = this.models.get(name);
      this.current.visible = this.visible;
      this.pendingName = null;
      this.switchTimer = 0;
      this.switchSwapped = true;
      this.switchDuration = tuning?.equipTime || 0.3;
      this.state.equip = immediate ? 1 : 0;
      this.attachMuzzleLight(this.current);
      this.hideAllFlashes();
      return true;
    }

    this.pendingName = name;
    this.switchTimer = 0;
    this.switchDuration = Math.max(0.16, tuning?.equipTime || 0.34);
    this.switchSwapped = false;
    return true;
  }

  hideAllFlashes() {
    for (const model of this.models.values()) {
      const flash = model.userData.muzzle?.userData?.flash;
      if (flash) flash.visible = false;
    }
    this.muzzleLight.visible = false;
    this.muzzleLight.intensity = 0;
  }

  kick(recoil = 1) {
    this.recoil = Math.max(this.recoil, recoil);
    this.recoilVelocity += recoil * 5.5;
    this.flashDuration = this.currentName === 'plasma' ? 0.04 : this.currentName === 'rocket' ? 0.065 : 0.065;
    this.flashRemaining = this.flashDuration;
    const tuning = WEAPON_TUNING[this.currentName];
    this.muzzleLight.color.setHex(tuning?.muzzleColor || 0xffa050);
    this.muzzleLight.intensity = (tuning?.muzzleIntensity || 8) * 8;
    this.muzzleLight.visible = true;
    const flash = this.current?.userData?.muzzle?.userData?.flash;
    if (flash && this.currentName !== 'chainsaw') flash.visible = true;
  }

  setState(state) {
    if (typeof state === 'string') {
      this.state.firing = state === 'firing';
      this.state.reloading = state === 'reloading';
      this.state.glory = state === 'glory';
      this.state.idle = state === 'idle';
      return;
    }
    if (!state) return;
    Object.assign(this.state, state);
  }

  setMovement(speed, grounded) {
    this.moveSpeed = speed;
    this.grounded = grounded;
  }

  updateSwitch(dt) {
    if (!this.pendingName) {
      this.state.equip = Math.min(1, this.state.equip + dt / Math.max(0.05, this.switchDuration));
      return;
    }

    this.switchTimer += dt;
    const half = this.switchDuration * 0.42;
    if (!this.switchSwapped && this.switchTimer >= half) {
      this.switchSwapped = true;
      for (const model of this.models.values()) model.visible = false;
      this.currentName = this.pendingName;
      this.current = this.models.get(this.currentName);
      this.current.visible = this.visible;
      this.attachMuzzleLight(this.current);
      this.state.equip = 0;
    }

    if (this.switchTimer >= this.switchDuration) {
      this.pendingName = null;
      this.switchTimer = 0;
      this.state.equip = 1;
    } else if (this.switchSwapped) {
      this.state.equip = clamp((this.switchTimer - half) / Math.max(0.05, this.switchDuration - half), 0, 1);
    } else {
      this.state.equip = 1 - clamp(this.switchTimer / half, 0, 1);
    }
  }

  updateModelParts(dt, time) {
    if (!this.current) return;
    const data = this.current.userData;
    const firing = this.state.firing || this.flashRemaining > 0;

    if (data.pump) {
      const pumpAmount = clamp(this.state.pump || 0, 0, 1);
      data.pump.position.z = -0.79 + Math.sin(pumpAmount * Math.PI) * 0.22;
      data.bolt.position.z = -0.15 + Math.sin(pumpAmount * Math.PI) * 0.13;
    }
    if (data.accelerator) {
      data.accelerator.rotation.z += dt * (firing ? 16 : 2.4);
      for (let i = 0; i < data.cells.length; i++) {
        data.cells[i].rotation.z = Math.sin(time * 2 + i * Math.PI) * 0.04;
      }
      const heat = clamp(this.state.heat || 0, 0, 1);
      for (let i = 0; i < data.heatVents.length; i++) {
        const scale = 0.7 + heat * 0.55 + Math.sin(time * 17 + i) * heat * 0.08;
        data.heatVents[i].scale.set(1, scale, 1);
      }
    }
    if (data.drum && firing) data.drum.rotation.x += dt * 2.8;
    if (data.driveWheel) data.driveWheel.rotation.z -= dt * (firing || this.state.glory ? 34 : 3);
    if (data.motor) data.motor.rotation.x += dt * (firing || this.state.glory ? 45 : 4);
    if (data.teeth) {
      const speed = firing || this.state.glory ? WEAPON_TUNING.chainsaw.revSpeed : 1.2;
      for (const tooth of data.teeth) {
        if (tooth.userData.chainNose) continue;
        const index = tooth.userData.chainIndex;
        tooth.position.z = -((index * 0.058 + time * speed * 0.058) % 1.044);
      }
    }
  }

  update(dt, time, inputState = null) {
    this.updateSwitch(dt);
    this.recoilVelocity = damp(this.recoilVelocity, 0, 18, dt);
    this.recoil = Math.max(0, this.recoil - dt * (5.5 + this.recoil * 4));
    this.recoilVelocity *= Math.exp(-12 * dt);

    const lookX = clamp((inputState?.lookX || 0) * 0.00012, -0.08, 0.08);
    const lookY = clamp((inputState?.lookY || 0) * 0.00012, -0.08, 0.08);
    this.swayX = damp(this.swayX, lookX, 11, dt);
    this.swayY = damp(this.swayY, lookY, 11, dt);

    const normalizedSpeed = clamp(this.moveSpeed / PLAYER_TUNING.sprintSpeed, 0, 1);
    if (this.grounded) this.bobPhase += dt * lerp(4, PLAYER_TUNING.bobFrequency, normalizedSpeed) * Math.max(0.15, normalizedSpeed);
    const bobStrength = this.grounded ? normalizedSpeed : normalizedSpeed * 0.18;
    const bobX = Math.sin(this.bobPhase) * PLAYER_TUNING.bobAmount * bobStrength;
    const bobY = Math.abs(Math.cos(this.bobPhase)) * PLAYER_TUNING.bobAmount * bobStrength * 0.75;
    const swayWeight = this.current?.userData?.swayWeight || 1;
    const equipDrop = (1 - smoothstep(0, 1, this.state.equip)) * 0.55;
    const reload = this.state.reloading ? Math.sin(clamp(this.state.reloadProgress, 0, 1) * Math.PI) : 0;
    const glory = this.state.glory ? 1 : 0;
    const recoilDistance = this.recoil * (this.currentName === 'rocket' ? 0.18 : 0.1);

    this.group.position.set(
      0.37 + bobX - this.swayX * swayWeight,
      -0.37 - bobY - equipDrop - reload * 0.18 + this.swayY * 0.5,
      -0.6 + recoilDistance + reload * 0.08
    );
    this.group.rotation.set(
      -this.recoil * 0.075 + this.swayY + reload * 0.45 + glory * 0.08,
      -this.swayX * 0.7 + reload * -0.32,
      -bobX * 0.75 + reload * 0.3 + Math.sin(time * 31) * glory * 0.015
    );

    this.flashRemaining = Math.max(0, this.flashRemaining - dt);
    if (this.flashRemaining > 0 && this.currentName !== 'chainsaw') {
      const fraction = this.flashRemaining / this.flashDuration;
      const flash = this.current?.userData?.muzzle?.userData?.flash;
      if (flash) {
        flash.visible = true;
        flash.rotation.z = time * 43;
        flash.scale.set(
          0.35 + fraction * 0.35,
          0.35 + fraction * 0.35,
          0.75 + fraction * 1.15
        );
      }
      const tuning = WEAPON_TUNING[this.currentName];
      this.muzzleLight.intensity = (tuning?.muzzleIntensity || 8) * 8 * fraction * fraction;
      this.muzzleLight.visible = true;
    } else {
      const flash = this.current?.userData?.muzzle?.userData?.flash;
      if (flash) flash.visible = false;
      this.muzzleLight.visible = false;
      this.muzzleLight.intensity = 0;
    }

    this.group.visible = this.visible;
    if (this.current) this.current.visible = this.visible;
    this.updateModelParts(dt, time);
    this.group.updateMatrixWorld(true);
  }

  getMuzzleWorld(outPosition, outDirection) {
    const muzzle = this.current?.userData?.muzzle;
    if (muzzle) {
      muzzle.updateWorldMatrix(true, false);
      muzzle.getWorldPosition(outPosition);
      muzzle.getWorldQuaternion(_muzzleQuaternion);
      _muzzleDirection.set(0, 0, -1).applyQuaternion(_muzzleQuaternion).normalize();
      if (outDirection) outDirection.copy(_muzzleDirection);
    } else {
      this.camera.getWorldPosition(outPosition);
      if (outDirection) this.camera.getWorldDirection(outDirection);
    }
    if (outDirection && this.camera) {
      this.camera.getWorldDirection(_muzzlePosition);
      if (_muzzlePosition.lengthSq() > 0.001) outDirection.copy(_muzzlePosition).normalize();
    }
    return outPosition;
  }

  setVisible(visible) {
    this.visible = Boolean(visible);
    this.group.visible = this.visible;
    if (!this.visible) this.hideAllFlashes();
  }

  dispose() {
    this.hideAllFlashes();
    const geometries = new Set();
    this.group.traverse(object => {
      if (object.isMesh) geometries.add(object.geometry);
    });
    for (const geometry of geometries) geometry.dispose();
    this.group.removeFromParent();
    this.models.clear();
    this.current = null;
  }
}