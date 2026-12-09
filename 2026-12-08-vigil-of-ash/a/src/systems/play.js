import { makeRng } from '../core/math.js';
import { neutralCommand } from '../core/input.js';
import { ACTORS, LAYERS, REGALIA, WEAPONS } from '../data/codex.js';
import { productionAtlas, TERRACE } from '../data/production.js';
import { CHECKPOINTS, ENCOUNTERS, WAVES } from '../data/encounters.js';
import { openRoom, findLandmark, streamAround, applyRoomChange } from '../world/rooms.js';
import { attachmentPose, spawnMachines, stepMachines } from '../world/machinery.js';
import { moveBody } from '../world/physics.js';
import { createRegistry, spawnActor, retireActor, beginActorTick, indexHurtboxes, createEvents } from '../entities/actors.js';
import { spawnHunter, stepHunterIntent, moveHunter, finishHunterPose, restoreHunter } from '../entities/hunter.js';
import { createArsenal, stepChain, weaponSweeps, stepProjectiles } from './weapons.js';
import { wakeEncounter, stepWaves, chooseFoeIntents, moveFoes, collectFoeAttacks } from '../ai/foes.js';
import { beginHeirEncounter, stepHeir, collectHeirAttacks } from '../ai/sovereign.js';
import { resolveAttacks, resolveTouch, collectDrops, advanceDamageStates, dispatchConsequences } from './combat.js';

const VERSION=2;
const idOf=v=>typeof v==='string'?v:v?.id;
const list=v=>v==null?[]:v instanceof Set?[...v]:Array.isArray(v)?v:[v];
const located=p=>Number.isFinite(p?.x)&&Number.isFinite(p?.y);
const point=p=>Array.isArray(p)?{x:p[0],y:p[1]}:p;
const vigils=Object.values(CHECKPOINTS);
let defaultAtlas;

function clone(v,seen=new Map()) {
  if(v==null||typeof v!=='object')return v;
  if(seen.has(v))return seen.get(v);
  if(ArrayBuffer.isView(v))return v.slice();
  const out=Array.isArray(v)?[]:v instanceof Set?new Set():v instanceof Map?new Map():{};
  seen.set(v,out);
  if(v instanceof Set)for(const x of v)out.add(clone(x,seen));
  else if(v instanceof Map)for(const [k,x] of v)out.set(clone(k,seen),clone(x,seen));
  else for(const k of Object.keys(v))if(typeof v[k]!=='function')out[k]=clone(v[k],seen);
  return out;
}
function eventsFrom(offset=0) {
  const q=createEvents();
  if(offset) {
    const push=q.push,get=Object.getOwnPropertyDescriptor(q,'sequence').get;
    q.push=r=>{const e=push(r);e.seq+=offset;return e;};
    Object.defineProperty(q,'sequence',{get:()=>offset+get.call(q)});
  }
  return q;
}
function entryOf(atlas,requested) {
  const e=typeof requested==='string'?{checkpoint:requested}:requested?.entry??requested??{};
  const cp=CHECKPOINTS[idOf(e.checkpoint??e.checkpointId)];
  const room=idOf(e.room)??e.roomId??cp?.room??vigils[0].room;
  if(!atlas.rooms.has(room))throw new RangeError(`Unknown entry room ${room}`);
  const fallback=cp??vigils.find(v=>v.room===room)??vigils[0];
  return {...e,room,checkpoint:fallback.id,landmark:e.landmark??(fallback.room===room?fallback.landmark:undefined),
    facing:e.facing??fallback.facing??1,hp:e.hp??ACTORS.hunter.hp,charge:e.charge??REGALIA.charge.starting,
    secondary:WEAPONS.order.includes(e.secondary)?e.secondary:WEAPONS.order[0]};
}
function feet(s,e) {
  const direct=point(e.foot??e.position);
  if(located(direct))return direct;
  if(e.support&&e.local) {
    const pin=attachmentPose(s.machines,{machine:e.support,...e.local});
    if(!pin)throw new Error(`Unknown entry support ${e.support}`);
    return pin;
  }
  if(located(e))return e;
  if(e.landmark??e.at)return findLandmark(s.room,e.landmark??e.at);
  const p=s.room.landmarkMap.values().next().value;
  if(!located(p))throw new Error(`Missing entry foot in ${s.room.id}`);
  return p;
}
function roomRecord(r) {
  const a=r.state;
  return {revision:a.revision,flags:[...a.flags],openedPassages:[...a.openedPassages],destroyed:[...a.destroyed],
    claimed:[...a.claimed],collected:[...a.collected],fired:[...a.fired],
    glass:Object.fromEntries([...a.glass].map(([id,x])=>[id,x===true?true:[...x]]))};
}
const scratch=new Set(['id','tuning','active','box','hurtBounds','sweptBounds','worldBoxes',
  '_boxPool','_oldBoxes','_mark','indexMask']);
