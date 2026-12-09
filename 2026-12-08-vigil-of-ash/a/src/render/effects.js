import { hash32, makeRng, sinTurn, cosTurn } from '../core/math.js';
import { PALETTES, LAYERS } from '../data/codex.js';
import { getFrame } from '../art/loom.js';
import { foeClip, foeFragments } from '../art/foes.js';
import { glassFragments } from '../art/glasswork.js';
import { queryTiles } from '../world/rooms.js';
import { machineFaces } from '../world/machinery.js';
import { makeLayer } from './surface.js';

/*
 * Consequences are the sole source of these pictures. A spray of shards
 * does not remove a pane; a flying gauntlet has no damage receptor.
 *
 * Feed a tick's newly delivered events with ingestEffects. Advance with
 * stepEffects once per unfrozen simulation tick, not once per RAF. On a
 * camera-only resize keep the pool. On a discontinuous replay seek use
 * clearEffects: old fragments do not travel through the edit.
 *
 * Draw 'back', 'front', 'light' in that order (or 'all' for a single
 * compositing pass). All coordinates stored here are ROOM coordinates.
 * Each paint installs the camera, including its presentation-only shake.
 * No particle retains an actor, an atlas page, or borrowed face geometry.
 */

const { min,max,abs,floor,ceil,round,hypot }=Math;
const finite=Number.isFinite;
const n=(...xs)=>xs.find(finite)??0;
const clamp=(v,l,r)=>max(l,min(r,v));
const unit=x=>clamp(x,0,1);
const mix=(x,y,t)=>x+(y-x)*t;
const turn=t=>t-floor(t);
const sn=t=>sinTurn(turn(t));
const cs=t=>cosTurn(turn(t));
const TAU=2*Math.PI;
const BACK=0, FRONT=1, LIGHT=2;
const MATERIAL={
  steel:'silver',iron:'iron',lead:'lead',chain:'silver',silver:'silver',
  stone:'stone',marble:'marble',slate:'slate',mortar:'stone',
  glass:'cobalt',cobalt:'cobalt',pane:'amethyst',ruby:'ruby',gold:'gold',
  brass:'brass',wood:'timber',timber:'timber',wax:'wax',bone:'bone',
  ivory:'ivory',ghost:'ghost',spirit:'ghost',water:'water',cloth:'mantle',
  flame:'ember',furnace:'furnace',ember:'ember',leather:'leather'
};
const ramp=k=>PALETTES[k]??PALETTES[MATERIAL[k]]??PALETTES.slate;
const steel=PALETTES.silver;
const blendMode='source-over';
const block=LAYERS.SOLID|LAYERS.ONEWAY;

const random=(r,l,h)=>l+(h-l)*r.float();
const integer=(r,l,h)=>floor(random(r,l,h+1));
const pick=(r,arr)=>arr[min(arr.length-1,floor(r.float()*arr.length))];

/* Matrices for small matter which has no corresponding piece of a larger
 * actor. Digits are shades, '.' is transparent. The crooked dark socket
 * of a bone and the missing edge on a chipped pane remain at rest after
 * the flash dies. Flame has an unshared white-hot heart.
 */
const CUTS={
  splinter:['....4','...34','..23.','.23..','12...','0....'],
  brassChip:['..54.','.3431','2331.','.21..'],
  pebble:['..33.','.3421','23221','.110.'],
  mortar:['.34','232','11.'],
  sliver:['....5','...43','..343','.233.','123..','11...'],
  chip:['....54','..3443','.2343.','1233..','122...','01....'],
  scale:['.345.','34332','23211','.210.'],
  bone:['.34..','3542.','.231.','..32.','..331','..454','..232'],
  tooth:['.54','342','22.','1..'],
  knuckle:['.343.','34532','23221','.21..'],
  rag:['.23...','12332.','.23332','..232.','..12..','...1..'],
  wax:['.45.','3432','2331','.21.'],
  drop:['..4','..5','.34','232','.2.'],
  leaf:['....4','..343','.2332','2321.','.1...'],
  smoke0:['..22.','.2322','22232','.222.'],
  smoke1:['...22...','..2322..','.233232.','22332322',
    '12223222','.122221.','..111...'],
  smoke2:['...222....','..22332...','.22223322.','2223323222',
    '1222322221','.22222211.','..122111..','....11....'],
  flame0:['..4.','..3.','.343','2342','.42.'],
  flame1:['...3..','...4..','.3.32.','.3342.','234432',
    '234542','.34342','..232.'],
  flame2:['....3..','...33..','...43..','.2.432.','.333432',
    '2334432','2345542','.345432','.23432.','..222..'],
  flame3:['..3....','...3...','...43..','..342..','.234.3.',
    '.234332','2344432','2345432','.344532','..2332.'],
  star:['..3..','..4..','34543','..4..','..3..'],
  coal:['.23','352','22.'],
  bead:['.4.','354','.3.']
};

const swatches=new Map();
function cutSprite(shape,color) {
  const key=shape+':'+color;
  let f=swatches.get(key);
  if (f) return f;
  const rows=CUTS[shape],p=ramp(color);
  const w=max(...rows.map(s=>s.length)),h=rows.length;
  const L=makeLayer(w,h),ctx=L.ctx;
  for (let j=0;j<h;j++) for (let i=0;i<rows[j].length;i++) {
    const a=rows[j][i];
    if (a==='.') continue;
    ctx.fillStyle=p[Number(a)];
    ctx.fillRect(i,j,1,1);
  }
  f={page:L,x:0,y:0,w,h,pivot:{x:w>>1,y:h>>1}};
  swatches.set(key,f);
  return f;
}

