import { ACTORS, LAYERS, MOTION, REGALIA, WEAPONS } from '../data/codex.js';
import { LOOT } from '../data/encounters.js';
import { spawnActor, retireActor } from '../entities/actors.js';
import { applyRoomChange } from '../world/rooms.js';
import { moveBody, sweepCapsule, testHazards } from '../world/physics.js';
import { reactFoe } from '../ai/foes.js';
import { reactHeir } from '../ai/sovereign.js';

/*
 * A contact is a proposal, not damage. In particular one axe has several
 * cutting edges, and a chain has transport strokes AND cross sections.
 * Collect proposals against one published pose, sort them in tick time,
 * then commit. Only the commit can write an attack's receipt (hits Set).
 *
 * Keep IDs, not pooled actor references, in the ordered list. A candle
 * breaking, a projectile being intercepted, or a phase change can
 * invalidate a later proposal in the very same tick.
 */

const finite = Number.isFinite;
const n = (...values) => values.find(finite) ?? 0;
const clamp = (x,a,b) => Math.max(a,Math.min(b,x));
const sat = x => clamp(x,0,1);
const mix = (a,b,t) => a+(b-a)*t;
const pt = (x,y) => ({x,y});
const interpolate = (a,b,t) => pt(mix(a.x,b.x,t),mix(a.y,b.y,t));
const distance = (p,q) => Math.hypot(q.x-p.x,q.y-p.y);
const own = (v,k) => v!=null && Object.prototype.hasOwnProperty.call(v,k);
const spaceOf = s => s.space ?? s;
const ZERO = Object.freeze({x:0,y:0});

function emit(s,type,fields) {
  return s.events.emit(type,fields);
}

function healthStop(s,amount) {
  s.hitStop = Math.max(n(s.hitStop),Math.max(0,Math.round(amount)));
}

function poseRecord(a) {
  return {
    actorId:a.id,targetId:a.id,targetKind:a.kind,socketId:a.socketId,
    roomId:a.roomId,x:a.x,y:a.y,footX:a.x,footY:a.y,
    pose:a.pose,state:a.state,animTick:a.animTick,facing:a.facing,
    variant:a.variant ?? 0,material:a.material
  };
}

function damageLock(a) {
  return !a || !a.active || !a.alive || a.hp<=0;
}

function enterLedger(sw,id) {
  const hits=sw.instance?.hits ?? sw.hits;
  if(!(hits instanceof Set)) throw new TypeError('Attack has no contact ledger');
  if(hits.has(id) || hits.size >= (sw.maxHits ?? Infinity)) return false;
  hits.add(id);
  return true;
}

// Closest points on CLOSED finite segments. Degeneracy matters: the
// travelling tip of a dropped spider is a point, as is a folded link.
function nearestPair(a,b,c,d) {
  const x=b.x-a.x,y=b.y-a.y,u=d.x-c.x,v=d.y-c.y;
  const rx=a.x-c.x,ry=a.y-c.y;
  const aa=x*x+y*y,bb=x*u+y*v,cc=u*u+v*v;
  const dd=x*rx+y*ry,ee=u*rx+v*ry;
  let f=0,g=0;
  if(aa<=1e-12) g=cc?sat(ee/cc):0;
  else if(cc<=1e-12) f=sat(-dd/aa);
  else {
    const den=aa*cc-bb*bb;
    f=den>1e-12?sat((bb*ee-cc*dd)/den):0;
    g=(bb*f+ee)/cc;
    if(g<0) {g=0;f=sat(-dd/aa);}
    else if(g>1) {g=1;f=sat((bb-dd)/aa);}
  }
  const p=pt(a.x+f*x,a.y+f*y),q=pt(c.x+g*u,c.y+g*v);
  return {distance:distance(p,q),point:interpolate(p,q,.5)};
}