function actorRecord(a) {
  const fields={};
  for(const k of Object.keys(a))if(!scratch.has(k))fields[k]=a[k];
  return {runtimeId:a.id,fields:clone(fields),previousBoxes:clone(a._oldBoxes)};
}
function readActor(r,rec) {
  const f=rec.fields,a=spawnActor(r,{runtimeId:rec.runtimeId,group:f.group,kind:f.kind,w:f.w,h:f.h,x:f.x,y:f.y});
  Object.assign(a,clone(f));a._oldBoxes=clone(rec.previousBoxes);return a;
}
const changing=['state','stateTick','enabled','visible','frozenAt','clockOffset','load','pendingLoad','stress','dropY','dropV','dropTurn'];
const vectors=['a','b','prevA','prevB','normal','prevNormal','velocityA','velocityB','bounds'];
const scalars=['active','dx','dy','vx','vy'];
const select=(v,keys)=>Object.fromEntries(keys.map(k=>[k,v[k]]));
const pose=p=>({...select(p,['x','y','turn','scale','vx','vy']),matrix:{...p.matrix}});
function mechanisms(set) {
  const pair=m=>({id:m.id,current:pose(m.current),previous:pose(m.previous)});
  return {tick:set.tick,lastStep:set.lastStep,revision:set.revision,frames:set.frameOrder.map(pair),
    machines:set.list.map(m=>({...pair(m),...select(m,changing),local:{...m.local},prevLocal:{...m.prevLocal},
      faces:m.faces.map(f=>clone(select(f,[...scalars,...vectors])))}))};
}
function bindRoom(s,room,saved=null,tick=0) {
  s.room=s.world.room=room;s.world.rooms.set(room.id,room);room.machineTick=saved?.tick??tick;
  const set=s.machines=spawnMachines(room);
  function poses(q,rec) {
    for(const k of ['previous','current']) {
      const {matrix,...fields}=rec[k];Object.assign(q[k],fields);Object.assign(q[k].matrix,matrix);
    }
    q.current.previousMatrix=q.previous.matrix;
  }
  if(saved) {
    Object.assign(set,select(saved,['tick','lastStep','revision']));
    for(const v of saved.frames)poses(set.frames.get(v.id),v);
    for(const v of saved.machines) {
      const m=set.byId.get(v.id);poses(m,v);Object.assign(m,select(v,changing));
      Object.assign(m.local,v.local);Object.assign(m.prevLocal,v.prevLocal);
      v.faces.forEach((data,i)=>{
        const f=m.faces[i];Object.assign(f,select(data,scalars));
        for(const k of vectors)Object.assign(f[k],data[k]);
      });
    }
    set.sampleAlpha=NaN;
  }
  s.space={room,machines:set,registry:s.registry};
}
function mergedFlags(s,id) {
  const past=s.world.roomStates.get(id)??{};
  return {...past,flags:new Set([...s.flags,...list(past.flags)]),
    openedPassages:new Set([...s.openedPassages,...list(past.openedPassages)])};
}
function stream(s) {
  s.world.flags={flags:s.flags,openedPassages:s.openedPassages};streamAround(s.world,s.hunter,200);
}
function visit(s) {
  if(!s.visited.has(s.room.id)){
    s.visited.add(s.room.id);s.events.emit('visit',{id:s.room.id,roomId:s.room.id});
  }
}
function placeObject(s,a,p) {
  const m=s.room.framePose(p.frame??'room',1).matrix;
  a.x=m.e+m.a*p.x+m.c*p.y;a.y=m.f+m.b*p.x+m.d*p.y;
}
function furnish(s) {
  const room=s.room;
  for(const b of room.spec.breakables) {
    if(room.destroyed.has(b.id))continue;
    const model=ACTORS[b.kind],box=room.compiled.changeBounds.get(b.id),hp=b.hp??b.durability??model?.hp??1;
    const a=spawnActor(s.registry,{...b,group:'breakables',socketId:b.id,roomId:room.id,
      w:box?.w??model?.w??8,h:box?.h??model?.h??15,hp,maxHp:hp});
    placeObject(s,a,b);a.prevX=a.x;a.prevY=a.y;
  }
  for(const p of [...room.spec.pickups??[],...room.spec.items??[],
    ...room.spec.spawns.filter(p=>p.group==='items'||p.kind==='pickup')]) {
    const item=p.item??p.kind,unique=!!REGALIA[item]?.unique,pickupId=unique?`regalia/${item}`:`socket/${p.id}`;
    if(!room.state.collected.has(pickupId)&&!(unique&&s.regalia.has(item)))
      spawnActor(s.registry,{...p,kind:item,item,group:'items',pickupId,unique,placed:true,
        hittable:false,roomId:room.id,sourceId:p.id});
  }
}

