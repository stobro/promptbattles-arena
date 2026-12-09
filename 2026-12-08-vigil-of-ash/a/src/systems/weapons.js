import { ACTORS, LAYERS, WEAPONS, REGALIA } from '../data/codex.js';
import { sinTurn, cosTurn } from '../core/math.js';
import { spawnActor, retireActor } from '../entities/actors.js';
import { attachmentPose } from '../world/machinery.js';
import { castSegment, constrainRope, sweepCapsule } from '../world/physics.js';

/*
 * Titheline and field instruments.
 *
 * One fixed tick:
 *   - The controller selects a stance, accelerates, and processes throw edges.
 *   - stepGrapple supplies a constrained MOTION for the ordinary body solver.
 *   - After locomotion, stepChain lays out the live chain in room coordinates.
 *   - Publish receptors; collect weaponSweeps and stepProjectiles' result.
 *   - Combat resolves the sweeps in order, sharing each instance's hits Set.
 *
 * A Sweep is a round stroke a -> b. fromAlpha/toAlpha specify the interval
 * over which the STROKE is swept against the receptors. A cross-section
 * sampled at the end of the tick has both values equal to 1. In particular
 * DON'T test an extended lash against a foe's entire tick of movement once
 * for every link: a foe can legitimately slip behind the extending tip.
 *
 * The owner of the weapon is identified by ID, never by a pooled reference.
 * `instance` = registry.newAttack(owner). Accepting a contact inserts its
 * target ID into instance.hits. A deflection counts as a contact too.
 * Projectiles can be retired after the first accepted contact when maxHits
 * is 1; later sweeps of the same instance still share the contact limit.
 *
 * nodes / prevNodes are permanent, sole-independent ROOM coordinates. The
 * renderer can replace the first pin with the interpolated cel's exact hand
 * socket. The simulation grip below is a kinematic wrist, so neither atlas
 * readiness nor drawing a different number of frames changes chain reach.
 */

const C = WEAPONS.chain;
const finite = Number.isFinite;
const number = (...values) => values.find(finite) ?? 0;
const limit = (n,a,b) => Math.max(a, Math.min(b,n));
const unit = x => limit(x,0,1);
const mix = (a,b,t) => a+(b-a)*t;
const ease = t => { t=unit(t); return t*t*(3-2*t); };
const point = (x=0,y=0) => ({x,y});
const set = (p,x,y) => { p.x=x; p.y=y; return p; };
const blend = (a,b,t) => point(mix(a.x,b.x,t),mix(a.y,b.y,t));
const tau = 2*Math.PI;
const bearing = (x,y) => Math.atan2(y,x)/tau;
const wrap = t => t-Math.floor(t);
const shortest = (a,b) => wrap(b-a+.5)-.5;
const sign = n => n<0?-1:n>0?1:0;

const SOLID = LAYERS.SOLID;
const FOES = (LAYERS.FOE | LAYERS.ENEMY | LAYERS.BOSS) |
  ['tollkeeper','gargoyle','knight','armour','spider','apparition','heir']
    .reduce((m,k)=>m|(ACTORS[k]?.layer??0),0);
const HUNTER = ACTORS.hunter.layer ?? LAYERS.HUNTER ?? LAYERS.PLAYER;
const MISSILES = LAYERS.PROJECTILE ?? LAYERS.MISSILE ?? 0;
const TARGETS = FOES | LAYERS.BREAKABLE;
const GUARD = C.guard ?? {};
const ROPE = WEAPONS.grapple ?? C.grapple ?? {};
const N = limit(Math.round(number(C.links,C.linkCount,11)),6,24);
const REACH = Math.max(8,number(C.reach,C.length,64));
const GUARD_REACH = number(GUARD.reach,C.guardReach,REACH*.69);
const TIP = number(C.tipRadius,C.radius,2.5);
const GAUGE = number(C.linkRadius,1.45);
const CAST_RANGE = number(ROPE.range,ROPE.maxLength,ROPE.reach,REACH+15);
const STAGES = ['windup','extend','dwell','retract','recover'];
const DEFAULT_TIMES = [4,5,3,7,5];
const TIMES = {};
for (let i=0;i<STAGES.length;i++) {
  const k=STAGES[i];
  TIMES[k]=Math.max(1,Math.round(number(C[k+'Ticks'],C.timing?.[k],
    C.phases?.[k]?.ticks,C.phases?.[k],C[k],DEFAULT_TIMES[i])));
}

