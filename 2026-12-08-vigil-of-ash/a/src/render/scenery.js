import { ROAD_ROOMS } from '../data/road.js';
import { PALETTES } from '../data/codex.js';
import { wildProp } from '../art/wilds.js';
import { architectureParts } from '../art/masonry.js';
import { windowStamps } from '../art/glasswork.js';
import * as ironwork from '../art/reliquary.js';
import { stamp } from '../art/loom.js';
import { attachmentPose } from '../world/machinery.js';
import { makeLayer } from './surface.js';
import { createMaterialBook, paintTerrainPatch, paintHazard } from './materials.js';

const outside=new Set(ROAD_ROOMS.map(r=>r.id));
const EMPTY=Object.freeze([]);
const unit=Object.freeze({a:1,b:0,c:0,d:1,e:0,f:0});
const {min,max,floor,ceil,round}=Math;
const finite=Number.isFinite;
const frameOf=p=>typeof p.frame==='string'?p.frame:p.frame?.id ?? 'room';
const key=(i,j)=>`${i},${j}`;
const overlap=(a,b)=>a.x<b.x+b.w && a.y<b.y+b.h && a.x+a.w>b.x && a.y+a.h>b.y;
const rect=(x,y,w,h)=>({x,y,w,h});

function join(a,b) {
  if (!a) return {...b};
  const x=min(a.x,b.x),y=min(a.y,b.y);
  return rect(x,y,max(a.x+a.w,b.x+b.w)-x,max(a.y+a.h,b.y+b.h)-y);
}

function frameBox(f,x,y,p) {
  const b=f.bounds ?? rect(0,0,f.w,f.h);
  const left=b.x-f.pivot.x,top=b.y-f.pivot.y;
  if (p.turn || p.angle || p.rotation || p.scale && p.scale!==1) {
    const k=typeof p.scale==='number'?Math.abs(p.scale):1;
    const rad=ceil(k*Math.hypot(max(Math.abs(left),Math.abs(left+b.w)),
      max(Math.abs(top),Math.abs(top+b.h))))+1;
    return rect(x-rad,y-rad,2*rad,2*rad);
  }
  return rect(x+(p.flipX?-left-b.w:left)-1,y+(p.flipY?-top-b.h:top)-1,b.w+2,b.h+2);
}

function drawPart(ctx,s) {
  stamp(ctx,s.frame,s.x,s.y,s.p);
}

function partsAt(resources,parts,x,y) {
  const stamps=[];
  for (const part of parts ?? EMPTY) {
    const p=typeof part==='string'?{cel:part}:part;
    if (!p?.cel || p.visible===false) continue;
    const f=resources.frame(p.cel,0);
    const u=x+(p.x??0),v=y+(p.y??0);
    stamps.push({p,frame:f,x:u,y:v,bounds:frameBox(f,u,v,p)});
  }
  return stamps;
}

function visibleProp(room,p) {
  if (p.visible===false || room.destroyed.has(p.id) ||
      p.owner && room.destroyed.has(p.owner)) return false;
  const required=p.requiresFlag ?? p.requires;
  const needs=Array.isArray(required)?required:required?[required]:EMPTY;
  for (const flag of needs) if (!room.flags.has(flag.id ?? flag.flag ?? flag)) return false;
  return !(p.unlessFlag && room.flags.has(p.unlessFlag));
}

function groupFor(book,plane,frame) {
  const groups=book.planes[plane];
  let g=groups.get(frame);
  if (!g) {
    g={plane,frame,bounds:null,cells:new Map(),serial:book.next++};
    groups.set(frame,g);
  }
  return g;
}

/* Index actual ink extents. A 160px vault registered on its left spring
 * can be visible two chunks away from its survey pin. Indexing only the
 * pin (or the nominal shaft width) clips off its far capital. */
