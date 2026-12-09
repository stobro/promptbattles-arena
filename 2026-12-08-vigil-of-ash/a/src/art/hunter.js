import { ACTORS, WEAPONS } from '../data/codex.js';
import { defineCel, defineClip } from './loom.js';

/*
 * Ysra Venn, positive-facing model sheet.
 *
 * The drawing coordinate system has its origin on the floor between the
 * feet. Negative y is up. Both hands, both feet, the collar and the belt
 * are keyed; nothing is rotated about the centre of a finished sprite.
 *
 * Public clip convention:
 *   hunterClip(pose, aim, stance)
 *   aim: clockwise octant from east, [x,y], or {x,y}, in WORLD axes.
 *   stance: 'stand', 'crouch', 'air', or {stance, facing: 1|-1}.
 *   Supply facing when stamping a mirrored figure. With no facing given,
 *   aim is interpreted in the positive-facing drawing coordinate system.
 *
 * 'strike' uses the clock of the entire lash. 'windup', 'extend', 'dwell',
 * 'retract' and 'recover' use clocks local to those weapon phases. 'guard'
 * is a loop addressed by the current aim, not the aim of the initial lash.
 *
 * hunterSocket returns a MIRRORED, PIVOT-RELATIVE point, ready to add to
 * the owner's foot position. Never add the atlas page offset to a socket.
 */

const MODEL = ACTORS.hunter;
const W = MODEL.cel.w;
const H = MODEL.cel.h;
const PIVOT = Object.freeze({ x: 24, y: 44 });
const CHAIN = WEAPONS.chain;
const ROOT = 'hunter/';
const S = (x, y) => [x, y];
const blend = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const offset = (a, x, y) => [a[0] + x, a[1] + y];
const pixel = n => Math.round(n);

// There is no universal black outline: the contour on the lit cheek is
// purple, the shadow beneath a mantle is wine, the back boot is blue-black.
const INK = Object.freeze({
  k: 'ink:0', n: 'ink:1', u: 'ink:2', v: 'ink:3',
  c: 'mantle:0', r: 'mantle:1', d: 'mantle:2', s: 'mantle:3',
  f: 'mantle:4', p: 'mantle:5',
  z: 'burgundy:0', w: 'burgundy:2', W: 'burgundy:3',
  l: 'leather:0', h: 'leather:1', t: 'leather:2', o: 'leather:3', a: 'leather:4',
  i: 'iron:0', j: 'iron:1', g: 'iron:2', e: 'iron:3',
  m: 'silver:3', L: 'silver:4', '*': 'silver:5',
  b: 'brass:1', B: 'brass:3', G: 'gold:4', '+': 'gold:5',
  '1': 'ivory:1', '2': 'ivory:2', '3': 'ivory:3',
  '4': 'ivory:4', '5': 'ivory:5'
});

// Head registration is the nape, not the top row. The white surface is
// only the right half of the funeral mask. Note the dark uncovered temple,
// gold staple beside the eye, and the missing corner at the mouth.
const HEADS = {
  watch: {
    at: [-6,-10], eye: [3,-5],
    rows: [
      '...nccck....',
      '..cdssdrk...',
      '.csfssdr1k..',
      '.rdssr2344k.',
      'cdrrbG34554.',
      'crzn1224k34.',
      '.znu1n33345k',
      '.knnlt234k..',
      '..khtlk34k..',
      '..klltr2k...',
      '...kcrrk....'
    ]
  },
  high: {
    at: [-6,-11], eye: [3,-6],
    rows: [
      '....kcck....',
      '...cdssdk...',
      '..csffsr24k.',
      '.cdssrB3454k',
      '.rrrG234k45.',
      '.rznu124345k',
      '.cznlh2334k.',
      '..knht123k..',
      '..knllh3k...',
      '...kltrck...',
      '...kcrrdk...'
    ]
  },
  low: {
    at: [-5,-9], eye: [3,-3],
    rows: [
      '...kcck.....',
      '..cdssdk....',
      '.csfsddrk...',
      'cdssdr124k..',
      'crrrbG3454k.',
      'cznn1234554.',
      '.zknlt23k34k',
      '..knhl2334k.',
      '..klhtr23k..',
      '...kcrr2k...',
      '....kcck....'
    ]
  },
  back: {
    at: [-7,-10], eye: [0,-5],
    rows: [
      '...kccck...',
      '..cdsssrk..',
      '.csfssddrk.',
      '.cddrB343k.',
      'cdrrG3454k.',
      'crzn123k34.',
      '.znu22334k.',
      '.knlh123k..',
      '..kltl23k..',
      '..khltrck..',
      '...kcrrk...'
    ]
  },
  hurt: {
    at: [-7,-11], eye: [2,-6],
    rows: [
      '....kccck...',
      '..kcdssd2k..',
      '.cdsfss344k.',
      '.cddrB34554.',
      '.rrrG223334k',
      'cznn1223k4k.',
      '.knlh2234k..',
      '.knlhtr23k..',
      '..klhtr2k...',
      '...kcrc.....',
      '...kcrrk....'
    ]
  }
};

