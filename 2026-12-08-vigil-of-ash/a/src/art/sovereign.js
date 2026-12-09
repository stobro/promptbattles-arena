import { BOSS_MOVES } from '../data/encounters.js';
import { clamp, lerp, sinTurn, cosTurn } from '../core/math.js';
import { defineCel } from './loom.js';

/*
 * The Many-Paned Heir
 * -------------------
 * A walking investiture window. The three masks in the crown look in
 * different directions. The little masks hung from the pallium are not
 * jewels: they are earlier attempts to make a face for the same child.
 *
 * Assembly convention:
 *
 *   const parts = heirParts(moveId, phaseId, moveTick, work);
 *   for (const p of parts) {
 *     if (p.visible) stamp(ctx, getFrame(loom, p.cel), p.x, p.y, p);
 *   }
 *
 * This draws in sole-local space, facing positive x. The stage translates
 * to the boss's foot and mirrors the ENTIRE assembly for negative facing.
 * `plane` is 'behindGlass' until the entrance breaks the window; otherwise
 * it is 'actors'. No scene change, attack or shatter event originates here.
 *
 * pose can be a move ID, a BOSS_MOVES pose name, 'idle', 'entrance',
 * 'fracture', 'hurt', 'death', or {state, move, pose, gaitTick, hurtTicks}.
 * For a move, tick is move-local. gaitTick, when supplied, is continuous
 * through move changes. Phase IDs are 'leaded' and 'unleaded' (or 1 and 2).
 *
 * The encounter owns WORLD motion, including entrance.settle and the foot
 * trajectory of crown-genuflection. These drawings articulate about that
 * moving foot; they must not translate the boss by that trajectory again.
 *
 * `heirSockets` returns points in the same sole-local space. Thus the AI
 * can do exactly the same solve without constructing an atlas, a canvas,
 * or a camera. For a world hit test, add (point.x * facing, point.y) to
 * the simulated foot position. Do not use the visible sprite bounds as
 * the furnace or hand hitbox.
 */

const ROOT = 'heir/';
const PI2 = 2 * Math.PI;
const own = (a, k) => Object.prototype.hasOwnProperty.call(a, k);
const rad = n => n / PI2;
const point = (x, y) => ({ x, y });
const wave = (t, period, phase = 0) => sinTurn(t / period + phase);
const unit = n => clamp(n, 0, 1);

function smooth(a, b, t) {
  const u = unit((t - a) / (b - a));
  return u * u * (3 - 2 * u);
}

function pulse(t, a, b, c, d) {
  return smooth(a, b, t) * (1 - smooth(c, d, t));
}

// Named inks keep black lead, blue iron and the warm shadow cast by a gold
// came distinct. Faces have one unshared ivory highlight at the brow.
const RAMPS = {
  k: 'ink', l: 'lead', i: 'iron', s: 'silver', m: 'marble',
  g: 'brass', a: 'gold', r: 'burgundy', v: 'amethyst', u: 'ruby',
  b: 'cobalt', w: 'ghost', n: 'ivory', f: 'furnace', e: 'ember'
};
const COLORS = Object.create(null);
const ALPHABETS = Object.create(null);
for (const [key, ramp] of Object.entries(RAMPS)) {
  for (let j = 0; j < 6; j++) COLORS[key + j] = `${ramp}:${j}`;
}
for (const [key, ramp] of Object.entries(RAMPS)) {
  const symbols = {
    K: COLORS.k0, D: COLORS.l1, J: COLORS.i2, M: COLORS.s3,
    H: COLORS.s5, B: COLORS.g2, G: COLORS.g4, A: COLORS.a5,
    V: COLORS.n5, U: COLORS.u3, R: COLORS.u5, F: COLORS.f5
  };
  for (let j = 0; j < 6; j++) symbols[j] = `${ramp}:${j}`;
  ALPHABETS[key] = symbols;
}

function bench(p) {
  return {
    dot(k, x, y) { p.pixel(x, y, COLORS[k]); },
    rect(k, x, y, w, h) { p.rect(x, y, w, h, COLORS[k]); },
    oval(k, x, y, rx, ry) { p.ellipse(x, y, rx, ry, COLORS[k]); },
    line(k, x1, y1, x2, y2) { p.line(x1, y1, x2, y2, COLORS[k]); },
    poly(k, ...points) { p.poly(points, COLORS[k]); },
    tile(k, x, y, rows) { p.rows(x, y, rows, ALPHABETS[k]); },
    clear(x, y, w, h) { p.erase(x, y, w, h); }
  };
}

function trace(d, k, pts) {
  for (let i = 1; i < pts.length; i++) {
    d.line(k, ...pts[i - 1], ...pts[i]);
  }
}

// An engraved head, not a scaled humanoid sprite. A pane can be only five
// pixels wide and still read as a face if the eye and mouth don't merge.
const LEFT_ICON = [
  '...121..',
  '..23432.',
  '.2345431',
  '.3200231',
  '43.34231',
  '.332231.',
  '..30331.',
  '..23321.',
  '...121..'
];
const RIGHT_ICON = [
  '..121...',
  '.23432..',
  '1234532.',
  '1230023.',
  '13243.34',
  '.132233.',
  '.13302..',
  '.12332..',
  '..121...'
];
const HEIR_FACE = [
  '....12221....',
  '...2344432...',
  '..234555432..',
  '.2344V544432.',
  '.33433333432.',
  '1234003004321',
  '1231.030.1321',
  '.23203430232.',
  '.23333433332.',
  '..234323432..',
  '..123303321..',
  '...2333332...',
  '...1234321...',
  '....12321....',
  '.....121.....'
];

