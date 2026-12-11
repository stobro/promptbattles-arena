import * as THREE from 'three';
import { beveledBox, mergeStatic, setShadowRecursive } from '../render/geometry.js';
import { EVENTS } from '../core/events.js';
import { clamp, smoothstep } from '../core/math.js';

const _position = new THREE.Vector3();

function vector(value) {
  return value?.isVector3
    ? value.clone()
    : new THREE.Vector3(value?.[0] || 0, value?.[1] || 0, value?.[2] || 0);
}

function mesh(geometry, material, position = null) {
  const object = new THREE.Mesh(geometry, material);
  if (position) object.position.fromArray(position);
  object.castShadow = true;
  object.receiveShadow = true;
  return object;
}

function makeExitBeamMaterial(opacity) {
  return new THREE.MeshBasicMaterial({
    color: new THREE.Color(3.4, 2.85, 1.75),
    transparent: true,
    opacity,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: true
  });
}

export class DoorSystem {
  constructor(scene, world, materials, events) {
    this.scene = scene;
    this.world = world;
    this.materials = materials;
    this.events = events;
    this.group = new THREE.Group();
    this.group.name = 'hellforge_door_system';
    this.scene.add(this.group);
    this.doors = new Map();
    this.time = 0;
  }

  build(specs) {
    for (const door of this.doors.values()) this.disposeDoor(door);
    this.doors.clear();

    for (const spec of specs || []) {
      const door = this.createDoor(spec);
      this.doors.set(spec.id, door);
      this.group.add(door.group);
      this.world?.doors?.set(spec.id, door);
    }

    if (this.world) this.world.doorSystem = this;
    return this;
  }

