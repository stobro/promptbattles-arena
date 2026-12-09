import { ACTORS, LAYERS } from '../data/codex.js';
import { BOSS_MOVES } from '../data/encounters.js';
import { heirParts, heirSockets, heirDeathPieces } from '../art/sovereign.js';
import { spawnActor } from '../entities/actors.js';
import { applyRoomChange, queryTiles } from '../world/rooms.js';
import { moveBody } from '../world/physics.js';

/*
 * The Many-Paned Heir.
 *
 * The boss IS an actor, not an actor plus a second independently moving
 * illustration. `x,y` are its soles. `parts` are in right-facing sole
 * space. `sockets` and `previousSockets` are in ROOM space; `hurtboxes`
 * use the registry's space:'room' convention. Stamp parts with a single
 * parent mirror. Do not mirror sockets a second time.
 *
 * beginHeirEncounter and stepHeir publish the assembly. indexHurtboxes
 * belongs AFTER that publication. Boss moves publish ordinary AttackSweeps
 * and ordinary 'fallingPane' and 'shock' projectiles. They never modify
 * the hunter's hp. reactHeir receives damage AFTER combat has decided it.
 *
 * On lethal contact a bossLethal event requests the brief presentation
 * slowdown. On the LAST death frame bossDeathEnd admits the seal/clear
 * consequence. Do not clear the stage on the fracture, the last hit, or
 * the first burst of fire.
 */

const MODEL=ACTORS.heir;
const HUNTER=ACTORS.hunter.layer??LAYERS.HUNTER??LAYERS.PLAYER;
const RECEPTOR=MODEL.layer??LAYERS.BOSS??LAYERS.FOE??LAYERS.ENEMY;
const finite=Number.isFinite;
const num=(...xs)=>xs.find(finite)??0;
const abs=Math.abs;
const clamp=(x,l,h)=>Math.max(l,Math.min(h,x));
const mix=(a,b,u)=>a+(b-a)*u;
const point=(x,y)=>({x,y});
const smooth=t=>{t=clamp(t,0,1);return t*t*(3-2*t);};
const sgn=(x,d=1)=>x<0?-1:x>0?1:d;
const norm=s=>String(s??'').toLowerCase().replace(/[^a-z0-9]/g,'');
const spaceOf=s=>s.space??s;
const roomOf=s=>s.room??s.world?.room??spaceOf(s).room;

function send(s,b,type,fields={}) {
  const q=s.events;
  const e={actorId:b.id,bossId:b.id,targetKind:'heir',phase:b.phase,
    roomId:b.roomId,x:b.x,y:b.y-b.h*.48,...fields};
  if(q?.emit) q.emit(type,e);
  else if(q) (q.events??q).push({type,...e});
}

function coordinate(v) {
  if(finite(v?.x) && finite(v?.y)) return v;
  if(Array.isArray(v) && finite(v[0]) && finite(v[1])) return point(v[0],v[1]);
  return null;
}

function integer(v,lo,hi,fallback) {
  return clamp(Math.round(finite(v)?v:fallback),lo,hi);
}

/* ------------ The royal book of gestures ------------ */

// A move has a named gesture for the assembly, a telegraph, a live
// interval and an exposed recovery. Resolve the manuscript once, not for
// every glass shard or every AI tick. Keep IDs intact for heirParts.
const moves=BOSS_MOVES.moves??BOSS_MOVES.attacks??BOSS_MOVES;
const phases=BOSS_MOVES.phases??BOSS_MOVES;
const entrance=BOSS_MOVES.entrance??{};
const fracture=BOSS_MOVES.fracture??BOSS_MOVES.transition??{};
const funeral=BOSS_MOVES.death??{};
const named=new Map();

function catalog(group) {
  if(!group || typeof group!=='object') return;
  for(const [key,v] of Object.entries(group)) {
    if(!v || typeof v!=='object' || Array.isArray(v)) continue;
    named.set(v.id??key,v);
    if(v.moves && v.moves!==group) {
      for(const [k,m] of Object.entries(v.moves)) {
        if(m && typeof m==='object') named.set(m.id??k,m);
      }
    }
  }
}
catalog(moves);
catalog(phases.leaded?.moves??phases.leaded);
catalog(phases.unleaded?.moves??phases.unleaded);

const repertoire={
  sweep:{phase:'leaded',id:'hand-sweep',search:/sweep|benedict|cens|palm|hand|tithe/,
    warn:30,live:23,rest:34,damage:3,kick:3.1},
  rain:{phase:'leaded',id:'falling-panes',search:/pane|rain|hail|shear|shower/,
    warn:28,live:43,rest:31,damage:2,kick:2.1},
  kiln:{phase:'unleaded',id:'kiln-lanes',search:/kiln|lane|flame|litany|furnace/,
    warn:27,live:48,rest:33,damage:3,kick:2.6},
  crown:{phase:'unleaded',id:'crown-genuflection',search:/crown|dive|genuflect/,
    warn:25,live:38,rest:41,damage:3,kick:3.5}
};