function lozenge(d, cx, cy, rx, ry, ramp, bright = false) {
  d.poly('l0', [cx,cy-ry-1],[cx+rx+1,cy],[cx,cy+ry+1],[cx-rx-1,cy]);
  d.poly(ramp+'2', [cx,cy-ry],[cx+rx,cy],[cx,cy+ry],[cx-rx,cy]);
  d.poly(ramp+'3', [cx,cy-ry],[cx+1,cy-1],[cx,cy+2],[cx-rx,cy]);
  d.line(ramp+'4', cx-rx+1,cy-1,cx,cy-ry+1);
  if (bright) d.dot(ramp+'5',cx,cy-ry+1);
}

function nail(d, x, y) {
  d.tile('g',x-1,y-1,['.3.','2A2','.1.']);
}

// Each plate is specified in its own top-left pixel coordinates. Pins are
// points, not pixel indices; all cel and fragment mirrors happen about a pin.
function stock(w,h,px,py,mat,slips) {
  return { w,h,px,py,mat,slips };
}

const STOCK = {
  pall:     stock(78,83,39,9,'shroud',4),
  skirt:    stock(82,53,40,32,'shroud',5),
  stole:    stock(18,56,8,3,'shroud',1),
  ribs:     stock(56,38,28,17,'iron',3),
  furnace:  stock(38,43,19,22,'glass',3),
  shutter:  stock(25,34,4,5,'iron',2),
  shoulder: stock(26,21,12,10,'brass',2),
  humerus:  stock(17,34,8,3,'iron',1),
  radius:   stock(18,34,9,3,'iron',1),
  hand:     stock(37,38,15,15,'glass',3),
  tablet:   stock(14,27,7,1,'glass',2),
  crown:    stock(51,42,25,28,'brass',1)
};

// A black velvet canopy, cut into five gussets. The pale piping belongs
// to the turn of each fold, not to the outside of the silhouette.
function paintPall(d, frame, hot) {
  const drift = [-1,1,3,0][frame];
  d.poly('k0',[23,5],[33,1],[48,2],[56,7],[60,22],[63,39],
    [68+drift,58],[76,76],[70,78],[63,74],[61,81],[52,77],
    [44,82],[36,77],[26,81],[23,77],[16,79],[13,74],[3,77],
    [8,64],[12-drift,52],[17,30]);
  const panels = [
    [24,8,18,45,5,74,16,71,'v'],
    [28,9,23,46,17,77,25,75,'b'],
    [34,10,29,47,27,78,39,74,'v'],
    [46,9,46,47,43,79,54,74,'r'],
    [52,10,56,41,59,78,70,75,'v']
  ];
  for (const [sx,sy,mx,my,ex,ey,fx,fy,k] of panels) {
    const x = mx+drift, a = ex+drift;
    d.poly(k+'0',[sx,sy],[sx+5,sy+3],[x+5,my],[fx,fy],[a,ey],[x,my-3]);
    d.poly(k+'1',[sx,sy+2],[sx+2,sy+7],[x+2,my-1],[a+2,ey-2],[a,ey-1],[x,my]);
    trace(d,k+'2',[[sx+1,sy+10],[x,my],[a+1,ey-4]]);
    const edge = hot ? 'f2':'g2';
    d.line(edge,a+1,ey-4,fx-1,fy-3);
    d.dot(hot?'e3':'g4',a+2,ey-4);
  }
  // Embroidered clusters grow further apart where the cloth opens out.
  for (const [x,y] of [[21,22],[18,38],[14,57],[52,19],[57,34],[62,52],[66,66]]) {
    d.tile('g',x+drift,y,['..1.','.232','..1.']);
  }
}

function paintSkirt(d, frame, hot) {
  const sw = [-2,-1,1,2,1,-1][frame];
  const tips = [
    [2,47],[13,50],[25,46],[36,52],[48,49],[61,51],[78,46]
  ];
  d.poly('k0',[28,1],[48,0],[55,8],[60,20],[70,35],[81,46],
    [75,48],[70,47],[61,52],[54,50],[48,51],[42,49],[36,53],
    [30,50],[25,49],[21,47],[13,52],[6,48],[0,49],[9,37],[18,21]);
  for (let i=0;i<tips.length-1;i++) {
    const [x,y]=tips[i], [x2,y2]=tips[i+1];
    const root=27+i*4, mid=(root+x)*0.5+sw;
    const ramp=['v','r','b','r','v','r'][i];
    d.poly(ramp+'1',[root,3],[root+6,3],[mid+6,23],[x2,y2-1],
      [x+4,y-2],[x,y],[mid,23]);
    d.poly(ramp+'2',[root+1,5],[root+3,6],[mid+4,25],[x+3,y-3],[x+1,y-2],[mid+1,22]);
    trace(d,ramp+'3',[[root+2,8],[mid+2,24],[x+2,y-6]]);
    // A doubled border with black hollows between its studs.
    d.line('g1',x+1,y-5,x2-1,y2-4);
    d.line('g3',x+2,y-4,x2-2,y2-3);
    d.dot('a4',x+4,y-4);
    if (hot) trace(d,'f2',[[mid+5,30],[mid+3,34],[x+6,y-8],[x+5,y-6]]);
  }
  // Central orphrey: four coloured lights cast into the vestment,
  // diminishing towards the waist, each framed by its own lead border.
  const e=sw+39;
  d.poly('g0',[34,1],[43,1],[e+3,22],[e+9,46],[e,51],[e-8,45],[e-5,26]);
  d.poly('g3',[35,2],[42,2],[e+2,23],[e+7,45],[e,49],[e-7,45],[e-4,22]);
  d.poly('l1',[36,3],[41,3],[e+1,21],[e+5,44],[e,47],[e-5,44],[e-3,22]);
  for (const [y,r,h,k] of [[10,2,4,'v'],[20,2,5,'b'],[31,3,5,'v'],[42,4,4,'u']]) {
    lozenge(d,e,y,r,h,hot && y<32?'f':k,(y+frame)%3===0);
  }
  nail(d,38,5);
}

