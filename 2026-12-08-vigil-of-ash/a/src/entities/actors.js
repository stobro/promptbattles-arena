import { ACTORS, LAYERS } from '../data/codex.js';

/*
 * Registry ownership
 * ------------------
 * Every admitted thing has a numeric, monotonically allocated runtime id.
 * A bell, e.g., can be at socket 'west-taper' in two sessions: its socket
 * name is NOT a global runtime id. Only serializable IDs should escape
 * into AI targets, delayed events and weapon hit sets. Records are pooled
 * and can represent a different actor after retirement.
 *
 * list is the creation-ordered live set. actors/projectiles/items/
 * breakables are creation-ordered subsets. byId indexes the entire set.
 * Resolve queued damage BEFORE retiring the struck record, or copy its
 * material, foot and pose into the event.
 *
 * Actor and Body are the SAME record: x,y at the soles; w,h the live box,
 * prevX/Y/W/H the previous completed pose. A caller changing room or
 * teleporting an actor must reset its previous pose too. The registry
 * doesn't move anything, apply damage or decrement AI state timers.
 *
 * hurtboxes = null: use the body rectangle.
 * hurtboxes = []: no receptor at all (e.g. an unlit boss weak point).
 * Other entries: {id?,x,y,w,h,layer?,material?,mirror?,enabled?}, offsets
 * from the facing-right sole to the hurtbox's TOP LEFT. With mirror:false
 * the offsets already use world-facing axes. space:'room' means absolute
 * room coordinates, useful for sockets of an articulated boss.
 *
 * indexHurtboxes is the publication barrier after locomotion and pose
 * changes. Spatial queries in a combat pass see that one pose even when
 * damage assigns next tick's knockback. Change a body's shape/pose and
 * call indexHurtboxes again if a second, distinct pass needs new bounds.
 */

const finite=Number.isFinite;
const num=(...values)=>{
  for(const v of values) if(finite(v)) return v;
  return 0;
};
const own=(o,k)=>o!=null && Object.prototype.hasOwnProperty.call(o,k);
const groups=['actors','projectiles','items','breakables'];
const defaults={actors:96,projectiles:144,items:96,breakables:128};
const CELL=48;
const MAX_BINS=96;

const missileKinds=new Set(['blade','axe','relic','fallingPane','shock']);
const breakKinds=new Set(['candle','falseWall','heraldicWall','breakable']);
const itemKinds=new Set(['tithe','purse','clasp','draught','seal','pickup','item']);

const singular={
  actor:'actors',projectile:'projectiles',item:'items',pickup:'items',breakable:'breakables',
  actors:'actors',projectiles:'projectiles',items:'items',breakables:'breakables'
};

function groupFor(spec,kind) {
  const explicit=spec.group ?? spec.category;
  if(own(singular,explicit)) return singular[explicit];
  if(explicit==='foe' || explicit==='hunter' || explicit==='boss') return 'actors';
  if(spec.projectile===true || missileKinds.has(kind)) return 'projectiles';
  if(spec.breakable===true || spec.onBreak || breakKinds.has(kind)) return 'breakables';
  if(spec.item!=null || itemKinds.has(kind)) return 'items';
  return 'actors';
}

function layerFor(kind,group,model,spec) {
  if(finite(spec.layer)) return spec.layer;
  if(finite(model.layer)) return model.layer;
  if(group==='breakables') return LAYERS.BREAKABLE;
  if(group==='items') return LAYERS.PICKUP ?? LAYERS.ITEM ?? LAYERS.SENSOR;
  if(group==='projectiles') return LAYERS.PROJECTILE ?? LAYERS.MISSILE ?? LAYERS.NONE;
  if(kind==='hunter') return LAYERS.HUNTER ?? LAYERS.PLAYER;
  if(kind==='heir' && LAYERS.BOSS!=null) return LAYERS.BOSS;
  return LAYERS.FOE ?? LAYERS.ENEMY;
}

function copy(v) {
  if(v===null || typeof v!=='object') return v;
  if(Array.isArray(v)) return v.map(copy);
  if(v instanceof Set) return new Set(v);
  if(v instanceof Map) return new Map([...v].map(([k,n])=>[k,copy(n)]));
  if(ArrayBuffer.isView(v) && typeof v.slice==='function') return v.slice();
  const out=Object.create(Object.getPrototypeOf(v)===null?null:Object.prototype);
  for(const k of Object.keys(v)) out[k]=copy(v[k]);
  return out;
}

