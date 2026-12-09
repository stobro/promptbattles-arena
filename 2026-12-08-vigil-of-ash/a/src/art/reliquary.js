import { cosTurn, sinTurn } from '../core/math.js';
import { KEEP_ROOMS } from '../data/keep.js';
import { DEEP_ROOMS } from '../data/underkeep.js';
import { defineCel, defineClip } from './loom.js';

/*
 * The ironmonger's inventory.
 *
 * Angles passed to linkCel and projectileCel are clockwise TURNS; zero is
 * east. Link and missile pins are centres. 'tail' and 'tip' on missile
 * frames are in cel coordinates, just like 'hand' on the hunter.
 *
 * Mechanisms stamp at the origin of their OWN matrix. A chandelier stamps
 * at the ceiling pivot, not at its floor. A tread stamps at the midpoint
 * of its walkable face. Neither draws its own pendulum/shuttle motion.
 * Pass the survey machine (preferred), its id, its kind, or its art.kind
 * to mechanismClip. Clip time is state-local. Do not restart a flame clip
 * merely because the parent matrix changed.
 *
 * Pickups and breakables stamp at their sole. Pickup float is only a few
 * pixels of cloth/glass motion above that pin, not a physics trajectory.
 */

const ROOT = 'reliquary/';
const ramp = name => Array.from({length:6}, (_,i) => `${name}:${i}`);
const lead=ramp('lead'), iron=ramp('iron'), silver=ramp('silver');
const brass=ramp('brass'), gold=ramp('gold'), stone=ramp('stone');
const marble=ramp('marble'), slate=ramp('slate'), wax=ramp('wax');
const ember=ramp('ember'), ruby=ramp('ruby'), violet=ramp('amethyst');
const ghost=ramp('ghost'), bone=ramp('bone'), ivory=ramp('ivory');
const wine=ramp('burgundy'), leather=ramp('leather'), blue=ramp('cobalt');
const water=ramp('water'), teal=ramp('teal');
const {round,floor,ceil,max,min,abs} = Math;
const mod=(a,n)=>(a%n+n)%n;
const pt=(x,y)=>({x,y});

function bench(p, ox, oy) {
  return {
    at(x,y){return bench(p,ox+x,oy+y);},
    dot(k,x,y){p.pixel(ox+x,oy+y,k);},
    bar(k,x,y,w,h){p.rect(ox+x,oy+y,w,h,k);},
    line(k,x,y,u,v){p.line(ox+x,oy+y,ox+u,oy+v,k);},
    path(k,pts){
      for(let j=1;j<pts.length;j++) this.line(k,...pts[j-1],...pts[j]);
    },
    poly(k,...pts){p.poly(pts.map(([x,y])=>[ox+x,oy+y]),k);},
    oval(k,x,y,a,b){p.ellipse(ox+x,oy+y,a,b,k);},
    rows(x,y,rows,ink){p.rows(ox+x,oy+y,rows,ink);},
    erase(x,y,w=1,h=1){p.erase(ox+x,oy+y,w,h);}
  };
}

function plate(l,id,w,h,px,py,priority,sockets,draw) {
  const pins={};
  for(const [k,[x,y]] of Object.entries(sockets)) pins[k]=pt(px+x,py+y);
  defineCel(l,id,{
    w,h,pivot:pt(px,py),sockets:pins,priority,
    paint(p){draw(bench(p,px,py));}
  });
  return id;
}

function timings(l,base,cels,holds,loop=true) {
  defineClip(l,base,{frames:cels.map((cel,i)=>[cel,holds[i]]),loop});
}

function rivet(d,x,y,r=brass) {
  d.bar(r[0],x-1,y,3,2);
  d.dot(r[3],x-1,y); d.dot(r[5],x,y); d.dot(r[1],x+1,y+1);
}

function chainEye(d,x,y,r,edge=false) {
  if(edge) {
    d.rows(x-1,y-3,['.2.','132','142','.32','.21','.1.'],r);
  } else {
    d.rows(x-2,y-3,['.232.','24.32','3...2','2...1','.313.','..2..'],r);
  }
}