function file(book,group,item,b) {
  if (!b || b.w<=0 || b.h<=0) return;
  group.bounds=join(group.bounds,b);
  const {cw,ch}=book;
  const l=floor(b.x/cw),t=floor(b.y/ch);
  const r=ceil((b.x+b.w)/cw),bot=ceil((b.y+b.h)/ch);
  for (let j=t;j<bot;j++) for (let i=l;i<r;i++) {
    const k=key(i,j);
    let cell=group.cells.get(k);
    if (!cell) {
      cell={id:group.serial+':'+k,bounds:rect(i*cw,j*ch,cw,ch),tiles:[],stamps:[]};
      group.cells.set(k,cell);
    }
    if (item.frame) cell.stamps.push(item);
    else cell.tiles.push(item.tile);
  }
}

function propPlane(p) {
  if (p.kind==='leadedWindow') return 'case';
  if (/front|foreground|overhang/i.test(p.layer ?? '')) return 'foreground';
  if (p.layer==='ground') return 'ground';
  return 'recess';
}

function propParts(room,p) {
  if (!outside.has(room.id)) return architectureParts(p);
  const id=wildProp(p.kind,p.id);
  return id?[{cel:id}]:EMPTY;
}

function buildBook(s,room) {
  const planes={recess:new Map(),case:new Map(),ground:new Map(),foreground:new Map()};
  const b={
    id:room.id,planes,cw:room.atlas.chunkWidth,ch:room.atlas.chunkHeight,
    windows:[],live:new Map(),hazards:[],next:0,ready:false,
    props:room.spec.props ?? EMPTY,registered:new Set()
  };
  for (const tile of room.compiled.tiles) {
    if (tile.kind==='hazard') {b.hazards.push(tile);continue;}
    if (tile.owner || tile.sensor || !['profile','ledge','solid'].includes(tile.kind)) continue;
    file(b,groupFor(b,'ground',tile.frame),{tile},tile.bounds);
  }
  // Bounds for distant stamps are acquired only on approach. A placement
  // can supply its full architectural span even before the first cel bake.
  b.descriptors=b.props.map((p,order)=>{
    const frame=frameOf(p),plane=propPlane(p);
    const radius=max(300,p.outerRadius??0,p.radius??0,p.w??0,p.span??0);
    const rise=max(270,p.h??0,p.y-(p.apexY??p.y),p.y-(p.topY??p.y));
    const descriptor={p,order,frame,plane,reach:rect(p.x-radius-48,p.y-rise-64,
      2*radius+96,rise+max(300,p.h??0)+96)};
    if (p.kind==='leadedWindow') b.windows.push(descriptor);
    return descriptor;
  });
  s.books.set(room.compiled,b);
  return b;
}

function record(s,b,room,d) {
  const {p,frame,plane}=d;
  const paint=partsAt(s.resources,propParts(room,p),p.x,p.y);
  for (const item of paint) item.order=d.order;
  if (p.requires || p.requiresFlag || p.unlessFlag || p.owner ||
      room.compiled.changeBounds.has(p.id)) {
    const list=b.live.get(plane) ?? [];
    list.push({p,frame,paint});
    list.sort((a,c)=>b.props.indexOf(a.p)-b.props.indexOf(c.p));
    b.live.set(plane,list);
  } else {
    const group=groupFor(b,plane,frame);
    for (const item of paint) {
      file(b,group,item,item.bounds);
      // The next room can see a stamp before the one on this side of a
      // doorway. When admitting another stamp, discard ALL touched cells,
      // not just the cell currently in the view.
      for (let j=floor(item.bounds.y/b.ch);j<ceil((item.bounds.y+item.bounds.h)/b.ch);j++)
        for (let i=floor(item.bounds.x/b.cw);i<ceil((item.bounds.x+item.bounds.w)/b.cw);i++)
          s.pages.delete(b.id+'/'+group.serial+':'+key(i,j));
    }
  }
  b.registered.add(d);
}

function worldRect(v) {
  return rect(v.left-2,v.top-2,v.width+4,v.height+4);
}

