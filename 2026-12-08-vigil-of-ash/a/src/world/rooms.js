import { LAYERS } from '../data/codex.js';
import { ROAD_ROOMS, ROAD_VISTAS, ROAD_PATHS } from '../data/road.js';
import { KEEP_ROOMS, KEEP_VISTAS, KEEP_PATHS } from '../data/keep.js';
import { DEEP_ROOMS, DEEP_VISTAS, DEEP_PATHS } from '../data/underkeep.js';

/*
 * The survey is immutable; a Room is an instance of it in ONE session.
 * All queries on a Room use room-local coordinates. originX is useful for
 * panorama registration; it is NOT an offset to apply to a collision face.
 *
 * Atlas.rooms, .vistas and .routes are Maps by authored ID. A compiled
 * room contains:
 *   spec                 original survey (including the art placements)
 *   tiles                collision primitives in survey order
 *   chunks               Map("column,row", {tiles,props,...})
 *   mobileTiles/Props    primitives in non-identity survey frames
 *   landmarks, sockets   named, room-local pins
 *
 * A Tile is a convex volume or a trigger volume, NOT a 16px square. A
 * profile produces one tile per interval so that a broad-phase floor query
 * doesn't have to scan the entire hillside. Each tile has bounds, polygon,
 * faces, layer, material and spec. A face has a,b,normal,oneWay,layer and
 * support. Only EXTERIOR faces are published. A chain cast going through a
 * join between cobbles cannot hit the invisible side of a cobble.
 *
 * queryTiles overwrites out, in stable survey order. Framed tiles have
 * room-local vertices in the result and retain their survey tile in .local.
 * See spawnMachines for the framePose(frame,alpha) binding.
 */

const CW = 128, CH = 112;
const EMPTY = Object.freeze([]);
const finite = Number.isFinite;
const own = (o,k) => o != null && Object.prototype.hasOwnProperty.call(o,k);
const xy = p => Array.isArray(p) ? {x:p[0], y:p[1]} : {x:p.x, y:p.y};
const keyOf = (x,y) => `${x},${y}`;
const numeric = (n,d=0) => finite(n) ? n : d;

function box(x,y,w,h) {
  return {x:Math.min(x,x+w), y:Math.min(y,y+h), w:Math.abs(w), h:Math.abs(h)};
}

function rect(r) {
  if (!r) return null;
  if (Array.isArray(r) && r.length === 4 && r.every(finite)) return box(...r);
  if (finite(r.x) && finite(r.y) && finite(r.w) && finite(r.h)) {
    return box(r.x,r.y,r.w,r.h);
  }
  if ([r.left,r.top,r.right,r.bottom].every(finite)) {
    return box(r.left,r.top,r.right-r.left,r.bottom-r.top);
  }
  return null;
}

// Broad-phase is closed. In particular a query with zero height tests
// against the top of a one-way shelf. The narrow phase decides contact.
function meets(a,b) {
  return a.x <= b.x+b.w && a.x+a.w >= b.x &&
         a.y <= b.y+b.h && a.y+a.h >= b.y;
}

function encloses(a,b) {
  if (!a) return {...b};
  const x=Math.min(a.x,b.x), y=Math.min(a.y,b.y);
  return box(x,y,Math.max(a.x+a.w,b.x+b.w)-x,Math.max(a.y+a.h,b.y+b.h)-y);
}

function hull(pts) {
  let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
  for (const p of pts) {
    l=Math.min(l,p.x); r=Math.max(r,p.x);
    t=Math.min(t,p.y); b=Math.max(b,p.y);
  }
  return box(l,t,r-l,b-t);
}

function corners(b) {
  return [
    {x:b.x,y:b.y},{x:b.x+b.w,y:b.y},
    {x:b.x+b.w,y:b.y+b.h},{x:b.x,y:b.y+b.h}
  ];
}

function face(id,a,b,layer,support,material,oneWay=false) {
  const dx=b.x-a.x, dy=b.y-a.y, len=Math.hypot(dx,dy);
  return {
    id,a,b,normal:len ? {x:dy/len,y:-dx/len} : {x:0,y:-1},
    bounds:hull([a,b]),oneWay,layer,support,material,
    dx:0,dy:0,vx:0,vy:0
  };
}