// A turning engraver. Rotate the tools, not a 7x3 raster image: a long
// straight diagonal retains both its tip pixel and its single-pixel hole.
function chisel(d,turn) {
  const c=cosTurn(turn),s=sinTurn(turn);
  const xy=(x,y)=>[x*c-y*s,x*s+y*c];
  return {
    xy,
    poly(k,...v){d.poly(k,...v.map(([x,y])=>xy(x,y)));},
    line(k,x,y,a,b){d.line(k,...xy(x,y),...xy(a,b));},
    path(k,pts){d.path(k,pts.map(([x,y])=>xy(x,y)));},
    dot(k,x,y){d.dot(k,...xy(x,y));}
  };
}

const LINK_ANGLES=16, MISSILE_ANGLES=32;
function bearing(t,n){return mod(round((Number.isFinite(t)?t:0)*n),n);}
function tensionBand(t){
  if(typeof t==='string')return t==='taut'?2:t==='slack'?0:1;
  return t>=.71?2:t>=.27?1:0;
}

export function linkCel(angle=0,tension=1) {
  return `${ROOT}link/${tensionBand(tension)}/${bearing(angle,LINK_ANGLES)}`;
}

function cutLink(d,index,band) {
  const g=chisel(d,index/LINK_ANGLES);
  const a=[2.9,3.2,3.55][band],b=[1.65,1.34,1.05][band];
  const path=[[-a,0],[-a+1,-b],[a-1,-b],[a,0],[a-1,b],[-a+1,b],[-a,0]];
  // Shadow underneath, highlight just along the face that catches moon.
  const cast=path.map(([x,y])=>g.xy(x,y));
  d.path(iron[0],cast.map(([x,y])=>[x,y+1]));
  d.path(silver[2],cast);
  for(let i=1;i<cast.length;i++){
    const [x,y]=cast[i-1],[u,v]=cast[i];
    const mid=(y+v)*.5+.34*(x+u)*.5;
    if(mid<-.34)d.line(silver[4],x,y,u,v);
  }
  g.dot(brass[3],a-1,b);
  g.dot(band===2?silver[5]:silver[3],-a+1,-b);
}

function blade(d,t) {
  const g=chisel(d,t);
  // A lancet cut from a keeper's measure. Its ridge is offset from
  // centre, exposing a wide steel facet below a hairline ivory facet.
  g.poly(lead[0],[-10,-1],[-8,-2],[-3,-1],[-2,-3],[1,-3],[1,-2],
    [7,-2],[13,0],[6,3],[0,3],[-2,2],[-3,3],[-3,1],[-8,2],[-10,1]);
  g.poly(silver[2],[-1,-1],[6,-1],[12,0],[5,2],[-1,2]);
  g.line(silver[5],0,-1,11,0);
  g.line(silver[3],1,1,6,1);
  g.dot(blue[3],2,1); g.dot(silver[5],12,0);
  g.line(brass[4],-2,-2,-2,2);
  g.line(leather[3],-8,0,-3,0);
  g.dot(gold[3],-7,-1);g.dot(gold[3],-5,0);
  g.line(silver[3],-10,0,-9,-1);
}

function axe(d,t) {
  const g=chisel(d,t);
  // The bellwright's counter-axe. Convex cutting edge, two sharp heels,
  // and a crescent of empty space between the lower heel and the haft.
  g.poly(leather[0],[-2,-9],[1,-10],[2,-4],[1,9],[3,12],[0,14],
    [-3,12],[-2,8],[-2,-2]);
  g.line(leather[3],-1,-6,-1,10);g.line(brass[2],0,-4,0,9);
  for(const y of [3,5,7,9])g.line(wine[3],-2,y+1,1,y);
  g.line(gold[4],-2,12,1,11);
  g.poly(iron[0],[-7,-9],[-4,-11],[-1,-9],[2,-9],[5,-11],[5,-14],
    [9,-12],[12,-7],[13,-3],[12,1],[9,5],[7,6],[7,3],[5,1],[2,-1],
    [0,-4],[-3,-5],[-6,-4],[-8,-5],[-4,-7]);
  g.poly(silver[2],[-6,-9],[-4,-10],[0,-8],[3,-8],[6,-11],[6,-12],
    [9,-10],[11,-6],[12,-3],[11,1],[8,4],[8,2],[4,-1],[1,-4],[-3,-6],[-6,-5],[-3,-8]);
  g.poly(silver[4],[6,-12],[9,-10],[11,-6],[12,-3],[11,1],[8,4],
    [10,0],[10,-4],[8,-8]);
  g.path(silver[5],[[7,-12],[10,-8],[12,-3],[11,0]]);
  g.path(blue[1],[[4,-6],[6,-8],[9,-6],[9,-3],[6,-2]]);
  g.path(silver[3],[[5,-6],[7,-7],[8,-5]]);
  g.line(brass[3],-3,-8,2,-7);g.line(brass[4],-3,-6,1,-5);
  g.dot(gold[5],0,-7);g.dot(ruby[3],1,-6);
}