const SHOES = {
  flat: [
    '..kjek....',
    '.kjgemk...',
    '.kgmeggk..',
    '.kjgeemLmk',
    'kijjgggjjk',
    'kkkkkkkkkk'
  ],
  toe: [
    '..kjmk..',
    '..kjek..',
    '...kgek.',
    '...kjemk',
    '....kgem',
    '....kijj'
  ],
  lifted: [
    '.kjeek....',
    '.kggemmk..',
    'kijgeeeLmk',
    '.kijjjggjk',
    '...kkkkkk.'
  ]
};

const FAR_METAL = Object.freeze({
  ...INK, m: 'iron:3', L: 'iron:3', e: 'iron:2', g: 'iron:1', j: 'iron:0'
});

const GAUNTLET = {
  fist: ['.bGk', 'tBmL', 'hjmg', '.kik'],
  cast: ['.bBk.', 'hBGmk', '.jeLm', '..kig'],
  palm: ['..o.k', '.aotk', 'tBGok', 'kjmL.', '.kjg.'],
  lift: ['.tBk', '.Gmk', 'teLg', 'hjjk', '.kk.']
};

const BROOCH = ['.Bk', 'G+B', '.bk'];
const CAP = ['..cck..', '.rssdrk', 'dffssdc', 'rdsdrBc', '.crrcbk'];

// Fine work is written at integer coordinates. Large filled contours use
// pixel-edge vertices; do the conversion only at the final pen boundary.
function paper(p) {
  const x = PIVOT.x, y = PIVOT.y;
  return {
    dot(a, b, col) { p.pixel(x+a, y+b, INK[col]); },
    line(a, b, col) { p.line(x+a[0],y+a[1],x+b[0],y+b[1],INK[col]); },
    poly(pts, col) { p.poly(pts.map(a => [x+a[0],y+a[1]]),INK[col]); },
    rows(a, b, rows, ink = INK) { p.rows(x+a,y+b,rows,ink); }
  };
}

/*
 * A block is one illustrator's exposure. Positions are not angles:
 *   hip, collar
 *   back leg, front leg = [kneeX,kneeY, heelX,soleY, shoe]
 *   free arm, chain arm = [elbowX,elbowY, gripX,gripY]
 *   cloth = [wind extension, lift of the fork, displacement of far lining]
 *
 * Feet in the walk sheet pass UNDER the hip; neither leg is a rotated
 * copy of the other. The long stride is obtained with the hip shift, not
 * by stretching the whole character.
 */
function block(hip, collar, back, front, free, chain, cloth, gaze = 'watch', extra = {}) {
  return { hip, collar, back, front, free, chain, cloth, gaze, ...extra };
}

const READY = block(
  [0,-13], [0,-22],
  [-4,-7,-5,0,'flat'], [4,-7,3,0,'flat'],
  [-5,-16,-2,-15], [4,-16,7,-20], [2,1,1]
);
const CROUCH = block(
  [-2,-6], [1,-12],
  [-5,-4,-7,0,'lifted'], [6,-7,2,0,'flat'],
  [-3,-8,1,-8], [5,-7,8,-12], [1,0,1], 'low',
  { short: true }
);
const AIR = block(
  [0,-14], [1,-23],
  [-4,-10,-7,-4,'toe'], [6,-12,4,-6,'lifted'],
  [-5,-18,-7,-21], [4,-18,7,-21], [5,5,2]
);

const WALK = [
  block([0,-13],[1,-22],
    [3,-8,6,0,'flat'],[-3,-7,-7,0,'toe'],
    [-5,-17,-7,-18],[5,-16,8,-18],[4,2,1]),
  block([1,-12],[2,-21],
    [5,-7,4,0,'flat'],[-5,-7,-6,-3,'toe'],
    [-5,-16,-6,-17],[6,-15,9,-17],[5,1,1]),
  block([1,-13],[2,-22],
    [3,-7,1,0,'flat'],[-2,-9,-4,-5,'lifted'],
    [-4,-16,-4,-15],[5,-16,8,-17],[4,2,2]),
  block([0,-14],[1,-23],
    [1,-7,-2,0,'flat'],[4,-10,1,-5,'lifted'],
    [-3,-17,0,-16],[3,-17,6,-17],[3,3,2]),
  block([0,-14],[1,-23],
    [-2,-8,-5,0,'toe'],[5,-9,5,-2,'lifted'],
    [0,-17,3,-17],[1,-17,4,-17],[4,4,1]),
  block([0,-13],[1,-22],
    [-3,-7,-7,0,'toe'],[3,-8,6,0,'flat'],
    [1,-16,4,-18],[-1,-16,2,-18],[5,3,0]),
  block([1,-12],[2,-21],
    [-5,-7,-6,-3,'toe'],[5,-7,4,0,'flat'],
    [2,-15,5,-17],[-2,-15,1,-17],[5,1,0]),
  block([1,-13],[2,-22],
    [-2,-9,-4,-5,'lifted'],[3,-7,1,0,'flat'],
    [0,-16,4,-17],[0,-16,3,-17],[4,1,1]),
  block([0,-14],[1,-23],
    [4,-10,1,-5,'lifted'],[1,-7,-2,0,'flat'],
    [-2,-17,1,-16],[2,-17,5,-17],[3,2,2]),
  block([0,-14],[1,-23],
    [5,-9,5,-2,'lifted'],[-2,-8,-5,0,'toe'],
    [-4,-17,-5,-17],[4,-17,7,-18],[4,3,1])
];