function post(queue,type,fields) {
  if (!queue) return;
  if (queue.emit) queue.emit(type,fields);
  else (queue.events??queue).push({...fields,type});
}

function machines(space) {
  return space.machines?.byId ? space.machines :
    space.room?.machineSet ?? space.machineSet;
}

function blocked(h) {
  return !h.alive || h.hp<=0 || h.staggerTicks>0 || h.hurtTicks>0;
}

function direction(x,y,facing) {
  let a=sign(x||0),b=sign(y||0);
  if (!a&&!b) a=facing<0?-1:1;
  return {x:a,y:b,turn:bearing(a,b)};
}

function edgeDirection(cmd,h) {
  const e=cmd.strikeAim;
  return direction(e?.x??e?.aimX??e?.[0]??cmd.aimX,
    e?.y??e?.aimY??e?.[1]??cmd.aimY,h.facing);
}

function weaponSpec(k) {
  return WEAPONS[k] ?? WEAPONS.secondary?.[k] ?? {};
}

export function createArsenal(owner) {
  const nodes=Array.from({length:N+1},()=>point(owner.x,owner.y-owner.h*.69));
  return {
    ownerId:owner.id,phase:'idle',phaseTick:0,age:0,
    aim:direction(owner.facing,0,owner.facing),turn:owner.facing<0?.5:0,
    nodes,prevNodes:nodes.map(p=>({...p})),initialised:false,
    hand:point(),tip:point(),tension:0,
    attack:null,sweeps:[],pending:null,pendingTicks:0,
    guardAge:0,guardTravel:0,guardSpeed:0,guardTarget:null,spinSign:1,
    candidate:null,grapple:null,ropeMotion:null,
    throwCooldown:0,recovery:0
  };
}

function phase(a,id) {
  a.phase=id; a.phaseTick=0;
}

function cancel(a) {
  a.grapple=null; a.ropeMotion=null; a.candidate=null;
  a.attack=null; a.pending=null; a.pendingTicks=0;
  a.guardTarget=null;
  phase(a,'idle');
}

// The shoulder descends with the actual collider when crouching. A swing
// behind the back turns the forearm, not the entire body collider.
function grip(h,turn,out,extension=0) {
  const forward=h.facing<0?-1:1;
  const shoulderX=h.x+forward*1.5;
  const shoulderY=h.y-Math.max(5,h.h*.72);
  return set(out,shoulderX+forward*1.5+cosTurn(turn)*(3+4*extension),
    shoulderY+1+sinTurn(turn)*(3+4*extension));
}

function ropeSocket(h,a) {
  const g=a.grapple;
  return {x:(g?.handSide??h.facing)*3,y:-h.h*.82};
}

function pinPosition(set,id,t) {
  return set && id ? attachmentPose(set,id,t) : null;
}

/*
 * Casting has a forgiving mouth but not an infinite cone. Prefer the
 * ring most nearly on the written ray. The pilot has to get into range
 * and clear the masonry by exactly the same rules as a keyboard player.
 */
function selectRing(a,h,cmd,space) {
  if (a.aim.y>=0 || !cmd.strike || cmd.strikeReleased) return null;
  const set=machines(space);
  if (!set) return null;
  const p=grip(h,a.aim.turn,point(),.6);
  const ux=cosTurn(a.aim.turn),uy=sinTurn(a.aim.turn);
  const masonry=geometry(space);
  let best=null,rank=Infinity;
  for (const pin of set.anchors) {
    if (pin.spec?.grapple===false || pin.spec?.enabled===false) continue;
    const m=pin.machine;
    if (m.kind!=='ring' && m.kind!=='chandelier' && !pin.spec?.grapple) continue;
    const id=m.id+'/'+pin.id,q=pinPosition(set,id,1);
    if (!q) continue;
    const dx=q.x-p.x,dy=q.y-p.y,d=Math.hypot(dx,dy);
    if (dy>-3 || d>CAST_RANGE || d<5) continue;
    const cosine=(ux*dx+uy*dy)/d;
    if (cosine<.735) continue;
    const grade=d+(1-cosine)*CAST_RANGE*1.9;
    if (grade>=rank) continue;
    const wall=castSegment(masonry,p,q,SOLID);
    if (wall && wall.distance<d-2) continue;
    rank=grade;best=id;
  }
  return best;
}