function record(slot) {
  return {
    slot,active:false,priority:0,serial:0,kind:'dust',layer:FRONT,age:0,life:1,
    delay:0,x:0,y:0,px:0,py:0,vx:0,vy:0,turn:0,prevTurn:0,spin:0,
    gravity:0,drag:1,bounce:0,bounces:0,foot:0,asleep:false,
    material:'stone',shape:'pebble',cel:null,flip:false,flipY:false,
    size:1,alpha:1,seed:0,reach:0,height:0,width:0,power:1,shine:false
  };
}

export function createEffects(capacity=384,seed=0x751e) {
  const cap=clamp(floor(n(capacity,384)),1,4096);
  return {
    capacity:cap,seed:seed>>>0,pool:Array.from({length:cap},(_,i)=>record(i)),
    live:[],free:Array.from({length:cap},(_,i)=>cap-1-i),serial:0,
    tick:0,impact:null,impactTime:0,session:null,roomId:null,cut:null,
    lastEvent:-1,floorBins:new Map(),faces:[],tiles:[],
    drawnFrames:new Map()
  };
}

export function clearEffects(fx) {
  for (let i=0;i<fx.pool.length;i++) {
    const p=fx.pool[i];p.active=false;p.cel=null;
    fx.free[i]=fx.pool.length-1-i;
  }
  fx.live.length=0;
  fx.floorBins.clear();fx.drawnFrames.clear();
  fx.faces.length=fx.tiles.length=0;
  fx.tick=0;fx.serial=0;fx.impact=null;fx.impactTime=0;fx.lastEvent=-1;
  fx.session=null;fx.roomId=null;fx.cut=null;
}

/* High-priority particles can evict dust, never the reverse. If all
 * remaining particles are equally important keep the already visible
 * impact instead of replacing the whole frame with the latest burst.
 */
function issue(fx,kind,prio,x,y,layer,life,r) {
  let p;
  if (fx.free.length) {
    p=fx.pool[fx.free.pop()];
    fx.live.push(p);
  } else {
    let rank=Infinity,best=null;
    for (const q of fx.live) {
      if (q.priority>=prio) continue;
      const s=q.priority*4+(q.life-q.age+max(0,q.delay))/(q.life+max(0,q.delay));
      if (s<rank) {rank=s;best=q;}
    }
    if (!best) return null;
    p=best;
  }
  p.active=true;p.serial=++fx.serial;p.kind=kind;p.priority=prio;p.layer=layer;
  p.age=0;p.life=max(1,round(life));p.delay=0;p.x=p.px=x;p.y=p.py=y;
  p.vx=p.vy=p.turn=p.prevTurn=p.spin=p.gravity=p.bounce=p.bounces=p.foot=0;
  p.asleep=false;p.flip=p.flipY=p.shine=false;p.drag=1;p.size=p.alpha=p.power=1;
  p.reach=p.height=p.width=0;p.material='stone';p.shape='pebble';p.cel=null;
  p.seed=r.u32();
  return p;
}

function kick(fx,e,amplitude,ticks=8) {
  if (!(amplitude>0)) return;
  const old=fx.impact;
  if (old && old.amplitude*fx.impactTime/old.ticks>amplitude) return;
  const key=e.seq??fx.serial;
  const length=clamp(round(n(e.shakeTicks,ticks)),1,30);
  fx.impact={seq:key,seed:hash32(fx.seed,key,e.type),amplitude:clamp(amplitude,0,4.5),
    ticks:length,tick:e.tick??fx.tick};
  fx.impactTime=length;
}

export function sampleImpact(fx) {
  return fx.impactTime>0?fx.impact:null;
}

function chip(fx,r,x,y,opts={}) {
  const p=issue(fx,'body',opts.priority??2,x,y,opts.layer??FRONT,
    opts.life??integer(r,31,66),r);
  if (!p) return;
  p.material=opts.material??'stone';p.shape=opts.shape??'pebble';
  p.vx=n(opts.vx,random(r,-1.8,1.8));p.vy=n(opts.vy,random(r,-2.8,-.6));
  p.spin=n(opts.spin,random(r,-.047,.047));p.turn=p.prevTurn=n(opts.turn,random(r,-.4,.4));
  p.gravity=n(opts.gravity,.135);p.drag=n(opts.drag,.99);
  p.bounce=clamp(n(opts.bounce,.32),0,.91);p.foot=n(opts.foot,1.25);
  p.flip=!!opts.flip;p.flipY=!!opts.flipY;p.cel=opts.cel??null;
  p.delay=max(0,round(n(opts.delay)));p.size=n(opts.size,1);
  p.shine=!!opts.shine;
  return p;
}