const IDLE = [
  READY,
  { ...READY, collar: [0,-23], chain: [4,-17,7,-21], cloth: [3,2,1] },
  { ...READY, collar: [0,-23], free: [-5,-17,-2,-16], cloth: [4,3,2] },
  { ...READY, cloth: [3,2,2], blink: true },
  { ...READY, cloth: [2,1,2] }
];

const LOW = [
  CROUCH,
  { ...CROUCH, chain: [6,-8,9,-12], cloth: [2,1,1] },
  { ...CROUCH, collar: [1,-13], cloth: [2,1,2] }
];

const LIFT = [
  block([1,-12],[3,-21],
    [-3,-7,-5,0,'toe'],[5,-8,3,-1,'toe'],
    [-5,-16,-7,-18],[6,-15,9,-18],[5,2,1]),
  block([0,-15],[2,-24],
    [-4,-9,-7,-1,'toe'],[6,-12,4,-6,'lifted'],
    [-5,-20,-7,-23],[5,-20,8,-24],[6,1,0],'high'),
  { ...AIR, gaze: 'high', cloth: [6,1,1] },
  { ...AIR, chain: [5,-19,9,-21], cloth: [5,3,2] }
];

const FALL = [
  { ...AIR, collar: [0,-23], free: [-6,-19,-9,-21],
    chain: [6,-19,10,-21], cloth: [5,6,2] },
  block([0,-14],[0,-23],
    [-5,-9,-7,-2,'toe'],[6,-10,5,-3,'lifted'],
    [-6,-20,-9,-23],[6,-20,11,-21],[6,7,3],'low'),
  block([0,-14],[0,-23],
    [-4,-8,-6,0,'toe'],[5,-9,4,-1,'lifted'],
    [-6,-20,-8,-24],[6,-20,10,-22],[5,8,3],'low')
];

const LAND = [
  block([0,-10],[2,-18],
    [-6,-7,-7,0,'flat'],[7,-8,4,0,'flat'],
    [-5,-14,-7,-16],[8,-12,11,-14],[5,7,2],'low'),
  block([-1,-8],[2,-15],
    [-6,-5,-7,0,'flat'],[7,-7,3,0,'flat'],
    [-4,-10,-6,-11],[7,-10,10,-11],[4,3,2],'low',{ short: true }),
  { ...READY, hip: [0,-11], collar: [1,-20], cloth: [2,0,0] }
];

const STAGGER = [
  block([-1,-13],[-4,-22],
    [-5,-6,-6,0,'toe'],[4,-7,4,0,'flat'],
    [-7,-19,-8,-23],[-1,-16,3,-15],[0,3,-1],'hurt'),
  block([-3,-12],[-5,-20],
    [-6,-6,-7,0,'flat'],[4,-7,5,-2,'lifted'],
    [-9,-18,-10,-21],[-1,-15,1,-18],[0,5,-2],'hurt'),
  block([-2,-11],[-3,-20],
    [-6,-6,-7,0,'flat'],[3,-6,4,0,'flat'],
    [-7,-16,-7,-19],[2,-15,4,-18],[1,2,-1],'back'),
  { ...READY, collar: [-1,-21], cloth: [2,0,0] }
];