/*
 * Test a deflectable moving weapon against the moving linked guard.
 * Conservative advancement uses a Lipschitz bound on separation: before
 * (separation - radii)/maximumRelativeTravel, contact is impossible.
 * An end-of-tick CROSS SECTION is a segment, not a time trajectory.
 */
function intercept(sw,h) {
  const arsenal=h?.arsenal;
  if(!sw.deflectable || arsenal?.phase!=='guard' || damageLock(h)) return null;
  const from=sat(n(sw.fromAlpha,0)),to=sat(n(sw.toAlpha,1));
  const instant=Math.abs(to-from)<1e-9;
  const radius=n(sw.radius)+n(WEAPONS.chain.linkRadius,1.45);
  const tipTravel=instant?0:distance(sw.a,sw.b);
  let best=null;
  for(let i=1;i<arsenal.nodes.length;i++) {
    const last=arsenal.prevNodes,now=arsenal.nodes;
    const a=interpolate(last[i-1],now[i-1],from);
    const b=interpolate(last[i],now[i],from);
    const c=interpolate(last[i-1],now[i-1],to);
    const d=interpolate(last[i],now[i],to);
    const loX=Math.min(a.x,b.x,c.x,d.x)-radius,hiX=Math.max(a.x,b.x,c.x,d.x)+radius;
    const loY=Math.min(a.y,b.y,c.y,d.y)-radius,hiY=Math.max(a.y,b.y,c.y,d.y)+radius;
    if(Math.max(sw.a.x,sw.b.x)<loX || Math.min(sw.a.x,sw.b.x)>hiX ||
       Math.max(sw.a.y,sw.b.y)<loY || Math.min(sw.a.y,sw.b.y)>hiY) continue;

    const speed=tipTravel+Math.max(distance(a,c),distance(b,d));
    let u=0;
    for(let j=0;j<48 && u<=1;j++) {
      const t=mix(from,to,u);
      if(best && t>=best.t) break;
      const p=instant?sw.a:interpolate(sw.a,sw.b,u);
      const hit=nearestPair(p,instant?sw.b:p,interpolate(a,c,u),interpolate(b,d,u));
      const gap=hit.distance-radius;
      if(gap<=.015) {best={t,point:hit.point};break;}
      if(instant || speed<1e-9 || gap>speed*(1-u)) break;
      u+=gap/speed;
    }
  }
  return best;
}

function receptorStillOpen(a,k) {
  if(!a.hittable) return false;
  if(a.hurtboxes==null || k==null) return true;
  return a.hurtboxes.some((b,i)=>b && (b.id??i)===k && b.enabled!==false && b.active!==false);
}

function collectContacts(s,sweeps) {
  const r=s.registry,room=s.room,space={...spaceOf(s)};
  const localBreaks=new Map(r.breakables.map(a=>[a.socketId,a.id]));
  const proposals=[],raw=[];
  for(let i=0;i<sweeps.length;i++) {
    const sw=sweeps[i];
    if(!sw?.a || !sw.b || !sw.mask) continue;
    const hits=sw.instance?.hits??sw.hits;
    if(hits?.size>=(sw.maxHits??Infinity)) continue;
    const block=intercept(sw,s.hunter);
    if(block) proposals.push({...block,sw,i,priority:0,along:0,parry:true});
    space.ignoreId=sw.ownerId;
    space.fromAlpha=sat(n(sw.fromAlpha,0));
    space.toAlpha=sat(n(sw.toAlpha,1));
    sweepCapsule(space,sw.a,sw.b,sw.radius,sw.mask,raw);
    for(const z of raw) {
      let id=z.actorId;
      if(z.kind==='tile') {
        // The surveyed contour is the authority even when the herald's
        // shield is not rectangular. Its live actor supplies hp and loot.
        if(!z.tile.owner || !(z.layer&LAYERS.BREAKABLE)) continue;
        id=localBreaks.get(z.tile.owner);
      } else if(z.kind!=='actor') continue;
      const a=r.byId.get(id);
      if(!a || hits?.has(id) || a.id===sw.ownerId || a.roomId && a.roomId!==room.id) continue;
      if(z.kind==='actor' && a.group==='breakables' &&
         room.compiled.changeBounds.has(a.socketId)) continue;
      if(a.group==='items') continue;
      if(a.group==='projectiles' && (!sw.deflect || !a.deflectable ||
         a.faction===r.byId.get(sw.ownerId)?.faction)) continue;
      proposals.push({
        sw,i,id,point:{...z.point},normal:{...z.normal},
        t:mix(space.fromAlpha,space.toAlpha,z.t),along:z.t,
        priority:a.group==='projectiles'&&sw.deflect?0:1,
        receptor:z.hurtbox?.id,material:z.material??a.material,
        multiplier:n(z.hurtbox?.multiplier,1)
      });
    }
  }
  proposals.sort((a,b)=>a.t-b.t || a.priority-b.priority || a.i-b.i ||
    a.along-b.along || (a.id??0)-(b.id??0));
  return proposals;
}