function bounds() { return {x:0,y:0,w:0,h:0}; }

function assignBox(r,x,y,w,h) {
  r.x=x;r.y=y;r.w=w;r.h=h;
  return r;
}

function cloneInto(r,b) {return assignBox(r,b.x,b.y,b.w,b.h);}

function unionInto(r,a,b) {
  const x=Math.min(a.x,b.x),y=Math.min(a.y,b.y);
  return assignBox(r,x,y,Math.max(a.x+a.w,b.x+b.w)-x,
    Math.max(a.y+a.h,b.y+b.h)-y);
}

// Closed rather than strict broad-phase. A tip ending exactly on the
// outside of a vambrace must reach the narrow-phase segment test.
function meets(a,b) {
  return a.x<=b.x+b.w && a.x+a.w>=b.x &&
    a.y<=b.y+b.h && a.y+a.h>=b.y;
}

function binRange(b) {
  return {
    l:Math.floor(b.x/CELL),r:Math.floor((b.x+b.w)/CELL),
    t:Math.floor(b.y/CELL),b:Math.floor((b.y+b.h)/CELL)
  };
}

function eachBin(range,cb) {
  for(let j=range.t;j<=range.b;j++)
    for(let i=range.l;i<=range.r;i++) cb(`${i},${j}`);
}

function serial(r,key) {
  const id=r[key];
  if(!Number.isSafeInteger(id) || id<=0 || id===Number.MAX_SAFE_INTEGER)
    throw new RangeError(`Mournglass exhausted ${key}`);
  r[key]=id+1;
  return id;
}

export function createRegistry(capacities={}) {
  const cap={},free={};
  for(const k of groups) {
    const n=typeof capacities==='number'?capacities:capacities?.[k] ?? defaults[k];
    if(!Number.isSafeInteger(n) || n<0) throw new RangeError(`Invalid capacity for ${k}`);
    cap[k]=n;
    free[k]=[];
  }
  const r={
    capacities:Object.freeze(cap),pool:free,
    list:[],actors:[],projectiles:[],items:[],breakables:[],byId:new Map(),
    nextId:1,nextAttackId:1,tick:0,
    buckets:new Map(),bucketPool:[],oversize:[],queryStamp:0,dirty:true,
    revision:0
  };
  /*
   * The token, not the weapon kind or animation tick, identifies one
   * attack. Assign the token to the lash/flight. A returning axe can
   * keep the original token; a deliberate second swing gets a new one.
   * The target set stores runtime IDs, never bucket indices.
   */
  r.newAttack=owner=>{
    const id=serial(r,'nextAttackId');
    const a=typeof owner==='number'?r.byId.get(owner):owner;
    if(a && r.byId.get(a.id)===a) a.attackId=id;
    return {id,ownerId:a?.id ?? (typeof owner==='number'?owner:null),hits:new Set()};
  };
  return r;
}

function freshRecord() {
  return {
    box:bounds(),sweptBounds:bounds(),hurtBounds:bounds(),worldBoxes:[],
    _boxPool:[],_oldBoxes:[],_mark:0
  };
}

const internal=new Set(['id','runtimeId','worldBoxes','box','hurtBounds','sweptBounds',
  '_boxPool','_oldBoxes','_mark','active','group','tuning']);

/*
 * The survey can supply immutable tuning; the instance owns its mutable
 * AI data, cooldowns, loot state and sockets. Don't share a Set or a
 * patrol object between the reel and a suspended manual session.
 *
 * For snapshot restoration only, runtimeId requests a specific ID.
 * Restore nextId/nextAttackId from the snapshot AFTER admitting records.
 * In ordinary spawns even a numeric spec.id is a source ID, not a handle.
 */
