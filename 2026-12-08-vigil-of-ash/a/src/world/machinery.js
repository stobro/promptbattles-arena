import { LAYERS } from '../data/codex.js';
import { sinTurn, cosTurn, lerp } from '../core/math.js';

const xy = (x=0,y=0) => ({x,y});
const local = () => ({x:0,y:0,turn:0,scale:1});
const matrix = () => ({a:1,b:0,c:0,d:1,e:0,f:0});
const pose = () => ({...local(),vx:0,vy:0,matrix:matrix(),previousMatrix:null});
const root = pose();
root.previousMatrix=root.matrix;
const triplet=()=>({previous:pose(),current:pose(),sample:pose()});

function project(m,x,y,out={}) {
  out.x=m.e+m.a*x+m.c*y; out.y=m.f+m.b*x+m.d*y;
  return out;
}
function place(p,parent,x,y,turn,scale) {
  project(parent.matrix,x,y,p);
  p.turn=parent.turn+turn;p.scale=parent.scale*scale;
  const c=cosTurn(p.turn)*p.scale,s=sinTurn(p.turn)*p.scale;
  Object.assign(p.matrix,{a:c,b:s,c:-s,d:c,e:p.x,f:p.y});
}
function copyPose(dst,src) {
  for(const k of ['x','y','turn','scale','vx','vy']) dst[k]=src[k];
  Object.assign(dst.matrix,src.matrix);
}
function velocity(p,prev) {
  p.vx=p.x-prev.x;p.vy=p.y-prev.y;p.previousMatrix=prev.matrix;
}

function machine(set,spec) {
  const m={...triplet(),spec,set,kind:spec.kind,id:spec.id,frame:spec.frame??'room',
    mount:xy(spec.x,spec.y),tune:spec.motion??{},local:local(),prevLocal:local(),
    state:'ready',stateTick:0,enabled:true,visible:true,frozenAt:0,clockOffset:0,
    load:0,pendingLoad:0,stress:0,dropY:0,dropV:0,dropTurn:0,
    faces:[],anchors:new Map(),pins:new Map()};
  function pin(id,x,y,kind,definition) {
    const p={id,x,y,machine:m,kind,spec:definition};
    m.pins.set(id,p);set.pins.set(`${m.id}/${id}`,p);
    if(!set.pins.has(id))set.pins.set(id,p);
    return p;
  }
  for(const [i,f] of (spec.faces??[]).entries()) {
    const id=f.id??`${spec.id}:${i}`,layer=f.layer??LAYERS.ONEWAY;
    m.faces.push({id,index:i,spec:f,localA:f.a,localB:f.b,machine:m.id,machineId:m.id,
      support:m.id,supportId:m.id,layer,oneWay:f.oneWay??!!(layer&LAYERS.ONEWAY),
      material:f.material??spec.material,a:xy(),b:xy(),prevA:xy(),prevB:xy(),
      normal:xy(),prevNormal:xy(),velocityA:xy(),velocityB:xy(),bounds:{},
      vx:0,vy:0,dx:0,dy:0,active:true});
    const x=(f.a.x+f.b.x)/2,y=(f.a.y+f.b.y)/2;
    pin(id,x,y,'support',f);
    if(!i&&id!=='deck')pin('deck',x,y,'support',f);
  }
  for(const a of spec.anchors??[]) {
    const p=pin(a.id,a.x,a.y,'anchor',a);
    m.anchors.set(p.id,p);set.anchors.push(p);
  }
  return m;
}