function inverseRect(b,m) {
  if (m===unit) return b;
  const det=m.a*m.d-m.b*m.c;
  if (!finite(det) || Math.abs(det)<1e-8) return rect(0,0,0,0);
  let l=Infinity,t=Infinity,r=-Infinity,bot=-Infinity;
  for (const x of [b.x,b.x+b.w]) for (const y of [b.y,b.y+b.h]) {
    const u=((x-m.e)*m.d-(y-m.f)*m.c)/det;
    const v=((y-m.f)*m.a-(x-m.e)*m.b)/det;
    l=min(l,u);t=min(t,v);r=max(r,u);bot=max(bot,v);
  }
  return rect(l,t,r-l,bot-t);
}

function install(ctx,v,m) {
  ctx.setTransform(m.a*v.zoom,m.b*v.zoom,m.c*v.zoom,m.d*v.zoom,
    m.e*v.zoom+v.tx,m.f*v.zoom+v.ty);
}

function poseCache(s,room,alpha) {
  if (s.room===room && s.revision===room.machineSet?.revision && s.alpha===alpha) return;
  s.room=room;s.revision=room.machineSet?.revision;s.alpha=alpha;
  s.frames.clear();s.devices.clear();
  s.frames.set('room',unit);
}

function matrix(s,id) {
  if (!s.frames.has(id)) {
    const pose=s.room.framePose?.(id,s.alpha);
    s.frames.set(id,pose?{...pose.matrix}:null);
  }
  return s.frames.get(id);
}

function mount(s,set,id) {
  if (!s.devices.has(id)) {
    const pose=attachmentPose(set,id,s.alpha);
    s.devices.set(id,pose?pose.matrix:null);
  }
  return s.devices.get(id);
}

function admit(s,b,room,view) {
  if (b.ready) return;
  const vis=worldRect(view),clips=new Map();
  for (const d of b.descriptors) {
    if (b.registered.has(d)) continue;
    if (!clips.has(d.frame)) {
      const m=matrix(s,d.frame);
      clips.set(d.frame,m?inverseRect(vis,m):null);
    }
    const clip=clips.get(d.frame);
    if (clip && overlap(d.reach,clip)) record(s,b,room,d);
  }
  b.ready=b.registered.size===b.descriptors.length;
}

function page(s,b,cell) {
  const id=b.id+'/'+cell.id,cache=s.pages;
  let p=cache.get(id);
  if (p) {cache.delete(id);cache.set(id,p);return p;}
  const extent=cell.bounds;
  p=makeLayer(b.cw,b.ch);
  p.ctx.setTransform(1,0,0,1,-extent.x,-extent.y);
  paintTerrainPatch(p.ctx,s.materials,cell.tiles,extent);
  cell.stamps.sort((a,c)=>a.order-c.order);
  for (const item of cell.stamps) drawPart(p.ctx,item);
  cache.set(id,p);
  while (cache.size>s.limit) cache.delete(cache.keys().next().value);
  return p;
}

function drawGroup(ctx,s,b,g,view,world) {
  const m=matrix(s,g.frame);
  if (!m || !g.bounds) return;
  const clip=inverseRect(world,m);
  if (!overlap(clip,g.bounds)) return;
  const l=floor(max(clip.x,g.bounds.x)/b.cw);
  const t=floor(max(clip.y,g.bounds.y)/b.ch);
  const r=ceil(min(clip.x+clip.w,g.bounds.x+g.bounds.w)/b.cw);
  const bot=ceil(min(clip.y+clip.h,g.bounds.y+g.bounds.h)/b.ch);
  install(ctx,view,m);
  for (let j=t;j<bot;j++) for (let i=l;i<r;i++) {
    const cell=g.cells.get(key(i,j));
    if (!cell) continue;
    const sheet=page(s,b,cell);
    ctx.drawImage(sheet.canvas,cell.bounds.x,cell.bounds.y);
  }
}

