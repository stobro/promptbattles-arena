import * as THREE from 'three';
import {
  beveledBox,
  boneSpireGeometry,
  fleshGeometry,
  setShadowRecursive
} from '../render/geometry.js';
import { ENEMY_TUNING } from '../data/tuning.js';
import { clamp, damp, lerp, TAU } from '../core/math.js';

const _color = new THREE.Color();
const _point = new THREE.Vector3();

const DEFAULTS = {
  imp: { height: 1.95, radius: 0.55, runSpeed: 6.2 },
  brute: { height: 3.25, radius: 1.05, runSpeed: 4.4 },
  skull: { height: 1.15, radius: 0.62, runSpeed: 7.5 },
  warden: { height: 10.5, radius: 2.8, runSpeed: 3.2 }
};

function libraryMaterial(materials, name, fallback = 0x443833, roughness = 0.72, metalness = 0.05) {
  const found = materials?.get?.(name) || materials?.[name];
  if (found) return found;
  return new THREE.MeshStandardMaterial({
    color: fallback,
    roughness,
    metalness
  });
}

function clonedMaterial(source, fallbackColor) {
  const material = source?.clone?.() || new THREE.MeshStandardMaterial({
    color: fallbackColor,
    roughness: 0.7,
    metalness: 0
  });
  if (!material.color) material.color = new THREE.Color(fallbackColor);
  if (!material.emissive) material.emissive = new THREE.Color(0x000000);
  material.userData.baseColor = material.color.clone();
  material.userData.baseEmissive = material.emissive.clone();
  material.userData.baseEmissiveIntensity = material.emissiveIntensity ?? 1;
  material.userData.baseRoughness = material.roughness ?? 0.7;
  return material;
}

function rebaseMaterial(material) {
  material.userData.baseColor = material.color.clone();
  material.userData.baseEmissive = material.emissive.clone();
  material.userData.baseEmissiveIntensity = material.emissiveIntensity ?? 1;
  material.userData.baseRoughness = material.roughness ?? 0.7;
}

function createPalette(materials, type) {
  const hellish = type !== 'skull';
  const palette = {
    flesh: clonedMaterial(
      libraryMaterial(materials, type === 'brute' || type === 'warden' ? 'demonHide' : 'demonFlesh', 0x64261f),
      type === 'brute' ? 0x4d2825 : 0x762a20
    ),
    secondaryFlesh: clonedMaterial(
      libraryMaterial(materials, 'flesh', 0x70241f),
      0x70241f
    ),
    armour: clonedMaterial(
      libraryMaterial(materials, 'armour', 0x353c43, 0.34, 0.82),
      type === 'warden' ? 0x332a28 : 0x394047
    ),
    metal: clonedMaterial(
      libraryMaterial(materials, 'blackMetal', 0x17191d, 0.38, 0.85),
      0x17191d
    ),
    hotMetal: clonedMaterial(
      libraryMaterial(materials, 'hotMetal', 0x65301b, 0.4, 0.75),
      0x65301b
    ),
    bone: clonedMaterial(
      libraryMaterial(materials, type === 'skull' ? 'skullBone' : 'bone', 0xc4ad83, 0.76, 0),
      type === 'skull' ? 0xc9b68e : 0xb9a27d
    ),
    wound: clonedMaterial(
      libraryMaterial(materials, 'flesh', 0x750009),
      0x750009
    ),
    eye: clonedMaterial(
      libraryMaterial(materials, type === 'skull' ? 'emissiveOrange' : 'emissiveRed', 0xff310d),
      type === 'skull' ? 0xff8a19 : 0xff2408
    ),
    core: clonedMaterial(
      libraryMaterial(materials, 'emissiveOrange', 0xff5b13),
      0xff5b13
    )
  };

  palette.eye.emissive.set(type === 'skull' ? 0xff6418 : 0xff1603);
  palette.eye.emissiveIntensity = type === 'warden' ? 9 : type === 'imp' ? 4.2 : 6;
  palette.eye.toneMapped = false;
  palette.core.emissive.set(type === 'warden' ? 0xff2404 : 0xff5a12);
  palette.core.emissiveIntensity = type === 'warden' ? 5 : type === 'imp' ? 1.8 : 3;
  palette.wound.emissive.set(0x260002);
  palette.wound.emissiveIntensity = 0.5;

  if (hellish) {
    palette.flesh.roughness = Math.max(0.62, palette.flesh.roughness ?? 0.7);
    palette.secondaryFlesh.roughness = 0.76;
  }

  if (type === 'imp') {
    palette.flesh.color.set(0x71382f);
    palette.flesh.roughness = 0.79;
    palette.flesh.metalness = 0;
    palette.flesh.envMapIntensity = 0.3;
    palette.flesh.normalScale?.set(1.4, 1.4);
    palette.secondaryFlesh.color.set(0x55241f);
    palette.secondaryFlesh.roughness = 0.82;
    palette.secondaryFlesh.metalness = 0;
    palette.secondaryFlesh.envMapIntensity = 0.24;
    palette.secondaryFlesh.normalScale?.set(1.5, 1.5);
    palette.bone.color.set(0xa99170);
    palette.bone.roughness = 0.81;
    rebaseMaterial(palette.flesh);
    rebaseMaterial(palette.secondaryFlesh);
    rebaseMaterial(palette.bone);
    rebaseMaterial(palette.eye);
    rebaseMaterial(palette.core);
  }
  return palette;
}