/* An entrant is not a boss snapshot. In particular entry.hp is the
 * hunter’s 24 HP, below the Heir’s fracture threshold of 30. Never pass
 * the hunter’s foot, health, facing or checkpoint into boss admission. */
function royal(s) {
  if(s.boss||s.cleared||!s.room.spec.arena)return;
  const model=ACTORS.heir,arena=s.room.spec.arena,spawn=s.room.socketMap.get(arena.spawn);
  const boss=beginHeirEncounter(s,{room:s.room.id,landmark:arena.spawn,window:arena.window,
    x:spawn.x,y:spawn.y,facing:spawn.facing,hp:model.hp,maxHp:model.hp});
  if(!s.boss&&boss?.kind==='heir')s.boss=boss;
}
function base(resources,atlas,seed,capacities) {
  return {resources,atlas,seed:seed>>>0,rng:makeRng(seed),registry:createRegistry(capacities),events:eventsFrom(),
    world:{atlas,rooms:new Map(),roomStates:new Map(),flags:null,room:null},room:null,space:null,machines:null,
    hunter:null,boss:null,tick:0,simTick:0,hitStop:0,slowTicks:0,slowCredit:0,timeScale:1,frozen:false,cut:0,
    portalLock:0,respawnTicks:0,cleared:false,clearTick:null,checkpoint:null,vigil:null,flags:new Set(),
    openedPassages:new Set(),regalia:new Set(),visited:new Set(),discoveries:new Set(),foeScores:{live:[],serial:0},
    sleepers:new Map(),milestones:[],pendingDrops:[],consequenceSeq:-1,buffered:null,lastCommand:neutralCommand(),entry:null};
}
export function createSession(resources={},entry={},seed=0x1991) {
  const atlas=resources.atlas??(defaultAtlas??=productionAtlas()),e=entryOf(atlas,entry);
  const s=base(resources,atlas,seed,resources.capacities);s.entry=clone(e);
  for(const k of ['flags','openedPassages','regalia','visited','discoveries'])
    for(const v of list(k==='visited'?e.visited??e.visitedRooms:e[k]))if(typeof v==='string')s[k].add(v);
  for(const id of [...s.openedPassages,...s.discoveries])s.flags.add(id);
  s.cleared=e.cleared===true;if(s.cleared)s.flags.add('unsealed-sky');
  s.checkpoint=e.checkpoint;s.vigil={id:e.checkpoint,secondary:e.secondary,charge:e.charge};
  bindRoom(s,openRoom(atlas,e.room,mergedFlags(s,e.room)),null,e.machineTick??0);
  spawnHunter(s,{...e,foot:feet(s,e)});furnish(s);visit(s);
  for(const ref of list(e.encounters)){
    const id=idOf(ref);if(ENCOUNTERS[id]?.kind==='boss')royal(s);else wakeEncounter(s,id);
  }
  if(e.boss===true)royal(s);
  if(s.cleared&&s.room.spec.arena)applyRoomChange(s.room,{kind:'shatter',id:s.room.spec.arena.window});
  indexHurtboxes(s.registry);stream(s);return s;
}
function park(s) {
  const r=s.registry,room=s.room,residents=r.list.filter(a=>a!==s.hunter);
  s.sleepers.set(room.id,{machines:mechanisms(s.machines),actors:residents.map(actorRecord),bossId:s.boss?.id??null});
  s.world.roomStates.set(room.id,roomRecord(room));
  for(const a of residents)retireActor(r,a);
  s.boss=null;
}
function unpark(s,id) {
  const saved=s.sleepers.get(id);
  bindRoom(s,openRoom(s.atlas,id,mergedFlags(s,id)),saved?.machines);
  if(saved) {
    for(const rec of saved.actors){
      const a=rec.fields;
      if(a.unique&&s.regalia.has(a.item)||a.group==='breakables'&&s.room.destroyed.has(a.socketId))continue;
      readActor(s.registry,rec);
    }
    s.boss=s.registry.byId.get(saved.bossId)??null;s.sleepers.delete(id);
  } else furnish(s);
  if(s.cleared&&s.room.spec.arena)applyRoomChange(s.room,{kind:'shatter',id:s.room.spec.arena.window});
}
function landAt(s,p,facing,carry) {
  const h=s.hunter;
  h.x=h.prevX=p.x;h.y=h.prevY=p.y;h.roomId=s.room.id;
  h.support=h.supportFace=null;h.supportVx=h.supportVy=h.supportU=0;h.grounded=h.supportOneWay=false;
  if(!carry)h.vx=h.vy=0;
  h.prevFacing=h.facing=facing<0?-1:1;h._oldBoxes.length=0;
  const q=moveBody(h,{x:0,y:0},s.space);
  h.supportOneWay=!!q.floor?.face.oneWay;h.prevX=h.x;h.prevY=h.y;
  h.entryFoot={x:h.x,y:h.y,room:h.roomId,facing:h.facing};
  h.arsenal=createArsenal(h);stepChain(h.arsenal,h,neutralCommand(),s.space,s.events);
  finishHunterPose(h,q);h.prevPose=h.pose;h.prevAnimTick=h.animTick;indexHurtboxes(s.registry);
}
function traverse(s,d) {
  const old=s.room.id,delay=s.hunter.arsenal.throwCooldown;
  if(old!==d.to.room){park(s);unpark(s,d.to.room);}
  landAt(s,feet(s,d.to),d.to.facing??s.hunter.facing,true);
  s.hunter.arsenal.throwCooldown=delay;s.portalLock=9;s.cut++;
  s.events.emit('portal',{id:d.id,from:old,to:s.room.id,roomId:s.room.id,x:s.hunter.x,y:s.hunter.y});visit(s);
}
export function checkpointRecord(s) {
  return {kind:'checkpoint',id:s.checkpoint,charge:s.vigil?.charge??s.hunter.charge,
    secondary:s.vigil?.secondary??s.hunter.secondary};
}
export function enterCheckpoint(s,id=s.checkpoint) {
  const cp=CHECKPOINTS[id];if(!cp)throw new RangeError(`Unknown checkpoint ${id}`);
  park(s);
  for(const [rid,rec] of s.world.roomStates) {
    const spec=s.atlas.specs.get(rid);rec.claimed=[];
    const reset=new Set(spec.triggers.filter(t=>t.kind==='boss'||t.kind==='wave'||ENCOUNTERS[t.target]||WAVES[t.target]).map(t=>t.id));
    rec.fired=rec.fired.filter(k=>!reset.has(k));
    if(spec.arena&&!s.cleared)delete rec.glass[spec.arena.window];
  }
  for(const r of s.sleepers.values()) {
    r.actors=r.actors.filter(a=>['items','breakables'].includes(a.fields.group));r.machines=null;r.bossId=null;
  }
  s.world.rooms.clear();s.foeScores.live.length=0;unpark(s,cp.room);
  const p=feet(s,cp),h=s.hunter,e=s.vigil?.id===id?s.vigil:null;
  restoreHunter(h,{...cp,checkpoint:id,room:s.room,foot:p,hp:cp.respawn.hp,invulnTicks:cp.respawn.invulnerable,
    secondary:e?.secondary??h.secondary,charge:Math.max(cp.respawn.minCharge,e?.charge??REGALIA.charge.starting)});
  s.checkpoint=id;s.vigil={id,charge:h.charge,secondary:h.secondary};landAt(s,p,cp.facing,false);
  s.hitStop=s.slowTicks=s.slowCredit=s.respawnTicks=0;s.timeScale=1;s.frozen=false;s.portalLock=8;s.buffered=null;s.cut++;
  s.events.emit('respawn',{checkpoint:id,actorId:h.id,roomId:cp.room,x:h.x,y:h.y});visit(s);stream(s);
}
function crosses(h,b) {
  const gaps=(x,y,w,height)=>[x+w/2-b.x,b.x+b.w-x+w/2,y-b.y,b.y+b.h-y+height];
  const a=gaps(h.prevX,h.prevY,h.prevW,h.prevH),c=gaps(h.x,h.y,h.w,h.h);
  let l=0,r=1;
  for(let i=0;i<4;i++){
    if(a[i]<0&&c[i]<0)return false;
    if(a[i]<0)l=Math.max(l,-a[i]/(c[i]-a[i]));
    if(c[i]<0)r=Math.min(r,a[i]/(a[i]-c[i]));
  }
  return l<=r;
}
function sensors(s) {
  const h=s.hunter,room=s.room;if(!h.alive)return;
  let door;
  for(const tile of room.compiled.tiles) {
    if(tile.kind!=='trigger'&&tile.kind!=='portal')continue;
    const t=tile.spec,id=t.target;
    if(!crosses(h,tile.bounds)||t.requires&&!s.flags.has(t.requires))continue;
    if(tile.kind==='portal'){
      if(!s.portalLock&&(h.x-h.prevX||h.command.moveX)*t.direction>0&&!door)door=t;
      continue;
    }
    if(t.once!==false&&room.state.fired.has(t.id))continue;
    if(t.kind==='boss')royal(s);
    else if(t.kind==='checkpoint'){
      s.checkpoint=h.checkpoint=id;s.vigil={id,charge:h.charge,secondary:h.secondary};
      s.events.emit('checkpoint',{...checkpointRecord(s),roomId:room.id,x:h.x,y:h.y});
    } else if(t.kind==='discovery') {
      if(!s.discoveries.has(id))s.events.emit('discovery',{id,roomId:room.id,x:h.x,y:h.y});
    } else continue;
    if(t.once!==false)applyRoomChange(room,{kind:'trigger',id:t.id});
  }
  dispatchConsequences(s);
  if(door&&!(s.boss?.shattered&&!s.boss.deathComplete))traverse(s,door);
}
const edges=['jumpPressed','jumpReleased','strikePressed','strikeReleased','secondaryPressed','secondaryReleased','switchPressed'];
function commandFor(old,input) {
  const c={...neutralCommand(),...input,sweep:clone(input.sweep??[]),strikeAim:clone(input.strikeAim)};
  if(old){
    for(const k of edges)c[k]||=old[k];
    if(old.strikePressed&&!input.strikePressed)c.strikeAim=clone(old.strikeAim);
    c.sweep=[...old.sweep,...c.sweep].slice(-32);c.axeExposure||=old.axeExposure;
  }
  return c;
}
function due(s) {
  if(s.hitStop>0){s.hitStop--;return false;}
  if(s.slowTicks>0){
    s.slowTicks--;s.slowCredit+=s.timeScale;
    if(s.slowCredit<1&&s.slowTicks)return false;
    s.slowCredit=Math.max(0,s.slowCredit-1);
    if(!s.slowTicks){s.timeScale=1;s.slowCredit=0;}
  }
  return true;
}
function result(s,advanced,cut) {
  dispatchConsequences(s);
  const milestones=s.milestones;s.milestones=[];
  return {tick:s.tick,simTick:s.simTick,advanced,frozen:s.frozen,cut:s.cut!==cut,roomId:s.room.id,
    milestones,events:s.events.drain()};
}
function stageFacts(s,c) {
  const arena=s.room.spec.arena;
  if(arena&&s.boss?.shattered)applyRoomChange(s.room,{kind:'shatter',windowId:arena.window});
  for(const e of s.events.events) {
    if(arena&&e.type==='glassBreak') {
      const p=s.room.spec.props.find(p=>p.id===arena.window);
      applyRoomChange(s.room,{kind:'shatter',windowId:arena.window});
      // Fragment recipes are relative to the window sill, not the boss foot.
      Object.assign(e,{windowId:p.id,x:p.x,y:p.y,shake:3.6});
    }
    if(e.type==='throw'&&e.weapon==='axe'&&c.axeExposure&&!s.slowTicks) {
      s.timeScale=.38;s.slowCredit=0;s.slowTicks=106;
    }
  }
}
function finale(s,c) {
  if(!s.cleared)return;
  s.flags.add('unsealed-sky');
  // The tableau is a real walkable terrace, entered after the last fire
  // cue. Manual play can also walk through the now-unsealed eastern door.
  if(!c.curtainCall||!s.room.spec.arena||s.clearTick==null||
      s.simTick-s.clearTick<20||!s.atlas.rooms.has(TERRACE))return;
  const seal=s.registry.items.find(a=>a.item==='seal');
  const prize=seal&&actorRecord(seal);
  if(seal)retireActor(s.registry,seal);
  traverse(s,{id:'dais-door',to:{room:TERRACE,landmark:'outer-door',facing:1}});
  if(prize) {
    const a=readActor(s.registry,prize),p=findLandmark(s.room,'moon-dais');
    a.x=a.prevX=p.x;a.y=a.prevY=p.y;a.vx=a.vy=0;a.placed=true;
    a.support=a.supportFace=null;a.roomId=TERRACE;
  }
}
export function tickSession(s,command=neutralCommand()) {
  const cut=s.cut;s.events.tick=++s.tick;
  const input=commandFor(s.buffered,command);
  if(!due(s)){s.frozen=true;s.buffered=input;return result(s,false,cut);}
  s.frozen=false;s.lastCommand=input;s.buffered=null;s.simTick++;
  if(s.portalLock)s.portalLock--;
  if(s.hunter.dying&&--s.respawnTicks<=0){enterCheckpoint(s);return result(s,true,cut);}
  const r=s.registry,h=s.hunter;
  beginActorTick(r);advanceDamageStates(s);
  for(const m of s.machines.list)if(m.state==='absent'&&m.tune.requireClear&&r.actors.some(a=>
    a.alive&&Math.abs(a.x-m.mount.x)<8+a.w/2&&a.y>m.mount.y&&a.y-a.h<m.mount.y+(m.spec.art?.h??8)))m.pendingLoad=1;
  stepMachines(s.machines,s.machines.tick+1,null,s.events);
  for(const a of r.breakables){const b=s.room.socketMap.get(a.socketId);if(b?.frame)placeObject(s,a,b);}
  stepWaves(s);stepHunterIntent(h,input,s);chooseFoeIntents(s);
  const contact=moveHunter(h,s);moveFoes(s);
  if(s.boss)stepHeir(s.boss,s);
  stepChain(h.arsenal,h,h.command,s.space,s.events);
  const shots=stepProjectiles(r,s.space,s.events);
  for(const p of r.projectiles)if(p.deflectable&&p.ownerId!==h.id){p.layer=LAYERS.SHOT;p.hittable=true;}
  indexHurtboxes(r);
  const strokes=weaponSweeps(h.arsenal,[]);
  strokes.push(...shots,...collectFoeAttacks(s,[]));
  if(s.boss)strokes.push(...collectHeirAttacks(s.boss,[]));
  for(const sw of strokes)if(sw.deflect||sw.pulse&&WEAPONS.relic.stopsHostileShots){
    sw.deflect=true;sw.mask|=LAYERS.SHOT;
  }
  resolveAttacks(s,strokes);resolveTouch(s);finishHunterPose(h,contact);
  stageFacts(s,input);dispatchConsequences(s);collectDrops(s);sensors(s);finale(s,input);stream(s);
  return result(s,true,cut);
}

