import { ACTORS, MOTION as T, WEAPONS, REGALIA } from '../data/codex.js';
import { HUNTER_SCALE } from '../data/production.js';
import { CHECKPOINTS } from '../data/encounters.js';
import { neutralCommand } from '../core/input.js';
import { spawnActor } from './actors.js';
import { findLandmark } from '../world/rooms.js';
import { moveBody, canStand } from '../world/physics.js';
import { loadSupport } from '../world/machinery.js';
import { createArsenal, stepGrapple, useSecondary } from '../systems/weapons.js';

const M=ACTORS.hunter,cap=REGALIA.charge.maximum;
const clamp=(v,l,r)=>Math.max(l,Math.min(r,v));
const approach=(v,to,by)=>v<to?Math.min(v+by,to):Math.max(v-by,to);
const spaceOf=s=>s.space??s;
const roomOf=s=>s.room??s.world?.room??s.space?.room;
const point=p=>Array.isArray(p)?{x:p[0],y:p[1]}:p;
const valid=p=>Number.isFinite(p?.x)&&Number.isFinite(p?.y);
const weapon=id=>WEAPONS.order.includes(id)?id:WEAPONS.order[0];
function emit(q,type,h,details={}) {
  const fields={actorId:h.id,ownerId:h.id,x:h.x,y:h.y,...details};
  if(q?.emit)q.emit(type,fields);else if(q)(q.events??q).push({type,...fields});
}
function dimensions(h) {
  h.w=h.standWidth=Math.round(M.w*HUNTER_SCALE);
  h.h=h.standHeight=Math.round(M.h*HUNTER_SCALE);
  h.crouchHeight=Math.round(M.crouchH*HUNTER_SCALE);
}
function initialise(h,facing) {
  h.prevFacing=h.facing=facing<0?-1:1;
  h.crouching=false;h.stance='stand';h.aim={x:h.facing,y:0};h.aimX=h.facing;h.aimY=0;
  h.command=neutralCommand();
  Object.assign(h,{coyote:0,jumpBuffer:0,jumpActive:false,cutJump:false,bufferCut:false,
    dropTicks:0,supportOneWay:false,landingTicks:0,jumpAge:0,stepDistance:0,stepSide:0,
    walkClock:0,wasTaut:false,releaseCarry:0,staggerTicks:0,hurtTicks:0,
    state:'idle',pose:'idle',prevPose:'idle',animTick:0,prevAnimTick:0,stateTick:0});
  h.arsenal=createArsenal(h);
}
export function spawnHunter(s,e) {
  const room=roomOf(s),p=point(e.foot??e.position??e);
  const foot=valid(p)?p:findLandmark(room,e.landmark??e.at??e.entry);
  const h=spawnActor(s.registry??s.space.registry,{kind:'hunter',group:'actors',
    x:foot.x,y:foot.y,facing:e.facing??1,hp:clamp(e.hp??M.hp,1,M.hp),maxHp:M.hp,
    secondary:weapon(e.secondary),charge:clamp(e.charge??REGALIA.charge.starting,0,cap),
    roomId:room.id,checkpoint:e.checkpoint??null,grounded:!!e.grounded});
  dimensions(h);initialise(h,h.facing);h.prevW=h.w;h.prevH=h.h;
  if(!e.airborne) {
    const q=moveBody(h,{x:0,y:0},spaceOf(s));
    h.supportOneWay=!!q.floor?.face.oneWay;h.coyote=h.grounded?T.coyoteTicks:0;
  }
  h.prevX=h.x;h.prevY=h.y;
  h.entryFoot={x:h.x,y:h.y,room:room.id,facing:h.facing};
  return s.hunter=h;
}
function latch(cmd) {
  if(!cmd)return neutralCommand();
  const c={...cmd,moveX:clamp(cmd.moveX||0,-1,1),aimX:Math.sign(cmd.aimX||0),aimY:Math.sign(cmd.aimY||0)};
  c.crouch=!!(cmd.crouch??(c.aimY>0));
  c.strikeAim=Array.isArray(cmd.strikeAim)?cmd.strikeAim.slice():cmd.strikeAim?{...cmd.strikeAim}:null;
  c.sweep=(cmd.sweep??[]).map(p=>Array.isArray(p)?p.slice():{...p});
  return c;
}
function stance(h,want,space) {
  if(want&&!h.crouching){h.crouching=true;h.h=h.crouchHeight;}
  else if(!want&&h.crouching&&canStand(h,space)){h.crouching=false;h.h=h.standHeight;}
}
function clearSupport(h) {
  h.grounded=false;h.support=h.supportFace=null;h.supportOneWay=false;
  h.supportVx=h.supportVy=h.supportU=0;
}
function leave(h,jump,q) {
  const sx=h.supportVx,sy=h.supportVy;clearSupport(h);
  h.coyote=h.jumpBuffer=h.landingTicks=h.jumpAge=0;
  h.jumpActive=jump;h.cutJump=false;h.vx+=sx;
  if(jump){h.vy=T.jump+sy;emit(q,'jump',h,{vx:h.vx,vy:h.vy});}
  else {h.vy=Math.max(.56,sy+.52);h.dropTicks=T.dropThroughTicks;emit(q,'dropThrough',h,{sound:false});}
}
const locked=h=>!h.alive||h.hp<=0||h.staggerTicks>0||h.hurtTicks>0;
function facing(h,c) {
  const a=h.arsenal;
  if(a.grapple||!['idle','recover'].includes(a.phase))return;
  if(c.strikePressed) {
    const x=c.strikeAim?.x??c.strikeAim?.[0]??c.aimX;
    if(x)h.facing=Math.sign(x);
  } else if(Math.abs(c.moveX)>.085)h.facing=Math.sign(c.moveX);
}
function accelerate(h,c,commit) {
  if(h.arsenal.grapple)return;
  const ground=h.grounded;
  if(locked(h)){if(ground)h.vx=approach(h.vx,0,T.brake*.44);return;}
  const speed=h.crouching&&ground?T.crouchWalk:T.walk;
  const to=c.moveX*speed*(commit?T.attackGroundControl:h.arsenal.phase==='guard'&&ground?.46:1);
  const ax=ground?T.accel:T.airAccel*(h.arsenal.phase==='idle'?1:T.attackAirControl);
  const drag=ground?T.brake:T.airBrake;
  if(!ground&&h.releaseCarry>0&&(!c.moveX||Math.sign(c.moveX)===Math.sign(h.vx))&&Math.abs(h.vx)>Math.abs(to))
    h.vx=approach(h.vx,to,T.airBrake*.30);
  else h.vx=approach(h.vx,to,Math.abs(to)<.015||commit?drag:ax);
}
export function stepHunterIntent(h,command,s) {
  const c=h.command=latch(command),space=spaceOf(s),a=h.arsenal,q=s.events;
  if(a.throwCooldown>0)a.throwCooldown--;
  for(const k of ['dropTicks','landingTicks','releaseCarry'])if(h[k]>0)h[k]--;
  if(locked(h)) {
    h.jumpBuffer=0;h.bufferCut=h.jumpActive=false;h.command=neutralCommand();
    accelerate(h,h.command,false);return;
  }
  if(c.switchPressed) {
    const seq=WEAPONS.order;h.secondary=seq[(seq.indexOf(h.secondary)+1)%seq.length];
    emit(q,'equip',h,{weapon:h.secondary,secondary:h.secondary});
  }
  if(h.grounded)h.coyote=T.coyoteTicks;
  if(c.jumpPressed&&!a.grapple){h.jumpBuffer=T.bufferTicks;h.bufferCut=!!c.jumpReleased||!c.jump;}
  else if(h.jumpBuffer>0){h.jumpBuffer--;if(c.jumpReleased)h.bufferCut=true;}
  const drop=!a.grapple&&h.grounded&&c.crouch&&h.supportOneWay&&h.jumpBuffer>0;
  const rising=!a.grapple&&h.jumpBuffer>0&&!drop;
  const commit=h.grounded&&!a.grapple&&(['windup','extend','dwell'].includes(a.phase)||
    (a.phase==='idle'&&c.strikePressed&&!c.jumpPressed));
  stance(h,!a.grapple&&h.grounded&&c.crouch&&!rising,space);
  facing(h,c);accelerate(h,c,commit);
  if(drop){leave(h,false,q);h.bufferCut=false;}
  else if(rising&&!commit&&!h.crouching&&(h.grounded||h.coyote>0))leave(h,true,q);
  else if(!h.grounded&&h.coyote>0)h.coyote--;
  if(a.grapple){h.jumpBuffer=h.coyote=0;h.bufferCut=h.jumpActive=false;}
  if(h.jumpActive) {
    h.jumpAge++;
    if(!h.cutJump&&h.vy<0&&(c.jumpReleased||h.bufferCut||!c.jump)) {
      h.vy=Math.max(T.jumpCut,h.vy);h.cutJump=true;h.bufferCut=false;
    }
    if(h.vy>=0)h.jumpActive=false;
  }
  if(c.secondaryPressed)useSecondary(a,h,space.registry??s.registry,q);
}
export function moveHunter(h,s) {
  const space=spaceOf(s),a=h.arsenal,c=h.command;
  h.impactVy=h.vy=Math.min(T.terminal,h.vy+T.gravity);
  const attached=!!a.grapple;
  stepGrapple(a,h,c,space,s.events);
  if(attached&&!a.grapple) {
    h.releaseCarry=18;
    if(!locked(h)&&c.jumpPressed&&h.grounded)leave(h,true,s.events);
  }
  const q=moveBody(h,a.ropeMotion??{x:h.vx,y:h.vy},space);
  h.supportOneWay=!!q.floor?.face.oneWay;
  if(q.ceiling){h.jumpActive=false;h.cutJump=true;}
  if(h.grounded&&h.support!=null)loadSupport(space.machines?.byId?space.machines:space.room?.machineSet,h.support,h.weight);
  if(a.grapple)a.ropeMotion=null;
  if(!h.grounded&&!h.coyote&&!h.jumpActive&&!a.grapple&&h.crouching)stance(h,false,space);
  if(q.landed) {
    h.landingTicks=T.landCompressTicks;h.stepDistance=h.walkClock=0;
    h.jumpActive=h.cutJump=false;h.coyote=T.coyoteTicks;
    emit(s.events,'land',h,{support:h.support,material:q.floor?.face.material,
      gain:clamp(.29+Math.abs(h.impactVy)*.11,.32,.97)});
  }
  if(h.grounded&&!h.crouching&&!locked(h)&&!a.grapple) {
    const d=Math.abs(q.dx-q.carriedX);h.walkClock+=d/T.walk;
    if(d>.1&&(h.stepDistance+=d)>=14) {
      h.stepDistance%=14;h.stepSide^=1;emit(s.events,'footstep',h,{side:h.stepSide,material:q.floor?.face.material});
    }
  }
  return q;
}
export function finishHunterPose(h,q) {
  const a=h.arsenal,c=h.command,ground=q?.grounded??h.grounded;
  h.stance=h.crouching?'crouch':ground?'stand':'air';
  let p,t;
  if(locked(h))p='hurt';
  else if(a.grapple){p='grapple';t=a.grapple.age;}
  else if(a.phase!=='idle'){p=a.phase;t=a.phaseTick;}
  else if(h.crouching)p='crouch';
  else if(!ground)p=h.vy<-.14?'jump':'fall';
  else if(h.landingTicks){p='land';t=T.landCompressTicks-h.landingTicks;}
  else if(Math.abs(h.vx)>.12){p='walk';t=Math.floor(h.walkClock);}
  else p='idle';
  const x=a.phase==='idle'?c.aimX:a.aim.x,y=a.phase==='idle'?c.aimY:a.aim.y;
  h.aim.x=h.aimX=x||(!y?h.facing:0);h.aim.y=h.aimY=y;
  h.stateTick=p===h.pose?h.stateTick+1:0;h.animTick=t??h.stateTick;h.pose=h.state=p;
}
export function restoreHunter(h,checkpoint) {
  const record=(typeof checkpoint==='string'?CHECKPOINTS[checkpoint]:checkpoint)??h.entryFoot;
  const room=typeof record.room==='object'?record.room:null;
  const raw=point(record.foot??record.position??record);
  const foot=valid(raw)?raw:room&&findLandmark(room,record.landmark);
  if(!valid(foot))throw new Error('Missing checkpoint foot');
  h.x=h.prevX=foot.x;h.y=h.prevY=foot.y;h.vx=h.vy=h.flashTicks=0;
  h.alive=h.active=h.hittable=true;h.dying=false;
  h.invulnTicks=record.invulnTicks??T.respawnGrace;h.maxHp=M.hp;h.hp=clamp(record.hp??M.hp,1,M.hp);
  h.charge=clamp(record.charge??h.charge,0,cap);h.secondary=weapon(record.secondary??h.secondary);
  h.roomId=room?.id??record.roomId??record.room??h.roomId;
  h.checkpoint=record.checkpoint??record.id??h.checkpoint;
  clearSupport(h);dimensions(h);initialise(h,record.facing??h.entryFoot?.facing??1);
  h.prevW=h.w;h.prevH=h.h;h.hurtboxes=null;h.attackId=0;h.hitIds.clear();h._oldBoxes.length=0;
  h.entryFoot={x:h.x,y:h.y,room:h.roomId,facing:h.facing};
  for(const box of h.worldBoxes) {
    Object.assign(box,{x:h.x-h.w/2,y:h.y-h.h,w:h.w,h:h.h});
    Object.assign(box.previous,{x:box.x,y:box.y,w:box.w,h:box.h});Object.assign(box.swept,box.previous);
  }
  return h;
}