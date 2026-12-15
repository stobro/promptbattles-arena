import * as THREE from 'three';
import { TAU, clamp, createRandom } from '../core/math.js';
import { COLORS } from '../data/game.js';

const RIM_STATE = new WeakMap();

function colorValue(value, fallback = 0xffffff) {
  return value?.isColor
    ? value.clone()
    : new THREE.Color(value ?? fallback);
}

// Added after physical lighting, before output conversion. The rim is a
// restrained studio fill, not an emissive outline around every silhouette.
export function addRimLight(material, options = {}) {
  if (!material?.isMaterial || material.isMeshBasicMaterial) return material;

  const existing = RIM_STATE.get(material);

  if (existing) {
    if (options.color != null) existing.color.value.set(options.color);
    if (options.strength != null) existing.strength.value = options.strength;
    if (options.power != null) existing.power.value = options.power;
    return material;
  }

  const uniforms = {
    color: options.colorUniform ?? {
      value: colorValue(options.color, 0x8edaff)
    },
    strength: { value: options.strength ?? 0.22 },
    power: { value: options.power ?? 3.2 },
    direction: {
      value: new THREE.Vector3(
        ...(options.direction ?? [0.66, 0.49, -0.4])
      ).normalize()
    }
  };

  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey.bind(material);
  const baseKey = previousKey();

  material.onBeforeCompile = function(shader, renderer) {
    previous.call(this, shader, renderer);

    shader.uniforms.uPorchRimColor = uniforms.color;
    shader.uniforms.uPorchRimStrength = uniforms.strength;
    shader.uniforms.uPorchRimPower = uniforms.power;
    shader.uniforms.uPorchRimDirection = uniforms.direction;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
       uniform vec3 uPorchRimColor;
       uniform float uPorchRimStrength;
       uniform float uPorchRimPower;
       uniform vec3 uPorchRimDirection;`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
        vec3 porchView = normalize(vViewPosition);
        float porchFacing = clamp(dot(normal, porchView), 0.0, 1.0);
        float porchFresnel = pow(1.0 - porchFacing, uPorchRimPower);
        float porchSide = 0.32 + 0.68 *
          smoothstep(-0.48, 0.78, dot(normal, uPorchRimDirection));

        outgoingLight += uPorchRimColor *
          (uPorchRimStrength * porchFresnel * porchSide);
        #include <opaque_fragment>
      `
    );
  };

  material.customProgramCacheKey = () => `${baseKey}|porch-rim-v3`;
  material.needsUpdate = true;
  RIM_STATE.set(material, uniforms);

  return material;
}

function direction(x, y, z) {
  return new THREE.Vector3(x, y, z).normalize();
}

