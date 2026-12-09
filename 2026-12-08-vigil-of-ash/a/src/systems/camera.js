import { attachmentPose } from '../world/machinery.js';
import { TERRACE } from '../data/production.js';

const {min,max,abs,round}=Math;
const clamp=(v,l,h)=>max(l,min(h,v)),mix=(a,b,t)=>a+(b-a)*t;
const rect=(x,y,w,h)=>({x,y,w,h}),pad=(r,x,y=x)=>rect(r.x-x,r.y-y,r.w+2*x,r.h+2*y);
function union(a,b) {
  const x=min(a.x,b.x),y=min(a.y,b.y);
  return rect(x,y,max(a.x+a.w,b.x+b.w)-x,max(a.y+a.h,b.y+b.h)-y);
}
const body=a=>rect(a.x-a.w/2,a.y-a.h,a.w,a.h);
const pose=(x=0,y=112,zoom=1)=>({x,y,zoom,shakeX:0,shakeY:0});
function dimensions(v) {
  const w=v?.canvas?.width??v?.pixelWidth??v?.w??v?.width??v?.cssWidth??320;
  const h=v?.canvas?.height??v?.pixelHeight??v?.h??v?.height??v?.cssHeight??224;
  return {w:max(1,Math.ceil(w*224/max(1,h))),h:224};
}
export function createCamera(){
  return {x:0,y:112,zoom:1,w:320,h:224,previous:pose(),current:pose(),vx:0,vy:0,vz:0,
    panBias:0,lookFacing:1,lastTick:null,initialised:false,roomId:null,cutId:0,serial:null,
    session:null,interestId:null,shakeTicks:0,shakeLength:0,shakeAmount:0,shakeSeed:0,lastImpactKey:null,
    subjectBounds:rect(0,0,1,1),interestBounds:null,safe:null,lastBoss:null,lastGlass:false,lastHP:null};
}
function target(s,id) {
  if(!id)return null;
  const a=s.registry.list.find(p=>p.socketId===id&&p.alive);
  if(a)return pad(body(a),3);
  const pin=attachmentPose(s.machines,id);
  if(pin)return rect(pin.x-5,pin.y-5,10,10);
  const m=s.room.landmarkMap.get(id)??s.room.spec.props.find(p=>p.id===id);
  if(!m)return null;
  const p=m.frame?attachmentPose(s.machines,{frame:m.frame,x:m.x,y:m.y}):m;
  if(!p)return null;
  const height=min(110,m.h??12);
  return rect(p.x-6,p.y-height,12,height);
}
function nearestThreat(c,s) {
  const h=s.hunter;
  let result=null,best=156;
  for(const a of s.registry.actors) {
    if(a===h||a===s.boss||!a.alive||a.roomId!==s.room.id)continue;
    const cost=abs(a.x-h.x)+abs(a.y-h.y)*.55-(a.id===c.interestId?9:0);
    if(cost<best){result=a;best=cost;}
  }
  return result;
}
function compose(c,s,q,shot) {
  const h=s.hunter,a=h.arsenal,b=s.boss,subject=pad(body(h),6,4);
  let frame={...subject},interest=null,strong=false;
  const add=r=>{if(r){frame=union(frame,r);strong=true;}};

  if(b&&b.hp<=0){
    // Follow the remaining light, not the invisible pose sockets of the
    // shed arms. The crown stays in the shot until its scored fall.
    const height=b.deathComplete?43:b.stateTick<73?108:74;
    add(rect(b.x-22,b.y-height,44,height+4));c.interestId=b.id;
  } else if(b?.active&&!b.deathComplete) {
    add(pad(body(b),5,5));c.interestId=b.id;
    for(const [key,p] of Object.entries(b.sockets??{}))if(Number.isFinite(p.x)&&Number.isFinite(p.y)){
      const r=/crown/.test(key)?11:6;add(rect(p.x-r,p.y-r,2*r,2*r));
    }
    if(b.state==='entrance'){
      const win=s.room.spec.props.find(p=>p.shatterable);
      if(win)add(rect(win.x-win.w/2,win.y-win.h,win.w,win.h));
    }
  } else {
    const foe=nearestThreat(c,s);
    if(foe){
      c.interestId=foe.id;
      if(abs(foe.x-h.x)<90||q.title)add(pad(body(foe),5));
      else interest=body(foe);
    }
    const projection=shot.followProjectile&&s.registry.projectiles.find(p=>p.kind===shot.followProjectile);
    if(projection)add(pad(body(projection),12));
    if(a.grapple||a.candidate)add(target(s,a.grapple?.id??a.candidate));
    let id=shot.interest;
    for(const [tick,next] of shot.interestBeats??[])if(q.takeTick>=tick)id=next;
    const r=target(s,id);
    if(r&&abs(r.x-h.x)<175){
      if(projection)add(r);else interest=r;
    }
    if(q.takeId==='silk-tremor') {
      const widow=s.registry.actors.find(a=>a.kind==='spider'&&a.alive);
      if(widow)add(pad(body(widow),9));
      // Fit the actual framed silk anchor during the descent, and enough
      // moving water beside the island to establish its depth.
      if(widow&&!widow.grounded)add(target(s,'thread-rosette'));
      add(rect(278,190,22,13));
    }
    if(q.takeId==='breaking-procession'){
      const leaves=s.machines.list.filter(m=>m.state==='split'||m.state==='falling'&&m.dropY<45);
      const leaf=leaves.at(-1);if(leaf)add(rect(leaf.current.x-9,175,18,Math.min(50,leaf.dropY+14)));
    }
    if(q.takeId==='silver-transfer'){
      add(target(s,'toll-ring/eye'));add(rect(h.x-5,213,10,5));
    }
    if(q.takeId==='lamp-ride'){
      add(target(s,'vigil-lamp'));add(target(s,'vigil-lamp/deck'));
      add(rect(h.x-5,212,10,5));
    }
  }
  if(a.initialised&&['extend','dwell','guard','grapple','retract'].includes(a.phase))
    add(rect(a.tip.x-4,a.tip.y-4,8,8));
  if(s.room.id===TERRACE){frame=subject;interest=null;strong=false;}
  c.subjectBounds=subject;c.interestBounds=frame;
  return {subject,frame,interest,strong};
}
function centre(v,lo,hi,left,right,extent) {
  const a=hi-(right-.5)*extent,b=lo+(.5-left)*extent;
  return a<=b?clamp(v,a,b):(a+b)/2;
}
function inside(v,lo,hi,span){return span<=hi-lo?clamp(v,lo+span/2,hi-span/2):(lo+hi)/2;}
function plan(c,s,q={},v) {
  const {w,h}=dimensions(v),shot=q.camera??q.shot??q.take?.camera??q;
  const {subject,frame,interest,strong}=compose(c,s,q,shot),hunter=s.hunter;
  const portrait=w<h,terrace=s.room.id===TERRACE,death=s.boss?.hp<=0;
  const sx=portrait?[.045,.955]:shot.safeX??[.09,.91];
  const sy=death?[.09,.94]:s.boss?.shattered?[portrait?.26:.18,.95]:shot.safeY??[.15,.93];
  const base=terrace?1.62:death?1.92:shot.zoom??(s.boss?1.42:1.44);
  const fit=r=>min((sx[1]-sx[0])*w/max(1,r.w+4),(sy[1]-sy[0])*h/max(1,r.h+4));
  const zoom=max(.005,min(base,fit(frame))),span=w/zoom,height=h/zoom;
  let region=frame;
  if(interest){
    const both=union(frame,interest);if(fit(both)>=zoom*.99)region=both;
  }
  const face=abs(hunter.vx)>.28?Math.sign(hunter.vx):hunter.facing;
  const look=face*clamp(shot.ahead??18,-span*.18,span*.18);
  let x=mix(hunter.x+look,region.x+region.w/2,strong?.75:.30),y=hunter.y-height*.29;
  if(strong)y=mix(y,region.y+region.h/2-height*.055,.55);
  if(q.title)y-=5;
  if(q.takeId==='counterturn'){x=mix(x,177,.4);y=mix(y,108,.42);}
  if(terrace){x=hunter.x+span*.14;y=hunter.y-height*.24;}
  x=inside(x,0,s.room.width,span);
  if(hunter.y<s.room.height+4)y=inside(y,-4,s.room.height+6,height);
  x=centre(x,region.x,region.x+region.w,sx[0],sx[1],span);
  y=centre(y,region.y,region.y+region.h,sy[0],sy[1],height);
  x=centre(x,subject.x,subject.x+subject.w,.055,.945,span);
  y=centre(y,subject.y,subject.y+subject.h,.08,.94,height);
  return {x,y,w,h,zoom,region,subject,strong,sx,sy,look,face};
}
function snap(c,s,q,p) {
  Object.assign(c,{x:p.x,y:p.y,w:p.w,h:p.h,zoom:p.zoom,previous:pose(p.x,p.y,p.zoom),current:pose(p.x,p.y,p.zoom),
    vx:0,vy:0,vz:0,panBias:p.look,lookFacing:p.face,session:s,roomId:s.room.id,lastTick:s.tick,cutId:s.cut,
    serial:q?.shotSerial??q?.serial??null,shakeTicks:0,shakeAmount:0,shakeLength:0,lastImpactKey:null,
    lastHP:s.hunter.hp,lastBoss:s.boss?.id??null,lastGlass:!!s.boss?.shattered,safe:{x:p.sx,y:p.sy},initialised:true});
  return c;
}
export function cutCamera(c,q,s,v){return snap(c,s,q,plan(c,s,q,v));}
function impact(c,amount,ticks,seed) {
  if(!(amount>0&&ticks>0)||amount<c.shakeAmount*c.shakeTicks/max(1,c.shakeLength))return;
  c.shakeAmount=min(4.5,amount);c.shakeLength=c.shakeTicks=clamp(round(ticks),1,28);c.shakeSeed=seed|0;
}
export function stepCamera(c,s,q={},v) {
  const p=plan(c,s,q,v),serial=q.shotSerial??q.serial??null,dt=s.tick-c.lastTick;
  if(!c.initialised||c.session!==s||s.room.id!==c.roomId||s.cut!==c.cutId||serial!==c.serial||
    dt<0||dt>8||p.w!==c.w||p.h!==c.h)return snap(c,s,q,p);
  if(!dt)return c;
  if(s.hunter.hp<c.lastHP)impact(c,1.65,9,s.tick);
  if(s.boss?.id===c.lastBoss&&!c.lastGlass&&s.boss?.shattered)impact(c,3.8,19,s.tick);
  c.lastHP=s.hunter.hp;c.lastBoss=s.boss?.id??null;c.lastGlass=!!s.boss?.shattered;
  const e=q.impact;
  if(e&&(e.seq??e.seed)!==c.lastImpactKey){c.lastImpactKey=e.seq??e.seed;impact(c,e.amplitude??e.shake,e.ticks??8,e.seed);}
  for(let i=0;i<dt;i++){
    Object.assign(c.previous,c.current);
    const err=(to,v,z)=>Math.sign(to-v)*max(0,abs(to-v)-z);
    c.vx=clamp(.52*c.vx+.099*err(p.x,c.x,p.strong?1:3),-9.4,9.4);
    c.vy=clamp(.51*c.vy+.09*err(p.y,c.y,p.strong?1.5:4),-7,7);
    c.x+=c.vx;c.y+=c.vy;
    c.vz=.44*c.vz+(p.zoom-c.zoom)*(p.zoom<c.zoom?.28:.085);
    c.zoom=clamp(c.zoom+c.vz,.005,1.92);
    if(p.strong)c.zoom=min(c.zoom,c.w*.96/max(1,p.region.w),c.h*.91/max(1,p.region.h));
    const sw=c.w/c.zoom,sh=c.h/c.zoom,r=p.region;
    c.x=centre(c.x,r.x,r.x+r.w,.025,.975,sw);c.y=centre(c.y,r.y,r.y+r.h,p.sy[0]-.025,.963,sh);
    c.x=centre(c.x,p.subject.x,p.subject.x+p.subject.w,.05,.95,sw);
    c.y=centre(c.y,p.subject.y,p.subject.y+p.subject.h,.075,.94,sh);
    let shakeX=0,shakeY=0;
    if(c.shakeTicks>0){
      const age=c.shakeLength-c.shakeTicks,k=c.shakeAmount*(c.shakeTicks--/c.shakeLength)**1.25;
      shakeX=Math.cos(age*2.43+(c.shakeSeed&7)*.49)*k;shakeY=Math.sin(age*2.17+.5)*k*.68;
    }
    Object.assign(c.current,{x:c.x,y:c.y,zoom:c.zoom,shakeX,shakeY});
  }
  c.panBias=p.look;c.lookFacing=p.face;c.lastTick=s.tick;return c;
}
export function sampleCamera(c,alpha=1) {
  const u=clamp(Number.isFinite(alpha)?alpha:1,0,1),a=c.previous,b=c.current;
  const x=mix(a.x,b.x,u),y=mix(a.y,b.y,u),z=mix(a.zoom,b.zoom,u);
  const shakeX=round(mix(a.shakeX,b.shakeX,u)),shakeY=round(mix(a.shakeY,b.shakeY,u));
  const tx=round(c.w/2-x*z)+shakeX,ty=round(c.h/2-y*z)+shakeY,left=-tx/z,top=-ty/z,w=c.w/z,h=c.h/z;
  return {x:left,y:top,left,top,right:left+w,bottom:top+h,w,h,width:w,height:h,
    centreX:x,centreY:y,centerX:x,centerY:y,cx:x,cy:y,zoom:z,scale:z,tx,ty,shakeX,shakeY,
    pixelWidth:c.w,pixelHeight:c.h,screenWidth:c.w,screenHeight:c.h,roomId:c.roomId,
    interestBounds:{...c.interestBounds},subjectBounds:{...c.subjectBounds},matrix:{a:z,b:0,c:0,d:z,e:tx,f:ty}};
}
export function visibleBounds(v,p=0){
  const x=max(0,p?.x??p),y=max(0,p?.y??p);return rect(v.left-x,v.top-y,v.width+2*x,v.height+2*y);
}