function startCast(a,h,aim,cmd,space,events) {
  a.aim=aim;a.turn=aim.turn;
  a.pending=null;a.pendingTicks=0;
  a.attack=space.registry.newAttack(h);
  a.age=0;a.guardTarget=null;a.recovery=0;
  a.candidate=selectRing(a,h,cmd,space);
  phase(a,'windup');
  post(events,'chainCast',{ownerId:h.id,x:h.x,y:h.y-h.h*.65,
    aimX:aim.x,aimY:aim.y,attackId:a.attack.id});
}

function beginGuard(a,h,space) {
  phase(a,'guard');
  a.guardAge=0;a.guardTravel=0;
  a.spinSign=h.facing<0?-1:1;
  a.guardSpeed=a.spinSign*.018;a.guardTarget=null;
  a.attack=space.registry.newAttack(h);
}

function advancePhase(a,h,cmd,space,events) {
  if (!TIMES[a.phase] || a.phaseTick+1<TIMES[a.phase]) {
    a.phaseTick++;return;
  }
  switch (a.phase) {
    case 'windup': phase(a,'extend'); break;
    case 'extend': phase(a,'dwell'); break;
    case 'dwell':
      a.candidate=null;
      phase(a,'retract');
      post(events,'chainReturn',{ownerId:h.id,x:a.tip.x,y:a.tip.y});
      break;
    case 'retract':
      if (cmd.strike && !cmd.strikeReleased) beginGuard(a,h,space);
      else phase(a,'recover');
      break;
    case 'recover':
      a.attack=null;phase(a,'idle');break;
  }
}

function guardTurn(a,h,cmd,space,events) {
  if (!cmd.strike || cmd.strikeReleased) {
    a.attack=null;phase(a,'recover');return;
  }
  let target=null;
  // Retain ordered octants between ticks, including a half-circle that
  // began and ended on the horizontal axis during a single display frame.
  const aims=cmd.sweep??[];
  let previous=a.guardTarget??a.turn,travel=0;
  for (const p of aims) {
    const x=p.x??p.aimX??p[0],y=p.y??p.aimY??p[1];
    if (!x&&!y) continue;
    const t=bearing(x,y);
    travel+=shortest(previous,t);previous=t;target=t;
  }
  if (cmd.aimX||cmd.aimY) target=bearing(cmd.aimX,cmd.aimY);
  if (Math.abs(travel)>.015) a.spinSign=sign(travel);

  let wanted;
  if (target==null) {
    wanted=a.spinSign*number(GUARD.turnPerTick,GUARD.spinPerTick,.048);
  } else {
    let error=shortest(a.turn,target);
    if (Math.abs(error)>.485 || Math.abs(travel)>.49)
      error=Math.abs(error)*a.spinSign;
    wanted=limit(error*.59,-.092,.092);
    if (Math.abs(error)>.025) a.spinSign=sign(error);
  }
  const old=a.turn;
  a.guardSpeed=mix(a.guardSpeed,wanted,target==null?.34:.64);
  a.turn=wrap(a.turn+a.guardSpeed);
  a.guardTarget=target;
  a.guardTravel+=Math.abs(shortest(old,a.turn));
  a.guardAge++;
  const oct=Math.round(a.turn*8)/8;
  a.aim=direction(Math.round(cosTurn(oct)),Math.round(sinTurn(oct)),h.facing);
  // A still guard intercepts every NEW missile, but isn't an infinite
  // damage source for an enemy standing on the last link.
  if (a.guardTravel>=.88 && a.guardAge>=12) {
    a.attack=space.registry.newAttack(h);
    a.guardTravel=0;a.guardAge=0;
    post(events,'guardSweep',{ownerId:h.id,x:a.tip.x,y:a.tip.y});
  }
}

function attach(a,h,pin,id,events) {
  const offset={x:h.facing*3,y:-h.h*.82};
  const x=h.x+offset.x,y=h.y+offset.y;
  a.grapple={
    id,machineId:pin.machineId,anchor:pin.id,handSide:h.facing,
    length:Math.max(4,Math.hypot(x-pin.x,y-pin.y)),
    tension:0,tangentSpeed:0,age:0
  };
  a.candidate=null;a.attack=null;a.pending=null;
  phase(a,'grapple');
  post(events,'grappleAttach',{ownerId:h.id,anchorId:id,machineId:pin.machineId,
    x:pin.x,y:pin.y});
}

