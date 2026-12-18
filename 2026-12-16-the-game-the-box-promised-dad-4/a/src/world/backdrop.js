// HOME BY SIX — the deep layers behind the action, so that the screen is never empty or dark.
//
// From back to front: the shader sky dome (sun, clouds, painted smoke), the neon red and blue grid
// plane running to the horizon (it is also the ground of the far city), three city layers of
// instanced domes and stepped towers tinted by distance, smoke columns, searchlights, far palms,
// drifting Halcyon drone swarms, a shadow catcher for the lower city and a foreground layer
// (railings, pipes, kerbs and hanging fronds) that hugs the edges of the picture.
// Distant explosions go off by themselves every few seconds (cfg.blastEvery) and on request.
//
// setTheme(id) takes a level theme ('esplanade' | 'stacks' | 'grid' | 'arena') and reads the
// `backdrop` record of that level; colours blend over, positions change at once.

import * as THREE from 'three';
import { LAYERS, PALETTE } from '../data/config.js';
import { LEVELS } from '../data/levels.js';
import { RNG, TAU, clamp } from '../core/engine.js';
import { SKY_SHADER, GRID_SHADER, BEAM_SHADER, NOISE_GLSL } from '../render/shaders.js';
import { tex } from '../render/textures.js';
import { MAT, makePBR } from '../render/materials.js';
import { roundedBox, domeShell, ellipsoid, cylinder, lathe, scaleUV, worldUV, deform, mergeGeos } from '../render/geo.js';
import { frondGeo } from './props.js';

const EXTRA = {
  esplanade: { towerScale: 1.0, emissive: 0.9, fg: 'rail', fronds: true, cell: 4, palms: 1, droneAlt: 16 },
  stacks: { towerScale: 2.3, emissive: 1.6, fg: 'pipe', fronds: false, cell: 5, palms: 0.4, droneAlt: 36 },
  grid: { towerScale: 1.25, emissive: 2.4, fg: 'kerb', fronds: true, cell: 4, palms: 1, droneAlt: 14 },
  arena: { towerScale: 1.4, emissive: 2.0, fg: 'kerb', fronds: false, cell: 4, palms: 0.8, droneAlt: 16 }
};

const CITY = [
  { z: LAYERS.city1, zj: 14, step: 10, size: 1.0 },
  { z: LAYERS.city2, zj: 22, step: 15, size: 1.5 },
  { z: LAYERS.city3, zj: 30, step: 22, size: 2.3 }
];
const CITY_X0 = -300, CITY_X1 = 480;
const BLAST_Z = [LAYERS.far, LAYERS.mid, LAYERS.city1];
const MAX_DRONES = 48;
const FG_N = 10, FG_SEG = 3;

const SMOKE_VERT = /* glsl */ `
varying vec2 vUv;
varying float vSeed;
void main() {
  vUv = uv;
  vSeed = modelMatrix[3].x * 0.037 + modelMatrix[3].z * 0.011;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SMOKE_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uSmoke;
uniform vec3 uFire;
uniform float uAmount;
varying vec2 vUv;
varying float vSeed;
${NOISE_GLSL}
void main() {
  float y = vUv.y;
  float sway = (fbm(vec2(y * 2.0 + vSeed, uTime * 0.05)) - 0.5) * y;
  float x = (vUv.x - 0.5) * 2.0 - sway * 0.9;
  float width = mix(0.14, 0.8, pow(y, 0.7));
  float core = 1.0 - smoothstep(width * 0.35, width, abs(x));
  float n = fbm(vec2(x * 2.2 + vSeed * 3.1, y * 5.0 - uTime * 0.22));
  float n2 = fbm(vec2(x * 5.0 - vSeed, y * 11.0 - uTime * 0.4));
  float d = core * smoothstep(0.3, 0.72, n * 0.7 + n2 * 0.4 + core * 0.3);
  d *= smoothstep(0.0, 0.03, y) * (1.0 - smoothstep(0.55, 1.0, y));
  vec3 col = uSmoke * (0.7 + 0.9 * n2);
  col = mix(col, uFire * 2.2, exp(-y * 10.0) * 0.9);
  gl_FragColor = vec4(col, clamp(d, 0.0, 1.0) * uAmount);
}
`;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _v = new THREE.Vector3();
const _c = new THREE.Color();

