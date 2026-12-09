import { stamp } from '../art/loom.js';
import { hunterClip } from '../art/hunter.js';
import { foeClip } from '../art/foes.js';
import { heirParts } from '../art/sovereign.js';
import * as reliquary from '../art/reliquary.js';
import { PALETTES } from '../data/codex.js';
import { attachmentPose } from '../world/machinery.js';
import { makeLayer } from './surface.js';
import { printChain } from './chainprint.js';

const {min,max,abs,round,floor,ceil}=Math;
const TAU=Math.PI*2;
const mix=(a,b,t)=>a+(b-a)*t;
const tau=t=>t-floor(t);
const sole=(a,t)=>({x:mix(a.prevX??a.x,a.x,t),y:mix(a.prevY??a.y,a.y,t)});
const facing=a=>a.facing<0?-1:1;
const frameBounds=f=>f.bounds ?? {x:0,y:0,w:f.w,h:f.h};
const onScreen=(b,v)=>b.x+b.w>0 && b.y+b.h>0 && b.x<v.pixelWidth && b.y<v.pixelHeight;

function screen(view,x,y) {
  return {x:round(x*view.zoom+view.tx),y:round(y*view.zoom+view.ty)};
}
function boxAt(f,point,v,dir=1) {
  const b=frameBounds(f),pin=screen(v,point.x,point.y);
  const dx=b.x-f.pivot.x,dy=b.y-f.pivot.y,z=v.zoom;
  return {x:pin.x+(dir===1?dx:-dx-b.w)*z,y:pin.y+dy*z,w:b.w*z,h:b.h*z};
}
function unite(a,b) {
  if (!a) return {...b};
  const x=min(a.x,b.x),y=min(a.y,b.y);
  return {x,y,w:max(a.x+a.w,b.x+b.w)-x,h:max(a.y+a.h,b.y+b.h)-y};
}
function protect(p,b,view,kind,weight) {
  if(onScreen(b,view))p.bounds.push({...b,kind,weight});
}
function transform(ctx,v,foot,dir=1) {
  const q=screen(v,foot.x,foot.y),z=v.zoom;
  ctx.setTransform(z*dir,0,0,z,q.x,q.y);
}
function silvered(p,f) {
  let q=p.flashes.get(f);
  if(q)return q;
  const page=makeLayer(f.w,f.h);
  if(f.silhouette) {
    const runs=f.silhouette;
    page.ctx.fillStyle=PALETTES.ivory[5];
    for(let i=0;i<runs.length;i+=3)page.ctx.fillRect(runs[i+1],runs[i],runs[i+2],1);
  } else {
    page.ctx.drawImage(f.page.canvas,f.x,f.y,f.w,f.h,0,0,f.w,f.h);
    page.ctx.globalCompositeOperation='source-in';
    page.ctx.fillStyle=PALETTES.ivory[5];page.ctx.fillRect(0,0,f.w,f.h);
  }
  q={...f,page,x:0,y:0};p.flashes.set(f,q);return q;
}
function ink(ctx,p,f,ticks) {
  stamp(ctx,f,0,0);
  if(!(ticks>0))return;
  ctx.save();ctx.globalAlpha*=p.reduced?.30:ticks>=4?.88:.16*ticks;
  stamp(ctx,silvered(p,f),0,0);ctx.restore();
}
function anim(a,t) {
  const u=a.animTick??a.stateTick??0;
  return a.prevPose===a.pose && a.prevAnimTick<=u ?
    floor(mix(a.prevAnimTick,u,t)+1e-8) : u;
}
function heroDrawing(p,h,t) {
  const dir=facing(h);
  const clip=hunterClip(h.pose,h.aim ?? h.arsenal.aim,{stance:h.stance,facing:dir});
  const frame=p.resources.frame(clip,anim(h,t));
  const foot=sole(h,t),hand=frame.sockets?.hand;
  const grip=hand?{x:foot.x+dir*(hand.x-frame.pivot.x),y:foot.y+hand.y-frame.pivot.y}:null;
  return {dir,frame,foot,grip};
}