function hook(d,t) {
  const g=chisel(d,t);
  g.poly(iron[0],[-6,-2],[-4,-3],[-2,-2],[2,-2],[5,-5],[6,-8],
    [8,-6],[8,-3],[6,0],[3,2],[-2,2],[-5,3],[-7,1]);
  g.poly(silver[2],[-5,-1],[0,-1],[4,-2],[7,-6],[7,-3],[5,0],
    [2,1],[-4,2]);
  g.path(silver[5],[[0,-1],[4,-2],[6,-5],[6,-7]]);
  g.line(brass[4],-2,-2,-2,2);
  g.dot(iron[0],-5,0);g.dot(silver[4],-5,-2);
}

// The field relic is a portable, shuttered monstrance. The cut-out in its
// handle is also present on the rotating missile and on the inventory cel.
function monstrance(g,lit) {
  g.poly(brass[0],[-2,-10],[1,-10],[2,-7],[5,-7],[4,-4],[7,-1],
    [5,2],[3,2],[2,5],[1,6],[2,9],[4,10],[3,12],[-4,12],
    [-4,10],[-1,9],[-1,5],[-4,3],[-7,1],[-7,-1],[-4,-4],[-5,-7],[-2,-6]);
  g.poly(gold[3],[0,-9],[2,-5],[4,-6],[3,-3],[6,0],[3,1],[1,5],
    [-1,4],[-2,2],[-6,0],[-3,-2],[-3,-5],[-1,-5]);
  g.poly(violet[0],[0,-5],[3,-2],[3,1],[0,4],[-3,1],[-3,-2]);
  g.poly(lit?ghost[4]:blue[3],[0,-4],[2,-2],[1,1],[0,3],[-2,0],[-2,-2]);
  g.dot(ivory[5],0,-2);g.dot(lit?ghost[5]:silver[4],1,-1);
  g.path(gold[4],[[-5,0],[-3,-1],[-2,-4],[0,-6]]);
  g.line(gold[4],0,5,0,9);g.line(gold[3],-3,10,2,10);
}
const projectileKinds=new Set(['blade','axe','relic','hook','fallingPane','shock']);
function missileKind(kind){
  if(kind==='chainTip'||kind==='titheline')return 'hook';
  if(!projectileKinds.has(kind))throw new RangeError(`No missile engraving for ${kind}`);
  return kind;
}
export function projectileCel(kind,angle=0){
  return `${ROOT}flight/${missileKind(kind)}/${bearing(angle,MISSILE_ANGLES)}`;
}

function glassDart(d,t){
  const g=chisel(d,t);
  g.poly(lead[0],[-8,-4],[-2,-5],[8,-1],[11,1],[3,3],[-3,2],[-6,4]);
  g.poly(ruby[3],[-7,-3],[-2,-4],[8,0],[2,2],[-2,1],[-5,3]);
  g.poly(violet[4],[-6,-3],[-2,-4],[4,-1],[-2,-1]);
  g.line(ruby[5],-3,-4,6,-1);g.dot(ivory[5],8,0);
}
function shock(d,t){
  const g=chisel(d,t);
  g.poly(ember[1],[-11,2],[-6,0],[-9,-3],[-3,-2],[-6,-6],[1,-3],
    [0,-8],[5,-4],[7,-7],[8,-2],[11,0],[8,2]);
  g.poly(ember[3],[-6,1],[-1,-1],[-3,-4],[3,-1],[3,-5],[6,-2],[8,0],[6,1]);
  g.line(ember[5],0,0,7,0);g.dot(ember[4],-8,-3);
}