const keys=['tick','simTick','hitStop','slowTicks','slowCredit','timeScale','frozen','cut','portalLock',
  'respawnTicks','cleared','clearTick','checkpoint','vigil','entry','flags','openedPassages','discoveries',
  'regalia','visited','foeScores','sleepers','buffered','lastCommand','milestones','consequenceSeq','pendingDrops'];
export function snapshotSession(s) {
  const rooms=new Map(s.world.roomStates);
  for(const [id,r] of s.world.rooms)rooms.set(id,roomRecord(r));
  return {version:VERSION,seed:s.seed,rngState:s.rng.state,roomId:s.room.id,state:clone(select(s,keys)),
    rooms:clone(rooms),residentRooms:[...s.world.rooms.keys()],machines:mechanisms(s.machines),
    hunterId:s.hunter.id,bossId:s.boss?.id??null,registry:{capacities:{...s.registry.capacities},
      ...select(s.registry,['nextId','nextAttackId','tick']),list:s.registry.list.map(actorRecord)},
    queue:{next:s.events.sequence,tick:s.events.tick,events:clone(s.events.events)}};
}
export function restoreSession(s,b) {
  if(b?.version!==VERSION||!s.atlas.rooms.has(b.roomId))throw new RangeError('Incompatible session snapshot');
  const q=base(s.resources,s.atlas,b.seed,b.registry.capacities);Object.assign(q,clone(b.state));
  q.rng.state=b.rngState;q.world.roomStates=clone(b.rooms);
  q.world.flags={flags:q.flags,openedPassages:q.openedPassages};
  for(const id of b.residentRooms)if(id!==b.roomId)q.world.rooms.set(id,openRoom(q.atlas,id,mergedFlags(q,id)));
  bindRoom(q,openRoom(q.atlas,b.roomId,mergedFlags(q,b.roomId)),b.machines);
  q.registry.tick=b.registry.tick;b.registry.list.forEach(rec=>readActor(q.registry,rec));
  q.registry.nextId=b.registry.nextId;q.registry.nextAttackId=b.registry.nextAttackId;
  q.hunter=q.registry.byId.get(b.hunterId);q.boss=q.registry.byId.get(b.bossId)??null;
  if(q.hunter?.kind!=='hunter'||b.bossId!=null&&q.boss?.kind!=='heir')throw new Error('Snapshot lost principal');
  q.events=eventsFrom(b.queue.next);q.events.tick=b.queue.tick;q.events.events.push(...clone(b.queue.events));
  indexHurtboxes(q.registry);Object.assign(s,q);
}