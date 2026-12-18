// Smaller objects with character, and the modelling helpers both world kits share.
//
// Every builder returns a THREE.Group with userData.bounds. Unless noted the origin is the
// foot of the object and its good side faces +z, the camera.
//
//   railing   centred on its origin along x
//   lift      origin in the middle of the TOP surface
//   valve     origin in the middle of the wheel; the pipe goes away from the camera
//   vent      origin at the mouth; it blows downwards
//   van       rear and open tailgate at +x, userData.seat = where a tired man sits
//   frontStep userData.seat as well, userData.door = foot of the door
//
// Moving things carry userData.tick(dt, now). updateProps(group, dt, time) runs all of them.

import * as THREE from 'three';
import { Rng, TAU, lerp, clamp } from '../core/math.js';
import { HERO_FILE } from '../data/story.js';
import {
  merge, loft, superEllipsoid, lathe, taperTube, roundedPath, bellows, bevelBox, extrudePanel, sculpt,
  place, tileUV, projectUV, mesh, mergeByMaterial,
} from '../render/geometry.js';

// ================================================================ shared helpers
// Plain round bar without caps. r is a number or [start, end].
export function rod(a, b, r = 0.03, segments = 8) {
  return taperTube([a, b], r, segments, { linear: true, caps: false });
}

// Horizontal ring round the y axis.
export function hoop(r, tube, { y = 0, seg = 40, radial = 8 } = {}) {
  return new THREE.TorusGeometry(r, tube, radial, seg).rotateX(Math.PI / 2).translate(0, y, 0);
}

const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);

// Stand a part that was modelled along +y on a surface with the given normal.
export function orient(geometry, position, direction) {
  const p = position.isVector3 ? position : new THREE.Vector3(position[0], position[1], position[2]);
  const d = (direction.isVector3 ? direction.clone() : new THREE.Vector3(direction[0], direction[1], direction[2])).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(UP, d);
  return geometry.applyMatrix4(new THREE.Matrix4().compose(p, q, ONE));
}

// Doorway outline: straight sides and a round top, h = total height.
export function archPoints(w, h, x = 0, y = 0, steps = 10) {
  const r = w / 2;
  const points = [[x - r, y]];
  for (let i = 0; i <= steps; i++) {
    const a = Math.PI * (1 - i / steps);
    points.push([x + Math.cos(a) * r, y + h - r + Math.sin(a) * r]);
  }
  points.push([x + r, y]);
  return points;
}

// One palm frond growing from the origin along +x. v runs from stem to tip, which is what
// the swaying leaf material expects.
export function createFrond(length = 2.6, width = 0.6, { lift = 0.6, droop = 0.95, leaflets = 20, seed = 1 } = {}) {
  const rng = new Rng(seed * 131 + 7);
  const spine = (t) => new THREE.Vector3(length * (t - 0.2 * t * t), length * (lift * t - droop * t * t), 0);
  const positions = [];
  const uvs = [];
  const indices = [];
  const tangent = new THREE.Vector3();
  const breadth = 0.78 / leaflets;

  for (let i = 0; i < leaflets; i++) {
    const t = lerp(0.1, 0.985, i / (leaflets - 1));
    const a = spine(Math.max(0, t - breadth));
    const b = spine(Math.min(1, t + breadth));
    tangent.copy(b).sub(a).normalize();
    const reach = width * Math.sin(Math.PI * (0.16 + 0.76 * t)) * rng.range(0.86, 1.1);
    const half = length * breadth * 0.95;
    for (const side of [-1, 1]) {
      const base = positions.length / 3;
      const root = spine(t);
      const at = (k, along, sag) => [
        root.x + tangent.x * (reach * 0.62 * k + along),
        root.y + tangent.y * (reach * 0.62 * k + along) - reach * sag,
        side * reach * 0.86 * k,
      ];
      positions.push(a.x, a.y, 0, b.x, b.y, 0, ...at(0.55, -half, 0.1), ...at(0.55, half, 0.1), ...at(1, 0, 0.46));
      uvs.push(0.5, t, 0.5, t, 0.5 + side * 0.28, t, 0.5 + side * 0.28, t, 0.5 + side * 0.48, t);
      const [A, B, M, N, T] = [base, base + 1, base + 2, base + 3, base + 4];
      if (side > 0) indices.push(A, M, B, B, M, N, M, T, N);
      else indices.push(A, B, M, B, N, M, M, N, T);
    }
  }
  const blade = new THREE.BufferGeometry();
  blade.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  blade.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  blade.setIndex(indices);
  blade.computeVertexNormals();

  const rib = taperTube([0, 0.25, 0.5, 0.75, 1].map(spine), [length * 0.016, length * 0.003], 5, { steps: 3 });
  const uv = rib.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setX(i, 0.5);
  return merge([blade, rib]);
}

function hashText(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

// Shopping list of geometries with their materials, by name or as objects.
export class Parts {
  constructor(mats) {
    this.mats = mats;
    this.list = [];
  }

  add(material, geometry, placement = null) {
    if (placement) place(geometry, placement);
    this.list.push({ geometry, material: typeof material === 'string' ? this.mats.get(material) : material });
    return this;
  }

  // Takes over the parts of another list, moved as a whole.
  append(other, placement = null) {
    for (const item of other.list) {
      if (placement) place(item.geometry, placement);
      this.list.push(item);
    }
    return this;
  }

  build(cast = true) {
    const group = mergeByMaterial(this.list);
    if (!cast) for (const child of group.children) child.castShadow = false;
    return group;
  }
}

// Base of both kits: builds a shape once per key and hands out light copies.
export class PartKit {
  constructor(mats, rng) {
    this.mats = mats;
    this.rng = rng || new Rng(1);
    this._prototypes = new Map();
  }

  // build(parts, rng) fills the list. Its rng depends on the key only.
  cached(key, build, { scale = null, cast = true } = {}) {
    let source = this._prototypes.get(key);
    if (!source) {
      const parts = new Parts(this.mats);
      build(parts, new Rng(hashText(key)));
      const group = parts.build(cast);
      source = { meshes: group.children.slice(), bounds: new THREE.Box3().setFromObject(group) };
      this._prototypes.set(key, source);
    }
    const out = new THREE.Group();
    out.name = key.split('/')[0];
    for (const original of source.meshes) {
      const copy = mesh(original.geometry, original.material, { cast: original.castShadow, receive: original.receiveShadow });
      if (scale) copy.scale.set(scale[0], scale[1], scale[2]);
      out.add(copy);
    }
    const bounds = source.bounds.clone();
    if (scale) {
      const k = new THREE.Vector3(scale[0], scale[1], scale[2]);
      bounds.min.multiply(k);
      bounds.max.multiply(k);
    }
    out.userData.bounds = bounds;
    return out;
  }

  finish(group) {
    group.userData.bounds = group.children.length
      ? new THREE.Box3().setFromObject(group)
      : new THREE.Box3(new THREE.Vector3(), new THREE.Vector3());
    return group;
  }

  dispose() {
    for (const source of this._prototypes.values()) {
      for (const item of source.meshes) item.geometry.dispose();
    }
    this._prototypes.clear();
  }
}

// ================================================================ animation
const tickers = new WeakMap();

// The list of moving parts is collected once and again whenever children come or go.
export function updateProps(group, dt, time) {
  const now = typeof time === 'number' ? time : time.now;
  let entry = tickers.get(group);
  if (!entry || entry.count !== group.children.length) {
    entry = { count: group.children.length, nodes: [] };
    group.traverse((node) => {
      if (typeof node.userData.tick === 'function') entry.nodes.push(node);
    });
    tickers.set(group, entry);
  }
  for (const node of entry.nodes) {
    if (node.visible) node.userData.tick(dt, now);
  }
}

// ================================================================ small reusable shapes
const ball = (r, segments = 12) => superEllipsoid(r, r, r, 1, 1, segments);

const block = (w, h, d, r = 0.02, segments = 2, metres = 2) => projectUV(bevelBox(w, h, d, r, segments), metres);

function wheelParts(parts, x, y, z, side, hub) {
  const turn = { p: [x, y, z], r: [side * Math.PI / 2, 0, 0] };
  parts.add('rubber', tileUV(lathe([[0.2, -0.1], [0.31, -0.12], [0.355, -0.08], [0.365, 0], [0.355, 0.08], [0.31, 0.12], [0.2, 0.1]], 32, { smooth: 50 }), 4, 1), turn);
  parts.add(hub, lathe([[0, -0.08], [0.2, -0.08], [0.215, 0.1], [0.19, 0.11], [0.15, 0.05], [0.07, 0.07], [0.06, 0.13], [0, 0.14]], 24), turn);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU;
    const nut = lathe([[0.016, 0], [0.016, 0.03], [0, 0.035]], 6);
    parts.add('steelDark', place(nut, { p: [Math.cos(a) * 0.105, 0.06, Math.sin(a) * 0.105] }), turn);
  }
}

