/**
 * 16-bit Gothic Horror Colour Palettes & Shading Ramp Generators.
 * Crafted in the spirit of 1991 16-bit console masterpieces (5-bit per channel RGB aesthetic):
 * muted midnight purples, coagulated crimsons, cold cathedral ashlar greys,
 * tarnished liturgical gold, spectral ectoplasm cyan, candle amber, and stained-glass jewel tones.
 */

import { clamp, lerp } from '../utils/math.js';

export const PALETTES = {
  VOID_BLACK: '#07050c',
  SHADOW_INK: '#0e0a18',
  OUTLINE_DARK: '#120d1e',

  // Hunter Valerius Vance (Midnight Leather, Crimson Greatcloak, Silver Mail, Tarnished Gold)
  HUNTER: {
    transparent: null,
    outline: '#0d0814',
    skinShadow: '#784838',
    skinMid: '#b87858',
    skinLight: '#e8b088',
    skinHighlight: '#fae0c8',
    hairDark: '#1e1628',
    hairMid: '#382c48',
    hairLight: '#584868',
    leatherDark: '#1e1828',
    leatherMid: '#342840',
    leatherLight: '#504060',
    armorDark: '#303848',
    armorMid: '#586880',
    armorLight: '#90a8c0',
    armorShine: '#d8f0ff',
    cloakDeep: '#380818',
    cloakDark: '#681024',
    cloakMid: '#981830',
    cloakLight: '#c82840',
    cloakHighlight: '#f05060',
    goldDark: '#684810',
    goldMid: '#a87820',
    goldLight: '#e0b038',
    goldShine: '#fff098',
    bootsDark: '#1c1218',
    bootsMid: '#38242c',
    bootsLight: '#583c44'
  },

  // Enchanted Morningstar & Subweapons
  WEAPONS: {
    outline: '#0c0814',
    ironDark: '#2c3040',
    ironMid: '#505870',
    ironLight: '#8898b8',
    ironSpecular: '#e0f0ff',
    enchantDark: '#284888',
    enchantMid: '#4888d8',
    enchantBright: '#80d0ff',
    enchantCore: '#e8fcff',
    woodDark: '#482818',
    woodMid: '#704028',
    woodLight: '#98603c',
    axeBladeMid: '#708098',
    axeBladeEdge: '#d8ecff',
    crossGoldDark: '#785010',
    crossGoldMid: '#b88420',
    crossGoldLight: '#f0c848',
    crossGoldShine: '#fff8b8',
    crossJewel: '#3898f0',
    holyBlueDark: '#183878',
    holyBlueMid: '#3070c8',
    holyBlueLight: '#68b8ff',
    holyBlueBright: '#98e0ff',
    holyFlameCore: '#ffffff',
    flameDeep: '#601020',
    flameRed: '#a81828',
    flameOrange: '#e85820',
    flameYellow: '#f8b838',
    flameWhite: '#fff8d8'
  },

  // Undead Enemies (Ossuary Skeletons, Blood Gargoyles, Catacomb Spiders)
  UNDEAD: {
    outline: '#0e0814',
    boneShadow: '#383040',
    boneDark: '#605468',
    boneMid: '#948898',
    boneLight: '#c8bcc8',
    boneHighlight: '#f4ece8',
    rustDark: '#481c18',
    rustMid: '#783024',
    rustLight: '#a84c34',
    bladeMid: '#687488',
    bladeLight: '#a8b8d0',
    eyeGlowDark: '#901020',
    eyeGlowBright: '#ff3848',
    gargoyleDeep: '#281020',
    gargoyleDark: '#481830',
    gargoyleMid: '#782440',
    gargoyleLight: '#a83854',
    gargoyleWing: '#58142c',
    gargoyleHorn: '#d8c8b8',
    spiderCarapaceDark: '#181424',
    spiderCarapaceMid: '#2c2440',
    spiderCarapaceLight: '#4c4068',
    spiderStripe: '#981830',
    spiderVenomDark: '#185028',
    spiderVenomMid: '#309848',
    spiderVenomBright: '#78f088',
    spiderAcidMid: '#309848',
    spiderAcidBright: '#78f088'
  },

  // Castle Enemies (Spectral Knights & Towering Possessed Armour)
  CASTLE_FOES: {
    outline: '#0c0816',
    wraithDeep: '#102438',
    wraithDark: '#1c405c',
    wraithMid: '#306c90',
    wraithLight: '#58a8c8',
    wraithGlow: '#98f0ff',
    wraithCapeDark: '#201438',
    wraithCapeMid: '#38245c',
    wraithCapeLight: '#583c88',
    dreadArmorDeep: '#181824',
    dreadArmorDark: '#282c3c',
    dreadArmorMid: '#444c64',
    dreadArmorLight: '#6c7898',
    dreadArmorHighlight: '#a8bce0',
    armorSteelDark: '#282c3c',
    armorSteelLight: '#6c7898',
    dreadTrimMid: '#986c20',
    dreadTrimLight: '#d8a840',
    dreadPlumeDark: '#580c1c',
    dreadPlumeMid: '#981830',
    dreadPlumeLight: '#e03448'
  },

  // Stage Boss: Arch-Prelate Malakor, The Sanguine Seraph
  BOSS_MALAKOR: {
    outline: '#0c0612',
    robeDeep: '#1a0c28',
    robeDark: '#2c1440',
    robeMid: '#482064',
    robeLight: '#683088',
    robeHighlight: '#9048b0',
    crimsonDeep: '#380614',
    crimsonDark: '#680c20',
    crimsonMid: '#a41830',
    crimsonBright: '#dc2c44',
    crimsonCore: '#ff7888',
    goldDark: '#604010',
    goldMid: '#9c6c1c',
    goldLight: '#d8a034',
    goldSpecular: '#fff098',
    boneRibDark: '#685868',
    boneRibMid: '#9c8c98',
    boneRibLight: '#d8ccd4',
    boneRibShine: '#ffffff',
    seraphWingDeep: '#300614',
    seraphWingDark: '#540a1e',
    seraphWingMid: '#84122c',
    seraphWingLight: '#b8203c',
    seraphFeatherTip: '#f05064',
    voidCore: '#09040e',
    astralCyan: '#78e8ff'
  },

  // Gothic Architecture Tileset Palette
  TILES: {
    stoneAbyss: '#0c0916',
    stoneDeep: '#181428',
    stoneDark: '#26203c',
    stoneMid: '#3a3254',
    stoneLight: '#544a70',
    stoneHighlight: '#786c98',
    stoneSpecular: '#a89cc8',
    slateDeep: '#121828',
    slateDark: '#1e2840',
    slateMid: '#304060',
    slateLight: '#4c6088',
    brickDeep: '#1c101c',
    brickDark: '#301a2c',
    brickMid: '#482840',
    brickLight: '#683c5c',
    woodDeep: '#180e10',
    woodDark: '#2c1a18',
    woodMid: '#482c24',
    woodLight: '#684234',
    woodHighlight: '#8c5c48',
    mossDeep: '#0e201c',
    mossDark: '#18382c',
    mossMid: '#285840',
    mossLight: '#407c58',
    ironGrateDark: '#1c202c',
    ironGrateMid: '#343c50',
    ironGrateLight: '#586480',
    goldTrimDark: '#583c10',
    goldTrimMid: '#8c641c',
    goldTrimLight: '#c89834',
    spikeShadow: '#202434',
    spikeMid: '#505c78',
    spikeTip: '#b8cce8',
    bloodStain: '#781020'
  },

  // Cathedral Stained-Glass Jewel Tones
  STAINED_GLASS: {
    leadLine: '#0c0814',
    leadHighlight: '#2c243c',
    rubyDark: '#480818',
    rubyMid: '#881028',
    rubyBright: '#c82038',
    rubyGlow: '#ff5868',
    sapphireDark: '#102050',
    sapphireMid: '#1c4088',
    sapphireBright: '#3070c8',
    sapphireGlow: '#68b8ff',
    amberDark: '#583408',
    amberMid: '#986010',
    amberBright: '#d89820',
    amberGlow: '#ffd860',
    amethystDark: '#2c1048',
    amethystMid: '#502078',
    amethystBright: '#7c38b0',
    amethystGlow: '#b870f0',
    emeraldDark: '#0c3824',
    emeraldMid: '#186840',
    emeraldBright: '#28a060',
    emeraldGlow: '#60e090'
  },

  // Interactive Props & Pickups
  PROPS: {
    sconceBronzeDark: '#483010',
    sconceBronzeMid: '#7c541c',
    sconceBronzeLight: '#b8842c',
     brassMid: '#8c641c',
    candleWaxDark: '#988878',
    candleWaxLight: '#dcd0c0',
    flameOuter: '#d84818',
    flameMid: '#f89828',
    flameInner: '#fff098',
    heartDeep: '#480818',
    heartDark: '#781024',
    heartMid: '#b81834',
    heartBright: '#f03048',
    heartShine: '#ff98a8',
    meatDark: '#682418',
    meatMid: '#983c24',
    meatLight: '#c86038',
    meatBone: '#ece0d4',
    orbGlass: '#98e0ff'
  },

  // Multi-Layer Parallax Backdrops
  PARALLAX: {
    skyTop: '#080612',
    skyUpper: '#100c20',
    skyMid: '#18122e',
    skyLower: '#221a3c',
    skyHorizon: '#2e224c',
    eclipseHorizon: '#481028',
    moonShadow: '#686888',
    moonCrater: '#8888a8',
    moonMid: '#b0b4d0',
    moonBright: '#d8dcf0',
    moonCore: '#f4f8ff',
    bloodMoonDeep: '#480818',
    bloodMoonMid: '#881228',
    bloodMoonBright: '#c82438',
    bloodMoonCore: '#ff6878',
    cloudDeep: '#0e0a1a',
    cloudDark: '#181228',
    cloudMid: '#241c38',
    cloudRim: '#3c3058',
    mountainFar: '#141024',
    mountainMid: '#1c1630',
    mountainNear: '#120e20',
    mountainHighlight: '#342850',
    castleSilhouette: '#0c0816',
    castleEdge: '#241c3c',
    castleWindowLit: '#f0a838',
    castleWindowCrimson: '#d82840',
    forestFar: '#100c1e',
    forestMid: '#0c0918',
    forestNear: '#1c162e',
    cryptWaterDeep: '#08101c',
    cryptWaterMid: '#102438',
    cryptWaterSurface: '#244868',
    cryptWaterFoam: '#68a8d8',
    lightningBolt: '#ffffff',
    lightningGlow: '#88b8ff'
  },

  // HUD & Menu Typography
  UI: {
    panelBg: '#100c1c',
    borderCrimson: '#88182c',
    goldDark: '#604010',
    goldMid: '#9c6c1c',
    goldLight: '#d8a034',
    goldBright: '#ecc048',
    goldShine: '#fff4a8',
    textBright: '#f4f0ff',
    textSilver: '#b8b4d0',
    textMuted: '#787090',
    hpPlayerBright: '#ff4858',
    hpPlayerMid: '#b8182c',
    hpPlayerEmpty: '#241424',
    hpBossBright: '#f8a830',
    hpBossMid: '#b85818'
  },

  // Hit-Flash Palettes
  FLASH_WHITE: {
    primary: '#ffffff',
    secondary: '#a8d8ff',
    outline: '#181028'
  },
  FLASH_CRIMSON: {
    primary: '#ff6878',
    secondary: '#a81828',
    outline: '#180810'
  },
  FLASH_HOLY: {
    primary: '#ffffff',
    secondary: '#fff088',
    outline: '#3868a8'
  }
};

const _hexCache = new Map();

export function hexToRgb(hex) {
  if (!hex || typeof hex !== 'string') return { r: 0, g: 0, b: 0 };
  let cached = _hexCache.get(hex);
  if (cached) return cached;

  let clean = hex.charAt(0) === '#' ? hex.slice(1) : hex;
  if (clean.length === 3) {
    clean =
      clean.charAt(0) +
      clean.charAt(0) +
      clean.charAt(1) +
      clean.charAt(1) +
      clean.charAt(2) +
      clean.charAt(2);
  }
  const num = parseInt(clean, 16) || 0;
  cached = {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255
  };
  _hexCache.set(hex, cached);
  return cached;
}

export function hexToRgba(hex, alpha = 1.0) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r},${g},${b},${clamp(alpha, 0, 1)})`;
}

export function lerpColor(hexA, hexB, t) {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const u = clamp(t, 0, 1);
  const r = Math.round(lerp(a.r, b.r, u));
  const g = Math.round(lerp(a.g, b.g, u));
  const bl = Math.round(lerp(a.b, b.b, u));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${bl
    .toString(16)
    .padStart(2, '0')}`;
}