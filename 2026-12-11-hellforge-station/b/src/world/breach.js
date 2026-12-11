// ============================================================================
// src/world/breach.js
// Breach chamber finale. The room half torn open into the burning dimension:
//  - shell from buildRoom (basalt floor, fused walls, no flat ceiling), then
//    the floor mesh is swapped for a shaped floor with the warden's rise pit
//    cut out (the shell's floor collider stays, so nobody drops into the pit
//    while the boss climbs out of it)
//  - torn ceiling: a shaped slab with a ragged circular hole over the arena,
//    jagged metal shards hanging around the rim, AABB colliders around it
//  - sky dome through the hole: shaders/sky.frag (fetched, with an inline
//    fallback) on a BackSide sphere — the burning hell dimension itself
//  - rise pit visuals: dark shaft interior, glowing bottom, ember rim ring
//  - pulsing flesh growths (floor + ceiling), bone spires (colliders) and
//    hanging chains via the shared geometry helpers
//  - the EXIT door frame with the blinding light shaft whose glow the
//    director cranks when the boss falls (exitDoor.setGlow)
//  - boss light rig: the pit furnace, flesh-pulse fills, the exit shaft
// Exposed handles: { group, bounds, sky, risePit, exitDoor, lights }
// ============================================================================

import * as THREE from 'three';
import { LEVEL } from '../data/level.js';
import { COLORS, TUNING } from '../data/tuning.js';
import { TAU, makeRng } from '../core/loop.js';
import { buildRoom, boneSpire, chain } from './geometry.js';