function release(a,h,why,events) {
  const id=a.grapple?.id;
  a.grapple=null;a.ropeMotion=null;a.candidate=null;a.attack=null;
  a.pending=null;a.pendingTicks=0;
  phase(a,'recover');
  post(events,'grappleRelease',{ownerId:h.id,anchorId:id,reason:why,
    x:h.x,y:h.y-h.h*.8,vx:h.vx,vy:h.vy});
}

/*
 * Gravity has already been added to owner.vy. Preserve world-space release
 * velocity: subtract/add the bail velocity inside constrainRope, NOT here
 * and again at detach. Never write an unswept x/y into the actual actor.
 */
export function stepGrapple(a,h,cmd,space,events) {
  a.ropeMotion=null;
  const g=a.grapple;
  if (!g) return;
  const set=machines(space),old=pinPosition(set,g.id,0),now=pinPosition(set,g.id,1);
  if (!now || !old || blocked(h) || cmd.jumpPressed || cmd.strikeReleased || !cmd.strike) {
    release(a,h,!now?'lost':blocked(h)?'hurt':cmd.jumpPressed?'leap':'loose',events);
    return;
  }
  const socket=ropeSocket(h,a);
  const b={x:h.x,y:h.y,vx:h.vx,vy:h.vy};
  const options={socket,moveX:cmd.moveX??0,pump:number(ROPE.pump,ROPE.pumpAccel,.092),
    maxSwingSpeed:number(ROPE.maxSwingSpeed,ROPE.maxSpeed,5.4)};
  // Apply effort at the old radius; then solve the length at the NEW bail.
  // A ceiling that moves away from the hunter actually pulls on the rope.
  constrainRope(b,old,g.length,options);
  b.x+=b.vx;b.y+=b.vy;
  const solution=constrainRope(b,now,g.length,{...options,moveX:0});
  a.ropeMotion=point(b.x-h.x,b.y-h.y);
  h.vx=b.vx;h.vy=b.vy;
  g.tension=solution.tension;g.tangentSpeed=solution.tangentSpeed;g.age++;
  return a.ropeMotion;
}

function geometry(space) {
  // Cast against the architectural volume, not the hurtboxes of every
  // breakable. A candle yields to a lash; a sealed armorial wall does not.
  return {room:space.room??(space.compiled?space:null),machines:machines(space),
    tiles:space.tiles,faces:space.faces};
}

function layRope(a,h,pin) {
  const off=ropeSocket(h,a);
  const x=h.x+off.x,y=h.y+off.y,dx=pin.x-x,dy=pin.y-y;
  const dist=Math.hypot(dx,dy),slack=Math.max(0,a.grapple.length-dist);
  for (let i=0;i<=N;i++) {
    const u=i/N;
    set(a.nodes[i],x+dx*u,y+dy*u+
      Math.sin(Math.PI*u)*Math.min(7,Math.sqrt(slack)*1.65));
  }
  a.turn=bearing(dx,dy);a.tension=unit(1-slack*.18);
  a.aim=direction(sign(dx),-1,h.facing);
}