// Hands are high on the rope, not dangling underneath it. The second
// hand opens during the kick; it takes the load again on the backswing.
const HANG = [
  block([0,-14],[2,-24],
    [-3,-8,-7,-2,'toe'],[5,-11,2,-4,'toe'],
    [0,-27,4,-30],[7,-27,8,-34],[6,4,2],'high',{ glove:'lift' }),
  block([1,-14],[2,-24],
    [-5,-9,-9,-4,'toe'],[5,-12,1,-6,'lifted'],
    [0,-27,4,-31],[6,-29,7,-35],[7,5,3],'high',{ glove:'lift' }),
  block([2,-13],[1,-23],
    [-1,-8,-4,-2,'toe'],[7,-9,7,-3,'lifted'],
    [-4,-21,-5,-25],[5,-28,5,-35],[6,4,2],'high',{ glove:'lift' }),
  block([3,-13],[0,-22],
    [4,-8,4,-2,'toe'],[9,-10,12,-4,'lifted'],
    [-6,-20,-8,-22],[3,-27,3,-34],[3,2,1],'high',{ glove:'lift' }),
  block([2,-13],[0,-23],
    [2,-8,1,-2,'toe'],[7,-10,7,-4,'lifted'],
    [-2,-26,1,-29],[4,-28,4,-35],[2,2,0],'high',{ glove:'lift' })
];

const MANTLE = [
  block([0,-13],[1,-23],
    [-3,-8,-6,-2,'toe'],[6,-13,3,-8,'lifted'],
    [-1,-27,3,-29],[6,-27,10,-29],[3,2,1],'high',{ glove:'palm' }),
  block([1,-12],[3,-21],
    [-5,-8,-6,-2,'toe'],[8,-13,7,-9,'lifted'],
    [0,-20,4,-23],[9,-19,11,-23],[5,1,1],'low',{ glove:'palm' }),
  { ...LAND[0], cloth:[4,1,1], gaze:'watch' }
];

/*
 * The fork is leather faced with red lining; its silhouette belongs to
 * the pelvis. The shoulder pennon belongs to the collar and flies on a
 * separate beat. A narrow slit of background between the two is important
 * to reading the direction of a jump against a stone wall.
 */
function fork(d, b) {
  const [x,y] = b.hip;
  const [wind,rise,lining] = b.cloth;
  const drop = Math.min(b.short ? 7 : 14, -y - 1);
  const ax = x - 6 - wind - lining;
  const ay = y + drop - rise;
  const bx = x - 3 - wind / 2;
  const by = y + drop - 1 - rise / 2;
  d.poly([[x-4,y-3],[x+1,y-1],[x-1,y+4],[ax+3,ay-1],
    [ax,ay+2],[ax+1,ay-2],[ax-3,ay],[ax+1,ay-5]],'k');
  d.poly([[x-4,y-2],[x-1,y],[ax+2,ay-1],[ax-2,ay-1],[ax+2,ay-5]],'w');
  d.line([x-4,y+1],[ax+1,ay-3],'W');
  d.poly([[x-3,y-2],[x+3,y],[x+2,y+4],[bx+4,by-1],
    [bx,by+2],[bx,by],[bx-3,by+1],[bx-1,by-4]],'l');
  d.poly([[x-2,y],[x+2,y],[bx+2,by-1],[bx,by],[bx-1,by-2]],'t');
  d.line([x-1,y+2],[bx,by-2],'o');
  d.dot(bx+1,by-2,'B');
}

function pennon(d, b) {
  const [x,y] = b.collar;
  const [wind,lift] = b.cloth;
  const tx = x - 10 - wind, ty = y + 9 - lift;
  d.poly([[x-3,y-3],[x+1,y-2],[x-2,y+3],[x-7,y+6],
    [tx+3,ty+2],[tx+1,ty+1],[tx-1,ty+3],[tx,ty],
    [tx-3,ty+1],[tx-1,ty-2],[tx+3,ty-3]],'c');
  d.poly([[x-4,y-2],[x-1,y-1],[x-5,y+3],[tx+1,ty],
    [tx-2,ty],[tx+4,ty-3]],'d');
  d.line([x-5,y],[tx+3,ty-2],'s');
  d.dot(tx+2,ty-2,'f');
  d.line([x-5,y+3],[tx+4,ty],'r');
}

// Four-sided bevelled sections with a distinct lit edge. The normal is
// chosen in MODEL space so turning a bent arm doesn't put the glint on
// the dark edge of the next plate. End overhang buries the joint seam.
function section(d, a, b, wa, wb, colors) {
  const dx = b[0]-a[0], dy = b[1]-a[1];
  const len = Math.hypot(dx,dy);
  if (len < 0.45) {
    d.dot(a[0],a[1],colors[1]);
    return;
  }
  const tx = dx/len, ty = dy/len;
  let nx = -ty, ny = tx;
  if (nx + ny * 1.6 > 0) { nx = -nx; ny = -ny; }
  function at(t, s) {
    const w = wa + (wb-wa)*Math.max(0,Math.min(1,t));
    return [a[0]+0.5+dx*t+nx*w*s, a[1]+0.5+dy*t+ny*w*s];
  }
  const lo = -0.65/len, hi = 1 + 0.65/len;
  d.poly([at(lo,0.48),at(0.07,1),at(0.82,1),at(hi,0.46),
    at(hi,-0.6),at(0.77,-1),at(0,-1)],colors[0]);
  d.poly([at(0,0.48),at(0.14,0.79),at(0.78,0.77),at(1,0.23),
    at(1,-0.51),at(0.12,-0.64)],colors[1]);
  d.poly([at(0.09,0.45),at(0.19,0.77),at(0.65,0.66),at(0.82,0.12),
    at(0.35,0.10)],colors[2]);
}