function paintStole(d, frame, hot) {
  const s=[-2,-1,1,2,1,-1][frame];
  const x=7+s;
  d.poly('l0',[3,0],[13,1],[12,10],[x+4,28],[x+6,47],[x+2,52],
    [x+2,55],[x,53],[x-2,55],[x-3,51],[x-6,47],[x-4,29],[4,13]);
  d.poly('g3',[4,1],[12,2],[10,13],[x+3,28],[x+5,46],[x,51],
    [x-5,46],[x-3,28],[5,11]);
  d.poly(hot?'f1':'u1',[5,2],[11,3],[9,15],[x+2,27],[x+3,46],
    [x,49],[x-3,45],[x-2,28],[6,13]);
  for (const [cx,y] of [[8,6],[7,16],[x,26],[x,36],[x,45]]) {
    d.tile('g',cx-2,y-2,['..4..','.232.','3.1.2','..3..','..1..']);
  }
  d.line('a4',4,2,5,10);
  d.line('g4',x-4,42,x-4,46);
  d.line('g3',x+2,51,x+2,54);
}

function paintRibs(d, frame, hot) {
  // The backplate is solid above the collarbone only. Spaces between
  // these ribs are genuinely transparent and show the furnace beneath.
  d.poly('l0',[0,8],[9,4],[17,1],[25,4],[28,8],[31,3],[40,1],
    [47,5],[56,8],[53,16],[47,21],[40,25],[38,34],[32,37],
    [32,22],[38,16],[34,12],[28,16],[21,12],[16,16],[22,23],
    [23,37],[15,33],[14,27],[8,22],[4,18]);
  for (let side=0;side<2;side++) {
    const X=n=>side?55-n:n;
    const poly=(k,pts)=>d.poly(k,...pts.map(([x,y])=>[X(x),y]));
    const line=(k,x,y,a,b)=>d.line(k,X(x),y,X(a),b);
    poly('i2',[[2,9],[14,4],[19,3],[25,8],[21,12],[16,11],[9,17],[5,15]]);
    poly('i3',[[4,9],[16,4],[19,4],[22,7],[17,6],[9,10],[6,13]]);
    line('s3',5,9,15,5);
    for (let j=0;j<3;j++) {
      const y=14+j*6, x=6+j*3;
      poly('i1',[[x,y-2],[x+3,y-3],[x+5,y],[x+10,y+4],[x+12,y+5],
        [x+10,y+8],[x+5,y+6],[x+1,y+3]]);
      line('g3',x,y-2,x+4,y);
      line('i3',x+4,y+1,x+10,y+5);
      d.dot('s4',X(x+5),y+1);
    }
    nail(d,X(13),10);
    line('g3',19,4,25,10); line('g1',24,10,27,11);
    if (hot) {
      line('f2',17,10,16,15); line('f3',16,15,18,18);
      d.dot('e4',X(18),18);
    }
  }
  d.tile('g',22,5,['.....3.....','...23A32...','.134454431.',
    '2322UUU2232','.132URU231.','...2UUU2...','....232....','.....2.....']);
  if (frame===2) d.dot('u5',27,9);
}

function paintFurnace(d, frame, hot) {
  const centre=19;
  // A pointed door set into the thorax. A slit in the cold door shows
  // the same bed of coals that is uncovered in the second phase.
  d.poly('l0',[19,0],[25,4],[32,12],[36,20],[35,33],[29,39],
    [22,41],[19,43],[15,40],[8,39],[3,33],[2,20],[6,13],[12,5]);
  d.poly('g2',[19,2],[25,7],[31,14],[34,22],[33,32],[27,37],
    [19,40],[10,37],[5,32],[4,22],[9,12]);
  d.poly('l1',[19,4],[25,9],[30,16],[32,22],[31,31],[26,35],
    [19,38],[11,35],[7,31],[6,22],[11,13]);
  trace(d,'a4',[[5,24],[6,18],[11,11],[18,4]]);
  trace(d,'g4',[[8,34],[15,37],[19,38],[28,34]]);
  d.poly(hot?'f1':'u0',[19,7],[26,14],[30,22],[29,30],[25,33],
    [19,36],[12,33],[9,29],[8,22],[12,15]);
  if (hot) {
    const flick=[1,3,0,-2,0,2][frame];
    d.poly('f2',[10,26],[12,19],[13,23],[18,13+flick],[20,10],
      [20,19],[23,21],[26,14-flick],[28,20],[26,24],[28,27],
      [25,31],[19,34],[13,31]);
    d.poly('f3',[13,27],[14,21],[16,23],[20,16+flick],[21,23],
      [24,20],[25,24],[24,29],[20,32],[16,31]);
    d.poly('f4',[16,27],[18,21+flick],[20,25],[23,22],[22,28],[19,31]);
    d.tile('f',17,24+Math.sign(flick),['.45.','4545','3K34','.44.']);
    d.dot('e5',12+frame%3,21-frame%4);
    d.dot('f4',24,13+frame%3);
  } else {
    for (const [x,y] of [[12,19],[16,16],[21,16],[25,19]]) {
      d.line('i1',x,y,x,30);
      d.dot('i3',x,y);
    }
    d.tile('f',16,20,['..2..','.232.','13431','.232.','..2..']);
  }
  for (const [x,y] of [[5,24],[9,13],[15,6],[24,7],[30,15],[33,24],[28,34],[11,34]]) {
    d.dot('i0',x+1,y+1);
    d.dot(hot?'a4':'g3',x,y);
  }
  for (let i=-1;i<=1;i++) d.dot('g4',centre+i*4,37-Math.abs(i));
}