  createDoor(spec) {
    const group = new THREE.Group();
    group.name = spec.id;
    group.position.copy(vector(spec.position));
    if (spec.axis === 'x') group.rotation.y = Math.PI / 2;

    const width = spec.width;
    const height = spec.height;
    const depth = spec.depth;
    const frameMaterial = this.materials.get(spec.frameMaterial || 'metal');
    const frameEntries = [];
    const frameWidth = Math.max(0.35, width * 0.065);

    frameEntries.push({ geometry: beveledBox(frameWidth, height + frameWidth, depth * 1.7, 0.08), position: [-width * 0.5 - frameWidth * 0.5, height * 0.5, 0] });
    frameEntries.push({ geometry: beveledBox(frameWidth, height + frameWidth, depth * 1.7, 0.08), position: [width * 0.5 + frameWidth * 0.5, height * 0.5, 0] });
    frameEntries.push({ geometry: beveledBox(width + frameWidth * 2, frameWidth, depth * 1.7, 0.08), position: [0, height + frameWidth * 0.5, 0] });
    frameEntries.push({ geometry: beveledBox(width + frameWidth * 2, 0.18, depth * 2.15, 0.035), position: [0, 0.09, 0] });

    for (const side of [-1, 1]) {
      for (let y = 0.65; y < height; y += 0.8) {
        frameEntries.push({
          geometry: beveledBox(frameWidth * 1.12, 0.11, depth * 1.85, 0.025),
          position: [side * (width * 0.5 + frameWidth * 0.5), y, 0]
        });
      }
    }

    const frame = mesh(mergeStatic(frameEntries), frameMaterial);
    frame.name = `${spec.id}_frame`;
    group.add(frame);
    for (const entry of frameEntries) entry.geometry.dispose();

    const door = {
      spec,
      group,
      frame,
      panels: [],
      progress: spec.initiallyOpen ? 1 : 0,
      target: spec.initiallyOpen ? 1 : 0,
      locked: Boolean(spec.locked),
      speed: spec.exit ? 0.72 : 1.35,
      moving: false,
      lastSoundProgress: spec.initiallyOpen ? 1 : 0,
      openEmitted: false,
      collider: null,
      portal: null,
      field: null,
      statusLights: [],
      exitEffects: null,
      exitLight: null,
      exitBeamMaterials: []
    };

    if (spec.slide === 'vertical') {
      const panel = this.createPanel(width, height, depth, spec, 'vertical');
      panel.userData.closed = new THREE.Vector3(0, height * 0.5, 0);
      panel.userData.opened = new THREE.Vector3(0, height * 1.52, 0);
      group.add(panel);
      door.panels.push(panel);
    } else if (spec.slide === 'iris') {
      const panelWidth = width * 0.52;
      const panelHeight = height * 0.52;
      for (const xSide of [-1, 1]) {
        for (const ySide of [0, 1]) {
          const panel = this.createPanel(panelWidth, panelHeight, depth * 0.72, spec, 'iris');
          const closed = new THREE.Vector3(xSide * width * 0.245, ySide ? height * 0.745 : height * 0.245, ySide ? -depth * 0.08 : depth * 0.08);
          const opened = new THREE.Vector3(xSide * width * 0.79, ySide ? height * 1.23 : -height * 0.24, closed.z);
          panel.position.copy(closed);
          panel.userData.closed = closed;
          panel.userData.opened = opened;
          panel.userData.irisSide = xSide * (ySide ? 1 : -1);
          group.add(panel);
          door.panels.push(panel);
        }
      }
    } else {
      for (const side of [-1, 1]) {
        const panel = this.createPanel(width * 0.5, height, depth, spec, 'split');
        panel.userData.closed = new THREE.Vector3(side * width * 0.25, height * 0.5, 0);
        panel.userData.opened = new THREE.Vector3(side * width * 0.77, height * 0.5, 0);
        panel.position.copy(panel.userData.closed);
        panel.userData.side = side;
        group.add(panel);
        door.panels.push(panel);
      }
    }

    const statusMaterial = new THREE.MeshStandardMaterial({
      color: 0x140b09,
      emissive: spec.lightColor || 0xff381c,
      emissiveIntensity: 4,
      roughness: 0.3,
      metalness: 0.5
    });
    for (const side of [-1, 1]) {
      const status = mesh(beveledBox(0.1, Math.min(1.7, height * 0.35), 0.08, 0.018), statusMaterial,
        [side * (width * 0.5 + frameWidth * 0.51), height * 0.63, depth * 0.91]);
      status.castShadow = false;
      group.add(status);
      door.statusLights.push(status);
    }
    door.statusMaterial = statusMaterial;

    if (!spec.exit) {
      const field = new THREE.Mesh(new THREE.PlaneGeometry(width * 0.96, height * 0.96), this.materials.get('forceField'));
      field.position.set(0, height * 0.5, depth * 0.56);
      field.visible = false;
      field.castShadow = false;
      field.receiveShadow = false;
      group.add(field);
      door.field = field;
    } else {
      const portal = new THREE.Mesh(new THREE.PlaneGeometry(width * 1.18, height * 1.18), this.materials.get('portal'));
      portal.name = 'next_level_portal';
      portal.position.set(0, height * 0.5, -depth * 0.75);
      portal.visible = false;
      portal.castShadow = false;
      portal.receiveShadow = false;
      portal.renderOrder = 4;
      group.add(portal);
      door.portal = portal;

      // A physical light source in front of the doorway plus layered luminous
      // aperture planes makes the finale legible even before the exit fade.
      const effects = new THREE.Group();
      effects.name = 'next_level_blinding_aperture';
      group.add(effects);
      const coreMaterial = makeExitBeamMaterial(0.82);
      const haloMaterial = makeExitBeamMaterial(0.18);
      door.exitBeamMaterials.push(coreMaterial, haloMaterial);

      const core = new THREE.Mesh(new THREE.PlaneGeometry(width * 0.92, height * 0.94), coreMaterial);
      core.position.set(0, height * 0.5, 0.85);
      core.renderOrder = 5;
      core.castShadow = false;
      effects.add(core);

      const halo = new THREE.Mesh(new THREE.PlaneGeometry(width * 1.65, height * 1.5), haloMaterial);
      halo.position.set(0, height * 0.52, 1.35);
      halo.renderOrder = 4;
      halo.castShadow = false;
      effects.add(halo);

      for (const side of [-1, 1]) {
        const strip = new THREE.Mesh(new THREE.BoxGeometry(0.14, height * 0.94, 0.14), coreMaterial);
        strip.position.set(side * width * 0.49, height * 0.5, 1.05);
        strip.castShadow = false;
        effects.add(strip);
      }

      const exitLight = new THREE.PointLight(0xffe8bc, 0, 48, 1.45);
      exitLight.name = 'exit_aperture_room_light';
      exitLight.position.set(0, height * 0.55, 5);
      exitLight.castShadow = false;
      group.add(exitLight);
      door.exitLight = exitLight;
      door.exitEffects = effects;
      effects.visible = false;
    }

    const halfDepth = depth * 0.62;
    const min = spec.axis === 'x'
      ? [spec.position[0] - halfDepth, spec.position[1], spec.position[2] - width * 0.5]
      : [spec.position[0] - width * 0.5, spec.position[1], spec.position[2] - halfDepth];
    const max = spec.axis === 'x'
      ? [spec.position[0] + halfDepth, spec.position[1] + height, spec.position[2] + width * 0.5]
      : [spec.position[0] + width * 0.5, spec.position[1] + height, spec.position[2] + halfDepth];

    door.collider = this.world?.addDynamicCollider?.(min, max, {
      id: spec.id,
      doorId: spec.id,
      roomId: spec.to,
      door: true,
      layer: 2,
      material: spec.frameMaterial || 'metal',
      initiallyEnabled: !spec.initiallyOpen
    }) || this.world?.physics?.addBox(new THREE.Box3(vector(min), vector(max)), {
      id: spec.id,
      doorId: spec.id,
      door: true,
      dynamic: true,
      layer: 2,
      initiallyEnabled: !spec.initiallyOpen
    });

    if (door.collider) {
      door.collider.enabled = !spec.initiallyOpen;
      door.collider.meta.initiallyEnabled = !spec.initiallyOpen;
    }

    setShadowRecursive(group, true, true);
    this.applyPose(door, true);
    return door;
  }