function choices(p) {
  const s=phases[p];
  if(!s) return [];
  const list=s.rotation??s.sequence??s.moves??s.patterns??(Array.isArray(s)?s:null);
  if(!list) return [];
  const pairs=Object.entries(list);
  return pairs.map(([k,v])=>{
    const id=typeof v==='string'?v:v?.move??v?.id??k;
    return [id,named.get(id)??(typeof v==='object'?v:{})];
  });
}

function cutPoint(src,keys,fallback) {
  for(const k of keys) if(finite(src?.[k])) return src[k];
  return fallback;
}

function span(v) {
  if(Array.isArray(v) && finite(v[0]) && finite(v[1])) return {from:v[0],to:v[1]};
  if(v && typeof v==='object') {
    const from=num(v.from,v.startTick,v.start,v.at);
    const to=v.to??v.endTick??v.end??(finite(v.ticks)?from+v.ticks:undefined);
    if(finite(to)) return {from,to};
  }
  return null;
}

function makeGesture(family) {
  const def=repertoire[family],ownPhase=choices(def.phase);
  const fits=([id,v])=>def.search.test(norm(id)+' '+norm(v?.pose)+' '+norm(v?.kind));
  const specific=ownPhase.find(fits)??[...named].find(([id,v])=>
    fits([id,v]) && (!v.phase || v.phase===def.phase) &&
    !['entrance','leaded','unleaded','death','fracture'].includes(id));
  const id=specific?.[0]??def.id,src=specific?.[1]??{};
  const timing=src.timing??src;
  const live=span(src.activeWindow??src.active??timing.active);
  const punish=span(src.punishWindow??src.punish??src.exposed);
  const start=integer(live?.from??cutPoint(timing,
    ['windupTicks','telegraphTicks','anticipation','windup','tell'],def.warn),4,180,def.warn);
  const end=integer(live?.to??start+cutPoint(timing,['activeTicks','active'],def.live),
    start+1,start+220,start+def.live);
  const total=integer(cutPoint(timing,['ticks','durationTicks','duration','totalTicks','total'],
    end+cutPoint(timing,['recoveryTicks','recovery'],def.rest)),end+1,end+230,end+def.rest);
  return {
    family,id,pose:src.pose??id,start,end,total,
    exposeStart:integer(punish?.from,0,total-1,end),
    exposeEnd:integer(punish?.to,1,total,total),
    damage:Math.max(1,num(src.damage,def.damage)),
    kick:num(src.knockback?.x,src.knockback,def.kick),
    repeat:Math.max(1,num(src.intervalTicks,src.interval,family==='rain'?12:16))
  };
}

const gestures=Object.fromEntries(Object.keys(repertoire).map(k=>[k,makeGesture(k)]));

function scriptLength(script,fallback) {
  return integer(script.durationTicks??script.duration??script.ticks??script.length,
    1,900,fallback);
}

// A written action may appear in the sequence as {tick,type}, [tick,type],
// or in a named cue table. All these represent integer simulation ticks.
function timeline(script) {
  const seq=script.events??script.cues??script.beats??[];
  const rows=[];
  for(const [key,v] of Object.entries(seq)) {
    if(Array.isArray(v) && finite(v[0]) && typeof v[1]==='string')
      rows.push({at:v[0],type:v[1]});
    else if(typeof v==='object' && v)
      rows.push({...v,at:num(v.tick,v.at,v.from,Number(key)),type:v.event??v.type??v.kind??v.cue});
    else if(finite(v)) rows.push({at:v,type:key});
    else if(typeof v==='string' && finite(Number(key))) rows.push({at:Number(key),type:v});
  }
  return rows.filter(r=>typeof r.type==='string').sort((a,b)=>a.at-b.at);
}

const inCues=timeline(entrance),crackCues=timeline(fracture),outCues=timeline(funeral);
const duration=(script,rows,d)=>Math.max(scriptLength(script,d),...rows.map(r=>r.at+1));
const IN=duration(entrance,inCues,101);
const CRACK=duration(fracture,crackCues,38);
const OUT=duration(funeral,outCues,117);

function beat(rows,type,backup,len) {
  return integer(rows.find(q=>norm(q.type)===norm(type))?.at,0,len-1,
    clamp(Math.round(backup),0,len-1));
}

const BREAK=beat(inCues,'glassBreak',num(entrance.breakTick,entrance.shatterTick,IN*.36),IN);
const SETTLE=beat(inCues,'heelImpact',num(entrance.landTick,IN*.75),IN);
const CINDERS=beat(outCues,'robeBurn',OUT*.36,OUT);
const CROWN=beat(outCues,'crownFall',OUT*.73,OUT);

