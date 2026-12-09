import { ACTORS, LAYERS } from '../data/codex.js';
import { ENCOUNTERS, WAVES } from '../data/encounters.js';
import { hash32, sinTurn, cosTurn } from '../core/math.js';
import { spawnActor, retireActor } from '../entities/actors.js';
import { applyRoomChange, queryTiles } from '../world/rooms.js';
import { attachmentPose, machineFaces, loadSupport } from '../world/machinery.js';
import { castSegment, moveBody } from '../world/physics.js';

/*
 * The six lesser orders.
 *
 * Session-owned encounter clocks, socket claims, state clocks and attack
 * ledgers are independent of the camera. An entrance is a minimum time
 * and a vacancy, not permission to move an existing enemy to a mark.
 *
 * `ai` contains only snapshot data. In particular it never retains a Room,
 * a Machine, a face from a collision query, or another pooled actor.
 *
 * Tick order:
 *   stepWaves -> chooseFoeIntents -> moveFoes -> indexHurtboxes
 *   -> collectFoeAttacks -> combat
 *
 * reactFoe is a notification of RESOLVED combat. Combat owns hp, the
 * damage impulse, invulnerability and flash timers. A rejected hit does
 * not call reactFoe as if it had penetrated the armour.
 */

const KINDS = new Set(['tollkeeper','gargoyle','armour','knight','spider','apparition']);
const GROUND = LAYERS.SOLID | LAYERS.ONEWAY;
const PREY = ACTORS.hunter.layer ?? LAYERS.HUNTER ?? LAYERS.PLAYER;
const finite = Number.isFinite;
const num = (...xs) => xs.find(finite) ?? 0;
const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
const abs = Math.abs;
const side = (x,f=1) => x<0?-1:x>0?1:f;
const approach = (a,b,s) => a<b?Math.min(b,a+s):Math.max(b,a-s);
const point = (x,y) => ({x,y});
const spaceOf = s => s.space ?? s;
const roomOf = s => s.room ?? s.world?.room ?? spaceOf(s).room;
const setOf = s => {
  const m=spaceOf(s).machines;
  return m?.byId ? m : roomOf(s)?.machineSet;
};

function emit(s,type,fields) {
  const q=s.events;
  if(q?.emit) q.emit(type,fields);
  else if(q) (q.events??q).push({type,...fields});
}

// One pace, one anticipation, one committed interval, one punish window.
// AI tuning on a scored entrant overrides the defaults for its order.
const ORDER = {
  tollkeeper:{pace:.72, reach:25, watch:148, windup:17, active:9, recovery:25,
    rest:18, damage:2, weight:1, lunge:2.12, shove:2.55, radius:2.4},
  armour:{pace:.46, reach:30, watch:135, windup:27, active:13, recovery:35,
    rest:16, damage:3, weight:2.4, lunge:1.13, shove:3.2, radius:3.8},
  knight:{pace:1.03, reach:32, watch:166, windup:19, active:12, recovery:26,
    rest:14, damage:2, weight:.78, lunge:2.64, shove:2.25, radius:2.3},
  gargoyle:{pace:1.16, reach:15, watch:183, windup:21, active:30, recovery:24,
    rest:38, damage:2, weight:1.2, lunge:2.96, shove:2.5, radius:4},
  spider:{pace:.74, reach:19, watch:107, windup:18, active:13, recovery:21,
    rest:25, damage:2, weight:1.1, lunge:1.61, shove:2.0, radius:3.6},
  apparition:{pace:.85, reach:27, watch:155, windup:24, active:16, recovery:32,
    rest:24, damage:2, weight:.44, lunge:1.68, shove:1.8, radius:3.3}
};