function chunkAt(r,i,j) {
  const key=keyOf(i,j);
  let c=r.chunks.get(key);
  if (!c) {
    c={
      key,i,j,x:i*CW,y:j*CH,w:CW,h:CH,
      bounds:box(i*CW,j*CH,CW,CH), tiles:[],props:[],
      breakables:[],spawns:[],triggers:[],portals:[]
    };
    r.chunks.set(key,c);
  }
  return c;
}

function bins(b,fn) {
  const i0=Math.floor(b.x/CW),j0=Math.floor(b.y/CH);
  const i1=Math.floor((b.x+b.w)/CW),j1=Math.floor((b.y+b.h)/CH);
  for (let j=j0;j<=j1;j++) for (let i=i0;i<=i1;i++) fn(i,j);
}

function fileIn(r,collection,value,bounds) {
  bins(bounds,(i,j)=>chunkAt(r,i,j)[collection].push(value));
}

function eachRecord(records,fn) {
  if (!records) return;
  if (records instanceof Map) {
    for (const [id,r] of records) fn(r,id);
  } else if (Array.isArray(records)) {
    for (const r of records) fn(r,r?.id);
  } else {
    for (const [id,r] of Object.entries(records)) fn(r,id);
  }
}

function table(groups,description) {
  const m=new Map();
  function visit(g) {
    if (!g) return;
    if (Array.isArray(g)) {g.forEach(visit);return;}
    if (g instanceof Map) {for (const s of g.values()) visit(s);return;}
    if (typeof g.id !== 'string') {
      if (typeof g !== 'object') throw new TypeError(`Malformed ${description} list`);
      Object.values(g).forEach(visit);
      return;
    }
    if (m.has(g.id) && m.get(g.id)!==g) throw new Error(`Duplicate ${description}: ${g.id}`);
    m.set(g.id,g);
  }
  visit(groups);
  return m;
}

function inFrame(s) {
  return typeof s.frame === 'string' ? s.frame : s.frame?.id ?? 'room';
}

function solidTile(r,s,id,kind,poly,layer,faces,extra={}) {
  const bounds=hull(poly);
  const tile={
    id,kind,spec:s,sourceId:s.id,index:r.tiles.length,roomId:r.id,
    material:s.material??'stone',frame:inFrame(s),support:s.id,
    layer,polygon:poly,points:poly,faces,bounds,...bounds,...extra
  };
  r.tiles.push(tile);
  if (tile.owner) {
    let b=r.changeBounds.get(tile.owner);
    r.changeBounds.set(tile.owner,encloses(b,bounds));
  }
  if (tile.frame==='room') fileIn(r,'tiles',tile,bounds);
  else r.mobileTiles.push(tile);
  return tile;
}

function makeBox(r,s,b,kind,layer,wall=false,owner=null) {
  const poly=corners(b), fs=[];
  if (wall) {
    for (let i=0;i<4;i++) fs.push(face(`${s.id}:${i}`,poly[i],poly[(i+1)&3],
      layer,s.id,s.material??'stone'));
  }
  return solidTile(r,s,s.id,kind,poly,layer,fs,{owner});
}

function planTerrain(s) {
  // Shape, not the name of the containing list, distinguishes a filled
  // profile from a one-way ledge. This permits routes with mixed contours.
  const solids=[],seen=new Set();
  function add(k,v,container) {
    if (!v || seen.has(v) || !v.id) return;
    if (v.kind==='profile' || v.kind==='ledge' || container ||
        (v.layer===LAYERS.SOLID || v.layer===LAYERS.ONEWAY)) {
      seen.add(v);solids.push(v);
    }
  }
  const groups=new Set(['profiles','terrain','ground','solids','ledges','platforms','contours']);
  for (const [k,vs] of Object.entries(s)) {
    if (['machines','breakables','props','portals','triggers','hazards','spawns'].includes(k)) continue;
    if (Array.isArray(vs)) vs.forEach(v=>add(k,v,groups.has(k)));
    else if (groups.has(k) && vs && typeof vs==='object') {
      if (vs.id) add(k,vs,true);
      else for (const list of Object.values(vs)) if (Array.isArray(list)) list.forEach(v=>add(k,v,true));
    }
  }
  return solids;
}