function chainShape(a,h,cmd,space,events) {
  const p=a.phase,par=TIMES[p]?unit((a.phaseTick+1)/TIMES[p]):1;
  let angle=a.turn,len=7,bow=3,curl=0,extension=0;
  const pin=a.candidate && cmd.strike && !cmd.strikeReleased ?
    pinPosition(machines(space),a.candidate,1):null;
  const wrist=grip(h,angle,a.hand,
    p==='guard'?.6:p==='dwell'?1:p==='extend'?ease(par):0);
  let targetDist=REACH;
  if (pin && (p==='extend'||p==='dwell')) {
    const dx=pin.x-wrist.x,dy=pin.y-wrist.y;
    targetDist=Math.hypot(dx,dy);
    if (targetDist<=CAST_RANGE+2) angle=bearing(dx,dy);
    else {a.candidate=null;targetDist=REACH;}
  }

  switch (p) {
    case 'idle':
      angle=.25+h.facing*.07;
      len=h.crouching?5:9;bow=1.5;curl=.28*h.facing;
      set(wrist,h.x+h.facing*4,h.y-h.h*.56); break;
    case 'windup':
      angle=a.aim.turn-h.facing*(.26+.14*ease(par));
      len=8+6*par;bow=3;curl=h.facing*.20;break;
    case 'extend':
      extension=1-(1-par)**1.65;
      len=mix(8,targetDist,extension);bow=5*(1-extension);
      curl=-h.facing*.18*(1-extension);break;
    case 'dwell':
      len=targetDist;bow=.65*par;break;
    case 'retract': {
      const fold=ease(par);
      len=mix(REACH,10,fold);bow=2+8*Math.sin(par*Math.PI);
      curl=h.facing*(.035+.28*fold);break;
    }
    case 'recover':
      angle=mix(.25,angle,1-ease(par));
      len=10-2*par;bow=3;curl=h.facing*.18;break;
    case 'guard':
      len=GUARD_REACH*(.88+.12*unit(Math.abs(a.guardSpeed)*20));
      bow=1;curl=-a.guardSpeed*2.5;break;
  }
  a.tension=p==='guard'?.73:p==='dwell'?1:
    p==='extend'?extension:p==='retract'?1-ease(par):.16;

  const geo=geometry(space);
  let stop=null;
  for (let i=0;i<=N;i++) {
    const u=i/N,t=angle+curl*u*u;
    const x=wrist.x+len*u*cosTurn(t);
    const y=wrist.y+len*u*sinTurn(t)+Math.sin(u*Math.PI)*bow;
    const node=a.nodes[i];
    if (!stop && i>0 && (p==='extend'||p==='dwell'||p==='guard'||p==='retract')) {
      const before=a.nodes[i-1];
      set(node,x,y);
      const hit=castSegment(geo,before,node,SOLID);
      if (hit) stop=hit.point;
    }
    set(node,stop?.x??x,stop?.y??y);
  }
  const end=a.nodes[N];
  if (pin && a.candidate && !stop && (p==='extend'||p==='dwell') &&
      Math.hypot(end.x-pin.x,end.y-pin.y)<=number(ROPE.catchRadius,5)) {
    attach(a,h,pin,a.candidate,events);
    layRope(a,h,pin);
  }
}

function payload(token,kind,mask,damage,kx,ky,extra) {
  return {
    ownerId:token.ownerId,attackId:token.id,instance:token,
    hits:token.hits,kind,weapon:kind,mask,damage,knockback:point(kx,ky),
    maxHits:Infinity,...extra
  };
}

function stroke(out,base,a,b,radius,t0,t1,extra) {
  out.push({...base,a:point(a.x,a.y),b:point(b.x,b.y),
    radius,fromAlpha:t0,toAlpha:t1,...extra});
}

/*
 * Trace the material of a moving blade, not just its final bearing. A
 * long side-on sweep gets transport strokes along its length; a dead
 * still guard needs only its final section. The final section uses the
 * exact physical radius (no velocity-dependent enlargement).
 */
function ribbon(out,base,a0,b0,a1,b1,r,end=1) {
  const da=Math.hypot(a1.x-a0.x,a1.y-a0.y);
  const db=Math.hypot(b1.x-b0.x,b1.y-b0.y);
  if (Math.max(da,db)>.24) {
    const length=Math.max(Math.hypot(b0.x-a0.x,b0.y-a0.y),
      Math.hypot(b1.x-a1.x,b1.y-a1.y));
    const divisions=limit(Math.ceil(length/Math.max(1.4,r*1.6)),1,16);
    for (let j=0;j<=divisions;j++) {
      const u=j/divisions;
      stroke(out,base,blend(a0,b0,u),blend(a1,b1,u),r,0,end);
    }
  }
  if (Math.abs(a1.x-b1.x)+Math.abs(a1.y-b1.y)>.05)
    stroke(out,base,a1,b1,r,end,end);
}

function registerLash(a,h) {
  const guard=a.phase==='guard';
  if (!a.attack || (!guard && a.phase!=='extend' && a.phase!=='dwell')) return;
  const vx=cosTurn(a.turn),vy=sinTurn(a.turn);
  const damage=guard?number(GUARD.damage,C.guardDamage,1):
    number(C.damage,C.strikeDamage,2);
  const kick=guard?number(GUARD.knockback,1.35):number(C.knockback,2.6);
  const base=payload(a.attack,guard?'guard':'chain',guard?TARGETS|MISSILES:TARGETS,
    damage,vx*kick,vy*kick-.66,{deflect:guard,phase:a.phase});
  for (let i=1;i<=N;i++) {
    const b=a.nodes[i],p=a.nodes[i-1];
    if (i>1 && b.x===p.x && b.y===p.y) continue;
    ribbon(a.sweeps,base,a.prevNodes[i-1],a.prevNodes[i],p,b,GAUGE);
  }
  stroke(a.sweeps,base,a.prevNodes[N],a.nodes[N],TIP,0,1,{tip:true});
}