function motion(m,tick) {
  const q=m.tune,p=m.local,t=m.enabled?tick-m.clockOffset:m.frozenAt;
  const phase=(q.phase??0)+t/Math.max(1,q.period??1);
  p.x=p.y=p.turn=0;p.scale=1;
  switch(q.kind) {
    case 'pendulum':p.turn=q.amplitude*sinTurn(phase);break;
    case 'shuttle':p.x=q.dx*sinTurn(phase);p.y=q.dy*sinTurn(phase);break;
    case 'affine':
      p.turn=(q.phase??0)+(q.direction??1)*t/q.period+
        (q.lilt??0)*sinTurn(t/(q.liltPeriod??q.period));
      p.scale=Math.max(.1,(q.scaleBase??1)+(q.scaleAmp??0)*sinTurn(t/(q.scalePeriod??q.period)));
      break;
    case 'fatigue':
      if(m.state==='split') {
        p.x=[0,1,0,-1][m.stateTick&3];p.y=m.stateTick%5===4?1:0;
      } else if(m.state==='falling'||m.state==='absent') {
        p.y=m.dropY;p.turn=m.dropTurn;
      }
  }
}

function solve(set,slot,alpha) {
  const part=(m,k)=>slot==='sample'?lerp(m.prevLocal[k],m.local[k],alpha):m.local[k];
  for(const f of set.frameOrder) {
    const base=set.frames.get(f.parent)?.[slot]??root,driver=set.byId.get(f.driver);
    const counter=set.frames.get(f.counter)?.[slot];
    place(f[slot],base,f.x,f.y,f.baseTurn+(driver?part(driver,'turn'):0)-(counter?.turn??0),
      f.baseScale*(driver?part(driver,'scale'):1)/(counter?.scale??1));
  }
  for(const m of set.list) {
    const base=set.frames.get(m.frame)?.[slot]??root;
    place(m[slot],base,m.mount.x+part(m,'x'),m.mount.y+part(m,'y'),
      m.inheritsDrive?0:part(m,'turn'),m.inheritsDrive?1:part(m,'scale'));
  }
}

function normal(n,a,b) {
  const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy)||1;
  n.x=dy/len;n.y=-dx/len;
}
function publish(m) {
  for(const f of m.faces) {
    const {a,b,prevA:u,prevB:v,localA,localB}=f;
    project(m.current.matrix,localA.x,localA.y,a);project(m.current.matrix,localB.x,localB.y,b);
    project(m.previous.matrix,localA.x,localA.y,u);project(m.previous.matrix,localB.x,localB.y,v);
    normal(f.normal,a,b);normal(f.prevNormal,u,v);
    f.velocityA.x=a.x-u.x;f.velocityA.y=a.y-u.y;
    f.velocityB.x=b.x-v.x;f.velocityB.y=b.y-v.y;
    f.vx=f.dx=(f.velocityA.x+f.velocityB.x)/2;f.vy=f.dy=(f.velocityA.y+f.velocityB.y)/2;
    const l=Math.min(a.x,b.x,u.x,v.x),t=Math.min(a.y,b.y,u.y,v.y);
    Object.assign(f.bounds,{x:l,y:t,w:Math.max(a.x,b.x,u.x,v.x)-l,h:Math.max(a.y,b.y,u.y,v.y)-t});
    f.active=m.visible&&m.state!=='falling'&&!f.spec.disabled&&
      (f.spec.minUpDot==null||-f.normal.y>=f.spec.minUpDot);
  }
}
function sample(set,alpha) {
  if(alpha<=0)return 'previous';
  if(alpha>=1||!Number.isFinite(alpha))return 'current';
  if(alpha!==set.sampleAlpha) {
    solve(set,'sample',alpha);
    for(const f of set.frameOrder)velocity(f.sample,f.previous);
    for(const m of set.list)velocity(m.sample,m.previous);
    set.sampleAlpha=alpha;
  }
  return 'sample';
}