function written(s,b,rows,handled) {
  for(const r of rows) {
    if(r.at===b.stateTick && !handled.includes(r.type)) {
      send(s,b,r.type,{move:b.move,scoreTick:r.at});
    }
  }
}

/* ------------ Scene registration ------------ */

function ground(s,x,ref) {
  const room=roomOf(s),tiles=queryTiles(room,{x:x-.5,y:-48,w:1,h:room.height+126},
    LAYERS.SOLID|LAYERS.ONEWAY,[]);
  let y=ref,best=Infinity;
  for(const t of tiles) for(const f of t.faces) {
    if(f.normal.y>-.55) continue;
    const dx=f.b.x-f.a.x;
    if(abs(dx)<.001) continue;
    const u=(x-f.a.x)/dx;
    if(u<0||u>1) continue;
    const yy=mix(f.a.y,f.b.y,u),dist=abs(yy-ref);
    if(dist<best) {best=dist;y=yy;}
  }
  return y;
}

function landmark(room,id) {
  if(typeof id!=='string') return null;
  return room.landmarkMap.get(id)??room.socketMap.get(id)??null;
}

function scenePlacement(session,entry) {
  const room=roomOf(session);
  const pane=(room.spec.props??[]).find(p=>p.id==='investiture-glass')??
    (room.spec.props??[]).find(p=>p.kind==='leadedWindow' && p.pattern==='investiture');
  const socket=(room.spec.spawns??[]).find(v=>v.kind==='heir')??
    [...room.landmarkMap.values()].find(v=>v.purpose==='boss');
  const options=entry?.heir??entry?.boss??entry??{};
  // A whole take entry has the HUNTER'S foot/landmark. Only explicit
  // boss blocking, never that hunter foot, is admitted as the Heir's.
  const separate=options!==entry || options.kind==='heir' || !entry?.checkpoint && !entry?.room;
  const explicit=coordinate(options.bossFoot)??landmark(room,options.bossLandmark)??
    (separate?(coordinate(options.foot)??coordinate(options)??landmark(room,options.landmark)):null);
  const seat=explicit??socket??landmark(room,entrance.landmark)??pane;
  const x=clamp(num(seat?.x,room.width*.65),14,Math.max(14,room.width-14));
  const y=explicit?.y??ground(session,x,num(socket?.y,session.hunter?.y,room.height-32));
  const facing=options.bossFacing??(separate?options.facing:undefined)??
    socket?.facing??sgn((session.hunter?.x??x-1)-x,-1);
  return {x,y,pane,socket,facing:facing<0?-1:1};
}

function enterState(b,state) {
  b.state=state;b.stateTick=0;b.moveTick=0;b.animTick=0;
  b._heirFresh=true;b.attack=null;b.exposed=false;b.punish=false;
  b.move=null;b.gesture=null;b.pose=state;
  b.telegraph=null;b.slam=false;
}

function tickState(b) {
  if(b._heirFresh) b._heirFresh=false;
  else b.stateTick++;
  b.moveTick=b.stateTick;b.animTick=b.stateTick;b.gaitTick++;
}

function phaseGate(b) {
  const change=BOSS_MOVES.phaseChange??fracture;
  const second=phases.unleaded;
  const raw=change.hpThreshold??change.atHp??second?.hpAtMost??second?.threshold??
    MODEL.phaseThreshold??.5;
  const v=finite(raw)?raw:.5;
  return clamp(v<=1?Math.floor(b.maxHp*v):v,1,Math.max(1,b.maxHp-1));
}

export function beginHeirEncounter(session,entry={}) {
  if(session.boss?.active && session.boss.roomId===roomOf(session).id) return session.boss;
  const room=roomOf(session),p=scenePlacement(session,entry);
  const b=spawnActor(session.registry,{
    kind:'heir',group:'actors',roomId:room.id,faction:'foe',layer:RECEPTOR,
    hp:MODEL.hp,maxHp:MODEL.hp,x:p.x,y:p.y,facing:p.facing,
    socketId:p.socket?.id??null,hurtboxes:[],material:'glass'
  });
  b.phase='leaded';b.phaseIndex=1;b.gaitTick=0;b.sequenceIndex=0;
  b.home=point(p.x,p.y);b.landing=point(p.x,p.y);
  b.arena={
    left:Math.max(b.w*.51,Math.min(p.x-151,(p.pane?.x??p.x)-100)),
    right:Math.min(room.width-b.w*.51,p.x+119),
    floor:p.y
  };
  if(b.arena.right<=b.arena.left) {
    b.arena.left=b.w*.5;b.arena.right=Math.max(b.arena.left,room.width-b.w*.5);
  }
  b.windowId=p.pane?.id??'investiture-glass';
  b.windowPin=point(p.pane?.x??p.x,p.pane?.y??p.y-b.h*.25);
  b.shattered=room.state.glass.get(b.windowId)===true;
  b.parts=[];b.previousParts=[];b.sockets={};b.previousSockets={};
  b.localSockets={};b.lanes=[];b.attack=null;b.moveOrigin=point(p.x,p.y);
  b.fractured=false;b.deathComplete=false;b.defeated=false;
  b.introDrop=clamp(num(entrance.settle?.drop,entrance.settle?.height,
    entrance.dropHeight,18),0,70);
  b.recoil=0;b.idleFor=12;
  enterState(b,'entrance');
  b.y=b.prevY=p.y-b.introDrop;
  session.boss=b;
  if(p.socket) applyRoomChange(room,{kind:'claim',id:p.socket.id});
  publish(b,true);
  send(session,b,'bossEntrance',{name:'The Many-Paned Heir',windowId:b.windowId,
    focus:point(b.x,b.y-b.h*.56)});
  return b;
}