function leg(d, b, front) {
  const v = front ? b.front : b.back;
  const a = offset(b.hip,front ? 1 : -2,0);
  const knee = S(v[0],v[1]);
  const ankle = S(v[2],v[3]-3);
  section(d,a,knee,front ? 2.7 : 2.3,2.05,front ? ['l','t','o'] : ['k','h','t']);
  section(d,knee,ankle,2.05,1.4,front ? ['i','g','e'] : ['i','j','g']);
  const [kx,ky] = knee;
  d.rows(kx-2,ky-1,front ? ['.egk','jmmg','.jg.'] : ['.jgk','jgeg','.ij.']);
  const shoe = SHOES[v[4]];
  d.rows(ankle[0]-3,v[3]-shoe.length,shoe,front ? INK : FAR_METAL);
  if (front && ky < ankle[1]-2) {
    d.line([kx-1,ky+2],[ankle[0]-1,ankle[1]-1],'m');
  }
}

function doublet(d, b) {
  const [x,y] = b.collar, [hx,hy] = b.hip;
  // Cropped breastplate under a diagonally fastened leather doublet.
  d.poly([[x-4,y-2],[x+3,y-2],[x+6,y+1],[x+5,y+5],[hx+3,hy-1],
    [hx+5,hy+3],[hx+2,hy+5],[hx-1,hy+2],[hx-5,hy+3],
    [hx-5,hy],[x-5,y+4]],'k');
  d.poly([[x-3,y],[x+4,y],[x+4,y+4],[hx+2,hy],
    [hx+3,hy+3],[hx-1,hy+1],[hx-4,hy+2],[hx-3,hy-2]],'h');
  d.poly([[x-1,y+1],[x+5,y+1],[x+3,y+5],[hx+1,hy],
    [hx-2,hy-1]],'g');
  d.line([x+1,y+2],[hx-2,hy-1],'e');
  d.line([x+3,y+3],[hx,hy-1],'j');
  d.line([x-4,y+1],[hx+3,hy-1],'t');
  d.line([x-4,y],[hx+3,hy-2],'o');
  d.dot(x-1,y+2,'B');
  // Seal case and a pair of wound links, rather than a second, painted
  // length of weapon that would conflict with the simulated chain.
  d.line([hx-4,hy-1],[hx+3,hy-2],'l');
  d.line([hx-4,hy],[hx+3,hy-1],'B');
  d.rows(hx-6,hy-1,['.Bb.','Botk','thhl','.ll.']);
  d.rows(hx-3,hy,['.ej.','eije','.gej','..j.']);
  d.dot(hx+2,hy-1,'G');
}

function arm(d, b, near) {
  const a = near ? b.chain : b.free;
  const shoulder = offset(b.collar,near ? 2 : -3,1);
  const elbow = S(a[0],a[1]);
  const grip = S(a[2],a[3]);
  section(d,shoulder,elbow,2.65,1.65,near ? ['c','r','d'] : ['z','c','w']);
  section(d,elbow,grip,2.0,1.42,near ? ['l','t','a'] : ['k','h','o']);
  const bracer = blend(elbow,grip,0.42);
  section(d,bracer,grip,2.1,1.65,near ? ['i','g','m'] : ['i','j','e']);
  if (near) {
    const style = b.glove || 'fist';
    const cuff = GAUNTLET[style];
    d.rows(grip[0]-2,grip[1]-2,cuff);
    // The chain emerges through the gloved fist, exactly at `hand`.
    d.dot(grip[0],grip[1],style === 'palm' ? 'o' : 'L');
  } else {
    d.rows(grip[0]-1,grip[1]-1,['otk','tBk','.hk']);
  }
}

function cowl(d, b) {
  const [x,y] = b.collar;
  d.poly([[x-5,y-3],[x-1,y-4],[x+5,y-2],[x+6,y+1],
    [x+2,y+2],[x,y+5],[x-3,y+3],[x-6,y+2]],'c');
  d.poly([[x-5,y-2],[x-1,y-3],[x+4,y-1],[x+3,y+1],
    [x-1,y+3],[x-5,y+1]],'s');
  d.line([x-4,y-2],[x+2,y],'f');
  d.line([x-3,y+1],[x,y+2],'d');
  d.rows(x+2,y-1,BROOCH);
}

function head(d, b) {
  const h = HEADS[b.gaze];
  d.rows(b.collar[0]+h.at[0],b.collar[1]+h.at[1],h.rows);
  if (b.blink) {
    const a = offset(b.collar,...h.eye);
    d.dot(a[0],a[1],'2');
  }
}