/** Call AFTER moving the owner, including on ticks with no input edges. */
export function stepChain(a,h,cmd,space,events) {
  a.sweeps.length=0;
  for (let i=0;i<=N;i++) Object.assign(a.prevNodes[i],a.nodes[i]);
  if (blocked(h)) {
    if (a.grapple) release(a,h,'hurt',events);
    cancel(a);
  } else {
    if (a.pendingTicks>0 && --a.pendingTicks===0) a.pending=null;
    if (a.phase==='guard' && cmd.strikePressed) {
      // A release and re-press may both have happened between ticks.
      phase(a,'recover');
      a.phaseTick=TIMES.recover-1;
    }
    if (cmd.strikePressed && !a.grapple) {
      a.pending=edgeDirection(cmd,h);
      a.pendingTicks=Math.max(2,number(C.bufferTicks,7));
    }
    if (a.phase==='guard') {
      a.phaseTick++;guardTurn(a,h,cmd,space,events);
    } else if (!a.grapple && a.phase!=='idle') {
      advancePhase(a,h,cmd,space,events);
    }
    if (a.phase==='idle' && a.pending)
      startCast(a,h,a.pending,cmd,space,events);
  }

  let pin=a.grapple && pinPosition(machines(space),a.grapple.id,1);
  if (pin) layRope(a,h,pin);
  else {
    if (a.grapple) release(a,h,'lost',events);
    if (a.phase==='idle') a.turn=h.facing<0?.5:0;
    chainShape(a,h,cmd,space,events);
  }
  if (!a.initialised) {
    for (let i=0;i<=N;i++) Object.assign(a.prevNodes[i],a.nodes[i]);
    a.initialised=true;
  }
  Object.assign(a.hand,a.nodes[0]);Object.assign(a.tip,a.nodes[N]);
  a.age++;
  registerLash(a,h);
}

/** Returned array belongs to the caller; the records describe this tick. */
export function weaponSweeps(a,out=[]) {
  out.length=0;
  for (const s of a.sweeps) out.push(s);
  return out;
}

// Flight hit profiles in the same centre-local coordinates as the engravings.
// The axe's open beard is NOT a big square hitbox centred on the haft.
const STEEL={
  blade:[[-4,0,11,0,1.3]],
  axe:[[6,-11,10,-7,2],[10,-7,11,-2,2.1],[11,-2,8,3,2]],
  fallingPane:[[-6,-2,9,.5,2.0]],
  shock:[[-7,0,7,-1,3.4]]
};
const FLIGHT={
  blade:{cost:1,speed:5.4,up:-.17,gravity:0,spin:0,life:92,damage:2,cooldown:14},
  axe:{cost:2,speed:2.32,up:-4.65,gravity:.125,spin:.042,life:116,damage:4,cooldown:24},
  relic:{cost:4,speed:0,up:0,gravity:0,spin:0,life:18,damage:6,cooldown:42}
};

function equipped(h) {
  return WEAPONS.order.includes(h.secondary)?h.secondary:WEAPONS.order[0];
}

function facingThrow(h,w,k) {
  const f=h.facing<0?-1:1,cmd=h.command??{},def=FLIGHT[k];
  const speed=Math.abs(number(w.speedX,w.vx,w.speed,def.speed));
  if (k==='relic') return {vx:0,vy:0,turn:0};
  const rise=number(w.speedY,w.vy,w.launchY,def.up);
  if (k==='axe') return {vx:f*speed,vy:rise>0?-rise:rise,turn:f*.035};
  const dy=cmd.aimY<0?-.48:cmd.aimY>0&&!h.grounded?.5:0;
  const vx=f*speed/Math.hypot(1,dy),vy=dy?speed*dy/Math.hypot(1,dy):rise;
  return {vx,vy,turn:bearing(vx,vy)};
}

