import { neutralCommand } from '../core/input.js';
import { LAYERS, MOTION, WEAPONS } from '../data/codex.js';
import { queryTiles } from '../world/rooms.js';
import { machineFaces, attachmentPose } from '../world/machinery.js';
import { clamp } from '../core/math.js';

const {abs,sign,min,max,hypot,round}=Math,reach=WEAPONS.chain.reach;
const approach=(v,to,s)=>v<to?min(v+s,to):max(v-s,to);
const dist=(a,b)=>hypot(a.x-b.x,a.y-b.y);
const axes=(x,y)=>{
  const a=round(Math.atan2(y,x)*4/Math.PI)*Math.PI/4;
  return [round(Math.cos(a)),round(Math.sin(a))];
};
const memory=()=>({phrase:-1,old:{x:0,y:0,jump:false,strike:false,sub:false,cycle:false},
  hold:0,nextCast:0,nextThrow:0,casts:0,jumps:0,detached:-999,didDrop:false,baseline:0,
  phaseCharge:0,phaseAt:-1,lastRoom:null,retreatSide:0});

export function createPilot(take,seed=take?.seed??1){return {take,seed:seed>>>0,memory:memory()};}
export function restorePilot(p,anchor){
  const m=anchor?.memory??anchor?.pilot?.memory??anchor??{};
  p.memory={...memory(),...m,old:{...memory().old,...m.old}};return p;
}
export function observePlay(s,o={}) {
  Object.assign(o,{tick:s.tick,simTick:s.simTick,room:s.room,h:s.hunter,boss:s.boss,clear:s.cleared,
    frozen:s.frozen,set:s.machines,items:s.registry.items,shots:s.registry.projectiles});
  o.floors??=[];o.targets??=[];o.floorTiles??=[];o.machineFaces??=[];
  o.floors.length=o.targets.length=0;
  const bounds={x:o.h.x-205,y:-64,w:410,h:s.room.height+128};
  for(const tile of queryTiles(s.room,bounds,LAYERS.GROUND,o.floorTiles))
    for(const f of tile.faces)if(f.normal.y<-.54)o.floors.push(f);
  for(const f of machineFaces(o.set,bounds,o.machineFaces))if(f.normal.y<-.54)o.floors.push(f);
  for(const a of s.registry.list)if(a!==o.h&&a.alive&&a.active&&a.hp>0&&
    (a.group==='actors'||a.group==='breakables'))o.targets.push(a);
  return o;
}
const named=(o,id)=>id&&o.targets.find(a=>a.socketId===id||a.kind===id);
const pin=(o,id)=>typeof id==='object'?id:o.room.landmarkMap.get(id)??o.room.socketMap.get(id);
function nearest(seq,h,pred=()=>true) {
  let result=null,best=Infinity;
  for(const p of seq)if(pred(p)){
    const d=dist(p,h);if(d<best){result=p;best=d;}
  }
  return result;
}
function floorAt(o,x,top,bot,t=0,half=1) {
  let y=Infinity;
  for(const f of o.floors){
    const k=min(t,10),l=f.a.x+(f.velocityA?.x??0)*k,r=f.b.x+(f.velocityB?.x??0)*k;
    if(abs(r-l)<.01||x+half<=min(l,r)||x-half>=max(l,r))continue;
    const a=f.a.y+(f.velocityA?.y??0)*k,b=f.b.y+(f.velocityB?.y??0)*k;
    const v=a+(b-a)*clamp((x-l)/(r-l),0,1);
    if(v>=top&&v<=bot&&v<y)y=v;
  }
  return y===Infinity?null:y;
}
function jump(c,m,h,hold) {
  if(!(h.grounded||h.coyote)||m.old.jump||h.jumpActive)return false;
  c.jump=true;m.hold=max(0,hold-1);m.jumps++;return true;
}
function landing(o,axis,hold,p) {
  const h=o.h;
  let x=h.x,y=h.y,vx=h.vx+h.supportVx,vy=MOTION.jump+h.supportVy;
  for(let t=1;t<=68;t++) {
    if(t===hold+1&&vy<0)vy=max(MOTION.jumpCut,vy);
    vx=approach(vx,axis*MOTION.walk,MOTION.airAccel);vy=min(MOTION.terminal,vy+MOTION.gravity);
    x+=vx;
    if(vy>0){
      const land=floorAt(o,x,y-.25,y+vy,t,h.w*.43);
      if(land!=null)return abs(p.x-x)+1.4*abs(p.y-land)+t*.08;
    }
    y+=vy;
    if(o.room.hazards.some(q=>x>q.bounds.x&&x<q.bounds.x+q.bounds.w&&y>=q.bounds.y&&y<q.bounds.y+q.bounds.h+h.h))
      return Infinity;
  }
  return Infinity;
}
function walk(c,m,o,p,opt={}) {
  if(!p)return;
  const h=o.h,dx=p.x-h.x,dir=sign(dx);
  c.x=abs(dx)>(opt.radius??2)?dir:0;c.pace=opt.pace??1;
  if(!h.grounded){if(abs(dx)<2+abs(h.vx)*2&&!opt.cross)c.x=0;return;}
  if(opt.drop&&h.supportOneWay&&p.y>h.y+9){c.y=1;c.x=0;jump(c,m,h,1);return;}
  const toe=h.x+dir*(h.w/2+max(4,3*abs(h.vx))),next=floorAt(o,toe,h.y-5,h.y+8);
  const climb=opt.climb&&p.y<h.y-5&&abs(dx)<72;
  if(!dir&&!climb||next!=null&&!climb&&!opt.forceJump)return;
  let cost=Infinity,best=null;
  for(const d of [dir,0])for(const n of [4,10,27]) {
    const score=landing(o,d,n,p)+(d===0&&next==null?100:0);
    if(score<cost){best=[d,n];cost=score;}
  }
  if(best&&jump(c,m,h,best[1]))c.x=best[0];
  else if(next==null&&floorAt(o,toe+dir*5,h.y+6,h.y+42)==null)c.x=0;
}
function cast(c,m,o,aim,gap=27) {
  if(m.old.strike||o.h.arsenal.phase!=='idle'||o.tick<m.nextCast)return false;
  c.x=sign(aim[0]);c.y=sign(aim[1]);c.strike=true;m.casts++;m.nextCast=o.tick+gap;
  return true;
}
function strike(c,m,o,g,a,place,left) {
  const h=o.h,committed=!m.casts&&g.aim&&left<=min(26,g.to-g.from-4);
  if(!a){
    if(committed&&cast(c,m,o,g.aim))return;
    if(place&&!g.maintainSupport)walk(c,m,o,place);
    return;
  }
  const q={x:a.x+clamp((a.vx??0)*4,-6,6),y:a.y-a.h/2+clamp((a.vy??0)*3,-7,7)};
  const aim=g.aim??axes(q.x-h.x,q.y-h.y+h.h*.72),[ax,ay]=aim,len=hypot(ax,ay)||1,ux=ax/len,uy=ay/len;
  const face=ax||h.facing,ht=(ay>0||g.crouch)&&h.grounded?h.crouchHeight:h.h;
  const dx=q.x-(h.x+face*3+ux*6),dy=q.y-(h.y-ht*.72+1+uy*6);
  const along=ux*dx+uy*dy,across=abs(dx*uy-dy*ux);
  const aligned=along> -4&&along<reach+abs(ux)*a.w/2+abs(uy)*a.h/2&&across<=abs(uy)*a.w/2+abs(ux)*a.h/2+2;
  let stand=ax===0?q.x-face*3:q.x-ax*(ay?clamp(abs(dy)+8,11,45):reach*.68);
  if(Number.isFinite(g.alignX))stand=g.alignX;
  if(g.maintainSupport){
    const f=o.floors.find(f=>f.support===g.maintainSupport);
    if(f)stand=clamp(stand,min(f.a.x,f.b.x)+1,max(f.a.x,f.b.x)-1);
  }
  if(!aligned){
    walk(c,m,o,{x:stand,y:h.y},{radius:1.2});
    if(g.allowJump&&ay<0&&-dy>reach&&abs(dx)<58)jump(c,m,h,15);
  }
  if(g.crouch&&(aligned||h.arsenal.phase!=='idle'))c.crouch=true;
  if(aligned||committed)cast(c,m,o,aim);
}
function equip(c,o,id){if(o.h.secondary===id)return true;c.cycle=true;return false;}
function toss(c,m,o,id) {
  const h=o.h;
  if(equip(c,o,id)&&!m.old.sub&&!h.arsenal.throwCooldown&&!h.arsenal.grapple&&
      h.charge>=WEAPONS[id].cost&&o.tick>=m.nextThrow){
    c.sub=true;m.nextThrow=o.tick+WEAPONS[id].cooldown;return true;
  }
  return false;
}
function axe(c,m,o,a,g,p,left) {
  const h=o.h;
  if(!a){walk(c,m,o,nearest(o.items,h)??p);return;}
  if(o.shots.some(q=>q.ownerId===h.id&&q.kind==='axe'))return;
  const dir=sign(a.x-h.x)||h.facing,w=WEAPONS.axe;
  let score=Infinity,errorX=0,errorY=0;
  for(let t=2;t<=60;t++){
    const px=a.x+clamp(a.vx*t,-40,40),py=a.y-a.h/2+clamp(a.vy*t,-21,21);
    const x=h.x+dir*(h.w/2+3+w.speed*t),y=h.y-h.h*.71-4.65*t+w.gravity*t*t/2;
    const ex=px-x,ey=py-y,v=(ex/(a.w*.5+7))**2+(ey/(a.h*.48+8))**2+t*.002;
    if(v<score){score=v;errorX=ex;errorY=ey;}
  }
  if(score<1.18||left<24){
    c.x=dir;
    if(toss(c,m,o,'axe'))c.axeExposure=h.charge===m.baseline;
  } else {
    c.x=sign(errorX);
    if(g.allowJump&&errorY< -14&&abs(errorX)<14)jump(c,m,h,12);
  }
}
function transfer(c,m,o,g) {
  const h=o.h,a=h.arsenal,deck=attachmentPose(o.set,'vigil-lamp/deck');
  if(!deck)return;
  if(h.support==='vigil-lamp'){
    c.x=0;
    if(g.action==='jump'||g.action==='approach'){c.x=1;jump(c,m,h,27);}
    return;
  }
  if(a.grapple){
    const r=a.grapple,p=attachmentPose(o.set,r.id);
    c.x=1;c.strike=!!p;
    if(p&&r.age>=6&&h.x-p.x>r.length*.53&&h.vx>1.25&&h.vy<-.5){
      c.strike=false;m.detached=o.tick;
    }
    return;
  }
  if(a.candidate){c.strike=true;c.x=1;return;}
  if(m.detached<0&&h.x<140){c.x=1;if(o.tick>=4)cast(c,m,o,[1,-1],4);return;}
  if(h.x>=deck.x+15||g.action==='jump'||g.action==='approach')
    walk(c,m,o,pin(o,'far-lip'),{climb:true});
  else walk(c,m,o,{x:deck.x+deck.vx*5,y:deck.y},{climb:true,forceJump:h.grounded&&h.y>deck.y+5});
}
function danger(c,m,o,a) {
  const h=o.h;
  if(h.invulnTicks||c.strike)return;
  if(a?.ai?.mode==='windup'&&abs(h.x-a.x)<36&&a.ai.clock>=(a.ai.t?.windup??20)-7){
    c.x=sign(h.x-a.x)||-a.facing;jump(c,m,h,15);
  }
  for(const p of o.shots)if(p.faction!==h.faction&&abs(p.x-h.x)<14&&p.y<h.y&&h.y-p.y<49)
    c.x=sign(h.x-p.x)||h.facing;
}

