// ============================================================================
// src/world/reactor.js
// Reactor hall arena. The first big combat room:
//  - shell from buildRoom (panel walls, metal floor, D1 opening south / D2
//    opening north) with the D2 door frame and status strip
//  - central reactor column (r=2.6, h=12) wrapped in three emissive core
//    rings; molten veins crack outwards from its base across the floor as
//    lava-shader strips
//  - ring catwalk at 4.6 m with a dramatic gap, twin access stairs and
//    railings; every segment registered as a floor collider
//  - cover crates from LEVEL.reactor.cover with colliders
//  - light rig from the descriptor: cold panel lights up high, flickering
//    lava glow low; the two nearest the vein field breathe hardest
//  - teleport portal pads for the spawner
// Exposed handles: { group, bounds, cover, spawnPortals, lights, door }
// ============================================================================

import * as THREE from 'three';
import { LEVEL } from '../data/level.js';
import { COLORS } from '../data/tuning.js';
import { TAU, makeRng } from '../core/loop.js';
import { buildRoom } from './geometry.js';

// Shared stair builder: solid stacked steps climbing from the floor so the
// capsule step-up (0.55 m) walks them naturally. dir is a unit xz direction.
function buildSteps(mats, physics, group, start, dir, topY, width, steps = 10) {
  const stepMat = mats.get('grating');
  const frameMat = mats.get('rust');
  const rise = topY / steps;
  const run = 1.05;
  const yaw = Math.atan2(dir[0], dir[2]);
  for (let k = 0; k < steps; k++) {
    const h = rise * (k + 1);
    const cx = start[0] + dir[0] * run * (k + 0.5);
    const cz = start[2] + dir[2] * run * (k + 0.5);
    const box = new THREE.Mesh(new THREE.BoxGeometry(width, h, run + 0.06), stepMat);
    box.position.set(cx, h / 2, cz);
    box.rotation.y = yaw;
    box.castShadow = true;
    box.receiveShadow = true;
    group.add(box);
    // Under-frame lip so steps read as structure, not stacked slabs.
    const lip = new THREE.Mesh(new THREE.BoxGeometry(width + 0.1, 0.08, 0.1), frameMat);
    lip.position.set(cx, h - 0.03, cz - 0);   // hidden inside; visual at edges
    lip.rotation.y = yaw;
    lip.position.add(new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(0));
    group.add(lip);
    // Axis-aligned collider around the rotated step (stairs run axis-aligned
    // in this room, so the AABB stays tight).
    const hw = width / 2;
    const minX = Math.min(cx - hw, cx + hw), maxX = Math.max(cx - hw, cx + hw);
    const minZ = Math.min(cz - run / 2, cz + run / 2), maxZ = Math.max(cz - run / 2, cz + run / 2);
    if (Math.abs(dir[0]) > Math.abs(dir[2])) {
      physics.addBox([cx - run / 2, 0, cz - hw], [cx + run / 2, h, cz + hw], 'floor', { climbable: false });
    } else {
      physics.addBox([minX, 0, minZ], [maxX, h, maxZ], 'floor', { climbable: false });
    }
  }
}

