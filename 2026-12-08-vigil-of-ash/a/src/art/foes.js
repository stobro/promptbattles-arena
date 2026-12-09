import { ACTORS } from '../data/codex.js';
import { defineCel, defineClip } from './loom.js';

/*
 * The lesser orders, drawn facing east. Positions in the model sheets are
 * offsets from the sole, including for hanging creatures. A flying actor
 * does not need a different registration point when it lands.
 *
 * A model is a painter's stack of anatomical pieces. Pieces are drawn into
 * ONE atlas cel, not stamped individually in the game loop. Each piece has
 * its own registration pin. On dismemberment the same drawings, in the
 * actual struck pose and livery, become independently stampable cels.
 * This also reveals the portions of e.g. a humerus concealed by a shield.
 *
 * foeClip(kind,state,variant): state is an AI state name; variant 0/1 is
 * the normal/alternate livery. Animation clocks are local to a state.
 *
 * foeFragments(kind,frame): pass the AtlasFrame returned by getFrame.
 * Results have {cel,x,y,vx,vy,turn,spin,material,gravity,bounce,life,delay}.
 * x,y are sole-relative. Mirror x, vx, spin and the drawing for a west-
 * facing death. Add the attack impulse separately. No combat RNG is drawn.
 * A live death animation and a spray of detached pieces are alternatives:
 * if retiring the body immediately, disassemble the last living frame.
 */