function tune(kind,socket,member) {
  const t={...ORDER[kind]};
  const authored=[ACTORS[kind]?.ai,socket,member?.tuning,member];
  for(const src of authored) {
    if(!src) continue;
    for(const key of Object.keys(t)) {
      if(finite(src[key])) t[key]=Math.max(.01,src[key]);
    }
    for(const [key,alias] of [
      ['windup','windupTicks'],['active','activeTicks'],['recovery','recoveryTicks'],
      ['rest','cooldownTicks'],['watch','noticeRange'],['reach','attackRange']
    ]) if(finite(src[alias])) t[key]=Math.max(1,src[alias]);
  }
  return t;
}

/* ------------ Admission and placement ------------ */

function book(s) {
  return s.foeScores ?? (s.foeScores={live:[],serial:0});
}

function membersOf(e) {
  let refs=e.waves ?? e.waveIds ?? e.wave ?? [];
  if(typeof refs==='string' || (!Array.isArray(refs) && refs?.members)) refs=[refs];
  if(!Array.isArray(refs)) refs=Object.values(refs);
  const result=[];
  function append(w,offset) {
    for(const member of w.members??[]) {
      result.push({socket:member.socket, wave:w.id, member,
        after:Math.max(0,offset+num(member.after)), order:result.length});
    }
  }
  for(const ref of refs) {
    const w=typeof ref==='string'?WAVES[ref]:
      ref?.members?ref:WAVES[ref?.wave??ref?.waveId??ref?.id];
    if(w) append(w,num(ref?.after,ref?.at,ref?.startTick));
  }
  if(!result.length && e.members) append(e,0);
  if(!result.length && WAVES[e.id]) append(WAVES[e.id],0);
  result.sort((a,b)=>a.after-b.after || a.order-b.order);
  return result;
}

/** Waking does not reset a score's clock, resurrect a slain socket, or
 * claim one which cannot yet enter. Scripts may also wake a named wave. */
export function wakeEncounter(session,id) {
  const e=typeof id==='object'?id:ENCOUNTERS[id]??WAVES[id];
  const room=roomOf(session);
  if(!e || !room || (e.room && e.room!==room.id)) return null;
  const scores=book(session);
  const key=e.id;
  let run=scores.live.find(v=>v.room===room.id && v.id===key);
  if(run) return run;
  const entries=membersOf(e);
  if(!entries.length) return null;
  run={
    id:key,room:room.id,serial:++scores.serial,age:0,
    // Store plain references into the score by index, not mutable copies
    // of the wave definitions. Room-local clocks pause when that room sleeps.
    pending:entries.map((_,i)=>i),done:false,
    cap:Math.max(1,num(e.maxActive,e.activeLimit,e.capacity,6))
  };
  scores.live.push(run);
  return run;
}

const performances=new WeakMap();
function performanceOf(e) {
  let p=performances.get(e);
  if(!p) {p=membersOf(e);performances.set(e,p);}
  return p;
}

function regionEntered(h,b) {
  if(!h || !b) return false;
  const l=Math.min(h.prevX,h.x)-h.w*.5,r=Math.max(h.prevX,h.x)+h.w*.5;
  const top=Math.min(h.prevY-h.prevH,h.y-h.h),bottom=Math.max(h.prevY,h.y);
  return l<=b.x+b.w && r>=b.x && top<=b.y+b.h && bottom>=b.y;
}

function patrolLimits(socket,room) {
  const p=socket.patrol ?? socket.patrolRange;
  let left=num(p?.minX,p?.left,p?.[0],socket.x-44);
  let right=num(p?.maxX,p?.right,p?.[1],socket.x+44);
  if(p?.relative || (left<0 && right>=0 && socket.x>right)) {
    left+=socket.x;right+=socket.x;
  }
  return [Math.max(0,Math.min(left,right)),Math.min(room.width,Math.max(left,right))];
}

function threadFor(s) {
  const q=s.thread?.anchor??s.thread??s.ceilingAnchor??s.anchor;
  if(Array.isArray(q)) return {frame:'room',x:q[0],y:q[1]};
  if(typeof q==='string') return {id:q};
  if(q && finite(q.x) && finite(q.y))
    return {frame:q.frame??'room',x:q.x,y:q.y};
  return {frame:'room',x:s.x,y:num(s.ceilingY,s.anchorY,s.y-35)};
}