function pieces(fx,r,list,pinX,pinY,facing,impulse,material,priority,limit) {
  if (!Array.isArray(list) || !list.length) return;
  const count=min(list.length,max(1,min(limit,fx.capacity)));
  // Stratify across the ordered pane map instead of discarding all
  // panes below the sitter's chin when the debris budget is small.
  for (let j=0;j<count;j++) {
    const i=floor(j*list.length/count);
    const hi=max(i+1,floor((j+1)*list.length/count));
    const f=list[integer(r,i,hi-1)];
    const pos=f.position??f,vel=f.velocity??f;
    const mat=f.material??material;
    const shape=mat==='bone'?'bone':mat==='wax'?'wax':mat==='glass'?'chip':'pebble';
    const cel=typeof f.cel==='string'?f.cel:typeof f.frame==='string'?f.frame:null;
    chip(fx,r,pinX+facing*n(pos.x,f.dx),pinY+n(pos.y,f.dy),{
      cel,shape,priority,material:mat,flip:(facing<0)!==!!f.flipX,flipY:f.flipY,
      vx:facing*n(f.vx,vel.x!==pos.x?vel.x:undefined,random(r,-1.9,1.9))+impulse.x,
      vy:n(f.vy,f.velocity?.y,random(r,-3.1,-.4))+impulse.y,
      turn:facing*n(f.turn,0),spin:facing*n(f.spin,random(r,-.034,.034)),
      gravity:n(f.gravity,.139),bounce:n(f.bounce,.33),life:n(f.life,f.lifeTicks,78),
      size:n(f.scale,1),delay:n(f.delay,0),shine:mat==='glass'||mat==='brass',
      foot:clamp(n(f.radius,f.h*.25,2),.8,7)
    });
  }
}

function sparks(fx,r,x,y,mat,count,dir=0,strength=1) {
  for (let i=0;i<count;i++) {
    const p=issue(fx,'spark',2,x,y,i%4?FRONT:LIGHT,integer(r,7,17),r);
    if (!p) break;
    const a=random(r,-.49,.49)+(dir<0?.5:dir>0?0:random(r,0,1));
    const speed=random(r,.72,3.6)*strength;
    p.vx=cs(a)*speed;p.vy=sn(a)*speed-.47;p.gravity=.099;p.drag=.938;
    p.material=mat;p.power=random(r,.59,1.5);
  }
}

function smoke(fx,r,x,y,count,mat='slate',lift=-.55,delay=0) {
  for (let i=0;i<count;i++) {
    const p=issue(fx,'smoke',0,x+random(r,-3,3),y+random(r,-2,2),BACK,
      integer(r,21,43),r);
    if (!p) break;
    p.vx=random(r,-.48,.48);p.vy=lift+random(r,-.38,.16);p.drag=.986;
    p.material=mat;p.delay=round(delay+random(r,0,3));p.alpha=random(r,.43,.73);
    p.flip=r.float()<.5;
  }
}

function motes(fx,r,x,y,count,mat='ghost',speed=1) {
  for (let i=0;i<count;i++) {
    const p=issue(fx,'mote',1,x+random(r,-3,3),y+random(r,-3,3),FRONT,
      integer(r,14,36),r);
    if (!p) break;
    p.material=mat;p.vx=random(r,-1.4,1.4)*speed;p.vy=random(r,-1.7,.47)*speed;
    p.drag=.965;p.gravity=-.009;p.size=r.float()<.23?2:1;
  }
}

function flash(fx,r,x,y,mat='silver',power=1,life=7) {
  const p=issue(fx,'impact',5,x,y,LIGHT,life,r);
  if (!p) return;
  p.material=mat;p.reach=clamp(8*power,3,20);
  p.turn=random(r,-.11,.11);
}

function fire(fx,r,x,y,count,height=8,mat='ember') {
  for (let i=0;i<count;i++) {
    const p=issue(fx,'fire',2,x+random(r,-height*.45,height*.45),
      y+random(r,-height*.30,2),i%3?FRONT:BACK,integer(r,13,29),r);
    if (!p) break;
    p.material=mat;p.vx=random(r,-.47,.47);p.vy=random(r,-.93,-.31);
    p.gravity=-.016;p.drag=.986;p.flip=r.float()<.5;
    p.delay=i%4;p.shine=i%3===1;
  }
  smoke(fx,r,x,y-3,ceil(count/4),'lead',-.56,5);
  motes(fx,r,x,y-height*.4,ceil(count/2),'ember',.89);
}

function halo(fx,r,e,kind,mat,reach,ticks,power=1) {
  const p=issue(fx,kind,5,n(e.x),n(e.y),LIGHT,ticks,r);
  if (!p) return;
  p.material=mat;p.reach=reach;p.power=power;p.turn=random(r,0,1);
  return p;
}

function flue(fx,r,e) {
  const p=issue(fx,'flue',4,e.x,e.y,FRONT,max(4,n(e.duration,16)),r);
  if (!p) return;
  p.material='furnace';p.width=n(e.width,13);p.height=n(e.height,31);
  motes(fx,r,e.x,e.y-4,4,'ember');
}

function warning(fx,r,e,lane) {
  const p=issue(fx,lane?'flueTell':'paneTell',3,e.x,e.y,BACK,max(2,n(e.duration,19)),r);
  if (!p) return;
  p.material=lane?'ember':'cobalt';p.width=n(e.width,lane?12:10);
  p.height=n(e.height,e.y-e.fromY,21);
}

function groundChips(fx,r,e,count,mat='stone') {
  for (let i=0;i<count;i++) {
    chip(fx,r,e.x+random(r,-6,6),e.y-random(r,1,4),{
      shape:i%3?'mortar':'pebble',material:mat,priority:1,
      vx:random(r,-1.8,1.8),vy:random(r,-2.1,-.62),life:integer(r,17,44)
    });
  }
}