function paintShutter(d, frame, hot) {
  // Draw one leaf opening from a hinge on the LEFT. Its mate is mirrored.
  // The tongues on the meeting edges do not fill the spaces between them.
  d.poly('l0',[2,1],[6,1],[11,6],[17,9],[23,10],[24,14],
    [19,18],[13,18],[16,20],[21,20],[20,24],[15,26],
    [17,29],[13,32],[7,33],[4,28],[4,18],[1,12]);
  d.poly('i2',[3,3],[6,3],[10,8],[16,11],[22,11],[21,14],[16,16],
    [11,15],[7,12],[6,20],[9,28],[12,31],[8,31],[5,27],[4,17],[2,11]);
  trace(d,'s3',[[5,5],[10,10],[16,13],[21,12]]);
  trace(d,'g3',[[6,13],[10,18],[16,21],[20,21]]);
  trace(d,'i3',[[7,20],[10,24],[15,26],[16,28]]);
  d.tile('g',1,1,['..32.','.3A32','12321','.121.']);
  lozenge(d,9,13,2,3,hot?'f':'b',frame===1);
  nail(d,9,27);
  if (hot) {
    d.clear(17,10,3,2);
    d.clear(14,23,3,2);
    trace(d,'f2',[[13,10],[12,12],[15,14],[14,16]]);
    d.dot('f4',14,16);
  }
}

function paintShoulder(d, frame, hot) {
  d.poly('l0',[1,11],[4,7],[8,4],[11,1],[18,2],[22,6],[25,12],
    [24,16],[21,14],[18,17],[14,15],[10,20],[7,17],[5,19],[4,15],[1,16]);
  d.poly('g2',[2,12],[6,7],[12,3],[17,3],[21,6],[23,11],
    [19,10],[13,12],[8,16],[5,15],[3,15]);
  d.poly('i2',[4,11],[10,6],[14,4],[18,5],[20,8],[14,8],[8,12],[6,14]);
  trace(d,'g4',[[3,12],[8,7],[13,4],[17,4]]);
  trace(d,'s3',[[8,11],[13,8],[18,7]]);
  for(const [x,y] of [[6,13],[11,10],[16,9],[21,10]]) {
    d.tile(hot?'u':'v',x-2,y,['.23.','2342','.231','..1.']);
  }
  nail(d,14,5);
  if (frame===1) d.dot('a5',8,8);
}

// Arm plates are drawn pointing DOWN the sheet. Their base pins are
// exactly 27 pixels apart; the joint solve below knows this length.
function paintHumerus(d, frame, hot) {
  d.poly('l0',[4,1],[10,0],[15,4],[14,11],[12,16],[11,24],[12,28],
    [10,32],[6,33],[4,30],[5,23],[3,15],[1,8]);
  d.poly('i2',[4,3],[10,2],[13,5],[12,11],[10,16],[9,23],
    [7,26],[6,18],[4,13],[3,8]);
  d.poly(hot?'u2':'b2',[5,6],[9,4],[11,7],[10,12],[8,17],[6,12]);
  trace(d,hot?'u4':'b4',[[5,7],[7,5],[10,6]]);
  d.line('g3',4,13,7,19);
  d.line('i3',11,14,9,24);
  d.line('s3',6,18,7,23);
  lozenge(d,8,28,3,4,'g',frame===1);
}

function paintRadius(d, frame, hot) {
  d.poly('l0',[5,0],[11,0],[14,3],[12,9],[16,8],[14,16],[12,21],[12,28],
    [14,31],[10,33],[6,32],[4,28],[5,23],[2,16],[1,8],[5,9],[3,4]);
  d.poly('i2',[6,2],[10,2],[12,4],[10,11],[14,10],[12,16],[9,23],[7,22],
    [4,15],[3,10],[7,12],[5,5]);
  trace(d,'g4',[[3,10],[7,13],[10,13],[14,10]]);
  lozenge(d,8,17,2,4,hot?'u':'v',frame===0);
  d.line('s3',5,20,7,26);
  d.line('g3',11,20,10,26);
  d.tile('g',4,25,['..23332..','.34AA432.','234333432','.1222321.','..12221..']);
}

// Finger tips for five poses. The long forefinger bears an iron signet;
// the little finger has lost its final pane. Near and far hands share a
// mould, NOT an animation clock.
const FINGERS = [
  [[20,19,24,22,23,25],[18,22,20,27,17,28],[14,22,14,27,11,26],[10,20,9,24,7,23]],
  [[22,16,28,16,30,19],[21,20,26,23,25,27],[16,22,19,28,16,32],[11,21,11,26,9,28]],
  [[22,13,28,10,34,11],[23,18,30,16,35,18],[20,22,26,23,29,27],[15,23,19,28,19,32]],
  [[22,15,29,12,34,14],[21,20,27,20,30,24],[17,23,22,26,21,32],[12,23,14,28,12,32]],
  [[20,18,25,19,28,17],[18,22,22,25,23,23],[14,22,16,27,18,26],[10,20,11,24,13,25]]
];
const BASES=[[19,12],[17,16],[14,18],[10,17]];

function digit(d, pts, pale) {
  for(let i=1;i<pts.length;i++) {
    const [x,y]=pts[i-1], [a,b]=pts[i];
    d.line('l0',x,y+1,a,b+1);
    d.line('g1',x-1,y,a-1,b);
    d.line(pale?'n3':'i3',x,y,a,b);
    if (i<pts.length-1) {
      d.dot(pale?'n5':'s4',x,y);
      d.dot('g2',a,b);
    } else {
      d.dot('g4',a,b);
    }
  }
}