function enter(session,room,run,entry,socket) {
  const r=session.registry,m=entry.member,k=socket.kind;
  if(!KINDS.has(k) || r.actors.length>=r.capacities.actors) return false;
  const salt=hash32(num(session.seed),room.id,socket.id);
  const t=tune(k,socket,m),p=patrolLimits(socket,room);
  const f=spawnActor(r,{
    ...socket,kind:k,group:'actors',roomId:room.id,faction:'foe',
    socketId:socket.id,encounterId:run.id,waveId:entry.wave,
    role:m.role??socket.stance??'patrol',variant:num(m.variant,socket.variant),
    weight:num(socket.weight,ACTORS[k].weight,t.weight),
    facing:socket.facing??-1,state:'wake',pose:'wake'
  });
  const guard=m.guardOctants??m.shieldOctants??socket.guardOctants;
  f.ai={
    kind:k,t,seed:salt,mode:'wake',clock:0,fresh:true,
    home:point(f.x,f.y),patrol:p,notice:false,cooldown:0,
    wake:Math.max(1,num(m.delay,socket.delay,0)),
    style:socket.stance??'patrol',role:m.role??'',
    phase:(salt&65535)/65536,
    guard: Array.isArray(guard)?guard.slice():[7,0,1],
    lean:0,drive:0,lift:0,flight:false,brake:false,
    target:point(f.x,f.y),strikeY:0,swings:0,turns:0,
    anchor:k==='spider'?threadFor(socket):null,
    perch:socket.support??socket.machineId??null,
    deathLength:k==='knight'?34:k==='apparition'?40:24
  };
  f.attack=null;f.braced=false;f.guardOctants=[];
  f.telegraph=null;f.thread=null;
  applyRoomChange(room,{kind:'claim',id:socket.id});
  emit(session,'foeWake',{actorId:f.id,targetKind:k,roomId:room.id,
    socketId:socket.id,x:f.x,y:f.y,sound:k==='apparition'?'spirit':false});
  return true;
}

export function stepWaves(session) {
  const room=roomOf(session),h=session.hunter;
  if(!room) return;
  for(const trigger of room.spec.triggers??[]) {
    const id=typeof trigger.target==='string'?trigger.target:trigger.target?.id;
    if(!id || !ENCOUNTERS[id] && !WAVES[id]) continue;
    if(trigger.once!==false && room.state.fired.has(trigger.id)) continue;
    if(regionEntered(h,trigger.bounds)) {
      wakeEncounter(session,id);
      if(trigger.once!==false) applyRoomChange(room,{kind:'trigger',id:trigger.id});
    }
  }
  const r=session.registry;
  for(const run of book(session).live) {
    if(run.done || run.room!==room.id) continue;
    const e=ENCOUNTERS[run.id]??WAVES[run.id];
    if(!e) continue;
    const rows=performanceOf(e);
    let active=0;
    for(const f of r.actors)
      if(f.alive && f.roomId===room.id && f.encounterId===run.id) active++;
    let keep=0;
    for(const index of run.pending) {
      const row=rows[index],socket=row && room.socketMap.get(row.socket);
      if(!socket || room.state.claimed.has(socket.id)) continue;
      if(row.after<=run.age && active<run.cap && enter(session,room,run,row,socket)) active++;
      else run.pending[keep++]=index;
    }
    run.pending.length=keep;
    run.done=!keep;
    run.age++;
  }
}

/* ------------ Sight, footing, changes of mind ------------ */

function current(session,f) {
  return f.active && f.ai && KINDS.has(f.kind) && f.roomId===roomOf(session).id;
}

function mode(f,id) {
  const a=f.ai;
  if(a.mode===id) return;
  a.mode=id;a.clock=0;a.fresh=true;
  f.state=id;f.stateTick=0;f.animTick=0;
  f.telegraph=null;f.braced=false;f.guardOctants=[];
  if(id!=='attack' && id!=='descend') f.attack=null;
}