function hit(fx,r,e) {
  const flesh=e.targetKind==='hunter',ghost=e.targetKind==='knight'||e.targetKind==='apparition';
  const mat=ghost?'ghost':e.material==='glass'?'amethyst':flesh?'ruby':'silver';
  flash(fx,r,e.x,e.y,mat,e.tip?1.36:1.03);
  if (ghost) motes(fx,r,e.x,e.y,6,'ghost',1.4);
  else sparks(fx,r,e.x,e.y,flesh?'ruby':e.material==='bone'?'bone':mat,
    flesh?7:e.targetKind==='heir'?11:8,Math.sign(n(e.knockback?.x)),e.tip?1.12:.93);
  if (flesh) {
    chip(fx,r,e.x,e.y,{shape:'rag',material:'mantle',priority:1,
      gravity:.054,drag:.948,life:25,spin:.024,bounce:0});
  }
}

function death(fx,r,e,s) {
  const mat=e.material??'bone',k=e.targetKind;
  const x=n(e.footX,e.x),y=n(e.footY,e.y);
  const direction=e.facing<0?-1:1;
  const impulse={x:n(e.knockback?.x)*.39,y:n(e.knockback?.y)*.27};
  const loom=s.resources?.loom;
  let bits=null;
  if (loom && ['tollkeeper','gargoyle','armour','knight','spider','apparition'].includes(k)) {
    const cel=getFrame(loom,foeClip(k,e.pose??e.state??'idle',e.variant??0),n(e.animTick));
    if (cel) bits=foeFragments(k,cel);
  }
  if (bits?.length) {
    pieces(fx,r,bits,x,y,direction,impulse,mat,3,28);
  } else {
    const drawing={
      tollkeeper:['bone','knuckle','tooth','bone','bone','knuckle'],
      gargoyle:['scale','sliver','pebble','scale','splinter'],
      armour:['scale','brassChip','scale','scale','rag','brassChip'],
      spider:['splinter','scale','splinter','sliver'],
      knight:['scale','rag','sliver','rag'],
      apparition:['wax','bead','wax','rag']
    }[k]??['pebble','scale','splinter'];
    for (let i=0;i<drawing.length;i++) {
      chip(fx,r,x+random(r,-5,5),y-3-4*i,{material:mat,shape:drawing[i],
        priority:3,vx:impulse.x+random(r,-1.8,1.8),vy:impulse.y+random(r,-2.5,-1.0)});
    }
  }
  if (k==='knight'||k==='apparition') {
    motes(fx,r,x,y-17,14,'ghost');smoke(fx,r,x,y-19,4,'ghost',-.78);
  } else smoke(fx,r,x,y-8,4,k==='tollkeeper'?'bone':'slate',-.38);
}

function glassfall(fx,r,e,s) {
  const id=e.windowId??e.window??'investiture-glass';
  const place=s.room.spec.props?.find(v=>v.id===id);
  const x=n(e.x,place?.x),y=n(e.y,place?.y);
  const list=glassFragments(id,e.impact??{});
  pieces(fx,r,list,x,y,1,{x:0,y:0},'glass',3,124);
  const at={x:x+n(e.impact?.x),y:y+n(e.impact?.y,-n(place?.h,92)*.5)};
  flash(fx,r,at.x,at.y,'ivory',2.0,9);
  sparks(fx,r,at.x,at.y,'cobalt',12,0,1.37);
  smoke(fx,r,at.x,at.y,9,'amethyst',-.25);
}

function candle(fx,r,e) {
  const x=n(e.impactX,e.x),y=n(e.impactY,e.y-8);
  for (let i=0;i<5;i++)
    chip(fx,r,x,y,{shape:i&1?'wax':'drop',material:'wax',life:integer(r,22,45),
      size:i===0?1:.78,gravity:.11,bounce:.19});
  flash(fx,r,x,y,'wax',.72,4);
  motes(fx,r,x,y-2,5,'ember');
  smoke(fx,r,x,y-3,3,'mist',-.49);
}

function glints(fx,r,e,large=false) {
  const count=large?9:4;
  for (let i=0;i<count;i++) {
    const a=i/count+r.float()*.035,rad=large?9:4;
    const p=issue(fx,'gleam',2,e.x+cs(a)*rad,e.y+sn(a)*rad-5,LIGHT,
      integer(r,12,21),r);
    if (!p) break;
    p.material=large?'gold':'silver';p.vx=cs(a)*.43;p.vy=-.45+sn(a)*.25;
    p.delay=i%5;p.size=i%3===0?1.4:1;
  }
}