function heirPose(b) {
  return b.parts ?? heirParts(b.pose ?? b.move ?? b.state,b.phase,b.moveTick ?? b.stateTick);
}
function partBounds(f,q) {
  const b=frameBounds(f),a=q.turn*TAU||0,z=q.scale??1,cs=Math.cos(a)*z,sn=Math.sin(a)*z;
  let l=Infinity,r=-Infinity,t=Infinity,bot=-Infinity;
  for(const x of [b.x,b.x+b.w])for(const y of [b.y,b.y+b.h]){
    const u=(x-f.pivot.x)*(q.flipX?-1:1),v=y-f.pivot.y;
    const xx=q.x+cs*u-sn*v,yy=q.y+sn*u+cs*v;
    l=min(l,xx);r=max(r,xx);t=min(t,yy);bot=max(bot,yy);
  }
  return {x:l,y:t,w:r-l,h:bot-t};
}

// Assemble on one native pixel lattice. Only the completed cutout is
// enlarged by the camera. Give the OUTER contour one cold key and one
// dark return; never outline the overlaps between articulated plates.
function heir(ctx,p,b,v,t,plane,draw) {
  if(!b?.active||b.deathComplete)return;
  const foot=sole(b,t),dir=facing(b),parts=heirPose(b);
  let bounds=null,c=null,plate=null;
  for(const q of parts){
    if(q.visible===false||!q.cel)continue;
    const layer=q.plane??b.plane??(b.state==='entrance'&&!b.shattered?'behindGlass':'actors');
    if(draw&&layer!==plane)continue;
    const f=p.resources.frame(q.cel,q.tick??0);
    if(draw){
      if(!c){
        plate=p.royal??=makeLayer(288,176);c=plate.ctx;
        c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,288,176);
        c.setTransform(1,0,0,1,144,148);c.imageSmoothingEnabled=false;
      }
      stamp(c,f,q.x,q.y,q);
    } else bounds=unite(bounds,partBounds(f,q));
  }
  if(draw&&c){
    const mask=p.keyline??=makeLayer(288,176),m=mask.ctx;
    m.globalCompositeOperation='copy';m.drawImage(plate.canvas,0,0);
    m.globalCompositeOperation='source-in';m.fillStyle=PALETTES.lead[0];m.fillRect(0,0,288,176);
    transform(ctx,v,foot,dir);
    ctx.drawImage(mask.canvas,-143,-148);ctx.drawImage(mask.canvas,-144,-147);
    m.fillStyle=PALETTES.slate[3];m.fillRect(0,0,288,176);
    ctx.drawImage(mask.canvas,-145,-148);
    ctx.drawImage(plate.canvas,-144,-148);
    if(b.flashTicks>0){
      m.fillStyle=PALETTES.ivory[5];m.fillRect(0,0,288,176);
      ctx.save();ctx.globalAlpha*=p.reduced?.24:min(.8,b.flashTicks*.15);
      ctx.drawImage(mask.canvas,-144,-148);ctx.restore();
    }
  }
  if(!draw&&bounds){
    const z=v.zoom,u=screen(v,foot.x,foot.y);
    protect(p,{x:u.x+(dir<0?-bounds.x-bounds.w:bounds.x)*z,y:u.y+bounds.y*z,
      w:bounds.w*z,h:bounds.h*z},v,'heir',2.6);
    for(const [name,cur] of Object.entries(b.sockets??{})){
      if(!/furnace|mask|crown|face/i.test(name)||!Number.isFinite(cur.x))continue;
      const old=b.previousSockets?.[name]??cur;
      const q=screen(v,mix(old.x,cur.x,t),mix(old.y,cur.y,t)),r=z*(/furnace/i.test(name)?12:8);
      protect(p,{x:q.x-r,y:q.y-r,w:2*r,h:2*r},v,'weakPoint',9);
    }
  }
}