function mesh(parent, geometry, material, position = null, rotation = null, scale = null, name = '') {
  const object = new THREE.Mesh(geometry, material);
  if (position) object.position.fromArray(position);
  if (rotation) object.rotation.set(rotation[0] || 0, rotation[1] || 0, rotation[2] || 0);
  if (typeof scale === 'number') object.scale.setScalar(scale);
  else if (scale) object.scale.fromArray(scale);
  object.castShadow = true;
  object.receiveShadow = true;
  object.name = name;
  parent.add(object);
  return object;
}

function joint(parent, name, position = [0, 0, 0]) {
  const group = new THREE.Group();
  group.name = name;
  group.position.fromArray(position);
  parent.add(group);
  return group;
}

function capsule(radius, length, radial = 10) {
  return new THREE.CapsuleGeometry(radius, Math.max(0.01, length), 4, radial);
}

function taperedLimb(parent, length, topRadius, bottomRadius, material, name) {
  const geometry = new THREE.CylinderGeometry(topRadius, bottomRadius, length, 12, 3, false);
  const positions = geometry.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    const y = positions.getY(i);
    const bulge = 1 + Math.sin((y / length + 0.5) * Math.PI) * 0.09;
    positions.setX(i, positions.getX(i) * bulge);
    positions.setZ(i, positions.getZ(i) * bulge);
  }
  geometry.computeVertexNormals();
  return mesh(parent, geometry, material, [0, -length * 0.5, 0], null, null, name);
}

function addClaws(parent, material, size, spread = 0.09, forward = 0.18) {
  const claws = [];
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * spread;
    const claw = mesh(
      parent,
      new THREE.ConeGeometry(size * 0.26, size, 7),
      material,
      [x, -size * 0.23, forward],
      [Math.PI * 0.56, 0, (i - 1.5) * -0.08],
      null,
      'claw'
    );
    claws.push(claw);
  }
  return claws;
}

function addTeeth(parent, material, width, y, z, size, count = 7, upper = true) {
  const teeth = [];
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const tooth = mesh(
      parent,
      new THREE.ConeGeometry(size * 0.24, size * (0.75 + Math.sin(t * Math.PI) * 0.35), 6),
      material,
      [(t - 0.5) * width, y, z - Math.abs(t - 0.5) * 0.04],
      upper ? [0, 0, Math.PI] : null,
      null,
      upper ? 'upper_tooth' : 'lower_tooth'
    );
    teeth.push(tooth);
  }
  return teeth;
}

function addCurvedHorn(parent, material, side, size, position, style = 'back') {
  const horn = joint(parent, side < 0 ? 'horn_l' : 'horn_r', position);
  const segments = 4;
  let current = horn;
  for (let i = 0; i < segments; i++) {
    const length = size * (0.32 - i * 0.035);
    const segment = mesh(
      current,
      new THREE.ConeGeometry(size * (0.12 - i * 0.021), length, 8),
      material,
      [0, length * 0.5, 0],
      null,
      null,
      'horn_segment'
    );
    segment.rotation.y = i * 0.35;
    const next = joint(current, 'horn_bend', [0, length * 0.83, 0]);
    next.rotation.z = side * (style === 'forward' ? -0.16 : 0.2);
    next.rotation.x = style === 'forward' ? -0.25 : 0.18;
    current = next;
  }
  horn.rotation.z = side * (style === 'forward' ? -0.5 : -0.72);
  horn.rotation.x = style === 'forward' ? -0.5 : -0.12;
  return horn;
}

function addArmourPlate(parent, material, size, position, rotation = null, name = 'armour_plate') {
  const plate = mesh(
    parent,
    beveledBox(size[0], size[1], size[2], Math.min(size[0], size[1], size[2]) * 0.16, 2),
    material,
    position,
    rotation,
    null,
    name
  );
  const ridge = mesh(
    plate,
    beveledBox(size[0] * 0.72, size[1] * 0.1, size[2] * 0.22, 0.015),
    material,
    [0, 0, size[2] * 0.54],
    null,
    null,
    'armour_ridge'
  );
  ridge.castShadow = true;
  return plate;
}

function addSpikes(parent, material, placements, size) {
  const result = [];
  for (const placement of placements) {
    result.push(mesh(
      parent,
      boneSpireGeometry(size * (placement.scale || 1), placement.seed || 1),
      material,
      placement.position,
      placement.rotation || null,
      placement.scaleXYZ || null,
      'bone_spike'
    ));
  }
  return result;
}

function registerRigParts(rig) {
  // Heavy demons add more pieces after the base humanoid is built. Registration
  // is therefore deliberately idempotent: it can run before those additions
  // and once more when the complete rig leaves the factory.
  rig.joints = Object.create(null);
  rig.meshes.length = 0;
  rig.armourPlates.length = 0;
  rig.eyes.length = 0;
  rig.wounds.length = 0;

  rig.group.traverse(object => {
    if (object.isGroup && object.name) rig.joints[object.name] = object;
    if (object.isMesh) {
      rig.meshes.push(object);
      if (object.name.includes('armour')) rig.armourPlates.push(object);
      if (object.name.includes('eye')) rig.eyes.push(object);
      if (object.name.includes('wound')) rig.wounds.push(object);
    }
  });
}