function paintHand(d, pose, hot) {
  const f=FINGERS[pose];
  for(let i=3;i>=0;i--) {
    const [x,y,a,b,c,e]=f[i], pts=[BASES[i],[x,y],[a,b],[c,e]];
    digit(d,pts,i<2);
    if(i===0) {
      d.rect('g2',x-1,y-2,4,3);
      d.dot('a4',x,y-2); d.dot(hot?'f5':'u4',x+1,y-1);
    }
  }
  // Heel of hand and the glazed face of its palm.
  d.poly('l0',[7,3],[13,2],[17,5],[19,8],[22,11],[22,16],[19,19],
    [16,23],[10,23],[7,20],[5,15],[4,8]);
  d.poly('g2',[7,5],[12,3],[16,6],[19,11],[21,13],[19,17],
    [15,21],[10,21],[7,18],[6,12]);
  d.poly(hot?'u2':'v2',[9,6],[13,6],[17,10],[18,13],[16,17],
    [13,19],[10,17],[8,13]);
  d.tile(hot?'f':'n',9,8,[
    '..232..','.34532.','2333432','2300032',
    '.30323.','.23332.','..232..','...2...'
  ]);
  trace(d,'g4',[[7,7],[9,4],[12,4],[15,7]]);
  trace(d,'i2',[[8,17],[11,20],[15,20],[18,17]]);
  const thumb=pose===2?[[8,13],[6,9],[6,4],[10,1]]:
    pose===0?[[8,13],[10,12],[14,13],[16,12]]:
    [[8,13],[5,10],[4,6],[6,3]];
  digit(d,thumb,true);
  d.dot('a4',7,16);
}

function paintTablet(d, frame, hot) {
  d.tile('g',4,0,['..23..','.3..2.','.2..3.','..32..','..21..']);
  d.poly('l0',[7,3],[11,8],[13,11],[12,19],[7,26],[2,20],[1,12],[3,8]);
  d.poly('g3',[7,5],[11,10],[12,13],[11,18],[7,24],[3,19],[2,13],[4,9]);
  d.poly(hot?'u2':'b2',[7,7],[10,11],[10,17],[7,21],[4,18],[4,12]);
  d.tile(frame===1?'n':hot?'f':'w',3,10,frame===2?RIGHT_ICON:LEFT_ICON);
  d.dot('a4',7,6); d.dot('g4',7,22);
}

function paintCrown(d, frame, hot) {
  // Five raised lancets; the centre spire is split right down to the
  // terminal, like the casting flaw in the royal bell.
  d.poly('l0',[1,10],[9,15],[12,18],[10,5],[16,10],[19,14],
    [20,5],[23,0],[26,7],[30,1],[32,6],[31,14],[38,7],
    [42,4],[39,17],[49,9],[47,20],[43,26],[42,32],[37,34],
    [33,38],[27,41],[20,39],[15,36],[8,34],[8,28],[4,22]);
  const fins=[
    [2,12,9,18,12,24,'b'],[11,7,16,13,19,21,'v'],
    [22,3,24,10,24,19,'u'],[30,4,29,11,27,18,'v'],
    [40,7,36,14,32,21,'b'],[47,12,42,18,39,23,'u']
  ];
  for(let j=0;j<fins.length;j++) {
    const [x,y,a,b,c,e,k]=fins[j], side=x<25?1:-1;
    trace(d,'g4',[[x,y],[a-side,b],[c-side,e]]);
    d.poly(hot&&j%2?'f2':k+'2',[x+side,y+2],[a+side*2,b],
      [c+side,e-1],[c-side,e],[a,b+1]);
    d.dot(hot?'e4':k+'4',a,b);
    if (frame===j%4) d.dot('a5',x,y);
  }
  d.poly('g2',[5,21],[13,18],[19,16],[25,14],[32,16],[37,18],
    [44,20],[43,26],[37,30],[33,35],[25,40],[17,36],[12,31],[7,29]);
  d.poly('l1',[8,22],[16,19],[23,17],[28,17],[36,20],[41,22],
    [40,26],[34,29],[30,35],[24,38],[18,34],[15,30],[10,28]);
  d.tile(hot?'f':'v',8,20,LEFT_ICON);
  d.tile(hot?'f':'b',35,20,RIGHT_ICON);
  for(const [x,dir] of [[17,-1],[34,1]]) {
    trace(d,'g4',[[x,16],[x+dir*2,21],[x+dir,27],[x+dir*3,30]]);
    trace(d,'g1',[[x,19],[x-dir,25],[x+dir,31]]);
  }
  d.tile('n',19,18,HEIR_FACE);
  d.poly('g1',[14,17],[19,13],[24,12],[26,13],[30,12],[36,17],[31,16],
    [26,18],[21,16],[16,19]);
  trace(d,'a4',[[15,17],[21,13],[25,14],[29,13],[34,16]]);
  lozenge(d,25,15,2,3,hot?'f':'u',true);
  d.tile('g',18,32,['.32.........23.','..342.....243..','...2G3423432...',
    '....123G321....','.......B.......']);
  if (hot) {
    trace(d,'l0',[[28,19],[27,21],[29,23],[27,26],[28,28]]);
    d.dot('f4',22,23); d.dot('f5',28,24);
    d.dot('f3',28,28);
  } else if (frame===2) {
    d.dot('w5',22,23); d.dot('w4',28,23);
  }
}

const EDITIONS = {
  pall:[4,paintPall], skirt:[6,paintSkirt], stole:[6,paintStole],
  ribs:[3,paintRibs], furnace:[6,paintFurnace], shutter:[2,paintShutter],
  shoulder:[2,paintShoulder], humerus:[2,paintHumerus], radius:[2,paintRadius],
  hand:[5,paintHand], tablet:[3,paintTablet], crown:[4,paintCrown]
};

const idOf=(kind,hot,i)=>`${ROOT}${kind}/${hot?'kiln':'lead'}/${i}`;