// Subtract covered seam intervals. Separate profiles can abut at different
// elevations. The riser above their common fill remains a real wall.
function uncovered(top,bottom,intervals) {
  let pieces=[[top,bottom]];
  for (const [a,b] of intervals||EMPTY) {
    const next=[];
    for (const [p,q] of pieces) {
      if (b<=p || a>=q) next.push([p,q]);
      else {
        if (a>p) next.push([p,a]);
        if (b<q) next.push([b,q]);
      }
    }
    pieces=next;
  }
  return pieces;
}

function compileTerrain(r) {
  const survey=planTerrain(r.spec), ends=new Map(),starts=new Map();
  const endKey=(s,x)=>`${inFrame(s)}@${x}`;
  const bottom=s=>numeric(s.bottom,r.height+16);
  const index=(m,key,v)=>{if (!m.has(key)) m.set(key,[]);m.get(key).push(v);};
  for (const s of survey) {
    if (s.kind!=='profile' || !s.points?.length) continue;
    const a=xy(s.points[0]),b=xy(s.points[s.points.length-1]);
    index(starts,endKey(s,a.x),[a.y,bottom(s)]);
    index(ends,endKey(s,b.x),[b.y,bottom(s)]);
  }
  for (const s of survey) {
    const mat=s.material??'stone';
    if (s.kind==='profile' && s.points?.length>=2) {
      const pts=s.points.map(xy),base=bottom(s);
      for (let j=1;j<pts.length;j++) {
        const a=pts[j-1],b=pts[j],id=`${s.id}:${j-1}`;
        const c={x:b.x,y:base},d={x:a.x,y:base};
        const make=(name,u,v)=>face(`${id}/${name}`,u,v,LAYERS.SOLID,s.id,mat);
        // A vertical edge in an authored polyline IS a riser, not a slope
        // with an infinite gradient. It needs no top/bottom volume.
        const fs=[make('surface',a,b)];
        if (b.x!==a.x) fs.push(make('soffit',c,d));
        if (j===1) {
          for (const [u,v] of uncovered(a.y,base,ends.get(endKey(s,a.x)))) {
            fs.push(make(`left:${u}`,{x:a.x,y:v},{x:a.x,y:u}));
          }
        }
        if (j===pts.length-1) {
          for (const [u,v] of uncovered(b.y,base,starts.get(endKey(s,b.x)))) {
            fs.push(make(`right:${u}`,{x:b.x,y:u},{x:b.x,y:v}));
          }
        }
        solidTile(r,s,id,'profile',[a,b,c,d],LAYERS.SOLID,fs,{a,b,bottom:base,top:fs[0]});
      }
    } else if (s.kind==='ledge' || s.layer===LAYERS.ONEWAY) {
      const a=s.a?xy(s.a):{x:s.x,y:s.y};
      const b=s.b?xy(s.b):{x:s.x+s.w,y:s.y};
      const h=numeric(s.h,4),layer=LAYERS.ONEWAY;
      const top=face(`${s.id}:top`,a,b,layer,s.id,mat,true);
      solidTile(r,s,s.id,'ledge',[a,b,{x:b.x,y:b.y+h},{x:a.x,y:a.y+h}],
        layer,[top],{a,b,oneWay:true,top});
    } else {
      const b=rect(s.bounds)||rect(s);
      if (b) makeBox(r,s,b,'solid',LAYERS.SOLID,true);
    }
  }
}

function propBounds(p) {
  if (rect(p.bounds)) return rect(p.bounds);
  // Conservative until an atlas frame with tight opaque bounds exists.
  // Include the projecting eaves of a cottage, not just its wall width.
  if (finite(p.outerRadius)||finite(p.radius)) {
    const a=numeric(p.outerRadius,p.radius)+8;
    return box(p.x-a,p.y-a,2*a,2*a);
  }
  const w=Math.max(86,numeric(p.w,0)+30);
  const h=Math.max(124,numeric(p.h,0)+numeric(p.ridge,0)+18,
    p.apexY==null?0:p.y-p.apexY+16,p.topY==null?0:p.y-p.topY+16);
  return box(p.x-w/2,p.y-h,w,h+54);
}

