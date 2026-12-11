import * as THREE from 'three';
import {
  beveledBox,
  boneSpireGeometry,
  fleshGeometry,
  pipeBetween,
  setShadowRecursive
} from '../render/geometry.js';
import { clamp } from '../core/math.js';

const IMP_SCALE = 0.99;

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

function joint(parent, name, position) {
  const group = new THREE.Group();
  group.name = name;
  group.position.fromArray(position);
  parent.add(group);
  return group;
}

function rebase(material) {
  if (!material) return;
  material.userData.baseColor = material.color.clone();
  material.userData.baseEmissive = material.emissive.clone();
  material.userData.baseEmissiveIntensity = material.emissiveIntensity ?? 1;
  material.userData.baseRoughness = material.roughness ?? 0.7;
}

function prepareImpSurface(rig) {
  const { flesh, secondaryFlesh, bone, eye } = rig.palette;

  flesh.color.set(0x795c4e);
  flesh.roughness = 0.84;
  flesh.metalness = 0;
  flesh.envMapIntensity = 0.22;
  flesh.emissive.set(0x080201);
  flesh.emissiveIntensity = 0.06;
  flesh.normalScale?.set(1.25, 1.25);

  secondaryFlesh.color.set(0x4e3b34);
  secondaryFlesh.roughness = 0.89;
  secondaryFlesh.metalness = 0;
  secondaryFlesh.envMapIntensity = 0.18;
  secondaryFlesh.normalScale?.set(1.3, 1.3);

  bone.color.set(0xa89475);
  bone.roughness = 0.82;
  bone.envMapIntensity = 0.22;
  eye.emissiveIntensity = 2.35;
  eye.toneMapped = true;
  for (const material of [flesh, secondaryFlesh, bone, eye]) rebase(material);

  rig.group.traverse(object => {
    if (!object.isMesh) return;
    if (object.name === 'head_flesh') object.scale.set(0.82, 1.08, 0.96);
    else if (object.name === 'muzzle') object.scale.set(0.9, 0.84, 0.92);
    else if (object.name === 'jaw_flesh') object.scale.set(0.92, 0.88, 0.94);
    else if (object.name === 'glowing_eye') object.scale.multiplyScalar(0.72);
    else if (object.name === 'eye_socket') object.scale.multiplyScalar(0.88);
  });
}

function prepareHeavySurface(rig) {
  const { flesh, secondaryFlesh, armour, bone, eye, core } = rig.palette;
  if (rig.type === 'skull') {
    bone.color.set(0x95856b);
    bone.roughness = 0.72;
    bone.metalness = 0.03;
    bone.envMapIntensity = 0.28;
    eye.emissive.set(0xff5a12);
    eye.emissiveIntensity = 2.4;
    eye.toneMapped = true;
    core.emissive.set(0xff3a08);
    core.emissiveIntensity = 2.2;
    core.toneMapped = true;
    core.transparent = true;
    core.opacity = 0.82;
    core.depthWrite = false;

    rig.group.traverse(object => {
      if (!object.isMesh) return;
      if (object.name === 'glowing_eye') object.scale.multiplyScalar(0.64);
      else if (object.name === 'skull_eye_socket') object.scale.multiplyScalar(0.86);
      else if (object.name === 'skull_flame') {
        object.scale.multiply(new THREE.Vector3(0.52, 0.72, 0.52));
        object.castShadow = false;
      } else if (object.name.includes('upper_tooth') || object.name.includes('lower_tooth')) {
        object.scale.multiplyScalar(0.72);
      }
    });
    for (const material of [bone, eye, core]) rebase(material);
    return;
  }

  const warden = rig.type === 'warden';
  flesh.color.set(warden ? 0x765245 : 0x684a40);
  flesh.roughness = warden ? 0.66 : 0.72;
  flesh.metalness = 0;
  flesh.envMapIntensity = warden ? 0.34 : 0.25;
  flesh.emissive.set(warden ? 0x130503 : 0x080202);
  flesh.emissiveIntensity = warden ? 0.18 : 0.08;

  secondaryFlesh.color.set(warden ? 0x4c3530 : 0x49332d);
  secondaryFlesh.roughness = 0.78;
  secondaryFlesh.envMapIntensity = 0.22;

  armour.color.set(warden ? 0x5b514a : 0x48484a);
  armour.roughness = 0.43;
  armour.metalness = 0.88;
  armour.envMapIntensity = warden ? 0.48 : 0.36;
  armour.emissive.set(warden ? 0x100503 : 0x050202);
  armour.emissiveIntensity = warden ? 0.22 : 0.08;

  bone.color.set(0xb29b79);
  bone.roughness = 0.74;
  eye.emissiveIntensity = warden ? 4.5 : 3.2;
  eye.toneMapped = true;
  core.emissiveIntensity = warden ? 4.5 : 2.8;

  for (const material of [flesh, secondaryFlesh, armour, bone, eye, core]) rebase(material);
}