function buildHumanoid(rig, config) {
  const { palette } = rig;
  const root = rig.motion;
  const upperLeg = config.upperLeg;
  const lowerLeg = config.lowerLeg;
  const hipY = upperLeg + lowerLeg;
  const torsoLength = config.torsoLength;
  const shoulderY = torsoLength * 0.66;
  const organic = Boolean(config.organic);

  const pelvis = joint(root, 'pelvis', [0, hipY, 0]);
  mesh(
    pelvis,
    capsule(config.pelvisRadius, config.pelvisRadius * 0.65, 12),
    palette.flesh,
    [0, 0, 0],
    [0, 0, Math.PI / 2],
    [1, 1, 0.82],
    'pelvis_flesh'
  );

  const torso = joint(pelvis, 'torso', [0, config.pelvisRadius * 0.3, 0]);
  const torsoMesh = mesh(
    torso,
    capsule(config.torsoRadius, torsoLength * 0.62, 14),
    palette.flesh,
    [0, torsoLength * 0.48, 0],
    null,
    [config.torsoWidth, 1, config.torsoDepth],
    'torso_flesh'
  );
  rig.parts.torso = torsoMesh;

  mesh(
    torso,
    fleshGeometry(config.torsoRadius * 0.8, config.seed + 30),
    palette.secondaryFlesh,
    [0, torsoLength * 0.3, config.torsoRadius * 0.52],
    null,
    [config.torsoWidth * 0.85, torsoLength * 0.8, 0.45],
    'abdominal_growth'
  );

  if (!organic) {
    const chestPlate = addArmourPlate(
      torso,
      palette.armour,
      [config.torsoRadius * config.torsoWidth * 1.75, torsoLength * 0.55, config.torsoRadius * 0.35],
      [0, torsoLength * 0.63, config.torsoRadius * config.torsoDepth * 0.73],
      [-0.08, 0, 0],
      'chest_armour'
    );
    rig.parts.chestPlate = chestPlate;

    for (const side of [-1, 1]) {
      addArmourPlate(
        torso,
        palette.metal,
        [config.torsoRadius * 0.42, torsoLength * 0.62, config.torsoRadius * 0.3],
        [side * config.torsoRadius * config.torsoWidth * 0.78, torsoLength * 0.47, 0],
        [0, 0, side * -0.14],
        'side_armour'
      );
    }
  } else {
    for (let row = 0; row < 5; row++) {
      for (const side of [-1, 1]) {
        const rib = mesh(
          torso,
          capsule(config.torsoRadius * (0.095 - row * 0.006), config.torsoRadius * (0.58 - row * 0.045), 8),
          row % 2 ? palette.flesh : palette.secondaryFlesh,
          [
            side * config.torsoRadius * (0.28 + row * 0.055),
            torsoLength * (0.34 + row * 0.105),
            config.torsoRadius * config.torsoDepth * 0.72
          ],
          [0.12, side * 0.12, side * (0.82 + row * 0.055)],
          null,
          'organic_rib'
        );
        rib.castShadow = true;
      }
    }
    mesh(
      torso,
      fleshGeometry(config.torsoRadius * 0.22, config.seed + 81),
      palette.secondaryFlesh,
      [0, torsoLength * 0.64, config.torsoRadius * config.torsoDepth * 0.76],
      null,
      [0.72, 1.85, 0.36],
      'sternum_growth'
    );
  }

  const head = joint(torso, 'head', [0, torsoLength * 1.02, config.torsoRadius * 0.08]);
  const skull = mesh(
    head,
    new THREE.SphereGeometry(config.headRadius, 16, 12),
    palette.flesh,
    [0, config.headRadius * 0.38, 0],
    null,
    [0.88, 1.02, 0.9],
    'head_flesh'
  );
  rig.parts.head = skull;

  mesh(
    head,
    beveledBox(config.headRadius * 1.45, config.headRadius * 0.48, config.headRadius * 0.9, config.headRadius * 0.12),
    palette.flesh,
    [0, config.headRadius * 0.18, config.headRadius * 0.58],
    [0.08, 0, 0],
    null,
    'muzzle'
  );

  const jaw = joint(head, 'jaw', [0, config.headRadius * 0.05, config.headRadius * 0.38]);
  mesh(
    jaw,
    beveledBox(config.headRadius * 1.25, config.headRadius * 0.34, config.headRadius * 0.85, config.headRadius * 0.1),
    palette.secondaryFlesh,
    [0, -config.headRadius * 0.16, config.headRadius * 0.32],
    null,
    null,
    'jaw_flesh'
  );
  addTeeth(head, palette.bone, config.headRadius * 1.1, config.headRadius * 0.03, config.headRadius * 0.98, config.headRadius * 0.34, config.teeth, true);
  addTeeth(jaw, palette.bone, config.headRadius * 1.02, 0, config.headRadius * 0.66, config.headRadius * 0.29, config.teeth - 1, false);

  for (const side of [-1, 1]) {
    mesh(
      head,
      new THREE.SphereGeometry(config.headRadius * 0.2, 10, 8),
      palette.secondaryFlesh,
      [side * config.headRadius * 0.39, config.headRadius * 0.59, config.headRadius * 0.73],
      null,
      [1.3, 0.72, 0.5],
      'eye_socket'
    );
    mesh(
      head,
      new THREE.SphereGeometry(config.headRadius * 0.105, 10, 8),
      palette.eye,
      [side * config.headRadius * 0.39, config.headRadius * 0.59, config.headRadius * 0.84],
      null,
      [1.2, 0.72, 0.45],
      'glowing_eye'
    );
    addCurvedHorn(
      head,
      palette.bone,
      side,
      config.hornSize,
      [side * config.headRadius * 0.62, config.headRadius * 0.98, -config.headRadius * 0.05],
      config.hornStyle
    );
  }

  const arms = {};
  for (const side of [-1, 1]) {
    const label = side < 0 ? 'l' : 'r';
    const shoulder = joint(
      torso,
      `shoulder_${label}`,
      [side * config.torsoRadius * config.torsoWidth * 1.08, shoulderY, 0]
    );
    shoulder.rotation.z = side * config.armSplay;
    mesh(
      shoulder,
      new THREE.SphereGeometry(config.armRadius * 1.35, 12, 9),
      palette.flesh,
      null,
      null,
      null,
      'shoulder_muscle'
    );
    if (!organic) {
      addArmourPlate(
        shoulder,
        palette.armour,
        [config.armRadius * 2.8, config.armRadius * 1.45, config.armRadius * 2.35],
        [side * config.armRadius * 0.22, config.armRadius * 0.25, 0],
        [0, 0, side * -0.2],
        'shoulder_armour'
      );
    }
    taperedLimb(shoulder, config.upperArm, config.armRadius, config.armRadius * 0.76, palette.flesh, 'upper_arm');

    const elbow = joint(shoulder, `elbow_${label}`, [0, -config.upperArm, 0]);
    mesh(elbow, new THREE.SphereGeometry(config.armRadius * 0.8, 10, 8), palette.secondaryFlesh);
    taperedLimb(elbow, config.lowerArm, config.armRadius * 0.78, config.armRadius * 0.58, palette.flesh, 'forearm');
    if (!organic) {
      addArmourPlate(
        elbow,
        palette.metal,
        [config.armRadius * 1.55, config.lowerArm * 0.58, config.armRadius * 1.35],
        [0, -config.lowerArm * 0.42, config.armRadius * 0.3],
        null,
        'forearm_armour'
      );
    }

    const hand = joint(elbow, `hand_${label}`, [0, -config.lowerArm, 0]);
    mesh(
      hand,
      capsule(config.armRadius * 0.68, config.armRadius * 0.4, 9),
      palette.secondaryFlesh,
      [0, -config.armRadius * 0.25, config.armRadius * 0.15],
      [0.2, 0, 0],
      null,
      'hand'
    );
    addClaws(hand, palette.bone, config.clawSize, config.armRadius * 0.36, config.armRadius * 0.95);
    arms[label] = { shoulder, elbow, hand };
  }

  const legs = {};
  for (const side of [-1, 1]) {
    const label = side < 0 ? 'l' : 'r';
    const hip = joint(root, `hip_${label}`, [side * config.hipWidth, hipY, 0]);
    taperedLimb(hip, upperLeg, config.legRadius, config.legRadius * 0.74, palette.flesh, 'thigh');
    const knee = joint(hip, `knee_${label}`, [0, -upperLeg, 0]);
    mesh(knee, new THREE.SphereGeometry(config.legRadius * 0.78, 10, 8), palette.secondaryFlesh);
    if (!organic) {
      addArmourPlate(
        knee,
        palette.armour,
        [config.legRadius * 1.65, config.legRadius * 1.25, config.legRadius * 0.75],
        [0, 0, config.legRadius * 0.7],
        [0.2, 0, 0],
        'knee_armour'
      );
    }
    taperedLimb(knee, lowerLeg, config.legRadius * 0.72, config.legRadius * 0.46, palette.flesh, 'shin');
    const foot = joint(knee, `foot_${label}`, [0, -lowerLeg, 0]);
    mesh(
      foot,
      beveledBox(config.legRadius * 1.45, config.legRadius * 0.7, config.legRadius * 2.25, config.legRadius * 0.18),
      palette.secondaryFlesh,
      [0, -config.legRadius * 0.24, config.legRadius * 0.48],
      null,
      null,
      'foot'
    );
    for (const toeSide of [-1, 1]) {
      mesh(
        foot,
        new THREE.ConeGeometry(config.legRadius * 0.22, config.legRadius * 0.85, 7),
        palette.bone,
        [toeSide * config.legRadius * 0.37, -config.legRadius * 0.35, config.legRadius * 1.55],
        [Math.PI / 2, 0, 0],
        null,
        'hoof_claw'
      );
    }
    legs[label] = { hip, knee, foot };
  }

  const backSpikes = [];
  const spikeCount = config.backSpikes;
  for (let i = 0; i < spikeCount; i++) {
    backSpikes.push({
      position: [0, torsoLength * (0.25 + i * 0.62 / Math.max(1, spikeCount - 1)), -config.torsoRadius * config.torsoDepth * 0.82],
      rotation: [-0.75, 0, 0],
      scale: 0.7 + i * 0.12,
      seed: config.seed + i * 11
    });
  }
  addSpikes(torso, palette.bone, backSpikes, config.spikeSize);

  for (let i = 0; i < 5; i++) {
    const wound = mesh(
      torso,
      fleshGeometry(config.torsoRadius * 0.18, config.seed + 400 + i),
      palette.wound,
      [
        Math.sin(i * 2.1) * config.torsoRadius * 0.75,
        torsoLength * (0.25 + i * 0.12),
        config.torsoRadius * config.torsoDepth * 0.88
      ],
      null,
      [1.4, 0.65, 0.25],
      'wound_visible'
    );
    wound.visible = false;
  }

  const core = mesh(
    torso,
    new THREE.IcosahedronGeometry(config.torsoRadius * (organic ? 0.17 : 0.25), 1),
    palette.core,
    [0, torsoLength * 0.57, config.torsoRadius * config.torsoDepth * (organic ? 0.82 : 0.96)],
    null,
    [1, 1.3, 0.45],
    'infernal_core'
  );
  core.visible = config.glowingCore !== false;
  rig.parts.core = core;
  rig.parts.arms = arms;
  rig.parts.legs = legs;
  rig.parts.pelvis = pelvis;
  rig.parts.jaw = jaw;

  // Brute and Warden detailing below relies on these joints existing now,
  // rather than only after EnemyFactory.create() finishes.
  registerRigParts(rig);
}