function coneParts(parts, x, y, z, tilt = 0) {
  const at = { p: [x, y, z], r: [0, 0, tilt] };
  parts.add('domeOrange', block(0.3, 0.03, 0.3, 0.012), { p: [x, y + 0.015, z], r: [0, 0, tilt] });
  parts.add('domeOrange', lathe([[0.12, 0.02], [0.03, 0.44], [0, 0.45]], 18), at);
  parts.add('paintWhite', lathe([[0.094, 0.15], [0.073, 0.25]], 18, { smooth: true }), { ...at, s: [1.04, 1, 1.04] });
}

function bootParts(mats, material) {
  const parts = new Parts(mats);
  parts.add(material, loft([
    { y: 0.012, rx: 0.088, rz: 0.04, ox: 0.032, pow: 2.5 },
    { y: 0.045, rx: 0.086, rz: 0.041, ox: 0.031, pow: 2.4 },
    { y: 0.08, rx: 0.064, rz: 0.039, ox: 0.012 },
    { y: 0.11, rx: 0.046, rz: 0.038, ox: -0.004 },
    { y: 0.16, rx: 0.045, rz: 0.04, ox: -0.006 },
    { y: 0.215, rx: 0.05, rz: 0.045, ox: -0.006 },
  ], 22, { capTop: 'flat', capBottom: 'flat', steps: 4 }));
  parts.add('rubber', loft([
    { y: 0, rx: 0.092, rz: 0.044, ox: 0.032, pow: 2.5 }, { y: 0.02, rx: 0.093, rz: 0.045, ox: 0.032, pow: 2.5 },
  ], 22, { capTop: 'flat', capBottom: 'flat', steps: 1 }));
  parts.add('rubber', lathe([[0.04, 0.2165], [0, 0.2168]], 18), { p: [-0.006, 0, 0] });
  parts.add('paintWhite', hoop(0.046, 0.006, { y: 0.214, seg: 22, radial: 6 }), { p: [-0.006, 0, 0] });
  return parts;
}

export const PROP_TYPES = [
  'palm', 'ladder', 'railing', 'lamp', 'valve', 'vent', 'sign', 'fuelTank', 'lift', 'van', 'timeClock', 'busStop',
  'frontStep', 'kidsBoots', 'bicycle', 'milkCarton', 'thermos', 'sandwich',
];

// ================================================================ kit
export class PropKit extends PartKit {
  constructor(mats, textures, rng) {
    super(mats, rng || new Rng(14));
    this.textures = textures || mats.textures;
  }

  has(type) {
    return PROP_TYPES.includes(type);
  }

  // Same named arguments as in data/levels.js.
  create(type, opts = {}) {
    switch (type) {
      case 'palm': return this.palm(opts.h, opts);
      case 'ladder': return this.ladder(opts.height);
      case 'railing': return this.railing(opts.length);
      case 'lamp': return this.lamp(opts.h);
      case 'valve': return this.valve(opts.r);
      case 'vent': return this.vent();
      case 'sign': return this.sign(opts.text, opts);
      case 'fuelTank': return this.fuelTank(opts.r);
      case 'lift': return this.lift(opts.w);
      case 'van': return this.van();
      case 'timeClock': return this.timeClock();
      case 'busStop': return this.busStop(opts.text);
      case 'frontStep': return this.frontStep();
      case 'kidsBoots': return this.kidsBoots();
      case 'bicycle': return this.bicycle();
      case 'milkCarton': return this.milkCarton();
      case 'thermos': return this.thermos();
      case 'sandwich': return this.sandwich();
      default:
        console.warn(`PropKit: nothing called "${type}"`);
        return this.finish(new THREE.Group());
    }
  }

  _label(text, options, look) {
    return this.mats.decal(this.textures.label(text, options), look);
  }