export function spawnActor(registry,spec) {
  if(!spec || typeof spec!=='object') throw new TypeError('Missing actor specification');
  const kind=spec.kind ?? 'actor',group=groupFor(spec,kind);
  if(registry[group].length>=registry.capacities[group])
    throw new RangeError(`Actor pool full: ${group}`);

  const model=own(ACTORS,kind)?ACTORS[kind]:{};
  const live=spec.body ?? {},body=model.body ?? model.collider ?? model;
  const size=group==='items'?[8,10]:group==='projectiles'?[4,4]:
    group==='breakables'?[8,15]:[12,28];
  const width=num(spec.w,live.w,live.width,spec.width,body.w,body.width,
    finite(body.halfWidth)?2*body.halfWidth:undefined, size[0]);
  const height=num(spec.h,live.h,live.height,spec.height,body.h,body.height,
    body.standHeight,body.standH,size[1]);
  if(!(width>0 && height>0)) throw new RangeError(`Invalid body dimensions: ${kind}`);

  let id;
  if(spec.runtimeId!=null) {
    id=spec.runtimeId;
    if(!Number.isSafeInteger(id) || id<=0 || id>=Number.MAX_SAFE_INTEGER || registry.byId.has(id))
      throw new RangeError(`Invalid restored actor id: ${id}`);
    registry.nextId=Math.max(registry.nextId,id+1);
  } else id=serial(registry,'nextId');

  const a=registry.pool[group].pop() ?? freshRecord();
  for(const [key,v] of Object.entries(spec)) {
    if(!internal.has(key)) a[key]=copy(v);
  }

  a.id=id;
  a.sourceId=spec.sourceId ?? spec.socketId ?? spec.id ?? null;
  a.socketId=spec.socketId ?? (typeof spec.id==='string'?spec.id:null);
  a.group=group;a.kind=kind;a.tuning=model;
  a.active=true;a.alive=spec.alive!==false;
  a.layer=layerFor(kind,group,model,spec) ?? LAYERS.NONE;
  a.faction=spec.faction ?? model.faction ??
    (kind==='hunter'?'hunter':group==='actors'?'foe':'neutral');
  a.factionMask=num(spec.factionMask,model.factionMask,a.layer);
  a.material=spec.material ?? model.material ??
    (group==='breakables'?(kind==='candle'?'wax':'stone'):null);

  a.x=num(spec.x,live.x);a.y=num(spec.y,live.y);
  a.w=width;a.h=height;
  a.standHeight=num(spec.standHeight,spec.standH,body.standHeight,body.standH,body.h,height);
  a.crouchHeight=num(spec.crouchHeight,spec.crouchH,body.crouchHeight,body.crouchH,height);
  a.vx=num(spec.vx,live.vx);a.vy=num(spec.vy,live.vy);
  a.prevX=num(spec.prevX,a.x);a.prevY=num(spec.prevY,a.y);
  a.prevW=num(spec.prevW,a.w);a.prevH=num(spec.prevH,a.h);
  a.facing=spec.facing<0?-1:1;
  a.prevFacing=spec.prevFacing ?? a.facing;
  a.grounded=!!spec.grounded;
  a.support=spec.support ?? null;
  a.supportFace=spec.supportFace ?? null;
  a.supportU=num(spec.supportU,.5);
  a.supportVx=num(spec.supportVx);a.supportVy=num(spec.supportVy);
  a.weight=num(spec.weight,model.weight,1);
  a.dropTicks=num(spec.dropTicks);

  a.maxHp=num(spec.maxHp,model.hp,spec.hp,1);
  a.hp=num(spec.hp,a.maxHp);
  a.state=spec.state ?? 'idle';a.pose=spec.pose ?? a.state;
  a.prevPose=spec.prevPose ?? a.pose;
  a.age=num(spec.age);a.stateTick=num(spec.stateTick);
  a.animTick=num(spec.animTick);a.prevAnimTick=num(spec.prevAnimTick,a.animTick);
  a.flashTicks=num(spec.flashTicks);a.invulnTicks=num(spec.invulnTicks);
  a.attackId=num(spec.attackId);
  a.hitIds=new Set(spec.hitIds ?? []);
  a.hittable=spec.hittable!==false;
  a.hurtboxes=spec.hurtboxes==null?null:copy(spec.hurtboxes);
  a.bornTick=num(spec.bornTick,registry.tick);
  a._mark=0;

  registry.byId.set(id,a);
  registry.list.push(a);
  registry[group].push(a);
  publish(a);
  registry.dirty=true;
  return a;
}