  createPanel(width, height, depth, spec, style) {
    const group = new THREE.Group();
    const entries = [];
    const baseDepth = depth * 0.62;

    entries.push({ geometry: beveledBox(width, height, baseDepth, Math.min(0.09, width * 0.05)), position: [0, 0, 0] });
    const verticalRibs = Math.max(2, Math.floor(width / 0.85));
    for (let i = 0; i <= verticalRibs; i++) {
      const x = -width * 0.46 + (i / verticalRibs) * width * 0.92;
      entries.push({ geometry: beveledBox(0.07, height * 0.91, depth * 0.22, 0.018), position: [x, 0, depth * 0.38] });
    }

    const horizontalRibs = Math.max(3, Math.floor(height / 1.1));
    for (let i = 1; i < horizontalRibs; i++) {
      const y = -height * 0.5 + (i / horizontalRibs) * height;
      entries.push({ geometry: beveledBox(width * 0.9, 0.075, depth * 0.24, 0.018), position: [0, y, depth * 0.39] });
    }

    entries.push({
      geometry: beveledBox(width * 0.55, height * 0.12, depth * 0.18, 0.025),
      position: [0, height * 0.16, depth * 0.44],
      rotation: [0, 0, style === 'iris' ? 0.18 : -0.08]
    });

    const panelMaterial = this.materials.get(spec.exit ? 'hotMetal' : 'paintedMetal');
    const panel = mesh(mergeStatic(entries), panelMaterial);
    group.add(panel);
    for (const entry of entries) entry.geometry.dispose();

    const stripe = mesh(beveledBox(width * 0.72, Math.min(0.12, height * 0.035), 0.045, 0.012),
      this.materials.get(spec.exit ? 'emissiveWhite' : 'emissiveOrange'), [0, -height * 0.27, depth * 0.52]);
    stripe.castShadow = false;
    group.add(stripe);

    const inset = mesh(beveledBox(width * 0.38, height * 0.21, 0.055, 0.025),
      this.materials.get(spec.frameMaterial || 'metal'), [0, height * 0.22, depth * 0.51]);
    group.add(inset);
    return group;
  }