// Strips meet on jagged, integral pixel boundaries. Both neighbours use
// the SAME function of row; no duplicated gold seam appears in the blast.
function seam(s, j, y) {
  if (!j) return 0;
  if (j===s.slips) return s.w;
  const zig=((Math.floor((y+j*3)/4)%6)+6)%6;
  return Math.floor(s.w*j/s.slips) + [0,1,2,1,0,-1][zig];
}

function slip(s, i) {
  const left=i===0?0:Math.floor(s.w*i/s.slips)-1;
  const right=i===s.slips-1?s.w:Math.floor(s.w*(i+1)/s.slips)+2;
  return {
    left,right,
    cx:Math.floor((left+right)/2),
    cy:Math.floor(s.h*(i%2?0.60:0.48))
  };
}

export function registerHeir(loom) {
  for (const [kind,[count,painter]] of Object.entries(EDITIONS)) {
    const s=STOCK[kind];
    for (const hot of [false,true]) {
      for(let frame=0;frame<count;frame++) {
        const id=idOf(kind,hot,frame);
        defineCel(loom,id,{
          w:s.w,h:s.h,pivot:{x:s.px,y:s.py},priority:hot?53:48,
          paint(p){ painter(bench(p),frame,hot); }
        });
        if(s.slips===1)continue;
        for(let i=0;i<s.slips;i++) {
          const {left,right,cx,cy}=slip(s,i);
          defineCel(loom,`${id}/slip/${i}`,{
            w:right-left,h:s.h,pivot:{x:cx-left,y:cy},priority:94,
            paint(p) {
              p.part(id,-left,0);
              for(let y=0;y<s.h;y++) {
                const a=seam(s,i,y), b=seam(s,i+1,y);
                if(a>left) p.erase(0,y,a-left,1);
                if(b<right) p.erase(b-left,y,right-b,1);
              }
            }
          });
        }
      }
    }
  }
}

const POSES = new Map();
for (const [id,move] of Object.entries(BOSS_MOVES.moves)) {
  POSES.set(id,id);
  POSES.set(move.pose,id);
}

function nameOf(pose) {
  if (!pose || typeof pose==='string') return pose || 'idle';
  const state=pose.state;
  if (['death','dying','dead','fracture','entrance','sealed','cleared'].includes(state)) {
    return state;
  }
  return (typeof pose.move==='string'?pose.move:pose.move?.pose) ??
    pose.pose ?? state ?? 'idle';
}

function readKey(keys, t) {
  const last=keys[keys.length-1];
  if(t<=keys[0].tick)return keys[0];
  if(t>=last.tick)return last;
  let i=1;
  while(keys[i].tick<t)i++;
  const a=keys[i-1],b=keys[i];
  const u=(t-a.tick)/(b.tick-a.tick);
  // Partial easing retains velocity through the middle joints of an arc.
  const q=lerp(u,u*u*(3-2*u),0.52);
  return {x:lerp(a.x,b.x,q),y:lerp(a.y,b.y,q),turn:lerp(a.turn,b.turn,q)};
}

function cyclic(t,n,hold) {
  return ((Math.floor(t/hold)%n)+n)%n;
}

function handAt(x,y,turn,shape) {
  return {x,y,turn,shape};
}

function urge(h,x,y,turn,shape,amount) {
  h.x=lerp(h.x,x,amount);
  h.y=lerp(h.y,y,amount);
  h.turn=lerp(h.turn,turn,amount);
  if(amount>0.35)h.shape=shape;
}

/*
 * Two pin-ended tubes and a wrist. Solve in sole space, then orient each
 * tube along its own vector. At the apex of a long reach the telescoping
 * tubes may extend, but their upper and lower pins still coincide: never
 * displace the actual hand from the move path to keep an elbow pretty.
 */
function armPath(a,b,side,stress) {
  const dx=b.x-a.x,dy=b.y-a.y,dist=Math.max(0.001,Math.hypot(dx,dy));
  const ux=dx/dist,uy=dy/dist;
  const long=Math.max(21+stress*4,dist*0.525);
  const short=Math.max(20+stress*3,dist*0.495);
  const u=clamp((long*long-short*short+dist*dist)/(2*dist),-long,long);
  const v=Math.sqrt(Math.max(0,long*long-u*u))*side;
  const elbow=point(a.x+u*ux-v*uy,a.y+u*uy+v*ux);
  function tube(from,to) {
    const x=to.x-from.x,y=to.y-from.y;
    return {
      x:from.x,y:from.y,
      turn:rad(Math.atan2(y,x))-0.25,
      scale:Math.max(1/27,Math.hypot(x,y)/27)
    };
  }
  return [tube(a,elbow),tube(elbow,b)];
}

// Anatomical part -> death score. Both hands have a handShed event, but
// at DIFFERENT ticks. Sockets remain available on the detachment tick
// even if the live drawing has already been replaced by flying pieces.
const SHEDDING = {
  farTablet:[9,'paneShear'],nearTablet:[9,'paneShear'],
  furnace:[86,'ashPeal'],
  farHand:[36,'handShed'],farForearm:[36,'handShed'],farArm:[36,'handShed'],
  nearHand:[43,'handShed'],nearForearm:[43,'handShed'],nearArm:[43,'handShed'],
  farStole:[55,'robeBurn'],nearStole:[55,'robeBurn'],robe:[55,'robeBurn'],
  pall:[55,'robeBurn'],crown:[71,'crownFall'],
  farShoulder:[86,'ashPeal'],nearShoulder:[86,'ashPeal'],ribs:[86,'ashPeal'],
  farShutter:[86,'ashPeal'],nearShutter:[86,'ashPeal']
};