function addImpDetail(rig) {
  const palette = rig.palette;
  const detail = {
    tail: [],
    restPelvisY: rig.parts.pelvis?.position.y ?? 1.32
  };

  let parent = rig.parts.pelvis;
  for (let i = 0; i < 6; i++) {
    const segment = joint(parent, `imp_tail_${i}`, i === 0 ? [0, -0.03, -0.2] : [0, 0, -0.255]);
    mesh(segment, new THREE.CapsuleGeometry(Math.max(0.025, 0.072 - i * 0.008), 0.19, 3, 8),
      i > 3 ? palette.secondaryFlesh : palette.flesh, [0, 0, -0.13], [-Math.PI / 2, 0, 0], null, 'imp_tail_flesh');
    if (i < 4) {
      mesh(segment, new THREE.ConeGeometry(0.035, 0.15, 6), palette.bone, [0, 0.075, -0.13], [0.25, 0, 0], null, 'imp_tail_spur');
    }
    rig.joints[segment.name] = segment;
    detail.tail.push(segment);
    parent = segment;
  }

  for (const side of [-1, 1]) {
    const label = side < 0 ? 'l' : 'r';
    const shoulder = rig.joints[`shoulder_${label}`];
    const elbow = rig.joints[`elbow_${label}`];
    if (shoulder) {
      for (let i = 0; i < 3; i++) {
        mesh(shoulder, boneSpireGeometry(0.23 + i * 0.055, 910 + i + side), palette.bone,
          [side * (0.08 + i * 0.035), 0.08 - i * 0.1, -0.1], [-0.48, 0, side * -0.55], null, 'imp_shoulder_osteoderm');
      }
    }
    if (elbow) {
      mesh(elbow, fleshGeometry(0.16, 950 + side), palette.secondaryFlesh,
        [side * 0.025, -0.24, -0.015], [0.15, 0, side * 0.2], [0.72, 1.65, 0.72], 'imp_forearm_carapace');
    }
  }

  const head = rig.joints.head;
  if (head) {
    for (const side of [-1, 1]) {
      mesh(head, fleshGeometry(0.105, 970 + side), palette.secondaryFlesh,
        [side * 0.18, 0.22, 0.11], [0.2, 0, side * 0.4], [1.5, 0.48, 0.8], 'imp_brow_ridge');
    }
  }

  setShadowRecursive(rig.group, true, true);
  rig.group.userData.hellforgePolish = detail;
}