function breakableGeometry(r,s) {
  const wall=s.onBreak?.kind==='passage' || s.kind==='falseWall';
  const contour=s.blocking??s.solid??s.contour??s.collider??s.collision;
  const w=numeric(s.w,wall?18:8),h=numeric(s.h,wall?48:15);
  const layer=LAYERS.BREAKABLE|(wall||contour?LAYERS.SOLID:0);
  const material=s.material??(wall?'stone':'wax');
  const shape=contour?.bounds??contour;
  let b=rect(shape)??rect(s.bounds);
  // An explicitly local contour uses its breakable as pin. Ordinary room
  // volumes are already in the survey frame and must not be shifted twice.
  if (b && (shape?.local===true || contour?.space==='local')) {
    b={...b,x:b.x+s.x,y:b.y+s.y};
  }
  if (!b) b=box(s.x-w/2,s.y-h,w,h);
  let poly=shape?.points??(Array.isArray(shape)&&typeof shape[0]==='object'?shape:null);
  let tile;
  if (poly?.length>=3) {
    poly=poly.map(xy);
    if (contour.local===true||contour.space==='local') {
      poly=poly.map(p=>({x:s.x+p.x,y:s.y+p.y}));
    }
    // Orient a closed solid clockwise in y-down axes.
    let area=0;
    for(let i=0,j=poly.length-1;i<poly.length;j=i++)area+=poly[j].x*poly[i].y-poly[i].x*poly[j].y;
    if(area<0)poly.reverse();
    const fs=poly.map((p,i)=>face(`${s.id}:${i}`,p,poly[(i+1)%poly.length],layer,s.id,material));
    tile=solidTile(r,s,s.id,'breakable',poly,layer,fs,{owner:s.id});
    b=tile.bounds;
  } else {
    tile=makeBox(r,s,b,'breakable',layer,!!(layer&LAYERS.SOLID),s.id);
  }
  tile.material=material;
  for (const f of tile.faces) f.material=material;
  fileIn(r,'breakables',s,b);
  const flag=s.onBreak?.flag;
  if (flag) {
    if (!r.flagOwners.has(flag)) r.flagOwners.set(flag,[]);
    r.flagOwners.get(flag).push(s.id);
    r.ownerFlags.set(s.id,flag);
  }
}

function compileRoom(s,vistas,routes) {
  const width=numeric(s.width,s.w??s.bounds?.w);
  if (!(width>0)) throw new RangeError(`Invalid width of ${s.id}`);
  const height=numeric(s.height,s.h??s.bounds?.h??224);
  const r={
    id:s.id,spec:s,width,height,originX:numeric(s.originX),
    bounds:rect(s.bounds)??box(0,0,width,height),
    vista:typeof s.vista==='object'?s.vista:vistas.get(s.vista??s.vistaId)??null,
    routes:[...routes.values()].filter(q=>q.room===s.id||q.roomId===s.id),
    chunks:new Map(),tiles:[],mobileTiles:[],mobileProps:[],
    landmarks:new Map(),sockets:new Map(),destinations:new Set(),
    flagOwners:new Map(),ownerFlags:new Map(),changeBounds:new Map()
  };
  compileTerrain(r);
  eachRecord(s.landmarks,(p,id)=>r.landmarks.set(id,p));
  eachRecord(s.entries,(p,id)=>{
    if (p && finite(p.x) && finite(p.y) && !r.landmarks.has(id)) r.landmarks.set(id,p);
  });
  for (const p of s.props||EMPTY) {
    if (inFrame(p)!=='room') r.mobileProps.push(p);
    else fileIn(r,'props',p,propBounds(p));
  }
  for (const p of s.spawns||EMPTY) {
    r.sockets.set(p.id,p);
    fileIn(r,'spawns',p,box(p.x,p.y,0,0));
  }
  for (const p of s.breakables||EMPTY) {
    r.sockets.set(p.id,p);
    breakableGeometry(r,p);
  }
  for (const [plural,sensor,layer] of [
    ['hazards','hazard',LAYERS.HAZARD],
    ['triggers','trigger',LAYERS.SENSOR], ['portals','portal',LAYERS.SENSOR]
  ]) {
    for (const p of s[plural]||EMPTY) {
      const k=p.kind==='portal'?'portal':sensor;
      if (k==='portal' && p.to?.room) r.destinations.add(p.to.room);
      let b=rect(p.bounds)??rect(p);
      const pts=p.polygon??p.points;
      if (pts?.length) b=hull(pts.map(xy));
      if (!b) continue;
      const t=solidTile(r,p,p.id,k,pts?.length?pts.map(xy):corners(b),
        p.layer??layer,[],{sensor:true});
      t.target=p.target;
      if (sensor!=='hazard') fileIn(r,k==='portal'?'portals':'triggers',p,b);
    }
  }
  return r;
}

