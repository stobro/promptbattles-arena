// ============================================================================
// src/world/corridor.js
// Intro corridor: the clean sci-fi artery between the drop pod and the
// reactor hall.
//  - shell from buildRoom with a door opening north (D1) and the breakaway
//    opening east, filled by the burstWall slab (its own mesh + collider
//    handle) that the director detonates at t = 4.6 s
//  - a service recess behind the burst wall where the first imps pour in
//  - flickering ceiling light panels (light rig returned for the level to
//    animate; one shadow-caster for the whole hallway). Each strip carries a
//    CLONE of the panelGlow material so the per-frame flicker writes never
//    leak into the shared glow material used by every other room
//  - two steam pipe runs with nozzle points for the ambient steam emitters
//  - glowing wall trim, ceiling ribs, the D1 door frame, spawn portal points
//    (positions only — no ring meshes on the floor)
// Exposes everything the director and spawner need as plain data handles.
// ============================================================================

import * as THREE from 'three';
import { LEVEL } from '../data/level.js';
import { COLORS } from '../data/tuning.js';
import { buildRoom, pipe, panelWall } from './geometry.js';

export function buildCorridor(ctx) {
  const { mats, physics } = ctx;
  const spec = LEVEL.corridor;
  const doorD1 = LEVEL.doors[0];

  const group = new THREE.Group();
  group.name = 'corridor';

  // ------------------------------------------------------------ shell --
  // North opening takes the D1 door frame; the east opening is the breakaway
  // bay filled by the burst wall below.
  const shell = buildRoom(spec, mats, physics, {
    uvTile: 3,
    openings: {
      north: [{ center: 0, width: doorD1.width + 0.2, height: doorD1.height }],
      east: [{
        center: spec.burstWall.center[2],
        width: spec.burstWall.size[2],
        height: spec.burstWall.size[1],
      }],
    },
  });
  group.add(shell);

  // ------------------------------------------------------- burst wall --
  const bw = spec.burstWall;
  const [bwX, bwY, bwZ] = bw.center;
  const [bwW, bwH, bwD] = bw.size;

  const burstGroup = new THREE.Group();
  const slabGeo = new THREE.BoxGeometry(bwW, bwH, bwD);
  const slab = new THREE.Mesh(slabGeo, mats.get('panelWall'));
  slab.castShadow = true;
  slab.receiveShadow = true;
  burstGroup.add(slab);
  // Hazard stripes marking the weakened section.
  const stripeMat = mats.get('warning');
  for (const sy of [-0.9, 0.9]) {
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, 0.18, bwD * 0.9), stripeMat);
    stripe.position.set(-bwW / 2 - 0.03, sy, 0);
    burstGroup.add(stripe);
  }
  // Hairline crack glow: the breach bleeding through before the burst.
  const crack = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, bwH * 0.8, 0.1), mats.get('lavaCrustGlow'));
  crack.position.set(-bwW / 2 - 0.02, 0, 0.6);
  crack.rotation.x = 0.35;
  burstGroup.add(crack);
  burstGroup.position.set(bwX, bwY, bwZ);
  group.add(burstGroup);

  const burstCollider = physics.addBox(
    [bwX - bwW / 2, bwY - bwH / 2, bwZ - bwD / 2],
    [bwX + bwW / 2, bwY + bwH / 2, bwZ + bwD / 2],
    'wall', { climbable: false });

  // ------------------------------------------------- service recess -----
  // The cramped bay behind the wall: dark basalt, a furnace glow, floor for
  // the imps to crawl in on. Fully enclosed except its mouth at the corridor.
  const recessSpec = {
    name: 'corridorRecess',
    bounds: { min: [4, 0, -61.5], max: [8.5, 4, -54.5] },
    floor: 'basalt',
    walls: 'basalt',
    ceiling: 'metal',
  };
  const recess = buildRoom(recessSpec, mats, physics, {
    uvTile: 2.2,
    openings: {
      west: [{ center: -58, width: 7, height: 4 }],   // whole face open
    },
  });
  group.add(recess);
  const recessLight = new THREE.PointLight(COLORS.lavaMid, 22, 9, 2);
  recessLight.position.set(6.6, 2.2, -58);
  group.add(recessLight);

  // ----------------------------------------------------- burst handle --
  const burstWall = {
    group: burstGroup,
    center: new THREE.Vector3(bwX, bwY, bwZ),
    normal: new THREE.Vector3(-1, 0, 0),
    collider: burstCollider,
    spawnBehind: new THREE.Vector3(...bw.impSpawnBehind),
    burstDone: false,
    /**
     * Detonate the slab: mesh + collider vanish, debris and sparks blast into
     * the corridor, a pooled explosion flash lights the hallway. The boom
     * carries its own audio, shake, post flash and scorch decal.
     */
    burst() {
      if (this.burstDone) return;
      this.burstDone = true;
      burstGroup.visible = false;
      burstCollider.remove();
      const p = this.center;
      if (ctx.explosions) {
        ctx.explosions.boom(
          [p.x - 0.6, p.y - 0.4, p.z], 2.6, 0, { floorY: 0 });
      } else if (ctx.audio) {
        ctx.audio.play('explosion', { pos: [p.x, p.y, p.z], vol: 0.9 });
      }
      if (ctx.particles) {
        ctx.particles.spawn('debris', [p.x - 0.3, p.y - 0.3, p.z], {
          count: bw.debrisCount, dir: [-1, 0.4, 0], spread: 1.15,
          speed: [4, 13], floor: 0,
        });
        ctx.particles.spawn('spark', [p.x - 0.3, p.y, p.z], {
          count: 34, dir: [-1, 0.2, 0], spread: 1.3, speed: [6, 16],
        });
        ctx.particles.spawn('smoke', [p.x - 0.4, p.y, p.z], {
          count: 10, dir: [-1, 0.3, 0], spread: 1.2, speed: [1.5, 4],
        });
      }
    },
  };

  // -------------------------------------------------- light panels ------
  // Ceiling strip fixtures. Each entry carries its base intensity and seed;
  // the level's update drives the flicker curve (tour mode exaggerates it).
  // Strips use a CLONED glow material: the flicker writes emissiveIntensity
  // every frame, and the shared panelGlow also lights reactor core rings and
  // door status strips that must NOT flicker with this hallway.
  const lightRig = [];
  const housingGeo = new THREE.BoxGeometry(1.9, 0.14, 0.7);
  const stripGeo = new THREE.BoxGeometry(1.6, 0.05, 0.5);
  spec.lightPanels.forEach(([x, y, z, seed], i) => {
    const housing = new THREE.Mesh(housingGeo, mats.get('metal'));
    housing.position.set(x, y, z);
    const strip = new THREE.Mesh(stripGeo, mats.get('panelGlow').clone());
    strip.position.set(x, y - 0.08, z);
    const light = new THREE.PointLight(COLORS.panelGlow, 16, 11, 2);
    light.position.set(x, y - 0.5, z);
    if (i === 1) {
      // One shadow-caster covers the hallway without stacking maps.
      light.castShadow = true;
      light.shadow.mapSize.set(512, 512);
      light.shadow.bias = -0.004;
      light.shadow.camera.near = 0.2;
    }
    group.add(housing, strip, light);
    lightRig.push({ light, mesh: strip, base: 16, seed });
  });

  // --------------------------------------------------------- steam -----
  const steamPoints = [];
  for (const pipeSpec of spec.steamPipes) {
    const built = pipe(pipeSpec, mats);
    group.add(built.group);
    steamPoints.push(...built.steamPoints);
  }

  // ------------------------------------------------- wall + ceiling trim --
  // Glowing channel strips run the length of the west wall; the east wall
  // keeps a shorter run clear of the burst bay.
  const trimWest = panelWall(mats, 19.4, 5, { stripYs: [2.7, 0.55], ribEvery: 4.8 });
  trimWest.rotation.y = Math.PI / 2;
  trimWest.position.set(-3.95, 2.5, -56);
  group.add(trimWest);

  const trimEast = panelWall(mats, 8.5, 5, { stripYs: [2.7], ribEvery: 4.2 });
  trimEast.rotation.y = -Math.PI / 2;
  trimEast.position.set(3.95, 2.5, -63.5);
  group.add(trimEast);

  // Structural ribs across the ceiling break up the corridor perspective.
  const beamMat = mats.get('metal');
  const beamGeo = new THREE.BoxGeometry(8, 0.28, 0.5);
  for (let z = -63.5; z <= -47.5; z += 4.5) {
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(0, 4.82, z);
    beam.castShadow = true;
    beam.receiveShadow = true;
    group.add(beam);
  }

  // -------------------------------------------------- D1 door frame ------
  // Jambs, header and warning strips dressing the north opening. The moving
  // slab itself is owned by Level.openDoor(); this frame is static scenery.
  const frame = new THREE.Group();
  frame.name = 'doorFrame_D1';
  const jambGeo = new THREE.BoxGeometry(0.5, doorD1.height + 0.5, 0.9);
  const headerGeo = new THREE.BoxGeometry(doorD1.width + 1.0, 0.5, 0.9);
  const warnGeo = new THREE.BoxGeometry(0.08, doorD1.height, 0.12);
  const frameMat = mats.get('metal');
  for (const sx of [-1, 1]) {
    const jamb = new THREE.Mesh(jambGeo, frameMat);
    jamb.position.set(sx * (doorD1.width / 2 + 0.25), (doorD1.height + 0.5) / 2, 0);
    jamb.castShadow = true;
    jamb.receiveShadow = true;
    frame.add(jamb);
    const warn = new THREE.Mesh(warnGeo, mats.get('warning'));
    warn.position.set(sx * (doorD1.width / 2 + 0.02), doorD1.height / 2, -0.42);
    frame.add(warn);
  }
  const header = new THREE.Mesh(headerGeo, frameMat);
  header.position.set(0, doorD1.height + 0.25, 0);
  header.castShadow = true;
  header.receiveShadow = true;
  frame.add(header);
  const status = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.14, 0.1),
    mats.get('panelGlow'));
  status.position.set(0, doorD1.height + 0.25, -0.48);
  frame.add(status);
  frame.position.set(doorD1.center[0], 0, doorD1.center[2]);
  group.add(frame);

  const doors = {
    D1: {
      id: 'D1',
      frame,
      statusLight: status,
      center: new THREE.Vector3(...doorD1.center),
      width: doorD1.width,
      height: doorD1.height,
      thickness: doorD1.thickness,
      axis: doorD1.axis,
    },
  };

  // -------------------------------------------------- spawn portals ------
  // Teleport pad POSITIONS for the spawner (no debug-looking ring meshes on
  // the floor: the spawner's own light flash marks an active pad).
  const spawnPoints = [];
  const portalPositions = spec.spawnPortals.concat([bw.impSpawnBehind]);
  for (const [px, py, pz] of portalPositions) {
    spawnPoints.push(new THREE.Vector3(px, py, pz));
  }

  return {
    group,
    doors,
    burstWall,
    spawnPoints,
    lightRig,
    steamPoints,
    recessLight,
  };
}