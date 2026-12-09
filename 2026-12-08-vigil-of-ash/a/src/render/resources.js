import { productionAtlas, HUNTER_SCALE } from '../data/production.js';
import { PALETTES } from '../data/codex.js';
import { ROAD_ROOMS } from '../data/road.js';
import { TAKES } from '../data/reel.js';
import { makeLayer } from './surface.js';
import * as Loom from '../art/loom.js';
import * as Wilds from '../art/wilds.js';
import * as Masonry from '../art/masonry.js';
import * as Glasswork from '../art/glasswork.js';
import * as Reliquary from '../art/reliquary.js';
import * as Hunter from '../art/hunter.js';
import * as Foes from '../art/foes.js';
import * as Sovereign from '../art/sovereign.js';
import * as Type from '../art/type.js';

const art=Object.freeze({loom:Loom,wilds:Wilds,masonry:Masonry,glasswork:Glasswork,
  reliquary:Reliquary,hunter:Hunter,foes:Foes,sovereign:Sovereign,type:Type});
const shops=[Wilds,Masonry,Glasswork,Reliquary,Hunter,Foes,Sovereign,Type];
function method(mod,patterns) {
  for(const re of patterns) {
    const hits=Object.entries(mod).filter(([k,v])=>re.test(k)&&typeof v==='function');
    if(hits.length===1)return hits[0][1];
    if(hits.length>1)throw new Error(`Ambiguous art method: ${hits.map(([k])=>k)}`);
  }
  throw new Error(`Missing art method in ${Object.keys(mod)}`);
}
const makeBook=method(Loom,[/^(create|make)Loom$/i,/^(create|make).*(atlas|loom)$/i]);
const installers=shops.map(m=>method(m,[/^register/,/^install/,/^define(?!Cel$|Clip$)/]));
const country=new Set(ROAD_ROOMS.map(r=>r.id));
const orders=new Set(['tollkeeper','gargoyle','armour','knight','spider','apparition']);
const now=()=>performance.now();

/* Cut a registered enlargement once per distinct cel, NOT once per clip
 * address. All pixel edges, including the flash mask, use the same
 * destination-centre sampling convention. Sockets remain point pins. */
function hunterPrint(f) {
  const w=Math.round(f.w*HUNTER_SCALE),h=Math.round(f.h*HUNTER_SCALE);
  const sx=w/f.w,sy=h/f.h;
  const edge=(x,s)=>Math.ceil(x*s-.5);
  const page=makeLayer(w,h);
  page.ctx.drawImage(f.page.canvas,f.x,f.y,f.w,f.h,0,0,w,h);
  const scalePoint=p=>({x:Math.round(p.x*sx),y:Math.round(p.y*sy)});
  const b=f.bounds,runs=[];
  for(let i=0;i<(f.silhouette?.length??0);i+=3) {
    const [y,x,len]=f.silhouette.subarray(i,i+3);
    const left=edge(x,sx),width=edge(x+len,sx)-left;
    for(let j=edge(y,sy);j<edge(y+1,sy);j++)runs.push(j,left,width);
  }
  return {...f,page,x:0,y:0,w,h,pivot:scalePoint(f.pivot),
    bounds:{x:edge(b.x,sx),y:edge(b.y,sy),w:edge(b.x+b.w,sx)-edge(b.x,sx),
      h:edge(b.y+b.h,sy)-edge(b.y,sy)},
    silhouette:f.silhouette?new Uint16Array(runs):null,
    sockets:Object.fromEntries(Object.entries(f.sockets??{}).map(([k,v])=>[k,scalePoint(v)]))};
}

function typeIds(l) {
  const out=new Set();
  for(const v of Object.values(l)) {
    const keys=v instanceof Map?v.keys():v&&typeof v==='object'&&!Array.isArray(v)?Object.keys(v):[];
    for(const k of keys)if(typeof k==='string'&&k.startsWith('type/'))out.add(k);
  }
  return out;
}

export function createResources() {
  const atlas=productionAtlas(),loom=makeBook(PALETTES);
  for(const install of installers)install(loom);
  const enlarged=new WeakMap();
  return {atlas,loom,art,type:Type,palettes:PALETTES,caches:new Map(),typeIds:typeIds(loom),
    warmed:new Map(),jobs:new Map(),opening:null,typeJob:null,openWidth:320,nextIndex:0,released:false,
    frame(id,tick=0) {
      const f=Loom.getFrame(loom,id,tick);
      if(!(typeof id==='string'&&id.startsWith('hunter/')))return f;
      let plate=enlarged.get(f);
      if(!plate){plate=hunterPrint(f);enlarged.set(f,plate);}
      return plate;
    }};
}