export function heirParts(pose='idle', phase='leaded', tick=0, out=[]) {
  const name=nameOf(pose);
  const moveId=POSES.get(name);
  const move=moveId?BOSS_MOVES.moves[moveId]:null;
  const dying=name==='dying'||name==='death'||name==='dead'||name==='cleared';
  const entering=name==='sealed'||name==='entrance';
  const fracture=name==='fracture'||name==='leadFracture';
  const hot=phase==='unleaded'||phase===2||phase?.id==='unleaded'||fracture||dying;
  const t=Number.isFinite(tick)?Math.max(0,tick):0;
  const g=Number.isFinite(pose?.gaitTick)?pose.gaitTick:t;
  const dt=dying?(name==='dead'||name==='cleared'?BOSS_MOVES.death.ticks:t):-1;
  const behind=entering && t<35;
  const cloth=cyclic(g,6,hot?6:9), glass=cyclic(g,6,hot?4:11);
  const breath=wave(g,hot?84:126), sway=wave(g,154,0.12);
  const deathCurl=dying?smooth(6,69,dt):0;
  const quiver=dying?wave(dt,5.6)*(1-smooth(40,76,dt))*1.4:
    fracture?wave(t,4.6)*(1-smooth(12,34,t))*2:0;
  const reveal=entering?smooth(25,69,t):1;
  const dip=moveId==='crown-genuflection'
    ?pulse(t,0,13,19,31)*4+pulse(t,39,46,59,86)*10:0;
  const hurt=name==='hurt'?1-smooth(0,15,t):
    unit((Number(pose?.hurtTicks)||0)/12);
  const press=move?.hand?pulse(t,17,33,46,78):0;
  const lean=sway*0.75+press*4.5-quiver-hurt*2.6;
  const shoulderY=-69+breath*1.2+deathCurl*9+dip;
  const headY=shoulderY-18-(1-reveal)*3;
  const bodyTurn=sway*0.004+press*0.009+quiver*0.002;
  let gape=hot?0.92+0.08*breath:0.06+0.035*breath;
  if(fracture)gape=smooth(4,23,t);
  if(moveId==='kiln-verses'||moveId==='kiln-response') {
    gape=0.69+0.35*pulse(t,5,27,79,98);
  }

  const farBase=point(-19+lean,shoulderY+0.5);
  const nearBase=point(18+lean,shoulderY+2);
  const far=handAt(-26+lean+sway*1.3,-43+breath,0.065,0);
  const near=handAt(26+lean,-47+wave(g,104)*2,-0.035,1);
  let farMirrored=true;

  if(move?.hand) {
    const h=move.hand==='nearHand'?near:far;
    const sample=readKey(move.path,t);
    // Acquire the first pose during the tell; be EXACTLY at the written
    // pins by the lock tick and throughout the live arc.
    const acquire=smooth(0,Math.min(10,move.lockAt),t);
    urge(h,sample.x,sample.y,sample.turn,
      t<move.attack.from?0:t<move.attack.to?2:3,acquire);
    if(h===far)farMirrored=false;
    const other=h===far?near:far;
    other.y-=press*6;
    other.turn+=press*0.035;
  } else if(moveId==='rain-of-names') {
    const lift=pulse(t,0,24,65,100);
    urge(far,-30,-86,-0.19,2,lift);
    urge(near,31,-89,0.19,3,lift);
    near.y-=pulse(t,25,30,35,40)*4+pulse(t,51,56,60,64)*4;
    far.y-=pulse(t,38,43,47,53)*5;
  } else if(moveId==='kiln-verses'||moveId==='kiln-response') {
    const lift=pulse(t,0,23,79,96);
    const antiphon=smooth(32,58,t);
    urge(near,38+6*antiphon,-67-13*antiphon,-0.10,2,lift);
    urge(far,-38-4*(1-antiphon),-81+14*antiphon,0.09,3,lift);
  } else if(moveId==='crown-genuflection') {
    const vow=pulse(t,0,19,25,39);
    const land=pulse(t,29,43,55,88);
    urge(far,-3,-72,0.14,0,vow);
    urge(near,11,-76,-0.13,0,vow);
    urge(far,-34,-24,0.09,3,land);
    urge(near,37,-20,-0.08,3,land);
  } else if(entering) {
    urge(near,8,-63,-0.08,0,1-reveal);
    urge(far,-6,-67,0.13,0,1-reveal);
    const tear=pulse(t,19,37,44,71);
    urge(near,38,-73,-0.085,2,tear);
    urge(far,-37,-74,0.095,3,tear);
  } else if(fracture) {
    const tear=pulse(t,1,15,21,34);
    urge(near,33,-66,-0.11,2,tear);
    urge(far,-32,-64,0.09,2,tear);
  }
  if(dying) {
    // The forearms first open, then lose purchase. Hold the severed
    // wrist position after the event so a late effect still has its pin.
    for(const [h,side,at] of [[far,-1,36],[near,1,43]]) {
      const age=Math.min(dt,at);
      const w=smooth(0,13,age);
      const sag=smooth(13,at,age);
      h.x=side*(27+7*w-5*sag);
      h.y=-51-6*w+25*sag;
      h.turn=side*(sag*0.10-0.05);
      h.shape=sag>0.7?4:3;
    }
  }

  const farTubes=armPath(farBase,far,1,press);
  const nearTubes=armPath(nearBase,near,-1,press);
  const glow=hot && (!fracture||t>=8);
  let cursor=0;

  function put(id,kind,frame,x,y,turn=0,flipX=false,scale=1,lit=glow) {
    const p=out[cursor]||(out[cursor]={});
    cursor++;
    p.id=id;
    p.kind=kind;
    p.cel=idOf(kind,lit,frame);
    p.x=x; p.y=y; p.turn=turn; p.flipX=flipX; p.scale=scale;
    const [at,event]=SHEDDING[id];
    p.shedAt=at; p.deathEvent=event;
    p.visible=!dying||dt<at;
    p.alpha=p.visible?1:0;
    p.plane=behind?'behindGlass':'actors';
    p.material=STOCK[kind].mat;
    // stamp rounds positions by default. Fractional pins on rotated
    // mechanisms need a single assembly-wide snap, at the foot instead.
    p.snap=false;
    return p;
  }

  function arm(side,tubes,mirrored) {
    for(let i=0;i<2;i++) {
      const b=tubes[i];
      put(side+(i?'Forearm':'Arm'),i?'radius':'humerus',
        (glass+i)%2,b.x,b.y,b.turn,mirrored,b.scale);
    }
  }

  // Paint order is significant: the nearer shutter hides the root of
  // its pendant; the crown hides the upper rivets of both shoulders.
  put('pall','pall',cyclic(g,4,13),lean*0.34,shoulderY-4,bodyTurn*0.7);
  arm('far',farTubes,true);
  put('farHand','hand',far.shape,far.x,far.y,far.turn,farMirrored);
  put('robe','skirt',cloth,lean*0.18,-21+0.5*breath,bodyTurn*0.45);
  put('farStole','stole',(cloth+2)%6,-14+lean*0.42,-57+dip*0.45,
    0.033+wave(g,101)*0.009,true);
  put('nearStole','stole',cloth,15+lean*0.42,-55+dip*0.46,
    -0.040+wave(g,97)*0.011);
  put('furnace','furnace',glass,lean*0.55,-47+dip*0.68+deathCurl*7,
    bodyTurn,false,1+(glow?0.016*breath:0));
  put('ribs','ribs',cyclic(g,3,10),lean,shoulderY+4,bodyTurn);
  put('farShutter','shutter',(glass+1)%2,-18+lean,shoulderY+7,
    0.008+gape*0.077+quiver*0.003);
  put('nearShutter','shutter',glass%2,18+lean,shoulderY+7,
    -0.011-gape*0.083-quiver*0.003,true);
  put('farShoulder','shoulder',(glass+1)%2,farBase.x,farBase.y,
    bodyTurn-0.023,true);
  put('farTablet','tablet',0,farBase.x-4,farBase.y+3,
    0.026+wave(g,94)*0.014+quiver*0.009,true);
  put('nearTablet','tablet',2,nearBase.x-3,nearBase.y+4,
    -0.018+wave(g,113,0.37)*0.017-quiver*0.009);
  arm('near',nearTubes,false);
  put('nearShoulder','shoulder',glass%2,nearBase.x,nearBase.y,bodyTurn+0.028);
  put('crown','crown',cyclic(g,4,9),lean*1.16+quiver*0.5,
    headY+deathCurl*4,bodyTurn+hurt*0.034-deathCurl*0.060);
  put('nearHand','hand',near.shape,near.x,near.y,near.turn);
  out.length=cursor;
  return out;
}