function eventArt(fx,r,e,s) {
  const type=e.type??e.kind;
  switch (type) {
    case 'hit':hit(fx,r,e);break;
    case 'death':death(fx,r,e,s);break;
    case 'deflect':case 'braceHit':
      flash(fx,r,e.x,e.y,'gold',1.15);
      sparks(fx,r,e.x,e.y,'silver',10,0,1.14);break;
    case 'chainCast': {
      const h=s.registry.byId.get(e.ownerId);
      if (h) motes(fx,r,h.x+h.facing*5,h.y-h.h*.65,2,'silver',.48);
      break;
    }
    case 'grappleAttach':
      halo(fx,r,e,'ripple','brass',10,10,.77);
      sparks(fx,r,e.x,e.y,'brass',5,0,.63);break;
    case 'grappleRelease':case 'guardSweep':
      motes(fx,r,e.x,e.y,3,'silver',.72);break;
    case 'throw':case 'projectileClink':
      sparks(fx,r,e.x,e.y,type==='throw'?'silver':'brass',
        type==='throw'?2:5,0,.67);break;
    case 'relicPulse': {
      const p=s.registry.byId.get(e.projectileId);
      halo(fx,r,e,'relic','ivory',n(e.radius,109),n(p?.life,20),1);
      flash(fx,r,e.x,e.y,'gold',1.7,10);
      motes(fx,r,e.x,e.y,12,'gold',1.69);break;
    }
    case 'candleBreak':candle(fx,r,e);break;
    case 'wallBreak':case 'break': {
      const q={x:n(e.impactX,e.x),y:n(e.impactY,e.y-13)};
      groundChips(fx,r,q,type==='wallBreak'?18:7,e.material??'stone');
      smoke(fx,r,q.x,q.y,type==='wallBreak'?12:5,'stone',-.33);
      flash(fx,r,q.x,q.y,'bone',.9,5);break;
    }
    case 'bridgeCrack':case 'bridgeFall':case 'bridgeLoad':
      groundChips(fx,r,e,type==='bridgeLoad'?2:type==='bridgeCrack'?7:11);
      if (type==='bridgeFall') smoke(fx,r,e.x,e.y+2,4,'slate',.18);
      break;
    case 'paneImpact':case 'paneShear':
      for (let i=0;i<(type==='paneImpact'?6:2);i++)
        chip(fx,r,e.x,e.y,{shape:'sliver',material:pick(r,['cobalt','teal','amethyst']),
          priority:2,shine:true,life:integer(r,17,39)});
      break;
    case 'glassBreak':case 'shatter':glassfall(fx,r,e,s);break;
    case 'glassStrain': {
      const p=s.room.spec.props?.find(q=>q.id===e.windowId);
      if (p) glints(fx,r,{x:p.x,y:p.y-p.h*.52},true);
      break;
    }
    case 'paneWarning':warning(fx,r,e,false);break;
    case 'kilnLane':warning(fx,r,e,true);break;
    case 'kilnIgnite':flue(fx,r,e);break;
    case 'crownLand':case 'heelImpact':case 'tremor':
      groundChips(fx,r,e,type==='tremor'?6:12,'marble');
      smoke(fx,r,e.x,e.y-2,6,'stone',-.27);
      halo(fx,r,e,'groundWave','marble',type==='crownLand'?36:24,14,.74);
      break;
    case 'jump':case 'footstep':case 'land':
      if (type==='footstep' && (e.seq&3)) break;
      smoke(fx,r,e.x,e.y-1,type==='land'?3:1,
        /water|wet/.test(e.material)?'water':'slate',-.21);
      break;
    case 'foeWake':
      if (e.targetKind==='apparition') motes(fx,r,e.x,e.y-12,7,'ghost');
      break;
    case 'ghostProbe':case 'spiderDrop':case 'pluckThread':
      motes(fx,r,e.x,e.y,type==='ghostProbe'?6:3,type==='ghostProbe'?'ghost':'mist',.63);break;
    case 'leadFracture':case 'ribShed':
      groundChips(fx,r,e,type==='ribShed'?10:6,'lead');
      sparks(fx,r,e.x,e.y,'furnace',7);break;
    case 'furnaceOpen':case 'furnaceLight':
      flash(fx,r,e.x,e.y,'furnace',1.23,10);
      fire(fx,r,e.x,e.y,4,6,'furnace');break;
    case 'bossLethal':
      halo(fx,r,e,'ripple','ruby',40,20,.72);
      flash(fx,r,e.x,e.y,'ivory',2.2,13);break;
    case 'handShed':case 'robeBurn':case 'crownFall':
      pieces(fx,r,e.fragments??e.parts,e.x,e.y,e.facing<0?-1:1,
        {x:0,y:0},'glass',4,52);
      fire(fx,r,e.x,e.y-(type==='crownFall'?68:19),9,16,'furnace');
      break;
    case 'pixelFire':fire(fx,r,e.x,e.y,clamp(n(e.count,5),1,20),10);break;
    case 'ashPeal':
      motes(fx,r,e.x,e.y,14,'ash');smoke(fx,r,e.x,e.y,7,'mist',-.85);break;
    case 'pickup':case 'regalia':case 'drop':case 'discovery':case 'checkpoint':
      glints(fx,r,e,type==='regalia'||type==='discovery');break;
    case 'stageClear':glints(fx,r,{x:e.x,y:e.y-23},true);break;
    case 'hunterDeath':
      motes(fx,r,e.x,e.y-18,9,'ruby');break;
  }
}