export function spawnMachines(room) {
  const spec=room.spec??room;
  const set={room,tick:room.machineTick??0,revision:0,lastStep:null,sampleAlpha:NaN,
    list:[],byId:new Map(),anchors:[],pins:new Map(),frames:new Map(),frameOrder:[]};
  for(const s of spec.machines??[]) {
    if(set.byId.has(s.id))throw new Error(`Duplicate machine ${s.id}`);
    const m=machine(set,s);set.byId.set(m.id,m);set.list.push(m);
  }
  for(const s of spec.frames??[]) {
    const parent=s.parent??'room';
    if(set.frames.has(s.id)||parent!=='room'&&!set.frames.has(parent)||
        s.counter&&!set.frames.has(s.counter)||s.drivenBy&&!set.byId.has(s.drivenBy))
      throw new Error(`Invalid frame ${room.id}/${s.id}`);
    const f={...triplet(),id:s.id,spec:s,parent,x:s.x,y:s.y,baseTurn:s.turn??0,
      baseScale:s.scale??1,driver:s.drivenBy,counter:s.counter};
    set.frames.set(f.id,f);set.frameOrder.push(f);
  }
  for(const m of set.list) {
    m.inheritsDrive=false;
    for(let f=set.frames.get(m.frame);f;f=set.frames.get(f.parent)) {
      if(f.counter)break;
      if(f.driver===m.id){m.inheritsDrive=true;break;}
    }
    motion(m,set.tick);Object.assign(m.prevLocal,m.local);
  }
  solve(set,'current',1);
  for(const f of [...set.frameOrder,...set.list]) {
    copyPose(f.previous,f.current);velocity(f.current,f.previous);
  }
  set.list.forEach(publish);
  set.framePose=(id,alpha=1)=>!id||id==='room'?root:set.frames.get(id)?.[sample(set,alpha)]??null;
  if(room.spec||!Object.isFrozen(room)){room.machineSet=set;room.framePose=set.framePose;}
  return set;
}

const cues={ready:'bridgeRebuild',armed:'bridgeLoad',split:'bridgeCrack',falling:'bridgeFall'};
function transition(m,state,events) {
  if(m.state===state)return;
  m.state=state;m.stateTick=0;
  const type=cues[state];
  if(!type||!events)return;
  const e={type,kind:type,machine:m.id,machineId:m.id,roomId:m.set.room.id,x:m.current.x,y:m.current.y};
  if(events.push)events.push(e);else events.emit(type,e);
}
function rebuild(m,events) {
  m.dropY=m.dropV=m.dropTurn=m.stress=0;transition(m,'ready',events);
}
function fatigue(m,events) {
  const q=m.tune;
  switch(m.state) {
    case 'ready':if(m.load>=(q.threshold??1))transition(m,'armed',events);break;
    case 'armed':if(m.stateTick>=q.armTicks)transition(m,'split',events);break;
    case 'split':if(m.stateTick>=q.trembleTicks)transition(m,'falling',events);break;
    case 'falling':
      m.dropV+=q.fallGravity;m.dropY+=m.dropV;m.dropTurn+=q.turnRate;
      if(m.dropY>=q.fallLimit)transition(m,'absent',events);
      break;
    case 'absent':
      if(m.stateTick>=q.rebuildAfter&&(!q.requireClear||!m.load))rebuild(m,events);
  }
}
function signal(set,e,events) {
  if(!e)return;
  const m=set.byId.get(e.machine??e.machineId??e.target??e.id);
  if(!m)return;
  switch(e.type??e.kind) {
    case 'load':case 'supportLoad':loadSupport(set,m.id,e.weight);break;
    case 'stop':case 'freeze':
      if(m.enabled){m.enabled=false;m.frozenAt=set.tick-1-m.clockOffset;}
      break;
    case 'start':case 'resume':
      if(!m.enabled){m.clockOffset=set.tick-1-m.frozenAt;m.enabled=true;}
      break;
    case 'reset':case 'rebuild':if(m.kind==='crumble')rebuild(m,events);break;
    case 'release':if(m.kind==='crumble')transition(m,'falling',events);break;
  }
}
export function stepMachines(set,tick,signals=null,events=null) {
  const next=Math.floor(tick??set.tick+1);
  if(set.lastStep===next)return;
  const cut=next!==set.tick+1&&next!==set.tick;
  for(const f of set.frameOrder)copyPose(f.previous,f.current);
  for(const m of set.list){copyPose(m.previous,m.current);Object.assign(m.prevLocal,m.local);}
  set.tick=set.lastStep=next;set.sampleAlpha=NaN;
  const list=signals?.signals??signals?.events??signals;
  if(Array.isArray(list))list.forEach(e=>signal(set,e,events));else signal(set,list,events);
  for(const m of set.list) {
    if(m.enabled)m.stateTick++;
    m.load=m.pendingLoad;m.pendingLoad=0;
    if(m.kind==='crumble'&&m.enabled)fatigue(m,events);
    m.visible=m.state!=='absent';motion(m,next);
  }
  solve(set,'current',1);
  for(const f of set.frameOrder){if(cut)copyPose(f.previous,f.current);velocity(f.current,f.previous);}
  for(const m of set.list) {
    if(cut){copyPose(m.previous,m.current);Object.assign(m.prevLocal,m.local);}
    velocity(m.current,m.previous);publish(m);
  }
  set.revision++;
}