// Apply the exact local linear transform used by stamp(). The LUT has
// exact cardinal values; no mirroring around the cel's transparent box.
function partPoint(p,x,y,out) {
  const u=x*p.scale*(p.flipX?-1:1),v=y*p.scale;
  const c=cosTurn(p.turn),s=sinTurn(p.turn);
  out.x=p.x+c*u-s*v;
  out.y=p.y+s*u+c*v;
  return out;
}

export function heirSockets(parts,out={}) {
  for(const [id,s] of Object.entries(BOSS_MOVES.sockets)) {
    const part=parts.find(p=>p.id===s.part);
    if(!part)throw new Error(`Missing Heir part for ${id}: ${s.part}`);
    partPoint(part,s.x,s.y,out[id]||(out[id]={}));
  }
  return out;
}

/*
 * For a whole disassembly at the initial lethal pose use the returned
 * delays. For a choreographed death sample the CURRENT assembly at each
 * score event, emit only pieces with matching at + event, and start those
 * immediately. This preserves the sag of the wrist between the two sheds.
 *
 * Each fragment's pin, flip, scale and rotation reconstruct its original
 * ink EXACTLY before velocity is applied. A jagged shard of the red hot
 * door doesn't turn into a generic blue diamond in mid-air.
 */
export function heirDeathPieces(parts) {
  const result=[];
  for(let j=0;j<parts.length;j++) {
    const p=parts[j], s=STOCK[p.kind];
    if(!s||!own(SHEDDING,p.id))throw new TypeError('Expected an articulated Heir part');
    for(let i=0;i<s.slips;i++) {
      const whole=s.slips===1;
      const chunk=whole?null:slip(s,i);
      const pos=whole?point(p.x,p.y):partPoint(p,chunk.cx-s.px,chunk.cy-s.py,{});
      const side=pos.x<0?-1:pos.x>0?1:(j&1?1:-1);
      const cloth=s.mat==='shroud', glass=s.mat==='glass';
      const crown=p.id==='crown';
      const stamp=whole?p.cel:`${p.cel}/slip/${i}`;
      result.push({
        id:`${p.id}:${i}`,part:p.id,cel:stamp,
        x:pos.x,y:pos.y,turn:p.turn,flipX:p.flipX,scale:p.scale,
        at:p.shedAt,delay:p.shedAt,event:p.deathEvent,material:s.mat,
        vx:side*(crown?0.41:0.45+(j%4)*0.16+i*0.22),
        vy:crown?-0.97:-(glass?1.75:cloth?0.69:1.15)-((i+j)%4)*0.23,
        spin:side*(crown?0.014:cloth?0.009:glass?0.031:0.020)*(1+i*0.07),
        gravity:cloth?0.054:glass?0.144:0.181,
        bounce:cloth?0.08:glass?0.29:0.24,
        life:crown?99:cloth?48+i*3:63+(j%5)*3+i*2
      });
    }
  }
  return result;
}