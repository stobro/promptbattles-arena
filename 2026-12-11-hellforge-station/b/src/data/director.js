// ============================================================================
// src/data/director.js
// Director-mode timeline for the 60-second tour. Each entry is a beat with a
// start time (seconds), duration, on-screen caption, an action key consumed by
// camera/director.js, and optional camera keyframes + params.
//
// Camera keyframes: pos arrays [x,y,z], look arrays [x,y,z]; the director
// eases between from/to across the beat duration with a smoothstep curve.
// Every look target is aimed at where the action of that beat happens — the
// burst wall mouth the imps pour through, the staged demons, the lava
// channels, the warden's rise — never bare walls or empty floor. stageDemons
// beats put living demons INSIDE the frame (they hunt the invisible player
// anchor under the camera, so every approach crosses the shot), autoFire
// beats fire the live weapon along the aim, and scripted kills spawn their
// victim dead ahead of the lens.
// ============================================================================

export const TOUR = [
  // ---------------------------------------------------------- 0-4.6 s ----
  {
    t: 0, dur: 4.6,
    caption: 'HELLFORGE STATION — SUBLEVEL 4',
    captionDur: 3.2,
    action: 'corridorGlide',
    cam: {
      from: { pos: [0, 2.4, -64], look: [0.4, 1.9, -50] },
      to:   { pos: [0.3, 2.15, -57.5], look: [2.8, 1.8, -57.9] },
      ease: 'smooth',
    },
    flicker: true,             // corridor panel lights stutter
  },
  // -------------------------------------------------------- 4.6-8 s ------
  // The camera swings to frame the breakaway wall itself, so the burst and
  // the imp pour-in land dead centre of the shot; the pour-in spawns INSIDE
  // the corridor at the breach mouth, charging the lens.
  {
    t: 4.6, dur: 3.4,
    caption: 'CONTAINMENT BREACH',
    captionDur: 2.6,
    action: 'wallBurst',       // east wall explodes, debris + sparks
    params: { shake: 0.9 },
    cam: {
      from: { pos: [-1.5, 2.05, -60.6], look: [3.9, 1.8, -58] },
      to:   { pos: [-0.9, 1.9, -59.4], look: [3.2, 1.2, -57.6] },
      ease: 'smooth',
    },
  },
  {
    t: 5.6, dur: 2.4,
    action: 'impPourIn',       // imps crawl in through the breach, in frame
    params: { count: 5, portals: 'burst' },
  },

  // --------------------------------------------------------- 8-20 s ------
  {
    t: 8, dur: 12,
    caption: 'REACTOR HALL — PURGE PROTOCOL',
    captionDur: 3.4,
    action: 'arenaCombat',
    arena: 'reactor',
    weapon: 'shotgun',
    autoFire: true,            // the director fires along the camera aim
    cam: {
      from: { pos: [0, 1.7, -43], look: [2.5, 1.5, -31] },
      to:   { pos: [-4.5, 1.9, -33], look: [5.5, 1.7, -23] },
      ease: 'smooth',
    },
  },
  {
    // Persistent demons staged ON the camera's look line: they hunt the
    // anchor (which sits behind the lens) so the whole approach — sprint,
    // fireball wind-up, gore — crosses the frame.
    t: 9.2, dur: 8,
    action: 'stageDemons',
    params: {
      list: [
        ['imp', 2.0, 0.4, -33, 0],
        ['imp', 4.5, 0.4, -27, 0.9],
        ['skull', 3.5, 2.2, -30, 1.7],
      ],
    },
  },
  {
    t: 11.2, dur: 2.2,
    action: 'scriptedKill',    // demon lunges into frame, then gibs
    params: { enemy: 'imp', weapon: 'shotgun', gore: 'full', delay: 1.4 },
  },
  {
    t: 13.6, dur: 2.2,
    action: 'scriptedKill',
    params: { enemy: 'imp', weapon: 'shotgun', gore: 'full', delay: 1.4 },
  },
  {
    t: 14.2, dur: 2.4,
    action: 'dashPastFireball', // a fireball whooshes through frame
    params: { from: [7, 1.8, -40], to: [-6, 1.6, -28], dashDir: [1, 0, 0.4] },
  },
  {
    t: 16.8, dur: 2.2,
    action: 'scriptedKill',
    params: { enemy: 'imp', weapon: 'shotgun', gore: 'sparks', delay: 1.4 },
  },

  // -------------------------------------------------------- 20-34 s ------
  {
    t: 20, dur: 14,
    caption: 'FLOODED FOUNDRY — MAGMA CHANNELS ACTIVE',
    captionDur: 3.4,
    action: 'arenaCombat',
    arena: 'foundry',
    weapon: 'plasma',
    autoFire: true,
    cam: {
      from: { pos: [0, 1.9, -2], look: [0, 1.5, 12] },
      to:   { pos: [5, 2.3, 9], look: [-7, 1.9, 20] },
      ease: 'smooth',
    },
  },
  {
    // Ground demons inside the foundry shot, hunting the anchor.
    t: 21.0, dur: 6,
    action: 'stageDemons',
    params: {
      list: [
        ['imp', -2, 0.4, 13, 0],
        ['imp', 4, 0.4, 18, 0.8],
      ],
    },
  },
  {
    t: 21.5, dur: 4.0,
    action: 'skullSwarm',     // fire skulls weave in over the lava channels
    params: { count: 6, autoFire: true },
  },
  {
    t: 26.0, dur: 3.2,
    caption: 'BRUTE — STAGGER IT',
    captionDur: 2.2,
    action: 'bruteCharge',    // storms in across the camera's view
  },
  {
    t: 29.0, dur: 4.2,
    caption: 'CHAINBLADE EXECUTION',
    captionDur: 2.8,
    action: 'gloryKill',      // brute drops in front of the lens, chainsaw,
    params: { healthBurst: 5, slowmoHint: 0.5 },
  },
  {
    t: 32.8, dur: 1.2,
    action: 'pickupPull',     // health orbs magnet into the camera
    params: { types: 'health', count: 5 },
  },

  // -------------------------------------------------------- 34-48 s ------
  {
    t: 34, dur: 14,
    caption: 'ROCKET PROTOCOL — SKYWARD',
    captionDur: 3.2,
    action: 'arenaCombat',
    arena: 'foundry',
    weapon: 'rocket',
    cam: {
      from: { pos: [5, 2.4, 9], look: [0, 2.4, 22] },
      to:   { pos: [0, 8.4, 26.5], look: [0, 5.2, 11] },
      ease: 'smooth',
    },
  },
  {
    t: 35.0, dur: 1.2,
    action: 'rocketJump',     // blast ahead launches the camera
    params: { ground: [2, 0.2, 12], impulse: [0, 13, 3] },
  },
  {
    t: 36.4, dur: 2.6,
    action: 'rocketBarrage',
    params: { targets: [[-12, 2, 22], [8, 3, 26], [-4, 1, 28]], interval: 0.55 },
  },
  {
    t: 40.5, dur: 2.2,
    action: 'doubleJumpCatwalk', // land on the high catwalk
    params: { from: [0, 4.5, 24], via: [0, 7.9, 26], land: [0, 7.6, 28] },
  },
  {
    t: 43.0, dur: 5.0,
    action: 'arenaFill',      // demons flood the floor below, in frame
    params: { arena: 'foundry', imp: 3, skull: 4, brute: 1 },
  },

  // -------------------------------------------------------- 48-60 s ------
  // The camera closes on the rise pit and holds the warden, the torn ceiling
  // and the fire sky in frame together.
  {
    t: 48, dur: 12,
    caption: 'THE BREACH CHAMBER — WARDEN OF THE FORGE',
    captionDur: 3.4,
    action: 'bossBeat',
    arena: 'breach',
    weapon: 'rocket',
    autoFire: true,           // rocket fire streaks into the warden
    cam: {
      from: { pos: [2, 2.4, 45], look: [0, 5, 62] },
      to:   { pos: [-6.5, 3.6, 53.5], look: [0, 4.5, 62] },
      ease: 'smooth',
    },
  },
  {
    t: 48.6, dur: 3.5,
    action: 'bossRise',       // the warden climbs from the pit, roar + shake
    params: { shake: 1.2 },
  },
  {
    // honour guard crossing the frame while the warden rises
    t: 50.0, dur: 6,
    action: 'stageDemons',
    params: {
      list: [
        ['imp', -7, 0.4, 55, 0],
        ['imp', 7, 0.4, 57, 0.8],
      ],
    },
  },
  {
    t: 53.0, dur: 3.6,
    action: 'rocketBarrage',  // sustained rockets into the chest core
    params: { targets: 'wardenCore', interval: 0.4 },
  },
  {
    t: 56.4, dur: 1.4,
    caption: 'WARDEN DOWN',
    captionDur: 2.0,
    action: 'bossFall',       // stagger, collapse into the pit
    params: { explosionScale: 2.5 },
  },
  {
    t: 57.2, dur: 2.0,
    action: 'slowmo',         // timescale drops, mega explosion blooms
    params: { scale: 0.22, easeOut: 0.9 },
  },
  {
    t: 58.2, dur: 1.8,
    caption: 'SECTOR CLEARED — DESCENT OPEN',
    captionDur: 2.4,
    action: 'exitLight',      // EXIT door opens, blinding shaft + bloom push
    params: { glow: 2.2 },
  },

  // Loop boundary: the director wraps tour time back to 0 after 60 s.
  { t: 60, dur: 0, action: 'loopTour' },
];

// Caption letter-timing: seconds the HUD should hold a caption after its beat.
export const CAPTION_LINGER = 2.4;