function remove(list,a) {
  const i=list.indexOf(a);
  if(i>=0) list.splice(i,1);
}

export function retireActor(registry,id) {
  const key=typeof id==='object'?id?.id:id;
  const a=registry.byId.get(key);
  if(!a || (typeof id==='object' && id!==a)) return;
  const group=a.group;
  registry.byId.delete(key);
  remove(registry.list,a);remove(registry[group],a);
  // Drop references to assemblies, routes, attack instances or a previous
  // room. Retain ONLY spatial scratch storage, never the last AI's fields.
  a._boxPool.push(...a.worldBoxes);
  a.worldBoxes.length=0;
  a._oldBoxes.length=0;
  for(const h of a._boxPool) {
    h.source=null;h.id=null;h.material=null;
  }
  for(const key of Object.keys(a)) {
    if(!['box','sweptBounds','hurtBounds','worldBoxes','_boxPool','_oldBoxes','_mark'].includes(key))
      delete a[key];
  }
  a.active=false;a.alive=false;a.id=0;a._mark=0;
  registry.pool[group].push(a);
  registry.dirty=true;
}

/* The beginning of a tick is also the end of the preceding published
 * pose. Keep last tick's independent weak-point rectangles; merely
 * subtracting actor velocity is wrong on a wrist or a closing mask. */
export function beginActorTick(registry) {
  registry.tick++;
  for(const a of registry.list) {
    publish(a);
    const old=a._oldBoxes;
    for(let j=0;j<a.worldBoxes.length;j++) {
      const h=a.worldBoxes[j],r=old[j] ?? (old[j]=bounds());
      cloneInto(r,h);r.id=h.id;
    }
    old.length=a.worldBoxes.length;
    a.prevX=a.x;a.prevY=a.y;a.prevW=a.w;a.prevH=a.h;
    a.prevFacing=a.facing;a.prevPose=a.pose;a.prevAnimTick=a.animTick;
    a.age++;a.animTick++;
    // stateTick belongs to the state machine; hit-stop may deliberately
    // leave it unchanged while the entity's age continues to increase.
  }
  registry.dirty=true;
}

function receptor() {
  return {
    id:null,x:0,y:0,w:0,h:0,layer:0,source:null,material:null,
    multiplier:1,previous:bounds(),swept:bounds()
  };
}

function place(h,s,a,bodyBox=false) {
  if(bodyBox) {
    assignBox(h,a.x-a.w/2,a.y-a.h,a.w,a.h);
    return;
  }
  const r=s.bounds ?? s;
  const w=num(r.w,r.width),height=num(r.h,r.height);
  let x=num(r.x),y=num(r.y);
  if(s.space!=='room' && s.space!=='world') {
    if(s.mirror!==false && a.facing<0) x=-x-w;
    x+=a.x;y+=a.y;
  }
  assignBox(h,x,y,w,height);
}

function publish(a) {
  assignBox(a.box,a.x-a.w/2,a.y-a.h,a.w,a.h);
  const list=a.worldBoxes,parts=a.hurtboxes;
  const bodyBox=parts==null;
  const n=!a.hittable || !a.alive ? 0 : bodyBox?1:parts.length;
  let count=0;
  a.indexMask=0;
  for(let i=0;i<n;i++) {
    const s=bodyBox?null:parts[i];
    if(!bodyBox && (!s || s.enabled===false || s.active===false)) continue;
    const layer=s?.layer ?? a.layer;
    if(!layer) continue;
    const h=list[count] ?? (list[count]=a._boxPool.pop() ?? receptor());
    place(h,s,a,bodyBox);
    if(h.w<=0 || h.h<=0) continue;
    h.id=s?.id ?? (bodyBox?'body':i);
    h.layer=layer;h.source=s;h.material=s?.material ?? a.material;
    h.multiplier=num(s?.multiplier,1);
    const old=a._oldBoxes[count];
    const last=old?.id===h.id?old:a._oldBoxes.find(b=>b.id===h.id);
    if(last) cloneInto(h.previous,last);
    else if(bodyBox) assignBox(h.previous,a.prevX-a.prevW/2,a.prevY-a.prevH,a.prevW,a.prevH);
    else cloneInto(h.previous,h); // newly opened receptor; no phantom sweep from origin
    unionInto(h.swept,h,h.previous);
    if(count===0) {
      cloneInto(a.sweptBounds,h.swept);cloneInto(a.hurtBounds,h);
    } else {
      unionInto(a.sweptBounds,a.sweptBounds,h.swept);unionInto(a.hurtBounds,a.hurtBounds,h);
    }
    a.indexMask|=layer;
    count++;
  }
  while(list.length>count) a._boxPool.push(list.pop());
  if(count===0) {
    assignBox(a.hurtBounds,a.x,a.y,0,0);cloneInto(a.sweptBounds,a.hurtBounds);
  }
}