/* ------------ Assembly and receptors ------------ */

function artPose(b) {
  return {state:b.state,move:b.move,pose:b.pose,gaitTick:b.gaitTick,hurtTicks:b.recoil};
}

function anchors(b,parts) {
  const local=heirSockets(parts,{}),world={};
  for(const [key,p] of Object.entries(local)) {
    const v=coordinate(p);
    if(v) world[key]=point(b.x+v.x*b.facing,b.y+v.y);
  }
  b.localSockets=local;
  return world;
}

// Use the sculptor's named sockets. A part pin is also a legitimate
// attachment (for instance the crown shedding from its own hinge).
function socket(b,which,previous=false) {
  const map=previous?b.previousSockets:b.sockets;
  const names={
    palm:['palm','hand','nearPalm','frontPalm','rightPalm','sweepHand','nearHand','frontHand','rightHand'],
    other:['farPalm','rearPalm','leftPalm','farHand','rearHand','leftHand'],
    furnace:['furnace','kiln','core','breast','chest'],
    crown:['crown','diadem','brow','head'],
    hem:['hem','robe','foot','heel']
  }[which];
  for(const k of names) if(map?.[k]) return map[k];
  const match={
    palm:/palm|hand|knuckle|wrist/,other:/farhand|rearhand|lefthand|farpalm|rearpalm/,
    furnace:/furnace|kiln|breast|core/,crown:/crown|diadem|brow/,hem:/hem|heel/
  }[which];
  for(const [k,p] of Object.entries(map??{})) if(match.test(norm(k))) return p;
  const parts=previous?b.previousParts:b.parts;
  const part=parts?.find(p=>p.visible!==false && match.test(norm(p.id??p.cel)));
  const x=previous?b.prevX:b.x,y=previous?b.prevY:b.y;
  const face=previous?b.prevFacing:b.facing;
  if(part && finite(part.x) && finite(part.y)) return point(x+face*part.x,y+part.y);
  // A concealed or already shed part may have no socket in this pose.
  // The anatomical fallback is also used for the floor warning before
  // the child comes out of the glass.
  const offset={palm:[.55,-.45],other:[-.31,-.55],crown:[0,-.91],
    furnace:[0,-.48],hem:[0,-.12]}[which];
  return point(x+face*b.w*offset[0],y+b.h*offset[1]);
}

export function heirHurtboxes(b,out=[]) {
  out.length=0;
  if(!b.active || b.hp<=0 || b.state==='death' || b.deathComplete ||
     b.state==='entrance' || b.state==='fracture') return out;
  function plate(id,p,w,h,multiplier,material) {
    out.push({id,x:p.x-w*.5,y:p.y-h*.5,w,h,space:'room',mirror:false,
      layer:RECEPTOR,material,multiplier});
  }
  // Publish weak points FIRST: on an exact-time tie the segmented hit
  // solver selects the lit kiln rather than a plate hiding behind it.
  if(b.exposed) {
    const core=socket(b,'furnace');
    plate('furnace',core,21,b.phaseIndex===2?25:19,b.phaseIndex===2?1.75:1.5,'glass');
  }
  plate('nearHand',socket(b,'palm'),16,17,1,'glass');
  plate('farHand',socket(b,'other'),14,15,.85,'glass');
  plate('diadem',socket(b,'crown'),24,18,1.15,'glass');
  const breast=socket(b,'furnace'),bottom=socket(b,'hem');
  const y0=Math.min(breast.y,bottom.y)-5,y1=Math.max(breast.y,bottom.y,b.y-7);
  plate('leadRibs',point(mix(breast.x,bottom.x,.48),(y0+y1)/2),
    Math.max(18,Math.min(35,b.w*.70)),Math.max(10,y1-y0),
    b.phaseIndex===2?.9:.65,b.phaseIndex===2?'glass':'lead');
  return out;
}

