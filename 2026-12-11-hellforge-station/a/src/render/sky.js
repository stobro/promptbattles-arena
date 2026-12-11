import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { RENDER_TUNING } from '../data/tuning.js';
import { RNG } from '../core/math.js';
import { createSkyFireMaterial } from './materials.js';
import { mergeStatic } from './geometry.js';

export const HDR_ENVIRONMENT_URL = 'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r180/examples/textures/equirectangular/venice_sunset_1k.hdr';

function createFallbackEnvironment(renderer, scene) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const context = canvas.getContext('2d');
  const gradient = context.createLinearGradient(0, 0, 0, canvas.height);
  gradient.addColorStop(0, '#111521');
  gradient.addColorStop(0.38, '#301318');
  gradient.addColorStop(0.62, '#a33615');
  gradient.addColorStop(0.78, '#35100b');
  gradient.addColorStop(1, '#090608');
  context.fillStyle = gradient;
  context.fillRect(0, 0, canvas.width, canvas.height);

  const glow = context.createRadialGradient(110, 125, 0, 110, 125, 95);
  glow.addColorStop(0, 'rgba(255,225,165,.95)');
  glow.addColorStop(0.12, 'rgba(255,105,32,.8)');
  glow.addColorStop(1, 'rgba(70,5,0,0)');
  context.fillStyle = glow;
  context.fillRect(0, 0, canvas.width, canvas.height);

  const texture = new THREE.CanvasTexture(canvas);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const target = pmrem.fromEquirectangular(texture);
  scene.environment = target.texture;
  scene.environmentIntensity = RENDER_TUNING.environmentIntensity;
  texture.dispose();
  pmrem.dispose();
  return target;
}

function volcanicRidgeGeometry(radius, height, segments, rng) {
  const positions = [];
  const indices = [];
  const uvs = [];
  const rings = 4;

  for (let ring = 0; ring <= rings; ring++) {
    const t = ring / rings;
    const ringRadius = radius * (1 - t * 0.88);
    for (let i = 0; i <= segments; i++) {
      const u = i / segments;
      const angle = u * Math.PI * 2;
      const ridge = 1 + Math.sin(angle * 5 + 0.8) * 0.12 + rng.range(-0.08, 0.08);
      const y = t * height + (ring === rings ? Math.sin(angle * 7) * height * 0.1 : 0);
      positions.push(Math.cos(angle) * ringRadius * ridge, y, Math.sin(angle) * ringRadius * ridge);
      uvs.push(u * 3, t);
    }
  }

  for (let ring = 0; ring < rings; ring++) {
    for (let i = 0; i < segments; i++) {
      const a = ring * (segments + 1) + i;
      const b = a + segments + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function buildVolcanicHorizon(materials) {
  const group = new THREE.Group();
  group.name = 'volcanic_horizon';
  const rng = new RNG(0xf17e5);
  const ridgeMaterial = materials?.scorched?.clone() || new THREE.MeshStandardMaterial({ color: 0x10090a, roughness: 1 });
  ridgeMaterial.color.set(0x160b0c);
  ridgeMaterial.emissive = new THREE.Color(0x240401);
  ridgeMaterial.emissiveIntensity = 0.35;
  ridgeMaterial.roughness = 1;
  ridgeMaterial.metalness = 0;

  const rimMaterial = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.65, 0.035, 0.004),
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false
  });

  const placements = [
    [-92, -12, -150, 45, 66],
    [-48, -13, -174, 37, 51],
    [5, -14, -185, 58, 82],
    [66, -13, -162, 44, 61],
    [112, -15, -122, 48, 56],
    [-125, -15, -96, 44, 52],
    [128, -16, -48, 51, 62],
    [-130, -17, 8, 54, 57]
  ];

  const glowEntries = [];
  for (let i = 0; i < placements.length; i++) {
    const [x, y, z, radius, height] = placements[i];
    const geometry = volcanicRidgeGeometry(radius, height, 22, rng.fork(i));
    const mountain = new THREE.Mesh(geometry, ridgeMaterial);
    mountain.position.set(x, y, z);
    mountain.rotation.y = rng.range(0, Math.PI * 2);
    mountain.receiveShadow = false;
    mountain.castShadow = false;
    group.add(mountain);

    if (i < 5) {
      const lava = new THREE.ConeGeometry(radius * 0.085, height * 0.56, 7, 1, true);
      lava.translate(x + radius * 0.07, y + height * 0.67, z - radius * 0.035);
      lava.rotateY(rng.range(0, Math.PI));
      glowEntries.push(lava);
    }
  }

  if (glowEntries.length) {
    const glow = new THREE.Mesh(mergeStatic(glowEntries), rimMaterial);
    glow.frustumCulled = false;
    group.add(glow);
    for (const geometry of glowEntries) geometry.dispose();
  }

  const horizonGeometry = new THREE.CylinderGeometry(205, 225, 8, 64, 1, true);
  const horizon = new THREE.Mesh(horizonGeometry, new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.4, 0.08, 0.005),
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false
  }));
  horizon.position.set(0, -5, -55);
  group.add(horizon);

  group.userData.ridgeMaterial = ridgeMaterial;
  group.userData.horizon = horizon;
  return group;
}