export function indexHurtboxes(registry) {
  for(const bucket of registry.buckets.values()) {
    bucket.length=0;registry.bucketPool.push(bucket);
  }
  registry.buckets.clear();registry.oversize.length=0;
  for(const a of registry.list) {
    publish(a);
    if(!a.indexMask) continue;
    const range=binRange(a.sweptBounds);
    if((range.r-range.l+1)*(range.b-range.t+1)>MAX_BINS) {
      // A teleported or especially large moving body should cost one
      // extra bounds check, not a long line of empty room buckets.
      registry.oversize.push(a);
    } else {
      eachBin(range,key=>{
        let bucket=registry.buckets.get(key);
        if(!bucket) registry.buckets.set(key,bucket=registry.bucketPool.pop() ?? []);
        bucket.push(a);
      });
    }
  }
  registry.dirty=false;registry.revision++;
}

/*
 * Normal query: exact closed bounds vs current rectangular receptors.
 * With b.swept=true, broad-phase vs unions of previous/current boxes,
 * for the relative-motion capsule solver. One actor appears at most once
 * even if several register panes touch different cells of the query.
 */
export function queryActors(registry,b,mask=-1,out=[]) {
  out.length=0;
  if(!mask || !b) return out;
  if(registry.dirty) indexHurtboxes(registry);
  if(!finite(b.x)||!finite(b.y)||!finite(b.w)||!finite(b.h)||b.w<0||b.h<0) return out;
  let tag=registry.queryStamp=(registry.queryStamp+1)>>>0;
  if(tag===0) {
    for(const a of registry.list) a._mark=0;
    tag=registry.queryStamp=1;
  }
  const field=b.swept?'sweptBounds':'hurtBounds';
  function admit(a) {
    if(a._mark===tag) return;
    a._mark=tag;
    if(!a.active || !a.alive || !a.hittable || !(a.indexMask&mask) || !meets(a[field],b)) return;
    for(const h of a.worldBoxes) {
      if((h.layer&mask) && meets(b.swept?h.swept:h,b)) {out.push(a);return;}
    }
  }
  const range=binRange(b);
  if((range.r-range.l+1)*(range.b-range.t+1)>registry.buckets.size*2+6) {
    registry.list.forEach(admit);
  } else {
    eachBin(range,key=>{registry.buckets.get(key)?.forEach(admit);});
    registry.oversize.forEach(admit);
  }
  out.sort((a,b)=>a.id-b.id);
  return out;
}

/*
 * Delivery order is emission order, including multiple consequences of
 * one impact. A frame with several fixed ticks should drain after EACH
 * tick and concatenate batches. Sequence numbers don't reset on drain.
 * Never recycle an Event while a renderer or audio scheduler can hold it.
 */
export function createEvents() {
  const events=[];
  let sequence=0;
  const q={
    events,tick:0,
    get length(){return events.length;},
    get sequence(){return sequence;},
    push(record) {
      if(!record || typeof record!=='object') throw new TypeError('Invalid game event');
      const type=record.type ?? record.kind;
      if(typeof type!=='string' || !type.length) throw new TypeError('Event needs a type');
      const event={...record,type,kind:record.kind ?? type,tick:record.tick ?? q.tick,seq:sequence++};
      events.push(event);
      return event;
    },
    emit(type,fields={}) {
      return typeof type==='object'?q.push(type):q.push({...fields,type});
    },
    clear(tick=q.tick) {events.length=0;q.tick=tick;},
    drain(out=[]) {
      for(const e of events) out.push(e);
      events.length=0;
      return out;
    },
    [Symbol.iterator]() {return events[Symbol.iterator]();}
  };
  return q;
}