function clock(f) {
  const a=f.ai;
  if(a.fresh) a.fresh=false;
  else a.clock++;
  f.stateTick=a.clock;
}

function recover(f,rest) {
  mode(f,'recover');
  f.ai.cooldown=Math.max(f.ai.cooldown,num(rest,f.ai.t.rest));
}

function see(s,f,h) {
  const a=f.ai,dx=h.x-f.x,dy=(h.y-h.h*.58)-(f.y-f.h*.58);
  if(abs(dx)>a.t.watch*(a.notice?1.36:1) || abs(dy)>124) return false;
  const room=roomOf(s);
  const hit=castSegment({room},point(f.x,f.y-f.h*.59),
    point(h.x,h.y-h.h*.58),LAYERS.SOLID);
  return !hit || hit.t>.98;
}

function floorProbe(s,x,y,up,down) {
  const room=roomOf(s),b={x:x-.4,y:y-up,w:.8,h:up+down};
  const floor=machineFaces(setOf(s),b,[]);
  for(const tile of queryTiles(room,b,GROUND,[])) floor.push(...tile.faces);
  let best=Infinity;
  for(const f of floor) {
    if(f.normal.y>-.54) continue;
    const dx=f.b.x-f.a.x;
    if(abs(dx)<.001) continue;
    const u=(x-f.a.x)/dx;
    if(u<0 || u>1) continue;
    const height=f.a.y+(f.b.y-f.a.y)*u;
    if(height>=b.y && height<=b.y+b.h) best=Math.min(best,height);
  }
  return best;
}

function safePace(s,f,pace) {
  if(!f.grounded || abs(pace)<.005) return pace;
  const ahead=f.x+side(pace)*(f.w*.47+Math.max(3,abs(pace)*2.2));
  if(ahead<2 || ahead>roomOf(s).width-2) return 0;
  const y=floorProbe(s,ahead,f.y,5,10);
  if(!finite(y)) return 0;
  const danger=queryTiles(roomOf(s),{x:ahead-1,y:y-4,w:2,h:5},LAYERS.HAZARD,[]);
  return danger.length?0:pace;
}

function guard(f,on) {
  f.braced=on;
  if(!on) {if(f.guardOctants.length) f.guardOctants=[];return;}
  const a=f.ai;
  f.guardOctants=a.guard.map(k=>(f.facing<0?4-k:k)&7);
}

function watch(f,h) {
  f.facing=side(h.x-f.x,f.facing);
}

function prepare(f,h,s,style) {
  const a=f.ai,t=a.t;
  mode(f,'windup');watch(f,h);
  a.action=style;a.swings++;
  const predict=style==='dive'?9:style==='probe'?5:2;
  const room=roomOf(s);
  a.target.x=clamp(h.x+clamp(h.vx*predict,-15,15),3,room.width-3);
  a.target.y=h.y-h.h*(h.crouching?.38:.55);
  a.strikeY=clamp((a.target.y-(f.y-f.h*.54))/Math.max(t.reach,abs(h.x-f.x)), 
    style==='probe'?-.76:-.46,.44);
  f.telegraph={kind:style,x:a.target.x,y:a.target.y,ticks:t.windup};
  if(style==='probe') emit(s,'ghostProbe',{actorId:f.id,x:f.x,y:f.y-f.h*.64});
  if(style==='drop') emit(s,'pluckThread',{actorId:f.id,x:f.x,y:f.y-f.h});
}

function beginAttack(f,s) {
  const a=f.ai;
  mode(f,a.action==='drop'?'descend':'attack');
  a.fresh=false;
  f.attack=s.registry.newAttack(f);
  if(a.action==='dive') {
    const x=a.target.x-f.x,y=a.target.y-(f.y-f.h*.50),len=Math.max(1,Math.hypot(x,y));
    a.diveX=x/len*a.t.lunge;a.diveY=y/len*a.t.lunge;
  }
  if(a.action==='drop') {
    f.vy=Math.max(.48,f.vy);
    emit(s,'spiderDrop',{actorId:f.id,x:f.x,y:f.y-f.h});
  }
}