function guarded(a,sw,owner,z) {
  if(!a.braced || !a.guardOctants?.length || sw.pulse) return false;
  // Octants are from the defender TOWARDS the assailant. For a falling
  // axe it is the direction of the incoming metal, not the distant hand.
  let dx,dy;
  if(sw.projectileId!=null) {
    dx=sw.a.x-sw.b.x;dy=sw.a.y-sw.b.y;
  } else if(owner?.arsenal) {
    const p=owner.arsenal.hand;
    dx=p.x-z.point.x;dy=p.y-z.point.y;
  } else {
    dx=(owner?.x??sw.a.x)-a.x;
    dy=(owner?owner.y-owner.h*.55:sw.a.y)-(a.y-a.h*.55);
  }
  if(Math.abs(dx)+Math.abs(dy)<.01) {dx=z.normal.x;dy=z.normal.y;}
  return a.guardOctants.includes((Math.round(Math.atan2(dy,dx)*4/Math.PI)+8)&7);
}

function spendShot(s,sw) {
  if(sw.projectileId==null) return;
  const p=s.registry.byId.get(sw.projectileId);
  if(p && sw.instance.hits.size>=(sw.maxHits??1)) {
    p.spent=true;p.hittable=false;
  }
}

function parry(s,z,cancelled) {
  const {sw}=z,h=s.hunter,r=s.registry;
  if(h.arsenal.phase!=='guard' || damageLock(h) || !enterLedger(sw,h.id)) return;
  cancelled.add(sw.attackId);
  const p=r.byId.get(sw.projectileId);
  if(p) {p.spent=true;p.hittable=false;}
  const owner=r.byId.get(sw.ownerId);
  if(owner?.ai && !sw.projectileId) reactFoe(owner,{type:'parry'});
  emit(s,'deflect',{ownerId:h.id,targetId:p?.id??sw.ownerId,attackId:sw.attackId,
    weapon:sw.weapon,x:z.point.x,y:z.point.y,material:sw.material??'iron',shake:.7});
  healthStop(s,2);
}

function breakObject(s,a,sw,point) {
  const spec=s.room.socketMap.get(a.socketId)??a;
  const fact=poseRecord(a),wall=spec.onBreak?.kind==='passage';
  a.alive=false;a.hittable=false;
  applyRoomChange(s.room,{kind:'break',id:a.socketId});
  const type=wall?'wallBreak':a.kind==='candle'?'candleBreak':'break';
  emit(s,type,{...fact,sourceId:a.socketId,ownerId:sw.ownerId,weapon:sw.weapon,
    attackId:sw.attackId,impactX:point.x,impactY:point.y,
    drop:spec.drop??spec.onBreak?.drop,shake:wall?2.6:.5});
  if(wall) {
    const id=spec.onBreak.flag;
    emit(s,'passage',{id,roomId:s.room.id,x:a.x,y:a.y,sourceId:a.socketId,sound:false});
  }
  healthStop(s,wall?4:1);
}