// ------------------------------------------------------------- sky shader --
const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}`;

// Fallback until shaders/sky.frag arrives over fetch(): a vertical furnace
// gradient with a pulsing fire core. Same contract (uTime, vDir).
const SKY_FALLBACK_FRAG = /* glsl */`
precision highp float;
uniform float uTime;
varying vec3 vDir;
void main() {
  vec3 dir = normalize(vDir);
  float up = clamp(dir.y, -1.0, 1.0);
  vec3 color = mix(vec3(1.0, 0.4, 0.08) * 2.2, vec3(0.2, 0.03, 0.02), smoothstep(0.0, 0.7, up));
  float core = pow(max(dot(dir, normalize(vec3(0.35, 0.22, 0.9))), 0.0), 5.0);
  color += vec3(1.0, 0.55, 0.12) * core * (2.8 + 0.6 * sin(uTime * 0.6));
  gl_FragColor = vec4(color, 1.0);
}`;

export function buildBreach(ctx) {
  const { mats, physics } = ctx;
  const spec = LEVEL.breach;
  const doorD3 = LEVEL.doors[2];
  const doorExit = LEVEL.doors[3];
  const rng = makeRng(6666);

  const group = new THREE.Group();
  group.name = 'breach';

  // ------------------------------------------------------------- shell --
  const shell = buildRoom(spec, mats, physics, {
    uvTile: 3.2,
    openings: {
      south: [{ center: 0, width: doorD3.width + 0.2, height: doorD3.height }],
      north: [{ center: 0, width: doorExit.width + 0.2, height: doorExit.height }],
    },
    skipCeiling: true,
  });
  group.add(shell);

  const [x0, y0, z0] = spec.bounds.min;
  const [x1, , z1] = spec.bounds.max;
  const w = x1 - x0;
  const d = z1 - z0;

  // ------------------------------------------- floor with the rise pit --
  // Swap the shell's flat floor plane for a shaped one with a circular hole
  // over the pit. The shell already registered the full-floor collider: the
  // player and demons walk over the pit while the warden rises through it.
  const pit = spec.risePit;
  shell.remove(shell.children[0]);
  const floorShape = new THREE.Shape();
  floorShape.moveTo(x0, z0);
  floorShape.lineTo(x1, z0);
  floorShape.lineTo(x1, z1);
  floorShape.lineTo(x0, z1);
  floorShape.closePath();
  const pitHole = new THREE.Path();
  pitHole.absarc(pit.center[0], pit.center[2], pit.radius, 0, TAU, true);
  floorShape.holes.push(pitHole);
  const floorGeo = new THREE.ShapeGeometry(floorShape, 40);
  // Shape UVs are in shape coordinates: divide to world tiles.
  const fuv = floorGeo.attributes.uv;
  for (let i = 0; i < fuv.count; i++) fuv.setXY(i, fuv.getX(i) / 3.2, fuv.getY(i) / 3.2);
  const floor = new THREE.Mesh(floorGeo, mats.get('basalt'));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.001;
  floor.receiveShadow = true;
  group.add(floor);

  // ----------------------------------------------------- rise pit visuals --
  // Dark shaft interior (open cylinder, seen from above), glowing molten
  // floor at the bottom, and an ember rim ring flush with the floor.
  const shaftMat = new THREE.MeshStandardMaterial({
    color: 0x0c0705, roughness: 0.95, metalness: 0.02, side: THREE.BackSide,
    envMapIntensity: 0.1,
  });
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(pit.radius, pit.radius * 0.82, pit.depth, 28, 1, true),
    shaftMat);
  shaft.position.set(pit.center[0], -pit.depth / 2 + 0.05, pit.center[2]);
  group.add(shaft);

  const melt = new THREE.Mesh(
    new THREE.CircleGeometry(pit.radius * 0.85, 28), mats.get('fireball'));
  melt.rotation.x = -Math.PI / 2;
  melt.position.set(pit.center[0], -pit.depth + 0.35, pit.center[2]);
  group.add(melt);

  const rimRing = new THREE.Mesh(
    new THREE.TorusGeometry(pit.radius + 0.12, 0.14, 10, 44), mats.get('lavaCrustGlow'));
  rimRing.rotation.x = Math.PI / 2;
  rimRing.position.set(pit.center[0], 0.05, pit.center[2]);
  group.add(rimRing);

  const risePit = {
    center: new THREE.Vector3(pit.center[0], 0, pit.center[2]),
    radius: pit.radius,
    depth: pit.depth,
    melt,
    rim: rimRing,
    /** Crank the pit glow while the warden climbs out. */
    setGlow(k) {
      melt.material = mats.get('fireball');
    },
  };

  // ------------------------------------------------------- torn ceiling --
  // Full slab at y=26 with a ragged hole over the arena. The hole is a
  // star-ish polygon so the rim reads torn, not drilled.
  const torn = spec.tornCeiling;
  const ceilingY = spec.bounds.max[1];
  const ceilShape = new THREE.Shape();
  ceilShape.moveTo(x0, z0);
  ceilShape.lineTo(x1, z0);
  ceilShape.lineTo(x1, z1);
  ceilShape.lineTo(x0, z1);
  ceilShape.closePath();
  const holePath = new THREE.Path();
  const R = torn.holeRadius;
  const RIM = torn.rimSegments;
  for (let i = 0; i <= RIM; i++) {
    const a = (i / RIM) * TAU;
    const rr = R * (0.82 + 0.2 * Math.sin(i * 2.7 + 1.3) + 0.1 * rng());
    const hx = torn.holeCenter[0] + Math.cos(a) * rr;
    const hz = torn.holeCenter[2] + Math.sin(a) * rr;
    if (i === 0) holePath.moveTo(hx, hz);
    else holePath.lineTo(hx, hz);
  }
  holePath.closePath();
  ceilShape.holes.push(holePath);
  const ceilGeo = new THREE.ShapeGeometry(ceilShape, 4);
  const cuv = ceilGeo.attributes.uv;
  for (let i = 0; i < cuv.count; i++) cuv.setXY(i, cuv.getX(i) / 3.2, cuv.getY(i) / 3.2);
  const ceiling = new THREE.Mesh(ceilGeo, mats.get('fusedWall'));
  ceiling.rotation.x = Math.PI / 2;    // faces down into the arena
  ceiling.position.y = ceilingY;
  ceiling.receiveShadow = true;
  group.add(ceiling);

  // Colliders: four AABB slabs leaving a generous square over the hole open
  // (nobody reaches 26 m, but rockets fired straight up should still punch
  // into the sky).
  const hx = torn.holeCenter[0], hz = torn.holeCenter[2];
  const HR = R + 2;
  physics.addBox([x0, ceilingY, z0], [x1, ceilingY + 0.6, hz - HR], 'ceiling', { climbable: false });
  physics.addBox([x0, ceilingY, hz + HR], [x1, ceilingY + 0.6, z1], 'ceiling', { climbable: false });
  physics.addBox([x0, ceilingY, hz - HR], [hx - HR, ceilingY + 0.6, hz + HR], 'ceiling', { climbable: false });
  physics.addBox([hx + HR, ceilingY, hz - HR], [x1, ceilingY + 0.6, hz + HR], 'ceiling', { climbable: false });

  // Jagged shards hanging around the rim: torn plate spikes pointing in and
  // down, alternating metal and fused rock.
  const shardMetal = mats.get('metal');
  const shardRock = mats.get('basalt');
  for (let i = 0; i < RIM * 2; i++) {
    const a = (i / (RIM * 2)) * TAU;
    const rr = R * (0.95 + rng() * 0.12);
    const shard = new THREE.Mesh(
      new THREE.ConeGeometry(0.5 + rng() * 0.8, 1.6 + rng() * 2.6, 4 + (i % 2) * 2),
      i % 2 ? shardMetal : shardRock);
    shard.position.set(
      hx + Math.cos(a) * rr, ceilingY - 0.7 - rng() * 0.5,
      hz + Math.sin(a) * rr);
    shard.rotation.set(
      Math.PI + (rng() - 0.5) * 0.7,   // points down
      rng() * TAU,
      Math.sin(a) * 0.5);
    shard.castShadow = true;
    group.add(shard);
  }

  // ---------------------------------------------------------- sky dome --
  const skyUniforms = { uTime: { value: 0 } };
  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FALLBACK_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(150, 32, 20), skyMat);
  sky.position.set(hx, 0, hz);
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  group.add(sky);

  // Fetch the real sky shader; the fallback keeps the room burning meanwhile.
  fetch('shaders/sky.frag')
    .then((res) => {
      if (!res.ok) throw new Error('sky.frag HTTP ' + res.status);
      return res.text();
    })
    .then((src) => {
      skyMat.fragmentShader = src;
      skyMat.needsUpdate = true;
    })
    .catch((err) => {
      console.warn('[breach] sky.frag unavailable, fallback sky:', err);
    });

  // ------------------------------------------------------ flesh growths --
  const fleshMat = mats.get('flesh');
  for (const fg of spec.fleshGrowths) {
    const blob = new THREE.Group();
    const blobs = 4 + Math.floor(rng() * 3);
    for (let i = 0; i < blobs; i++) {
      const s = fg.scale * (0.45 + rng() * 0.55);
      const ball = new THREE.Mesh(new THREE.SphereGeometry(s, 14, 12), fleshMat);
      ball.position.set(
        (rng() - 0.5) * fg.scale * 1.1,
        s * (fg.ceiling ? -0.4 : 0.55),
        (rng() - 0.5) * fg.scale * 1.1);
      ball.scale.y = 0.7 + rng() * 0.4;
      ball.castShadow = true;
      ball.receiveShadow = true;
      blob.add(ball);
    }
    // Bone ribs piercing the mass.
    for (let i = 0; i < 3; i++) {
      const rib = new THREE.Mesh(
        new THREE.ConeGeometry(0.1 * fg.scale, fg.scale * (0.9 + rng() * 0.8), 6),
        mats.get('bone'));
      const ra = rng() * TAU;
      rib.position.set(Math.cos(ra) * fg.scale * 0.5, fg.scale * 0.4, Math.sin(ra) * fg.scale * 0.5);
      rib.rotation.set((rng() - 0.5) * 1.4, rng() * TAU, (rng() - 0.5) * 1.4);
      rib.castShadow = true;
      blob.add(rib);
    }
    blob.position.set(fg.pos[0], fg.ceiling ? ceilingY - 0.5 : fg.pos[1], fg.pos[2]);
    if (fg.ceiling) blob.rotation.x = Math.PI;
    group.add(blob);
    if (!fg.ceiling) {
      physics.addBox(
        [fg.pos[0] - fg.scale * 0.9, 0, fg.pos[2] - fg.scale * 0.9],
        [fg.pos[0] + fg.scale * 0.9, fg.scale * 1.4, fg.pos[2] + fg.scale * 0.9],
        'wall', { climbable: false });
    }
  }

  // ------------------------------------------------------- bone + chains --
  for (const sp of spec.boneSpires) {
    group.add(boneSpire(mats, sp, physics));
  }
  for (const ch of spec.chains) {
    group.add(chain(mats, ch));
  }

  // ----------------------------------------------------- EXIT door + light --
  // Frame, sealed slab recess (the moving slab itself is owned by Level) and
  // the blinding shaft: a big emissive plane plus its dedicated point light,
  // both dark until the boss dies, then cranked by the director.
  const frame = new THREE.Group();
  frame.name = 'doorFrame_EXIT';
  const frameMat = mats.get('metal');
  const jambGeo = new THREE.BoxGeometry(0.6, doorExit.height + 0.6, 1.1);
  for (const sx of [-1, 1]) {
    const jamb = new THREE.Mesh(jambGeo, frameMat);
    jamb.position.set(sx * (doorExit.width / 2 + 0.3), (doorExit.height + 0.6) / 2, 0);
    jamb.castShadow = true;
    jamb.receiveShadow = true;
    frame.add(jamb);
  }
  const header = new THREE.Mesh(
    new THREE.BoxGeometry(doorExit.width + 1.2, 0.6, 1.1), frameMat);
  header.position.set(0, doorExit.height + 0.3, 0);
  header.castShadow = true;
  header.receiveShadow = true;
  frame.add(header);
  frame.position.set(doorExit.center[0], 0, doorExit.center[2]);
  group.add(frame);

  // The light shaft: seated behind the door plane, aimed into the room.
  const shaftGlowMat = mats.get('exitLight').clone();
  shaftGlowMat.emissiveIntensity = 0.02;
  const glowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(doorExit.width * 0.92, doorExit.height * 0.94),
    shaftGlowMat);
  glowPlane.position.set(doorExit.center[0], doorExit.height / 2, doorExit.center[2] - 0.35);
  glowPlane.rotation.y = Math.PI;      // faces -z back into the chamber
  group.add(glowPlane);

  const shaftLight = new THREE.PointLight(COLORS.exitLight, 0, 34, 2);
  shaftLight.position.set(doorExit.center[0], doorExit.height / 2 + 1, doorExit.center[2] - 2.2);
  group.add(shaftLight);

  const exitDoor = {
    id: 'EXIT',
    frame,
    glowPlane,
    light: shaftLight,
    center: new THREE.Vector3(...doorExit.center),
    width: doorExit.width,
    height: doorExit.height,
    thickness: doorExit.thickness,
    axis: doorExit.axis,
    _glow: 0,
    /**
     * Ramp the blinding shaft. k: 0 = sealed and dark, 1 = fully open,
     * > 1 (the director's 2.2) pushes the emissive past white for bloom.
     */
    setGlow(k) {
      this._glow = Math.max(0, k);
      shaftGlowMat.emissiveIntensity =
        0.02 + this._glow * TUNING.doors.exitGlowIntensity / 22;
      shaftLight.intensity = this._glow * 240;
    },
    get glow() { return this._glow; },
  };
  exitDoor.setGlow(0);

  // --------------------------------------------------------- light rig --
  const lights = [];
  for (const entry of spec.lightRig) {
    // The exit-shaft descriptor entry is realised by exitDoor's own light.
    if (entry.color === 'exitLight') continue;
    const light = new THREE.PointLight(
      COLORS[entry.color] ?? entry.color, entry.intensity, entry.dist, 2);
    light.position.set(...entry.pos);
    // The pit furnace is the room's shadow-caster.
    if (entry.intensity >= 200) {
      light.castShadow = true;
      light.shadow.mapSize.set(1024, 1024);
      light.shadow.bias = -0.006;
      light.shadow.camera.near = 0.5;
    }
    group.add(light);
    lights.push({ light, base: entry.intensity, flicker: entry.flicker, lava: !!entry.lava });
  }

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

  // Fused wall dressing: lava-seep strips bleeding down the fused walls.
  for (let i = 0; i < 10; i++) {
    const sx = rng() < 0.5 ? -25.9 : 25.9;
    const h = 3 + rng() * 9;
    const seep = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, h, 0.16 + rng() * 0.4), mats.get('lavaCrustGlow'));
    seep.position.set(sx, h / 2 + 0.5, 36 + rng() * 46);
    group.add(seep);
  }

  return {
    group,
    bounds: spec.bounds,
    sky: { mesh: sky, uniforms: skyUniforms },
    risePit,
    exitDoor,
    lights,
    spawnPortals,
  };
}