function* parts(list) {
  for(const q of list??[]) {
    if(typeof q==='string')yield [q,0];else if(q?.cel&&q.visible!==false)yield [q.cel,0];
  }
}
function* sky(room) {
  const v=room.vistaSpec??room.vista;
  for(const p of [...v.layers,...v.motifs]) {
    if(room.spec.region==='road'||['mourningMoon','peakKnife','roadMourner'].includes(p.cel))
      yield [Wilds.wildProp(p.cel,p.id),0];
    else yield* parts(Masonry.architectureParts(p.id));
  }
}
function* props(room,x,width,all=false) {
  for(const p of [...room.spec.props].sort((a,b)=>Math.abs(a.x-x)-Math.abs(b.x-x))) {
    if(!all&&!p.frame&&Math.abs(p.x-x)>width*.65+Math.max(85,p.w??0))continue;
    if(country.has(room.id))yield [Wilds.wildProp(p.kind,p.id),0];
    else {
      if(p.kind==='leadedWindow')yield* parts(Glasswork.windowStamps(p.id,null));
      yield* parts(Masonry.architectureParts(p));
    }
  }
}
function* walking(facing) {
  const aim={x:facing,y:0},stance={facing,stance:'stand'};
  yield [Hunter.hunterClip('idle',aim,stance),0];
  for(let i=0;i<40;i+=2)yield [Hunter.hunterClip('walk',aim,stance),i];
}
function* opening(r,s) {
  yield* walking(s.hunter.facing);
  yield* sky(s.room);yield* props(s.room,s.hunter.x,r.openWidth);
  for(const k of r.typeIds)if(/wordmark|small/.test(k))yield [k,0];
}
function* pickup(r,t) {
  const e=t.entry,room=r.atlas.rooms.get(e.room);
  if(!room)return;
  const x=e.foot?.x??room.landmarks.get(e.landmark)?.x??0;
  yield* sky(room);yield* props(room,x,r.openWidth);
  for(const m of room.spec.machines)if(m.art)yield [Reliquary.mechanismClip(m,'ready'),0];
  for(const a of room.spec.spawns)if(orders.has(a.kind))
    for(const state of ['idle','windup','attack','hurt'])
      for(const tick of [0,4,8])yield [Foes.foeClip(a.kind,state,a.variant??0),tick];
  if(room.spec.arena) {
    for(const [p,phase] of [['entrance','leaded'],['idle','leaded'],['idle','unleaded'],['death','unleaded']])
      yield* parts(Sovereign.heirParts(p,phase,0));
    yield* props(r.atlas.rooms.get('peal-terrace'),205,r.openWidth,true);
  }
  yield* walking(e.facing);
  for(const aim of [[1,0],[1,-1],[0,-1],[-1,-1],[-1,0],[-1,1],[0,1],[1,1]]) {
    for(const pose of ['extend','guard','windup','dwell','retract','recover','jump','fall','land','grapple','crouch']) {
      const stance=['jump','fall','grapple'].includes(pose)?'air':pose==='crouch'?'crouch':'stand';
      const id=Hunter.hunterClip(pose,aim,{stance,facing:aim[0]||e.facing});
      yield [id,0];yield [id,3];
    }
  }
  yield* props(room,x,r.openWidth,true);
}
const job=iterator=>({iterator,done:false});
function pump(r,j,end) {
  let count=0;
  while(j&&!j.done&&now()<end) {
    const v=j.iterator.next();
    if(v.done){j.done=true;j.iterator=null;break;}
    const [id,tick]=v.value;
    if(!id)continue;
    let times=r.warmed.get(id);
    if(times?.has(tick))continue;
    r.frame(id,tick);
    if(!times)r.warmed.set(id,times=new Set());
    times.add(tick);count++;
  }
  return count;
}
export function prepareOpening(r,s,v) {
  if(r.released)throw new Error('Released resources');
  r.openWidth=Math.max(1,v?.visibleWidth??v?.width??320);
  r.opening=job(opening(r,s));pump(r,r.opening,now()+3);
}
function work(r,t) {
  if(!r.jobs.has(t.id))r.jobs.set(t.id,job(pickup(r,t)));
  return r.jobs.get(t.id);
}
export function warmResources(r,nextTake,budgetMs=1.6) {
  if(r.released||!(budgetMs>0))return 0;
  const end=now()+Math.min(6,budgetMs),t=typeof nextTake==='string'?TAKES.find(q=>q.id===nextTake):nextTake;
  let n=pump(r,r.opening,end);
  if(t?.entry&&now()<end)n+=pump(r,work(r,t),end);
  while(now()<end&&r.nextIndex<TAKES.length) {
    const j=work(r,TAKES[r.nextIndex]);n+=pump(r,j,end);
    if(!j.done)break;
    r.nextIndex++;
  }
  if(now()<end) {
    r.typeJob??=job((function*(){for(const k of r.typeIds)yield [k,0];})());
    n+=pump(r,r.typeJob,end);
  }
  return n;
}
export function releaseResources(r) {
  if(!r||r.released)return;
  r.released=true;
  for(const owned of r.caches.values())owned?.dispose?.();
  for(const j of [r.opening,r.typeJob,...r.jobs.values()])j?.iterator?.return?.();
  r.caches.clear();r.jobs.clear();r.warmed.clear();r.typeIds.clear();
  r.opening=r.typeJob=r.frame=r.loom=r.atlas=null;
}