function buildImp(rig) {
  buildHumanoid(rig, {
    organic: true,
    glowingCore: false,
    scale: 1,
    seed: 101,
    upperLeg: 0.67,
    lowerLeg: 0.65,
    torsoLength: 0.79,
    torsoRadius: 0.29,
    torsoWidth: 1.18,
    torsoDepth: 0.76,
    pelvisRadius: 0.27,
    headRadius: 0.29,
    hornSize: 0.43,
    hornStyle: 'back',
    teeth: 7,
    upperArm: 0.56,
    lowerArm: 0.55,
    armRadius: 0.13,
    armSplay: 0.13,
    clawSize: 0.22,
    hipWidth: 0.22,
    legRadius: 0.16,
    backSpikes: 3,
    spikeSize: 0.19
  });
  rig.motion.scale.setScalar(1.04);
  rig.height = DEFAULTS.imp.height;
  rig.radius = DEFAULTS.imp.radius;
}

function buildBrute(rig) {
  buildHumanoid(rig, {
    scale: 1.5,
    seed: 202,
    upperLeg: 0.93,
    lowerLeg: 0.86,
    torsoLength: 1.05,
    torsoRadius: 0.46,
    torsoWidth: 1.38,
    torsoDepth: 0.9,
    pelvisRadius: 0.4,
    headRadius: 0.37,
    hornSize: 0.82,
    hornStyle: 'forward',
    teeth: 9,
    upperArm: 0.83,
    lowerArm: 0.83,
    armRadius: 0.25,
    armSplay: 0.26,
    clawSize: 0.37,
    hipWidth: 0.38,
    legRadius: 0.28,
    backSpikes: 5,
    spikeSize: 0.52
  });

  const torso = rig.joints.torso;
  for (const side of [-1, 1]) {
    addArmourPlate(
      torso,
      rig.palette.armour,
      [0.72, 0.85, 0.25],
      [side * 0.49, 0.61, 0.48],
      [0, side * 0.15, side * -0.12],
      'heavy_chest_armour'
    );
    const shoulder = rig.joints[`shoulder_${side < 0 ? 'l' : 'r'}`];
    addSpikes(shoulder, rig.palette.bone, [{
      position: [side * 0.19, 0.3, -0.04],
      rotation: [0, 0, side * -0.42],
      seed: 260 + side
    }], 0.55);
  }
  rig.motion.scale.setScalar(1.13);
  rig.height = DEFAULTS.brute.height;
  rig.radius = DEFAULTS.brute.radius;
}