/** Events may be a TickResult, an EventQueue or the drained array. */
export function ingestEffects(fx,events,session) {
  if (!session?.room) return;
  const changed=fx.session!==session || fx.roomId!==session.room.id || fx.cut!==session.cut;
  if (changed) {
    clearEffects(fx);fx.session=session;fx.roomId=session.room.id;fx.cut=session.cut;
  }
  const list=events?.events??events;
  if (!Array.isArray(list)) return;
  // A batch may straddle a door, including source-room events without
  // an explicit roomId. Discard those, rather than spraying the landing
  // with debris from a room on the other side of the keep.
  let first=0;
  for (let i=list.length-1;i>=0;i--)
    if (list[i].type==='portal'||list[i].type==='respawn') {first=i;break;}
  for (let i=first;i<list.length;i++) {
    const e=list[i];
    if (finite(e.seq)) {
      if (e.seq<=fx.lastEvent) continue;
      fx.lastEvent=e.seq;
    }
    if (e.roomId && e.roomId!==fx.roomId) continue;
    if (e.shake>0) kick(fx,e,e.shake,e.type==='bossLethal'?14:8);
    if (!finite(e.x) || !finite(e.y)) continue;
    const seed=hash32(fx.seed^session.seed,e.type??e.kind,e.seq??((e.tick??fx.tick)*31+i));
    eventArt(fx,makeRng(seed),e,session);
  }
}

/* Heavy matter settles on walkable faces. Cache each swept floor bin
 * for THIS tick only; a collapsing bridge must cease catching debris
 * on exactly the tick its face ceases to support the hunter. */
function floorBin(fx,space,i,j) {
  const key=i+','+j;
  if (fx.floorBins.has(key)) return fx.floorBins.get(key);
  const room=space?.room??(space?.compiled?space:null),b={x:i*48-1,y:j*32-2,w:50,h:36};
  const list=[];
  if (room?.compiled) {
    for (const t of queryTiles(room,b,block,fx.tiles))
      for (const f of t.faces) if (f.normal.y<-.52) list.push(f);
  }
  const machines=space?.machines?.byId?space.machines:room?.machineSet;
  if (machines)
    for (const f of machineFaces(machines,b,fx.faces)) if (f.normal.y<-.52) list.push(f);
  for (const f of space?.faces??[]) if (f.active!==false && f.normal?.y<-.52) list.push(f);
  fx.floorBins.set(key,list);
  return list;
}

function settle(fx,p,space) {
  const y0=p.py+p.foot,y1=p.y+p.foot;
  if (y1<y0-.32 && !p.asleep) return;
  let floorY=Infinity,carryX=0,carryY=0;
  for (let i=floor(min(p.px,p.x)/48);i<=floor(max(p.px,p.x)/48);i++) {
    for (let j=floor((min(y0,y1)-2)/32);j<=floor((max(y0,y1)+2)/32);j++) {
      for (const f of floorBin(fx,space,i,j)) {
        const dx=f.b.x-f.a.x;
        if (abs(dx)<.01) continue;
        const u=(p.x-f.a.x)/dx;
        if (u<0 || u>1) continue;
        const surface=mix(f.a.y,f.b.y,u),a=f.prevA??f.a,b=f.prevB??f.b;
        const old=mix(a.y,b.y,u);
        if (surface>=floorY || y0>old+1.6 || y1<surface-(p.asleep?2:.15)) continue;
        floorY=surface;carryY=surface-old;
        carryX=mix(f.a.x-a.x,f.b.x-b.x,u);
      }
    }
  }
  if (!finite(floorY)) {p.asleep=false;return;}
  p.y=floorY-p.foot;
  const speed=p.vy-carryY;
  if (p.asleep || speed<.63 || p.bounces>=2 || !p.bounce) {
    p.vx=0;p.vy=0;p.spin=0;p.asleep=true;p.x+=carryX;
  } else {
    p.vy=carryY-max(.08,speed*p.bounce);
    p.vx=(p.vx-carryX)*.66+carryX;p.spin*=-.58;p.bounces++;
  }
}

export function stepEffects(fx,space) {
  fx.tick++;fx.floorBins.clear();
  if (fx.impactTime>0 && --fx.impactTime===0) fx.impact=null;
  let count=0;
  for (let i=0;i<fx.live.length;i++) {
    const p=fx.live[i];
    p.px=p.x;p.py=p.y;p.prevTurn=p.turn;
    if (p.delay>0) {p.delay--;fx.live[count++]=p;continue;}
    if (++p.age>=p.life) {
      p.active=false;p.cel=null;fx.free.push(p.slot);continue;
    }
    if (!p.asleep) {
      p.x+=p.vx;p.y+=p.vy+p.gravity*.5;
      p.vx*=p.drag;p.vy=min(7.5,(p.vy+p.gravity)*p.drag);p.turn+=p.spin;
    }
    if (p.kind==='body') settle(fx,p,space);
    fx.live[count++]=p;
  }
  fx.live.length=count;
}

/* Raster work. Small sprites are indexed engravings rather than circles
 * drawn by the browser. Atlas bits use their TRUE pivot (some pivots are
 * outside a shard). Quantize rotation, not the damage/physics trajectory.
 */
function line(c,x,y,u,v) {
  x=round(x);y=round(y);u=round(u);v=round(v);
  const dx=abs(u-x),dy=-abs(v-y),sx=x<u?1:-1,sy=y<v?1:-1;
  let err=dx+dy;
  for (;;) {
    c.fillRect(x,y,1,1);
    if (x===u && y===v) break;
    const e=2*err;
    if (e>=dy) {err+=dy;x+=sx;}
    if (e<=dx) {err+=dx;y+=sy;}
  }
}