function hunterLoss(s,h,cause) {
  if(h.dying) return;
  h.alive=false;h.hittable=false;h.dying=true;h.hp=0;
  h.pose=h.state='hurt';h.animTick=h.stateTick=0;
  h.arsenal.attack=null;h.arsenal.grapple=null;h.arsenal.sweeps.length=0;
  h.arsenal.phase='idle';h.arsenal.pending=null;
  s.respawnTicks=Math.max(1,n(MOTION.respawnDelayTicks,62));
  emit(s,'hunterDeath',{...poseRecord(h),cause,checkpoint:s.checkpoint,shake:2.2});
}

function damage(s,a,sw,z) {
  const hero=a===s.hunter,boss=a===s.boss,object=a.group==='breakables';
  const before=a.hp;
  const amount=Math.max(1,Math.round(n(sw.damage,1)*Math.max(0,z.multiplier??1)));
  a.hp=Math.max(0,before-amount);
  const fact=poseRecord(a),k=sw.knockback??ZERO;
  const stagger=hero?n(ACTORS.hunter.hurtTicks,MOTION.hurtTicks,15):
    a.kind==='armour'?8:a.kind==='knight'?10:13;
  const h={
    ...fact,x:z.point.x,y:z.point.y,ownerId:sw.ownerId,weapon:sw.weapon,
    attackId:sw.attackId,projectileId:sw.projectileId,material:z.material??a.material,
    receptor:z.receptor??'body',knockback:{x:n(k.x),y:n(k.y)},
    hp:a.hp,maxHp:a.maxHp,damage:before-a.hp,staggerTicks:stagger,
    shake:hero?1.7:boss?1.15:.85,tip:!!sw.tip
  };
  if(object && a.hp<=0) {breakObject(s,a,sw,z.point);return;}
  emit(s,'hit',h);
  a.flashTicks=Math.max(a.flashTicks,n(a.tuning.flashTicks,5));
  if(!object && !boss) {
    a.vx=k.x??0;a.vy=k.y??0;
    if(a.vy<0) {a.grounded=false;a.support=a.supportFace=null;}
    a.staggerTicks=stagger;
  }
  if(hero) {
    a.invulnTicks=Math.max(1,n(ACTORS.hunter.invulnTicks,MOTION.invulnTicks,62));
    a.arsenal.pending=null;a.arsenal.pendingTicks=0;
    a.jumpBuffer=0;a.coyote=0;
    if(!a.hp) hunterLoss(s,a,sw.weapon);
  } else if(boss) {
    reactHeir(a,{...h,type:'hit'},s);
  } else if(a.ai) {
    reactFoe(a,{...h,type:'hit'});
    if(a.hp<=0) {
      emit(s,'death',{...fact,impactX:z.point.x,impactY:z.point.y,
        ownerId:sw.ownerId,attackId:sw.attackId,weapon:sw.weapon,
        knockback:{...h.knockback},drop:a.drop});
    }
  }
  healthStop(s,hero?4:sw.pulse?2:sw.tip||boss?3:2);
}

function attackLive(s,sw) {
  if(sw.projectileId!=null) {
    // A terminal stroke at a wall/expiry remains valid even though the
    // shot was retired by stepProjectiles. IDs are never recycled.
    return !s.registry.byId.get(sw.projectileId)?.spent;
  }
  const owner=s.registry.byId.get(sw.ownerId);
  if(damageLock(owner)) return false;
  if(owner===s.hunter) return !owner.staggerTicks && !owner.hurtTicks;
  if(owner===s.boss) return owner.state==='attack';
  return !owner.ai || owner.attack?.id===sw.attackId;
}