export function useSecondary(a,h,registry,events) {
  if (!registry || blocked(h) || a.throwCooldown>0 || a.grapple) return false;
  const kind=equipped(h),def=FLIGHT[kind];
  if (!def || registry.projectiles.length>=registry.capacities.projectiles) return false;
  const w=weaponSpec(kind),cost=Math.max(0,number(w.cost,w.chargeCost,def.cost));
  const funds=number(h.charge,REGALIA.charge.starting);
  if (funds<cost) {
    post(events,'emptyRelic',{ownerId:h.id,weapon:kind,x:h.x,y:h.y,sound:false});
    return false;
  }

  const {vx,vy,turn}=facingThrow(h,w,kind);
  const direction=h.facing<0?-1:1;
  const x=h.x+(kind==='relic'?0:direction*(h.w*.5+3));
  const cy=h.y-h.h*(h.crouching?.65:.71);
  const token=registry.newAttack(h);
  const duration=Math.max(1,Math.round(number(w.lifeTicks,w.lifetime,w.life,def.life)));
  const p=spawnActor(registry,{
    group:'projectiles',kind,x,y:cy+2,w:4,h:4,vx,vy,
    facing:direction,turn,prevTurn:turn,flightTick:0,life:duration,
    damage:number(w.damage,def.damage),
    gravity:number(w.gravity,def.gravity),spin:direction*number(w.spinPerTick,w.spin,def.spin),
    ownerId:h.id,faction:h.faction,targetMask:kind==='relic'?FOES:TARGETS,
    maxHits:kind==='relic'?Infinity:Math.max(1,number(w.maxHits,
      w.pierce===true?6:w.pierce!=null&&finite(w.pierce)?1+w.pierce:undefined,
      kind==='axe'?3:1)),
    attackId:token.id,material:kind==='relic'?'glass':'iron',
    hittable:false,pulseRadius:number(w.radius,w.pulseRadius,109),
    knockback:number(w.knockback,kind==='axe'?2.95:2.1)
  });
  // spawnActor owns mutable data. Install the token after construction so
  // every sample of a projectile references precisely one Set.
  p.attack=token;p.hitIds=token.hits;
  h.charge=funds-cost;
  a.throwCooldown=Math.max(1,number(w.cooldownTicks,w.cooldown,w.recoveryTicks,def.cooldown));
  post(events,kind==='relic'?'relicPulse':'throw',{
    weapon:kind,x,y:cy,ownerId:h.id,projectileId:p.id,attackId:token.id,radius:p.pulseRadius
  });
  return true;
}

function flightToken(r,p) {
  if (p.attack?.hits instanceof Set) return p.attack;
  // A projectile restored from storage can bind its previous hit ledger
  // without allocating a new attack ID and striking a second time.
  const t=p.attackId ? {id:p.attackId,ownerId:p.ownerId,hits:p.hitIds} :
    r.newAttack(p.ownerId??p.id);
  if (!(t.hits instanceof Set)) t.hits=new Set(t.hits??[]);
  p.hitIds=t.hits;p.attack=t;p.attackId=t.id;
  return t;
}

function endPoint(cx,cy,turn,x,y) {
  const c=cosTurn(turn),s=sinTurn(turn);
  return point(cx+x*c-y*s,cy+x*s+y*c);
}

function flightProfile(p,cx,cy,turn) {
  const recipe=STEEL[p.kind];
  if (!recipe) {
    const pos=point(cx,cy);
    return [{a:pos,b:pos,r:Math.max(.5,number(p.radius,p.w*.43))}];
  }
  return recipe.map(([x,y,u,v,r])=>({
    a:endPoint(cx,cy,turn,x,y),b:endPoint(cx,cy,turn,u,v),r
  }));
}

// Walls stop the implement at the time its metal touches them. Contacts
// at or before that time remain available for the ordered combat pass.
function obstruction(geo,before,after,mask) {
  let first=null;
  for (let i=0;i<before.length;i++) {
    const s=before[i],e=after[i];
    const n=Math.max(1,Math.ceil(Math.hypot(s.b.x-s.a.x,s.b.y-s.a.y)/(s.r*1.8)));
    for (let j=0;j<=n;j++) {
      const u=j/n;
      const z=sweepCapsule(geo,blend(s.a,s.b,u),blend(e.a,e.b,u),s.r,mask,[])[0];
      if (z && (!first || z.t<first.t)) first=z;
    }
  }
  return first;
}