function publish(b,cut=false) {
  const oldParts=b.previousParts;
  b.previousParts=b.parts;
  b.parts=heirParts(artPose(b),b.phase,b.moveTick,oldParts);
  b.previousSockets=b.sockets;b.sockets=anchors(b,b.parts);
  if(cut) {
    b.previousParts=heirParts(artPose(b),b.phase,b.moveTick,[]);
    b.previousSockets={...b.sockets};
  }
  b.hurtboxes=heirHurtboxes(b,b.hurtboxes??[]);
}

/* ------------ The glassfall and fracture ------------ */

function shatter(b,s) {
  if(b.shattered) return;
  b.shattered=true;
  applyRoomChange(roomOf(s),{kind:'glassBreak',windowId:b.windowId});
  const at=socket(b,'furnace');
  send(s,b,'glassBreak',{windowId:b.windowId,x:b.windowPin.x,y:b.windowPin.y,
    impact:{x:at.x-b.windowPin.x,y:at.y-b.windowPin.y,impulse:3.4},
    shake:4.2,shakeTicks:22});
}

function opening(b,s) {
  const t=b.stateTick;
  written(s,b,inCues,['glassStrain','glassBreak','heelImpact','bossEntrance']);
  if(t===beat(inCues,'glassStrain',3,IN))
    send(s,b,'glassStrain',{windowId:b.windowId});
  if(t>=BREAK) shatter(b,s);
  const fall=smooth((t-BREAK)/Math.max(1,SETTLE-BREAK));
  b.y=b.home.y-b.introDrop*(1-fall);
  if(t===SETTLE) send(s,b,'heelImpact',{x:b.x,y:b.home.y,shake:2.1,shakeTicks:12});
  if(t>=IN-1) {
    b.y=b.home.y;b.grounded=true;
    enterState(b,'idle');b.idleFor=8;
    send(s,b,'bossReady',{name:'The Many-Paned Heir',hp:b.hp,maxHp:b.maxHp});
  }
}

function abandonLanes(b) {
  b.lanes.length=0;b.telegraph=null;
}

function phaseTwo(b,s) {
  if(b.fractured || b.hp<=0) return;
  b.fractured=true;
  abandonLanes(b);
  enterState(b,'fracture');
  b.phase='unleaded';b.phaseIndex=2;b.sequenceIndex=0;
  b.fallVelocity=0;
  // If a relic opens the ribs during a leap, finish the fall rather
  // than conducting the second phase suspended in midair.
  b.landing=point(b.x,ground(s,b.x,b.arena.floor));
  send(s,b,'leadFracture',{shake:2.8,shakeTicks:15});
  send(s,b,'bossPhase',{phaseIndex:2,hp:b.hp,maxHp:b.maxHp});
}

function openingRibs(b,s) {
  const t=b.stateTick;
  written(s,b,crackCues,['leadFracture','ribShed','furnaceLight']);
  if(b.y<b.landing.y) {
    b.fallVelocity=Math.min(5,b.fallVelocity+.22);
    b.y=Math.min(b.landing.y,b.y+b.fallVelocity);
  }
  if(t===beat(crackCues,'ribShed',CRACK*.32,CRACK)) {
    const p=socket(b,'furnace');
    send(s,b,'ribShed',{x:p.x,y:p.y,material:'lead',count:8});
  }
  if(t===beat(crackCues,'furnaceLight',CRACK*.64,CRACK)) {
    const p=socket(b,'furnace');send(s,b,'furnaceLight',{x:p.x,y:p.y});
  }
  if(t>=CRACK-1) {
    enterState(b,'idle');b.idleFor=7;
  }
}

/* ------------ Attacks ------------ */

function headCount(r) {return r.projectiles.length<r.capacities.projectiles;}

function cast(b,s,kind,x,y,fields) {
  const r=s.registry;
  if(!headCount(r)) return null;
  const w=kind==='fallingPane'?6:12,h=kind==='fallingPane'?8:7;
  const p=spawnActor(r,{
    kind,group:'projectiles',roomId:b.roomId,faction:'foe',ownerId:b.id,
    x,y:y+h*.5,w,h,hittable:true,layer:LAYERS.PROJECTILE??LAYERS.MISSILE,
    targetMask:HUNTER,life:110,flightTick:0,maxHits:1,
    material:kind==='fallingPane'?'glass':'furnace',deflectable:kind==='fallingPane',
    ...fields
  });
  p.attack=r.newAttack(b);p.attackId=p.attack.id;p.hitIds=p.attack.hits;
  return p;
}

function pickMove(b) {
  const first=b.phaseIndex===1;
  const list=choices(b.phase);
  const score=list.map(([id])=>Object.keys(gestures).find(k=>
    repertoire[k].phase===b.phase && gestures[k].id===id)).filter(Boolean);
  const cycle=new Set(score).size>=2?score:first?['sweep','rain']:['kiln','crown'];
  return gestures[cycle[b.sequenceIndex++%cycle.length]];
}