  lock(id) {
    const door = this.doors.get(id);
    if (!door) return false;
    const wasLocked = door.locked;
    door.locked = true;
    door.target = 0;
    door.openEmitted = false;
    if (door.collider) door.collider.enabled = true;
    if (!wasLocked) {
      this.events?.emit(EVENTS.DOOR_LOCK, { id, door, position: door.group.position.toArray() });
      this.events?.emit(EVENTS.SOUND, { name: 'doorLock', position: door.group.position.toArray() });
    }
    return true;
  }

  unlock(id) {
    const door = this.doors.get(id);
    if (!door) return false;
    const wasLocked = door.locked;
    door.locked = false;
    if (wasLocked) {
      this.events?.emit(EVENTS.DOOR_UNLOCK, { id, door, position: door.group.position.toArray() });
      this.events?.emit(EVENTS.SOUND, { name: 'doorUnlock', position: door.group.position.toArray() });
    }
    return true;
  }

  open(id, intensity = 1) {
    const door = this.doors.get(id);
    if (!door) return false;
    const wasClosed = door.target < 0.99;
    door.locked = false;
    door.target = 1;
    door.speed = (door.spec.exit ? 0.72 : 1.35) * Math.max(0.35, intensity);
    if (door.field) door.field.visible = false;

    if (wasClosed) {
      door.openEmitted = true;
      this.events?.emit(EVENTS.DOOR_OPEN, { id, door, exit: Boolean(door.spec.exit), intensity, position: door.group.position.toArray() });
      this.events?.emit(EVENTS.SOUND, { name: door.spec.exit ? 'exitOpen' : 'doorOpen', position: door.group.position.toArray(), intensity });
      this.events?.emit(EVENTS.SHAKE, { amount: door.spec.exit ? 0.35 : 0.12, duration: 0.5 });
    }

    if (door.spec.exit) {
      this.world?.lighting?.setExitLight?.(true, intensity, [
        door.spec.position[0],
        door.spec.position[1] + door.spec.height * 0.5,
        door.spec.position[2] + 4.5
      ]);
    }
    return true;
  }

  close(id, lock = false) {
    const door = this.doors.get(id);
    if (!door) return false;
    door.target = 0;
    door.locked = Boolean(lock);
    door.openEmitted = false;
    if (door.collider) door.collider.enabled = true;
    if (door.spec.exit) this.world?.lighting?.setExitLight?.(false);
    return true;
  }