function applyImpPose(rig, state, time) {
  const data = rig.group.userData.hellforgePolish;
  if (!data) return;

  const dead = Boolean(state.dead || state.state === 'dead');
  const climbing = Boolean(state.climbing || state.state === 'climb');
  const speed = state.speed || 0;
  const movement = clamp(speed / 5.8, 0, 1.4);
  const idle = 1 - clamp(movement, 0, 1);
  const attack = clamp(state.attackPhase || 0, 0, 1);
  const spawn = clamp(state.spawnProgress ?? 1, 0, 1);
  const phase = rig.locomotionPhase || time * (2.2 + speed * 0.6);
  const stride = Math.sin(phase);
  const breath = Math.sin(time * 2.7) * 0.025;

  rig.motion.scale.setScalar(spawn < 1 ? 0.25 + spawn * 0.75 : IMP_SCALE);

  for (let i = 0; i < data.tail.length; i++) {
    const segment = data.tail[i];
    segment.rotation.y = Math.sin(time * 2.4 - i * 0.58) * (0.16 + i * 0.025) + stride * movement * 0.06;
    segment.rotation.x = -0.08 - i * 0.035 + Math.cos(time * 1.8 - i) * 0.035;
    segment.rotation.z = climbing ? Math.sin(time * 4 + i) * 0.09 : Math.sin(time * 1.3 + i) * 0.025 * idle;
  }

  if (dead) return;

  const pelvis = rig.parts.pelvis;
  if (pelvis) {
    pelvis.position.y = data.restPelvisY - (climbing ? 0.02 : 0.08) +
      Math.abs(stride) * movement * 0.035 + breath * idle * 0.3;
  }

  const torso = rig.joints.torso;
  const head = rig.joints.head;
  if (torso) {
    torso.rotation.x = climbing ? 0.5 + stride * 0.06 : 0.27 + movement * 0.12 + breath - attack * 0.16;
    torso.rotation.z += stride * movement * 0.065 + Math.sin(time * 1.25) * idle * 0.018;
  }
  if (head) {
    head.rotation.x = climbing ? -0.42 : -0.2 - movement * 0.05 + attack * 0.12;
    head.rotation.y += Math.sin(time * 0.85) * idle * 0.055;
    head.rotation.z += Math.sin(time * 1.9) * 0.025;
  }

  if (!climbing) {
    const hipL = rig.joints.hip_l;
    const hipR = rig.joints.hip_r;
    const kneeL = rig.joints.knee_l;
    const kneeR = rig.joints.knee_r;
    const footL = rig.joints.foot_l;
    const footR = rig.joints.foot_r;
    if (hipL) hipL.rotation.x = stride * movement * 0.68 - 0.36;
    if (hipR) hipR.rotation.x = -stride * movement * 0.68 - 0.36;
    if (kneeL) kneeL.rotation.x = 0.58 + Math.max(0, -stride) * movement * 0.85;
    if (kneeR) kneeR.rotation.x = 0.58 + Math.max(0, stride) * movement * 0.85;
    if (footL) footL.rotation.x = -0.22 + Math.max(0, stride) * movement * 0.28;
    if (footR) footR.rotation.x = -0.22 + Math.max(0, -stride) * movement * 0.28;

    if (attack < 0.05) {
      if (rig.joints.shoulder_l) {
        rig.joints.shoulder_l.rotation.x = -stride * movement * 0.52 - 0.42 + breath + Math.sin(time * 1.5) * idle * 0.055;
        rig.joints.shoulder_l.rotation.z = -0.34;
      }
      if (rig.joints.shoulder_r) {
        rig.joints.shoulder_r.rotation.x = stride * movement * 0.52 - 0.42 - breath - Math.sin(time * 1.5) * idle * 0.055;
        rig.joints.shoulder_r.rotation.z = 0.34;
      }
      if (rig.joints.elbow_l) rig.joints.elbow_l.rotation.x = -0.78 + breath * 0.8;
      if (rig.joints.elbow_r) rig.joints.elbow_r.rotation.x = -0.78 - breath * 0.8;
    }
  } else {
    if (rig.joints.shoulder_l) rig.joints.shoulder_l.rotation.x = -1.85 + stride * 0.55;
    if (rig.joints.shoulder_r) rig.joints.shoulder_r.rotation.x = -1.85 - stride * 0.55;
    if (rig.joints.hip_l) rig.joints.hip_l.rotation.x = -0.62 - stride * 0.65;
    if (rig.joints.hip_r) rig.joints.hip_r.rotation.x = -0.62 + stride * 0.65;
  }
}