export function createSky(renderer, scene, materials) {
  const group = new THREE.Group();
  group.name = 'fire_sky';
  scene.add(group);

  const skyMaterial = createSkyFireMaterial();
  const skyGeometry = new THREE.SphereGeometry(390, 48, 28);
  const dome = new THREE.Mesh(skyGeometry, skyMaterial);
  dome.name = 'burning_sky_dome';
  dome.position.set(0, 12, -42);
  dome.frustumCulled = false;
  dome.renderOrder = -1000;
  dome.castShadow = false;
  dome.receiveShadow = false;
  group.add(dome);

  const horizon = buildVolcanicHorizon(materials);
  group.add(horizon);

  scene.background = new THREE.Color(0x120608);
  scene.fog = scene.fog || new THREE.FogExp2(RENDER_TUNING.fogColor, RENDER_TUNING.fogDensity);

  let disposed = false;
  let environmentTarget = createFallbackEnvironment(renderer, scene);
  let fallbackActive = true;
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const api = {
    group,
    environmentReady: false,
    update(time) {
      if (disposed) return;
      skyMaterial.userData.uniforms.uTime.value = time;
      skyMaterial.userData.uniforms.uIntensity.value = RENDER_TUNING.skyIntensity * (0.97 + Math.sin(time * 0.37) * 0.03);
      horizon.userData.horizon.material.opacity = 0.24 + Math.sin(time * 0.71) * 0.04;
      horizon.userData.ridgeMaterial.emissiveIntensity = 0.3 + Math.sin(time * 0.53) * 0.07;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      group.traverse(object => {
        if (object.isMesh) {
          object.geometry?.dispose();
          const objectMaterials = Array.isArray(object.material) ? object.material : [object.material];
          for (const material of objectMaterials) {
            if (material && material !== materials?.scorched) material.dispose();
          }
        }
      });
      if (scene.environment === environmentTarget?.texture) scene.environment = null;
      environmentTarget?.dispose();
      pmrem.dispose();
    }
  };

  new HDRLoader().loadAsync(HDR_ENVIRONMENT_URL).then(hdr => {
    if (disposed) {
      hdr.dispose();
      return;
    }
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const hdrTarget = pmrem.fromEquirectangular(hdr);
    hdr.dispose();
    if (disposed) {
      hdrTarget.dispose();
      return;
    }
    const previous = environmentTarget;
    environmentTarget = hdrTarget;
    scene.environment = hdrTarget.texture;
    scene.environmentIntensity = RENDER_TUNING.environmentIntensity;
    fallbackActive = false;
    api.environmentReady = true;
    previous.dispose();
  }).catch(error => {
    if (!disposed) {
      console.warn('HDR environment unavailable; continuing with procedural fire-sky reflections.', error?.message || error);
      api.environmentReady = false;
    }
  });

  api.hasFallbackEnvironment = () => fallbackActive;
  return api;
}