function floorRange(b,s) {
  return [Math.max(4,b.arena.left-34),Math.min(roomOf(s).width-4,b.arena.right+34)];
}

function lanePlan(b,s) {
  const m=b.gesture,h=s.hunter,[left,right]=floorRange(b,s);
  let centre=clamp(h.x+h.vx*5,left,right);
  // One warning fixes the column forever. Alternating runs leave a
  // shoe-width safe passage between them. Columns already marked never
  // slide along the floor to follow a dodging hunter.
  const dx=clamp((right-left)/6,17,30);
  const pattern=b.sequenceIndex%4===1?[0,-2,2,1,-1]:[0,2,-2,-1,1];
  const stride=Math.max(3,Math.floor((m.end-m.start-8)/pattern.length));
  for(let i=0;i<pattern.length;i++) {
    const x=centre+pattern[i]*dx;
    if(x<left||x>right) continue;
    const open=m.start+i*stride;
    b.lanes.push({id:'flue:'+i,x,y:ground(s,x,b.arena.floor),
      width:clamp(dx*.54,10,16),height:33+i%2*11,
      warn:Math.max(1,open-22),open,shut:Math.min(m.end,open+13),
      lit:false,warned:false,attack:null});
  }
}

function panePlan(b,s) {
  const g=b.gesture,h=s.hunter,[left,right]=floorRange(b,s);
  const aim=clamp(h.x+h.vx*6,left,right),step=Math.max(9,g.repeat);
  const drift=b.facing*.37;
  for(let i=0,t=g.start;t<g.end;i++,t+=step) {
    const offset=[0,24,-21,41,-38][i%5]*b.facing;
    const x=clamp(aim+offset,left,right);
    const bottom=ground(s,x,b.arena.floor);
    const roof=Math.max(6,bottom-104-(i%2)*13);
    b.lanes.push({id:'pane:'+i,x,y:bottom,roof,
      sx:x-drift*27,vx:drift,open:t,warn:Math.max(1,t-23),warned:false,lit:false});
  }
}

function startGesture(b,s) {
  const g=pickMove(b),h=s.hunter;
  abandonLanes(b);
  enterState(b,'attack');
  b.facing=sgn(h.x-b.x,b.facing);
  b.gesture=g;b.move=g.id;b.pose=g.pose;
  b.moveOrigin=point(b.x,b.y);
  const x=clamp(h.x+h.vx*9,b.arena.left,b.arena.right);
  b.landing=point(x,ground(s,x,b.arena.floor));
  b.telegraph={kind:g.family,x:g.family==='crown'?x:b.x+b.facing*26,
    y:b.landing.y,until:g.start};
  if(g.family==='kiln') lanePlan(b,s);
  if(g.family==='rain') panePlan(b,s);
  send(s,b,'bossTell',{move:g.id,pattern:g.family,warnTicks:g.start,
    targetX:b.telegraph.x,targetY:b.telegraph.y});
}

function paneScore(b,s) {
  const g=b.gesture,t=b.stateTick;
  for(const p of b.lanes) {
    if(t>=p.warn && !p.warned) {
      p.warned=true;
      send(s,b,'paneWarning',{x:p.x,y:p.y,fromX:p.sx,fromY:p.roof,
        duration:p.open-t,move:b.move,sound:false});
    }
    if(t<p.open || p.lit) continue;
    p.lit=true;
    const shot=cast(b,s,'fallingPane',p.sx,p.roof,{
      vx:p.vx,vy:1.26,turn:.25,spin:b.facing*.006,gravity:.15,life:78,
      damage:g.damage,knockback:point(b.facing*g.kick,-1.1)
    });
    if(shot) send(s,b,'paneShear',{x:p.sx,y:p.roof,projectileId:shot.id});
  }
}

function flueScore(b,s) {
  const g=b.gesture,t=b.stateTick;
  for(const p of b.lanes) {
    if(t>=p.warn && !p.warned) {
      p.warned=true;
      send(s,b,'kilnLane',{x:p.x,y:p.y,width:p.width,height:p.height,
        duration:p.open-t,move:b.move,gain:.46});
    }
    if(t>=p.open && !p.lit) {
      p.lit=true;p.attack=s.registry.newAttack(b);
      send(s,b,'kilnIgnite',{x:p.x,y:p.y,width:p.width,height:p.height,
        duration:p.shut-p.open,attackId:p.attack.id});
    }
  }
}

function travel(b,s,dx,dy) {
  const x=clamp(b.x+dx,b.arena.left,b.arena.right);
  b.vx=x-b.x;b.vy=dy;
  const hit=moveBody(b,{x:b.vx,y:dy},spaceOf(s));
  return hit;
}