function buildSkull(rig) {
  const root = rig.motion;
  const cranium = mesh(
    root,
    new THREE.SphereGeometry(0.52, 20, 14),
    rig.palette.bone,
    [0, 0.12, 0],
    null,
    [0.9, 1, 0.86],
    'skull_cranium'
  );
  rig.parts.head = cranium;

  mesh(
    root,
    beveledBox(0.68, 0.3, 0.48, 0.09),
    rig.palette.bone,
    [0, -0.13, 0.34],
    null,
    null,
    'skull_face'
  );

  const jaw = joint(root, 'jaw', [0, -0.21, 0.11]);
  mesh(
    jaw,
    beveledBox(0.58, 0.22, 0.5, 0.065),
    rig.palette.bone,
    [0, -0.14, 0.23],
    null,
    null,
    'skull_jaw'
  );
  addTeeth(root, rig.palette.bone, 0.55, -0.23, 0.59, 0.17, 7, true);
  addTeeth(jaw, rig.palette.bone, 0.48, -0.03, 0.47, 0.14, 6, false);
  rig.parts.jaw = jaw;

  for (const side of [-1, 1]) {
    mesh(
      root,
      new THREE.SphereGeometry(0.18, 12, 8),
      rig.palette.metal,
      [side * 0.22, 0.12, 0.42],
      null,
      [1.05, 1.2, 0.42],
      'skull_eye_socket'
    );
    mesh(
      root,
      new THREE.SphereGeometry(0.105, 10, 8),
      rig.palette.eye,
      [side * 0.22, 0.12, 0.5],
      null,
      [1, 1, 0.5],
      'glowing_eye'
    );
    addCurvedHorn(root, rig.palette.bone, side, 0.55, [side * 0.39, 0.46, -0.08], 'back');
  }

  const flames = joint(root, 'flame_crown', [0, 0.35, -0.1]);
  const flameMeshes = [];
  for (let i = 0; i < 9; i++) {
    const angle = (i / 9) * TAU;
    const flame = mesh(
      flames,
      new THREE.ConeGeometry(0.085 + (i % 3) * 0.02, 0.55 + (i % 4) * 0.12, 7),
      i % 3 === 0 ? rig.palette.eye : rig.palette.core,
      [Math.cos(angle) * 0.36, 0.25 + (i % 2) * 0.1, Math.sin(angle) * 0.29 - 0.08],
      [Math.sin(angle) * 0.25, 0, -Math.cos(angle) * 0.25],
      null,
      'skull_flame'
    );
    flame.castShadow = false;
    flameMeshes.push(flame);
  }
  rig.parts.flames = flameMeshes;

  const vertebrae = joint(root, 'vertebrae', [0, -0.36, -0.27]);
  for (let i = 0; i < 5; i++) {
    mesh(
      vertebrae,
      new THREE.OctahedronGeometry(0.11 - i * 0.012, 0),
      rig.palette.bone,
      [0, -i * 0.11, -i * 0.08],
      [i * 0.3, i * 0.2, 0]
    );
  }
  rig.height = DEFAULTS.skull.height;
  rig.radius = DEFAULTS.skull.radius;
}