function paintHunter(p, b) {
  const d = paper(p);
  fork(d,b);
  leg(d,b,false);
  arm(d,b,false);
  leg(d,b,true);
  pennon(d,b);
  doublet(d,b);
  cowl(d,b);
  // The upper arm is under the coif on a backswing. On a thrust the
  // bracer can pass in front of the chin; the mask must not float over it.
  if (b.behind) arm(d,b,true);
  head(d,b);
  if (!b.behind) arm(d,b,true);
  d.rows(b.collar[0]-2,b.collar[1]-1,CAP);
  d.dot(b.collar[0]+2,b.collar[1]+2,'G');
}

function socketBook(b) {
  const pt = (x,y) => ({ x:PIVOT.x+pixel(x), y:PIVOT.y+pixel(y) });
  const hand = pt(b.chain[2],b.chain[3]);
  const free = pt(b.free[2],b.free[3]);
  const headEye = HEADS[b.gaze].eye;
  return {
    hand, chain:hand, grip:hand, grapple:hand,
    freeHand:free, throw:free,
    eye:pt(b.collar[0]+headEye[0],b.collar[1]+headEye[1]),
    collar:pt(...b.collar), shoulder:pt(b.collar[0]+2,b.collar[1]+1),
    belt:pt(...b.hip), heel:pt(b.front[2],b.front[3]),
    rearHeel:pt(b.back[2],b.back[3]), soles:pt(0,0)
  };
}

function cel(l, name, b, priority) {
  const id = ROOT + name;
  defineCel(l,id,{
    w:W, h:H, pivot:PIVOT, sockets:socketBook(b),
    priority, paint:p => paintHunter(p,b)
  });
  return id;
}

function sheet(l, name, poses, ticks, loop, priority) {
  const frames = poses.map((b,i) => [cel(l,`${name}/${i}`,b,priority),ticks[i]]);
  defineClip(l,ROOT+name,{ frames, loop });
}

export const HUNTER_OPENING_CELS = Object.freeze([
  ...WALK.map((_,i) => `${ROOT}walk/${i}`),
  `${ROOT}idle/0`
]);

/*
 * Eight drawings of the near arm on three beats of a cast. Each pair of
 * points is elbow, glove, RELATIVE to the near shoulder. "Load" folds
 * the wrist against the intended strike. "Lead" drives the elbow first.
 * "Seal" is the extended wrist at the moment the last link straightens.
 * The fifth tuple is a shorter, unlocked guard. In particular, the north
 * and south drawings are not horizontal arms with a vertical chain.
 */
const CASTS = [
  // load              lead             seal              guard          body lean
  [[-4,4,-6,0],   [4,3,2,-1],     [7,0,13,-1],     [3,4,8,2],       [3,1]], // E
  [[-4,-2,-6,-6], [5,1,3,-4],     [7,4,11,9],      [4,4,7,7],       [3,2]], // SE
  [[-3,-4,0,-9],  [3,3,5,-2],     [3,7,2,13],      [2,4,1,9],       [2,2]], // S
  [[4,-3,7,-8],   [-2,4,2,2],     [-5,5,-9,10],    [-3,5,-7,7],     [-2,2]],// SW
  [[5,4,9,1],     [-4,3,-1,-1],   [-7,1,-13,0],    [-3,4,-8,2],     [-3,0]],// W
  [[5,5,8,9],     [-4,-1,-2,3],   [-6,-5,-10,-10], [-4,-2,-6,-7],   [-2,-1]],// NW
  [[4,6,1,10],    [4,-2,5,2],     [2,-6,1,-13],    [3,-2,3,-8],     [0,-1]],// N
  [[-4,5,-7,8],   [3,-2,0,1],     [6,-5,10,-10],   [4,-1,7,-6],     [2,-1]] // NE
];

function attach(points, base) {
  return points.map((v,i) => v+base[i&1]);
}

function fightingBase(stance) {
  if (stance === 'air') return AIR;
  if (stance === 'crouch') return CROUCH;
  return READY;
}

// Stage, mix of load->lead->seal, displacement of torso, drag on the cloth.
const LASH_DRAWINGS = [
  ['gather',-0.47,-0.28,1],
  ['load',  -1.00,-0.73,0],
  ['drive', -0.36, 0.28,1],
  ['loose',  0.49, 0.84,3],
  ['seal',   1.00, 1.00,5],
  ['check',  0.83, 0.79,6],
  ['gatherIn',0.28,0.39,4],
  ['rewind',-0.13, 0.08,3],
  ['seat',  -0.10, 0.00,1]
];