function crownScore(b,s) {
  const g=b.gesture,t=b.stateTick;
  if(t<g.start || b.slam) return;
  const length=Math.max(2,g.end-g.start-1);
  const u=clamp((t-g.start)/length,0,1);
  const x=mix(b.moveOrigin.x,b.landing.x,smooth(u));
  const y=mix(b.moveOrigin.y,b.landing.y,u)-4*u*(1-u)*55;
  const hits=travel(b,s,x-b.x,y-b.y);
  if(u>=1 || u>.53 && hits.landed) {
    b.slam=true;
    send(s,b,'crownLand',{x:b.x,y:b.y,shake:3.2,shakeTicks:16});
    for(const sign of [-1,1]) cast(b,s,'shock',b.x+sign*12,b.y-5,{
      vx:sign*2.02,vy:0,gravity:0,turn:sign<0?.5:0,spin:0,life:44,
      damage:Math.max(1,g.damage-1),knockback:point(sign*2.26,-1.16),
      deflectable:false,ignoreTerrain:true
    });
  }
}

function gesture(b,s) {
  const g=b.gesture,t=b.stateTick;
  if(t===g.start) {
    b.attack=s.registry.newAttack(b);b.telegraph=null;
    if(g.family==='sweep') send(s,b,'handSweep',{move:g.id,sound:'chainCast',gain:.65});
  }
  switch(g.family) {
    case 'crown':crownScore(b,s);break;
    case 'kiln':flueScore(b,s);break;
    case 'rain':paneScore(b,s);break;
    case 'sweep':
      if(t>=g.start && t<g.end) {
        const dx=b.facing*Math.max(0,.84*(1-(t-g.start)/(g.end-g.start)));
        travel(b,s,dx,.18);
      }
      break;
  }
  b.exposed=t>=g.exposeStart && t<g.exposeEnd;
  b.punish=b.exposed;
  if(t===g.exposeStart) send(s,b,'furnaceOpen',{move:g.id,duration:g.exposeEnd-t,sound:false});
  if(t>=g.total-1) {
    abandonLanes(b);
    enterState(b,'idle');b.idleFor=b.phaseIndex===1?13:9;
  }
}

function wait(b,s) {
  const h=s.hunter;
  if(!h || !h.alive || h.hp<=0) return;
  b.facing=sgn(h.x-b.x,b.facing);
  const away=abs(h.x-b.x)>67;
  travel(b,s,away?b.facing*(b.phaseIndex===1?.38:.59):0,.21);
  b.exposed=b.phaseIndex===2;
  if(b.stateTick>=b.idleFor) startGesture(b,s);
}

/* ------------ Last receipt ------------ */

function lethal(b,s) {
  if(b.state==='death' || b.deathComplete) return;
  abandonLanes(b);
  // Copy the returned local fragments before the pose changes. The
  // death painter can shed a particular illuminated pane, hinge and all.
  b.funeralPieces=heirDeathPieces(b.parts).map(p=>({...p}));
  b.shed=0;b.alive=false;b.hittable=false;b.hurtboxes=[];
  enterState(b,'death');
  b.fallVelocity=Math.max(0,b.vy);b.landing=point(b.x,ground(s,b.x,b.arena.floor));
  b.vx=b.vy=0;
  send(s,b,'bossLethal',{slowTicks:18,timeScale:.35,shake:2.3,shakeTicks:9});
  send(s,b,'lastReceipt',{x:b.x,y:b.y-b.h*.48});
}

function shed(b,s,type,to) {
  const pieces=b.funeralPieces;
  const end=clamp(Math.ceil(pieces.length*to),b.shed,pieces.length);
  const subset=pieces.slice(b.shed,end);b.shed=end;
  send(s,b,type,{x:b.x,y:b.y,facing:b.facing,parts:subset,fragments:subset,
    material:'glass',local:true});
}

function burn(b,s) {
  if(b.deathComplete) return;
  const t=b.stateTick;
  if(b.y<b.landing.y) {
    b.fallVelocity=Math.min(4.5,b.fallVelocity+.18);
    b.y=Math.min(b.landing.y,b.y+b.fallVelocity);
  }
  written(s,b,outCues,['lastReceipt','bossLethal','handShed','robeBurn',
    'crownFall','ashPeal','bossDeathEnd','stageClear','pixelFire']);
  if(t===beat(outCues,'handShed',OUT*.14,OUT)) shed(b,s,'handShed',.28);
  if(t===CINDERS) shed(b,s,'robeBurn',.73);
  if(t===CROWN) shed(b,s,'crownFall',1);
  if(t>=CINDERS-6 && t<CROWN+16 && t%4===0) {
    // Deterministic fire sockets climb the pleats before reaching the
    // coronet. No use of simulation RNG by the debris painter.
    const u=clamp((t-CINDERS+6)/Math.max(1,CROWN-CINDERS+10),0,1);
    const x=b.x+(((t*29)%37)-18)*(1-.48*u);
    send(s,b,'pixelFire',{x,y:b.y-7-b.h*u*.84,count:5,material:'glass',
      sound:t%16===0?'furnace':false,gain:.42});
  }
  if(t===beat(outCues,'ashPeal',OUT*.88,OUT)) send(s,b,'ashPeal',{gain:.67});
  if(t>=OUT-1) {
    b.deathComplete=true;b.defeated=true;b.telegraph=null;
    send(s,b,'bossDeathEnd',{x:b.x,y:b.landing.y,drop:'seal',checkpoint:b.roomId});
  }
}