const ROOT = 'foe/';
const books = new WeakMap();
const P = (x,y) => [x,y];
const plus = (a,x,y) => [a[0]+x,a[1]+y];
const sub = (a,b) => [a[0]-b[0],a[1]-b[1]];
const mix = (a,b,t) => [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
const round = Math.round;

const ramps = {
  k:'ink', s:'slate', l:'lead', i:'iron', m:'silver', b:'bone',
  v:'ivory', g:'brass', a:'gold', r:'burgundy', t:'teal',
  h:'ghost', w:'water', p:'amethyst', c:'cobalt', u:'ruby',
  x:'wax', f:'ember', n:'leather'
};

// The one-letter marks used among the digits of the hand-indexed drawings.
const marks = {
  K:'k0', N:'k1', D:'l1', J:'i2', M:'m3', H:'m5',
  B:'g2', G:'g4', A:'a5', R:'r2', U:'u4', E:'f5',
  T:'t3', W:'h4', V:'v5', X:'x3', P:'p3'
};

const exchanges = {
  tollkeeper:{ bone:'ivory', burgundy:'teal', brass:'iron' },
  gargoyle:{ slate:'stone', teal:'amethyst', brass:'silver' },
  knight:{ ghost:'teal', cobalt:'amethyst', iron:'slate' },
  armour:{ iron:'slate', burgundy:'cobalt', brass:'silver' },
  spider:{ amethyst:'teal', teal:'cobalt', ruby:'ember' },
  apparition:{ wax:'bone', burgundy:'amethyst', brass:'iron' }
};

function pigments(kind, variant) {
  const colors = Object.create(null), alphabets = Object.create(null);
  for (const [key,name] of Object.entries(ramps)) {
    const ramp = (variant && exchanges[kind][name]) || name;
    for (let i=0;i<6;i++) colors[key+i] = `${ramp}:${i}`;
  }
  for (const key of Object.keys(ramps)) {
    const a = Object.create(null);
    for (let i=0;i<6;i++) a[i] = colors[key+i];
    for (const [ch,swatch] of Object.entries(marks)) a[ch] = colors[swatch];
    alphabets[key] = a;
  }
  return {colors,alphabets};
}

function model(kind, pivot) {
  return {kind,pivot,pieces:[],pins:Object.create(null)};
}

function pin(m,id,position) {
  m.pins[id] = position;
  return position;
}

function piece(m,id,material,at,draw) {
  at = [round(at[0]),round(at[1])];
  m.pieces.push({id,material,at,draw});
  pin(m,id,at);
}

// Each painter has an integer origin at its pin, including in the detached
// drawing. This matters on the jaw and fine open-work where a half-pixel
// change in rasterization would fill in the gap between two teeth.
function paper(p,x,y,ink) {
  const c = ink.colors;
  return {
    dot(k,a,b) { p.pixel(x+a,y+b,c[k]); },
    bar(k,a,b,w,h) { p.rect(x+a,y+b,w,h,c[k]); },
    line(k,a,b) { p.line(x+a[0],y+a[1],x+b[0],y+b[1],c[k]); },
    oval(k,a,b,rx,ry) { p.ellipse(x+a,y+b,rx,ry,c[k]); },
    poly(k,...pts) { p.poly(pts.map(([a,b]) => [x+a,y+b]),c[k]); },
    tile(k,a,b,rows) { p.rows(x+a,y+b,rows,ink.alphabets[k]); }
  };
}

function tile(m,id,mat,at,k,x,y,rows,finish) {
  piece(m,id,mat,at,d => {
    d.tile(k,x,y,rows);
    if (finish) finish(d);
  });
}

const ZERO = [0,0];

// A tapered plate between two pins. 'edge' is the ridge facing the light,
// not a second contour all around the plate. Used for thin rods as well
// as limbs; the end joints are separately inked.
function bevel(d,a,b,w1,w2,shadow,body,edge) {
  const dx=b[0]-a[0], dy=b[1]-a[1];
  const len=Math.hypot(dx,dy);
  if (len<0.6) { d.dot(body,...a); return; }
  let nx=-dy/len, ny=dx/len;
  if (ny+nx*0.72>0) { nx=-nx; ny=-ny; }
  const v=(t,s) => {
    const r=(w1+(w2-w1)*t)*s;
    return [0.5+a[0]+dx*t+nx*r,0.5+a[1]+dy*t+ny*r];
  };
  d.poly(shadow,v(0,1),v(0.75,1),v(1,0.66),v(1,-1),v(0,-1));
  d.poly(body,v(0.04,0.70),v(0.71,0.8),v(1,0.30),v(1,-0.47),v(0.09,-0.62));
  d.line(edge,v(0.13,0.63),v(0.74,0.66));
}

function rod(m,id,mat,a,b,w1,w2,colors,joint) {
  const end=sub(b,a);
  piece(m,id,mat,a,d => {
    bevel(d,ZERO,end,w1,w2,...colors);
    if (joint) joint(d,end);
  });
}

function bone(m,id,a,b,bright,twin=false) {
  const end=sub(b,a);
  piece(m,id,'bone',a,d => {
    const mid=mix(ZERO,end,0.5);
    d.line('b0',[1,1],plus(end,1,0));
    if (twin) {
      d.line('b2',[-1,0],plus(mid,-2,0));
      d.line('b2',plus(mid,-2,0),plus(end,-1,-1));
    }
    d.line(bright?'b4':'b2',ZERO,end);
    d.line(bright?'v5':'b3',ZERO,mix(ZERO,end,0.42));
    d.dot('b1',end[0]+1,end[1]+1);
    d.dot(bright?'b3':'b2',end[0]-1,end[1]);
    d.dot(bright?'b5':'b3',...end);
  });
}

const SKULL = [
  '..011110..',
  '.12344431.',
  '0234555430',
  '1344554531',
  '1230035003',
  '.230014014',
  '..34330540',
  '...102344.',
  '....2.4.4.'
];
const SKULL_LOW = [
  '...01110..',
  '.12334431.',
  '1244554431',
  '1344555343',
  '1233045031',
  '.232003004',
  '..23340430',
  '....10434.',
  '.....2.4..'
];
const RIBS = [
  '...0130...',
  '.23454342.',
  '34..25..43',
  '.34445443.',
  '.2..34..3.',
  '..3444432.',
  '..2.24.3..',
  '...34332..',
  '....24....',
  '....13....'
];

// hip shift, compression, near/far toe x, toe lifts, elbow, fist, blade
// tip relative to fist, shield displacement, gape. Knelt bones have the
// same length impression as upright bones: the knees move sideways.
const SKELETON = {
  rest:   [0,0, 4,-5,0,0, 4,-17,7,-15, 8,-8, 0,0,0],
  listen: [0,-1,4,-5,0,0, 4,-18,8,-17, 6,-11,0,-1,1],
  passA:  [1,0, 6,-5,0,2, 3,-16,6,-15, 8,-7,-1,0,0],
  passB:  [0,-1,2,-2,0,5, 1,-18,4,-17, 6,-9,1,-1,1],
  passC:  [0,1,-5,6,2,0, 5,-16,9,-16, 8,-7,2,0,0],
  passD:  [1,-1,-2,2,5,0, 5,-18,8,-18, 7,-9,0,-1,1],
  reckon: [-1,0,4,-5,0,0, -1,-17,1,-23, -2,-10,1,-2,1],
  draw:   [-2,2,5,-6,0,0, -5,-19,-7,-24, -3,-8,4,-3,1],
  thrust: [3,1,8,-5,0,0, 9,-20,15,-20, 9,-2,-3,2,2],
  cut:    [4,4,9,-5,0,0, 9,-16,14,-12, 8,5,-4,3,2],
  spent:  [2,3,7,-5,0,0, 6,-13,9,-12, 8,4,-1,4,1],
  parry:  [-1,2,4,-7,0,0, 0,-16,4,-20, 3,-11,7,-3,0],
  rattle: [-3,-1,3,-7,3,0, -4,-14,1,-11, 8,1,-4,-1,3],
  kneel:  [-2,8,5,-6,0,0, 3,-9,6,-5, 8,1,-2,6,0],
  heap:   [-4,15,6,-7,0,0, 1,-5,6,-3, 9,1,-4,11,3],
  hang:   [0,0,1,-3,0,1, 5,-24,4,-31, -5,-4,-2,-3,2],
  creak:  [1,1,3,-3,1,3, 6,-23,5,-30, -4,-6,-1,-2,1]
};

function tollkeeper(key) {
  const m=model('tollkeeper',[15,36]);
  const [lean,down,fx,bx,fl,bl,ex,ey,hx,hy,tx,ty,sx,sy,gape]=SKELETON[key];
  const pelvis=P(lean,-13+down*0.71);
  const chest=P(lean*1.35,-20+down);
  const skull=P(lean*1.70+1,-27+down);
  const jaw=plus(skull,2,3+gape);
  const arm=plus(chest,2,0), hand=P(hx,hy);
  const shield=P(lean-3+sx,-17+sy);
  function leg(near) {
    const prefix=near?'near':'far', lift=near?fl:bl, toe=near?fx:bx;
    const hip=plus(pelvis,near?2:-2,0);
    const knee=P((hip[0]+toe)/2+(near?2:-2)+down*(near?0.28:-0.23),-7-lift*0.6);
    const heel=P(toe,-2-lift);
    bone(m,prefix+'Femur',hip,knee,near);
    bone(m,prefix+'Shin',knee,heel,near,true);
    tile(m,prefix+'Foot','bone',heel,'b',-2,-1,
      near?['.241..','134432','01.3.2']:['.121..','012232','00.1.1']);
  }
  leg(false);
  piece(m,'tabard','shroud',plus(pelvis,-1,-1),d => {
    d.poly('r0',[-3,-1],[3,0],[2,4],[-1,8],[-2,6],[-5,9],[-4,2]);
    d.line('r3',[-2,1],[-4,6]); d.dot('g3',-1,3);
  });
  bone(m,'farArm',plus(chest,-3,-1),plus(shield,-3,2),false);
  tile(m,'scale','brass',shield,'g',-5,-5,[
    '..01210..','..2.A.2..','.2..3..2.','233454332',
    '032353230','.13G3G31.','..12221..','....1....'
  ]);
  leg(true);
  tile(m,'pelvis','bone',pelvis,'b',-4,-2,[
    '0133.3430','134444431','.12..321.','..02.20..'
  ]);
  tile(m,'ribs','bone',chest,'b',-5,-4,RIBS,d => {
    d.line('n2',[-4,-3],[3,2]); d.dot('a4',-1,-1);
  });
  tile(m,'skull','bone',skull,'b',-4,-5,down>5?SKULL_LOW:SKULL);
  tile(m,'jaw','bone',jaw,'b',-3,-1,['1..3.4.','12.4.43','.234431','..1221.']);
  bone(m,'nearArm',arm,P(ex,ey),true);
  bone(m,'radius',P(ex,ey),hand,true,true);
  piece(m,'reckoner','iron',hand,d => {
    // A flat tally-knife, with a squared notch stamped out near its end.
    const tip=[tx,ty], root=mix(ZERO,tip,0.25);
    d.line('g1',mix(ZERO,tip,-0.35),root);
    d.dot('a4',...mix(ZERO,tip,-0.34));
    bevel(d,root,tip,1.95,0.8,'i1','i3','m4');
    const back=mix(root,tip,0.72);
    d.line('i2',back,plus(back,-1,2)); d.dot('m5',...tip);
    d.tile('b',-2,-1,['.342','2B43','.13.']);
  });
  pin(m,'hand',hand); pin(m,'tip',plus(hand,tx,ty)); pin(m,'eye',plus(skull,3,0));
  pin(m,'breast',chest); pin(m,'guard',shield);
  return m;
}

// Sill rook: the long primary "feathers" are voussoirs. A single brass
// hinge closes the fan; the nearer wing crosses the lower half of the body
// during the downstroke. Flight is not the perched image bobbing in y.
const ROOK = {
  sill:    [0,0, -8,-20,-16,-6, -1,0,0,0],
  peer:    [1,-1,-8,-22,-17,-8, 1,1,0,1],
  cock:    [-2,1,-11,-23,-20,-8,-2,-1,0,0],
  unseal:  [-1,0,-9,-27,-23,-19,0,-1,1,1],
  summit:  [0,-1,-8,-27,-20,-29,1,-2,3,2],
  level:   [1,-1,-13,-22,-26,-19,2,0,4,2],
  beat:    [2,1,-12,-12,-23,-4,3,2,3,1],
  gather:  [0,0,-10,-17,-17,-9,1,0,3,1],
  aim:     [2,0,-10,-22,-21,-12,4,0,3,2],
  plunge:  [3,2,-11,-17,-20,-18,5,3,4,3],
  rake:    [3,2,-10,-14,-23,-9,5,3,-2,3],
  brake:   [-1,1,-7,-27,-16,-28,2,0,-1,2],
  chip:    [-2,3,-13,-21,-24,-15,-1,4,1,3],
  stone:   [-2,6,-12,-13,-23,-5,0,7,0,1],
  ruin:    [-3,9,-12,-7,-23,-2,-1,9,0,0]
};
const ROOK_FACE = [
  '.....0...0...',
  '..01.20.12...',
  '.122334321...',
  '01234443320..',
  '123433234321.',
  '.1220G0344321',
  '..230A0023320',
  '...234423321.',
  '....1214334..',
  '.....1.2.1...'
];

function gargoyle(key) {
  const m=model('gargoyle',[28,30]);
  const [x,y,wx,wy,px,py,neck,nod,tuck,jaw]=ROOK[key];
  const rump=P(x-4,y-11), breast=P(x+3,y-13);
  const head=P(7+neck,-19+nod);
  function fan(far) {
    const shoulder=plus(breast,far?-2:0,far?-2:-1);
    // The far wing fans toward the OTHER side of the silhouette.
    const mirror=far?-0.80:1;
    const elbow=P((wx-x)*mirror,wy-shoulder[1]-(far?1:0));
    const blade=P((px-x)*mirror,py-shoulder[1]-(far?2:0));
    const trailing=P(blade[0]*0.36,blade[1]*0.33+8);
    const k=far?'s':'t';
    piece(m,far?'farFan':'nearFan','slate',shoulder,d => {
      d.poly(k+'0',ZERO,elbow,blade,plus(blade,0,2),trailing,[1,3]);
      // Five tapered panels separated by actual dark grout, not outlines
      // drawn across a rectangle. The longest has a chipped outside corner.
      for (let j=0;j<5;j++) {
        const a=j/5,b=(j+1)/5;
        const base=mix(elbow,ZERO,a*0.85);
        const end=mix(blade,trailing,a), next=mix(blade,trailing,b);
        end[1]+=j===0?0:j%2+2;
        d.poly(k+'0',base,end,plus(next,-mirror,-1),mix(elbow,ZERO,b));
        d.poly(k+(far?'1':'2'),plus(base,0,1),plus(end,mirror,-2),
          plus(next,-mirror,-2));
        d.line(k+(far?'2':'3'),base,plus(end,mirror,-2));
      }
      bevel(d,ZERO,elbow,2.1,1.65,k+'0',k+'2',far?'s3':'t4');
      d.line(far?'s3':'s4',elbow,blade);
      d.dot('g4',...elbow); d.dot('s5',elbow[0]+1,elbow[1]-1);
    });
  }
  fan(true);
  const curl=P(-17-tuck*0.5,-7+y-tuck);
  piece(m,'gutterTail','slate',rump,d => {
    const k=sub(curl,rump), end=plus(k,-3,-4);
    bevel(d,ZERO,k,2.6,1.45,'s0','s2','s3');
    d.poly('s1',plus(k,2,-1),end,plus(end,0,-4),plus(end,-3,-1),plus(k,-1,2));
    d.line('s4',plus(k,-1,0),end);
  });
  function foot(far) {
    const hip=plus(rump,far?0:4,1);
    const knee=plus(hip,far?5:6,4);
    const sole=P(x+(far?-4:3),Math.min(0,-tuck*1.3));
    const ankle=plus(sole,-1,-3);
    rod(m,far?'farHaunch':'haunch','slate',hip,knee,3.5,2.3,['s0','s2','s3']);
    piece(m,far?'farClaw':'claw','slate',ankle,d => {
      bevel(d,sub(knee,ankle),ZERO,2.2,1.4,'s0','s2','s3');
      d.tile('s',-2,0,['..230...','.234321.','13.2.32.','0..1..1.']);
    });
  }
  foot(true);
  piece(m,'keystone','slate',breast,d => {
    d.poly('s0',[-12,-4],[-7,-6],[1,-7],[7,-3],[5,3],[0,6],[-7,4],[-12,1]);
    d.poly('s2',[-11,-3],[-6,-5],[1,-5],[5,-3],[3,2],[-2,4],[-7,2]);
    for(let j=0;j<3;j++) {
      d.line('s3',[-6+3*j,-4],[j*3-4,-1]);
      d.line('s1',[-6+j*3,-2],[-3+j*3,1]);
    }
    d.tile('g',0,-1,['.121.','23532','.242.','..1..']);
  });
  foot(false);
  fan(false);
  tile(m,'spout','slate',head,'s',-5,-6,ROOK_FACE);
  tile(m,'beak','slate',plus(head,5,3+jaw),'s',-3,-2,
    ['.23321.','0123332','..011.1']);
  pin(m,'eye',plus(head,0,0)); pin(m,'hand',plus(head,7,2+jaw));
  pin(m,'tip',plus(head,8,3+jaw)); pin(m,'breast',breast);
  return m;
}

// Knight of the Silt. Only the beaver, guige and blade are metal. The
// bottom of the surcoat opens into separate ribbons with water showing
// through. The breast and visor share cold highlights but never share a
// continuous solid outline.
const KNIGHT = {
  vigil:   [0,0,0, 3,-15,6,-19, 11,-11,1],
  ripple:  [0,-1,2, 4,-16,7,-20, 10,-12,2],
  driftA:  [1,-2,4, 4,-17,8,-20, 12,-10,3],
  driftB:  [2,-1,6, 5,-16,9,-18, 13,-8,2],
  driftC:  [1,0,5, 4,-15,7,-17, 12,-9,1],
  veil:    [-2,1,2, -2,-18,1,-24, 1,-14,1],
  vow:     [-3,2,0, -3,-20,-1,-26, -4,-13,-1],
  reach:   [3,-1,7, 9,-21,16,-22, 18,-2,3],
  trail:   [4,1,9, 10,-18,17,-17, 17,2,4],
  ebb:     [1,2,5, 6,-15,10,-14, 11,5,2],
  pierced: [-3,-2,0, -2,-17,3,-14, 12,4,-2],
  rise:    [-1,9,-1, 2,-10,4,-11, 10,-7,1],
  unravel: [-2,15,3, 1,-6,6,-5, 12,2,4],
  silt:    [-3,24,6,-1,-3,6,-2, 13,1,3]
};
const VISOR = [
  '....M2....',
  '...3431...',
  '..234432..',
  '.13455431.',
  '0133444331',
  '12J0000W32',
  '.23.0.0.32',
  '..3222331.',
  '..122J320.',
  '...12321..',
  '....010...'
];

function knight(key) {
  const m=model('knight',[17,43]);
  const [lean,sink,wake,ex,ey,hx,hy,tx,ty,ripple]=KNIGHT[key];
  const chest=P(lean,-23+sink), helm=plus(chest,1,-7);
  const waist=plus(chest,-1,9), hand=P(hx,hy);
  const floor=Math.min(-1,waist[1]+15);
  function wisp(id,side,len,far) {
    const at=plus(waist,side,0), width=far?4:5;
    const drift=-wake*0.57+side*0.56;
    const tip=[drift+(far?-2:1),Math.max(1,floor-at[1]-len)];
    const kink=[drift*0.56+ripple,tip[1]*0.56];
    piece(m,id,'ectoplasm',at,d => {
      d.poly(far?'c0':'h0',[-width,-3],[width,-2],plus(kink,width,0),
        plus(tip,2,-2),tip,plus(tip,-3,1),plus(kink,-width,1));
      d.poly(far?'c2':'h2',[-width+1,-2],[1,-1],kink,plus(tip,-2,-1),plus(kink,-width+1,0));
      d.line(far?'c3':'h4',[-width+1,1],plus(kink,-width+1,1));
      d.dot('h3',tip[0]-1,tip[1]);
    });
  }
  wisp('undertow',-4,1,true); wisp('train',3,3,true);
  piece(m,'pennon','shroud',plus(chest,-3,-2),d => {
    const tail=[Math.max(-13,-8-wake*0.5),10+ripple];
    d.poly('c0',[0,-2],[3,0],[-1,7],plus(tail,2,0),plus(tail,1,2),
      plus(tail,-1,1),plus(tail,-3,3),plus(tail,-2,-2),[-6,3]);
    d.line('c3',[0,0],plus(tail,-1,-1)); d.line('h2',[-3,4],plus(tail,2,0));
  });
  tile(m,'offHand','iron',plus(chest,-5,4),'i',-3,-2,
    ['..243.','.2343.','12J332','1.2.21','..1.1.']);
  wisp('foreSkirt',0,0,false);
  tile(m,'hauberk','ectoplasm',chest,'h',-6,-5,[
    '...0J320....','..12343210..','.3345544321.','244321233420',
    '.2321112321.','..31.2.2J3..','..12.1.21...',
    '...233332...','..01GB321...','...12J21....','....121.....'
  ]);
  tile(m,'beaver','iron',helm,'h',-4,-6,VISOR,d => {
    d.line('h3',[-2,-5],[-5,-8]); d.line('h1',[-5,-8],[-7,-8+ripple]);
  });
  const elbow=P(ex,ey);
  rod(m,'vambrace','iron',elbow,hand,2.5,1.5,['i0','i2','h4']);
  rod(m,'pauldron','ectoplasm',plus(chest,2,0),elbow,3.4,1.7,['h0','c2','h3'],
    d=>d.tile('h',-2,-3,['.123.','23442','12321']));
  piece(m,'sounder','iron',hand,d => {
    const tip=[tx,ty], guard=mix(ZERO,tip,0.21);
    const len=Math.max(1,Math.hypot(tx,ty)), n=[-ty/len,tx/len];
    bevel(d,guard,tip,2.1,0.45,'i1','m2','h5');
    d.line('i0',plus(tip,-n[0],-n[1]),mix(guard,tip,0.85));
    d.line('g3',plus(guard,-n[0]*3,-n[1]*3),plus(guard,n[0]*3,n[1]*3));
    d.dot('a4',guard[0]-n[0]*3,guard[1]-n[1]*3);
    d.line('i2',mix(ZERO,tip,-0.22),ZERO);
    d.tile('h',-2,-1,['.231','3J43','.21.']);
  });
  pin(m,'eye',plus(helm,3,-1)); pin(m,'breast',chest);
  pin(m,'hand',hand); pin(m,'tip',plus(hand,tx,ty));
  return m;
}

// Processional Harness. Its empty torso is carried on two hinged, buckled
// cuisses. The left gauntlet is permanently riveted through a funeral
// plaque. Only the right gauntlet can lift the thurible on its short haft.
const HARNESS = {
  effigy: [0,0,4,-5,0,0, 6,-19,9,-17, 2,-10,0,0],
  seat:   [-1,1,4,-5,0,0, 5,-18,7,-16, 3,-9,0,1],
  wake:   [0,-1,5,-5,0,0, 5,-20,8,-20, 1,-10,1,-1],
  marchA: [1,2,6,-5,0,2, 5,-16,8,-16, 4,-8,1,1],
  marchB: [1,-1,2,-1,0,4, 4,-19,7,-18, 3,-10,0,0],
  marchC: [0,2,-5,6,2,0, 7,-16,10,-17, 4,-8,0,1],
  marchD: [0,0,-1,2,4,0, 6,-19,8,-18, 2,-10,0,0],
  lock:   [-2,2,5,-7,0,0, 2,-18,4,-22, 0,-11,7,-3],
  lift:   [-2,1,5,-7,0,0, 0,-24,3,-29, -2,-10,4,-2],
  lifted: [-3,2,5,-7,0,0, -3,-25,0,-31,-5,-9,3,-3],
  smite:  [3,1,7,-6,0,0, 9,-22,14,-24, 10,-3,-3,1],
  ground: [4,5,8,-6,0,0, 10,-14,15,-10, 10,6,-4,4],
  lodged: [2,4,7,-6,0,0, 8,-12,13,-9, 9,6,-2,4],
  clang:  [-3,0,4,-7,2,0, 2,-15,7,-13, 8,-2,-3,0],
  buckle: [-3,7,5,-7,0,0, 2,-10,7,-9, 8,3,-4,5],
  empty:  [-4,15,6,-7,0,0, 2,-6,7,-4, 9,1,-5,8],
  shell:  [-5,23,7,-7,0,0, 2,-4,7,-3, 9,1,-5,12]
};

const CUIRASS = [
  '....123321....','..123444321...','.2345G443332..',
  '2443B2G3334321','132BG2G3334321','.23G31G322332.',
  '..2B21B321232.','..1321B32232..','...233G3332...',
  '...B23A32B1...','..1232223321..','.12J2222J321..'
];
const SALLET = [
  '....GAB.....','...21321....','..1234432...',
  '.123455432..','12334444431.','1222G3333321',
  '.100B0000221','.20.B...G21.','..21G00231..',
  '..23322321..','...123321...','....1221....'
];
const PLAQUE = [
  '....GA....','..B2332B..','.B344443B.','124G223421',
  '1232GG2321','1222A32221','122G223221','122G33G221',
  '1222G32221','1232222321','.23233232.','..233332..',
  '...B32B...','....21....'
];

function armour(key) {
  const m=model('armour',[19,46]);
  const [lean,sink,fx,bx,fl,bl,ex,ey,hx,hy,tx,ty,sx,sy]=HARNESS[key];
  const hip=P(lean,-14+sink*0.48);
  const chest=P(lean,-23+sink*0.91);
  const helm=P(lean*1.45+1,-32+sink);
  const shield=P(-6+sx+lean*0.3,-18+sy), hand=P(hx,hy);
  function leg(near) {
    const a=plus(hip,near?3:-3,0), lift=near?fl:bl, toe=near?fx:bx;
    const knee=P(toe+(near?1:-1)+sink*(near?0.17:-0.12),-8-lift*0.56);
    const ankle=P(toe,-3-lift);
    rod(m,near?'nearCuisse':'farCuisse','iron',a,knee,3.7,2.35,
      near?['i0','i2','i4']:['i0','i1','i3']);
    rod(m,near?'nearGreave':'farGreave','iron',knee,ankle,2.6,1.8,
      near?['i0','i2','m3']:['i0','i1','i3'],d=>{
        d.tile('i',-2,-2,near?['.B32','23443','12321']:['.B21','12332','01210']);
      });
    tile(m,near?'nearToe':'farToe','iron',ankle,'i',-3,-1,
      near?['.1232....','123432B..','123334432','012222221']:
           ['.0121....','0123211..','012222321','001111110']);
  }
  leg(false);
  piece(m,'dalmatic','shroud',hip,d=>{
    d.poly('r0',[-5,-5],[4,-4],[5,2],[4,8],[1,6],[-2,9],[-6,6],[-5,2]);
    d.poly('r2',[-4,-3],[-1,-2],[-2,5],[-5,6]);
    d.line('g3',[-5,4],[-2,6]); d.line('r3',[1,-3],[2,4]);
  });
  leg(true);
  tile(m,'cuirass','iron',chest,'i',-7,-6,CUIRASS);
  tile(m,'sallet','iron',helm,'i',-5,-7,SALLET,d=>{
    d.line('r2',[-2,-6],[-5,-9]); d.line('r4',[-4,-9],[-7,-9]);
    d.dot('g4',-1,-6);
  });
  const elbow=P(ex,ey);
  rod(m,'upperCannon','iron',plus(chest,3,-2),elbow,3.8,2.3,['i0','i2','i4']);
  rod(m,'lowerCannon','iron',elbow,hand,3.0,1.9,['i0','i3','m4'],d=>{
    d.tile('g',-2,-2,['.232','34G3','.121']);
  });
  tile(m,'spaulder','iron',plus(chest,4,-3),'i',-4,-4,[
    '..2332..','.345543.','23444432','B322333B',
    '.1222321','..1B3B1.'
  ]);
  tile(m,'plaque','brass',shield,'i',-5,-7,PLAQUE);
  piece(m,'censer','brass',hand,d=>{
    const tip=[tx,ty];
    d.line('n1',mix(ZERO,tip,-0.34),tip);
    d.line('g3',[1,0],plus(tip,1,0)); d.dot('a4',...mix(ZERO,tip,-0.32));
    d.tile('g',tx-3,ty-4,[
      '...G...','..343..','.B434B.','232B232',
      '13.3.31','.23232.','..1B1..','...2...'
    ]);
    d.tile('i',-2,-2,['.G32','34432','12221']);
  });
  pin(m,'eye',plus(helm,3,-1)); pin(m,'hand',hand); pin(m,'tip',plus(hand,tx,ty));
  pin(m,'guard',shield); pin(m,'breast',chest);
  return m;
}

// Font Widow. Profiles are about the upper abdomen rather than the centre
// of the bounding rectangle. In the suspension poses all eight tarsi fold
// away from the thread pin. The simulation attaches there, at (0,-15)
// on the initial pose, not at the top edge of the sprite's transparency.
const WIDOW = {
  silk:    [0,-11,0.03,0.68,7,-1,0],
  listen:  [0,-11,0.16,0.75,6,-1,1],
  pluck:   [1,-12,0.45,0.84,7,-2,1],
  lower:   [0,-13,0.07,0.82,4,-1,2],
  unfold:  [0,-13,0.22,0.99,2,0,2],
  feet:    [1,-7,0.31,1.02,0,1,1],
  lurk:    [0,-10,0.00,0.94,0,0,0],
  breathe: [0,-11,0.03,0.94,0,-1,1],
  runA:    [1,-10,0.00,0.96,0,0,1],
  runB:    [2,-11,0.25,0.96,0,-1,2],
  runC:    [1,-10,0.50,0.96,0,0,1],
  runD:    [0,-11,0.75,0.96,0,-1,0],
  cock:    [-2,-9,0.45,0.86,1,-3,2],
  rear:    [-2,-12,0.57,0.89,1,-4,3],
  seize:   [3,-10,0.81,0.98,0,1,4],
  bite:    [4,-8,0.91,0.96,0,2,1],
  recoil:  [-3,-10,0.33,0.85,2,-1,3],
  crimp:   [-1,-7,0.08,0.71,3,2,2],
  husk:    [-2,-4,0.46,0.61,6,2,1]
};

const ABDOMEN = [
  '.....011110......','...0123322210....','..123444332221...',
  '.12343344322221..','12332T2234323321.','1232T322T33323321',
  '232T22122T2322321','2332T202T22223221','12322T2T22233221.',
  '.12332T22333221..','..122333332211...','...012222211.....',
  '.....00110.......'
];

function spider(key) {
  const m=model('spider',[35,36]);
  const [cx,cy,phase,spread,fold,nod,open]=WIDOW[key];
  const abdomen=P(cx-6,cy-2);
  const eyes=P(cx+7,cy+nod-1);
  // front -> back toes, individual knee heights and attachment stations.
  const legs=[[28,20,5,4],[15,10,13,2],[-15,-12,17,-1],[-30,-24,8,-4]];
  function leg(i,far) {
    const [extent,bend,lift,station]=legs[i];
    const sgn=Math.sign(extent);
    const a=P(cx+station+(far?1:0),cy+(far?-2:1));
    const ang=(phase+(i%2)*0.5+(far?0.5:0))*2*Math.PI;
    const step=/^run/.test(key)?4.2:1.2;
    const sweep=Math.cos(ang)*step;
    const knee=P(cx+bend*spread+(far?2:-1),cy-lift*(far?0.71:0.81)-fold*0.35);
    const foot=P(cx+extent*spread+sweep-fold*0.6*sgn+(far?2:0),
      -Math.max(0,Math.sin(ang))*step-fold*(1+i*0.18)-(far?2:0)-1);
    const shin=mix(knee,foot,0.58);
    shin[0]+=sgn*(2+fold*0.37);
    const k=sub(knee,a),b=sub(shin,a),t=sub(foot,a);
    piece(m,(far?'farLeg':'nearLeg')+i,'chitin',a,d=>{
      bevel(d,ZERO,k,far?1.45:2.15,1.25,'l0',far?'l1':'p2',far?'l2':'p4');
      bevel(d,k,b,1.7,1.05,'l0',far?'l2':'l3',far?'l3':'t3');
      d.line(far?'l1':'l2',b,t);
      d.line(far?'l3':'p4',plus(b,0,-1),mix(b,t,0.44));
      d.dot(far?'l3':'p5',...k);
      d.dot('l0',t[0]-sgn,t[1]+1);
    });
  }
  for(let i=3;i>=0;i--) leg(i,true);
  tile(m,'abdomen','chitin',abdomen,'p',-9,-7,ABDOMEN);
  piece(m,'thorax','chitin',P(cx+1,cy),d=>{
    d.poly('l0',[-5,-4],[-1,-6],[4,-5],[7,-1],[5,4],[0,5],[-5,3]);
    for(let i=0;i<3;i++) {
      d.line('l2',[-3+i*2,-3],[i*2,2]); d.line('t3',[-3+i*2,-4],[-1+i*2,-2]);
    }
  });
  for(let i=3;i>=0;i--) leg(i,false);
  tile(m,'frontMask','chitin',eyes,'l',-4,-4,[
    '..122210..','.12343221.','1222223321','12U2U20U21',
    '.20U20U031','.21222221.','..10..01..'
  ],d=>{
    d.dot('u5',3,0); d.dot('u5',1,1);
  });
  for(let i=0;i<2;i++){
    const at=plus(eyes,i===0?0:4,2);
    piece(m,i===0?'farFang':'nearFang','chitin',at,d=>{
      const k=[3+open,i===0?1:3],t=[1+open*0.5,5+open*0.39];
      bevel(d,ZERO,k,1.7,1.5,'l0','p2',i?'p4':'p3');
      d.line('v3',k,t); d.dot(i?'v5':'v3',...t);
    });
  }
  pin(m,'silk',P(cx,cy-4)); pin(m,'thread',m.pins.silk);
  pin(m,'eye',plus(eyes,3,0)); pin(m,'tip',plus(eyes,6+open,7));
  pin(m,'breast',abdomen); pin(m,'hand',m.pins.tip);
  return m;
}

// Wax Witness. Five flames once occupied the chaplet. Only three survive.
// The wick in the raised palm leads the anticipation; the rigid death mask
// follows one drawing later. The hem unrolls into a pool, not a kneeling
// humanoid. Never paint an opaque ellipse behind the chaplet's apertures.
const WITNESS = {
  lit:     [0,0,0, 1,6,-18,0,0],
  breathe: [1,-1,1,-1,7,-20,1,1],
  waftA:   [0,-2,3,-2,6,-21,2,2],
  waftB:   [1,-1,5, 0,8,-18,1,1],
  waftC:   [2,0,4, 2,8,-17,0,0],
  stoop:   [-1,2,1,2,4,-15,1,-1],
  veil:    [-2,1,0,0,1,-23,2,-1],
  votive:  [-2,-1,1,-2,4,-28,3,0],
  cast:    [2,-2,4,-1,13,-22,4,2],
  touch:   [3,0,6,2,15,-17,3,2],
  ebb:     [1,2,4,1,9,-14,1,0],
  torn:    [-3,0,1,0,1,-13,0,-2],
  drip:    [-2,7,1,2,4,-8,-1,-1],
  melt:    [-1,14,2,2,6,-5,-2,0],
  puddle:  [-2,21,4,3,8,-2,-3,0]
};

function flame(d,x,y,n,lean) {
  if(n<0) {
    d.line('k2',[x,y],[x+lean,y-2]);
    if(n===-1)d.dot('h2',x+lean,y-4);
    return;
  }
  d.poly('f1',[x-2,y],[x-1,y-3],[x+lean,y-4-n],
    [x+lean+1,y-3],[x+2,y-1],[x+1,y+1]);
  d.line('f3',[x,y],[x+lean,y-3-n*0.45]);
  d.dot('f5',x,y-1);
}

function apparition(key) {
  const m=model('apparition',[17,37]);
  const [lean,melt,wake,drip,hx,hy,fire,tilt]=WITNESS[key];
  const collar=P(lean,-19+melt*0.86), head=P(lean+tilt,-24+melt);
  const hem=P(lean-wake*0.4,-4+Math.max(0,melt)*0.1);
  const hand=P(hx,hy);
  piece(m,'chaplet','brass',plus(head,-1,-1),d=>{
    const arch=[[-7,4],[-8,0],[-7,-5],[-4,-8],[0,-9],[4,-8],[7,-4],[7,1],[5,5]];
    for(let j=1;j<arch.length;j++) {
      d.line('g2',arch[j-1],arch[j]);
      if(j<5)d.dot('a4',...arch[j]);
    }
    for(const [x,y,f] of [[-7,-3,0],[-2,-9,1],[6,-5,0]]) {
      d.bar('x3',x,y-1,2,3);
      flame(d,x,y-1,Math.min(fire,f),tilt>0?-1:0);
    }
  });
  piece(m,'cope','shroud',collar,d=>{
    const end=sub(hem,collar);
    d.poly('r0',[-4,-3],[4,-2],[5,4],plus(end,6,-1),plus(end,2,1),
      plus(end,-1,0),plus(end,-8,1),[-7,8]);
    d.poly('r2',[-3,-2],[1,-1],[-2,6],plus(end,-5,-2),plus(end,-6,0),[-6,6]);
    d.line('r3',[-4,0],plus(end,-6,-3)); d.dot('g3',end[0]-5,end[1]-2);
  });
  piece(m,'waxSkirt','wax',hem,d=>{
    const top=sub(collar,hem);
    const wide=4+Math.max(0,melt)*0.32;
    d.poly('x1',plus(top,-2,2),plus(top,4,1),[wide,0],[wide+3,1],
      [wide+1,2],[1,1],[-2,3],[-wide,2],[-wide+1,0]);
    for(let i=0;i<4;i++) {
      const x=-wide+2+i*wide*0.49, end=i%2?2:0;
      const start=plus(top,-1+i,3);
      const bend=[x+drip*0.36,top[1]*0.24];
      d.line('x3',start,bend); d.line('x4',bend,[x,end]);
      d.dot('x5',x,end);
    }
  });
  tile(m,'scapular','shroud',collar,'r',-5,-4,[
    '..GGGBB...','.2344321..','234G43321.',
    '.2GAG3221.','..2G3221..','..23221...',
    '...2B21...','...1B21...','....B1....'
  ]);
  tile(m,'mask','wax',head,'x',-4,-5,[
    '..12221..','.2344432.','123455432',
    '123433343','.23100132','.23043213',
    '..3423432','..231203.','...2323..','....23...'
  ],d=>{
    d.line('x4',[1,3],[1,5+Math.max(0,drip)]);
    d.dot('x5',1,5+Math.max(0,drip));
  });
  const sleeve=plus(collar,2,0);
  const elbow=mix(sleeve,hand,0.56); elbow[1]+=3;
  rod(m,'sleeve','shroud',sleeve,elbow,2.9,2.1,['r0','r2','r4']);
  rod(m,'wickArm','wax',elbow,hand,1.8,1.0,['x1','x3','x4']);
  piece(m,'votiveHand','wax',hand,d=>{
    d.tile('x',-2,-2,['3..4.4','34.444','.3443.','..231.']);
    flame(d,1,-2,fire,fire>=2?1:-1);
  });
  pin(m,'eye',plus(head,2,-1)); pin(m,'breast',collar);
  pin(m,'hand',hand); pin(m,'tip',plus(hand,2,-4));
  return m;
}

const order = ['tollkeeper','gargoyle','armour','knight','apparition','spider'];
const builders = {tollkeeper,gargoyle,knight,armour,spider,apparition};

/*
 * Exposure book. "!" latches the last drawing. Numbers after ':' are
 * weights for a timed combat clip, otherwise they are ticks. Compute
 * cumulative boundaries, so wind-up + active + recovery do not acquire
 * rounding drift and attack cues stay in the attack's own interval.
 */
const SHEETS = {
  tollkeeper:{
    idle:'rest:19 listen:7 rest:11', walk:'passA:7 passB:6 passC:7 passD:6',
    tell:'!listen:2 reckon:4 draw:3', attack:'!thrust:2 cut:1',
    recover:'!cut:2 spent:6 listen:3', hurt:'!rattle:3 spent:2',
    death:'!rattle:3 spent:3 kneel:4 heap:9',
    brace:'parry:16 listen:3 parry:11', kneel:'kneel:19', rise:'!kneel:7 spent:5 rest:4',
    hang:'hang:12 creak:8 hang:9', drop:'!creak:4 listen:5 spent:4'
  },
  gargoyle:{
    idle:'sill:19 peer:7', walk:'summit:7 level:5 beat:5 gather:6',
    tell:'!peer:2 cock:3 aim:4', attack:'!aim:1 plunge:5 rake:3',
    recover:'!brake:4 level:4 gather:2 sill:2', hurt:'!chip:3 brake:2',
    death:'!chip:5 stone:6 ruin:11',
    perch:'sill:21 peer:5 sill:8', launch:'!cock:6 unseal:4 summit:4',
    glide:'level:11 gather:5 summit:6', dive:'!aim:3 plunge:10 rake:6',
    rise:'!brake:6 summit:6 level:4'
  },
  knight:{
    idle:'vigil:16 ripple:12 vigil:8', walk:'driftA:7 driftB:7 driftC:7 ripple:7',
    tell:'!vigil:2 veil:4 vow:4', attack:'!reach:5 trail:4',
    recover:'!trail:2 ebb:6 veil:2 vigil:2', hurt:'!pierced:3 ebb:2',
    death:'!pierced:4 rise:4 unravel:6 silt:9',
    rise:'!unravel:5 rise:6 ripple:4', withdraw:'ebb:8 veil:4 driftC:6',
    brace:'veil:9 vigil:7'
  },
  armour:{
    idle:'effigy:25 seat:12 effigy:9', walk:'marchA:9 marchB:7 marchC:9 marchD:7',
    tell:'!lock:4 lift:5 lifted:5', attack:'!smite:4 ground:5',
    recover:'!lodged:6 seat:4 wake:2', hurt:'!clang:4 seat:3',
    death:'!clang:5 buckle:5 empty:7 shell:12',
    brace:'lock:24 seat:4 lock:11', effigy:'effigy:60',
    rise:'!effigy:6 wake:6 lock:6'
  },
  spider:{
    idle:'lurk:16 breathe:7 lurk:6', walk:'runA:4 runB:4 runC:4 runD:4',
    tell:'!breathe:2 cock:4 rear:4', attack:'!seize:4 bite:6',
    recover:'!feet:2 crimp:3 lurk:3', hurt:'!recoil:4 feet:3',
    death:'!recoil:3 crimp:6 husk:12',
    thread:'silk:16 listen:5 silk:9', tremor:'pluck:4 silk:3 listen:3',
    drop:'!lower:6 unfold:8', land:'!feet:5 crimp:6 lurk:4',
    rise:'!crimp:5 lower:4 silk:9'
  },
  apparition:{
    idle:'lit:15 breathe:9 lit:8', walk:'waftA:9 waftB:8 waftC:9 breathe:7',
    tell:'!stoop:2 veil:3 votive:4', attack:'!cast:5 touch:5',
    recover:'!ebb:4 stoop:4 lit:2', hurt:'!torn:4 ebb:2',
    death:'!torn:4 drip:6 melt:7 puddle:11',
    rise:'!melt:6 drip:5 breathe:5', fade:'!stoop:5 drip:6 melt:7'
  }
};

function readExposures(str) {
  const loop=!str.startsWith('!');
  const seq=(loop?str:str.slice(1)).split(' ').map(word=>{
    const [drawing,ticks]=word.split(':');
    return {drawing,ticks:Number(ticks)||1};
  });
  return {loop,seq};
}

function registration(m,pivot) {
  const sockets=Object.create(null);
  for(const [name,[x,y]] of Object.entries(m.pins)) {
    sockets[name]={x:pivot.x+round(x),y:pivot.y+round(y)};
  }
  sockets.soles={...pivot};
  return sockets;
}

function renderPiece(part,p,pivot,ink) {
  const [x,y]=part.at;
  part.draw(paper(p,pivot.x+x,pivot.y+y,ink));
}

function engraving(loom,kind,key,variant,ink,priority) {
  const id=`${ROOT}${kind}/${variant}/drawing/${key}`;
  if(loom.recipes.has(id))return id;
  const m=builders[kind](key);
  const {w,h}=ACTORS[kind].cel;
  const pivot={x:m.pivot[0],y:m.pivot[1]};
  defineCel(loom,id,{
    w,h,pivot,priority,
    sockets:registration(m,pivot),
    paint(p) { for(const part of m.pieces) renderPiece(part,p,pivot,ink); }
  });
  // Loom deliberately preserves the identity of a recipe's frozen socket
  // book in its AtlasFrame. A weak key allows independent atlas instances
  // (different palettes, reboots) without any globally retained canvases.
  books.set(loom.recipes.get(id).sockets,{loom,m,pivot,ink,id,detached:null});
  return id;
}

export function registerFoes(loom) {
  for(const [index,kind] of order.entries()) {
    const tune=ACTORS[kind];
    for(let variant=0;variant<2;variant++) {
      const ink=pigments(kind,variant);
      const priority=[14,23,31,35,39,40][index]+variant*30;
      for(const [state,text] of Object.entries(SHEETS[kind])) {
        const {seq,loop}=readExposures(text);
        const total=seq.reduce((n,f)=>n+f.ticks,0);
        const duration=state==='tell'?tune.tell:state==='attack'?tune.active:
          state==='recover'?tune.recover:total;
        let weight=0,last=0;
        const frames=seq.map(({drawing,ticks})=>{
          const id=engraving(loom,kind,drawing,variant,ink,priority);
          weight+=ticks;
          const end=round(weight*duration/total);
          const frame=[id,end-last]; last=end;
          return frame;
        });
        defineClip(loom,`${ROOT}${kind}/${variant}/${state}`,{frames,loop});
      }
    }
  }
}

const common = new Map(Object.entries({
  patrol:'walk', approach:'walk', advance:'walk', chase:'walk', march:'walk',
  wait:'idle', rest:'idle', vigil:'idle', hover:'walk',
  wake:'rise', waking:'rise', rising:'rise', windup:'tell', telegraph:'tell',
  anticipate:'tell', lunge:'attack', active:'attack', strike:'attack', swing:'attack',
  recovery:'recover', cooldown:'recover', deflect:'brace', guard:'brace',
  stagger:'hurt', recoil:'hurt', hit:'hurt', dying:'death', dead:'death'
}));

const names = {
  tollkeeper:{
    wait:'idle', liftCoin:'tell', countKnuckles:'tell', inclineSkull:'tell',
    unfoldSpine:'rise', rakeGrate:'tell', loosenHeel:'hang', uncurlFingers:'hang',
    falling:'drop', landing:'recover', parry:'brace'
  },
  gargoyle:{
    fly:'walk', flight:'walk', orbit:'walk', cruise:'glide', takeoff:'launch',
    pullout:'rise', foldPinions:'tell', uncoverEye:'launch', perchWait:'perch'
  },
  knight:{
    probe:'attack', retreat:'withdraw', raiseVisor:'tell', unfurlPennon:'tell',
    phaseIn:'rise', drift:'walk'
  },
  armour:{
    process:'walk', braced:'brace', unseatHelm:'rise', shiftSabatons:'brace',
    hammer:'attack', slam:'attack'
  },
  spider:{
    hang:'thread', ceiling:'thread', pluckThread:'tremor', descent:'drop',
    descend:'drop', landing:'land', landingRecover:'land', scuttle:'walk',
    bite:'attack', climb:'rise'
  },
  apparition:{
    appear:'rise', drift:'walk', phaseOut:'fade', fadeTell:'tell', touch:'attack'
  }
};

const own=(obj,key)=>Object.prototype.hasOwnProperty.call(obj,key);

export function foeClip(kind,state='idle',variant=0) {
  if(!own(SHEETS,kind))throw new RangeError(`Not a lesser order: ${kind}`);
  const s=typeof state==='string'?state:state?.pose??state?.state??'idle';
  const alias=own(names[kind],s)?names[kind][s]:common.get(s);
  const key=own(SHEETS[kind],s)?s:alias&&own(SHEETS[kind],alias)?alias:'idle';
  return `${ROOT}${kind}/${(Number(variant)>>>0)&1}/${key}`;
}

/*
 * Find the bounding box of ONE drawing program without a canvas readback.
 * The extra texel covers inclusive endpoints of stepped lines. Bounds
 * are in piece-local space; intersect with the original engraving so a
 * broken wing tip cannot materialize beyond the original sheet edge.
 */
function extent(part,ink) {
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  function add(x,y) {
    x0=Math.min(x,x0); y0=Math.min(y,y0);
    x1=Math.max(x,x1); y1=Math.max(y,y1);
  }
  const ruler={
    pixel:add,
    line(a,b,c,d){add(a,b);add(c,d);},
    poly(pts){for(const [x,y] of pts)add(x,y);},
    rect(x,y,w,h){add(x,y);add(x+w,y+h);},
    ellipse(x,y,rx,ry){add(x-rx,y-ry);add(x+rx,y+ry);},
    rows(x,y,rows){
      add(x,y);
      add(x+rows.reduce((v,row)=>Math.max(v,row.length),0),y+rows.length);
    }
  };
  part.draw(paper(ruler,0,0,ink));
  return [Math.floor(x0)-1,Math.floor(y0)-1,Math.ceil(x1)+2,Math.ceil(y1)+2];
}

const fall = {
  bone:      [0.148,0.39,69,0.029],
  iron:      [0.193,0.25,78,0.021],
  brass:     [0.176,0.33,75,0.026],
  slate:     [0.186,0.24,62,0.024],
  shroud:    [0.040,0.09,51,0.012],
  ectoplasm: [-0.012,0,39,0.009],
  chitin:    [0.128,0.25,65,0.038],
  wax:       [0.102,0.08,58,0.014]
};

function cutSheet(book) {
  const {m,loom,id,ink,pivot}=book;
  const {w,h}=ACTORS[m.kind].cel;
  const pieces=[];
  for(const [index,part] of m.pieces.entries()) {
    const [x,y]=part.at,ax=pivot.x+x,ay=pivot.y+y;
    let [left,top,right,bottom]=extent(part,ink);
    left=Math.max(left,-ax); top=Math.max(top,-ay);
    right=Math.min(right,w-ax); bottom=Math.min(bottom,h-ay);
    if(right<=left||bottom<=top)continue;
    const cel=`${id}/loose/${part.id}`;
    defineCel(loom,cel,{
      w:right-left,h:bottom-top,pivot:{x:-left,y:-top},priority:90,
      paint(p){part.draw(paper(p,-left,-top,ink));}
    });
    const [gravity,bounce,life,spin]=fall[part.material];
    // Split left and right around the breast. Taller detached parts fly a
    // little higher; armour lands hard, a knight's hem unthreads upwards.
    const side=x===0?(index%2?1:-1):Math.sign(x);
    const heavy=part.material==='iron'||part.material==='slate';
    pieces.push({
      cel,id:part.id,x,y,material:part.material,turn:0,
      vx:side*(0.37+(index*7%9)*0.13+Math.min(0.54,Math.abs(x)*0.025)),
      vy:-(heavy?0.78:1.02)-Math.min(1.55,-Math.min(0,y)*0.049)-(index%3)*0.15,
      spin:side*spin*(0.72+(index%4)*0.22),
      gravity,bounce,life:life+(index%5)*2,delay:0
    });
  }
  return pieces;
}

export function foeFragments(kind,frame) {
  const book=frame&&books.get(frame.sockets);
  if(!book||book.m.kind!==kind)throw new TypeError(`Expected an engraved ${kind} frame`);
  if(!book.detached)book.detached=cutSheet(book);
  // The particle pool may take ownership and mutate velocities.
  return book.detached.map(part=>({...part}));
}