function allotted(s,f) {
  // Nearby opponents cue one another. Two swords can cross, but an entire
  // sleeping procession won't all start the same thrust on the same tick.
  let count=0;
  for(const g of s.registry.actors) {
    if(g===f || !current(s,g) || !g.alive || abs(g.x-f.x)>85) continue;
    if(g.ai.mode==='windup'||g.ai.mode==='attack') count++;
  }
  return count<2;
}

function patrol(s,f) {
  const a=f.ai;
  if(f.x<=a.patrol[0]+2) f.facing=1;
  if(f.x>=a.patrol[1]-2) f.facing=-1;
  const speed=safePace(s,f,f.facing*a.t.pace*.48);
  if(!speed && f.grounded && a.cooldown===0) {
    f.facing=-f.facing;a.cooldown=17;
  }
  a.drive=speed;
}

function crowd(s,f,pace) {
  // No body-solid wall of enemies. Only slow an approaching rear rank;
  // the hunter can still land between two men and reverse the encounter.
  if(!pace) return pace;
  for(const g of s.registry.actors) {
    if(g===f || !current(s,g) || !g.alive || !g.grounded) continue;
    const lead=(g.x-f.x)*side(pace);
    if(lead>0 && lead<(f.w+g.w)*.42 && abs(g.y-f.y)<7) return pace*.18;
  }
  return pace;
}

function walkingOrder(s,f,h,visible) {
  const a=f.ai,t=a.t;
  if(!visible) {
    if(a.mode!=='patrol') mode(f,'patrol');
    if(f.kind!=='armour') patrol(s,f);
    else guard(f,true);
    return;
  }
  watch(f,h);
  const dx=abs(h.x-f.x),dy=(h.y-h.h*.55)-(f.y-f.h*.55);
  const onStair=f.kind==='armour' && !!setOf(s)?.byId.has(f.support);
  const shield=f.kind==='armour' || f.kind==='knight' && (a.swings&1)===0;
  const close=dx<=t.reach+5 && abs(dy)<t.reach*.72+6;
  if(close && !a.cooldown && allotted(s,f)) {
    prepare(f,h,s,f.kind==='armour'?'cleave':f.kind==='knight'?'probe':'thrust');
    return;
  }
  if(onStair || shield && dx<t.reach+11) {
    mode(f,'brace');guard(f,true);
    return;
  }
  mode(f,'approach');
  const rush=f.kind==='knight' && dx>70?1.12:1;
  let pace=dx>t.reach*.73?f.facing*t.pace*rush:0;
  if(f.kind==='knight' && a.cooldown && dx<18) pace=-f.facing*t.pace*.75;
  a.drive=safePace(s,f,crowd(s,f,pace));
}

function flyTo(f,x,y,speed) {
  const a=f.ai,dx=x-f.x,dy=y-f.y;
  const len=Math.hypot(dx,dy),k=Math.min(.14,speed/Math.max(.01,len));
  a.flight=true;a.drive=dx*k;a.lift=dy*k;
}

function gargoyle(s,f,h,visible) {
  const a=f.ai,t=a.t;
  a.flight=true;
  if(a.mode==='return' || !visible) {
    mode(f,'return');
    flyTo(f,a.home.x,a.home.y,t.pace*1.48);
    if(Math.hypot(f.x-a.home.x,f.y-a.home.y)<3.5) {
      mode(f,'perch');a.drive=0;a.lift=0;
    }
    return;
  }
  watch(f,h);
  if(a.mode==='perch' && a.cooldown) return;
  if(!a.cooldown && abs(h.x-f.x)<125 && allotted(s,f)) {
    prepare(f,h,s,'dive');return;
  }
  mode(f,'hover');
  const beat=a.phase+f.age/100;
  flyTo(f,clamp(h.x-f.facing*42+cosTurn(beat)*12,8,roomOf(s).width-8),
    Math.max(18,h.y-46+sinTurn(beat)*8),t.pace);
}