/** The session continues stepping a dying boss until deathComplete, even
 * though it has no live hurtboxes. Hit-stop skips this function entirely. */
export function stepHeir(b,s) {
  if(!b?.active || b.deathComplete || b.roomId!==roomOf(s).id) return;
  tickState(b);
  if(b.recoil>0) b.recoil--;
  switch(b.state) {
    case 'entrance':opening(b,s);break;
    case 'idle':wait(b,s);break;
    case 'attack':gesture(b,s);break;
    case 'fracture':openingRibs(b,s);break;
    case 'death':burn(b,s);break;
  }
  publish(b,b.prevFacing!==b.facing);
  s.registry.dirty=true;
}

/* ------------ Contact publication ------------ */

function attackRecord(b,token,kind,p,q,r,t0,t1,extra) {
  const g=b.gesture;
  return {
    ownerId:b.id,attackId:token.id,instance:token,hits:token.hits,maxHits:1,
    sourceKind:'boss',kind,weapon:kind,material:b.phaseIndex===2?'furnace':'lead',
    mask:HUNTER,damage:g.damage,knockback:point(b.facing*g.kick,-1.66),
    a:p,b:q,radius:r,fromAlpha:t0,toAlpha:t1,deflectable:false,...extra
  };
}

export function collectHeirAttacks(b,out=[]) {
  out.length=0;
  if(!b?.active || !b.alive || b.state!=='attack' || !b.gesture) return out;
  const g=b.gesture,t=b.stateTick;
  if(t<g.start || t>=g.end || !b.attack) return out;
  if(g.family==='sweep') {
    const p=socket(b,'palm',true),q=socket(b,'palm'),root=socket(b,'furnace');
    // Volume follows the moving hand, not a box spanning the entire
    // sweep for its entire duration. Crouching under the fingers works.
    out.push(attackRecord(b,b.attack,'handSweep',p,q,7,0,1));
    out.push(attackRecord(b,b.attack,'handSweep',
      point(mix(root.x,q.x,.63),mix(root.y,q.y,.63)),q,4.7,1,1));
  } else if(g.family==='kiln') {
    for(const lane of b.lanes) {
      if(!lane.attack || t<lane.open || t>=lane.shut) continue;
      const tIn=t-lane.open,u=Math.min(1,(tIn+1)/4,(lane.shut-t)/3);
      const radius=lane.width*.5,height=Math.max(2*radius,lane.height*u);
      out.push(attackRecord(b,lane.attack,'kilnLane',
        point(lane.x,lane.y-radius),point(lane.x,lane.y-height+radius),radius,1,1,
        {knockback:point(sgn(lane.x-b.x,b.facing)*g.kick,-2.65)}));
    }
  } else if(g.family==='crown' && b.y>=b.prevY && !b.slam) {
    const rad=Math.min(12,b.w*.35);
    out.push(attackRecord(b,b.attack,'crownDive',point(b.prevX,b.prevY-rad),
      point(b.x,b.y-rad),rad,0,1));
  }
  return out;
}

/**
 * Do not subtract event.damage here. Multiplier, guard, and per-attack
 * deduplication have already been resolved against the actual contacted
 * box. The same relic striking two panes cannot count as two transitions.
 */
export function reactHeir(b,event,s) {
  if(!b || !s || !b.active || b.deathComplete || b.state==='death') return;
  if(b.state==='entrance' || b.state==='fracture') return;
  const type=event?.type??event?.kind;
  if(event?.deflected || type==='parry' || type==='deflect') return;
  if(type!=='damage' && type!=='hit' && type!=='hurt' && type!=='death' &&
      !(event?.damage>0)) return;
  if(b.hp<=0) {
    lethal(b,s);
  } else if(!b.fractured && b.hp<=phaseGate(b)) {
    phaseTwo(b,s);
  } else {
    // A glint and a slight articulation at impact. Do not restart the
    // telegraph or reset a live hand's attack ledger in mid-sweep.
    b.recoil=Math.max(b.recoil,5);
  }
  b.hurtboxes=heirHurtboxes(b,b.hurtboxes??[]);
  s.registry.dirty=true;
}