function lashDrawing(stance,oct,index) {
  const base = fightingBase(stance);
  const [load,lead,seal,,lean] = CASTS[oct];
  const [,mix,press,drag] = LASH_DRAWINGS[index];
  const armShape = mix < 0 ? blend(lead,load,-mix) : blend(lead,seal,mix);
  const shortening = stance === 'crouch' ? 0.70 : 1;
  const collar = offset(base.collar,pixel(lean[0]*press),pixel(lean[1]*press*shortening));
  const hip = offset(base.hip,pixel(lean[0]*press*0.46),0);
  const chain = attach(armShape,offset(collar,2,1));
  // On the earth a vertical stroke ends at the paving, not inside it.
  chain[3] = Math.min(chain[3],-3);
  if (index >= 7) {
    const t = index === 8 ? 0.88 : 0.49;
    const arm = blend(chain,base.chain,t);
    for (let i = 0; i < 4; i++) chain[i] = arm[i];
  }
  const out = Math.max(0,press);
  const free = attach([-3-lean[0]*out,4, -2-lean[0]*out*1.9,6-out*2],
    offset(collar,-3,1));
  let back = base.back, front = base.front;
  if (stance === 'stand') {
    back = [-4-2*out,-7,-5,0,'flat'];
    front = [4+lean[0]*out*0.62,-7+out,3,0,'flat'];
  } else if (stance === 'air') {
    front = [6+lean[0]*out,-12+out,4+lean[0]*out,-6+out,'lifted'];
  }
  const up = oct > 4, down = oct > 0 && oct < 4;
  return {
    ...base, hip, collar, free, chain, back, front,
    cloth:[base.cloth[0]+drag*0.65,base.cloth[1]+drag*0.46,base.cloth[2]],
    gaze: oct >= 3 && oct <= 5 ? 'back' : up ? 'high' : down ? 'low' : base.gaze,
    behind: index < 2 && chain[2] < collar[0],
    glove: up && index >= 3 && index <= 5 ? 'lift' : index >= 3 && index <= 5 ? 'cast' : 'fist'
  };
}

const FAMILIES = ['stand','air','crouch'];
const phases = {
  windup: [[0,2],[1,CHAIN.windup-2]],
  extend: [[2,2],[3,CHAIN.extend-3],[4,1]],
  dwell: [[4,CHAIN.dwell]],
  retract: [[5,3],[6,CHAIN.retract-6],[7,3]],
  recover: [[8,CHAIN.recover]]
};

function lashSheet(l,stance,oct,priority) {
  const suffix = `/${stance}/${oct}`;
  const names = LASH_DRAWINGS.map(([tag],i) =>
    cel(l,`lash${suffix}/${tag}`,lashDrawing(stance,oct,i),priority));
  const full = [];
  for (const [phase,exposures] of Object.entries(phases)) {
    const frames = exposures.map(([i,ticks]) => [names[i],ticks]);
    defineClip(l,ROOT+phase+suffix,{ frames, loop:false });
    full.push(...frames);
  }
  defineClip(l,`${ROOT}strike${suffix}`,{ frames:full, loop:false });
}

function guardSheet(l,stance,oct) {
  const base = fightingBase(stance);
  const dir = CHAIN.directions[oct];
  const arc = CASTS[oct][3];
  const frames = [];
  for (const [i,pressure] of [0,1,0,-1].entries()) {
    const collar = offset(base.collar,dir[0]*0.8,pressure === 1 ? 1 : 0);
    const hand = attach(arc,offset(collar,2,1));
    hand[0] -= dir[1]*pressure;
    hand[2] -= dir[1]*pressure*1.5;
    hand[3] = Math.min(-3,hand[3]+dir[0]*pressure*1.5);
    const b = {
      ...base, collar, chain:hand, cloth:[3+i%2,2+pressure,1],
      free:attach([-3,4,-1,7],offset(collar,-3,0)),
      gaze:oct > 4 ? 'high' : oct > 1 && oct < 5 ? 'back' : base.gaze
    };
    frames.push([cel(l,`guard/${stance}/${oct}/${i}`,b,36),5]);
  }
  defineClip(l,`${ROOT}guard/${stance}/${oct}`,frames);
}