export function buildReactor(ctx) {
  const { mats, physics } = ctx;
  const spec = LEVEL.reactor;
  const doorD1 = LEVEL.doors[0];
  const doorD2 = LEVEL.doors[1];
  const rng = makeRng(4242);

  const group = new THREE.Group();
  group.name = 'reactor';

  // ------------------------------------------------------------- shell --
  const shell = buildRoom(spec, mats, physics, {
    uvTile: 3,
    openings: {
      south: [{ center: 0, width: doorD1.width + 0.2, height: doorD1.height }],
      north: [{ center: 0, width: doorD2.width + 0.2, height: doorD2.height }],
    },
  });
  group.add(shell);

  // ----------------------------------------------------- reactor column --
  const col = spec.reactorColumn;
  const colGroup = new THREE.Group();
  colGroup.name = 'reactorColumn';
  const column = new THREE.Mesh(
    new THREE.CylinderGeometry(col.radius, col.radius * 1.06, col.height, 20, 1),
    mats.get('metal'));
  column.position.y = col.height / 2;
  column.castShadow = true;
  column.receiveShadow = true;
  colGroup.add(column);

  // Armoured bands breaking up the column silhouette.
  const bandMat = mats.get('rust');
  for (const by of [1.4, 6.8, 10.4]) {
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(col.radius * 1.09, col.radius * 1.09, 0.5, 20),
      bandMat);
    band.position.y = by;
    band.castShadow = true;
    colGroup.add(band);
  }

  // Emissive core rings: the reactor's heartbeat, wrapped in guard ribs.
  const coreMat = mats.get('panelGlow');
  for (const cy of col.coreRingHeights) {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(col.radius + 0.12, 0.16, 10, 36), coreMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = cy;
    colGroup.add(ring);
    // Dark housing ring behind the glow so the strip reads inset.
    const housing = new THREE.Mesh(
      new THREE.TorusGeometry(col.radius + 0.1, 0.26, 8, 36), bandMat);
    housing.rotation.x = Math.PI / 2;
    housing.position.y = cy;
    housing.castShadow = true;
    colGroup.add(housing);
  }

  // Vertical conduit pipes hugging the column.
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + 0.4;
    const conduit = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.12, col.height * 0.94, 8),
      mats.get('pipe'));
    conduit.position.set(
      Math.cos(a) * (col.radius + 0.28), col.height / 2,
      Math.sin(a) * (col.radius + 0.28));
    conduit.castShadow = true;
    colGroup.add(conduit);
  }
  colGroup.position.set(col.center[0], 0, col.center[2]);
  group.add(colGroup);
  physics.addBox(
    [col.center[0] - col.radius - 0.3, 0, col.center[2] - col.radius - 0.3],
    [col.center[0] + col.radius + 0.3, col.height, col.center[2] + col.radius + 0.3],
    'wall', { climbable: true });

  // ---------------------------------------------------- molten veins ----
  // Lava-shader strips radiating from the column base. Each strip fades at
  // its uv edges (the lava shader handles the melt-off), so they blend into
  // the metal floor. Slight y stagger avoids z-fighting between neighbours.
  const veinMat = mats.get('lava');
  for (let i = 0; i < col.veinSpokes; i++) {
    const a = (i / col.veinSpokes) * TAU + rng() * 0.5;
    const len = col.veinLength * (0.6 + rng() * 0.4);
    const wid = 0.9 + rng() * 0.9;
    const geo = new THREE.PlaneGeometry(wid, len, 1, 4);
    // Wander the strip vertices so the veins crawl, not ruler-straight.
    const pos = geo.attributes.position;
    const wander = rng() * 6;
    for (let v = 0; v < pos.count; v++) {
      const yy = pos.getY(v);
      pos.setX(v, pos.getX(v) + Math.sin(yy * 0.9 + wander) * 0.5);
    }
    geo.computeVertexNormals();
    const vein = new THREE.Mesh(geo, veinMat);
    vein.rotation.x = -Math.PI / 2;
    vein.rotation.z = -a;
    const r0 = col.radius + 0.2 + len / 2;
    vein.position.set(
      col.center[0] + Math.cos(a) * r0, 0.035 + i * 0.004,
      col.center[2] + Math.sin(a) * r0);
    group.add(vein);
  }
  // Ember crack glow ringing the column base where the veins spring from.
  const baseGlow = new THREE.Mesh(
    new THREE.TorusGeometry(col.radius + 0.35, 0.1, 8, 40),
    mats.get('lavaCrustGlow'));
  baseGlow.rotation.x = Math.PI / 2;
  baseGlow.position.set(col.center[0], 0.06, col.center[2]);
  group.add(baseGlow);

  // ------------------------------------------------------ ring catwalk --
  const cw = spec.catwalk;
  const grate = mats.get('grating');
  const railMat = mats.get('rust');
  const midR = (cw.radiusInner + cw.radiusOuter) / 2;
  const deckW = cw.radiusOuter - cw.radiusInner;
  const arcSpan = cw.arcEnd - cw.arcStart;
  const SEGS = 22;
  const dAng = arcSpan / SEGS;
  for (let s = 0; s < SEGS; s++) {
    const a0 = cw.arcStart + dAng * s;
    const a = a0 + dAng / 2;
    const chord = 2 * midR * Math.sin(dAng / 2) + 0.12;
    const cx = col.center[0] + Math.cos(a) * midR;
    const cz = col.center[2] + Math.sin(a) * midR;
    // Each segment's long axis must lie along the ring TANGENT
    // (-sin a, cos a). A box's local +z maps to (sin yaw, cos yaw) after a
    // rotation.y of yaw, so yaw = -a. (The previous yaw pointed every deck
    // and rail RADIALLY, turning the walkway into a fan of floating planks
    // and sticks around the column.)
    const yaw = Math.atan2(-Math.sin(a), Math.cos(a));

    // Deck segment.
    const deck = new THREE.Mesh(new THREE.BoxGeometry(deckW, 0.14, chord), grate);
    deck.position.set(cx, cw.height - 0.07, cz);
    deck.rotation.y = yaw;
    deck.castShadow = true;
    deck.receiveShadow = true;
    group.add(deck);
    // Support spine under the deck.
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.3, chord), railMat);
    spine.position.set(cx, cw.height - 0.28, cz);
    spine.rotation.y = yaw;
    group.add(spine);

    // Railings: top + mid rail on both edges, posts every other segment.
    const latX = Math.cos(a), latZ = Math.sin(a);
    for (const edge of [-1, 1]) {
      const er = midR + edge * (deckW / 2 - 0.07);
      for (const ry of [cw.railHeight, cw.railHeight * 0.5]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.07, chord), railMat);
        rail.position.set(
          col.center[0] + latX * er, cw.height + ry,
          col.center[2] + latZ * er);
        rail.rotation.y = yaw;
        group.add(rail);
      }
      if (s % 2 === 0) {
        const post = new THREE.Mesh(
          new THREE.BoxGeometry(0.08, cw.railHeight, 0.08), railMat);
        post.position.set(
          col.center[0] + latX * er, cw.height + cw.railHeight / 2,
          col.center[2] + latZ * er);
        group.add(post);
      }
    }

    // AABB collider per segment: extent along x/z combines the tangential
    // chord with the radial deck width, so the box hugs the rotated deck.
    const half = chord / 2 + 0.1;
    const halfW = deckW / 2 + 0.05;
    const ex = Math.abs(Math.sin(a)) * half + Math.abs(Math.cos(a)) * halfW;
    const ez = Math.abs(Math.cos(a)) * half + Math.abs(Math.sin(a)) * halfW;
    physics.addBox(
      [cx - ex, cw.height - 0.5, cz - ez],
      [cx + ex, cw.height, cz + ez], 'floor', { climbable: false });
  }

  // Twin stairs filling the arc gap: one on the east side, one on the west.
  buildSteps(mats, physics, group,
    [col.center[0] + 11.6, 0, col.center[2] + 2.4], [0, -1], cw.height, 2.2);
  buildSteps(mats, physics, group,
    [col.center[0] - 11.6, 0, col.center[2] - 2.4], [0, 1], cw.height, 2.2);

  // ------------------------------------------------------------ cover --
  const cover = [];
  const crateMat = mats.get('crate');
  for (const [x, z, w, d, h, yaw] of spec.cover) {
    const crate = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), crateMat);
    crate.position.set(x, h / 2, z);
    crate.rotation.y = yaw;
    crate.castShadow = true;
    crate.receiveShadow = true;
    group.add(crate);
    // Hazard corner strip so cover reads in the heat haze.
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(w * 0.9, 0.09, 0.06), mats.get('warning'));
    strip.position.set(x, h - 0.12, z + d / 2 + 0.001);
    strip.rotation.y = yaw;
    group.add(strip);
    const collider = physics.addBox(
      [x - w / 2 - 0.1, 0, z - d / 2 - 0.1],
      [x + w / 2 + 0.1, h, z + d / 2 + 0.1], 'wall', { climbable: false });
    cover.push({ mesh: crate, collider });
  }

  // --------------------------------------------------------- light rig --
  const lights = [];
  for (const entry of spec.lightRig) {
    const light = new THREE.PointLight(
      COLORS[entry.color] ?? entry.color, entry.intensity, entry.dist, 2);
    light.position.set(...entry.pos);
    // Only the two biggest flames cast shadows; the rest are fill so the
    // arena never stacks more shadow maps than the budget allows.
    if (entry.intensity >= 100 && !entry.lava) {
      light.castShadow = true;
      light.shadow.mapSize.set(1024, 1024);
      light.shadow.bias = -0.005;
      light.shadow.camera.near = 0.4;
    }
    group.add(light);
    lights.push({ light, base: entry.intensity, flicker: entry.flicker, lava: !!entry.lava });
  }
  const ambient = new THREE.AmbientLight(
    COLORS[spec.ambientLight?.color ?? 'panelGlowDim'] ?? 0x2a6c85,
    spec.ambientLight?.intensity ?? 0.35);
  group.add(ambient);

  // ------------------------------------------------------- D2 door frame --
  const frame = new THREE.Group();
  frame.name = 'doorFrame_D2';
  const frameMat = mats.get('metal');
  const jambGeo = new THREE.BoxGeometry(0.5, doorD2.height + 0.5, 0.9);
  for (const sx of [-1, 1]) {
    const jamb = new THREE.Mesh(jambGeo, frameMat);
    jamb.position.set(sx * (doorD2.width / 2 + 0.25), (doorD2.height + 0.5) / 2, 0);
    jamb.castShadow = true;
    jamb.receiveShadow = true;
    frame.add(jamb);
    const warn = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, doorD2.height, 0.12), mats.get('warning'));
    warn.position.set(sx * (doorD2.width / 2 + 0.02), doorD2.height / 2, -0.42);
    frame.add(warn);
  }
  const header = new THREE.Mesh(
    new THREE.BoxGeometry(doorD2.width + 1.0, 0.5, 0.9), frameMat);
  header.position.set(0, doorD2.height + 0.25, 0);
  header.castShadow = true;
  header.receiveShadow = true;
  frame.add(header);
  const status = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.14, 0.1),
    mats.get('panelGlow'));
  status.position.set(0, doorD2.height + 0.25, -0.48);
  frame.add(status);
  frame.position.set(doorD2.center[0], 0, doorD2.center[2]);
  group.add(frame);

  const door = {
    id: 'D2',
    frame,
    statusLight: status,
    center: new THREE.Vector3(...doorD2.center),
    width: doorD2.width,
    height: doorD2.height,
    thickness: doorD2.thickness,
    axis: doorD2.axis,
  };

  // -------------------------------------------------- spawn portals ------
  const spawnPortals = [];
  const padGeo = new THREE.TorusGeometry(0.8, 0.07, 8, 24);
  const padMat = mats.get('lavaCrustGlow');
  for (const [px, py, pz] of spec.spawnPortals) {
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(px, 0.06, pz);
    group.add(pad);
    spawnPortals.push(new THREE.Vector3(px, py, pz));
  }

  // Wall trim runs on the long east/west walls, clear of the door openings.
  // (Rebuilt inline: two glow strips + ribs, matching panelWall's language.)
  const trimMat = mats.get('panelGlow');
  const ribMat = mats.get('metal');
  for (const sx of [-1, 1]) {
    for (const sy of [2.2, 8.6]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, 34), trimMat);
      strip.position.set(sx * 17.94, sy, -26);
      group.add(strip);
    }
    for (let z = -42; z <= -10; z += 5.4) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.12, 12, 0.16), ribMat);
      rib.position.set(sx * 17.9, 6, z);
      group.add(rib);
    }
  }

  return {
    group,
    bounds: spec.bounds,
    cover,
    spawnPortals,
    lights,
    door,
    column: colGroup,
  };
}