export function resolveAttacks(session,sweeps=[]) {
  const s=session,r=s.registry,cancelled=new Set();
  for(const z of collectContacts(s,sweeps)) {
    const sw=z.sw;
    if(cancelled.has(sw.attackId) || !attackLive(s,sw)) continue;
    if(z.parry) {parry(s,z,cancelled);continue;}
    const a=r.byId.get(z.id);
    if(damageLock(a) || !receptorStillOpen(a,z.receptor) || a.invulnTicks>0) continue;
    if(!enterLedger(sw,a.id)) continue;
    if(a.group==='projectiles') {
      a.spent=true;a.hittable=false;cancelled.add(a.attackId);
      emit(s,'deflect',{ownerId:sw.ownerId,targetId:a.id,weapon:a.kind,
        x:z.point.x,y:z.point.y,material:a.material,shake:.65});
      healthStop(s,2);
    } else if(guarded(a,sw,r.byId.get(sw.ownerId),z)) {
      reactFoe(a,{type:'deflect'});
      emit(s,'braceHit',{ownerId:sw.ownerId,targetId:a.id,targetKind:a.kind,
        x:z.point.x,y:z.point.y,material:'iron',shake:.85});
      healthStop(s,2);
    } else {
      damage(s,a,sw,z);
    }
    if(sw.projectileId!=null) spendShot(s,sw);
  }
  for(let i=r.projectiles.length-1;i>=0;i--) {
    const p=r.projectiles[i];
    if(p.spent) retireActor(r,p.id);
  }
  r.dirty=true;
}

// No blanket "walking into a sprite" damage. The damaging part of a
// swordsman is his committed blade. A spike bed, however, is a sensor
// even while both actors are recovering from a lash.
export function resolveTouch(s) {
  const h=s.hunter;
  if(damageLock(h) || s.cleared) return;
  if(h.y>s.room.height+42) {
    hunterLoss(s,h,'abyss');
    return;
  }
  const contacts=testHazards(h,spaceOf(s));
  for(const contact of contacts) {
    const spec=contact.hazard;
    if(spec.enabled===false || spec.requires && !s.room.flags.has(spec.requires)) continue;
    const fatal=spec.lethal===true || spec.instantDeath===true || contact.kind==='abyss';
    if(!fatal && h.invulnTicks>0) continue;
    const x=contact.tile.bounds.x+contact.tile.bounds.w*.5;
    damage(s,h,{
      ownerId:null,attackId:0,damage:fatal?h.hp:n(spec.damage,3),
      weapon:contact.kind,knockback:pt(Math.sign(h.x-x||-h.facing)*1.65,-3.35)
    },{point:pt(contact.x,contact.y),material:spec.material??'iron'});
    break;
  }
}

function pickLoot(value,rng,depth=0) {
  if(value==null || value===false || depth>5) return null;
  if(typeof value==='string') {
    if(own(REGALIA,value) || WEAPONS.order.includes(value)) return value;
    if(own(LOOT,value)) return pickLoot(LOOT[value],rng,depth+1);
    return null;
  }
  if(Array.isArray(value)) {
    const weight=v=>typeof v==='string'?1:Math.max(0,n(v?.weight,1));
    const sum=value.reduce((a,v)=>a+weight(v),0);
    if(!sum) return null;
    let needle=rng.float()*sum;
    for(const v of value) {
      if((needle-=weight(v))<0) return pickLoot(v,rng,depth+1);
    }
    return null;
  }
  if(finite(value.chance) && rng.float()>=value.chance) return null;
  return pickLoot(value.item??value.drop??value.entries??value.choices??value.id,rng,depth+1);
}