function applyHeavySecondaryMotion(rig, state, time) {
  if (rig.type === 'skull') {
    rig.motion.rotation.z += Math.sin(time * 2.1) * 0.045;
    rig.motion.rotation.y += Math.sin(time * 1.35) * 0.04;
    return;
  }
  if (state.dead || state.state === 'dead') return;

  const speed = state.speed || 0;
  const idle = 1 - clamp(speed / 4, 0, 1);
  const heavy = rig.type === 'warden' ? 1.4 : 1;
  const breath = Math.sin(time * (rig.type === 'warden' ? 1.45 : 2.1));
  const torso = rig.joints.torso;
  if (torso) {
    torso.scale.set(
      1 + breath * 0.009 * heavy,
      1 + breath * 0.017 * heavy,
      1 + breath * 0.012 * heavy
    );
  }

  const sway = Math.sin(time * 1.25) * idle * 0.045 * heavy;
  if (rig.joints.shoulder_l) rig.joints.shoulder_l.rotation.x += sway;
  if (rig.joints.shoulder_r) rig.joints.shoulder_r.rotation.x -= sway;
  if (rig.joints.elbow_l) rig.joints.elbow_l.rotation.x += breath * idle * 0.025;
  if (rig.joints.elbow_r) rig.joints.elbow_r.rotation.x -= breath * idle * 0.025;
  if (rig.joints.head) {
    rig.joints.head.rotation.y += Math.sin(time * 0.72) * idle * 0.045;
    rig.joints.head.rotation.z += Math.sin(time * 1.05) * idle * 0.018;
  }
}

export function installDemonPolish(factory) {
  if (!factory || factory.__hellforgePolished) return;
  factory.__hellforgePolished = true;

  const create = factory.create.bind(factory);
  factory.create = type => {
    const rig = create(type);
    if (rig.type === 'imp') {
      prepareImpSurface(rig);
      addImpDetail(rig);
    } else {
      prepareHeavySurface(rig);
    }
    return rig;
  };

  const pose = factory.pose.bind(factory);
  factory.pose = (rig, state = {}, time = 0, dt = 1 / 60) => {
    pose(rig, state, time, dt);
    if (rig?.type === 'imp') applyImpPose(rig, state || {}, time);
    else if (rig) applyHeavySecondaryMotion(rig, state || {}, time);
  };
}

function weaponMaterial(rig, name) {
  return rig.materials?.get?.(name) || rig.materials?.[name] || rig.materials?.get?.('metal');
}