function registerFlights(l){
  for(let k=0;k<3;k++)for(let i=0;i<LINK_ANGLES;i++){
    const t=i/LINK_ANGLES,c=cosTurn(t),s=sinTurn(t);
    plate(l,`${ROOT}link/${k}/${i}`,11,11,5,5,13,{
      tail:[-3*c,-3*s],tip:[3*c,3*s]
    },d=>cutLink(d,i,k));
  }
  const drawings={
    blade:[blade,[-10,0],[12,0]],axe:[axe,[0,12],[12,-3]],
    relic:[(d,t)=>monstrance(chisel(d,t),true),[0,11],[0,-9]],
    hook:[hook,[-5,0],[6,-7]],fallingPane:[glassDart,[-7,-3],[10,1]],
    shock:[shock,[-10,1],[10,0]]
  };
  for(const [kind,[draw,a,b]] of Object.entries(drawings)){
    for(let i=0;i<MISSILE_ANGLES;i++){
      const t=i/MISSILE_ANGLES,c=cosTurn(t),s=sinTurn(t);
      const rot=([x,y])=>[x*c-y*s,x*s+y*c];
      plate(l,projectileCel(kind,t),35,35,17,17,
        kind==='axe'?22:kind==='blade'||kind==='hook'?16:54,
        {tail:rot(a),tip:rot(b),centre:[0,0]},d=>draw(d,t));
    }
  }
}

/* Lamps and tapers. Flames lean at the waist, their sockets do not. */
function wick(d,x,y,j,size=1){
  const lean=[-1,0,1,1,0,-1][j%6],h=[6,7,6,5,6,5][j%6]*size;
  d.poly(ember[1],[x-2,y-1],[x-2,y-3],[x,y-h+1],[x+lean,y-h-1],
    [x+lean+1,y-h+2],[x+2,y-2],[x+1,y]);
  d.poly(ember[3],[x-1,y-1],[x-1,y-3],[x+lean,y-h+1],[x+1,y-3],[x+1,y-1]);
  d.line(ember[5],x,y-2,x+lean,y-h*.57);
  d.dot(lead[0],x,y);
}

function taper(d,x,y,h,j,spent=false){
  const top=y-h;
  d.bar(wax[1],x-2,top,5,h);
  d.bar(wax[3],x-2,top+1,3,h-2);d.bar(wax[4],x-2,top+2,1,h-3);
  d.bar(wax[2],x+2,top+2,1,ceil(h*.41));
  d.path(wax[4],[[x-2,top],[x-1,top+1],[x+1,top],[x+2,top+1],[x+1,top+4]]);
  d.dot(wax[5],x-1,top);
  if(!spent)wick(d,x,top-1,j);
  else d.line(lead[2],x,top-1,x+1,top-3);
}

function candle(d,v,j,state) {
  d.oval(brass[0],0,-2,v===2?8:5,2);
  d.line(brass[4],v===2?-7:-4,-3,2,-3);
  if(state==='broken'){
    d.bar(wax[2],-3,-4,6,2);d.bar(wax[4],-3,-4,3,1);
    d.dot(lead[1],1,-5);d.dot(brass[2],5,-1);return;
  }
  const spent=state==='spent';
  if(v===2){
    d.path(brass[2],[[-7,-9],[-6,-6],[-2,-5],[0,-6],[4,-5],[7,-7],[7,-10]]);
    for(const [x,y,h,offset] of [[-6,-8,5,2],[6,-9,6,4],[0,-4,13,0]]){
      taper(d,x,y,h,(j+offset)%6,spent);
      d.bar(brass[3],x-3,y,7,1);
    }
  }else{
    const y=v===1?-6:-4,h=v===1?11:8;
    if(v===1)d.rows(-2,-8,['.34.','2321','.32.','.23.','2332'],brass);
    taper(d,0,y,h,j,spent);
    d.bar(brass[2],-4,y,9,2);d.bar(brass[4],-3,y,4,1);
    if(v===1)d.dot(ruby[4],1,-5);
  }
}

const CYCLE=[4,3,5,3,4,5];
function registerTapers(l){
  for(let v=0;v<3;v++){
    const base=ROOT+'candle/'+v;
    const frames=CYCLE.map((_,i)=>plate(l,`${base}/lit/${i}`,25,37,12,36,15,
      {flame:[0,v===0?-14:v===1?-19:-20],sole:[0,0]},
      d=>candle(d,v,i,'lit')));
    timings(l,base+'/lit',frames,CYCLE);
    for(const state of ['broken','spent']){
      plate(l,`${base}/${state}`,25,37,12,36,33,{sole:[0,0]},
        d=>candle(d,v,0,state));
    }
  }
}