function spiderPin(s,f) {
  const a=f.ai.anchor;
  const q=attachmentPose(setOf(s),a.id??a,1);
  return q?point(q.x,q.y):point(num(a.x,f.ai.home.x),num(a.y,f.ai.home.y-35));
}

function spider(s,f,h,visible) {
  const a=f.ai,t=a.t,anchor=spiderPin(s,f);
  f.thread=anchor;
  if(a.mode==='hang' || a.mode==='rise') {
    const y=Math.max(anchor.y+f.h+2,a.home.y);
    if(a.mode==='rise' && f.y>y+2) {
      flyTo(f,anchor.x,y,1.48);return;
    }
    mode(f,'hang');flyTo(f,anchor.x,y,1.14);
    if(h.y>f.y-4 && visible && abs(h.x-f.x)<Math.min(t.watch,50) && !a.cooldown) {
      prepare(f,h,s,'drop');
    }
    return;
  }
  if(!visible || abs(h.x-anchor.x)>84) {mode(f,'rise');return;}
  watch(f,h);
  if(abs(h.x-f.x)<=t.reach+4 && abs(h.y-f.y)<25 && !a.cooldown) {
    prepare(f,h,s,'bite');return;
  }
  mode(f,'stalk');
  a.drive=safePace(s,f,abs(h.x-f.x)>13?f.facing*t.pace:0);
}

function apparition(s,f,h,visible) {
  const a=f.ai,t=a.t,beat=a.phase+f.age/116;
  mode(f,'hover');
  if(!visible) {
    flyTo(f,a.home.x+cosTurn(beat)*13,a.home.y+sinTurn(beat)*6,t.pace);return;
  }
  watch(f,h);
  if(abs(h.x-f.x)<t.reach+7 && abs(h.y-f.y)<34 && !a.cooldown && allotted(s,f)) {
    prepare(f,h,s,'beckon');a.flight=true;return;
  }
  flyTo(f,clamp(h.x-f.facing*(t.reach*.77+sinTurn(beat)*4),6,roomOf(s).width-6),
    h.y-4+sinTurn(beat+.18)*9,t.pace);
}

function duringAttack(s,f) {
  const a=f.ai,t=a.t,age=a.clock,u=clamp(age/t.active,0,1);
  const flying=f.kind==='gargoyle'||f.kind==='apparition';
  if(a.mode==='descend') {
    a.drive=clamp((a.target.x-f.x)*.032,-.58,.58);
    if(age>62 || f.grounded && age>1) recover(f);
    return;
  }
  if(age>=t.active) {recover(f);a.flight=flying;return;}
  if(a.action==='dive') {
    a.flight=true;a.drive=a.diveX;a.lift=a.diveY;
  } else if(flying) {
    a.flight=true;a.drive=f.facing*t.lunge*(1-u);a.lift=a.strikeY*t.lunge;
  } else {
    a.drive=safePace(s,f,f.facing*t.lunge*(.23+.77*(1-u)**2));
  }
}