const wrapX = (x, c, span) => c + ((((x - c + span / 2) % span) + span) % span) - span / 2;
const moved = (geo, x, y, z) => geo.translate(x, y, z);

function flatUV(geo, u, v) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u, v);
  return geo;
}

function xCyl(r, len, seg = 10) {
  const g = cylinder(r, r, len, seg);
  g.rotateZ(Math.PI / 2);
  return g;
}

// A stepped tower in metres with the window texture laid out floor by floor.
function cityTowerGeo(levels, w, d, bodyH) {
  const parts = [];
  let y = 0, tw = w, td = d;
  for (let i = 0; i < levels; i++) {
    const t = i / levels;
    const th = (bodyH / levels) * (1.15 - 0.3 * t);
    tw = w * (1 - 0.68 * t);
    td = d * (1 - 0.6 * t);
    const floors = Math.max(1, Math.round(th / 3.5));
    const body = roundedBox(tw, th, td, 0.25, 1);
    body.translate(0, th / 2, 0);
    worldUV(body, (th / floors) * 4);
    body.translate(0, y, 0);
    parts.push(body, flatUV(moved(roundedBox(tw + 1, 0.5, td + 1, 0.15, 1), 0, y + th + 0.1, 0), 0.11, 0.02));
    y += th;
  }
  parts.push(flatUV(moved(domeShell(Math.min(tw, td) * 0.36, 0.8, 12, 0), 0, y + 0.3, 0), 0.11, 0.02));
  parts.push(flatUV(moved(cylinder(0.1, 0.22, 6, 6), 0, y + 4.5, 0), 0.11, 0.02));
  return mergeGeos(parts);
}

export class Backdrop {
  constructor(game) {
    const gfx = game && game.gfx;
    if (!gfx) throw new Error('Backdrop: game.gfx is required');
    this.game = game;
    this.scene = gfx.scene;
    this.camera = gfx.camera;
    this.root = new THREE.Group();
    this.root.name = 'backdrop';
    this.scene.add(this.root);

    this.theme = null;
    this.cfg = null;
    this.groundY = 0;
    this.visible = true;
    this.autoBlasts = true;
    this._extra = EXTRA.esplanade;
    this._rng = new RNG(4471);
    this._cols = [];
    this._mats = [];
    this._n = {};
    for (const k of ['sunSize', 'sunGlow', 'cloud', 'smoke', 'stars', 'grid', 'emissive']) this._n[k] = { v: 0, t: 0 };
    this._sunT = new THREE.Vector3(0.4, 0.2, -0.9).normalize();
    this._gridMul = 1;
    this._searchN = 0;
    this._droneN = 0;
    this._palmN = 0;
    this._blast = 0;
    this._blastT = 1.5;
    this._blastK = 0;
    this._time = 0;
    this._camX = 0;
    this._camY = 0;
    this._fgOn = true;

    this._buildSky();
    this._buildGround();
    this._buildCity();
    this._buildPalms();
    this._buildSmoke();
    this._buildSearchlights();
    this._buildDrones();
    this._buildForeground();
    this.setTheme('esplanade', { instant: true });
  }

  _own(mat) {
    this._mats.push(mat);
    return mat;
  }

  _col(color) {
    const e = { c: color, t: color.clone() };
    this._cols.push(e);
    return e;
  }