function ring(d,r,j){
  const g=d.at(r.x,r.y);
  g.rows(-5,-8,[
    '...01210...', '...23A32...', '....232....','..1234321..',
    '.234...432.','134.....321','24.......32','34.......32',
    '23.......21','132.....321','.232...321.','..1223221..','....121....'
  ],{0:brass[0],1:brass[1],2:brass[2],3:brass[3],4:gold[4],A:gold[5]});
  if(j===1)g.dot(silver[5],-3,-3);
  if(j===2)g.line(gold[5],-4,-1,-4,1);
}

function chandelier(d,s,j){
  const a=s.art,face=s.faces[0],deck=face.a.y,L=a.length;
  const left=face.a.x,right=face.b.x,bail=s.anchors[0];
  for(let y=3,i=0;y<bail.y-4;y+=5,i++)chainEye(d,0,y,iron,(i&1)!==0);
  d.oval(brass[0],0,0,5,4);d.oval(brass[2],0,0,3,3);
  rivet(d,0,0,silver);
  ring(d,bail,0);
  for(const side of [-1,1]){
    const end=side*(right-left)*.41, start=bail.y+3;
    d.line(brass[0],side,start,end,deck-7);
    for(let n=0;n<6;n++){
      const t=n/6,x=side+(end-side)*t,y=start+(deck-7-start)*t;
      d.line(brass[n%2?2:3],x,y,x+side,y+2);
    }
  }
  // The iron basket hangs below the deck. Topmost pixels of the tread
  // run exactly between the published endpoints, independently of fire.
  d.poly(brass[0],[left,deck],[right+1,deck],[right-1,deck+4],
    [8,deck+7],[3,deck+9],[-4,deck+9],[-10,deck+7],[left+2,deck+4]);
  for(const x of [-13,-7,0,7,13]){
    d.path(brass[3],[[x,deck+2],[x*.70,deck+5],[x*.43,deck+6]]);
  }
  d.bar(brass[2],left,deck,right-left+1,3);
  d.bar(gold[4],left+1,deck,right-left-1,1);
  d.bar(gold[5],left+3,deck,5,1); d.bar(iron[0],-2,deck+2,5,1);
  for(const [i,[x,y]] of a.cups.entries()){
    const q=d.at(x,y);
    q.path(brass[2],[[0,0],[0,3],[-x*.36,L-y-1]]);
    q.rows(-4,-1,['.344443.','01233210','..1221..','...22...'],brass);
    q.bar(wax[3],-1,-5,3,4);q.dot(wax[5],-1,-5);
    wick(q,0,-6,(j+[0,2,5,1][i%4])%6,.82);
  }
  const end=a.tailY;
  d.rows(-3,end-5,['..232..','.3G432.','23U3432','.23432.','..231..','...1...'],
    {1:brass[1],2:brass[2],3:brass[3],4:brass[4],U:ruby[4],G:gold[5]});
}