function addShotgunDetail(rig) {
  const model = rig.models.get('shotgun');
  if (!model || model.userData.hellforgePolish) return;

  const black = weaponMaterial(rig, 'blackMetal');
  const metal = weaponMaterial(rig, 'metal');
  const brass = weaponMaterial(rig, 'brass');
  const paint = weaponMaterial(rig, 'paintedMetal');
  const red = weaponMaterial(rig, 'emissiveRed');
  const detail = new THREE.Group();
  detail.name = 'shotgun_high_detail_receiver';
  model.add(detail);

  for (let i = 0; i < 6; i++) {
    const z = -0.5 - i * 0.155;
    mesh(detail, beveledBox(0.205, 0.045, 0.042, 0.009), black, [0, 0.135, z]);
    for (const side of [-1, 1]) {
      mesh(detail, new THREE.CylinderGeometry(0.017, 0.017, 0.022, 8), black, [side * 0.123, 0.04, z], [0, 0, Math.PI / 2]);
    }
  }

  mesh(detail, beveledBox(0.055, 0.055, 0.87, 0.012), metal, [0, 0.205, -0.82]);
  for (let i = 0; i < 14; i++) {
    mesh(detail, beveledBox(0.13, 0.035, 0.027, 0.006), black, [0, 0.238, -0.43 - i * 0.055]);
  }

  for (const side of [-1, 1]) {
    mesh(detail, beveledBox(0.035, 0.14, 0.48, 0.012), paint, [side * 0.158, 0.025, -0.48], [0, 0, side * 0.09]);
    mesh(detail, pipeBetween([side * 0.13, -0.09, -0.52], [side * 0.13, -0.09, -1.27], 0.018, 8), brass);
  }

  mesh(detail, beveledBox(0.018, 0.135, 0.34, 0.006), black, [0.159, 0.055, -0.22]);
  mesh(detail, beveledBox(0.021, 0.095, 0.27, 0.005), metal, [0.171, 0.055, -0.22]);
  const chamberShell = mesh(detail, new THREE.CylinderGeometry(0.031, 0.031, 0.17, 12), brass,
    [0.185, 0.052, -0.22], [Math.PI / 2, 0, 0], null, 'shotgun_chamber_shell');

  for (let i = 0; i < 4; i++) {
    const z = 0.17 + i * 0.095;
    mesh(detail, new THREE.CylinderGeometry(0.026, 0.026, 0.14, 10), brass, [-0.155, -0.01, z], [Math.PI / 2, 0, 0]);
    mesh(detail, new THREE.CylinderGeometry(0.027, 0.027, 0.07, 10), red, [-0.155, -0.01, z - 0.065], [Math.PI / 2, 0, 0]);
  }
  mesh(detail, beveledBox(0.035, 0.12, 0.53, 0.008), black, [-0.17, -0.01, 0.31]);

  for (const side of [-1, 1]) {
    mesh(detail, pipeBetween([side * 0.085, -0.04, 0.33], [side * 0.105, -0.09, 0.72], 0.025, 8), metal);
    for (const z of [-0.42, -0.05, 0.24]) {
      mesh(detail, new THREE.CylinderGeometry(0.018, 0.018, 0.016, 10), brass, [side * 0.155, 0.075, z], [0, 0, Math.PI / 2]);
    }
  }

  const reloadShell = new THREE.Group();
  reloadShell.name = 'animated_reload_shell';
  reloadShell.position.set(0.29, -0.06, -0.2);
  detail.add(reloadShell);
  mesh(reloadShell, new THREE.CylinderGeometry(0.034, 0.034, 0.18, 12), brass, null, [Math.PI / 2, 0, 0]);
  mesh(reloadShell, new THREE.CylinderGeometry(0.035, 0.035, 0.09, 12), red, [0, 0, -0.085], [Math.PI / 2, 0, 0]);
  reloadShell.visible = false;

  const loadingHand = new THREE.Group();
  loadingHand.position.set(0.33, -0.17, -0.16);
  detail.add(loadingHand);
  mesh(loadingHand, beveledBox(0.12, 0.11, 0.19, 0.035), weaponMaterial(rig, 'rubber'));
  mesh(loadingHand, beveledBox(0.14, 0.055, 0.13, 0.02), weaponMaterial(rig, 'armour'), [0, 0.05, 0.02]);
  loadingHand.visible = false;

  model.userData.hellforgePolish = { detail, chamberShell, reloadShell, loadingHand, paint };
}

function prepareViewmodels(rig) {
  const colours = {
    shotgun: [1.6, 0.62, 0.14],
    plasma: [0.12, 0.9, 1.65],
    rocket: [1.55, 0.3, 0.045],
    chainsaw: [0.8, 0.045, 0.01]
  };

  for (const [name, model] of rig.models) {
    const flash = model.userData.muzzle?.userData?.flash;
    if (flash) {
      const colour = colours[name] || colours.shotgun;
      flash.material = new THREE.MeshBasicMaterial({
        color: new THREE.Color().setRGB(colour[0], colour[1], colour[2]),
        transparent: true,
        opacity: 0.46,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: true
      });
      flash.geometry = flash.geometry.clone();
      flash.geometry.scale(0.52, 0.52, 0.52);
    }

    const clones = new Map();
    model.traverse(object => {
      if (!object.isMesh || !object.material?.isMeshStandardMaterial) return;
      const source = object.material;
      let adjusted = clones.get(source);
      if (!adjusted) {
        adjusted = source.clone();
        const finish = source.name;
        if (finish === 'paintedMetal') {
          adjusted.color.set(0x33434d);
          adjusted.roughness = 0.56;
          adjusted.metalness = 0.8;
          adjusted.envMapIntensity = 0.2;
        } else if (finish === 'metal') {
          adjusted.color.set(0x4a585f);
          adjusted.roughness = 0.5;
          adjusted.metalness = 0.94;
          adjusted.envMapIntensity = 0.23;
        } else if (finish === 'blackMetal') {
          adjusted.color.set(0x141c22);
          adjusted.roughness = 0.5;
          adjusted.metalness = 0.88;
          adjusted.envMapIntensity = 0.18;
        } else if (finish === 'armour') {
          adjusted.color.set(0x35434b);
          adjusted.roughness = 0.5;
          adjusted.envMapIntensity = 0.2;
        } else if (finish === 'hotMetal') {
          adjusted.color.set(0x604a3e);
          adjusted.roughness = 0.52;
          adjusted.envMapIntensity = 0.2;
        } else {
          adjusted.envMapIntensity = Math.min(adjusted.envMapIntensity ?? 0.5, 0.24);
        }
        adjusted.needsUpdate = true;
        clones.set(source, adjusted);
      }
      object.material = adjusted;
    });
  }

  const fill = new THREE.PointLight(0xbfd8ee, 0.32, 2.6, 2);
  fill.name = 'viewmodel_soft_fill';
  fill.position.set(-0.35, 0.42, 0.25);
  fill.castShadow = false;
  rig.group.add(fill);

  const rim = new THREE.PointLight(0xff8a4a, 0.13, 2.1, 2);
  rim.name = 'viewmodel_warm_rim';
  rim.position.set(0.45, -0.1, -0.65);
  rim.castShadow = false;
  rig.group.add(rim);
}