function buildWarden(rig) {
  buildHumanoid(rig, {
    scale: 3,
    seed: 303,
    upperLeg: 2.15,
    lowerLeg: 2.05,
    torsoLength: 2.45,
    torsoRadius: 0.92,
    torsoWidth: 1.55,
    torsoDepth: 1.02,
    pelvisRadius: 0.83,
    headRadius: 0.78,
    hornSize: 2.05,
    hornStyle: 'back',
    teeth: 11,
    upperArm: 1.95,
    lowerArm: 1.9,
    armRadius: 0.52,
    armSplay: 0.3,
    clawSize: 0.85,
    hipWidth: 0.82,
    legRadius: 0.61,
    backSpikes: 7,
    spikeSize: 1.25
  });

  const torso = rig.joints.torso;
  const head = rig.joints.head;
  for (const side of [-1, 1]) {
    addArmourPlate(
      torso,
      rig.palette.armour,
      [1.25, 1.75, 0.42],
      [side * 0.88, 1.45, 0.98],
      [0, side * 0.17, side * -0.12],
      'warden_chest_armour'
    );
    addCurvedHorn(
      head,
      rig.palette.bone,
      side,
      1.45,
      [side * 0.55, 0.25, 0.4],
      'forward'
    );
    const shoulder = rig.joints[`shoulder_${side < 0 ? 'l' : 'r'}`];
    addArmourPlate(
      shoulder,
      rig.palette.hotMetal,
      [1.55, 0.7, 1.35],
      [side * 0.2, 0.45, -0.05],
      [0, 0, side * -0.2],
      'warden_pauldron'
    );
    addSpikes(shoulder, rig.palette.bone, [
      { position: [side * 0.45, 0.55, -0.2], rotation: [0, 0, side * -0.5], seed: 350 + side },
      { position: [side * 0.2, 0.68, -0.55], rotation: [-0.4, 0, side * -0.25], seed: 360 + side }
    ], 1.15);
  }

  const coreCage = joint(torso, 'warden_core_cage', [0, 1.35, 1.02]);
  const core = mesh(
    coreCage,
    new THREE.IcosahedronGeometry(0.48, 2),
    rig.palette.core,
    null,
    null,
    [1, 1.25, 0.55],
    'warden_exposed_core'
  );
  core.castShadow = false;
  rig.parts.core = core;
  rig.parts.coreCage = coreCage;
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * TAU;
    mesh(
      coreCage,
      beveledBox(0.11, 1.25, 0.11, 0.025),
      rig.palette.metal,
      [Math.cos(angle) * 0.54, Math.sin(angle) * 0.6, 0.18],
      [0, 0, -angle],
      null,
      'core_cage_bar'
    );
  }

  const chains = joint(torso, 'warden_chains', [0, 1.6, -0.8]);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 10; i++) {
      mesh(
        chains,
        new THREE.TorusGeometry(0.16, 0.042, 6, 12),
        rig.palette.metal,
        [side * (0.5 + i * 0.075), -i * 0.24, -i * 0.035],
        [i % 2 ? Math.PI / 2 : 0, side * 0.25, side * 0.25],
        null,
        'warden_chain_link'
      );
    }
  }

  rig.height = DEFAULTS.warden.height;
  rig.radius = DEFAULTS.warden.radius;
  rig.parts.coreVulnerable = false;
}

function dampRotation(object, x, y, z, dt, lambda = 14) {
  if (!object) return;
  object.rotation.x = damp(object.rotation.x, x, lambda, dt);
  object.rotation.y = damp(object.rotation.y, y, lambda, dt);
  object.rotation.z = damp(object.rotation.z, z, lambda, dt);
}

function stateName(state) {
  if (typeof state === 'string') return state;
  return state?.state || state?.stateName || 'idle';
}

export class DemonRig {
  constructor(type, materials) {
    this.type = type;
    this.group = new THREE.Group();
    this.group.name = `demon_rig_${type}`;
    this.root = this.group;
    this.object = this.group;
    this.motion = new THREE.Group();
    this.motion.name = 'motion_root';
    this.group.add(this.motion);
    this.palette = createPalette(materials, type);
    this.joints = Object.create(null);
    this.parts = {};
    this.meshes = [];
    this.armourPlates = [];
    this.eyes = [];
    this.wounds = [];
    this.dismembered = new Set();
    this.damageRatio = 1;
    this.disposed = false;
    this.height = DEFAULTS[type]?.height || 2;
    this.radius = DEFAULTS[type]?.radius || 0.6;
    this.locomotionPhase = 0;
    this.lastPoseTime = 0;
    this.group.userData.rig = this;
  }
}

export class EnemyFactory {
  constructor(materials) {
    this.materials = materials;
    this.rigs = new Set();
  }

  create(type) {
    const canonical = type === 'boss' ? 'warden' : type;
    const rig = new DemonRig(canonical, this.materials);
    if (canonical === 'brute') buildBrute(rig);
    else if (canonical === 'skull') buildSkull(rig);
    else if (canonical === 'warden') buildWarden(rig);
    else buildImp(rig);

    registerRigParts(rig);
    setShadowRecursive(rig.group, true, true);
    for (const eye of rig.eyes) {
      eye.castShadow = false;
      eye.receiveShadow = false;
    }
    if (rig.parts.core) {
      rig.parts.core.castShadow = false;
      rig.parts.core.receiveShadow = false;
    }
    this.rigs.add(rig);
    return rig;
  }

  createWarden() {
    return this.create('warden');
  }