function mark(c,frame,x,y,angle,size,flip,flipY) {
  if (!frame?.page) return;
  c.save();c.translate(x,y);
  const a=round(angle*32)/32;
  if (a) c.rotate(a*TAU);
  if (flip || flipY || size!==1) c.scale((flip?-1:1)*size,(flipY?-1:1)*size);
  c.drawImage(frame.page.canvas,frame.x,frame.y,frame.w,frame.h,
    -frame.pivot.x,-frame.pivot.y,frame.w,frame.h);
  c.restore();
}

function crosslet(c,x,y,r,color,core) {
  x=round(x);y=round(y);r=max(1,round(r));
  c.fillStyle=color;c.fillRect(x-r,y,2*r+1,1);c.fillRect(x,y-r,1,2*r+1);
  c.fillStyle=core;c.fillRect(x,y,1,1);
}

/* A midpoint outline uses connected native pixels, including on a
 * steep diagonal; no subpixel canvas strokes or luminous filled disc. */
function ring(c,x,y,r,flat=1) {
  x=round(x);y=round(y);r=round(r);
  if (r<=0) {c.fillRect(x,y,1,1);return;}
  let u=r,v=0,d=1-r;
  while (v<=u) {
    const a=round(v*flat),b=round(u*flat);
    c.fillRect(x+u,y+a,1,1);c.fillRect(x-u,y+a,1,1);
    c.fillRect(x+u,y-a,1,1);c.fillRect(x-u,y-a,1,1);
    c.fillRect(x+v,y+b,1,1);c.fillRect(x-v,y+b,1,1);
    c.fillRect(x+v,y-b,1,1);c.fillRect(x-v,y-b,1,1);
    v++;
    if (d<0) d+=2*v+1;
    else {u--;d+=2*(v-u)+1;}
  }
}

function drawImpact(c,p,x,y,t,v,pal) {
  const rad=p.reach*(.32+.68*(1-v));
  const intensity=unit(1-v);
  c.globalAlpha=.49*intensity;c.fillStyle=pal[2];
  ring(c,x,y,p.reach*(.48+v*.83));
  c.globalAlpha=.98*intensity;
  for (let i=0;i<6;i++) {
    const a=p.turn+i/6,dx=cs(a),dy=sn(a);
    const end=rad*(i&1?.70:1);
    c.fillStyle=pal[i&1?4:5];
    line(c,x+dx*2,y+dy*2,x+dx*end,y+dy*end);
  }
  crosslet(c,x,y,t<2?3:1,pal[4],PALETTES.ivory[5]);
}

function drawRing(c,p,x,y,v,pal) {
  const royal=p.kind==='relic',low=p.kind==='groundWave';
  const u=royal?unit(v/.69):v;
  const radius=p.reach*(royal?u*u*(3-2*u):1-(1-u)**2);
  const flat=low?.19:1;
  const fade=unit((1-v)*(royal?1.9:1.3));
  c.globalAlpha=.48*fade*p.power;c.fillStyle=pal[3];
  ring(c,x,y,max(1,radius-2),flat);
  c.globalAlpha=.87*fade*p.power;c.fillStyle=pal[5];
  ring(c,x,y,radius,flat);
  if (!royal || radius<6) return;
  // Twelve rivets in the saint's nimbus, four picked out in gold.
  const brass=PALETTES.gold;
  for (let i=0;i<12;i++) {
    const a=i/12+p.turn+.046*v,dx=cs(a),dy=sn(a);
    const xx=x+dx*radius,yy=y+dy*radius;
    c.fillStyle=brass[i%3===0?5:3];
    line(c,xx-dx*3,yy-dy*3,xx+dx*2,yy+dy*2);
    if (i%3===0) crosslet(c,xx,yy,2,brass[4],pal[5]);
  }
  if (v<.5) {
    c.globalAlpha=.28*(1-v*2);c.fillStyle=brass[4];
    ring(c,x,y,max(2,radius*.61));
  }
}

function drawFlue(c,p,x,y,t,v) {
  const h=p.height*unit(min((t+1)/4,(p.life-t)/3));
  const fire=PALETTES.furnace,hot=PALETTES.ember;
  const width=max(4,round(p.width)),left=round(x-width/2),sole=round(y);
  // Tongues interleave; the middle negative spaces expose the wall
  // through the flame rather than filling the hazard's whole AABB.
  for (let i=0;i<width;i++) {
    const u=(i+.5)/width;
    const wave=.5+.5*sn(i*.21-t*.069+(p.seed&255)/256);
    const crown=clamp(1-abs(u-.5)*1.37,.18,1);
    const top=max(1,round(h*crown*(.43+.57*wave)));
    c.globalAlpha=.87;c.fillStyle=fire[1];c.fillRect(left+i,sole-top,1,top);
    c.fillStyle=fire[3];c.fillRect(left+i,sole-round(top*.81),1,max(1,round(top*.81)));
    const core=round(top*(.21+.36*wave));
    c.fillStyle=hot[4];c.fillRect(left+i,sole-core,1,max(1,core));
    if (wave>.63) {c.fillStyle=hot[5];c.fillRect(left+i,sole-round(core*.48),1,max(1,round(core*.48)));}
  }
}

function getPiece(fx,loom,p) {
  if (p.cel && loom) {
    if (!fx.drawnFrames.has(p.cel)) fx.drawnFrames.set(p.cel,getFrame(loom,p.cel,0));
    const frame=fx.drawnFrames.get(p.cel);
    if (frame) return frame;
  }
  return cutSprite(p.shape,p.material);
}