function looseItem(s,item,x,y,source) {
  if(!item) return null;
  const unique=!!REGALIA[item]?.unique;
  const key=unique?`regalia/${item}`:`drop/${source}/${item}`;
  const r=s.registry;
  if(s.room.state.collected.has(key) || unique && s.regalia.has(item) ||
     r.items.some(p=>p.pickupId===key)) return null;
  if(r.items.length>=r.capacities.items) {
    // Admissions in the authored rooms fit the pool. If a custom wave
    // fills it, keep the drop as a pending fact, not a discarded prize.
    if(!s.pendingDrops.some(v=>v.room===s.room.id && v.key===key))
      s.pendingDrops.push({item,x,y,source,key,room:s.room.id});
    return null;
  }
  const p=spawnActor(r,{
    kind:item,group:'items',item,roomId:s.room.id,pickupId:key,unique,
    x,y,w:item==='tithe'?6:9,h:item==='tithe'?8:12,hittable:false,
    vx:(s.rng.float()-.5)*1.65,vy:-1.82-s.rng.float()*.55,
    collectAfter:8,bounces:0,sourceId:source
  });
  emit(s,'drop',{item,actorId:p.id,pickupId:key,x,y,roomId:s.room.id});
  return p;
}

// Relative linear slab test, including the collector changing height.
// A hunter crossing a rising obol between two ticks still receives it.
function catches(h,p) {
  let lo=0,hi=1;
  const gaps=(x,y,w,height,u,v,a,b)=>[
    x+w*.5-(u-a*.5)+1.5,u+a*.5-(x-w*.5)+1.5,
    y-(v-b)+1.5,v-(y-height)+1.5
  ];
  const old=gaps(h.prevX,h.prevY,h.prevW,h.prevH,p.prevX,p.prevY,p.w,p.h);
  const cur=gaps(h.x,h.y,h.w,h.h,p.x,p.y,p.w,p.h);
  for(let i=0;i<4;i++) {
    if(old[i]<0 && cur[i]<0) return false;
    if(old[i]<0) lo=Math.max(lo,-old[i]/(cur[i]-old[i]));
    if(cur[i]<0) hi=Math.min(hi,old[i]/(old[i]-cur[i]));
  }
  return lo<=hi;
}

function takeItem(s,p) {
  const h=s.hunter,id=p.item,spec=REGALIA[id]??{};
  const cap=n(REGALIA.charge.max,REGALIA.charge.cap,REGALIA.charge.maximum,99);
  const amount=n(spec.amount,spec.value,id==='purse'?5:1);
  if(id==='draught' || finite(spec.heal)) h.hp=Math.min(h.maxHp,h.hp+n(spec.heal,5));
  if(id==='purse' || id==='tithe' || finite(spec.charge))
    h.charge=clamp(h.charge+n(spec.charge,amount),0,cap);
  if(WEAPONS.order.includes(id)) {
    h.secondary=id;
    emit(s,'equip',{actorId:h.id,weapon:id,secondary:id,x:h.x,y:h.y});
  }
  if(spec.unique && !s.regalia.has(id)) {
    s.regalia.add(id);
    emit(s,'regalia',{id,roomId:s.room.id,actorId:h.id,x:p.x,y:p.y});
  }
  applyRoomChange(s.room,{kind:'collect',id:p.pickupId});
  emit(s,'pickup',{id:p.pickupId,item:id,actorId:h.id,sourceId:p.sourceId,
    x:p.x,y:p.y,charge:h.charge,hp:h.hp,roomId:s.room.id});
  retireActor(s.registry,p.id);
}

export function collectDrops(s) {
  const h=s.hunter,r=s.registry;
  // Consume the old queue before admitting more drops; a failed
  // admission can enqueue again without iterating forever.
  if(s.pendingDrops.length && r.items.length<r.capacities.items) {
    const q=s.pendingDrops;s.pendingDrops=[];
    for(const d of q) {
      if(d.room===s.room.id) looseItem(s,d.item,d.x,d.y,d.source);
      else s.pendingDrops.push(d);
    }
  }
  for(const id of r.items.map(a=>a.id)) {
    const p=r.byId.get(id);
    if(!p) continue;
    if(p.placed!==true) {
      const oldVy=p.vy;
      p.vy=Math.min(4.8,p.vy+.135);
      p.vx*=p.grounded?.70:.993;
      const contact=moveBody(p,{x:p.vx,y:p.vy},spaceOf(s));
      if(contact.landed && oldVy>1.4 && p.bounces<1) {
        p.vy=-oldVy*.24;p.grounded=false;p.support=null;p.supportFace=null;p.bounces++;
      }
    }
    if(p.y>s.room.height+48) {
      if(p.unique) {
        // Return an irreplaceable relic to the closest safe vigil foot.
        const pin=h.entryFoot;
        p.x=p.prevX=pin.x;p.y=p.prevY=pin.y-10;p.vx=p.vy=0;
        p.placed=true;
      } else retireActor(r,id);
      continue;
    }
    if(!damageLock(h) && p.age>=n(p.collectAfter) && catches(h,p)) takeItem(s,p);
  }
}