export function buildAtlas(
  roomSets=[ROAD_ROOMS,KEEP_ROOMS,DEEP_ROOMS],
  vistas=[ROAD_VISTAS,KEEP_VISTAS,DEEP_VISTAS],
  routes=[ROAD_PATHS,KEEP_PATHS,DEEP_PATHS]
) {
  const specs=table(roomSets,'room'),v=table(vistas,'vista'),p=table(routes,'route');
  const atlas={rooms:new Map(),specs,vistas:v,routes:p,chunkWidth:CW,chunkHeight:CH};
  for (const s of specs.values()) atlas.rooms.set(s.id,compileRoom(s,v,p));
  return atlas;
}

function idSet(src) {
  if (src instanceof Set || Array.isArray(src)) return new Set(src);
  return new Set();
}

function hydrate(c,f) {
  const state={
    destroyed:idSet(f?.destroyed??f?.broken),
    openedPassages:idSet(f?.openedPassages),
    flags:idSet(f?.flags??f),
    claimed:idSet(f?.claimed), fired:idSet(f?.fired), collected:idSet(f?.collected),
    glass:new Map(),revision:Math.max(0,numeric(f?.revision)|0)
  };
  const gs=f?.glass instanceof Map ? f.glass : Object.entries(f?.glass||{});
  for (const [id,mask] of gs) state.glass.set(id,mask===true?true:idSet(mask));
  for (const [flag,owners] of c.flagOwners) {
    if (state.flags.has(flag)||state.openedPassages.has(flag)||owners.some(id=>state.destroyed.has(id))) {
      state.flags.add(flag);state.openedPassages.add(flag);
      for (const id of owners) state.destroyed.add(id);
    }
  }
  return state;
}

export function openRoom(atlas,id,flags={}) {
  const c=atlas.rooms.get(id);
  if (!c) throw new RangeError(`Unknown room "${id}"`);
  const st=hydrate(c,flags);
  // Keep .machines as the survey; .machineSet is the live apparatus.
  // Keeping those names distinct also lets an unloaded room have no
  // clock or physical machinery at all.
  return {
    ...c.spec,id,spec:c.spec,compiled:c,atlas,
    width:c.width,height:c.height,originX:c.originX,bounds:c.bounds,
    vistaSpec:c.vista,routes:c.routes,chunks:c.chunks,tiles:c.tiles,
    landmarkMap:c.landmarks,socketMap:c.sockets,
    state:st,flags:st.flags,destroyed:st.destroyed,
    revision:st.revision,dirtyChunks:new Set(),
    machineSet:null,framePose:null,
    _framed:new Map(),_seen:new Uint32Array(c.tiles.length),_generation:0
  };
}

export function findLandmark(room,id) {
  if (id && finite(id.x)&&finite(id.y)) return id;
  const k=id?.id??id;
  const p=room.landmarkMap.get(k)??room.socketMap.get(k);
  if (!p) throw new RangeError(`No landmark "${k}" in ${room.id}`);
  return p;
}

function project(p,m,out) {
  out.x=m.a*p.x+m.c*p.y+m.e;
  out.y=m.b*p.x+m.d*p.y+m.f;
  return out;
}