function intent(s,f,h) {
  const a=f.ai,t=a.t;
  clock(f);
  a.drive=0;a.lift=0;a.flight=false;a.brake=false;
  if(a.cooldown>0) a.cooldown--;
  if(f.kind==='spider') f.thread=spiderPin(s,f);
  if(!f.alive || f.hp<=0 || a.mode==='death') {a.brake=true;return;}
  if(a.mode==='hurt' || f.staggerTicks>0 || f.hurtTicks>0) {
    if(a.mode!=='hurt') mode(f,'hurt');
    a.brake=true;
    if(a.clock>=a.recoil && !(f.staggerTicks>0 || f.hurtTicks>0)) recover(f,8);
    return;
  }
  switch(a.mode) {
    case 'wake':
      a.flight=['spider','apparition','gargoyle'].includes(f.kind);
      if(a.clock<a.wake) return;
      mode(f,f.kind==='spider'?'hang':f.kind==='gargoyle'?'perch':'patrol');
      break;
    case 'windup':
      a.flight=a.action==='drop'||a.action==='dive'||a.action==='beckon';
      if(a.clock>=t.windup) {
        beginAttack(f,s);duringAttack(s,f);
      }
      return;
    case 'attack':case 'descend':
      duringAttack(s,f);return;
    case 'recover':
      a.flight=f.kind==='gargoyle'||f.kind==='apparition';
      if(a.clock<t.recovery) {
        if(a.flight) a.lift=-.28;
        return;
      }
      mode(f,f.kind==='gargoyle'?'return':f.kind==='spider'?'stalk':'patrol');
      break;
  }
  const visible=h.alive && h.hp>0 && see(s,f,h);
  a.notice=visible;
  switch(f.kind) {
    case 'gargoyle':gargoyle(s,f,h,visible);break;
    case 'spider':spider(s,f,h,visible);break;
    case 'apparition':apparition(s,f,h,visible);break;
    default:walkingOrder(s,f,h,visible);break;
  }
}

export function chooseFoeIntents(session) {
  if(!session.hunter) return;
  for(const f of session.registry.actors) {
    if(current(session,f)) intent(session,f,session.hunter);
  }
}

function paintPose(f) {
  const a=f.ai;
  switch(a.mode) {
    case 'patrol':case 'approach':case 'stalk':
      f.pose=abs(f.vx)>.1?'walk':'idle';break;
    case 'return':case 'hover':f.pose='fly';break;
    case 'descend':f.pose='drop';break;
    case 'brace':f.pose='guard';break;
    default:f.pose=a.mode;
  }
  f.state=a.mode;f.stateTick=a.clock;
  if(a.mode!=='patrol' && a.mode!=='approach' && a.mode!=='hover')
    f.animTick=a.clock;
}

export function moveFoes(session) {
  const registry=session.registry,space=spaceOf(session),set=setOf(session);
  const gone=[];
  for(const f of registry.actors) {
    if(!current(session,f)) continue;
    const a=f.ai;
    if((!f.alive || f.hp<=0) && a.mode!=='death') reactFoe(f,{type:'death'});
    if(a.mode==='death' && a.clock>=a.deathLength) {
      gone.push(f.id);continue;
    }
    if(a.brake) {
      f.vx=approach(f.vx,0,f.grounded?.17:.044);
      f.vy=Math.min(5.4,f.vy+.17);
    } else if(a.flight) {
      f.vx=approach(f.vx,a.drive,a.mode==='attack'?.67:.24);
      f.vy=approach(f.vy,a.lift,a.mode==='attack'?.61:.20);
    } else {
      f.vx=approach(f.vx,a.drive,a.mode==='attack'?.72:.20);
      f.vy=Math.min(a.mode==='descend'?4.3:5.5,f.vy+(a.mode==='descend'?.29:.203));
    }
    const contact=moveBody(f,{x:f.vx,y:f.vy},space);
    if(f.grounded && f.alive && f.support) loadSupport(set,f.support,f.weight);
    if(a.mode==='attack' && a.action==='dive' && (contact.left || contact.right ||
       contact.ceiling || contact.landed)) recover(f,32);
    if(a.mode==='descend' && contact.landed) {
      emit(session,'tremor',{actorId:f.id,x:f.x,y:f.y,gain:.62});
      // The feet arriving on the vault still have their last falling
      // contact this tick. The next intent enters the grounded recovery.
    }
    f.x=clamp(f.x,f.w*.5,Math.max(f.w*.5,roomOf(session).width-f.w*.5));
    if(f.y>roomOf(session).height+92) {
      emit(session,'foeLost',{actorId:f.id,targetKind:f.kind,x:f.x,y:f.y,sound:false});
      gone.push(f.id);continue;
    }
    paintPose(f);
  }
  for(const id of gone) retireActor(registry,id);
  registry.dirty=true;
}