export function machineFaces(set,b,out=[]) {
  out.length=0;
  for(const m of set?.list??[])for(const f of m.faces) {
    const q=f.bounds;
    if(f.active&&(!b||q.x<=b.x+b.w&&q.x+q.w>=b.x&&q.y<=b.y+b.h&&q.y+q.h>=b.y))out.push(f);
  }
  return out;
}

/* A string address is ONLY an ID. In a browser "vigil-lamp".anchor
 * is the legacy HTML String.prototype.anchor function, not a pin name. */
export function attachmentPose(set,ref,alpha=1) {
  if(!set||!ref)return null;
  const opt=typeof ref==='string'?{}:ref;
  const id=typeof ref==='string'?ref:opt.machineId??opt.machine?.id??opt.machine??opt.frame??opt.id;
  let m=set.byId.get(id);
  const frame=!m&&set.frames.get(id);
  const named=opt.anchor?.id??opt.anchor??opt.anchorId;
  const pin=named!=null?m?.pins.get(named):!m&&!frame?set.pins.get(id):null;
  if(named!=null&&!pin)return null;
  if(pin)m=pin.machine;
  if(!m&&!frame&&id!=='room')return null;
  if(m&&(!m.visible||pin?.kind==='support'&&m.state==='falling'))return null;
  const owner=m||frame,base=owner?.[sample(set,alpha)]??root;
  const cur=owner?.current??root,prev=owner?.previous??root;
  let x=pin?.x??opt.x??0,y=pin?.y??opt.y??0;
  if(opt.worldPoint) {
    const u=opt.worldPoint.x-cur.x,v=opt.worldPoint.y-cur.y,M=cur.matrix,det=M.a*M.d-M.b*M.c;
    x=(M.d*u-M.c*v)/det;y=(M.a*v-M.b*u)/det;
  }
  const q=project(base.matrix,x,y),a=project(prev.matrix,x,y),b=project(cur.matrix,x,y);
  return {...q,id:pin?.id??id,machineId:m?.id??null,kind:pin?.kind??(m?'mount':'frame'),
    scale:base.scale,turn:base.turn,vx:b.x-a.x,vy:b.y-a.y,
    matrix:{...base.matrix,e:q.x,f:q.y},previousMatrix:{...prev.matrix,e:a.x,f:a.y}};
}
export function loadSupport(set,id,weight=1) {
  if(!set||!(weight>0)||!Number.isFinite(weight))return;
  const key=typeof id==='string'?id:id?.support??id?.machineId??id?.id;
  const m=set.byId.get(key)??set.pins.get(key)?.machine;
  if(m)m.pendingLoad=Math.min(65535,m.pendingLoad+weight);
}