function framedTile(room,t) {
  const pose=room.framePose?.(t.frame,1);
  if (!pose) return t;
  const m=pose.matrix??pose;
  let q=room._framed.get(t.index);
  if (!q) {
    q={...t,local:t,polygon:t.polygon.map(()=>({x:0,y:0})),
      faces:t.faces.map(f=>({...f,a:{},b:{},normal:{},prevA:{},prevB:{}}))};
    q.points=q.polygon;
    room._framed.set(t.index,q);
  }
  for(let i=0;i<t.polygon.length;i++) project(t.polygon[i],m,q.polygon[i]);
  q.bounds=hull(q.polygon);
  Object.assign(q,q.bounds);
  const prev=pose.previousMatrix??m;
  for(let i=0;i<t.faces.length;i++) {
    const f=t.faces[i],g=q.faces[i];
    project(f.a,m,g.a);project(f.b,m,g.b);
    project(f.a,prev,g.prevA);project(f.b,prev,g.prevB);
    const dx=g.b.x-g.a.x,dy=g.b.y-g.a.y,n=Math.hypot(dx,dy)||1;
    g.normal.x=dy/n;g.normal.y=-dx/n;
    g.bounds=hull([g.a,g.b,g.prevA,g.prevB]);
    g.dx=g.vx=(g.a.x+g.b.x-g.prevA.x-g.prevB.x)*.5;
    g.dy=g.vy=(g.a.y+g.b.y-g.prevA.y-g.prevB.y)*.5;
  }
  if(t.top){q.top=q.faces[0];q.a=q.top.a;q.b=q.top.b;}
  return q;
}

export function queryTiles(room,bounds,layer=-1,out=[]) {
  out.length=0;
  const b=rect(bounds)??room.bounds,c=room.compiled;
  const generation=(room._generation+1)>>>0;
  if (!generation) room._seen.fill(0);
  const n=room._generation=generation||1;
  const accept=t=>(layer&t.layer)!==0 && !(t.owner && room.destroyed.has(t.owner));
  function inspect(ch) {
    if (!ch) return;
    for (const t of ch.tiles) {
      if (room._seen[t.index]===n) continue;
      room._seen[t.index]=n;
      if (accept(t)&&meets(t.bounds,b)) out.push(t);
    }
  }
  // A camera far outside a room must not iterate a million empty bins.
  if ((2+b.w/CW)*(2+b.h/CH)>c.chunks.size*2+8) {
    for (const ch of c.chunks.values()) if (meets(ch.bounds,b)) inspect(ch);
  } else bins(b,(i,j)=>inspect(c.chunks.get(keyOf(i,j))));
  for (const t of c.mobileTiles) {
    if (!accept(t)) continue;
    const q=framedTile(room,t);
    if (meets(q.bounds,b)||q.faces.some(f=>meets(f.bounds,b))) out.push(q);
  }
  out.sort((a,b)=>a.index-b.index);
  return out;
}

/*
 * Durable room deltas. Reapplying a consequence is harmless. A false wall
 * loses BOTH its strike receptor and its blocking face in this operation;
 * its authored portal/landmark remains available for the passage test.
 * A partial window mask stores pane indices, never an effect's velocity.
 */