function pixelThread(ctx,a,b) {
  let x=a.x,y=a.y;
  const dx=abs(b.x-x),dy=-abs(b.y-y),sx=x<b.x?1:-1,sy=y<b.y?1:-1;
  let err=dx+dy;
  for(;;){
    ctx.fillRect(x,y,1,1);
    if(x===b.x&&y===b.y)return;
    const e=err*2;
    if(e>=dy){err+=dy;x+=sx;}
    if(e<=dx){err+=dx;y+=sy;}
  }
}
function spiderThread(ctx,s,a,v,foot,t) {
  const spec=s.room.socketMap.get(a.socketId);
  const mount=spec?.anchor??spec?.attachment??spec?.thread??a.ai?.anchor;
  let q;
  if(mount&&(mount.frame||mount.machine||typeof mount==='string'))
    q=attachmentPose(s.machines,mount,t);
  if(!q&&Number.isFinite(mount?.x))q=mount;
  const home=a.ai?.home??spec??foot;
  if(!q)q={x:home.x,y:Math.min(home.y-a.h-13,s.room.bounds.y)};
  const end={x:foot.x+(spec?.silkSocket?.x??0),y:foot.y+(spec?.silkSocket?.y??-a.h*.85)};
  if(end.y<q.y||a.grounded&&!/hang|drop|climb|rise/.test(a.state))return;
  ctx.setTransform(1,0,0,1,0,0);
  const from=screen(v,q.x,q.y),to=screen(v,end.x,end.y);
  if(from.y< -1&&to.y>from.y){
    const u=(-1-from.y)/(to.y-from.y);
    from.x=round(mix(from.x,to.x,u));from.y=-1;
  }
  ctx.fillStyle=PALETTES.lead[3];pixelThread(ctx,from,to);
  ctx.fillStyle=PALETTES.mist[4];
  for(let y=from.y+9;y<to.y;y+=13)
    ctx.fillRect(round(mix(from.x,to.x,(y-from.y)/(to.y-from.y))),y,1,2);
}
function foe(ctx,p,s,a,v,t,draw) {
  if(!a.active||!a.alive||a.roomId!==s.room.id)return;
  const foot=sole(a,t);
  if(foot.x<v.left-100||foot.x>v.right+100||foot.y<v.top-32||foot.y>v.bottom+110)return;
  const dir=facing(a),f=p.resources.frame(foeClip(a.kind,a.pose??a.state,a.variant??0),anim(a,t));
  const bounds=boxAt(f,foot,v,dir);
  if(!onScreen(bounds,v)&&a.kind!=='spider')return;
  if(!draw){protect(p,bounds,v,'opponent',2.7);return;}
  if(a.kind==='spider')spiderThread(ctx,s,a,v,foot,t);
  transform(ctx,v,foot,dir);ink(ctx,p,f,a.flashTicks);
}

