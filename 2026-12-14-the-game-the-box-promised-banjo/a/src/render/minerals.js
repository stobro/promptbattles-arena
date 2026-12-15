import * as THREE from 'three';

import { clamp } from '../core/math.js';

const V3 = THREE.Vector3;

function quantized(x, y, z) {
  return `${Math.round(x * 100000)}:${Math.round(y * 100000)}:${Math.round(z * 100000)}`;
}

function weldedSurface(source) {
  const positions = source.getAttribute('position');
  const colors = source.getAttribute('color');

  const lookup = new Map();
  const vertices = [];
  const faces = [];

  const indices = source.index;
  const count = indices?.count ?? positions.count;

  function vertex(index) {
    const x = positions.getX(index);
    const y = positions.getY(index);
    const z = positions.getZ(index);

    const key = quantized(x, y, z);
    const existing = lookup.get(key);

    const r = colors ? colors.getX(index) : 1;
    const g = colors ? colors.getY(index) : 1;
    const b = colors ? colors.getZ(index) : 1;

    if (existing != null) {
      const item = vertices[existing];

      item.r += r;
      item.g += g;
      item.b += b;
      item.count++;

      return existing;
    }

    const id = vertices.length;

    lookup.set(key, id);

    vertices.push({
      p: new V3(x, y, z),
      r, g, b,
      count: 1
    });

    return id;
  }

  for (let i = 0; i + 2 < count; i += 3) {
    const a = vertex(indices ? indices.getX(i) : i);
    const b = vertex(indices ? indices.getX(i + 1) : i + 1);
    const c = vertex(indices ? indices.getX(i + 2) : i + 2);

    if (a !== b && b !== c && a !== c) {
      faces.push([a, b, c]);
    }
  }

  for (const item of vertices) {
    item.r /= item.count;
    item.g /= item.count;
    item.b /= item.count;
    item.count = 1;
  }

  return { vertices, faces };
}

function subdivide(surface, strength) {
  const { vertices, faces } = surface;
  const count = vertices.length;

  const neighbors = Array.from({ length: count }, () => new Set());
  const edges = new Map();
  const nextFaces = [];

  function register(a, b, opposite) {
    neighbors[a].add(b);
    neighbors[b].add(a);

    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const key = lo * count + hi;

    let edge = edges.get(key);

    if (!edge) {
      edge = { a: lo, b: hi, opposite: [] };
      edges.set(key, edge);
    }

    edge.opposite.push(opposite);
  }

  for (const [a, b, c] of faces) {
    register(a, b, c);
    register(b, c, a);
    register(c, a, b);
  }

  const boundary = new Set();

  for (const edge of edges.values()) {
    if (edge.opposite.length !== 2) {
      boundary.add(edge.a);
      boundary.add(edge.b);
    }
  }

  const result = vertices.map((item, index) => {
    const list = neighbors[index];
    const n = list.size;

    if (boundary.has(index) || n < 3) {
      return { ...item, p: item.p.clone() };
    }

    const beta = n === 3 ? 3 / 16 : 3 / (8 * n);
    const p = item.p.clone().multiplyScalar(1 - n * beta);

    for (const neighbor of list) {
      p.addScaledVector(vertices[neighbor].p, beta);
    }

    p.lerp(item.p, 1 - strength);

    return { ...item, p };
  });

  for (const edge of edges.values()) {
    const a = vertices[edge.a];
    const b = vertices[edge.b];

    const p = new V3().lerpVectors(a.p, b.p, 0.5);

    if (edge.opposite.length === 2) {
      const c = vertices[edge.opposite[0]];
      const d = vertices[edge.opposite[1]];

      const rounded = new V3()
        .addScaledVector(a.p, 0.375)
        .addScaledVector(b.p, 0.375)
        .addScaledVector(c.p, 0.125)
        .addScaledVector(d.p, 0.125);

      p.lerp(rounded, strength);
    }

    edge.index = result.length;

    result.push({
      p,
      r: (a.r + b.r) * 0.5,
      g: (a.g + b.g) * 0.5,
      b: (a.b + b.b) * 0.5,
      count: 1
    });
  }

  function midpoint(a, b) {
    return edges.get(Math.min(a, b) * count + Math.max(a, b)).index;
  }

  for (const [a, b, c] of faces) {
    const ab = midpoint(a, b);
    const bc = midpoint(b, c);
    const ca = midpoint(c, a);

    nextFaces.push(
      [a, ab, ca],
      [b, bc, ab],
      [c, ca, bc],
      [ab, bc, ca]
    );
  }

  return { vertices: result, faces: nextFaces };
}