function glass(ctx,s,b,room,v,extent) {
  // Mask Sets can acquire another index IN PLACE. Identity of the Set
  // alone is not an adequate version key for a pane painting.
  for (const d of b.windows) {
    const p=d.p,m=matrix(s,d.frame);
    if (!m || !visibleProp(room,p)) continue;
    const local=inverseRect(extent,m);
    if (!overlap(rect(p.x-p.w/2-2,p.y-p.h-2,p.w+4,p.h+4),local)) continue;
    const mask=room.state.glass.get(p.id);
    if (mask===true) continue;
    let last=s.panes.get(p.id);
    if (!last || last.room!==room || last.mask!==mask || last.size!==mask?.size) {
      last={room,mask,size:mask?.size,
        paint:partsAt(s.resources,windowStamps(p.id,mask),p.x,p.y)};
      s.panes.set(p.id,last);
    }
    install(ctx,v,m);
    for (const item of last.paint) drawPart(ctx,item);
  }
}

/* A breakable is NOT part of the immutable course behind it. Resolve its
 * registered drawing from the ironmonger's inventory. The small upright
 * and the heraldic tablet below are also used for custom survey sockets
 * without a reliquary drawing. Both stamp about their real sole. */
function objectSelector() {
  for (const [name,fn] of Object.entries(ironwork))
    if (/^breakable(?:Clip|Cel)$/.test(name) && typeof fn==='function') return fn;
  return null;
}
const breakableArt=objectSelector();

function candle(ctx,x,y,variant,t) {
  const w=PALETTES.wax,b=PALETTES.brass,e=PALETTES.ember;
  const h=9+(variant??0)*2,flame=[0,-1,-1,0,1,0][floor(t/5)%6];
  const fill=(ink,dx,dy,u,v)=>{ctx.fillStyle=ink;ctx.fillRect(x+dx,y+dy,u,v);};
  fill(b[0],-4,-2,9,2);fill(b[3],-3,-3,7,2);fill(b[5],-2,-3,3,1);
  fill(b[1],-1,-6,3,3);fill(b[3],-4,-7,8,2);fill(b[4],-3,-7,4,1);
  fill(w[1],-2,-7-h,5,h);fill(w[3],-1,-7-h,3,h);fill(w[4],-1,-6-h,1,h-2);
  fill(w[5],-2,-7-h,4,1);fill(w[4],1,-7-h,2,3);
  fill(b[0],0,-8-h,1,2);fill(e[2],-1,-11-h,3,4);
  fill(e[3],flame,-13-h,1,4);fill(e[4],0,-11-h,2,3);fill(e[5],0,-10-h,1,2);
}

function tablet(ctx,p,a) {
  const w=max(8,round(a.w)),h=max(12,round(a.h)),x=round(p.x-w/2),y=round(p.y-h);
  const r=PALETTES.stone,br=PALETTES.brass;
  ctx.fillStyle=r[0];ctx.fillRect(x,y,w,h);
  ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();
  for (let j=0;j<h;j+=6) for (let i=-((j%12)?5:0);i<w;i+=11) {
    ctx.fillStyle=r[2];ctx.fillRect(x+i+1,y+j+1,10,5);
    ctx.fillStyle=r[3];ctx.fillRect(x+i+2,y+j+1,7,1);
  }
  const mid=x+(w>>1),rad=min(9,(w-3)>>1),cy=y+floor(h*.44);
  for (let j=-rad;j<=rad;j++) {
    const span=j<0?max(1,rad-(-j>>1)):max(1,rad-j);
    ctx.fillStyle=br[2];ctx.fillRect(mid-span,cy+j,2*span+1,1);
    ctx.fillStyle=j<2?PALETTES.burgundy[2]:br[1];
    ctx.fillRect(mid-span+1,cy+j,max(1,2*span-1),1);
    ctx.fillStyle=br[4];ctx.fillRect(mid-span,cy+j,1,1);
  }
  ctx.fillStyle=br[4];ctx.fillRect(mid,cy-rad+3,1,rad);
  ctx.fillRect(mid-2,cy-2,5,1);
  ctx.restore();
}