// A small, continuous HDR reflection panorama. Broad reflected windows carry
// the cool sky colors, while narrow cards put moving highlights on brass,
// the banjo hoop, the tip of the nose and the hound's eyes.
export function makeEnvironment(renderer, seed = 0x97122e) {
  const rng = createRandom(seed);
  const width = 256;
  const height = 128;
  const pixels = new Uint16Array(width * height * 4);

  const cards = [
    {
      axis: direction(-0.54, 0.65, 0.72),
      color: [6.1, 3.9, 2.1], power: 25
    },
    {
      axis: direction(0.78, 0.35, -0.69),
      color: [1.5, 3.8, 7.4], power: 43
    },
    {
      axis: direction(-0.42, 0.57, -0.92),
      color: [2.1, 1.2, 4.8], power: 18
    },
    {
      axis: direction(-0.74, -0.17, 0.48),
      color: [7.6, 3.5, 1.1], power: 94
    },
    {
      axis: direction(0.48, 0.81, 0.12),
      color: [2.8, 3.6, 4.2], power: 54
    }
  ];

  const d = new THREE.Vector3();

  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const latitude = (v - 0.5) * Math.PI;
    const cosLat = Math.cos(latitude);
    const sinLat = Math.sin(latitude);

    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const longitude = (u - 0.5) * TAU;

      d.set(
        Math.cos(longitude) * cosLat,
        sinLat,
        Math.sin(longitude) * cosLat
      );

      const sky = 0.5 + 0.5 * d.y;
      const band = Math.exp(-Math.pow(
        (d.y + d.x * 0.22 - d.z * 0.16) * 4.1, 2
      ));

      const shimmer = 1 + rng.signed() * 0.014;

      let r = 0.105 + sky * 0.14 + band * 0.13;
      let g = 0.078 + sky * 0.18 + band * 0.09;
      let b = 0.105 + sky * 0.36 + band * 0.24;

      for (const card of cards) {
        const intensity = Math.pow(Math.max(0, d.dot(card.axis)), card.power);

        r += card.color[0] * intensity;
        g += card.color[1] * intensity;
        b += card.color[2] * intensity;
      }

      const i = (y * width + x) * 4;
      pixels[i] = THREE.DataUtils.toHalfFloat(r * shimmer);
      pixels[i + 1] = THREE.DataUtils.toHalfFloat(g * shimmer);
      pixels[i + 2] = THREE.DataUtils.toHalfFloat(b * shimmer);
      pixels[i + 3] = THREE.DataUtils.toHalfFloat(1);
    }
  }

  const source = new THREE.DataTexture(
    pixels, width, height, THREE.RGBAFormat, THREE.HalfFloatType
  );

  source.name = 'Evening Freight • reflection panorama';
  source.mapping = THREE.EquirectangularReflectionMapping;
  source.colorSpace = THREE.LinearSRGBColorSpace;
  source.minFilter = THREE.LinearFilter;
  source.magFilter = THREE.LinearFilter;
  source.generateMipmaps = false;
  source.needsUpdate = true;

  const supportsHDR = renderer?.isWebGLRenderer &&
    renderer.extensions.has('EXT_color_buffer_float');

  if (!supportsHDR) return source;

  const generator = new THREE.PMREMGenerator(renderer);
  let target;

  try {
    target = generator.fromEquirectangular(source);
  } finally {
    generator.dispose();
    source.dispose();
  }

  const environment = target.texture;
  environment.name = 'Porch and stars • filtered reflections';

  // The target owns the framebuffer as well as the texture. Keeping the
  // owner outside userData also leaves material and texture cloning safe.
  Object.defineProperty(environment, 'porchRenderTarget', {
    configurable: true,
    enumerable: false,
    value: target
  });

  return environment;
}

const ALIASES = Object.freeze({
  shirt: 'flannel',
  plaid: 'flannel',
  check: 'flannel',
  overalls: 'denim',
  jeans: 'denim',
  denimFold: 'denimDark',
  denimEdge: 'denimLight',
  seam: 'thread',
  stitching: 'thread',
  patchwork: 'quilt',
  hat: 'felt',
  hatFelt: 'felt',
  hatEdge: 'feltLight',
  hatBand: 'leatherDark',
  band: 'leatherDark',
  face: 'skin',
  hand: 'skin',
  hands: 'skin',
  skinWarm: 'skinRose',
  skinShadow: 'skinDark',
  wrinkle: 'crease',
  eyelid: 'skinRose',
  lips: 'lip',
  eye: 'hazel',
  iris: 'hazel',
  eyeWhite: 'sclera',
  eyeGlint: 'glint',
  hair: 'beard',
  silver: 'beardLight',
  whiteHair: 'beard',
  moustache: 'beard',
  mustache: 'beard',
  eyebrow: 'brow',
  dogFur: 'fur',
  hound: 'fur',
  furHoney: 'fur',
  dogHoney: 'fur',
  dogDark: 'furDark',
  dogWhite: 'furSilver',
  dogEar: 'furDark',
  muzzle: 'furSilver',
  nose: 'dogNose',
  wood: 'walnut',
  chair: 'walnut',
  woodDark: 'walnutDark',
  chairDark: 'walnutDark',
  woodLight: 'walnutLight',
  porch: 'paintedPine',
  deck: 'pine',
  boot: 'leather',
  bootLeather: 'leather',
  bootSole: 'sole',
  fingerboard: 'ebony',
  fretboard: 'ebony',
  drum: 'vellum',
  drumHead: 'vellum',
  banjoWood: 'lacquer',
  resonator: 'lacquer',
  metal: 'steel',
  chrome: 'nickel',
  hooks: 'nickel',
  frets: 'nickel',
  strings: 'string',
  brassBright: 'gold',
  brassOld: 'brassDark',
  darkMetal: 'gunmetal',
  iron: 'gunmetal',
  ship: 'enamel',
  hull: 'enamel',
  shipWhite: 'enamel',
  shipDark: 'gunmetal',
  armor: 'enamel',
  armour: 'enamel',
  window: 'glass',
  crystalBlue: 'ice',
  crystalAmber: 'crystal',
  asteroid: 'rock',
  lampGlass: 'glass',
  lampFlame: 'flame',
  engine: 'cyan',
  energy: 'cyan',
  red: 'danger',
  black: 'ebony',
  white: 'ivory'
});