// Clip the actual cast segment to each articulated receptor. Independent
// along/across projections overestimate reach near a rectangle's corners.
function royalRay(b,h) {
  let best=null,quality=-Infinity;
  for(const [ax,ay] of [[1,0],[-1,0],[1,-1],[-1,-1],[0,-1],[1,1],[-1,1],[0,1]]) {
    const len=hypot(ax,ay),dx=ax/len,dy=ay/len,face=ax||h.facing;
    const ht=h.grounded?(ay>0?h.crouchHeight:h.standHeight):h.h;
    const x=h.x+face*3+dx*6,y=h.y-ht*.72+1+dy*6;
    for(const box of b.worldBoxes){
      let from=0,to=reach;
      for(const [start,vel,lo,hi] of [[x,dx,box.x-1,box.x+box.w+1],[y,dy,box.y-1,box.y+box.h+1]]){
        if(!vel){if(start<lo||start>hi){to=-1;break;}}
        else {
          const u=(lo-start)/vel,v=(hi-start)/vel;
          from=max(from,min(u,v));to=min(to,max(u,v));
        }
      }
      if(from>to)continue;
      const q=(box.multiplier??1)*12+min(16,to-from)-.03*from-(ay>0?2:0);
      if(q>quality){quality=q;best=[ax,ay];}
    }
  }
  return best;
}
function audience(c,m,o,g) {
  const b=o.boss,h=o.h,t=o.tick,arena=o.room.spec.arena;
  c.curtainCall=true;
  if(!b||!arena){walk(c,m,o,nearest(o.items,h,a=>a.item==='seal')??pin(o,'moon-dais'));return;}
  let side=sign(h.x-b.x)||-1;
  const left=arena.bounds.x+8,right=arena.bounds.x+arena.bounds.w-8;
  if(b.x+side*40<left||b.x+side*40>right)side=-side;
  const apart=abs(b.x-h.x);
  const post=(distance,pace=1)=>walk(c,m,o,{x:clamp(b.x+side*distance,left,right),y:h.y},{pace,radius:2});
  if(b.hp<=0||b.deathComplete||o.clear){
    if(!m.retreatSide)m.retreatSide=side;
    walk(c,m,o,{x:clamp(b.x+m.retreatSide*75,left,right),y:h.y},{pace:.92});
    return;
  }
  if(b.state==='entrance'){post(b.shattered?76:91,.77);return;}
  const second=b.phase==='unleaded'||b.phaseIndex===2;
  if(second&&m.phaseAt<0)m.phaseAt=t;
  if(b.state==='fracture'){equip(c,o,'relic');post(73);return;}
  const move=b.move?.id??b.move,clock=b.moveTick??b.stateTick;
  const ray=royalRay(b,h);
  // These are decisions to bait rather than deal damage, not scripted
  // changes to the Heir's health. Leave air for a signature and for
  // both halves of a kiln verse. A late fight always plays to win.
  const reserve=!second?(t<142?b.maxHp:max(0,b.maxHp-(t-142)*.18)):
    !m.phaseCharge&&t<730?14:t<727?5:0;
  if(second&&!m.phaseCharge&&t>=min(657,max(487,m.phaseAt+92))&&apart<96){
    if(toss(c,m,o,'relic'))m.phaseCharge=1;
  }
  const canSwing=ray&&b.hp>reserve&&apart>=29;
  const threatened=move==='writ-of-reach'&&clock>=18&&clock<=39;
  if(!second&&g.throwOn===move&&move&&b.hp>36&&b.hp>reserve+4&&h.charge>=9){
    c.x=-side;toss(c,m,o,'axe');
  }
  if(!c.sub&&canSwing&&(!threatened||!h.grounded||t>720)){
    if(cast(c,m,o,ray,t>660?26:32)){c.pace=0;return;}
  }
  if(c.sub)return;
  // Step back on the tell, close during the return. Don't pursue the
  // pivot (the soles are not the furnace socket).
  const waiting=b.hp<=reserve,far=threatened||waiting&&((t>>5)&1);
  post(far?82:apart<30?60:ray?55:47,far?.98:.91);
  if(threatened&&apart<87)jump(c,m,h,23);
  if(!ray&&!far&&apart<69&&apart>30&&h.grounded)jump(c,m,h,20);
  if(move==='crown-genuflection'&&clock>=30&&clock<46){
    c.x=side;if(clock>=38)jump(c,m,h,24);
  }
  for(const lane of b.lanes??[])if(lane.warned&&clock<=(lane.shut??Infinity)&&abs(lane.x-h.x)<17){
    c.x=sign(h.x-lane.x)||side;if(lane.open-clock<11)jump(c,m,h,24);break;
  }
  danger(c,m,o,b);
}
function issue(m,v) {
  const old=m.old,c=neutralCommand(),x=sign(v.x),y=sign(v.y);
  c.moveX=x*(v.pace??1);c.aimX=x;c.aimY=y;c.crouch=!!(v.crouch||y>0);
  c.jump=!!v.jump;c.strike=!!v.strike;c.secondary=!!v.sub&&!old.sub;
  c.jumpPressed=c.jump&&!old.jump;c.jumpReleased=!c.jump&&old.jump;
  c.strikePressed=c.strike&&!old.strike;c.strikeReleased=!c.strike&&old.strike;
  c.secondaryPressed=c.secondary&&!old.sub;c.secondaryReleased=!c.secondary&&old.sub;
  c.switchPressed=!!v.cycle&&!old.cycle;
  if(c.strikePressed)c.strikeAim={x,y};
  if(c.strike&&old.strike&&(x!==old.x||y!==old.y))c.sweep.push({x,y});
  if(v.axeExposure)c.axeExposure=true;if(v.curtainCall)c.curtainCall=true;
  m.old={x,y,pace:v.pace??1,crouch:c.crouch,jump:c.jump,strike:c.strike,sub:c.secondary,cycle:c.switchPressed};
  return c;
}
export function drivePilot(pilot,o,goalTick) {
  const t=goalTick??o.tick,h=o.h,m=pilot.memory,take=pilot.take;
  const i=take.goals.findIndex(g=>t>=g.from&&t<g.to),g=take.goals[i]??take.goals.at(-1);
  if(m.phrase!==i){m.phrase=i;m.casts=m.jumps=0;m.baseline=h.charge;m.didDrop=false;m.nextCast=t;}
  if(m.lastRoom!==o.room.id){m.hold=0;m.lastRoom=o.room.id;}
  if(o.frozen)return issue(m,{...m.old,sub:false,cycle:false,curtainCall:!!o.boss||o.clear});
  const c={x:0,y:0,jump:m.hold>0,strike:false,sub:false,cycle:false};
  if(m.hold>0)m.hold--;
  if(!h.alive||h.hp<=0||h.staggerTicks>0){m.hold=0;return issue(m,{...c,jump:false});}
  const p=pin(o,g.at),a=named(o,g.target),left=g.to-t;
  if(o.boss||o.clear)audience(c,m,o,g);
  else if(take.route==='silver-transfer')transfer(c,m,o,g);
  else switch(g.action){
    case 'march':case 'cross':
      walk(c,m,o,p&&abs(h.x-p.x)<5&&g.continueTo?pin(o,g.continueTo):p,{pace:g.pace,cross:g.action==='cross'});break;
    case 'approach':{
      const align=named(o,g.alignX);
      let dest=align?{x:align.x-(g.handOffset?h.facing*3:0),y:h.y}:
        Number.isFinite(g.stopX)?{x:g.stopX,y:h.y}:p;
      if(dest&&abs(h.x-dest.x)<3&&g.continueTo)dest=pin(o,g.continueTo);
      walk(c,m,o,dest,{climb:g.allowJump});break;
    }
    case 'dropStrike':
      if(!m.didDrop&&h.supportOneWay&&h.grounded){c.y=1;c.x=0;m.didDrop=jump(c,m,h,1);break;}
      strike(c,m,o,g,a,p,left);break;
    case 'strike':strike(c,m,o,g,a,p,left);break;
    case 'strikeHold':case 'guard':{
      c.pace=0;
      if(h.arsenal.phase==='idle'){
        const near=nearest(o.targets,h,q=>q.kind==='knight');
        cast(c,m,o,g.aim??[sign((near?.x??h.x+h.facing)-h.x)||1,0],1);
      }else{
        c.strike=true;
        if(g.sweep?.length)
          [c.x,c.y]=g.sweep[Math.floor((t-g.from)/(g.octantTicks??4))%g.sweep.length];
        else {c.x=g.aim?.[0]??h.facing;c.y=g.aim?.[1]??0;}
      }
      break;
    }
    case 'throw':
      if(g.weapon==='axe')axe(c,m,o,a,g,p,left);else if(h.charge>=m.baseline)toss(c,m,o,g.weapon);
      break;
    case 'collect':walk(c,m,o,nearest(o.items,h,a=>!g.item||g.item===a.item)??p,{drop:g.dropThrough,climb:true});break;
    case 'jump':case 'jumpStrike':{
      const dest=(g.support&&attachmentPose(o.set,`${g.support}/deck`))||p;
      walk(c,m,o,dest,{climb:true,forceJump:!m.jumps&&h.support!==g.support});
      if(g.action==='jumpStrike'&&a&&abs(a.x-h.x)<reach&&(h.support===g.support||!h.grounded))cast(c,m,o,g.aim);
      break;
    }
    case 'bait':case 'duel':case 'evade':
      if(a){strike(c,m,o,g,a,p,left);danger(c,m,o,a);}else walk(c,m,o,p);
      break;
    case 'exit':{
      const door=o.room.portals.find(q=>q.id===g.portal);
      if(door&&o.room.id===take.entry.room)walk(c,m,o,{x:door.bounds.x+(door.direction>0?door.bounds.w+4:-4),y:p?.y??h.y});
      else walk(c,m,o,o.room.landmarks.find(q=>q.purpose==='secret'));
      break;
    }
    default:walk(c,m,o,p);
  }
  return issue(m,c);
}