function finishGeometry(geometry, crystal, quality) {
  const sourceCount = geometry.getAttribute('position')?.count ?? 0;

  if (sourceCount < 12) return;

  let surface = weldedSurface(geometry);

  if (!surface.faces.length) return;

  const originalBounds = new THREE.Box3();

  for (const item of surface.vertices) {
    originalBounds.expandByPoint(item.p);
  }

  const originalSize = originalBounds.getSize(new V3());
  const originalCenter = originalBounds.getCenter(new V3());

  const iterations = sourceCount > 15000
    ? 0
    : sourceCount > 5500
      ? 1
      : crystal
        ? quality === 0 ? 1 : 2
        : quality === 0 ? 1 : 2;

  for (let i = 0; i < iterations; i++) {
    surface = subdivide(
      surface,
      crystal ? (i === 0 ? 0.49 : 0.38) : 0.71
    );
  }

  const bounds = new THREE.Box3();

  for (const item of surface.vertices) {
    bounds.expandByPoint(item.p);
  }

  const size = bounds.getSize(new V3());
  const center = bounds.getCenter(new V3());

  const factor = new V3(
    originalSize.x / Math.max(0.0001, size.x),
    originalSize.y / Math.max(0.0001, size.y),
    originalSize.z / Math.max(0.0001, size.z)
  );

  factor.x = clamp(factor.x, 0.98, 1.13);
  factor.y = clamp(factor.y, 0.98, 1.13);
  factor.z = clamp(factor.z, 0.98, 1.13);

  const positions = new Float32Array(surface.vertices.length * 3);
  const colors = new Float32Array(surface.vertices.length * 3);
  const uv = new Float32Array(surface.vertices.length * 2);
  const indices = new Array(surface.faces.length * 3);

  for (let i = 0; i < surface.vertices.length; i++) {
    const item = surface.vertices[i];
    const p = item.p;

    p.sub(center).multiply(factor).add(originalCenter);

    p.toArray(positions, i * 3);

    const veins = Math.sin(
      p.x * 10.7 + p.y * 15.1 + Math.sin(p.z * 8.5) * 2.15
    );

    const sediment = crystal
      ? 0.97 + veins * 0.036
      : 0.98 + veins * 0.089;

    colors[i * 3] = item.r * sediment;
    colors[i * 3 + 1] = item.g * sediment;
    colors[i * 3 + 2] = item.b * sediment;

    uv[i * 2] = p.x * 0.51 + p.z * 0.32;
    uv[i * 2 + 1] = p.y * 0.51 - p.z * 0.28;
  }

  for (let i = 0; i < surface.faces.length; i++) {
    const [a, b, c] = surface.faces[i];

    indices[i * 3] = a;
    indices[i * 3 + 1] = b;
    indices[i * 3 + 2] = c;
  }

  geometry.setIndex(indices);

  geometry.setAttribute(
    'position', new THREE.BufferAttribute(positions, 3)
  );

  geometry.setAttribute(
    'color', new THREE.BufferAttribute(colors, 3)
  );

  geometry.setAttribute(
    'uv', new THREE.BufferAttribute(uv, 2)
  );

  geometry.deleteAttribute('normal');
  geometry.deleteAttribute('tangent');

  geometry.clearGroups();
  geometry.setDrawRange(0, indices.length);

  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

function installMineralShader(material, atlas, kind) {
  const crystalline = kind === 'amber' || kind === 'frost';
  const cold = kind === 'ice' || kind === 'frost';

  material.flatShading = false;

  material.roughness = crystalline
    ? 0.235
    : cold ? 0.37 : kind === 'slag' ? 0.62 : 0.78;

  material.metalness = crystalline
    ? 0.14
    : kind === 'slag' ? 0.46 : 0.11;

  material.envMapIntensity = crystalline ? 1.13 : 0.78;

  material.clearcoat = crystalline ? 0.49 : cold ? 0.31 : 0.065;
  material.clearcoatRoughness = crystalline ? 0.18 : 0.35;

  material.emissiveIntensity *= 0.73;

  if (!atlas?.isTexture) {
    material.needsUpdate = true;
    return;
  }

  const previous = material.onBeforeCompile;
  const key = material.customProgramCacheKey();

  material.onBeforeCompile = function(shader, renderer) {
    previous.call(this, shader, renderer);

    shader.uniforms.uGeology = { value: atlas };

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
       varying vec3 vStonePosition;
       varying vec3 vStoneNormal;`
    ).replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       vStonePosition = position;
       vStoneNormal = normal;`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
       uniform sampler2D uGeology;
       varying vec3 vStonePosition;
       varying vec3 vStoneNormal;

       vec4 mineralField(vec3 p, vec3 n) {
         vec3 w = pow(abs(n), vec3(3.0));
         w /= max(0.0001, w.x + w.y + w.z);

         return texture2D(uGeology, p.yz) * w.x +
                texture2D(uGeology, p.zx) * w.y +
                texture2D(uGeology, p.xy) * w.z;
       }`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>

       vec3 mineralP = vStonePosition;
       vec3 mineralN = normalize(vStoneNormal);

       vec4 mineralBroad = mineralField(
         mineralP * ${crystalline ? '1.18' : '0.78'},
         mineralN
       );

       vec4 mineralFine = mineralField(
         mineralP * ${crystalline ? '4.2' : '3.1'} +
         mineralBroad.rgb * 0.17,
         mineralN
       );

       float mineralLine = sin(
         mineralP.y * ${crystalline ? '67.0' : '36.0'} +
         mineralP.x * 5.7 +
         mineralBroad.r * 13.0 +
         mineralFine.g * 2.7
       );

       float mineralVein = 1.0 - smoothstep(
         0.012, 0.091,
         abs(mineralBroad.g - 0.51 + (mineralFine.r - 0.5) * 0.21)
       );

       float mineralRelief =
         (mineralBroad.r - 0.5) * 0.72 +
         (mineralFine.g - 0.5) * 0.24 +
         mineralLine * 0.043 -
         mineralVein * 0.093;

       diffuseColor.rgb *= clamp(
         1.0 + mineralRelief * ${crystalline ? '0.51' : '0.91'},
         0.57, 1.29
       );

       diffuseColor.rgb += mineralVein *
         ${cold
           ? 'vec3(0.043, 0.119, 0.18)'
           : 'vec3(0.115, 0.047, 0.012)'};

       diffuseColor.rgb +=
         max(0.0, mineralFine.b - 0.74) *
         ${crystalline
           ? 'vec3(0.17, 0.19, 0.23)'
           : 'vec3(0.063, 0.052, 0.043)'};`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      `#include <roughnessmap_fragment>
       roughnessFactor = clamp(
         roughnessFactor + (mineralFine.r - 0.5) * 0.24,
         0.13, 0.95
       );`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>

       vec3 geoDx = dFdx(-vViewPosition);
       vec3 geoDy = dFdy(-vViewPosition);

       vec3 geoR1 = cross(geoDy, normal);
       vec3 geoR2 = cross(normal, geoDx);
       float geoDet = dot(geoDx, geoR1);

       vec3 geoGradient =
         dFdx(mineralRelief) * geoR1 +
         dFdy(mineralRelief) * geoR2;

       float geoStrength = ${crystalline ? '0.009' : '0.018'};

       if (abs(geoDet) > 0.0000001) {
         normal = normalize(
           normal - geoGradient * geoStrength / geoDet
         );
       }`
    );
  };

  material.customProgramCacheKey = () =>
    `${key}|mineral-finish-v2:${kind}`;

  material.needsUpdate = true;
}

export function createMineralFinish(atlas, quality = 2) {
  const geometries = new WeakSet();
  const materials = new WeakSet();

  let completedRoute = null;
  let disposed = false;

  function prepare(route) {
    if (disposed || !route?.structures || completedRoute === route) return;

    route.structures.traverse(object => {
      if (!object.isMesh || !object.geometry) return;

      const material = object.material;

      if (!material?.isMeshStandardMaterial) return;

      const match = /^Route • (rock|ice|slag|amber|frost) mineral$/
        .exec(material.name);

      if (!match) return;

      const kind = match[1];
      const crystalline = kind === 'amber' || kind === 'frost';

      // The instance batches and prototypes share this geometry. Upgrade
      // the shared surface once, before the first renderer upload.
      if (!geometries.has(object.geometry)) {
        geometries.add(object.geometry);

        finishGeometry(object.geometry, crystalline, quality);

        object.boundingBox = null;
        object.boundingSphere = null;
      }

      if (!materials.has(material)) {
        materials.add(material);

        installMineralShader(material, atlas, kind);
      }
    });

    completedRoute = route;
  }

  return {
    prepare,

    dispose() {
      disposed = true;
      completedRoute = null;

      // The route owns its geometries and materials. The celestial
      // density atlas remains owned by the sky.
    }
  };
}