function findObjectArt(s,p) {
  if (s.objects.has(p)) return s.objects.get(p);
  let cel=null;
  if (breakableArt) {
    for (const arg of [p,p.kind]) {
      try {
        const id=breakableArt(arg,p.variant??0);
        if (typeof id==='string' && s.resources.frame(id,0)) {cel=id;break;}
      } catch (err) {
        if (!(err instanceof Error)) throw err;
      }
    }
  }
  s.objects.set(p,cel);
  return cel;
}

function apparatus(ctx,s,b,session,v,extent) {
  const room=session.room,t=session.simTick;
  for (const tile of b.hazards) {
    const p=tile.spec,m=matrix(s,tile.frame);
    if (!m || !visibleProp(room,p) || !overlap(tile.bounds,inverseRect(extent,m))) continue;
    install(ctx,v,m);paintHazard(ctx,s.materials,tile,t);
  }
  for (const m of session.machines.list) {
    if (!m.visible || m.spec.art===false || (!m.spec.art && m.kind==='rotor')) continue;
    const pose=mount(s,session.machines,m.id);
    if (!pose) continue;
    const cel=ironwork.mechanismClip(m.spec,m.state);
    if (!cel) continue;
    const f=s.resources.frame(cel,m.stateTick);
    if (!overlap(frameBox(f,0,0,{}),inverseRect(extent,pose))) continue;
    install(ctx,v,pose);
    stamp(ctx,f,0,0);
  }
  for (const a of session.registry.breakables) {
    const p=room.socketMap.get(a.socketId);
    if (!a.alive || !p || room.destroyed.has(p.id)) continue;
    const m=matrix(s,frameOf(p));
    if (!m || !overlap(rect(p.x-a.w*.5-12,p.y-a.h-20,a.w+24,a.h+28),
      inverseRect(extent,m))) continue;
    install(ctx,v,m);
    const cel=findObjectArt(s,p);
    if (cel) stamp(ctx,s.resources.frame(cel,t+(p.variant??0)*7),p.x,p.y);
    else if (p.kind==='candle') candle(ctx,p.x,p.y,p.variant,t);
    else tablet(ctx,p,a);
  }
}

export function createScenery(resources) {
  return {resources,materials:createMaterialBook(resources),books:new WeakMap(),
    pages:new Map(),limit:112,room:null,alpha:NaN,revision:-1,frames:new Map(),
    devices:new Map(),objects:new WeakMap(),panes:new Map()};
}

export function prepareScenery(s,room,view) {
  const b=s.books.get(room.compiled) ?? buildBook(s,room);
  poseCache(s,room,1);
  admit(s,b,room,view);
}

export function paintScenery(ctx,s,session,view,plane,alpha=1) {
  const room=session.room,b=s.books.get(room.compiled) ?? buildBook(s,room);
  poseCache(s,room,alpha);
  if (!b.ready) admit(s,b,room,view);
  const world=worldRect(view);
  ctx.save();
  try {
    ctx.imageSmoothingEnabled=false;ctx.globalAlpha=1;
    if (plane==='glass') {glass(ctx,s,b,room,view,world);return;}
    if (plane==='apparatus') {apparatus(ctx,s,b,session,view,world);return;}
    if (plane==='stoneCase') plane='case';
    const groups=b.planes[plane];
    if (!groups) return;
    // Static envelope first; the drum and the counter-frame are two
    // distinct LOCAL paintings, each transformed once as a unit.
    const root=groups.get('room');
    if (root) drawGroup(ctx,s,b,root,view,world);
    for (const g of groups.values()) if (g!==root) drawGroup(ctx,s,b,g,view,world);
    for (const d of b.live.get(plane) ?? EMPTY) {
      const m=matrix(s,d.frame);
      if (!m || !visibleProp(room,d.p)) continue;
      install(ctx,view,m);
      for (const item of d.paint) drawPart(ctx,item);
    }
  } finally {ctx.restore();}
}

export function discardScenery(s) {
  s.books=new WeakMap();s.objects=new WeakMap();
  s.pages.clear();s.panes.clear();s.frames.clear();s.devices.clear();
  s.room=null;s.alpha=NaN;
}