export function applyRoomChange(room,change) {
  if (!change) return;
  if (Array.isArray(change)) {for (const c of change) applyRoomChange(room,c);return;}
  if (change.room && typeof change.room==='string' && change.room!==room.id) return;
  const s=room.state, c=room.compiled,kind=change.kind??change.type;
  const id=change.id??change.targetId??change.target;
  let changed=false,all=false;
  const dirty=new Set();
  function insert(set,k) {
    if (k==null || set.has(k)) return;
    set.add(k);changed=true;
  }
  function passage(flag) {
    if (!flag) return;
    insert(s.flags,flag);insert(s.openedPassages,flag);
    for (const k of c.flagOwners.get(flag)||EMPTY) {
      insert(s.destroyed,k);dirty.add(k);
    }
    all=true;
  }
  switch(kind) {
    case 'break':case 'destroy':case 'candleBreak':case 'wallBreak':
      insert(s.destroyed,id);dirty.add(id);
      if (c.ownerFlags.has(id)) passage(c.ownerFlags.get(id));
      break;
    case 'passage':passage(change.flag??c.ownerFlags.get(id)??id);break;
    case 'flag':case 'discovery':insert(s.flags,id);all=true;break;
    case 'claim':case 'spawnClaim':insert(s.claimed,id);break;
    case 'trigger':case 'fireTrigger':insert(s.fired,id);break;
    case 'collect':case 'pickup':insert(s.collected,id);break;
    case 'glassBreak':case 'shatter': {
      const windowId=change.windowId??change.window??id;
      if (!windowId || s.glass.get(windowId)===true) break;
      const parts=change.indices??change.panes??(change.index==null?null:[change.index]);
      if (!parts || parts===true || parts==='all') {
        s.glass.set(windowId,true);changed=true;
      } else {
        const set=s.glass.get(windowId)??new Set();
        for (const k of parts) insert(set,k.index??k);
        s.glass.set(windowId,set);
      }
      all=true;break;
    }
    default:return;
  }
  if (!changed) return;
  room.revision=++s.revision;
  if (all) for (const k of c.chunks.keys()) room.dirtyChunks.add(k);
  else for (const k of dirty) {
    const b=c.changeBounds.get(k);
    if (b) bins(b,(i,j)=>room.dirtyChunks.add(keyOf(i,j)));
  }
}

function savedRoom(r) {
  const s=r.state;
  return {
    revision:s.revision,flags:[...s.flags],openedPassages:[...s.openedPassages],
    destroyed:[...s.destroyed],claimed:[...s.claimed],collected:[...s.collected],
    fired:[...s.fired],glass:[...s.glass].reduce((o,[k,v])=>{
      o[k]=v===true?true:[...v];return o;
    },Object.create(null))
  };
}

function mergedFlags(world,id) {
  const past=world.roomStates.get(id);
  const base=world.progress??world.flags??{};
  const global=idSet(base.flags??base);
  const opened=idSet(base.openedPassages);
  for (const x of past?.flags??EMPTY) global.add(x);
  for (const x of past?.openedPassages??EMPTY) opened.add(x);
  return {...past,flags:global,openedPassages:opened};
}

/*
 * World streaming contract: world={atlas,room,rooms?,roomStates?,flags?}.
 * `room` is the active instance; it never changes just because the camera
 * sees through a door. A portal transfer sets world.room to the admitted
 * destination. No resource fetch is on that critical path.
 *
 * anchor is a local point (optionally with roomId), extent is a horizontal
 * radius or an explicit local bounds. Traversal checks door elevation as
 * well as horizontal distance when the caller supplies a view rectangle.
 * Only deltas, not atlas pages, are retained on eviction.
 */
export function streamAround(world,anchor,extent=160) {
  if (!world.atlas) throw new TypeError('World has no atlas');
  world.rooms??=new Map();
  world.roomStates??=new Map();
  let room=world.room;
  const id=anchor?.roomId??(typeof room==='string'?room:room?.id);
  if (typeof room==='string'||!room||id!==room.id) {
    room=world.rooms.get(id)??openRoom(world.atlas,id,mergedFlags(world,id));
    world.room=room;
  }
  world.rooms.set(room.id,room);
  const x=numeric(anchor?.x,room.width/2), y=numeric(anchor?.y,room.height/2);
  const radius=finite(extent)?Math.max(0,extent):160;
  const b=rect(extent)??box(x-radius,y-room.height,radius*2,room.height*2);
  const wanted=new Set([room.id]);
  for (const t of room.compiled.tiles) {
    if (t.kind!=='portal' || !meets(b,t.bounds)) continue;
    const dst=t.spec.to?.room;
    if (dst && world.atlas.rooms.has(dst)) wanted.add(dst);
  }
  for (const dst of wanted) {
    if (!world.rooms.has(dst)) {
      world.rooms.set(dst,openRoom(world.atlas,dst,mergedFlags(world,dst)));
    }
  }
  for (const [dst,r] of world.rooms) {
    if (wanted.has(dst)) continue;
    world.roomStates.set(dst,savedRoom(r));
    world.rooms.delete(dst);
  }
}