// Left hand throws, right hand retains the Titheline. The missile socket
// goes over the ear then forward; a blade must not start at the belt while
// the drawing clearly shows a cast from the shoulder.
function throwSheet(l, stance) {
  const base = fightingBase(stance);
  const poses = [
    [[-3,4,-1,8],0,0],
    [[-6,0,-4,-5],-1,1],
    [[-2,-4,2,-8],0,3],
    [[5,-2,12,-4],2,5],
    [[4,2,9,2],2,4],
    [[0,4,1,6],0,2]
  ].map(([arm,lean,wind],i) => {
    const collar = offset(base.collar,lean,0);
    return {
      ...base, collar, free:attach(arm,offset(collar,-2,1)),
      chain:attach([1,5,4,7],offset(collar,2,0)),
      gaze:i === 1 || i === 2 ? 'high' : base.gaze,
      cloth:[base.cloth[0]+wind*0.55,base.cloth[1]+wind*0.6,1],
      // The casting hand crosses in front of the breast on release.
      freeFront:i === 2 || i === 3 || i === 4
    };
  });
  const frames = poses.map((b,i) => {
    const id = `${ROOT}throw/${stance}/${i}`;
    defineCel(l,id,{
      w:W, h:H, pivot:PIVOT, sockets:socketBook(b), priority:29,
      paint(p) {
        paintHunter(p,b);
        if (b.freeFront) arm(paper(p),b,false);
      }
    });
    return [id,[2,2,2,3,3,4][i]];
  });
  defineClip(l,`${ROOT}throw/${stance}`,{frames,loop:false});
}

// In death the supporting knee gives first; the mask is the last ivory
// shape left above the wet pavement. Do not scale a standing cel flat.
const KNEEL = block(
  [-3,-6],[0,-13],[-7,-3,-9,0,'lifted'],[5,-7,4,0,'flat'],
  [-4,-8,-1,-5],[5,-7,8,-3],[1,0,0],'hurt',{short:true}
);
const SINK = block(
  [-3,-5],[1,-10],[-6,-3,-9,0,'lifted'],[5,-5,4,0,'lifted'],
  [-4,-6,-2,-2],[6,-5,10,-2],[0,0,0],'low',{short:true,glove:'palm'}
);

export function registerHunter(l) {
  sheet(l,'walk',WALK,[4,3,3,3,3,4,3,3,3,3],true,3);
  sheet(l,'idle',IDLE,[25,12,14,3,15],true,5);
  sheet(l,'crouch',LOW,[15,10,9],true,17);
  sheet(l,'jump',LIFT,[2,4,8,7],false,12);
  sheet(l,'fall',FALL,[5,6,10],false,13);
  sheet(l,'land',LAND,[2,2,1],false,14);
  sheet(l,'hurt',STAGGER,[3,4,5,3],false,16);
  sheet(l,'grapple',HANG,[7,9,7,10,8],true,31);
  sheet(l,'mantle',MANTLE,[5,6,5],false,32);
  sheet(l,'death',[STAGGER[1],KNEEL,SINK],[6,12,28],false,52);

  for (const stance of FAMILIES) {
    throwSheet(l,stance);
    for (let oct = 0; oct < 8; oct++) {
      lashSheet(l,stance,oct,stance === 'stand' ? 18 : 24);
      guardSheet(l,stance,oct);
    }
  }
}

function octant(aim, face) {
  let x, y;
  if (Number.isInteger(aim)) {
    [x,y] = CHAIN.directions[aim & 7];
  } else if (Array.isArray(aim)) {
    [x,y] = aim;
  } else {
    x = aim?.x ?? aim?.aimX;
    y = aim?.y ?? aim?.aimY;
  }
  if (!Number.isFinite(x)) x = 0;
  if (!Number.isFinite(y)) y = 0;
  if (!x && !y) return 0;
  return Math.round(Math.atan2(y,x*face)*(4/Math.PI)) & 7;
}

const phaseNames = new Set(['strike','guard',...Object.keys(phases)]);
const normalNames = new Set(['idle','walk','crouch','jump','fall','land','hurt','death','grapple','mantle']);
const synonyms = new Map([
  ['march','walk'],['standing','idle'],['rest','idle'],['rise','jump'],
  ['airborne','fall'],['landing','land'],['stagger','hurt'],['dead','death'],
  ['lash','strike'],['attack','strike'],['hold','guard'],['swing','grapple'],
  ['hang','grapple'],['secondary','throw']
]);

export function hunterClip(pose = 'idle', aim = 0, stance = 'stand') {
  const face = stance?.facing < 0 ? -1 : 1;
  let family = typeof stance === 'string' ? stance :
    stance?.stance ?? (stance?.crouch ? 'crouch' : stance?.grounded === false ? 'air' : 'stand');
  if (family !== 'air' && family !== 'crouch') family = 'stand';
  const name = synonyms.get(pose) ?? pose;
  if (phaseNames.has(name)) return `${ROOT}${name}/${family}/${octant(aim,face)}`;
  if (name === 'throw') return `${ROOT}throw/${family}`;
  if (family === 'crouch' && (name === 'walk' || name === 'idle')) return ROOT+'crouch';
  return ROOT+(normalNames.has(name) ? name : 'idle');
}

export function hunterSocket(frame, name = 'hand', facing = 1) {
  const socket = frame.sockets[name];
  if (!socket) throw new RangeError(`No hunter socket "${name}" on ${frame.id}`);
  return {
    x:(socket.x-frame.pivot.x)*(facing < 0 ? -1 : 1),
    y:socket.y-frame.pivot.y
  };
}