const seals={
  crown:['3.3.3','23332','.232.'],palm:['2.3.2','.343.','..2..'],
  obol:['.232.','23.32','.232.'],bell:['..3..','.232.','23332'],
  wick:['..4..','.32..','..3..']
};
function bridge(d,s,state){
  const {a,b}=s.faces[0],x=a.x,w=b.x-x,y=a.y;
  const v=s.art.variant;
  d.poly(stone[0],[x,y],[b.x,y],[b.x,y+8],[b.x-3,y+9],
    [b.x-5,y+11],[x+3,y+10],[x+1,y+7]);
  d.bar(stone[2],x+1,y+2,w-2,5);
  d.bar(stone[3],x,y,w,2);d.bar(marble[4],x+1,y,6,1);
  d.line(stone[1],x+2,y+6,b.x-3,y+6);
  d.line(stone[3],x+3,y+8,b.x-5,y+9);
  d.rows(-2,y+3,seals[s.art.seal],brass);
  d.bar(iron[1],x,y+2,2,4);d.dot(iron[3],x,y+2);
  if(state!=='ready'){
    const u=v%3-2;
    d.path(stone[0],[[u,y],[u+2,y+2],[u+1,y+3],[u+3,y+5]]);
    d.dot(stone[3],u+3,y+3);
    if(state==='split'){
      d.path(stone[0],[[u+3,y+5],[u,y+6],[u+1,y+8],[u-1,y+10]]);
      d.path(stone[0],[[u+2,y+5],[u+5,y+4],[b.x-1,y+5]]);
      d.erase(x,y+7,2,2);d.erase(b.x-2,y,1,1);
    }
  }
}
function stair(d,s){
  const {a,b}=s.faces[0],w=b.x-a.x,y=a.y,x=a.x,side=s.art.toothSide;
  d.poly(lead[0],[x,y],[b.x,y],[b.x-1,y+6],[b.x-4,y+8],
    [x+4,y+8],[x+2,y+6],[x,y+6]);
  d.bar(marble[3],x,y,w,3);d.bar(marble[4],x+1,y,w-3,1);
  d.bar(marble[2],x+1,y+3,w-3,3);
  d.bar(brass[2],x+3,y+5,w-6,1);
  d.bar(iron[1],-5,y+7,10,3);
  const end=side<0?x+1:b.x-4;
  d.bar(brass[1],end,y+3,3,6);
  for(const yy of [y+4,y+7])d.bar(brass[4],end,yy,3,1);
  rivet(d,0,y+6); d.dot(marble[5],x+4+s.art.variant,y);
}
function dais(d,s){
  const a=s.art,y=a.deckY,w=a.right-a.left;
  d.oval(brass[0],0,0,8,8);d.oval(iron[3],-1,-1,6,6);
  d.oval(brass[1],0,0,4,4);rivet(d,0,0,gold);
  for(const side of [-1,1]){
    const x=side*(w*.36);
    d.poly(iron[0],[side*3,4],[side*6,3],[x+side*2,y-5],[x+side*5,y],
      [x-side*3,y],[x-side*3,y-5]);
    d.line(iron[3],side*5,6,x,y-4);
    for(let i=1;i<5;i++)d.dot(brass[4],x*i/5,4+(y-8)*i/5);
  }
  d.poly(marble[0],[a.left,y],[a.right,y],[a.right-2,y+6],[a.right-8,y+9],
    [12,y+9],[8,y+11],[-9,y+11],[-14,y+9],[a.left+5,y+8],[a.left+2,y+5]);
  d.bar(marble[3],a.left,y,w,4);d.bar(marble[4],a.left+1,y,w-2,1);
  for(let x=a.left+6;x<a.right-5;x+=12){
    d.bar(marble[1],x,y+4,10,3);d.line(marble[2],x+1,y+4,x+6,y+4);
    d.dot(brass[3],x+4,y+5);
  }
  d.line(brass[2],a.left+6,y+8,a.right-7,y+8);
  d.rows(-3,y+3,['...3...','..343..','.32.32.','..232..','...1...'],brass);
}
function shoes(d,s){
  for(const f of s.faces){
    const {a,b}=f,dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
    const nx=-dy/len,ny=dx/len;
    const off=(u,v)=>[a.x+dx*u+nx*v,a.y+dy*u+ny*v];
    d.poly(iron[0],off(0,0),off(1,0),off(1,4),off(.84,6),off(.18,6),off(0,4));
    d.poly(brass[2],off(0,0),off(1,0),off(.95,3),off(.05,3));
    d.line(brass[4],...off(0,0),...off(1,0));
    for(const t of [.17,.5,.83])d.dot(gold[4],...off(t,3));
  }
}

const machines=[...KEEP_ROOMS,...DEEP_ROOMS].flatMap(r=>r.machines||[]);
const machineNames=new Map();
for(const m of machines){
  machineNames.set(m.id,m);
  if(!machineNames.has(m.kind))machineNames.set(m.kind,m);
  if(!machineNames.has(m.art.kind))machineNames.set(m.art.kind,m);
}
function baseId(m){return `${ROOT}machine/${m.id}`;}
function registerMachine(l,m){
  const base=baseId(m);
  const sockets={pivot:[0,0]};
  for(const a of m.anchors)sockets[a.id]=[a.x,a.y];
  if(m.faces.length){
    const {a,b}=m.faces[0];
    sockets.left=[a.x,a.y];sockets.right=[b.x,b.y];
    sockets.deck=[(a.x+b.x)/2,(a.y+b.y)/2];
  }
  const sheet=(suffix,w,h,px,py,draw)=>plate(l,base+suffix,w,h,px,py,31,sockets,draw);
  switch(m.kind){
    case 'ring':{
      const seq=[0,1,2,1].map((j,i)=>sheet(`/light/${i}`,17,20,8,10,
        d=>ring(d,m.anchors[0],j)));
      timings(l,base+'/ready',seq,[51,4,3,4]);
      break;
    }
    case 'chandelier':{
      const seq=CYCLE.map((_,j)=>sheet(`/lit/${j}`,51,104,25,8,d=>chandelier(d,m,j)));
      timings(l,base+'/ready',seq,CYCLE);break;
    }
    case 'crumble':
      for(const state of ['ready','armed','split'])
        sheet('/'+state,20,16,10,2,d=>bridge(d,m,state));
      // A dropped leaf outside its fall limit has no ink or face until
      // rebuilt. The gap is intentionally transparent.
      plate(l,base+'/absent',1,1,0,0,87,{},()=>{});
      break;
    case 'stair':sheet('/ready',38,16,19,2,d=>stair(d,m));break;
    case 'dais':sheet('/ready',126,76,63,10,d=>dais(d,m));break;
    case 'rotor':sheet('/ready',165,165,82,82,d=>shoes(d,m));break;
    default:throw new RangeError(`No plate for machine ${m.id}`);
  }
}