function draw(c,fx,loom,p,x,y,t,v,angle) {
  const pal=ramp(p.material);
  c.globalAlpha=p.alpha;
  switch (p.kind) {
    case 'body': {
      c.globalAlpha=unit((1-v)*5);
      mark(c,getPiece(fx,loom,p),x,y,angle,p.size,p.flip,p.flipY);
      if (p.shine && v<.83 && modTick(t+p.seed%37,31)<2)
        crosslet(c,x,y-1,1,steel[4],steel[5]);
      break;
    }
    case 'smoke': {
      const k=v<.21?0:v<.56?1:2;
      c.globalAlpha=p.alpha*(1-v)**1.05;
      const xx=x+sn(t/36+p.seed*.00013)*1.2;
      mark(c,cutSprite('smoke'+k,p.material),xx,y,0,1,p.flip,false);
      break;
    }
    case 'fire': {
      const q=v<.19?1:v>.78?0:2+(floor(t*.32+p.seed%3)&1);
      c.globalAlpha=unit((1-v)*3);
      mark(c,cutSprite('flame'+q,p.material),x+sn(t/16+p.seed%17)*.66,y,0,1,
        p.flip!==((floor(t/7)&1)===1),false);
      break;
    }
    case 'spark': {
      const speed=hypot(p.vx,p.vy),len=clamp(speed*1.53*p.power,1,7)*(1-v*.64);
      const dx=p.vx/max(.01,speed),dy=p.vy/max(.01,speed);
      c.globalAlpha=unit((1-v)*2);
      c.fillStyle=pal[3];line(c,x-dx*len,y-dy*len,x,y);
      c.fillStyle=pal[t<4?5:4];c.fillRect(round(x),round(y),1,1);break;
    }
    case 'mote': {
      c.globalAlpha=unit((1-v)*1.7)*(.75+.25*sn(t/9+p.seed%23));
      c.fillStyle=pal[v<.42?5:3];
      c.fillRect(round(x),round(y),p.size,1);
      if (p.size>1 && v<.32) c.fillRect(round(x)+1,round(y)-1,1,1);
      break;
    }
    case 'gleam':
      c.globalAlpha=unit((1-v)*1.7);
      crosslet(c,x,y,max(1,p.size*(1+2*sn(v*.5))),pal[4],pal[5]);break;
    case 'impact':drawImpact(c,p,x,y,t,v,pal);break;
    case 'ripple':case 'relic':case 'groundWave':drawRing(c,p,x,y,v,pal);break;
    case 'flue':drawFlue(c,p,x,y,t,v);break;
    case 'paneTell':case 'flueTell': {
      const a=.42+.5*abs(sn(v*(1.2+v)));
      c.globalAlpha=a;c.fillStyle=pal[4];
      const rad=max(4,round(p.width*.5)),cx=round(x),cy=round(y);
      c.fillRect(cx-rad,cy-1,rad*2,1);
      for (let i=-1;i<=1;i++) {
        const xx=cx+i*rad;
        c.fillRect(xx,cy-(i?3:5),1,i?2:4);
      }
      if (p.kind==='paneTell') {
        c.fillStyle=PALETTES.ghost[4];
        const offset=floor(modTick(t,8));
        for (let yy=cy-p.height+offset;yy<cy-5;yy+=8)
          c.fillRect(cx,round(yy),1,2);
      }
      break;
    }
  }
}
function modTick(t,n) {return t-floor(t/n)*n;}

function layerOf(k) {
  if (k==='all'||k==null) return -1;
  if (k===BACK||k==='back'||k==='rear'||k==='behind') return BACK;
  if (k===LIGHT||k==='light'||k==='glow'||k==='illumination') return LIGHT;
  return FRONT;
}

export function paintEffects(ctx,loom,fx,view,layer='all',alpha=1) {
  if (!fx.live.length) return;
  const pass=layerOf(layer),u=unit(n(alpha,1)),z=n(view.zoom,1)||1;
  const tx=n(view.tx,-view.left*z),ty=n(view.ty,-view.top*z);
  const l=-tx/z,top=-ty/z,right=l+ctx.canvas.width/z,bottom=top+ctx.canvas.height/z;
  ctx.save();
  ctx.setTransform(z,0,0,z,tx,ty);ctx.imageSmoothingEnabled=false;
  fx.drawnFrames.clear();
  try {
    for (let plane=pass<0?BACK:pass;plane<=(pass<0?LIGHT:pass);plane++) {
      ctx.globalCompositeOperation=plane===LIGHT?'lighter':blendMode;
      for (const p of fx.live) {
        if (p.layer!==plane || p.delay>0) continue;
        const x=mix(p.px,p.x,u),y=mix(p.py,p.y,u);
        const size=max(p.cel?128:12,p.reach+6,p.height,p.width);
        if (x+size<l || x-size>right || y+size<top || y-size>bottom) continue;
        const age=clamp(p.age>0?p.age-1+u:0,0,p.life);
        // Snap the translated pivot ONCE in native pixels. Do not round
        // in room pixels before the camera's fractional zoom.
        const sx=(round(x*z+tx)-tx)/z,sy=(round(y*z+ty)-ty)/z;
        draw(ctx,fx,loom,p,sx,sy,age,age/p.life,mix(p.prevTurn,p.turn,u));
      }
    }
  } finally {
    fx.drawnFrames.clear();ctx.restore();
  }
}