  applyPose(door, immediate = false) {
    const eased = smoothstep(0, 1, door.progress);
    for (const panel of door.panels) {
      panel.position.lerpVectors(panel.userData.closed, panel.userData.opened, eased);
      if (panel.userData.irisSide) {
        panel.rotation.z = panel.userData.irisSide * eased * 0.21;
        panel.scale.set(1 - eased * 0.12, 1 - eased * 0.08, 1);
      }
    }

    if (door.collider) {
      if (door.target > 0.5 && door.progress > 0.58) door.collider.enabled = false;
      else if (door.target < 0.5) door.collider.enabled = true;
    }

    if (door.field) {
      door.field.visible = door.locked && door.progress < 0.16;
      door.field.scale.setScalar(0.98 + Math.sin(this.time * 7) * 0.015);
    }
    if (door.portal) {
      door.portal.visible = door.progress > 0.08;
      const scale = 0.65 + eased * 0.45;
      door.portal.scale.set(scale, scale, 1);
    }
    if (door.exitEffects) {
      door.exitEffects.visible = door.progress > 0.025;
      const pulse = 0.94 + Math.sin(this.time * 11) * 0.06;
      if (door.exitBeamMaterials[0]) door.exitBeamMaterials[0].opacity = eased * 0.82 * pulse;
      if (door.exitBeamMaterials[1]) door.exitBeamMaterials[1].opacity = eased * 0.18 * pulse;
      if (door.exitLight) door.exitLight.intensity = eased * 620 * pulse;
    }

    const unlocked = !door.locked;
    door.statusMaterial.emissive.setHex(unlocked ? (door.spec.exit ? 0xfff1c4 : 0x42ffaa) : 0xff2412);
    door.statusMaterial.emissiveIntensity = unlocked ? 5.5 : 3.4 + Math.sin(this.time * 8) * 1.2;

    if (immediate) door.group.updateMatrixWorld(true);
  }

  update(dt, time) {
    this.time = time;

    for (const door of this.doors.values()) {
      const previous = door.progress;
      const difference = door.target - door.progress;
      const maxStep = dt * door.speed;
      door.progress += clamp(difference, -maxStep, maxStep);
      door.progress = clamp(door.progress, 0, 1);
      door.moving = Math.abs(door.target - door.progress) > 0.0005;
      this.applyPose(door);

      if (door.moving && Math.abs(door.progress - door.lastSoundProgress) > 0.22) {
        door.lastSoundProgress = door.progress;
        this.events?.emit(EVENTS.SOUND, { name: 'doorHydraulic', position: door.group.position.toArray(), progress: door.progress });
        door.group.getWorldPosition(_position);
        this.events?.emit(EVENTS.PARTICLE, {
          type: 'sparks',
          position: [_position.x + door.spec.width * 0.48, _position.y + 0.4 + door.progress * door.spec.height, _position.z],
          count: 5,
          power: 0.35
        });
      }

      if (previous !== door.progress && door.spec.exit && door.portal) {
        const intensity = 0.7 + door.progress * 1.4;
        if (door.portal.material.userData?.uniforms?.uIntensity) {
          door.portal.material.userData.uniforms.uIntensity.value = intensity;
        }
      }
    }
  }

  getCollider(id) {
    return this.doors.get(id)?.collider || null;
  }

  get(id) {
    return this.doors.get(id) || null;
  }

  isOpen(id) {
    const door = this.doors.get(id);
    return Boolean(door && door.progress > 0.9 && !door.locked);
  }

  reset() {
    for (const door of this.doors.values()) {
      door.progress = door.spec.initiallyOpen ? 1 : 0;
      door.target = door.progress;
      door.locked = Boolean(door.spec.locked);
      door.speed = door.spec.exit ? 0.72 : 1.35;
      door.moving = false;
      door.openEmitted = false;
      door.lastSoundProgress = door.progress;
      if (door.collider) {
        door.collider.enabled = !door.spec.initiallyOpen;
        door.collider.meta.initiallyEnabled = !door.spec.initiallyOpen;
      }
      this.applyPose(door, true);
    }
    this.world?.lighting?.setExitLight?.(false);
  }

  disposeDoor(door) {
    if (door.collider) this.world?.physics?.removeBox(door.collider);
    door.group.traverse(object => {
      if (object.isMesh) {
        object.geometry?.dispose();
        if (object.material === door.statusMaterial) object.material.dispose();
      }
    });
    for (const material of door.exitBeamMaterials || []) material.dispose();
    door.group.removeFromParent();
    this.world?.doors?.delete(door.spec.id);
  }

  dispose() {
    for (const door of this.doors.values()) this.disposeDoor(door);
    this.doors.clear();
    this.group.removeFromParent();
  }
}