/* Regalia. The pickup of a folded clasp isn't a recoloured purse. */
function obol(d,i){
  const widths=[4,3,1,2,4,4],r=widths[i];
  d.oval(brass[0],0,-6,r,5);d.oval(gold[3],0,-7,r,4);
  if(r>1){
    d.line(gold[5],1-r,-8,-1,-10);
    d.line(brass[1],r-1,-6,r-2,-4);
    if(r>2)d.rows(-1,-9,['.3.','232','2.2','343'],brass);
  }else d.line(gold[5],0,-10,0,-4);
}
function purse(d,i){
  d.rows(-7,-15,[
    '....1...2.....','....23132.....','.....232......','....GBBG......',
    '....21.22.....','...2332221....','..234323221...','.12332332221..',
    '.134322232210.','12343223222210','12332222232110','01222222322110',
    '.012222221110.','..011111110...','....00000.....'
  ],{0:leather[0],1:leather[1],2:leather[2],3:leather[3],4:leather[4],
    B:brass[2],G:gold[4]});
  d.path(brass[3],[[1,-11],[3,-9],[3,-7],[5,-6]]);d.dot(gold[i===2?5:4],5,-6);
}
function draught(d,i){
  d.rows(-5,-18,[
    '...1221....','...2332....','..344443...','...2..2....','...3..3....',
    '..32..23...','.32....23..','132.....321','23.......32','23222223232',
    '23333334332','23433443232','13443332231','.233332232.','..2322232..',
    '...12321...'
  ],{1:lead[2],2:teal[2],3:teal[4],4:ghost[4]});
  d.bar(wine[2],-2,-18,4,2);d.line(wax[4],-2,-18,0,-18);
  d.dot(ghost[5],-3,-10);d.dot(ghost[4],1,-7-i%3);
  d.rows(-2,-9,['.232.','32.32','.232.'],brass);
}
function clasp(d,i){
  for(const s of [-1,1]){
    d.poly(brass[0],[0,-8],[s*3,-11],[s*6,-16],[s*10,-17],[s*8,-13],
      [s*11,-14],[s*8,-9],[s*10,-10],[s*7,-6],[s*3,-5],[0,-3]);
    d.poly(silver[3],[s,-8],[s*4,-10],[s*7,-15],[s*9,-16],[s*6,-10],[s*2,-6]);
    d.line(silver[4],s*3,-8,s*9,-13);
    d.line(brass[3],s*2,-6,s*8,-9);
  }
  d.rows(-3,-10,['...4...','..3G3..','.32U23.','23URU32','.32U23.','..323..','...2...'],
    {2:brass[2],3:brass[3],4:gold[4],G:gold[5],U:ruby[3],R:ruby[i===2?5:4]});
}
function seal(d,i){
  d.poly(wine[1],[-4,-9],[1,-8],[0,0],[-3,-3],[-6,-1]);
  d.poly(blue[2],[1,-9],[4,-9],[7,-2],[4,-3],[2,0]);
  d.rows(-7,-20,[
    '.....2332.....','...23444332...','..3432222342..','.342333332342.',
    '.3232V4V32332.','23223242322332','23323242322332',
    '23232333232232','.322223222232.','.234322223432.',
    '..12344443321.','....1223321...','......11......'
  ],{1:brass[1],2:brass[2],3:brass[3],4:gold[4],V:ivory[4]});
  d.dot(gold[i===0?5:4],-3,-17);
}

const items={tithe:obol,purse,draught,clasp,seal,
  blade:(d,i)=>blade(d,-.094+i%2*.006),
  axe:(d,i)=>axe(d,.066+i%2*.008),
  relic:(d,i)=>monstrance(chisel(d,0),i===2||i===3)
};

