// ============================================================================
// src/world/foundry.js
// Flooded foundry arena. The lava-channel beat of the tour:
//  - shell from buildRoom (basalt floor/walls, metal ceiling, D2 opening
//    south / D3 opening north) with the D3 door frame
//  - three flowing lava channels: Catmull-Rom ribbons built vertex-by-vertex
//    with width, wander and length-scaled UVs feeding the lava shader, plus
//    a dark crust lip under each edge so channels read as trenches. The strip
//    winding faces UP so the melt is visible from the walkway (a clockwise
//    winding here would backface-cull the entire channel from above).
//  - two shimmering flood pools (asset-kit water normals via MaterialLib)
//  - catwalks over the channels via the shared catwalk() helper, two access
//    ramps and the high rocket-jump catwalk with colliders
//  - machinery silhouettes with glowing warning slots and colliders
//  - light rig: heavy lava glow low, sparse cold work lights high, plus a warm
//    ambient wash so the arena never reads murky; the lava entries flicker and
//    are returned as lavaLights for the level
//  - quiet teleport portal pads (one on the high catwalk)
// Exposed handles: { group, bounds, lavaLights, catwalks, spawnPortals, door }
// ============================================================================

import * as THREE from 'three';
import { LEVEL } from '../data/level.js';
import { COLORS } from '../data/tuning.js';
import { TAU, makeRng } from '../core/loop.js';
import { buildRoom, catwalk } from './geometry.js';

/**
 * Lava channel ribbon: sample a Catmull-Rom spline through the control
 * points, offset sideways by the half-width, emit a triangle strip with
 * uv.y running along the length (in channel widths) and uv.x across (0..1,
 * which the lava shader uses for its edge fade).
 */