const gems={
  tithe:['..13..','.1354.','134541','125431','.1231.','..11..'],
  purse:['...32...','..3123..','...42...','..2332..','.232242.','13222341','12233321','.111111.'],
  clasp:['..33.33..','.343.343.','131242131','132545231','.3254523.','..32223..','...232...','....3....'],
  draught:['..444..','..232..','..343..','.13331.','1334431','1343331','1233321','.12221.'],
  seal:['...343...','..34343..','.3125213.','312444213','123454321','.1423241.','..33433..','..21.12..','.31...13.']
};
function itemPlate(kind) {
  const rows=gems[kind]??gems.clasp;
  const r=kind==='draught'?PALETTES.teal:kind==='purse'?PALETTES.leather:PALETTES.gold;
  const colors=[r[0],PALETTES.lead[0],r[1],r[3],r[4],PALETTES.ivory[5]];
  const L=makeLayer(rows[0].length,rows.length);
  rows.forEach((row,y)=>[...row].forEach((ch,x)=>{
    if(ch!=='.'){L.ctx.fillStyle=colors[+ch];L.ctx.fillRect(x,y,1,1);}
  }));
  return L;
}
const pick=reliquary.pickupClip??reliquary.pickupCel;
function item(ctx,p,a,v,t) {
  const foot=sole(a,t);
  if(foot.x<v.left-12||foot.x>v.right+12||foot.y<v.top||foot.y>v.bottom+28)return;
  const kind=a.item??a.kind;
  transform(ctx,v,foot);
  let cel=p.items.get(kind);
  if(cel===undefined){cel=pick?.(kind)??null;p.items.set(kind,cel);}
  if(cel)stamp(ctx,p.resources.frame(cel,a.age),0,0);
  else{
    let f=p.coins.get(kind);
    if(!f){f=itemPlate(kind);p.coins.set(kind,f);}
    ctx.drawImage(f.canvas,-(f.width>>1),-f.height);
  }
}
function shot(ctx,p,a,v,t) {
  const q=sole(a,t);q.y-=a.h*.5;
  if(q.x<v.left-32||q.x>v.right+32||q.y<v.top-24||q.y>v.bottom+24||a.kind==='relic')return;
  transform(ctx,v,q);
  const turn=tau(mix(a.prevTurn??a.turn??0,a.turn??0,t));
  if(a.kind==='shock'){
    const r=PALETTES.furnace;
    for(let x=-7;x<8;x++){
      const h=2+round((1-abs(x)/8)*(4+3*Math.sin(x*2.1+a.age*.54)));
      ctx.fillStyle=r[2];ctx.fillRect(x,-h,1,h+2);
      ctx.fillStyle=r[4];ctx.fillRect(x,1-(h>>1),1,h>>1);
    }
  }else if(a.kind==='fallingPane'){
    ctx.rotate(round(turn*32)*TAU/32);
    const r=PALETTES.amethyst;
    for(let x=-6;x<=9;x++){
      const h=x< -2?2:1+floor((9-x)*.26);
      ctx.fillStyle=r[2];ctx.fillRect(x,-h,1,h+1);
      ctx.fillStyle=x<1?r[4]:PALETTES.cobalt[4];ctx.fillRect(x,-h,1,1);
    }
    ctx.fillStyle=PALETTES.ivory[4];ctx.fillRect(0,-2,4,1);
  }else stamp(ctx,p.resources.frame(reliquary.projectileCel(a.kind,turn),a.age),0,0);
}

export function createFigurePainter(resources) {
  return {resources,bounds:[],nodes:[],arc:[],flashes:new WeakMap(),items:new Map(),coins:new Map(),
    royal:null,keyline:null,reduced:false};
}
export function paintFigures(ctx,p,s,v,plane='actors',alpha=1) {
  ctx.save();
  try{
    ctx.imageSmoothingEnabled=false;
    if(plane==='behindGlass'){heir(ctx,p,s.boss,v,alpha,plane,true);return;}
    if(plane==='actors'||plane==='company'){
      heir(ctx,p,s.boss,v,alpha,'actors',true);
      for(const a of s.registry.actors)if(a!==s.hunter&&a!==s.boss)foe(ctx,p,s,a,v,alpha,true);
      for(const a of s.registry.items)item(ctx,p,a,v,alpha);
    }
    if(plane==='actors'||plane==='hunter'){
      const h=s.hunter,d=heroDrawing(p,h,alpha);
      transform(ctx,v,d.foot,d.dir);ink(ctx,p,d.frame,h.flashTicks);
      printChain(ctx,p,h,d,v,alpha,s.room.spec.arena?.floorY);
      for(const a of s.registry.projectiles)shot(ctx,p,a,v,alpha);
    }
  }finally{ctx.restore();}
}
export function figureScreenBounds(p,s,v,alpha=1) {
  p.bounds.length=0;
  const h=s.hunter,d=heroDrawing(p,h,alpha),b=boxAt(d.frame,d.foot,v,d.dir);
  protect(p,b,v,'hunter',8);
  protect(p,{x:b.x+b.w*.20,y:b.y,w:b.w*.62,h:b.h*.48},v,'face',11);
  heir(null,p,s.boss,v,alpha,'actors',false);
  for(const a of s.registry.actors)if(a!==h&&a!==s.boss)foe(null,p,s,a,v,alpha,false);
  printChain(null,p,h,d,v,alpha,s.room.spec.arena?.floorY);
  return p.bounds.slice();
}