export function pickupClip(item) {
  const id=typeof item==='string'?item:item?.item??item?.id;
  if(!Object.hasOwn(items,id))throw new RangeError(`Unknown pickup ${id}`);
  return `${ROOT}item/${id}`;
}
function registerItems(l){
  for(const [id,draw] of Object.entries(items)){
    const base=pickupClip(id);
    const arms=id==='blade'||id==='axe'||id==='relic';
    const cels=[0,-1,-2,-2,-1,0].map((y,i)=>
      plate(l,`${base}/${i}`,37,37,18,35,26,
        {sole:[0,0],glint:[0,-12+y]},d=>draw(d.at(0,y-(arms?14:0)),i)));
    timings(l,base,cels,id==='tithe'?[6,4,3,4,5,8]:[8,7,6,7,8,9]);
  }
}

// Tiny accents sit in the material of the collision, not in the HUD.
const bursts={
  chainImpact:[silver,brass],deflect:[silver,blue],boneChip:[bone,ivory],
  glassDust:[ghost,violet],stoneChip:[marble,slate],relicPulse:[ivory,gold],
  waterKick:[water,ghost]
};
function accent(d,kind,j){
  const [r,metal]=bursts[kind],age=[0,1,2,4,6][j];
  if(kind==='relicPulse'){
    for(let i=0;i<16;i++){
      const t=i/16,rad=2+age*2.7,ray=i%2?2:5;
      const x=cosTurn(t),y=sinTurn(t);
      d.line(r[max(1,5-j)],x*(rad-ray),y*(rad-ray),x*rad,y*rad);
      if(j<4)d.dot(metal[3],x*(rad+2),y*(rad+2));
    }
  }else{
    const arcs=[[-1,-.36],[-.52,-.93],[.46,-1],[.97,-.4],[.78,.55],[-.53,.65]];
    for(let i=0;i<arcs.length;i++){
      const [x,y]=arcs[i],reach=age*1.55+3+(i%3)*1.1;
      if(j===4&&i%2===0)continue;
      const a=kind==='waterKick'?abs(y)*-1:y;
      const tail=j===4?0:3+(i%2),h=kind==='waterKick'?age*.37:0;
      d.line(i%3?r[max(1,5-j)]:metal[3],x*(reach-tail),a*(reach-tail)+h,x*reach,a*reach+h);
    }
    if(j<=1){
      d.line(r[5],-2,-1,2,1);d.line(r[5],0,-2,0,2);
    }
  }
}
function registerAccents(l){
  for(const kind of Object.keys(bursts)){
    const base=`${ROOT}accent/${kind}`;
    const cels=Array.from({length:5},(_,j)=>plate(l,`${base}/${j}`,43,43,21,21,44,{},
      d=>accent(d,kind,j)));
    timings(l,base,cels,[1,2,2,3,2],false);
  }
}

export function mechanismClip(kind,state='ready'){
  const obj=typeof kind==='object'?kind:null;
  const spec=obj?.spec??obj;
  const key=spec?.id??kind;
  const family=spec?.kind??kind;
  const data=typeof state==='object'&&state?state:null;
  const phase=data?.state??data?.phase??(typeof state==='string'?state:'ready');
  if(family==='candle'||family==='taper'){
    const v=mod((data?.variant??spec?.variant??(typeof state==='number'?state:0))|0,3);
    const status=phase==='broken'||phase==='dead'?'broken':
      phase==='spent'||phase==='unlit'?'spent':'lit';
    return `${ROOT}candle/${v}/${status}`;
  }
  if(Object.hasOwn(bursts,family))return `${ROOT}accent/${family}`;
  const m=machineNames.get(key)??machineNames.get(data?.id)??machineNames.get(family);
  if(!m)throw new RangeError(`No mechanism drawing ${String(key)}`);
  let suffix='ready';
  if(m.kind==='crumble'){
    if(['absent','gone','waiting','rebuild','cooldown'].includes(phase))suffix='absent';
    else if(['split','cracked','tremble','fall','falling','broken'].includes(phase))suffix='split';
    else if(['armed','loaded','strain','fatigue'].includes(phase))suffix='armed';
  }
  return `${baseId(m)}/${suffix}`;
}

export function registerReliquary(loom){
  registerFlights(loom);
  registerTapers(loom);
  for(const m of machines)registerMachine(loom,m);
  registerItems(loom);
  registerAccents(loom);
}