export function createMaterials(renderer, textures, quality = {}) {
  const level = typeof quality === 'number'
    ? quality : quality.level ?? 2;

  const cache = new Map();
  const emissives = new Map();
  const owned = new Set();

  const environment = makeEnvironment(renderer, 0x783151);
  const rimColor = { value: new THREE.Color(0x8edaff) };

  const environmentIntensity = level === 0 ? 0.63 : 0.74;
  const microDetail = level > 0;

  let disposed = false;

  function own(material) {
    owned.add(material);

    const release = () => {
      owned.delete(material);
      material.removeEventListener('dispose', release);
    };

    material.addEventListener('dispose', release);
    return material;
  }

  function physical(name, parameters, rim = 0, power = 3.2) {
    const material = own(new THREE.MeshPhysicalMaterial({
      roughness: 0.72,
      metalness: 0,
      envMap: environment,
      envMapIntensity: environmentIntensity,
      ...parameters
    }));

    material.name = name;

    if (rim > 0) {
      addRimLight(material, {
        colorUniform: rimColor,
        strength: rim,
        power
      });
    }

    return material;
  }

  function standard(name, parameters, rim = 0, power = 3.2) {
    const material = own(new THREE.MeshStandardMaterial({
      roughness: 0.72,
      metalness: 0,
      envMap: environment,
      envMapIntensity: environmentIntensity,
      ...parameters
    }));

    material.name = name;

    if (rim > 0) {
      addRimLight(material, {
        colorUniform: rimColor,
        strength: rim,
        power
      });
    }

    return material;
  }

  function surface(name, bumpScale, force = false) {
    const result = { map: textures.get(name) };

    if (microDetail || force) {
      result.bumpMap = textures.getBump(name);
      result.bumpScale = bumpScale;
      result.roughnessMap = textures.getRoughness(name);
    }

    return result;
  }

  function cloth(name, options = {}) {
    const {
      texture = name,
      label = name,
      bump = 0.0021,
      rim = 0.19,
      rimPower = 3.1,
      sheen = 0.36,
      sheenColor = 0xc9c1b7,
      sheenRoughness = 0.82,
      roughness = 0.9,
      color = 0xffffff,
      ...extra
    } = options;

    const params = {
      color,
      roughness,
      ...surface(texture, bump),
      ...extra
    };

    if (level === 0) return standard(label, params, rim, rimPower);

    return physical(label, {
      ...params,
      sheen,
      sheenColor,
      sheenRoughness
    }, rim, rimPower);
  }

  function metal(name, options = {}) {
    const {
      texture = null,
      label = name,
      color = 0xc7c7c7,
      roughness = 0.34,
      metalness = 0.92,
      bump = 0.00068,
      rim = 0.055,
      clearcoat = 0,
      clearcoatRoughness = 0.24,
      ...extra
    } = options;

    const params = {
      color,
      roughness,
      metalness,
      envMapIntensity: 1.18,
      ...(texture ? surface(texture, bump) : {}),
      ...extra
    };

    if (clearcoat > 0 && level > 0) {
      return physical(label, {
        ...params,
        clearcoat,
        clearcoatRoughness
      }, rim);
    }

    return standard(label, params, rim);
  }

  function emissive(color, intensity = 1) {
    const linear = colorValue(color);
    const key = `${linear.getHexString()}:${intensity}`;

    if (emissives.has(key)) return emissives.get(key);

    const material = own(new THREE.MeshBasicMaterial({
      color: linear.multiplyScalar(intensity),
      toneMapped: true,
      fog: false
    }));

    material.name = `Emission • ${key}`;
    emissives.set(key, material);
    return material;
  }

  function skin(name, color, roughness = 0.62, rim = 0.13) {
    return physical(name, {
      color,
      roughness,
      ...surface('skin', 0.00038, true),
      sheen: level > 0 ? 0.13 : 0,
      sheenColor: 0xe59673,
      sheenRoughness: 0.72,
      specularIntensity: 0.38,
      specularColor: 0xffded0,
      envMapIntensity: 0.49
    }, rim, 3.7);
  }

  function hair(name, color, roughness = 0.68) {
    return cloth('beard', {
      label: name,
      color,
      bump: 0.00062,
      roughness,
      sheen: 0.42,
      sheenColor: 0xffefd5,
      sheenRoughness: 0.48,
      rim: 0.27,
      rimPower: 2.7,
      envMapIntensity: 0.62
    });
  }

  function hound(name, color, roughness = 0.8) {
    return cloth('fur', {
      label: name,
      color,
      roughness,
      bump: 0.00135,
      sheen: 0.48,
      sheenColor: 0xf2c89f,
      sheenRoughness: 0.67,
      rim: 0.23
    });
  }

  function timber(name, texture, color, roughness, coat = 0) {
    const params = {
      color,
      roughness,
      ...surface(texture, 0.0013),
      envMapIntensity: 0.67
    };

    if (coat > 0 && level > 0) {
      return physical(name, {
        ...params,
        clearcoat: coat,
        clearcoatRoughness: 0.3
      }, 0.065);
    }

    return standard(name, params, 0.07);
  }

  function wetEye(name, map) {
    return physical(name, {
      color: 0xffffff,
      map: textures.get(map),
      roughness: 0.23,
      metalness: 0,
      clearcoat: 0.76,
      clearcoatRoughness: 0.09,
      specularIntensity: 0.65,
      envMapIntensity: 0.45
    });
  }

  function factory(name) {
    switch (name) {
      case 'denim':
        return cloth(name, {
          label: 'Indigo • work denim',
          color: 0xf0f6ff,
          sheenColor: 0x86abc9,
          bump: 0.0024,
          roughness: 0.89
        });

      case 'denimDark':
        return cloth('denim', {
          label: 'Denim • deep folds',
          color: 0x99b4d2,
          sheenColor: 0x6686ab,
          roughness: 0.94
        });

      case 'denimLight':
        return cloth('denim', {
          label: 'Denim • rubbed edges',
          color: 0xffffff,
          sheenColor: 0xbed9eb,
          sheen: 0.58,
          roughness: 0.81
        });

      case 'flannel':
        return cloth(name, {
          label: 'Checked red flannel',
          sheenColor: 0xf59d78,
          bump: 0.0016,
          roughness: 0.91
        });

      case 'flannelDark':
        return cloth('flannel', {
          label: 'Flannel • inner folds',
          color: 0xb38487,
          sheenColor: 0x994735
        });

      case 'felt':
        return cloth(name, {
          label: 'Sun-baked tobacco felt',
          color: 0xe1c3a9,
          sheen: 0.29,
          sheenColor: 0xc39573,
          roughness: 0.97,
          bump: 0.0019,
          rim: 0.15
        });

      case 'feltLight':
        return cloth('felt', {
          label: 'Felt • rubbed crown',
          color: 0xffe3bd,
          sheenColor: 0xe0b68c,
          roughness: 0.92
        });

      case 'feltDark':
        return cloth('felt', {
          label: 'Felt • underbrim',
          color: 0x98785f,
          sheen: 0.22,
          sheenColor: 0xac8366,
          roughness: 0.98
        });

      case 'quilt':
        return cloth(name, {
          label: 'Clementine’s Friday quilt',
          sheenColor: 0xffd9a4,
          bump: 0.0026
        });

      case 'thread':
        return standard('Waxed linen thread', {
          color: 0xe1bb79, roughness: 0.86
        }, 0.12);

      case 'threadDark':
        return standard('Dark linen thread', {
          color: 0x684935, roughness: 0.92
        });

      case 'skin':
        return skin('Hollis • skin', 0xeaab86);

      case 'skinRose':
        return skin('Hollis • warm skin', 0xeb9476, 0.64);

      case 'skinLight':
        return skin('Hollis • raised skin', 0xf3be98, 0.63);

      case 'skinDark':
        return skin('Hollis • recessed skin', 0xbb7256, 0.77, 0.08);

      case 'crease':
        return standard('Warm skin crease', {
          color: 0x99583f, roughness: 0.86, envMapIntensity: 0.33
        });

      case 'freckle':
        return standard('Sun freckle', {
          color: 0xa55e42, roughness: 0.78
        });

      case 'lip':
        return skin('Weathered lip', 0xbd6a58, 0.56, 0.08);

      case 'nostril':
        return standard('Nostril and mouth recess', {
          color: 0x44251f, roughness: 0.93, envMapIntensity: 0.23
        });

      case 'nail':
        return physical('Fingernail', {
          color: 0xe3b59b, roughness: 0.48,
          clearcoat: 0.14, clearcoatRoughness: 0.45
        });

      case 'beard':
        return hair('Beard • winter white', 0xfff9ea);

      case 'beardLight':
        return hair('Beard • silver filaments', 0xffffff, 0.59);

      case 'beardDark':
        return hair('Beard • smoke silver', 0xa7acb2, 0.78);

      case 'beardWarm':
        return hair('Beard • old ivory', 0xf1d9b9, 0.72);

      case 'brow':
        return hair('Eyebrows • pewter', 0xc7bda7, 0.72);

      case 'hazel':
        return wetEye('Hollis • hazel eyes', 'hazel');

      case 'dogEye':
        return wetEye('Clementine • brown eyes', 'dogEye');

      case 'sclera':
        return physical('Warm sclera', {
          color: 0xf1e4d6, roughness: 0.28,
          clearcoat: 0.5, clearcoatRoughness: 0.15
        });

      case 'pupil':
        return physical('Pupil', {
          color: 0x101216, roughness: 0.18,
          clearcoat: 0.9, clearcoatRoughness: 0.08
        });

      case 'glint':
        return emissive(0xfff5d9, 2.5);

      case 'fur':
        return hound('Clementine • honey', 0xd2945c);

      case 'furLight':
        return hound('Clementine • warm cream', 0xffe0b2);

      case 'furDark':
        return hound('Clementine • liver', 0x81483a);

      case 'furBlack':
        return hound('Clementine • saddle', 0x493533);

      case 'furSilver':
        return hound('Clementine • silver muzzle', 0xf4e5d4);

      case 'dogNose':
        return physical('Clementine • wet nose', {
          color: 0x312421,
          roughness: 0.31,
          clearcoat: 0.65,
          clearcoatRoughness: 0.16,
          specularIntensity: 0.72
        }, 0.09);

      case 'dogLip':
        return standard('Bloodhound • jowls', {
          color: 0x492d29, roughness: 0.64
        });

      case 'tongue':
        return physical('Bloodhound • tongue', {
          color: 0xbe756b, roughness: 0.49,
          clearcoat: 0.19, clearcoatRoughness: 0.4
        });

      case 'walnut':
        return timber('Steam-bent walnut', 'walnut', 0xf0d7bc, 0.55, 0.22);

      case 'walnutDark':
        return timber('Walnut • old stain', 'walnut', 0x9f7663, 0.59, 0.18);

      case 'walnutLight':
        return timber('Walnut • rubbed edge', 'walnut', 0xffe9c7, 0.49, 0.26);

      case 'lacquer':
        return timber('Evening Freight • lacquer', 'walnut', 0xbe8059, 0.32, 0.74);

      case 'pine':
        return timber('Split porch pine', 'pine', 0xe8d1b8, 0.87);

      case 'paintedPine':
        return timber('Old painted porch pine', 'paintedPine', 0xebe2c8, 0.82);

      case 'leather':
        return physical('Oiled work leather', {
          color: 0xc59d7b, roughness: 0.67,
          ...surface('leather', 0.0023),
          sheen: 0.14, sheenColor: 0xc47d4d
        }, 0.11);

      case 'leatherDark':
        return physical('Dark saddle leather', {
          color: 0x855641,
          roughness: 0.65,
          ...surface('leather', 0.0016),
          clearcoat: 0.13,
          clearcoatRoughness: 0.46
        }, 0.08);

      case 'sole':
        return standard('Boot sole', {
          color: 0x362924, roughness: 0.91
        });

      case 'ebony':
        return standard('Ebony', {
          color: 0x251d20, roughness: 0.49,
          envMapIntensity: 0.5
        }, 0.06);

      case 'ivory':
        return physical('Old ivory', {
          color: 0xf2dfb8, roughness: 0.43,
          clearcoat: 0.15, clearcoatRoughness: 0.38
        });

      case 'pearl':
        return physical('Sunset pearl', {
          color: 0xf4eed9, roughness: 0.26,
          metalness: 0.12, iridescence: level > 0 ? 0.39 : 0,
          iridescenceIOR: 1.31, clearcoat: 0.48
        });

      case 'vellum':
        return physical('Stretched banjo vellum', {
          color: 0xfff8eb, roughness: 0.73,
          ...surface('vellum', 0.00095),
          sheen: 0.12, sheenColor: 0xfce6bb
        }, 0.07);

      case 'brass':
        return metal(name, {
          label: 'Engraved brass', texture: 'brass',
          color: 0xffdfa2, roughness: 0.39, metalness: 0.91
        });

      case 'brassDark':
        return metal(name, {
          label: 'Tarnished brass', texture: 'brass',
          color: 0xb08052, roughness: 0.53, metalness: 0.85
        });

      case 'gold':
        return metal(name, {
          label: 'Polished brass edge', color: 0xffca69,
          roughness: 0.24, metalness: 0.93, clearcoat: 0.22
        });

      case 'copper':
        return metal(name, {
          label: 'Copper winding', color: 0xd78653,
          metalness: 0.92, roughness: 0.32
        });

      case 'steel':
        return metal(name, {
          label: 'Hammered steel', texture: 'steel',
          color: 0xc8d4de, roughness: 0.47, metalness: 0.89
        });

      case 'nickel':
        return metal(name, {
          label: 'Brushed nickel', texture: 'steel',
          color: 0xfff9f2, roughness: 0.25, metalness: 0.94
        });

      case 'string':
        return metal(name, {
          label: 'Music wire', color: 0xffead0,
          roughness: 0.21, metalness: 0.88,
          emissive: 0x5a3922, emissiveIntensity: 0.23
        });

      case 'gunmetal':
        return metal(name, {
          label: 'Carbon steel', texture: 'steel',
          color: 0x4b5669, roughness: 0.46, metalness: 0.84
        });

      case 'enamel':
        return physical('Trust • ceramic enamel', {
          color: 0xe2e7e6, roughness: 0.38,
          metalness: 0.31, ...surface('enamel', 0.00072),
          clearcoat: level > 0 ? 0.39 : 0,
          clearcoatRoughness: 0.25
        }, 0.12);

      case 'enamelRed':
        return physical('Trust • garnet enamel', {
          color: 0xa52e35, roughness: 0.36,
          metalness: 0.37, clearcoat: 0.36,
          clearcoatRoughness: 0.24
        }, 0.13);

      case 'rock':
        return standard('Honeyglass • stone', {
          color: 0x906043, roughness: 0.88,
          metalness: 0.12
        }, 0.1);

      case 'ice':
      case 'crystal':
        return physical(name === 'ice' ? 'Cathedral ice' : 'Honeyglass crystal', {
          color: name === 'ice' ? 0x75d4ef : 0xe4a143,
          roughness: 0.19,
          metalness: 0.16,
          clearcoat: 0.57,
          clearcoatRoughness: 0.13,
          transparent: true,
          opacity: 0.83,
          depthWrite: false,
          side: THREE.DoubleSide,
          emissive: name === 'ice' ? 0x174766 : 0x683512,
          emissiveIntensity: 0.34
        }, 0.31, 2.5);

      case 'glass':
        return physical('Hurricane lamp glass', {
          color: 0xffe7bc,
          transparent: true, opacity: 0.2,
          side: THREE.DoubleSide, depthWrite: false,
          roughness: 0.12, metalness: 0.05,
          clearcoat: 0.88, clearcoatRoughness: 0.06,
          envMapIntensity: 1.36
        }, 0.18);

      case 'tea':
        return physical('Sweet tea', {
          color: 0x9d4a15, roughness: 0.12,
          clearcoat: 0.88, clearcoatRoughness: 0.08
        });

      case 'flame':
        return emissive(0xffac48, 5.1);

      case 'cyan':
        return emissive(COLORS.cyan, 3.25);

      case 'danger':
        return emissive(COLORS.danger, 3.1);

      case 'cable':
        return emissive(COLORS.cable, 3.4);

      case 'sun':
        return emissive(0xffd995, 6.4);

      default:
        throw new RangeError(`Unknown material: ${name}`);
    }
  }

  function get(name) {
    if (disposed) throw new Error('Material library has been disposed.');
    if (name?.isMaterial) return name;

    const key = ALIASES[name] ?? name;

    if (!cache.has(key)) cache.set(key, factory(key));
    return cache.get(key);
  }

  function variant(name, overrides = {}) {
    const source = get(name);
    const material = own(source.clone());

    const {
      rim,
      rimPower,
      label,
      ...properties
    } = overrides;

    material.setValues(properties);
    material.name = label ?? properties.name ?? `${source.name} • variant`;

    // Three intentionally does not copy custom compile callbacks.
    const sourceRim = RIM_STATE.get(source);
    const strength = rim ?? sourceRim?.strength.value ?? 0;

    if (strength > 0) {
      addRimLight(material, {
        colorUniform: rimColor,
        strength,
        power: rimPower ?? sourceRim?.power.value ?? 3.2
      });
    }

    return material;
  }

  function updateLighting(palette, time = 0) {
    const p = palette?.palette ?? palette;
    if (!p) return;

    rimColor.value.set(p.rim ?? COLORS.cold);
    rimColor.value.multiplyScalar(
      clamp(0.96 + 0.028 * Math.sin(time * 0.73), 0.88, 1.1)
    );
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    for (const material of Array.from(owned)) {
      RIM_STATE.delete(material);
      material.dispose();
    }

    if (environment.porchRenderTarget) {
      environment.porchRenderTarget.dispose();
    } else {
      environment.dispose();
    }

    owned.clear();
    cache.clear();
    emissives.clear();
  }

  return {
    get,
    variant,
    cloth,
    metal,
    emissive,
    updateLighting,
    environment,
    dispose,
    textures,
    get count() { return owned.size; }
  };
}