/** Advance on real simulation ticks only, BEFORE resolving fresh damage. */
export function advanceDamageStates(s) {
  for(const a of s.registry.list) {
    if(a.flashTicks>0) a.flashTicks--;
    if(a.invulnTicks>0) a.invulnTicks--;
    if(a.staggerTicks>0) a.staggerTicks--;
    if(a.hurtTicks>0) a.hurtTicks--;
  }
}

function milestone(s,kind,id,extra) {
  if(id==null) return;
  // Source is deliberately absent. The director must stamp 'manual'
  // AFTER the manual tick, never while fast-forwarding an anchor.
  s.milestones.push({kind,id,...extra});
}

/*
 * Consequences can themselves emit events. Walk forwards exactly once,
 * including appends, without modifying delivery order or eating the
 * renderer's copy. Safe to call twice (e.g. after a portal arrival).
 */
export function dispatchConsequences(s) {
  const list=s.events.events;
  for(let i=0;i<list.length;i++) {
    const e=list[i];
    if(e.seq<=s.consequenceSeq) continue;
    s.consequenceSeq=e.seq;
    switch(e.type) {
      case 'candleBreak':case 'wallBreak':case 'break':case 'death': {
        const death=e.type==='death';
        const source=e.socketId??e.sourceId??e.actorId;
        const roll=e.drop??(death?(LOOT.foes?.[e.targetKind]??LOOT[e.targetKind]):null);
        const item=pickLoot(roll,s.rng);
        looseItem(s,item,e.footX??e.x,(e.footY??e.y)-(death?8:6),source);
        if(!death) {
          const a=s.registry.byId.get(e.actorId);
          if(a?.group==='breakables' && !a.alive) retireActor(s.registry,a.id);
        }
        break;
      }
      case 'passage':
        s.flags.add(e.id);s.openedPassages.add(e.id);
        applyRoomChange(s.room,{kind:'passage',flag:e.id});
        milestone(s,'passage',e.id);
        break;
      case 'discovery':
        s.flags.add(e.id);s.discoveries.add(e.id);
        applyRoomChange(s.room,{kind:'discovery',id:e.id});
        milestone(s,'discovery',e.id);
        break;
      case 'visit':case 'regalia':milestone(s,e.type,e.id);break;
      case 'equip':milestone(s,'equip',e.secondary??e.weapon);break;
      case 'checkpoint':
        milestone(s,'checkpoint',e.id,{charge:e.charge,secondary:e.secondary});
        break;
      case 'bossLethal':
        s.slowTicks=Math.max(s.slowTicks,n(e.slowTicks,18));
        s.timeScale=clamp(n(e.timeScale,.35),.05,1);
        s.slowCredit=0;
        break;
      case 'bossDeathEnd':
        if(s.boss?.id!==e.bossId || !s.boss.deathComplete || s.cleared) break;
        s.cleared=true;s.clearTick=s.simTick;
        looseItem(s,'seal',e.x,e.y-8,'investiture');
        emit(s,'stageClear',{id:'seal',roomId:s.room.id,bossId:e.bossId,
          x:s.hunter.x,y:s.hunter.y});
        milestone(s,'clear','seal');
        break;
    }
  }
}