/* ------------ Close weapons ------------ */

function edge(f,age,x,y) {
  const a=f.ai,t=a.t,u=clamp((age+.5)/t.active,0,1),front=f.facing;
  const root=point(x+front*f.w*.27,y-f.h*.55);
  let reach=t.reach,bend=a.strikeY;
  switch(a.action) {
    case 'cleave':
      // A descending head with an open interval under the haft at lift.
      bend=-1.06+1.80*Math.sin(u*Math.PI*.52);
      reach*=.48+.50*Math.sin((.08+.84*u)*Math.PI);
      break;
    case 'probe':reach*=.49+.51*Math.sin(Math.PI*u);break;
    case 'thrust':reach*=.45+.55*Math.sin(Math.PI*Math.min(1,u*1.2));break;
    case 'bite':root.y=y-f.h*.34;reach*=.40+.56*Math.sin(Math.PI*u);break;
    case 'beckon':bend+=sinTurn(u*.5)*.39;reach*=.55+.45*Math.sin(Math.PI*u);break;
  }
  return {root,tip:point(root.x+front*reach,root.y+bend*reach)};
}

export function collectFoeAttacks(session,out=[]) {
  out.length=0;
  for(const f of session.registry.actors) {
    if(!current(session,f) || !f.alive || f.hp<=0 || !f.attack) continue;
    const a=f.ai;
    if(a.mode!=='attack' && a.mode!=='descend') continue;
    const token=f.attack,t=a.t;
    const base={
      kind:a.action,weapon:a.action,sourceKind:'foe',ownerId:f.id,
      attackId:token.id,instance:token,hits:token.hits,mask:PREY,maxHits:1,
      damage:t.damage,material:f.material,deflectable:f.kind!=='armour',
      knockback:point(f.facing*t.shove,-1.28),radius:t.radius
    };
    if(a.action==='drop'||a.action==='dive') {
      const ox=a.action==='drop'?0:f.facing*f.w*.36;
      const oy=a.action==='drop'?-3:-f.h*.49;
      out.push({...base,a:point(f.prevX+ox,f.prevY+oy),b:point(f.x+ox,f.y+oy),
        radius:Math.min(6,f.w*.38),fromAlpha:0,toAlpha:1});
      continue;
    }
    const prior=edge(f,Math.max(0,a.clock-1),f.prevX,f.prevY);
    const now=edge(f,a.clock,f.x,f.y);
    out.push({...base,a:prior.tip,b:now.tip,fromAlpha:0,toAlpha:1});
    out.push({...base,a:now.root,b:now.tip,fromAlpha:1,toAlpha:1});
  }
  return out;
}

/** Pass the struck actor, not the attacker. Preserve velocity already
 * imparted by the contact solver, including the vertical axe impulse. */
export function reactFoe(f,event={}) {
  if(!f?.ai || !f.active) return;
  const a=f.ai,type=event.type??event.kind;
  if(f.hp<=0 || !f.alive || type==='death') {
    if(a.mode==='death') return;
    mode(f,'death');
    f.alive=false;f.hittable=false;
    f.pose='death';a.brake=true;a.flight=false;
    f.thread=null;
    return;
  }
  if(type==='deflect'||type==='parry'||event.deflected) {
    if(f.braced) a.cooldown=Math.max(a.cooldown,9);
    else {recover(f,17);f.pose='recover';}
    return;
  }
  if(type!=='hit' && type!=='damage' && type!=='hurt' && !(event.damage>0)) return;
  mode(f,'hurt');
  a.clock=0;a.fresh=true;
  a.notice=true;a.recoil=Math.max(5,num(event.staggerTicks,event.stunTicks,
    f.kind==='armour'?8:f.kind==='knight'?11:14));
  a.cooldown=Math.max(a.cooldown,a.recoil+5);
  a.brake=true;f.pose='hurt';
}