function buildLavaChannel(mats, spec, group) {
  const curve = new THREE.CatmullRomCurve3(
    spec.points.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
    false, 'catmullrom', 0.5);
  const half = spec.width / 2;
  const SAMPLES = 36;
  const pts = [];
  const tangents = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const t = i / SAMPLES;
    pts.push(curve.getPoint(t));
    tangents.push(curve.getTangent(t));
  }

  const positions = [];
  const uvs = [];
  const indices = [];
  let along = 0;
  for (let i = 0; i <= SAMPLES; i++) {
    const p = pts[i];
    const tan = tangents[i];
    // Lateral direction in the floor plane.
    const lat = new THREE.Vector3(-tan.z, 0, tan.x).normalize();
    if (i > 0) along += pts[i].distanceTo(pts[i - 1]);
    const y = Math.max(p.y, -0.2) + 0.32;   // sit the melt above the bed
    const wobble = Math.sin(along * 0.8) * half * 0.14;  // banks meander
    positions.push(
      p.x + lat.x * (half + wobble), y, p.z + lat.z * (half + wobble),
      p.x - lat.x * (half - wobble), y, p.z - lat.z * (half - wobble));
    const v = along / spec.width;
    uvs.push(0, v, 1, v);
    if (i > 0) {
      const b = i * 2;
      // Counter-clockwise winding seen from above: (left_{i-1}, left_i,
      // right_{i-1}) and (right_{i-1}, left_i, right_i) face the walkway.
      indices.push(b - 2, b, b - 1, b - 1, b, b + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const ribbon = new THREE.Mesh(geo, mats.get('lava'));
  ribbon.receiveShadow = false;
  group.add(ribbon);

  // Dark crust lips: a slightly wider, slightly lower ribbon under the lava
  // so the channel reads as a trench cut into the basalt. Same upward winding.
  const lipPositions = [];
  const lipUvs = [];
  const lipIndices = [];
  const lipHalf = half + 0.55;
  along = 0;
  for (let i = 0; i <= SAMPLES; i++) {
    const p = pts[i];
    const tan = tangents[i];
    const lat = new THREE.Vector3(-tan.z, 0, tan.x).normalize();
    if (i > 0) along += pts[i].distanceTo(pts[i - 1]);
    const y = Math.max(p.y, -0.2) + 0.06;
    lipPositions.push(
      p.x + lat.x * lipHalf, y, p.z + lat.z * lipHalf,
      p.x - lat.x * lipHalf, y, p.z - lat.z * lipHalf);
    const v = along / 2;
    lipUvs.push(0, v, 1, v);
    if (i > 0) {
      const b = i * 2;
      lipIndices.push(b - 2, b, b - 1, b - 1, b, b + 1);
    }
  }
  const lipGeo = new THREE.BufferGeometry();
  lipGeo.setAttribute('position', new THREE.Float32BufferAttribute(lipPositions, 3));
  lipGeo.setAttribute('uv', new THREE.Float32BufferAttribute(lipUvs, 2));
  lipGeo.setIndex(lipIndices);
  lipGeo.computeVertexNormals();
  const lip = new THREE.Mesh(lipGeo, mats.get('basalt'));
  lip.receiveShadow = true;
  group.add(lip);
  return ribbon;
}

/** Solid stacked ramp between two points (step-up friendly, like reactor's). */
function buildRamp(mats, physics, group, from, to, width, steps = 9) {
  const dx = to[0] - from[0], dz = to[2] - from[2];
  const len = Math.hypot(dx, dz);
  const dir = [dx / len, dz / len];
  const rise = to[1] - from[1];
  const run = len / steps;
  const yaw = Math.atan2(dir[0], dir[2]);
  const stepMat = mats.get('grating');
  for (let k = 0; k < steps; k++) {
    const h = from[1] + rise * (k + 1) / steps;
    const cx = from[0] + dir[0] * run * (k + 0.5);
    const cz = from[2] + dir[2] * run * (k + 0.5);
    const step = new THREE.Mesh(new THREE.BoxGeometry(width, h - from[1] + 0.1, run + 0.05), stepMat);
    step.position.set(cx, from[1] + (h - from[1]) / 2, cz);
    step.rotation.y = yaw;
    step.castShadow = true;
    step.receiveShadow = true;
    group.add(step);
    const hw = width / 2 + 0.05;
    const alongX = Math.abs(dir[0]) > Math.abs(dir[2]);
    const ex = alongX ? run / 2 + 0.05 : hw;
    const ez = alongX ? hw : run / 2 + 0.05;
    physics.addBox(
      [cx - ex, 0, cz - ez], [cx + ex, h, cz + ez], 'floor', { climbable: false });
  }
}

export function buildFoundry(ctx) {
  const { mats, physics } = ctx;
  const spec = LEVEL.foundry;
  const doorD2 = LEVEL.doors[1];
  const doorD3 = LEVEL.doors[2];
  const rng = makeRng(9091);

  const group = new THREE.Group();
  group.name = 'foundry';

  // ------------------------------------------------------------- shell --
  const shell = buildRoom(spec, mats, physics, {
    uvTile: 3,
    openings: {
      south: [{ center: 0, width: doorD2.width + 0.2, height: doorD2.height }],
      north: [{ center: 0, width: doorD3.width + 0.2, height: doorD3.height }],
    },
  });
  group.add(shell);

  // Warm ambient wash so basalt and machinery keep their shape in the dark
  // corners instead of sinking into murk.
  const ambient = new THREE.AmbientLight(
    COLORS[spec.ambientLight?.color ?? 'lavaMid'] ?? 0xff5a1f,
    spec.ambientLight?.intensity ?? 0.5);
  group.add(ambient);

  // Blood-stained basalt dressing: darker smeared patches against the walls.
  const stainMat = new THREE.MeshStandardMaterial({
    color: 0x2a0b09, roughness: 0.9, metalness: 0.05, transparent: true,
    opacity: 0.55, depthWrite: false,
  });
  for (let i = 0; i < 8; i++) {
    const sx = rng() < 0.5 ? -19.6 : 19.6;
    const stain = new THREE.Mesh(new THREE.PlaneGeometry(2 + rng() * 3, 3 + rng() * 5), stainMat);
    stain.position.set(sx, 1.6 + rng() * 2, -2 + rng() * 34);
    stain.rotation.y = sx < 0 ? Math.PI / 2 : -Math.PI / 2;
    stain.renderOrder = 1;
    group.add(stain);
  }

  // ------------------------------------------------------ lava channels --
  for (const channel of spec.lavaChannels) {
    buildLavaChannel(mats, channel, group);
    // Ember sparkle anchors along the banks (visual rings the level can
    // pulse; purely cosmetic markers of the melt line).
    const mid = channel.points[Math.floor(channel.points.length / 2)];
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(channel.width * 0.42, 0.06, 6, 20),
      mats.get('lavaCrustGlow'));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(mid[0], 0.42, mid[2]);
    group.add(ring);
  }

  // -------------------------------------------------------- water pools --
  const waterMat = mats.get('water');
  for (const pool of spec.waterPools) {
    const [w, d] = pool.size;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, d, 1, 1), waterMat);
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(pool.center[0], pool.center[1] + 0.05, pool.center[2]);
    plane.receiveShadow = true;
    group.add(plane);
    // Glossy black kerb so the pool edge reads against the basalt.
    const kerbMat = mats.get('rust');
    for (const [ox, oz, gw, gd] of [
      [0, d / 2, w + 0.3, 0.15], [0, -d / 2, w + 0.3, 0.15],
      [w / 2, 0, 0.15, d + 0.3], [-w / 2, 0, 0.15, d + 0.3]]) {
      const kerb = new THREE.Mesh(new THREE.BoxGeometry(gw, 0.09, gd), kerbMat);
      kerb.position.set(pool.center[0] + ox, 0.05, pool.center[2] + oz);
      group.add(kerb);
    }
  }

  // ----------------------------------------------------------- catwalks --
  const catwalks = [];
  for (const cwSpec of spec.catwalks) {
    const built = catwalk(mats, physics, cwSpec);
    group.add(built.group);
    catwalks.push(built);
  }
  // Access ramps feeding the low catwalks.
  for (const ramp of spec.ramps) {
    buildRamp(mats, physics, group, ramp.from, ramp.to, ramp.width);
  }
  // Support columns dropping from the high catwalk into the channel murk.
  const columnMat = mats.get('rust');
  for (const [x, z] of [[-10, 29], [0, 28.2], [10, 29]]) {
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 7.4, 8), columnMat);
    pillar.position.set(x, 3.7, z);
    pillar.castShadow = true;
    group.add(pillar);
  }

  // ----------------------------------------------------------- machinery --
  for (const m of spec.machinery) {
    const [w, h, d] = m.size;
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mats.get('metal'));
    body.position.set(m.pos[0], h / 2, m.pos[2]);
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);
    // Glowing slot: horizontal vent on the face nearest the room centre.
    const glowMat = mats.get(m.glow);
    const faceZ = m.pos[2] > 16 ? m.pos[2] - d / 2 - 0.02 : m.pos[2] + d / 2 + 0.02;
    for (const sy of [h * 0.35, h * 0.7]) {
      const slot = new THREE.Mesh(new THREE.BoxGeometry(w * 0.72, 0.12, 0.06), glowMat);
      slot.position.set(m.pos[0], sy, faceZ);
      group.add(slot);
    }
    // Exhaust stack on the taller machines.
    if (h > 4.5) {
      const stack = new THREE.Mesh(
        new THREE.CylinderGeometry(0.28, 0.34, 2.2, 10), mats.get('rust'));
      stack.position.set(m.pos[0] + w * 0.28, h + 1.05, m.pos[2]);
      stack.castShadow = true;
      group.add(stack);
    }
    physics.addBox(
      [m.pos[0] - w / 2 - 0.1, 0, m.pos[2] - d / 2 - 0.1],
      [m.pos[0] + w / 2 + 0.1, h, m.pos[2] + d / 2 + 0.1],
      'wall', { climbable: false });
  }

  // --------------------------------------------------------- light rig --
  const lights = [];
  const lavaLights = [];
  for (const entry of spec.lightRig) {
    const light = new THREE.PointLight(
      COLORS[entry.color] ?? entry.color, entry.intensity, entry.dist, 2);
    light.position.set(...entry.pos);
    // One shadow-caster: the central high lava glow.
    if (entry.pos[1] >= 9 && entry.lava) {
      light.castShadow = true;
      light.shadow.mapSize.set(1024, 1024);
      light.shadow.bias = -0.005;
    }
    group.add(light);
    const handle = { light, base: entry.intensity, flicker: entry.flicker, lava: !!entry.lava };
    lights.push(handle);
    if (entry.lava) lavaLights.push(handle);
  }

  // ------------------------------------------------------- D3 door frame --
  const frame = new THREE.Group();
  frame.name = 'doorFrame_D3';
  const frameMat = mats.get('metal');
  const jambGeo = new THREE.BoxGeometry(0.55, doorD3.height + 0.5, 0.9);
  for (const sx of [-1, 1]) {
    const jamb = new THREE.Mesh(jambGeo, frameMat);
    jamb.position.set(sx * (doorD3.width / 2 + 0.28), (doorD3.height + 0.5) / 2, 0);
    jamb.castShadow = true;
    jamb.receiveShadow = true;
    frame.add(jamb);
    const warn = new THREE.Mesh(
      new THREE.BoxGeometry(0.09, doorD3.height, 0.12), mats.get('warning'));
    warn.position.set(sx * (doorD3.width / 2 + 0.02), doorD3.height / 2, -0.42);
    frame.add(warn);
  }
  const header = new THREE.Mesh(
    new THREE.BoxGeometry(doorD3.width + 1.1, 0.55, 0.9), frameMat);
  header.position.set(0, doorD3.height + 0.27, 0);
  header.castShadow = true;
  header.receiveShadow = true;
  frame.add(header);
  const status = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.14, 0.1),
    mats.get('panelGlow'));
  status.position.set(0, doorD3.height + 0.27, -0.48);
  frame.add(status);
  frame.position.set(doorD3.center[0], 0, doorD3.center[2]);
  group.add(frame);

  const door = {
    id: 'D3',
    frame,
    statusLight: status,
    center: new THREE.Vector3(...doorD3.center),
    width: doorD3.width,
    height: doorD3.height,
    thickness: doorD3.thickness,
    axis: doorD3.axis,
  };

  // -------------------------------------------------- spawn portals ------
  const spawnPortals = [];
  const padGeo = new THREE.TorusGeometry(0.8, 0.07, 8, 24);
  const padMat = mats.get('portalPad');
  for (const [px, py, pz] of spec.spawnPortals) {
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(px, py + 0.06, pz);
    group.add(pad);
    spawnPortals.push(new THREE.Vector3(px, py, pz));
  }

  // Ceiling cable trays and a hazard-striped gantry beam for vertical rhythm.
  const beamMat = mats.get('metal');
  for (let z = 2; z <= 30; z += 7) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(40, 0.35, 0.6), beamMat);
    beam.position.set(0, 13.6, z);
    beam.castShadow = true;
    group.add(beam);
  }

  return {
    group,
    bounds: spec.bounds,
    lavaLights,
    catwalks,
    spawnPortals,
    door,
    lights,
  };
}