  // ---------------------------------------------------------------- street
  palm(h = 6, { variant, planter = true } = {}) {
    const v = variant ?? this.rng.int(0, 3);
    const q = Math.max(3, Math.round(h));
    const k = h / q;
    return this.cached(`palm/${q}/${v}/${planter}`, (parts, rng) => {
      const trunk = q * 0.84;
      const lean = rng.range(-0.7, 0.7);
      const bend = rng.range(-0.3, 0.3);
      parts.add('palmBark', tileUV(taperTube(
        [[0, 0, 0], [lean * 0.12, trunk * 0.35, bend * 0.4], [lean * 0.5, trunk * 0.7, bend], [lean, trunk, bend * 0.8]],
        [0.25, 0.18, 0.155, 0.17], 16, { steps: 8 },
      ), 2, trunk / 1.9));
      parts.add('palmBark', tileUV(lathe([[0.44, -0.1], [0.36, 0.16], [0.27, 0.5], [0.2, 0.9]], 18, { smooth: true }), 3, 0.5));
      const top = [lean, trunk, bend * 0.8];
      parts.add('palmBark', tileUV(superEllipsoid(0.25, 0.36, 0.25, 1, 1, 16), 2, 1), { p: top });
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU + 0.5;
        parts.add('rust', ball(0.12, 12), { p: [top[0] + Math.cos(a) * 0.23, top[1] - 0.12, top[2] + Math.sin(a) * 0.23] });
      }
      const length = clamp(q * 0.42, 1.8, 3.2);
      const crown = [
        { count: 5, lift: 1.25, droop: 1.15, size: 0.86, y: 0.28 },
        { count: 7, lift: 0.78, droop: 1.12, size: 1, y: 0.2 },
        { count: 5, lift: 0.24, droop: 1.02, size: 0.86, y: 0.08 },
      ];
      crown.forEach((tier, t) => {
        for (let i = 0; i < tier.count; i++) {
          const a = ((i + t * 0.43) / tier.count) * TAU + rng.range(-0.16, 0.16);
          const frond = createFrond(length * tier.size * rng.range(0.9, 1.1), length * 0.3, {
            lift: tier.lift * rng.range(0.9, 1.1), droop: tier.droop, leaflets: 20, seed: v * 100 + t * 20 + i,
          });
          parts.add(t === 2 || i % 4 === 3 ? 'palmLeafDark' : 'palmLeaf', frond, { p: [top[0], top[1] + tier.y, top[2]], r: [rng.range(-0.15, 0.15), a, 0] });
        }
      });
      if (planter) {
        parts.add('terrace', tileUV(lathe([[0.85, -0.5], [0.85, 0.28], [0.8, 0.34], [0.68, 0.34], [0.64, 0.2]], 32), 3, 0.4));
        parts.add('rust', lathe([[0.66, 0.22], [0, 0.27]], 24));
      }
    }, { scale: [k, k, k] });
  }

  lamp(h = 3.6) {
    return this.cached(`lamp/${h}`, (parts) => {
      parts.add('steelDark', lathe([
        [0.17, -0.1], [0.17, 0.08], [0.12, 0.14], [0.1, 0.42], [0.055, 0.52], [0.04, h - 0.5], [0.07, h - 0.46], [0.07, h - 0.4], [0.03, h - 0.36], [0, h - 0.36],
      ], 20));
      parts.add('brass', hoop(0.062, 0.018, { y: 0.54, seg: 20, radial: 8 }));
      parts.add('brass', lathe([[0.05, h - 0.4], [0.15, h - 0.34], [0.16, h - 0.31], [0.1, h - 0.3]], 20));
      parts.add('lampWarm', superEllipsoid(0.15, 0.17, 0.15, 1, 1, 20), { p: [0, h - 0.16, 0] });
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU + Math.PI / 4;
        const c = Math.cos(a);
        const s = Math.sin(a);
        parts.add('brass', taperTube([[c * 0.12, h - 0.32, s * 0.12], [c * 0.185, h - 0.16, s * 0.185], [c * 0.1, h + 0.02, s * 0.1]], 0.009, 5));
      }
      parts.add('domeMustard', lathe([[0.2, h - 0.01], [0.19, h + 0.03], [0.09, h + 0.12], [0.025, h + 0.16], [0, h + 0.25]], 20, { smooth: 45 }));
    });
  }

  railing(length = 4) {
    return this.cached(`railing/${length}`, (parts) => {
      const count = Math.max(1, Math.round(length / 1));
      const half = length / 2;
      for (let i = 0; i < count; i++) {
        const x = -half + (i + 0.5) * (length / count);
        parts.add('steelDark', lathe([[0.07, 0], [0.07, 0.03], [0.035, 0.06], [0.028, 0.96], [0, 0.96]], 10), { p: [x, 0, 0] });
        parts.add('brass', ball(0.045, 10), { p: [x, 1.0, 0] });
      }
      parts.add('vanPaint', rod([-half, 0.96, 0], [half, 0.96, 0], 0.034, 10));
      parts.add('steelDark', rod([-half, 0.64, 0], [half, 0.64, 0], 0.016, 6));
      parts.add('steelDark', rod([-half, 0.34, 0], [half, 0.34, 0], 0.016, 6));
      parts.add('hazard', projectUV(bevelBox(length, 0.12, 0.02, 0.006, 1), 0.5), { p: [0, 0.07, 0] });
    });
  }

  ladder(height = 4.25) {
    return this.cached(`ladder/${height}`, (parts) => {
      const half = 0.29;
      for (const side of [-1, 1]) {
        const x = side * half;
        parts.add('vanPaint', tileUV(taperTube(roundedPath([[x, 0, 0], [x, height + 0.85, 0], [x, height + 0.85, -0.45], [x, height, -0.45]], 0.2), 0.034, 10, { linear: true }), 1, height));
        parts.add('steelDark', block(0.13, 0.04, 0.16, 0.012), { p: [x, 0.02, 0] });
        for (let y = 0.8; y < height; y += 1.5) {
          parts.add('steelDark', rod([x, y, 0], [x, y, -0.34], 0.02, 6));
          parts.add('steelDark', block(0.1, 0.12, 0.03, 0.01), { p: [x, y, -0.34] });
        }
      }
      const count = Math.round(height / 0.29);
      for (let i = 1; i <= count; i++) {
        const y = (i / count) * height - 0.04;
        parts.add('steel', rod([-half, y, 0], [half, y, 0], 0.021, 8));
        for (const side of [-1, 1]) parts.add('steelDark', place(hoop(0.026, 0.011, { seg: 10, radial: 5 }), { p: [side * (half - 0.045), y, 0], r: [0, 0, Math.PI / 2] }));
      }
      parts.add('hazard', projectUV(bevelBox(0.7, 0.1, 0.05, 0.015, 1), 0.5), { p: [0, 0.07, 0.03] });
    });
  }

  sign(text = 'KEEP CALM', { w, h, bg, fg = '#141b3c', post = true } = {}) {
    const lines = String(text).split('\n');
    const widest = Math.max(...lines.map((l) => l.length));
    const width = w ?? clamp(0.5 + widest * 0.085, 0.9, 2.1);
    const tall = h ?? 0.3 + lines.length * 0.24;
    const paint = bg ?? ['#ffc62e', '#fff2d4', '#ffc62e', '#8fc2ff'][hashText(text) % 4];
    const material = this._label(text, { w: 512, h: Math.round((512 * tall) / width), bg: paint, fg, border: true, wear: 0.5 });
    return this.cached(`sign/${text}/${width}/${tall}/${paint}/${post}`, (parts) => {
      const y = post ? 1.62 + tall / 2 : tall / 2;
      parts.add('steelDark', block(width + 0.07, tall + 0.07, 0.05, 0.02), { p: [0, y, 0] });
      parts.add(material, new THREE.PlaneGeometry(width, tall), { p: [0, y, 0.028] });
      if (!post) return;
      for (const side of [-1, 1]) {
        const x = side * width * 0.34;
        parts.add('steel', rod([x, 0, -0.05], [x, y + tall / 2 + 0.06, -0.05], 0.03, 10));
        parts.add('steelDark', lathe([[0.09, 0], [0.09, 0.03], [0.04, 0.08]], 14), { p: [x, 0, -0.05] });
        parts.add('brass', ball(0.036, 8), { p: [x, y + tall / 2 + 0.07, -0.05] });
        for (const v of [-0.3, 0.3]) parts.add('brass', ball(0.016, 6), { p: [x, y + tall * v, 0.034] });
      }
      // A small lamp, so that nobody can say they were not told
      parts.add('steelDark', taperTube([[0, y + tall / 2, -0.02], [0, y + tall / 2 + 0.16, 0.06], [0, y + tall / 2 + 0.12, 0.24]], 0.014, 6));
      parts.add('lampWarm', bevelBox(0.26, 0.03, 0.06, 0.012, 1), { p: [0, y + tall / 2 + 0.1, 0.25] });
    });
  }

  busStop(text = 'BUS 14\nEVERY 20 MIN') {
    const material = this._label(text, { w: 512, h: 320, bg: '#2f62d9', fg: '#fff6df', border: true, wear: 0.4 });
    return this.cached(`busStop/${text}`, (parts) => {
      const w = 2.9;
      for (const side of [-1, 1]) {
        parts.add('steelDark', rod([side * w / 2, 0, -0.5], [side * w / 2, 2.36, -0.5], 0.045, 10));
        parts.add('steelDark', taperTube([[side * w / 2, 2.1, -0.5], [side * w / 2, 2.38, -0.1], [side * w / 2, 2.42, 0.6]], 0.035, 8));
        parts.add('glass', bevelBox(0.03, 1.5, 0.8, 0.01, 1), { p: [side * w / 2, 1.2, -0.05] });
      }
      parts.add('glass', bevelBox(w - 0.1, 1.6, 0.03, 0.01, 1), { p: [0, 1.25, -0.5] });
      parts.add('domeMustard', tileUV(loft([
        { y: 0, rx: w / 2 + 0.2, rz: 0.72, pow: 5 }, { y: 0.09, rx: w / 2 + 0.2, rz: 0.72, pow: 5 }, { y: 0.16, rx: w / 2 + 0.05, rz: 0.56, pow: 4 },
      ], 40, { steps: 2 }), 2, 1), { p: [0, 2.4, 0.05] });
      parts.add('lampWarm', bevelBox(w * 0.7, 0.03, 0.08, 0.012, 1), { p: [0, 2.385, 0.1] });
      for (let i = 0; i < 4; i++) parts.add('wood', block(1.9, 0.045, 0.085, 0.014, 2, 0.8), { p: [-0.25, 0.48, -0.3 + i * 0.105] });
      for (const x of [-1, 0.5]) parts.add('steelDark', taperTube(roundedPath([[x, 0, -0.32], [x, 0.44, -0.32], [x, 0.44, 0.06], [x, 0, 0.06]], 0.08), 0.022, 8, { linear: true }));
      parts.add('steel', rod([w / 2 + 0.55, 0, 0], [w / 2 + 0.55, 2.7, 0], 0.035, 10));
      parts.add('steelDark', block(0.94, 0.62, 0.05, 0.02), { p: [w / 2 + 0.55, 2.4, 0.03] });
      parts.add(material, new THREE.PlaneGeometry(0.88, 0.56), { p: [w / 2 + 0.55, 2.4, 0.058] });
    });
  }

  // ---------------------------------------------------------------- works
  valve(r = 0.45) {
    const body = this.cached('valve/body', (parts) => {
      parts.add('steelDark', rod([0, 0, 0], [0, 0, -0.5], 0.055, 12));
      parts.add('brass', lathe([[0.13, 0], [0.17, 0.05], [0.17, 0.12], [0.11, 0.17], [0.08, 0.3], [0, 0.3]], 20), { p: [0, 0, -0.46], r: [Math.PI / 2, 0, 0] });
      parts.add('pipe', tileUV(rod([0, -1.1, -0.66], [0, 1.1, -0.66], 0.21, 20), 1, 1));
      for (const y of [-0.42, 0.42]) parts.add('steelDark', lathe([[0.2, -0.06], [0.3, -0.05], [0.3, 0.05], [0.2, 0.06]], 24), { p: [0, y, -0.66] });
    });
    const wheel = this.cached('valve/wheel', (parts) => {
      parts.add('paintRed', new THREE.TorusGeometry(0.4, 0.042, 12, 40));
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * TAU;
        parts.add('paintRed', taperTube([[0, 0, 0.02], [Math.cos(a) * 0.2, Math.sin(a) * 0.2, -0.02], [Math.cos(a) * 0.4, Math.sin(a) * 0.4, 0]], [0.034, 0.024], 8));
      }
      parts.add('brass', lathe([[0.085, -0.05], [0.09, 0.03], [0.05, 0.07], [0, 0.075]], 18), { r: [Math.PI / 2, 0, 0] });
    });
    const group = new THREE.Group();
    group.name = 'valve';
    group.add(body, wheel);
    for (const part of [body, wheel]) part.scale.setScalar(r / 0.442);
    const phase = this.rng.range(0, TAU);
    this.finish(group);
    group.userData.wheel = wheel;
    group.userData.tick = (dt, now) => {
      wheel.rotation.z = Math.sin(now * 0.4 + phase) * 0.7 + Math.sin(now * 13 + phase) * 0.012;
    };
    return group;
  }

  vent() {
    return this.cached('vent', (parts) => {
      parts.add('steelDark', tileUV(lathe([[0.3, 0], [0.43, 0.02], [0.45, 0.06], [0.42, 0.12], [0.27, 0.42], [0.24, 0.5], [0.2, 0.5], [0.24, 0.38], [0.34, 0.1]], 32), 3, 1));
      parts.add('hazard', tileUV(lathe([[0.25, 0.44], [0.285, 0.46], [0.285, 0.62], [0.25, 0.64]], 32), 3, 0.3));
      for (let i = -2; i <= 2; i++) parts.add('steel', rod([i * 0.14, 0.05, -0.36 + Math.abs(i) * 0.08], [i * 0.14, 0.05, 0.36 - Math.abs(i) * 0.08], 0.018, 6));
      parts.add('pipe', tileUV(taperTube(roundedPath([[0, 0.5, 0], [0, 1.25, 0], [0, 1.25, -3]], 0.5), 0.22, 20, { linear: true }), 1, 2));
      parts.add('warning', ball(0.06, 10), { p: [0.3, 0.54, 0.14] });
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        parts.add('brass', ball(0.026, 6), { p: [Math.cos(a) * 0.29, 0.66, Math.sin(a) * 0.29] });
      }
      parts.add('steelDark', tileUV(lathe([[0.2, 0.62], [0.33, 0.63], [0.33, 0.7], [0.2, 0.71]], 28), 3, 0.2));
    });
  }

  // Round, red and full. Shoot from a distance.
  fuelTank(r = 0.55) {
    const material = this._label('FLAMMABLE\nALSO: RENTED', { w: 384, h: 192, bg: '#fff2d4', fg: '#b3261e', border: true, wear: 0.6 });
    const k = r / 0.55;
    const out = this.cached('fuelTank', (parts) => {
      const R = 0.55;
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU + Math.PI / 4;
        const c = Math.cos(a);
        const s = Math.sin(a);
        parts.add('steelDark', taperTube([[c * 0.36, 0.34, s * 0.36], [c * 0.48, 0.16, s * 0.48], [c * 0.5, 0, s * 0.5]], 0.042, 8));
        parts.add('steelDark', lathe([[0.085, 0], [0.085, 0.025], [0.04, 0.04]], 12), { p: [c * 0.5, 0, s * 0.5] });
      }
      const profile = [];
      for (let i = 0; i <= 8; i++) {
        const a = -Math.PI / 2 + (i / 8) * (Math.PI / 2);
        profile.push([Math.cos(a) * R * (i === 0 ? 0 : 1), 0.46 + Math.sin(a) * 0.28]);
      }
      for (let i = 0; i <= 8; i++) {
        const a = (i / 8) * (Math.PI / 2);
        profile.push([i === 8 ? 0 : Math.cos(a) * R, 1.18 + Math.sin(a) * 0.28]);
      }
      parts.add('paintRed', tileUV(lathe(profile, 40, { smooth: true }), 3, 1.5));
      for (const y of [0.5, 1.14]) parts.add('hazard', tileUV(lathe([[R, y - 0.055], [R + 0.022, y - 0.045], [R + 0.022, y + 0.045], [R, y + 0.055]], 40), 5, 0.22));
      const arc = 0.62 / R;
      parts.add(material, new THREE.CylinderGeometry(R + 0.008, R + 0.008, 0.31, 16, 1, true, -arc / 2, arc), { p: [0, 0.82, 0] });
      parts.add('brass', lathe([[0.11, 1.42], [0.11, 1.5], [0.06, 1.54], [0.05, 1.62], [0, 1.62]], 16));
      parts.add('steelDark', new THREE.TorusGeometry(0.1, 0.016, 8, 22), { p: [0, 1.65, 0], r: [Math.PI / 2, 0, 0] });
      parts.add('chrome', lathe([[0.07, 0], [0.075, 0.04], [0, 0.045]], 18), { p: [0.19, 1.5, 0.08], r: [Math.PI / 2, 0, 0] });
      parts.add('brass', rod([0, 1.5, 0], [0.19, 1.5, 0.06], 0.016, 6));
      parts.add('warning', ball(0.045, 10), { p: [-0.16, 1.5, 0.1] });
    }, { scale: [k, k, k] });
    out.userData.radius = r;
    out.userData.height = 1.66 * k;
    return out;
  }

  lift(w = 2.2) {
    return this.cached(`lift/${w}`, (parts) => {
      const d = 1.7;
      parts.add('catwalk', projectUV(bevelBox(w, 0.12, d, 0.03, 2), 1.6), { p: [0, -0.06, 0] });
      for (const side of [-1, 1]) {
        parts.add('hazard', projectUV(bevelBox(w + 0.06, 0.16, 0.07, 0.02, 2), 0.7), { p: [0, -0.1, side * d / 2] });
        parts.add('hazard', projectUV(bevelBox(0.07, 0.16, d, 0.02, 2), 0.7), { p: [side * w / 2, -0.1, 0] });
        parts.add('machineMustard', loft([
          { y: -0.5, rx: 0.2, rz: 0.2 }, { y: -0.4, rx: 0.27, rz: 0.27 }, { y: -0.16, rx: 0.3, rz: 0.3 },
        ], 22, { capTop: 'flat', capBottom: 'flat' }), { p: [side * w * 0.3, 0, 0] });
        parts.add('neonTeal', lathe([[0.17, -0.53], [0.18, -0.49], [0, -0.48]], 20), { p: [side * w * 0.3, 0, 0] });
        parts.add('steelDark', rod([side * (w / 2 - 0.06), 0, -d / 2], [side * (w / 2 - 0.06), 1, -d / 2], 0.025, 8));
      }
      parts.add('rubber', bellows(0.24, 0.22, 0.24, 4, 0.03, 20), { p: [0, -0.42, 0] });
      parts.add('vanPaint', rod([-w / 2 + 0.06, 1, -d / 2], [w / 2 - 0.06, 1, -d / 2], 0.03, 8));
      parts.add('steelDark', rod([-w / 2 + 0.06, 0.5, -d / 2], [w / 2 - 0.06, 0.5, -d / 2], 0.016, 6));
      parts.add('warning', ball(0.05, 10), { p: [w / 2 - 0.06, 1.07, -d / 2] });
    });
  }

  // ---------------------------------------------------------------- 06:00
  van() {
    const stencil = this._label(HERO_FILE.stencil, { w: 768, h: 256, bg: null, fg: '#1c3a9c', wear: 0.5 });
    const number = this._label('3', { w: 128, h: 128, bg: null, fg: '#1c3a9c', wear: 0.4 });
    const plate = this._label('PS 0603', { w: 256, h: 72, bg: '#fff6df', fg: '#141b3c', border: true, wear: 0.4 });
    const group = this.cached('van', (parts, rng) => {
      // Sides with wheel arches and cab windows
      const outline = [[1.9, 0.42], [1.9, 2.12], [1.84, 2.2], [-0.95, 2.22], [-1.56, 1.36], [-2.3, 1.17], [-2.4, 1.02], [-2.4, 0.42]];
      for (const cx of [-1.6, 1.1]) {
        for (let i = 0; i <= 12; i++) {
          const a = Math.PI * (1 - i / 12);
          outline.push([cx + Math.cos(a) * 0.46, 0.42 + Math.sin(a) * 0.4]);
        }
      }
      const cabWindow = [[-1.36, 1.42], [-0.94, 2.04], [-0.36, 2.04], [-0.36, 1.42]];
      for (const side of [-1, 1]) {
        parts.add('vanPaint', projectUV(extrudePanel({ outline, holes: [cabWindow] }, 0.14, 0.05), 2.4), { p: [0, 0, side * 0.92] });
        parts.add('glassDark', extrudePanel(cabWindow, 0.03, 0.005), { p: [0, 0, side * 0.92] });
        parts.add('armorBlue', block(4.16, 0.13, 0.02, 0.008), { p: [-0.24, 0.96, side * 0.994] });
        for (const x of [-1.42, -0.28]) parts.add('steelDark', rod([x, 0.56, side * 0.992], [x, x < -1 ? 1.4 : 2.1, side * 0.992], 0.008, 4));
        parts.add('chrome', block(0.16, 0.035, 0.035, 0.012), { p: [-0.44, 1.22, side * 1.005] });
        parts.add('steelDark', taperTube([[-1.3, 1.42, side * 0.98], [-1.36, 1.46, side * 1.14], [-1.36, 1.56, side * 1.18]], 0.016, 6));
        parts.add('vanPaint', superEllipsoid(0.04, 0.13, 0.09, 0.6, 0.6, 16), { p: [-1.36, 1.64, side * 1.18] });
        wheelParts(parts, -1.6, 0.365, side * 0.86, side, side > 0 ? 'rust' : 'steel');
        wheelParts(parts, 1.1, 0.365, side * 0.86, side, 'steel');
        for (const cx of [-1.6, 1.1]) {
          parts.add('rubber', new THREE.TorusGeometry(0.46, 0.03, 8, 24, Math.PI), { p: [cx, 0.42, side * 0.985], s: [1, 0.88, 1] });
        }

        // The skin of the load bay, with twelve years of car parks in it
        const dents = Array.from({ length: 7 }, () => [rng.range(-0.8, 0.8), rng.range(-0.36, 0.36), rng.range(0.1, 0.26), rng.range(0.018, 0.045)]);
        const skin = sculpt(new THREE.PlaneGeometry(1.86, 0.98, 46, 26), (p) => {
          const edge = Math.min(1, Math.min(0.93 - Math.abs(p.x), 0.49 - Math.abs(p.y)) / 0.06);
          let depth = 0.018 * edge;
          for (const [dx, dy, r, d] of dents) depth -= d * Math.exp(-((p.x - dx) ** 2 + (p.y - dy) ** 2) / (r * r)) * edge;
          return Math.max(depth, -0.04);
        });
        parts.add('vanPaint', skin, { p: [0.84, 1.56, side * 1.03], r: [0, side > 0 ? 0 : Math.PI, 0] });
        const frame = [[-0.94, -0.5, 0], [0.94, -0.5, 0], [0.94, 0.5, 0], [-0.94, 0.5, 0], [-0.94, -0.5, 0]];
        parts.add('armorYellow', taperTube(roundedPath(frame, 0.06), 0.026, 8, { linear: true }), { p: [0.84, 1.56, side * 1.0] });
        parts.add(stencil, new THREE.PlaneGeometry(1.5, 0.5), { p: [0.84, 1.6, side * 1.055], r: [0, side > 0 ? 0 : Math.PI, 0] });
        parts.add(number, new THREE.PlaneGeometry(0.3, 0.3), { p: [-0.85, 1.2, side * 0.997], r: [0, side > 0 ? 0 : Math.PI, 0] });
      }

      // Roof, nose, glass
      parts.add('vanPaint', projectUV(loft([
        { y: 0, rx: 1.44, rz: 0.96, pow: 8 }, { y: 0.07, rx: 1.42, rz: 0.94, pow: 7 }, { y: 0.12, rx: 1.3, rz: 0.8, pow: 5 },
      ], 48, { steps: 2, capTop: 0.02 }), 2.4), { p: [0.46, 2.16, 0] });
      parts.add('glassDark', bevelBox(0.04, 1.02, 1.72, 0.015, 2), { p: [-1.27, 1.79, 0], r: [0, 0, -0.616] });
      parts.add('vanPaint', projectUV(bevelBox(0.84, 0.09, 1.8, 0.04, 3), 2.4), { p: [-1.94, 1.25, 0], r: [0, 0, 0.25] });
      parts.add('vanPaint', projectUV(bevelBox(0.14, 0.72, 1.84, 0.06, 3), 2.4), { p: [-2.35, 0.8, 0] });
      for (let i = 0; i < 4; i++) parts.add('steelDark', block(0.04, 0.035, 0.9, 0.01), { p: [-2.43, 0.78 + i * 0.07, 0] });
      for (const side of [-1, 1]) {
        parts.add('chrome', lathe([[0.13, 0], [0.14, 0.05], [0.11, 0.06], [0.1, 0.03]], 22), { p: [-2.4, 0.9, side * 0.68], r: [0, 0, Math.PI / 2] });
        parts.add('lampWarm', superEllipsoid(0.03, 0.1, 0.1, 1, 1, 16), { p: [-2.43, 0.9, side * 0.68] });
        parts.add('neonRed', bevelBox(0.03, 0.2, 0.09, 0.012, 1), { p: [1.915, 0.95, side * 0.91] });
        parts.add('steel', rod([1.92, 1.24, side * 0.82], [2.5, 0.57, side * 0.82], 0.01, 5));
        parts.add('steel', rod([1.88, 1.82, side * 0.82], [2.36, 2.38, side * 0.82], 0.017, 6));
      }
      parts.add('chrome', projectUV(bevelBox(0.14, 0.16, 1.96, 0.05, 3), 2), { p: [-2.46, 0.5, 0], r: [0.02, 0, 0.1] });
      parts.add('steelDark', block(0.12, 0.12, 1.8, 0.03), { p: [1.96, 0.4, 0] });
      parts.add(plate, new THREE.PlaneGeometry(0.4, 0.11), { p: [2.025, 0.4, 0], r: [0, Math.PI / 2, 0] });

      // Load bay
      parts.add('catwalk', projectUV(bevelBox(2.6, 0.08, 1.74, 0.02, 1), 1.6), { p: [0.6, 0.51, 0] });
      parts.add('steelDark', block(0.05, 1.6, 1.74, 0.015), { p: [-0.3, 1.36, 0] });
      parts.add('cloth', block(0.5, 0.62, 0.5, 0.1, 3), { p: [-0.62, 1.35, 0.42] });
      parts.add('cloth', superEllipsoid(0.09, 0.12, 0.15, 0.6, 0.6, 14), { p: [-0.6, 1.76, 0.42] });
      parts.add('steelDark', new THREE.TorusGeometry(0.19, 0.016, 8, 26), { p: [-1.12, 1.4, 0.42], r: [0, Math.PI / 2, 0.5] });
      parts.add('lampWarm', bevelBox(0.9, 0.025, 0.09, 0.01, 1), { p: [1, 2.13, 0] });
      parts.add('steel', block(1.3, 0.03, 0.36, 0.01), { p: [0.55, 1.4, -0.64] });
      for (const [x, size, material] of [[0.08, 0.26, 'machineViolet'], [0.42, 0.2, 'paintGreen'], [0.74, 0.28, 'wood'], [1.04, 0.18, 'machineMustard']]) {
        parts.add(material, block(size, size * 0.9, 0.26, 0.02), { p: [x, 1.415 + size * 0.45, -0.64] });
      }
      parts.add('paintRed', block(0.5, 0.22, 0.26, 0.03), { p: [0.9, 0.67, -0.52] });
      parts.add('chrome', taperTube([[0.76, 0.78, -0.52], [0.78, 0.86, -0.52], [1.02, 0.86, -0.52], [1.04, 0.78, -0.52]], 0.012, 6));
      for (let i = 0; i < 4; i++) parts.add('rubber', new THREE.TorusGeometry(0.22 - i * 0.012, 0.022, 8, 28), { p: [-0.24 + i * 0.036, 1.5, 0.36], r: [0, Math.PI / 2, 0] });
      coneParts(parts, 0.12, 0.55, -0.5);
      coneParts(parts, 0.12, 0.64, -0.5);
      coneParts(parts, 0.3, 0.55, 0.62);
      // It is a good scarf.
      parts.add('clothRed', taperTube([[1.52, 1.92, -0.8], [1.5, 1.6, -0.76], [1.54, 1.2, -0.77], [1.5, 0.95, -0.74]], [0.035, 0.07, 0.08, 0.085], 10), { s: [1, 1, 1] });
      for (let i = 0; i < 5; i++) parts.add('clothRed', rod([1.44 + i * 0.03, 0.92, -0.74], [1.43 + i * 0.033, 0.82, -0.73], 0.007, 4));
      parts.add('brass', taperTube([[1.52, 1.96, -0.86], [1.52, 1.92, -0.78], [1.52, 1.98, -0.75]], 0.012, 6));

      // Tailgate down, hatch up
      parts.add('vanPaint', projectUV(bevelBox(0.66, 0.07, 1.74, 0.025, 2), 2.4), { p: [2.25, 0.52, 0] });
      parts.add('catwalk', projectUV(bevelBox(0.54, 0.014, 1.58, 0.005, 1), 1.6), { p: [2.25, 0.557, 0] });
      parts.add('vanPaint', projectUV(bevelBox(0.92, 0.06, 1.76, 0.025, 2), 2.4), { p: [2.3, 2.38, 0], r: [0, 0, 0.42] });
      parts.add('glassDark', bevelBox(0.5, 0.07, 1.3, 0.02, 1), { p: [2.34, 2.4, 0], r: [0, 0, 0.42] });
      parts.add('steelDark', taperTube([[1.6, 0.36, -0.5], [1.95, 0.32, -0.5], [2.1, 0.32, -0.5]], 0.04, 10));
      parts.add('steelDark', lathe([[0.12, 0], [0.13, 0.05], [0.1, 0.07], [0, 0.07]], 20), { p: [-0.5, 2.27, 0] });
      for (const z of [-0.6, 0.6]) parts.add('steelDark', rod([-0.4, 2.36, z], [1.6, 2.36, z], 0.022, 8));
      for (const x of [-0.2, 0.6, 1.4]) parts.add('steelDark', rod([x, 2.36, -0.6], [x, 2.36, 0.6], 0.018, 6));
    });

    const beacon = this.cached('van-beacon', (parts) => {
      parts.add('energyOrange', lathe([[0.09, 0], [0.09, 0.1], [0.06, 0.16], [0, 0.17]], 20, { smooth: 50 }));
      parts.add('chrome', bevelBox(0.02, 0.13, 0.15, 0.006, 1), { p: [0.07, 0.07, 0] });
      parts.add('glass', lathe([[0.12, -0.01], [0.12, 0.13], [0.08, 0.2], [0, 0.215]], 22, { smooth: 50 }));
    });
    beacon.position.set(-0.5, 2.34, 0);
    group.add(beacon);
    group.userData.seat = new THREE.Vector3(2.28, 0.565, 0.3);
    group.userData.beacon = beacon;
    group.userData.tick = (dt) => {
      beacon.rotation.y += dt * 5.5;
    };
    return group;
  }

  // userData.setTime(minutes) moves the hands, userData.slot is where the card goes.
  timeClock() {
    const name = this._label('CLOCK IN\nTHEN COMPLAIN', { w: 384, h: 128, bg: '#fff2d4', fg: '#141b3c', border: true, wear: 0.4 });
    const dial = this._label('12\n\n\n\n6', { w: 256, h: 256, bg: '#fff9ea', fg: '#141b3c', wear: 0.1, radius: 0.5 }, { glow: 0.35 });
    const group = this.cached('timeClock', (parts, rng) => {
      parts.add('steelDark', lathe([[0.26, 0], [0.26, 0.04], [0.1, 0.09], [0.055, 0.16], [0.055, 0.95], [0, 0.95]], 24));
      parts.add('armorBlue', projectUV(bevelBox(0.52, 0.8, 0.26, 0.06, 4), 1.2), { p: [0, 1.32, 0] });
      parts.add('brass', lathe([[0.2, 0], [0.215, 0.02], [0.2, 0.045], [0.18, 0.03]], 36), { p: [0, 1.5, 0.12], r: [Math.PI / 2, 0, 0] });
      parts.add(dial, new THREE.CircleGeometry(0.185, 36), { p: [0, 1.5, 0.137] });
      for (let i = 0; i < 12; i++) {
        if (i === 0 || i === 6) continue;
        const a = (i / 12) * TAU;
        parts.add('steelDark', bevelBox(0.01, 0.026, 0.004, 0.0015, 1), { p: [Math.sin(a) * 0.158, 1.5 + Math.cos(a) * 0.158, 0.141], r: [0, 0, -a] });
      }
      parts.add('steelDark', block(0.3, 0.05, 0.05, 0.015), { p: [0, 1.17, 0.135] });
      parts.add('lampWarm', bevelBox(0.22, 0.01, 0.01, 0.003, 1), { p: [0, 1.17, 0.162] });
      parts.add('paper', block(0.16, 0.11, 0.004, 0.001, 1), { p: [0, 1.225, 0.135] });
      parts.add(name, new THREE.PlaneGeometry(0.4, 0.13), { p: [0, 1.04, 0.132] });
      parts.add('chrome', taperTube([[0.26, 1.2, 0.02], [0.36, 1.24, 0.06], [0.4, 1.36, 0.08]], 0.015, 8));
      parts.add('paintRed', ball(0.035, 12), { p: [0.4, 1.39, 0.08] });
      parts.add('domeMustard', loft([{ y: 0, rx: 0.29, rz: 0.16, pow: 5 }, { y: 0.05, rx: 0.27, rz: 0.14, pow: 4 }], 28, { steps: 2 }), { p: [0, 1.71, 0] });
      // Cards of everybody who has already gone home
      parts.add('steelDark', block(0.3, 0.56, 0.06, 0.015), { p: [-0.46, 1.32, 0] });
      for (let i = 0; i < 5; i++) {
        parts.add('paper', block(0.22, 0.1, 0.006, 0.002, 1), { p: [-0.46 + rng.range(-0.01, 0.01), 1.14 + i * 0.1, 0.036], r: [-0.12, 0, rng.range(-0.04, 0.04)] });
        parts.add('steel', block(0.26, 0.02, 0.03, 0.006, 1), { p: [-0.46, 1.095 + i * 0.1, 0.044] });
      }
    });
    const hand = (length, width) => {
      const pivot = new THREE.Group();
      pivot.position.set(0, 1.5, 0.146);
      pivot.add(mesh(place(bevelBox(width, length, 0.005, 0.002, 1), { p: [0, length * 0.42, 0] }), this.mats.get('gunmetal'), { cast: false }));
      group.add(pivot);
      return pivot;
    };
    const hour = hand(0.1, 0.018);
    const minute = hand(0.15, 0.011);
    group.userData.setTime = (minutes) => {
      hour.rotation.z = -((minutes / 720) % 1) * TAU;
      minute.rotation.z = -((minutes / 60) % 1) * TAU;
    };
    group.userData.setTime(360);
    group.userData.slot = new THREE.Vector3(0, 1.2, 0.16);
    return group;
  }

  // ---------------------------------------------------------------- 17:58
  frontStep() {
    const number = this._label('14', { w: 192, h: 128, bg: '#1a3592', fg: '#fff6df', border: true, wear: 0.15 });
    const mat = this._label('WIPE YOUR FEET', { w: 384, h: 192, bg: '#8a5a3c', fg: '#3a2430', border: true, wear: 0.8 });
    const bill = this._label('FINAL\nNOTICE', { w: 192, h: 128, bg: '#f6f0df', fg: '#d11f2d', wear: 0.1 });
    const glow = this.mats.neon('#ffbe78', 1.25);
    const group = this.cached('frontStep', (parts) => {
      const wall = -1.65;
      const face = wall + 0.15;
      // Wall with openings for door and window
      parts.add('brick', projectUV(extrudePanel({
        outline: [[-4.2, -0.3], [4.2, -0.3], [4.2, 4.4], [-4.2, 4.4]],
        holes: [[[-0.56, 0.36], [0.56, 0.36], [0.56, 2.86], [-0.56, 2.86]], [[1.3, 1.1], [3.1, 1.1], [3.1, 2.6], [1.3, 2.6]], archPoints(0.8, 1.2, -2.3, 1.3)],
      }, 0.3, 0.01), 1.25), { p: [0, 0, wall] });
      // Two steps worn hollow in the middle by everybody coming home
      const hollow = (p, n) => (n.y > 0.5 ? -0.014 * Math.exp(-((p.x / 0.5) ** 2)) : 0);
      const tread = (w, h, d) => sculpt(projectUV(bevelBox(w, h, d, 0.03, 8), 3), hollow);
      parts.add('concrete', tread(2.3, 0.36, 1.15), { p: [0, 0.18, -0.93] });
      parts.add('concrete', tread(2.8, 0.18, 1.7), { p: [0, 0.09, -0.65] });
      parts.add('pavement', projectUV(bevelBox(9, 0.1, 4.6, 0.03, 1), 3), { p: [0, -0.05, 0.75] });

      // Door: four panels, a lit fanlight, a brass letterbox
      parts.add('doorPaint', projectUV(bevelBox(1, 2.02, 0.07, 0.012, 2), 1.1), { p: [0, 1.38, wall] });
      for (const x of [-0.23, 0.23]) {
        for (const [y, h] of [[0.86, 0.6], [1.86, 0.74]]) {
          parts.add('doorPaint', projectUV(bevelBox(0.34, h, 0.035, 0.014, 2), 1.1), { p: [x, y, wall + 0.042] });
        }
      }
      parts.add('brass', block(0.26, 0.07, 0.02, 0.008), { p: [0, 1.34, wall + 0.05] });
      parts.add('brass', ball(0.035, 14), { p: [0.41, 1.32, wall + 0.08] });
      parts.add(glow, bevelBox(1, 0.3, 0.03, 0.01, 1), { p: [0, 2.62, wall] });
      for (const x of [-0.5, -0.17, 0.17, 0.5]) parts.add('paintWhite', block(0.04, 0.32, 0.06, 0.01), { p: [x, 2.62, wall + 0.02] });
      parts.add('paintWhite', block(1.12, 0.07, 0.14, 0.015), { p: [0, 2.43, wall + 0.04] });
      for (const side of [-1, 1]) parts.add('paintWhite', block(0.11, 2.56, 0.2, 0.02), { p: [side * 0.6, 1.64, wall + 0.1] });
      parts.add('paintWhite', block(1.36, 0.13, 0.24, 0.03), { p: [0, 2.94, wall + 0.12] });
      parts.add(number, new THREE.PlaneGeometry(0.3, 0.2), { p: [-0.86, 2.06, face + 0.012] });

      // Canopy and porch lamp
      parts.add('domeMustard', tileUV(loft([
        { y: 0, rx: 1, rz: 0.5, pow: 5 }, { y: 0.06, rx: 1, rz: 0.5, pow: 5 }, { y: 0.2, rx: 0.78, rz: 0.34, pow: 4 },
      ], 36, { steps: 3 }), 2, 1), { p: [0, 3.12, face + 0.42] });
      for (const side of [-1, 1]) parts.add('steelDark', taperTube([[side * 0.84, 2.66, face], [side * 0.84, 2.86, face + 0.2], [side * 0.84, 3.12, face + 0.66]], 0.024, 8));
      parts.add('brass', taperTube([[0.92, 2.22, face], [0.92, 2.36, face + 0.1], [0.92, 2.34, face + 0.24]], 0.018, 8));
      parts.add('lampWarm', superEllipsoid(0.08, 0.11, 0.08, 1, 1, 18), { p: [0.92, 2.16, face + 0.24] });
      parts.add('brass', lathe([[0.12, 0], [0.11, 0.03], [0.04, 0.08], [0, 0.1]], 18), { p: [0.92, 2.26, face + 0.24] });
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU + 0.78;
        parts.add('brass', rod([0.92 + Math.cos(a) * 0.1, 2.03, face + 0.24 + Math.sin(a) * 0.1], [0.92 + Math.cos(a) * 0.1, 2.27, face + 0.24 + Math.sin(a) * 0.1], 0.006, 5));
      }

      // The kitchen: light, curtains, two people who were told to wait at the table
      parts.add(glow, bevelBox(1.84, 1.54, 0.04, 0.01, 1), { p: [2.2, 1.85, wall - 0.3] });
      for (const [x, y, s] of [[1.86, 1.3, 1.08], [2.36, 1.24, 0.92]]) {
        parts.add('hair', superEllipsoid(0.13 * s, 0.15 * s, 0.13 * s, 1, 1, 18), { p: [x, y + 0.1, wall - 0.14] });
        parts.add('clothRed', superEllipsoid(0.2 * s, 0.17 * s, 0.1, 0.8, 0.8, 18), { p: [x, y - 0.15, wall - 0.14] });
      }
      for (const side of [-1, 1]) {
        const folds = [];
        for (let i = 0; i <= 18; i++) folds.push([i * 0.027, Math.sin(i * 1.15) * 0.028]);
        const curtain = extrudePanel([...folds, ...folds.slice().reverse().map(([x, y]) => [x, y + 0.014])], 1.5, 0.002);
        parts.add('cloth', curtain, { p: [side > 0 ? 2.62 : 1.31, 1.85, wall - 0.06], r: [Math.PI / 2, 0, 0] });
      }
      parts.add('glass', bevelBox(1.8, 1.5, 0.015, 0.005, 1), { p: [2.2, 1.85, wall + 0.02] });
      for (const [x, y, w, h] of [[2.2, 1.12, 1.84, 0.07], [2.2, 2.58, 1.84, 0.07], [1.33, 1.85, 0.07, 1.5], [3.07, 1.85, 0.07, 1.5], [2.2, 1.85, 0.05, 1.5], [2.2, 2.1, 1.8, 0.045]]) {
        parts.add('paintWhite', block(w, h, 0.08, 0.014), { p: [x, y, wall + 0.06] });
      }
      parts.add('plaster', projectUV(bevelBox(2.04, 0.09, 0.34, 0.025, 2), 2), { p: [2.2, 1.05, wall + 0.22] });
      parts.add('wood', block(1.6, 0.2, 0.2, 0.02, 2, 0.9), { p: [2.2, 1.19, wall + 0.27] });
      for (let i = 0; i < 9; i++) {
        const x = 1.5 + i * 0.175;
        const top = 1.4 + (i % 3) * 0.035;
        parts.add('paintGreen', rod([x, 1.26, wall + 0.27], [x + 0.02, top, wall + 0.29], 0.008, 5));
        parts.add(i % 2 ? 'paintRed' : 'domeMustard', superEllipsoid(0.045, 0.034, 0.045, 1, 1, 10), { p: [x + 0.02, top + 0.015, wall + 0.29] });
      }
      parts.add(glow, extrudePanel(archPoints(0.82, 1.22), 0.03, 0.005), { p: [-2.3, 1.29, wall - 0.05] });
      parts.add('paintWhite', block(0.04, 1.2, 0.06, 0.01), { p: [-2.3, 1.9, wall + 0.02] });
      parts.add('paintWhite', block(0.8, 0.04, 0.06, 0.01), { p: [-2.3, 2, wall + 0.02] });
      parts.add('plaster', projectUV(bevelBox(1, 0.09, 0.3, 0.025, 2), 2), { p: [-2.3, 1.25, wall + 0.2] });

      // Letterbox with today's post
      parts.add('paintRed', projectUV(bevelBox(0.3, 0.36, 0.14, 0.04, 3), 1), { p: [-1.1, 1.36, face + 0.07] });
      parts.add('steelDark', block(0.2, 0.025, 0.02, 0.006), { p: [-1.1, 1.48, face + 0.142] });
      for (let i = 0; i < 3; i++) {
        parts.add('paper', block(0.17, 0.12, 0.005, 0.0015, 1), { p: [-1.13 + i * 0.03, 1.535 + i * 0.012, face + 0.08 + i * 0.016], r: [-0.2, 0, (i - 1) * 0.2] });
      }
      parts.add(bill, new THREE.PlaneGeometry(0.15, 0.1), { p: [-1.07, 1.565, face + 0.12], r: [-0.2, 0, 0.2] });
      parts.add(mat, place(new THREE.PlaneGeometry(0.78, 0.4), { r: [-Math.PI / 2, 0, 0] }), { p: [0, 0.366, -1.22] });

      // Flower pots either side of the steps
      for (const [x, s] of [[-1.62, 1], [1.7, 0.8]]) {
        parts.add('terrace', lathe([[0.13, 0], [0.19, 0.28], [0.215, 0.29], [0.215, 0.35], [0.18, 0.35], [0.17, 0.28], [0, 0.28]], 26), { p: [x, 0, -0.95], s });
        for (let i = 0; i < 7; i++) {
          parts.add('palmLeaf', createFrond(0.42 * s, 0.09, { lift: 1.5, droop: 1.3, leaflets: 8, seed: 70 + i }), { p: [x, 0.29 * s, -0.95], r: [0, (i / 7) * TAU, 0] });
        }
      }
    });
    group.userData.seat = new THREE.Vector3(0, 0.35, -0.5);
    group.userData.door = new THREE.Vector3(0, 0.36, -1.5);
    group.userData.lamp = new THREE.Vector3(0.92, 2.16, -1.26);
    return group;
  }

  // Two pairs. One of the four has fallen over, as one always has.
  kidsBoots() {
    return this.cached('kidsBoots', (parts) => {
      parts.append(bootParts(this.mats, 'paintRed'), { p: [0, 0, 0], r: [0, -0.5, 0] });
      parts.append(bootParts(this.mats, 'paintRed'), { p: [0.02, 0, 0.13], r: [0, -0.3, 0] });
      parts.append(bootParts(this.mats, 'paintGreen'), { p: [0.27, 0, 0.02], r: [0, -0.7, 0], s: 0.78 });
      parts.append(bootParts(this.mats, 'paintGreen'), { p: [0.35, 0.034, 0.16], r: [Math.PI / 2, 0, 0.6], s: 0.78 });
    });
  }

  bicycle() {
    return this.cached('bicycle', (parts) => {
      const r = 0.25;
      const back = [-0.42, r, 0];
      const front = [0.44, r, 0];
      for (const [x, y] of [back, front]) {
        parts.add('rubber', new THREE.TorusGeometry(r - 0.02, 0.022, 10, 36), { p: [x, y, 0] });
        parts.add('chrome', new THREE.TorusGeometry(r - 0.045, 0.009, 6, 36), { p: [x, y, 0] });
        parts.add('chrome', rod([x, y, -0.05], [x, y, 0.05], 0.018, 8));
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * TAU;
          parts.add('chrome', rod([x, y, i % 2 ? 0.02 : -0.02], [x + Math.cos(a) * (r - 0.045), y + Math.sin(a) * (r - 0.045), 0], 0.0025, 4));
        }
        parts.add('domeMustard', new THREE.TorusGeometry(r + 0.025, 0.014, 6, 20, Math.PI * 0.7), { p: [x, y, 0], r: [0, 0, 0.45], s: [1, 1, 2] });
      }
      const crank = [-0.06, 0.24, 0];
      const seat = [-0.17, 0.56, 0];
      const head = [0.3, 0.6, 0];
      const tube = (a, b, t = 0.016) => parts.add('paintRed', rod(a, b, t, 10));
      tube(crank, seat);
      tube(crank, [0.31, 0.54, 0], 0.019);
      tube([-0.155, 0.52, 0], head);
      for (const z of [-0.04, 0.04]) {
        tube([-0.16, 0.53, z * 0.4], [back[0], back[1], z], 0.009);
        tube([crank[0], crank[1], z * 0.4], [back[0], back[1], z], 0.009);
        parts.add('chrome', taperTube([[0.31, 0.52, z * 0.7], [0.36, 0.4, z], [front[0], front[1], z]], 0.011, 8));
      }
      parts.add('chrome', rod(seat, [-0.195, 0.64, 0], 0.011, 8));
      parts.add('leather', superEllipsoid(0.12, 0.03, 0.06, 0.8, 1, 18), { p: [-0.19, 0.655, 0] });
      parts.add('chrome', rod([0.3, 0.58, 0], [0.27, 0.76, 0], 0.012, 8));
      parts.add('chrome', taperTube([[0.16, 0.79, -0.23], [0.25, 0.78, -0.12], [0.27, 0.76, 0], [0.25, 0.78, 0.12], [0.16, 0.79, 0.23]], 0.01, 8));
      for (const side of [-1, 1]) {
        parts.add('armorBlue', rod([0.2, 0.786, side * 0.18], [0.11, 0.792, side * 0.26], 0.017, 10));
        // Streamers: essential equipment
        for (let i = 0; i < 4; i++) {
          parts.add(i % 2 ? 'paintWhite' : 'paintRed', taperTube([[0.11, 0.79, side * 0.26], [0.05, 0.75 + i * 0.01, side * (0.29 + i * 0.01)], [0.03, 0.66, side * (0.28 + i * 0.016)]], 0.0035, 4));
        }
        parts.add('steelDark', rod([crank[0], crank[1], 0], [crank[0] + side * 0.09, crank[1] - side * 0.04, side * 0.05], 0.009, 6));
        parts.add('rubber', block(0.07, 0.02, 0.06, 0.006), { p: [crank[0] + side * 0.09, crank[1] - side * 0.04, side * 0.085] });
      }
      parts.add('chrome', new THREE.TorusGeometry(0.055, 0.008, 6, 22), { p: [crank[0], crank[1], 0.03] });
      parts.add('wood', tileUV(lathe([[0.07, 0], [0.1, 0.13], [0.108, 0.14], [0.095, 0.14], [0.066, 0.012], [0, 0.01]], 20), 3, 1), { p: [0.41, 0.62, 0] });
      parts.add('lampWarm', ball(0.022, 10), { p: [0.4, 0.58, 0] });
      parts.add('steelDark', rod([-0.12, 0.22, 0.02], [-0.18, 0.005, 0.16], 0.008, 6));
    });
  }

  // ---------------------------------------------------------------- things he carries
  milkCarton() {
    const label = this._label('MILK', { w: 256, h: 192, bg: null, fg: '#1a3592', wear: 0 });
    const band = this._label('FRESH', { w: 256, h: 64, bg: '#2f62d9', fg: '#ffffff', wear: 0 });
    return this.cached('milkCarton', (parts) => {
      const w = 0.095;
      const h = 0.17;
      parts.add('paintWhite', bevelBox(w, h, w, 0.005, 2), { p: [0, h / 2, 0] });
      parts.add('paintWhite', extrudePanel([[-w / 2, 0], [w / 2, 0], [0.006, 0.05], [-0.006, 0.05]], w * 0.97, 0.003), { p: [0, h - 0.002, 0], r: [0, Math.PI / 2, 0] });
      parts.add('paintWhite', bevelBox(w * 0.98, 0.026, 0.009, 0.002, 1), { p: [0, h + 0.058, 0] });
      parts.add('armorBlue', lathe([[0.016, 0], [0.016, 0.014], [0.013, 0.017], [0, 0.017]], 18), { p: [0, h + 0.02, 0.03], r: [0.75, 0, 0] });
      for (let i = 0; i < 4; i++) {
        const turn = { r: [0, (i / 4) * TAU, 0] };
        parts.add(label, place(new THREE.PlaneGeometry(0.084, 0.062), { p: [0, 0.112, w / 2 + 0.001] }), turn);
        parts.add(band, place(new THREE.PlaneGeometry(0.092, 0.026), { p: [0, 0.04, w / 2 + 0.001] }), turn);
      }
    });
  }

  thermos() {
    return this.cached('thermos', (parts) => {
      parts.add('armorBlue', tileUV(lathe([[0.034, 0.012], [0.042, 0.018], [0.042, 0.19], [0.036, 0.205]], 28, { smooth: 40 }), 1));
      parts.add('steel', lathe([[0, 0], [0.036, 0], [0.04, 0.005], [0.04, 0.016], [0.034, 0.02]], 28));
      parts.add('steel', lathe([[0.037, 0.2], [0.041, 0.203], [0.041, 0.212], [0.035, 0.215]], 28));
      parts.add('armorYellow', lathe([[0.036, 0.214], [0.038, 0.222], [0.035, 0.27], [0.03, 0.276], [0, 0.277]], 28));
      parts.add('armorYellow', lathe([[0.0425, 0.085], [0.0432, 0.087], [0.0432, 0.1], [0.0425, 0.102]], 28));
      parts.add('rubber', taperTube([[0.036, 0.262, 0], [0.058, 0.258, 0], [0.058, 0.232, 0], [0.037, 0.228, 0]], 0.0045, 8));
    });
  }

  sandwich() {
    return this.cached('sandwich', (parts) => {
      const crumple = (p, n) => Math.sin(p.x * 95 + p.y * 130) * Math.sin(p.z * 110 - p.y * 60) * 0.0022 * (1 - Math.abs(n.y) * 0.3);
      parts.add('foil', sculpt(superEllipsoid(0.082, 0.034, 0.056, 0.42, 0.42, 44), crumple), { p: [-0.018, 0.036, 0] });
      // Foil folded back from the end that has been started on
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU;
        parts.add('foil', bevelBox(0.034, 0.003, 0.036, 0.001, 1), { p: [0.066, 0.036 + Math.sin(a) * 0.032, Math.cos(a) * 0.052], r: [a, 0, 0.35 * Math.sin(a)] });
      }
      const slice = (material, y, h, reach, grow = 0) =>
        parts.add(material, superEllipsoid(0.05, h, 0.046 + grow, 0.35, 0.5, 26), { p: [0.05 + reach, y, 0] });
      slice('wood', 0.054, 0.01, 0);
      slice('paintGreen', 0.043, 0.004, 0.004, 0.004);
      slice('domeMustard', 0.037, 0.004, 0.001, 0.002);
      slice('lip', 0.031, 0.005, 0.003);
      slice('wood', 0.019, 0.01, 0);
    });
  }
}