  pose(rig, state = {}, time = 0, dt = 1 / 60) {
    if (!rig || rig.disposed) return;
    const data = typeof state === 'object' && state !== null ? state : { state };
    const mode = stateName(data);
    const speed = data.speed ?? data.moveSpeed ?? data.horizontalSpeed ?? 0;
    const tuning = ENEMY_TUNING[rig.type] || {};
    const runSpeed = data.runSpeed || tuning.chargeSpeed || tuning.speed || DEFAULTS[rig.type]?.runSpeed || 6;
    const movement = clamp(speed / Math.max(1, runSpeed), 0, 1.4);
    const deathProgress = clamp(data.deathProgress ?? (data.dead || mode === 'dead' ? 1 : 0), 0, 1);
    const stagger = clamp(data.stagger ?? (mode === 'stagger' ? 1 : 0), 0, 1);
    const attack = clamp(data.attackPhase ?? (mode === 'attack' ? 0.5 : 0), 0, 1);
    const charge = clamp(data.charge ?? (mode === 'charge' ? 1 : 0), 0, 1);
    const climbing = Boolean(data.climbing || mode === 'climb');
    const spawn = clamp(data.spawnProgress ?? 1, 0, 1);

    rig.locomotionPhase += dt * (2.2 + speed * (rig.type === 'brute' || rig.type === 'warden' ? 1.1 : 1.75));
    const phase = data.locomotionPhase ?? rig.locomotionPhase;
    const stride = Math.sin(phase);
    const opposite = Math.sin(phase + Math.PI);
    const bob = Math.abs(Math.cos(phase)) * movement;

    rig.motion.position.y = damp(
      rig.motion.position.y,
      deathProgress > 0 ? -deathProgress * (rig.type === 'skull' ? 0.15 : 0.22) : bob * 0.045 - (1 - spawn) * 0.25,
      15,
      dt
    );
    rig.motion.rotation.x = damp(
      rig.motion.rotation.x,
      deathProgress * (rig.type === 'skull' ? 0.5 : -1.25) + charge * 0.19,
      8,
      dt
    );
    rig.motion.rotation.z = damp(
      rig.motion.rotation.z,
      deathProgress * (data.deathSide || 1) * 1.18 + stagger * Math.sin(time * 21) * 0.1,
      8,
      dt
    );
    const appearScale = 0.25 + spawn * 0.75;
    if (spawn < 1) rig.motion.scale.setScalar(appearScale);
    else if (rig.type === 'imp') rig.motion.scale.setScalar(1.04);
    else if (rig.type === 'brute') rig.motion.scale.setScalar(1.13);
    else rig.motion.scale.setScalar(1);

    if (rig.type === 'skull') {
      rig.motion.position.y += Math.sin(time * 3.1 + phase * 0.1) * 0.004;
      dampRotation(rig.joints.jaw, (mode === 'attack' || mode === 'lunge' ? 0.6 : 0.12) + Math.sin(time * 5) * 0.05, 0, 0, dt, 18);
      dampRotation(rig.motion, rig.motion.rotation.x, Math.sin(time * 1.7) * 0.08, Math.sin(time * 2.3) * 0.06, dt, 5);
      const flames = rig.parts.flames || [];
      for (let i = 0; i < flames.length; i++) {
        const flame = flames[i];
        const flicker = 0.82 + Math.sin(time * 19 + i * 2.7) * 0.18 + Math.sin(time * 31 + i) * 0.08;
        flame.scale.set(flicker, 0.8 + flicker * 0.45 + charge * 0.5, flicker);
        flame.rotation.y += dt * (i % 2 ? 2 : -2);
      }
      return;
    }

    const leftHip = rig.joints.hip_l;
    const rightHip = rig.joints.hip_r;
    const leftKnee = rig.joints.knee_l;
    const rightKnee = rig.joints.knee_r;
    const leftShoulder = rig.joints.shoulder_l;
    const rightShoulder = rig.joints.shoulder_r;
    const leftElbow = rig.joints.elbow_l;
    const rightElbow = rig.joints.elbow_r;
    const torso = rig.joints.torso;
    const head = rig.joints.head;
    const jaw = rig.joints.jaw;

    if (climbing) {
      dampRotation(leftHip, stride * 0.8 - 0.4, 0, -0.22, dt);
      dampRotation(rightHip, opposite * 0.8 - 0.4, 0, 0.22, dt);
      dampRotation(leftKnee, 0.85 + opposite * 0.35, 0, 0, dt);
      dampRotation(rightKnee, 0.85 + stride * 0.35, 0, 0, dt);
      dampRotation(leftShoulder, opposite * 0.85 - 1.4, 0, -0.32, dt);
      dampRotation(rightShoulder, stride * 0.85 - 1.4, 0, 0.32, dt);
      dampRotation(leftElbow, -0.65, 0, 0, dt);
      dampRotation(rightElbow, -0.65, 0, 0, dt);
      dampRotation(torso, 0.28, 0, stride * 0.08, dt);
    } else {
      const legSwing = rig.type === 'warden' ? 0.45 : 0.78;
      dampRotation(leftHip, stride * movement * legSwing - charge * 0.35, 0, -0.035, dt);
      dampRotation(rightHip, opposite * movement * legSwing - charge * 0.35, 0, 0.035, dt);
      dampRotation(leftKnee, Math.max(0, -stride) * movement * 0.95 + charge * 0.55, 0, 0, dt);
      dampRotation(rightKnee, Math.max(0, -opposite) * movement * 0.95 + charge * 0.55, 0, 0, dt);

      let leftArmX = opposite * movement * 0.62;
      let rightArmX = stride * movement * 0.62;
      let armY = 0;
      if (mode === 'attack' || attack > 0) {
        const swing = Math.sin(attack * Math.PI);
        leftArmX = -1.25 + swing * 1.8;
        rightArmX = -1.25 + swing * 1.8;
        armY = swing * 0.2;
      }
      if (charge > 0) {
        leftArmX = 0.65;
        rightArmX = 0.65;
      }
      dampRotation(leftShoulder, leftArmX, armY, -0.18 - charge * 0.22, dt);
      dampRotation(rightShoulder, rightArmX, -armY, 0.18 + charge * 0.22, dt);
      dampRotation(leftElbow, -0.35 - attack * 0.5 - charge * 0.6, 0, 0, dt);
      dampRotation(rightElbow, -0.35 - attack * 0.5 - charge * 0.6, 0, 0, dt);
      dampRotation(torso, movement * 0.08 + charge * 0.22, stride * movement * 0.06, stagger * 0.13, dt);
    }

    const lookYaw = clamp(data.lookYaw || 0, -0.8, 0.8);
    const lookPitch = clamp(data.lookPitch || 0, -0.45, 0.45);
    dampRotation(head, lookPitch - charge * 0.18, lookYaw, stagger * Math.sin(time * 17) * 0.12, dt, 10);
    dampRotation(jaw, attack * 0.55 + charge * 0.28 + Math.max(0, Math.sin(time * 2.4)) * 0.04, 0, 0, dt, 16);

    if (rig.parts.core) {
      const pulse = 0.92 + Math.sin(time * (rig.type === 'warden' ? 4 : 7)) * 0.09 + attack * 0.18;
      rig.parts.core.scale.set(pulse, pulse * 1.2, pulse * 0.5);
      rig.parts.core.rotation.y += dt * 1.8;
    }
  }

