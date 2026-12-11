import * as THREE from 'three';

/** Final lighting, material and editorial-HUD pass. */
export function installRenderPolish(game) {
  if (!game || game.__renderPolished) return;
  game.__renderPolished = true;

  game.renderer.toneMappingExposure = 1.04;

  for (const [name, boost] of [['lava', 0.7], ['lava_cracked', 0.74], ['lava_rift', 0.9]]) {
    const material = game.materials?.get?.(name);
    const uniforms = material?.userData?.uniforms;
    if (uniforms?.uLavaBoost) uniforms.uLavaBoost.value = boost;
    if (material) {
      material.envMapIntensity = 0.18;
      material.emissive.set(0xff2103);
      material.roughness = 0.56;
    }
  }

  const concrete = game.materials?.get?.('concrete');
  if (concrete) {
    concrete.color.set(0x918b82);
    concrete.roughness = 0.9;
    concrete.normalScale?.set(1.45, 1.45);
  }
  const basalt = game.materials?.get?.('basalt');
  if (basalt) {
    basalt.color.set(0x79645b);
    basalt.emissive.set(0x260804);
    basalt.emissiveIntensity = 0.42;
    basalt.normalScale?.set(1.65, 1.65);
  }

  for (const record of game.lighting?.permanent || []) {
    if (record.spec?.kind === 'lava') {
      record.baseIntensity *= 1.35;
      record.currentIntensity *= 1.35;
    }
    if (record.spec?.id === 'foundry_key') {
      record.baseIntensity *= 2.35;
      record.currentIntensity *= 2.35;
    }
    if (record.spec?.id === 'breach_key') {
      record.baseIntensity *= 1.65;
      record.currentIntensity *= 1.65;
    }
    if (record.spec?.id === 'corridor_emergency') {
      record.baseIntensity *= 0.58;
      record.currentIntensity *= 0.58;
      record.baseColor.set(0xff6234);
    }
  }

  const extras = [];
  const addLight = (roomId, position, color, intensity, distance, decay = 1.8) => {
    const light = new THREE.PointLight(color, intensity, distance, decay);
    light.position.fromArray(position);
    light.castShadow = false;
    light.name = `polish_${roomId}_fill_${extras.length}`;
    game.lighting.group.add(light);
    extras.push({ roomId, light });
    return light;
  };

  addLight('foundry', [0, 7.5, -29], 0xffc39a, 235, 31, 1.65);
  addLight('foundry', [0, 8.5, -57], 0xffa072, 265, 33, 1.65);
  addLight('foundry', [-11, 8, -44], 0x789fc0, 145, 28, 1.7);
  addLight('foundry', [12, 7, -46], 0xff8750, 175, 27, 1.7);
  addLight('foundry', [-8, 9.5, -54], 0xa9c6d8, 205, 25, 1.55);
  addLight('foundry', [7, 8.5, -52], 0xffb17b, 165, 25, 1.6);
  addLight('foundry', [-17, 1.8, -33], 0xff4b12, 105, 19, 1.6);
  addLight('foundry', [-17, 1.8, -54], 0xff5a17, 120, 20, 1.6);
  addLight('foundry', [17, 1.8, -35], 0xff5514, 110, 20, 1.6);
  addLight('foundry', [17, 1.8, -55], 0xff4910, 125, 21, 1.6);
  addLight('foundry', [-6, 1.6, -46], 0xff6a1d, 80, 17, 1.6);
  addLight('foundry', [7, 1.6, -46], 0xff6a1d, 80, 17, 1.6);
  addLight('reactor', [0, 5.5, 5], 0x8fb7d8, 58, 24, 1.75);
  addLight('reactor', [-10, 4, -12], 0x87a9c2, 48, 22, 1.75);
  addLight('breach', [0, 10, -72], 0xffa36b, 285, 48, 1.6);
  addLight('breach', [-15, 8, -91], 0xff5220, 185, 35, 1.6);
  addLight('breach', [15, 9, -94], 0xff8b45, 205, 36, 1.6);
  addLight('breach', [0, 16, -103], 0xffb067, 240, 45, 1.55);

  const setArena = game.lighting?.setArena?.bind(game.lighting);
  if (setArena) {
    game.lighting.setArena = id => {
      setArena(id);
      game.lighting.hemisphere.intensity = id === 'corridor'
        ? 0.88
        : id === 'foundry'
          ? 1.34
          : id === 'breach'
            ? 1.12
            : 0.9;
      game.lighting.infernalFill.intensity = id === 'breach' ? 1.8 : id === 'foundry' ? 1.02 : 0.5;
      for (const entry of extras) entry.light.visible = entry.roomId === id;
    };
    game.lighting.setArena(game.lighting.activeArena || 'corridor');
  }

  const bossSpawn = game.warden?.spawn?.bind(game.warden);
  if (bossSpawn) {
    game.warden.spawn = (position, options = {}) => {
      const result = bossSpawn(position, options);
      const group = game.warden.group;
      if (group && !group.userData.polishLights) {
        group.userData.polishLights = true;
        const key = new THREE.PointLight(0xffc092, 250, 36, 1.5);
        key.name = 'warden_front_key';
        key.position.set(4.5, 7.2, 7.5);
        key.castShadow = false;
        group.add(key);

        const fill = new THREE.PointLight(0x91b4ca, 135, 30, 1.6);
        fill.name = 'warden_cool_fill';
        fill.position.set(-5, 5.5, 5);
        fill.castShadow = false;
        group.add(fill);

        const rim = new THREE.PointLight(0xff3d12, 185, 30, 1.5);
        rim.name = 'warden_infernal_rim';
        rim.position.set(0, 8.5, -4.5);
        rim.castShadow = false;
        group.add(rim);
      }
      return result;
    };
  }

  const plasmaCell = game.materials?.get?.('plasmaCell');
  if (plasmaCell) plasmaCell.emissiveIntensity = Math.min(plasmaCell.emissiveIntensity, 2.7);
  const cyan = game.materials?.get?.('emissiveCyan');
  if (cyan) cyan.emissiveIntensity = Math.min(cyan.emissiveIntensity, 3.1);

  const bloom = game.post?.passes?.bloom;
  if (bloom) {
    bloom.strength = 0.34;
    bloom.radius = 0.28;
    bloom.threshold = 1.45;
  }

  const style = document.createElement('style');
  style.dataset.hellforgePolish = 'true';
  style.textContent = `
    .hud-caption {
      top: clamp(14px, 2.2vw, 28px) !important;
      z-index: 5;
      min-width: min(420px, 43vw) !important;
      max-width: min(520px, 47vw) !important;
      padding: 8px 18px 9px !important;
      background: linear-gradient(90deg, transparent, rgba(4,7,10,.94) 12%, rgba(4,7,10,.94) 88%, transparent) !important;
      border-color: rgba(255,126,60,.42) !important;
      box-shadow: 0 7px 24px rgba(0,0,0,.58) !important;
    }
    .hud-caption.caption-minor {
      top: auto !important;
      bottom: clamp(142px, 18vh, 184px) !important;
      min-width: 0 !important;
      max-width: 60vw !important;
      padding: 5px 14px !important;
    }
    .hud-boss {
      top: clamp(92px, 10.5vh, 112px) !important;
      z-index: 4;
      width: min(570px, 52vw) !important;
      padding: 6px 10px 8px;
      background: linear-gradient(90deg, transparent, rgba(5,5,7,.78) 8%, rgba(5,5,7,.78) 92%, transparent);
    }
    .hud-boss-heading { text-shadow: 0 2px 3px #000, 0 0 8px #000; }
    .hud-ammo { background-color: rgba(7,10,13,.88); }
    @media (max-width: 600px) {
      .hud-caption {
        top: 88px !important;
        min-width: 72vw !important;
        max-width: 82vw !important;
      }
      .hud-caption.caption-minor {
        top: auto !important;
        bottom: 150px !important;
      }
      .hud-boss { top: 158px !important; width: 84vw !important; }
    }
  `;
  document.head.appendChild(style);
}