export function installWeaponPolish(rig) {
  if (!rig || rig.__hellforgePolished) return;
  rig.__hellforgePolished = true;
  addShotgunDetail(rig);
  prepareViewmodels(rig);
  rig.group.scale.setScalar(0.45);

  const update = rig.update.bind(rig);
  rig.update = (dt, time, inputState = null) => {
    const shotgun = rig.models.get('shotgun');
    const detail = shotgun?.userData.hellforgePolish;
    if (detail) {
      const active = rig.currentName === 'shotgun';
      const reloading = active && rig.state.reloading;
      const progress = clamp(rig.state.reloadProgress || 0, 0, 1);
      const insert = Math.sin(progress * Math.PI);

      detail.reloadShell.visible = reloading;
      detail.loadingHand.visible = reloading;
      detail.chamberShell.visible = !reloading || progress > 0.72;
      if (reloading) {
        detail.reloadShell.position.set(0.31 - insert * 0.13, -0.18 + insert * 0.23, -0.12 - insert * 0.1);
        detail.reloadShell.rotation.set(-0.55 + insert * 0.55, 0.1, -0.45 + insert * 0.45);
        detail.loadingHand.position.set(0.34 - insert * 0.11, -0.29 + insert * 0.15, -0.08 - insert * 0.1);
        detail.loadingHand.rotation.set(-0.25 + insert * 0.35, 0, -0.2);
      }
    }

    update(dt, time, inputState);

    const placements = {
      shotgun: [0.345, -0.325, -0.66, 0.45],
      plasma: [0.35, -0.335, -0.67, 0.45],
      rocket: [0.36, -0.355, -0.7, 0.43],
      chainsaw: [0.315, -0.285, -0.59, 0.48]
    };
    const placement = placements[rig.currentName] || placements.shotgun;
    rig.group.position.x = placement[0] + (rig.group.position.x - 0.37) * 0.7;
    rig.group.position.y = placement[1] + (rig.group.position.y + 0.37) * 0.7;
    rig.group.position.z = placement[2] + (rig.group.position.z + 0.6) * 0.75;
    rig.group.scale.setScalar(placement[3]);

    if (rig.currentName === 'chainsaw') {
      rig.group.position.y += rig.state.glory ? 0.17 : 0.035;
      rig.group.position.z += rig.state.glory ? 0.08 : 0;
      rig.group.rotation.x -= rig.state.glory ? 0.2 : 0.025;
      rig.group.rotation.z += rig.state.glory ? -0.16 : -0.025;
    }

    const flash = rig.current?.userData?.muzzle?.userData?.flash;
    if (flash?.visible) {
      flash.scale.x *= 0.55;
      flash.scale.y *= 0.55;
      flash.scale.z *= 0.42;
    }
    if (rig.muzzleLight.visible) rig.muzzleLight.intensity *= 0.22;
    rig.group.updateMatrixWorld(true);
  };
}