function removeShot(r,p,reason,events) {
  if (reason==='stone') {
    const type=p.kind==='fallingPane'?'paneImpact':p.kind==='shock'?'kilnIgnite':'projectileClink';
    post(events,type,{projectileId:p.id,ownerId:p.ownerId,weapon:p.kind,
      material:p.kind==='fallingPane'?'glass':'iron',
      x:p.x,y:p.y-p.h*.5,sound:type==='projectileClink'?'ironHit':undefined,gain:.52});
  }
  retireActor(r,p.id);
}

/*
 * Also advances hostile falling panes and floor shocks. Boss AI supplies
 * their velocities, targetMask, damage and lifetime at admission; it
 * doesn't maintain a second projectile clock. A shot spawned during a
 * hit-stop should first be stepped on the next actual simulation tick.
 */
export function stepProjectiles(registry,space,events) {
  const out=registry.projectileSweeps??(registry.projectileSweeps=[]);
  out.length=0;
  const geo=geometry(space);
  // Retirement compacts the ordered live list. Iterate an ID snapshot so
  // a contact at a wall can't skip the next axe in the original order.
  for (const id of registry.projectiles.map(p=>p.id)) {
    const p=registry.byId.get(id);
    if (!p) continue;
    const token=flightToken(registry,p);
    const maxHits=p.maxHits??(p.kind==='shock'||p.kind==='relic'?Infinity:1);
    if (p.spent || token.hits.size>=maxHits || !p.alive || p.life===0) {
      removeShot(registry,p,'spent',events);continue;
    }
    const owner=registry.byId.get(token.ownerId);
    const hostile=p.faction==='foe'||p.faction==='enemy'||
      (owner && owner.kind!=='hunter') || p.kind==='fallingPane'||p.kind==='shock';
    const mask=p.targetMask??(hostile?HUNTER:TARGETS);
    const side=sign(p.vx)||p.facing;
    const kb=p.knockback;
    const base=payload(token,p.kind,mask,number(p.damage,1),
      finite(kb?.x)?kb.x:side*number(kb,1.7),number(kb?.y,-.86),{
        projectileId:p.id,maxHits,deflectable:p.deflectable??hostile,
        material:p.material,sourceKind:'projectile'
      });
    const t=p.flightTick=number(p.flightTick)+1;
    const life=Math.max(1,number(p.life,p.lifeTicks,p.ttl,120));
    const cx=p.x,cy=p.y-p.h*.5;
    p.prevTurn=number(p.turn,p.facing<0?.5:0);

    if (p.kind==='relic') {
      const radius=number(p.pulseRadius,109)*ease(Math.min(1,t/(life*.69)));
      const pos=point(cx,cy);
      stroke(out,base,pos,pos,Math.max(1,radius),1,1,{pulse:true});
      p.radius=radius;
    } else {
      const vx=number(p.vx),vy=number(p.vy),gravity=number(p.gravity);
      const dx=vx,dy=vy+gravity*.5;
      const turn=p.prevTurn+number(p.spin);
      const before=flightProfile(p,cx,cy,p.prevTurn);
      const after=flightProfile(p,cx+dx,cy+dy,turn);
      // A wave travelling along the pavement has its own authored end of
      // travel. Its lowest flame pixels must not collide with its support.
      const worldMask=p.worldMask??(p.kind==='shock'||p.ignoreTerrain?0:SOLID);
      const wall=worldMask?obstruction(geo,before,after,worldMask):null;
      const until=wall?.t??1;
      p.x+=dx*until;p.y+=dy*until;p.turn=mix(p.prevTurn,turn,until);
      p.vy=vy+gravity*until;
      for (let j=0;j<before.length;j++) {
        const s=before[j],e=after[j],a=blend(s.a,e.a,until),b=blend(s.b,e.b,until);
        if (s.a===s.b) stroke(out,base,s.a,a,s.r,0,until);
        else ribbon(out,base,s.a,s.b,a,b,s.r,until);
      }
      if (wall) {removeShot(registry,p,'stone',events);continue;}
    }
    if (t>=life || (space.room && (p.x< -96||p.x>space.room.width+96||
        p.y>space.room.height+112))) removeShot(registry,p,'expired',events);
  }
  // Hostile missiles can themselves be receptors of the linked guard.
  registry.dirty=true;
  return out;
}