  // ---------------------------------------------------------------- construction
  _buildSky() {
    const u = SKY_SHADER.uniforms();
    this.skyU = u;
    const mat = this._own(new THREE.ShaderMaterial({
      uniforms: u, vertexShader: SKY_SHADER.vertexShader, fragmentShader: SKY_SHADER.fragmentShader,
      side: THREE.BackSide, depthWrite: false
    }));
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(800, 32, 20), mat);
    this.sky.name = 'sky';
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -100;
    this.scene.add(this.sky);
    this._k = {
      zenith: this._col(u.uZenith.value), horizon: this._col(u.uHorizon.value), haze: this._col(u.uGround.value),
      sun: this._col(u.uSunColor.value), cloudLit: this._col(u.uCloudLit.value), cloudShade: this._col(u.uCloudShade.value),
      smoke: this._col(u.uSmokeColor.value), fire: this._col(u.uFireGlow.value)
    };
  }

  _buildGround() {
    const u = GRID_SHADER.uniforms();
    this.gridU = u;
    u.uBaseAlpha.value = 1;
    const mat = this._own(new THREE.ShaderMaterial({
      uniforms: u, vertexShader: GRID_SHADER.vertexShader, fragmentShader: GRID_SHADER.fragmentShader,
      transparent: true, depthWrite: false
    }));
    const geo = new THREE.PlaneGeometry(2400, 1000);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0, -460);
    this.grid = new THREE.Mesh(geo, mat);
    this.grid.name = 'neonGrid';
    this.grid.frustumCulled = false;
    this.grid.renderOrder = -50;
    this.root.add(this.grid);
    this._k.gridA = this._col(u.uColorA.value);
    this._k.gridB = this._col(u.uColorB.value);
    this._k.gridBase = this._col(u.uBaseColor.value);
    this._k.gridHorizon = this._col(u.uHorizonColor.value);

    // the lower city has no lit floor of its own: this plane only catches shadows
    const sg = new THREE.PlaneGeometry(280, 96);
    sg.rotateX(-Math.PI / 2);
    sg.translate(0, 0, -42);
    const sm = this._own(new THREE.ShadowMaterial({ color: 0x1a0f3a, opacity: 0.32 }));
    sm.depthWrite = false;
    this.shadowPlane = new THREE.Mesh(sg, sm);
    this.shadowPlane.receiveShadow = true;
    this.shadowPlane.frustumCulled = false;
    this.shadowPlane.renderOrder = -40;
    this.root.add(this.shadowPlane);
  }

  _buildCity() {
    const rng = new RNG(8128);
    const domeGeo = scaleUV(domeShell(1, 0.72, 20, 0.07), 6, 2);
    const towerGeos = [cityTowerGeo(4, 14, 11, 28), cityTowerGeo(6, 10, 9, 36)];
    const gold = new THREE.Color(0xffc24a), pale = new THREE.Color(0xffffff);
    this.layers = [];
    for (let li = 0; li < CITY.length; li++) {
      const def = CITY[li];
      const towerMat = this._own(makePBR({ color: 0xb9a4ee, map: tex('towerWall'), emissiveMap: tex('windows'), emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.85 }));
      const domeMat = this._own(makePBR({ color: 0xd8ccf6, map: tex('domeTile'), roughness: 0.4, metalness: 0.1 }));
      towerMat.fog = false;
      domeMat.fog = false;
      const lists = [[], [], []];
      for (let x = CITY_X0; x < CITY_X1; x += def.step * rng.range(0.7, 1.3)) {
        const kind = rng.chance(0.45) ? 0 : rng.chance(0.55) ? 1 : 2;
        lists[kind].push({
          x: x + rng.range(-2, 2), z: def.z + rng.range(-def.zj, def.zj), s: def.size * rng.range(0.75, 1.35),
          sy: rng.range(0.8, 1.4), rot: rng.range(-0.3, 0.3), r: rng.range(5, 9), gold: rng.chance(0.55)
        });
      }
      const meshes = [];
      for (let kind = 0; kind < 3; kind++) {
        const list = lists[kind];
        const im = new THREE.InstancedMesh(kind === 0 ? domeGeo : towerGeos[kind - 1], kind === 0 ? domeMat : towerMat, Math.max(1, list.length));
        for (let i = 0; i < list.length; i++) {
          const o = list[i];
          _q.setFromEuler(_e.set(0, o.rot, 0));
          if (kind === 0) _s.set(o.r * o.s, o.r * o.s * (o.gold ? 0.8 : 1.05), o.r * o.s);
          else _s.set(o.s, o.s * o.sy, o.s);
          im.setMatrixAt(i, _m.compose(_p.set(o.x, 0, o.z), _q, _s));
          if (kind === 0) im.setColorAt(i, o.gold ? gold : pale);
        }
        im.count = list.length;
        im.castShadow = false;
        im.receiveShadow = false;
        im.instanceMatrix.needsUpdate = true;
        im.name = 'city' + li + (kind === 0 ? 'Domes' : 'Towers');
        this.root.add(im);
        meshes.push(im);
      }
      this.layers.push({ meshes, towerMat, domeMat, tower: this._col(towerMat.color), dome: this._col(domeMat.color) });
    }
  }

  _buildPalms() {
    const h = 10, lean = 1.6;
    const trunk = scaleUV(lathe([[0.5, 0], [0.34, 0.5], [0.2, h], [0, h]], 8), 2, 5);
    deform(trunk, (v) => {
      const t = clamp(v.y / h, 0, 1);
      v.x += lean * t * t;
    });
    const fr = new RNG(77);
    const fronds = [];
    for (let i = 0; i < 9; i++) {
      fronds.push(moved(frondGeo(4.2 * fr.range(0.85, 1.1), 1.7, i % 3 === 0 ? 1.1 : fr.range(0.35, 0.8), fr.range(1.5, 2.1), (i / 9) * TAU + fr.range(-0.2, 0.2)), lean, h, 0));
    }
    const crown = mergeGeos(fronds);
    const rng = new RNG(606);
    const list = [];
    for (let x = -280; x < 460; x += rng.range(12, 24)) list.push({ x, z: LAYERS.far - rng.range(-4, 22), s: rng.range(1.1, 1.8), rot: rng.range(0, TAU) });
    this.palmTrunks = new THREE.InstancedMesh(trunk, MAT.palmTrunk, list.length);
    this.palmCrowns = new THREE.InstancedMesh(crown, MAT.palmFrond, list.length);
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      _q.setFromEuler(_e.set(0, o.rot, 0));
      _m.compose(_p.set(o.x, 0, o.z), _q, _s.setScalar(o.s));
      this.palmTrunks.setMatrixAt(i, _m);
      this.palmCrowns.setMatrixAt(i, _m);
    }
    this._palmMax = list.length;
    for (const im of [this.palmTrunks, this.palmCrowns]) {
      im.castShadow = false;
      im.receiveShadow = false;
      im.frustumCulled = false;
      im.name = 'farPalms';
      this.root.add(im);
    }
  }

  _buildSmoke() {
    this.smokeU = {
      uTime: { value: 0 }, uSmoke: { value: this.skyU.uSmokeColor.value }, uFire: { value: this.skyU.uFireGlow.value }, uAmount: { value: 0.8 }
    };
    const mat = this._own(new THREE.ShaderMaterial({ uniforms: this.smokeU, vertexShader: SMOKE_VERT, fragmentShader: SMOKE_FRAG, transparent: true, depthWrite: false }));
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.translate(0, 0.5, 0);
    const rng = new RNG(303);
    this.smokes = [];
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(-150 + i * 110 + rng.range(-25, 25), 0, -70 - (i % 3) * 45 - rng.range(0, 12));
      m.scale.set(rng.range(22, 34), rng.range(70, 120), 1);
      m.renderOrder = -20;
      m.name = 'smokeColumn';
      this.root.add(m);
      this.smokes.push(m);
    }
  }

  _buildSearchlights() {
    const u = BEAM_SHADER.uniforms();
    u.uColor.value.setRGB(0.75, 0.85, 1.0);
    u.uCore.value.setRGB(1, 1, 1);
    u.uIntensity.value = 0.35;
    u.uFlicker.value = 0.06;
    u.uTaper.value = 0.75;
    this.beamU = u;
    const mat = this._own(new THREE.ShaderMaterial({
      uniforms: u, vertexShader: BEAM_SHADER.vertexShader, fragmentShader: BEAM_SHADER.fragmentShader,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
    }));
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.translate(0.5, 0, 0);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));      // the bright head sits on the ground
    this.beams = [];
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(geo, mat);
      m.scale.set(180, 9, 1);
      m.frustumCulled = false;
      m.renderOrder = -15;
      m.visible = false;
      m.userData = { x0: (i - 1.5) * 80 + 20, z: -95 - i * 18, speed: 0.25 + i * 0.07, ph: i * 1.7 };
      this.root.add(m);
      this.beams.push(m);
    }
  }

  _buildDrones() {
    const body = mergeGeos([
      ellipsoid(0.9, 0.42, 0.55, 10),
      moved(cylinder(0.62, 0.62, 0.05, 12), 0.72, 0.5, 0),
      moved(cylinder(0.62, 0.62, 0.05, 12), -0.72, 0.5, 0),
      moved(cylinder(0.05, 0.07, 0.3, 6), 0.72, 0.36, 0),
      moved(cylinder(0.05, 0.07, 0.3, 6), -0.72, 0.36, 0),
      moved(roundedBox(0.5, 0.4, 0.06, 0.02, 1), -0.95, 0.15, 0)
    ]);
    const eyes = mergeGeos([moved(ellipsoid(0.13, 0.13, 0.13, 8), 0.82, 0.02, 0.2), moved(ellipsoid(0.13, 0.13, 0.13, 8), 0.82, 0.02, -0.2)]);
    const mat = this._own(makePBR({ color: PALETTE.halcyonWhite, roughness: 0.5, metalness: 0.3 }));
    this.drones = new THREE.InstancedMesh(body, mat, MAX_DRONES);
    this.droneEyes = new THREE.InstancedMesh(eyes, MAT.enemyEye, MAX_DRONES);
    for (const im of [this.drones, this.droneEyes]) {
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      im.castShadow = false;
      im.receiveShadow = false;
      im.count = 0;
      im.name = 'droneSwarm';
      this.root.add(im);
    }
    const rng = new RNG(909);
    this._droneData = [];
    for (let i = 0; i < MAX_DRONES; i++) {
      const swarm = i % 4;
      const dir = swarm % 2 ? -1 : 1;
      this._droneData.push({
        x0: swarm * 90 + rng.range(-14, 14), y: swarm * 6 + rng.range(-3, 3), z: -62 - swarm * 22 + rng.range(-8, 8),
        speed: dir * (9 + swarm * 2 + rng.range(-1, 1)), ph: rng.range(0, TAU), s: rng.range(1.0, 1.7), dir
      });
    }
  }

  _buildForeground() {
    const mk = (geo, mat, n, name) => {
      const im = new THREE.InstancedMesh(geo, mat, n);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      im.castShadow = false;
      im.receiveShadow = false;
      im.visible = false;
      im.name = 'fg:' + name;
      this.root.add(im);
      return im;
    };
    const rail = mergeGeos([
      moved(xCyl(0.045, FG_SEG, 8), 0, -0.04, 0), moved(xCyl(0.03, FG_SEG, 6), 0, -0.42, 0),
      moved(cylinder(0.05, 0.05, 1.3, 8), 0, -0.65, 0), moved(ellipsoid(0.08, 0.08, 0.08, 8), 0, 0.03, 0)
    ]);
    const pipe = mergeGeos([
      moved(xCyl(0.22, FG_SEG, 14), 0, -0.26, 0), moved(xCyl(0.31, 0.12, 14), 0, -0.26, 0), moved(xCyl(0.31, 0.12, 14), 0.16, -0.26, 0),
      moved(xCyl(0.07, FG_SEG, 8), 0, -0.62, 0.1), moved(cylinder(0.04, 0.04, 0.3, 6), 0.9, 0.0, 0)
    ]);
    const kerb = moved(roundedBox(FG_SEG, 0.6, 0.3, 0.04, 1), 0, -0.34, 0);
    const strip = moved(roundedBox(FG_SEG, 0.035, 0.05, 0.012, 1), 0, -0.02, 0.1);
    const kerbMat = this._own(makePBR({ color: 0x1c2466, map: tex('steel'), roughness: 0.4, metalness: 0.7 }));
    this._fg = {
      rail: [mk(rail, MAT.steelDark, FG_N, 'rail')],
      pipe: [mk(pipe, MAT.steelDark, FG_N, 'pipe')],
      kerb: [mk(kerb, kerbMat, FG_N, 'kerb'), mk(strip, MAT.neonRed, FG_N, 'strip')]
    };
    const hang = [];
    for (const rz of [-0.5, 0.1, 0.6]) {
      const f = frondGeo(1.5, 0.7, 0, 0.5, 0);
      f.rotateX(Math.PI / 2);
      f.rotateZ(rz);
      hang.push(f);
    }
    this._fronds = mk(mergeGeos(hang), MAT.palmFrond, 4, 'fronds');
  }

  // ---------------------------------------------------------------- theme
  setTheme(id, opts = {}) {
    let cfg = null;
    let name = null;
    if (id && typeof id === 'object') {
      cfg = id.backdrop || id;
      name = id.theme || id.id || this.theme;
    } else {
      for (let i = 0; i < LEVELS.length; i++) {
        if (LEVELS[i].theme === id || LEVELS[i].id === id) {
          cfg = LEVELS[i].backdrop;
          name = LEVELS[i].theme;
          break;
        }
      }
    }
    if (!cfg) {
      cfg = LEVELS[0].backdrop;
      name = LEVELS[0].theme;
    }
    const instant = !!opts.instant || this.theme === null;
    this.theme = name || 'esplanade';
    this.cfg = cfg;
    const X = (this._extra = EXTRA[this.theme] || EXTRA.esplanade);
    const k = this._k;
    const n = this._n;

    k.zenith.t.setHex(cfg.zenith);
    k.horizon.t.setHex(cfg.horizon);
    k.haze.t.setHex(cfg.haze);
    k.sun.t.setHex(cfg.sunColor);
    k.cloudLit.t.setHex(cfg.cloudLit);
    k.cloudShade.t.setHex(cfg.cloudShade);
    k.smoke.t.setHex(cfg.smoke);
    k.fire.t.setHex(cfg.fireGlow);
    k.gridA.t.setHex(cfg.gridA);
    k.gridB.t.setHex(cfg.gridB);
    k.gridBase.t.setHex(cfg.groundColor);
    k.gridHorizon.t.setHex(cfg.haze).lerp(_c.setHex(cfg.horizon), 0.4);
    const tints = cfg.cityTint || [0xb9a4ee, 0x9d8fe0, 0x8f9be8];
    for (let i = 0; i < this.layers.length; i++) {
      const L = this.layers[i];
      L.tower.t.setHex(tints[i] !== undefined ? tints[i] : tints[tints.length - 1]);
      L.dome.t.copy(L.tower.t).lerp(_c.setRGB(1, 1, 1), 0.35);
    }
    n.sunSize.t = cfg.sunSize;
    n.sunGlow.t = cfg.sunGlow;
    n.cloud.t = cfg.cloudAmount;
    n.smoke.t = cfg.smokeAmount;
    n.stars.t = cfg.stars;
    n.grid.t = cfg.gridIntensity;
    n.emissive.t = X.emissive;
    const sd = cfg.sunDir || [0.4, 0.2, -0.9];
    this._sunT.set(sd[0], sd[1], sd[2]).normalize();
    if (instant) {
      for (let i = 0; i < this._cols.length; i++) this._cols[i].c.copy(this._cols[i].t);
      for (const key in n) n[key].v = n[key].t;
      this.skyU.uSunDir.value.copy(this._sunT);
    }

    // positions and counts change at once
    this.groundY = cfg.groundY;
    this.grid.position.y = cfg.gridY;
    this.gridU.uCell.value = X.cell;
    this.shadowPlane.position.y = cfg.groundY + 0.02;
    for (let i = 0; i < this.layers.length; i++) {
      const ms = this.layers[i].meshes;
      for (let j = 0; j < ms.length; j++) {
        ms[j].position.y = cfg.groundY;
        ms[j].scale.y = j === 0 ? 1 : X.towerScale;
      }
    }
    this._palmN = Math.round(this._palmMax * X.palms);
    this.palmTrunks.count = this._palmN;
    this.palmCrowns.count = this._palmN;
    this.palmTrunks.position.y = cfg.groundY;
    this.palmCrowns.position.y = cfg.groundY;
    for (let i = 0; i < this.smokes.length; i++) this.smokes[i].position.y = cfg.groundY;
    this._searchN = Math.round(cfg.searchlights || 0);
    this._droneN = Math.round(MAX_DRONES * clamp(cfg.drones || 0, 0, 1));
    this._blastT = Math.min(this._blastT, (cfg.blastEvery || 2) * 0.6);
    this._applyUniforms();
  }

  _applyUniforms() {
    const n = this._n;
    const u = this.skyU;
    u.uSunSize.value = n.sunSize.v;
    u.uSunGlow.value = n.sunGlow.v;
    u.uCloudAmount.value = n.cloud.v;
    u.uSmokeAmount.value = n.smoke.v;
    u.uStars.value = n.stars.v;
    this.smokeU.uAmount.value = clamp(n.smoke.v, 0, 1);
    this.gridU.uIntensity.value = n.grid.v * this._gridMul;
    for (let i = 0; i < this.layers.length; i++) this.layers[i].towerMat.emissiveIntensity = n.emissive.v * (1 - i * 0.2);
  }

  // Multiplies the theme's grid brightness (1 = as authored); the boss fight pulses it.
  setGridIntensity(v) {
    this._gridMul = v >= 0 ? v : 1;
  }

  // Hides the whole backdrop (the kitchen). Pass {sky: true} to keep the sky dome.
  setVisible(b, opts = {}) {
    this.visible = !!b;
    this.root.visible = this.visible;
    this.sky.visible = opts.sky !== undefined ? !!opts.sky : this.visible;
  }

  setForeground(on) {
    this._fgOn = !!on;
  }

  // ---------------------------------------------------------------- explosions in the distance
  // relX: -1 .. 1 across the picture (omit for random). depthLayer: 0 | 1 | 2, or a LAYERS name.
  distantBlast(relX, depthLayer) {
    const cam = this.camera;
    const rng = this._rng;
    const rx = typeof relX === 'number' ? clamp(relX, -1.2, 1.2) : rng.range(-0.9, 0.9);
    let z;
    if (typeof depthLayer === 'string' && LAYERS[depthLayer] !== undefined) z = LAYERS[depthLayer];
    else z = BLAST_Z[clamp((typeof depthLayer === 'number' ? depthLayer : this._blastK++ % BLAST_Z.length) | 0, 0, BLAST_Z.length - 1)];
    z += rng.range(-4, 4);
    const dist = Math.max(10, cam.position.z - z);
    const halfH = Math.tan((cam.fov * Math.PI) / 360) * dist;
    const x = cam.position.x + rx * halfH * cam.aspect * 0.85;
    const y = Math.max(this.groundY, cam.position.y - halfH * 0.95 + rng.range(0, halfH * 0.5));
    const scale = clamp(0.9 + dist / 38, 1, 6);
    const fx = this.game.fx;
    if (fx && typeof fx.backgroundBlast === 'function') fx.backgroundBlast(x, y, z, scale);
    this._blast = 1;
    this.skyU.uBlastAz.value = Math.atan2(x - cam.position.x, -(z - cam.position.z));
    return { x, y, z };
  }

  // ---------------------------------------------------------------- frame
  // The world y of the top (ndcY = 1) or bottom (-1) edge of the picture on the plane z.
  _edgeY(ndcY, z) {
    const cam = this.camera;
    _v.set(0, ndcY, 0.5).unproject(cam).sub(cam.position);
    if (Math.abs(_v.z) < 1e-6) return null;
    const t = (z - cam.position.z) / _v.z;
    return t > 0 ? cam.position.y + _v.y * t : null;
  }

  update(dt, camX, camY, timeSec) {
    if (!(dt >= 0)) dt = 0;
    if (dt > 0.1) dt = 0.1;
    const cam = this.camera;
    if (typeof camX !== 'number') camX = cam.position.x;
    if (typeof camY !== 'number') camY = cam.position.y;
    this._camX = camX;
    this._camY = camY;
    const t = typeof timeSec === 'number' ? timeSec : this._time + dt;
    this._time = t;
    cam.updateMatrixWorld();
    this.sky.position.copy(cam.position);
    this.skyU.uTime.value = t;
    if (!this.root.visible) return;

    // blend towards the theme
    if (dt > 0) {
      const k = 1 - Math.exp(-dt * 6);
      for (let i = 0; i < this._cols.length; i++) this._cols[i].c.lerp(this._cols[i].t, k);
      for (const key in this._n) {
        const e = this._n[key];
        e.v += (e.t - e.v) * k;
      }
      this.skyU.uSunDir.value.lerp(this._sunT, k).normalize();
      this._blast *= Math.exp(-dt * 3);
    }
    this._applyUniforms();
    this.skyU.uBlast.value = this._blast;
    this.gridU.uTime.value = t;
    this.smokeU.uTime.value = t;
    this.beamU.uTime.value = t;
    this.grid.position.x = camX;
    this.shadowPlane.position.x = camX;

    // searchlights
    for (let i = 0; i < this.beams.length; i++) {
      const b = this.beams[i];
      b.visible = i < this._searchN;
      if (!b.visible) continue;
      const d = b.userData;
      b.position.set(wrapX(d.x0, camX, 320), this.groundY, d.z);
      b.rotation.z = Math.PI / 2 + Math.sin(t * d.speed + d.ph) * 0.55;
    }

    // drone swarms
    const nd = this._droneN;
    const alt = this.groundY + this._extra.droneAlt;
    for (let i = 0; i < nd; i++) {
      const d = this._droneData[i];
      const x = wrapX(d.x0 + d.speed * t, camX, 360);
      const bob = Math.sin(t * 0.8 + d.ph);
      _q.setFromEuler(_e.set(bob * 0.1, d.dir > 0 ? 0 : Math.PI, -0.12 + Math.cos(t * 0.8 + d.ph) * 0.08));
      _m.compose(_p.set(x, alt + d.y + bob * 1.5, d.z), _q, _s.setScalar(d.s));
      this.drones.setMatrixAt(i, _m);
      this.droneEyes.setMatrixAt(i, _m);
    }
    this.drones.count = nd;
    this.droneEyes.count = nd;
    this.drones.visible = this.droneEyes.visible = nd > 0;
    if (nd > 0) {
      this.drones.instanceMatrix.needsUpdate = true;
      this.droneEyes.instanceMatrix.needsUpdate = true;
    }

    this._updateForeground(camX, t);

    // the city keeps exploding
    if (this.autoBlasts && dt > 0) {
      this._blastT -= dt;
      if (this._blastT <= 0) {
        this.distantBlast();
        this._blastT = ((this.cfg && this.cfg.blastEvery) || 2) * this._rng.range(0.6, 1.5);
      }
    }
  }

  _updateForeground(camX, t) {
    const cam = this.camera;
    const zf = LAYERS.fg;
    const k = this._fgOn ? clamp((cam.position.z - zf - 3.4) / 1.6, 0, 1) : 0;
    const yB = k > 0.001 ? this._edgeY(-1, zf) : null;
    const yT = k > 0.001 ? this._edgeY(1, zf) : null;
    const show = yB !== null && yT !== null && yT > yB;
    const kind = this._extra.fg;
    for (const name in this._fg) {
      const list = this._fg[name];
      for (let j = 0; j < list.length; j++) list[j].visible = show && name === kind;
    }
    this._fronds.visible = show && this._extra.fronds;
    if (!show) return;
    const visH = yT - yB;
    const y = yB + visH * 0.085 * k - (1 - k) * 0.5;
    const x0 = Math.floor(camX / FG_SEG) * FG_SEG;
    const list = this._fg[kind];
    if (list) {
      _q.identity();
      _s.set(1, 1, 1);
      for (let i = 0; i < FG_N; i++) {
        _m.compose(_p.set(x0 + (i - FG_N / 2 + 0.5) * FG_SEG, y, zf), _q, _s);
        for (let j = 0; j < list.length; j++) list[j].setMatrixAt(i, _m);
      }
      for (let j = 0; j < list.length; j++) list[j].instanceMatrix.needsUpdate = true;
    }
    if (this._fronds.visible) {
      const sc = visH / 3.3;
      const base = Math.floor(camX / 19) * 19;
      for (let j = 0; j < 4; j++) {
        const fx = base + (j - 1) * 19 + 7;
        _q.setFromEuler(_e.set(0, 0, Math.sin(t * 1.1 + fx) * 0.06));
        _m.compose(_p.set(fx, yT + 0.95 * sc + (1 - k) * 0.6, zf), _q, _s.setScalar(sc));
        this._fronds.setMatrixAt(j, _m);
      }
      this._fronds.instanceMatrix.needsUpdate = true;
    }
  }

  dispose() {
    const drop = (o) => {
      if (o.geometry && typeof o.geometry.dispose === 'function') o.geometry.dispose();
      if (o.isInstancedMesh) o.dispose();
    };
    this.root.traverse(drop);
    drop(this.sky);
    for (let i = 0; i < this._mats.length; i++) this._mats[i].dispose();
    this._mats.length = 0;
    if (this.root.parent) this.root.parent.remove(this.root);
    if (this.sky.parent) this.sky.parent.remove(this.sky);
  }
}