  setDamageState(rig, ratio) {
    if (!rig || rig.disposed) return;
    const healthRatio = clamp(ratio, 0, 1);
    rig.damageRatio = healthRatio;
    const damage = 1 - healthRatio;

    for (const material of [rig.palette.flesh, rig.palette.secondaryFlesh]) {
      material.color.copy(material.userData.baseColor).lerp(_color.set(0x160b0a), damage * 0.68);
      material.emissive.copy(material.userData.baseEmissive).lerp(_color.set(0x390004), damage * 0.5);
      material.emissiveIntensity = (material.userData.baseEmissiveIntensity || 1) + damage * 0.25;
    }
    rig.palette.armour.color.copy(rig.palette.armour.userData.baseColor).lerp(_color.set(0x160c09), damage * 0.72);
    rig.palette.armour.roughness = lerp(rig.palette.armour.userData.baseRoughness, 0.9, damage);
    const eyeBase = rig.type === 'warden' ? 9 : rig.type === 'imp' ? 4.2 : 6;
    rig.palette.eye.emissiveIntensity = eyeBase * (0.25 + healthRatio * 0.75);

    for (let i = 0; i < rig.wounds.length; i++) {
      rig.wounds[i].visible = healthRatio < 0.82 - i * 0.12;
    }
    for (let i = 0; i < rig.armourPlates.length; i++) {
      const plate = rig.armourPlates[i];
      if (healthRatio < 0.38 && i % 4 === 1) plate.visible = false;
      else if (!rig.dismembered.has(plate)) plate.visible = true;
      if (healthRatio < 0.65 && i % 3 === 0) plate.rotation.z += 0.025;
    }
    if (rig.parts.core) {
      const coreAllowed = rig.type !== 'imp';
      rig.parts.core.visible = coreAllowed && (healthRatio > 0 || rig.type === 'warden');
      const coreBase = rig.type === 'warden' ? 5 : rig.type === 'imp' ? 1.8 : 3;
      rig.palette.core.emissiveIntensity = coreBase * (0.55 + healthRatio * 0.45);
    }
  }

  dismember(rig, point = null, power = 1) {
    if (!rig || rig.disposed) return;
    if (point?.isVector3) _point.copy(point);
    else if (Array.isArray(point)) _point.fromArray(point);
    else _point.set(0, 0, 0);

    const candidates = rig.type === 'skull'
      ? ['jaw']
      : power > 1.4
        ? ['hand_l', 'hand_r', 'head']
        : ['hand_l', 'hand_r'];
    let selected = null;
    for (const name of candidates) {
      const object = rig.joints[name] || rig.parts[name];
      if (object && object.visible && !rig.dismembered.has(object)) {
        selected = object;
        break;
      }
    }
    if (!selected && rig.type !== 'skull') selected = rig.joints.hand_l || rig.joints.jaw;
    if (!selected) return;

    rig.dismembered.add(selected);
    selected.visible = false;
    const parent = selected.parent;
    if (parent) {
      const stump = mesh(
        parent,
        fleshGeometry(rig.type === 'warden' ? 0.28 : 0.11, 700 + rig.dismembered.size),
        rig.palette.wound,
        selected.position.toArray(),
        null,
        [1.3, 0.6, 1.1],
        'wound_dismembered'
      );
      stump.castShadow = false;
      rig.wounds.push(stump);
    }
    if (selected === rig.joints.head) {
      for (const eye of rig.eyes) eye.visible = false;
    }
  }

  disposeRig(rig) {
    if (!rig || rig.disposed) return;
    rig.disposed = true;
    this.rigs.delete(rig);
    rig.group.removeFromParent();
    const geometries = new Set();
    rig.group.traverse(object => {
      if (object.isMesh && object.geometry) geometries.add(object.geometry);
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of Object.values(rig.palette)) material.dispose();
    rig.group.userData.rig = null;
    rig.meshes.length = 0;
    rig.armourPlates.length = 0;
    rig.eyes.length = 0;
    rig.wounds.length = 0;
  }

  dispose() {
    for (const rig of Array.from(this.rigs)) this.disposeRig(rig);
    this.rigs.clear();
  }
}