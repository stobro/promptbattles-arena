import { PALETTES as P } from '../data/codex.js';
import { hash32 } from '../core/math.js';
import { stamp } from '../art/loom.js';
import { wildProp } from '../art/wilds.js';
import { makeLayer } from './surface.js';
export { paintRotunda as drumDepth } from './rotunda.js';

const {sin,cos,round,floor,min,max}=Math,TAU=Math.PI*2;
const clamp=(v,l,r)=>min(r,max(l,v));
export function tableaux(){return {vault:null,fire:null,trail:[]};}

export function beyondGlass(c,r,s,v) {
  if(!s.room.spec.arena)return;
  const win=s.room.spec.props.find(p=>p.id===s.room.spec.arena.window);
  if(!win)return;
  const w=win.w-3,h=win.h-2,x=win.x,y=win.y,a=w/2;
  c.save();c.setTransform(v.zoom,0,0,v.zoom,v.tx,v.ty);
  c.beginPath();c.moveTo(x-a,y);c.lineTo(x-a,y-h*.67);
  c.quadraticCurveTo(x-a,y-h*.81,x,y-h);
  c.quadraticCurveTo(x+a,y-h*.81,x+a,y-h*.67);c.lineTo(x+a,y);c.closePath();c.clip();
  c.fillStyle=P.night[1];c.fillRect(x-win.w/2,y-win.h,win.w,win.h);
  for(let i=0;i<42;i++){
    const k=hash32(i,97);c.fillStyle=P.mist[2+(k&1)];
    c.fillRect(x-42+(k>>>8)%84,y-125+(k>>>17)%98,1,1);
  }
  stamp(c,r.frame(wildProp('mourningMoon')),x+clamp((v.centreX-x)*.13,-12,12)+10,y-win.h*.64);
  stamp(c,r.frame(wildProp('peakKnife')),x-139,y+13);
  c.restore();
}

function flames() {
  const f=makeLayer(16*8,30),c=f.ctx;
  for(let i=0;i<8;i++)for(let x=1;x<15;x++){
    const bend=sin(i*TAU/8)*1.3,dx=(x-8-bend)/7;
    const h=max(0,round((1-dx*dx)*(18+5*sin(x*.82+i*TAU/8)+4*cos(x*1.6-i*TAU/8))));
    for(const [factor,k] of [[1,1],[.86,3],[.55,4],[.25,5]]){
      const height=round(h*factor);
      c.fillStyle=(k<4?P.furnace:P.ember)[k];
      c.fillRect(i*16+x,30-height,1,height);
    }
  }
  return f;
}
export function funeralFire(c,st,s,v,u) {
  const b=s.boss;
  if(!b||b.hp>0||!s.room.spec.arena)return;
  const t=(b.deathComplete?103+s.simTick-(s.clearTick??s.simTick):b.stateTick)+u-1;
  const k=clamp((t-6)/18,0,1)*clamp((146-t)/46,0,1);
  if(k<=0)return;
  const f=st.tableaux.fire??=flames(),x=b.x,y=s.room.spec.arena.floorY;
  const crown=clamp((84-t)/51,0,1);
  c.save();c.setTransform(v.zoom,0,0,v.zoom,v.tx,v.ty);c.imageSmoothingEnabled=false;
  // Three distinct groups: furnace door, the two sleeves, the hem.
  // Leave clear air between them; the figure reads as it disintegrates.
  for(const [dx,rise,sz,delay] of [
    [-15,6,21,2],[11,5,24,4],[1,4,34,0],[-18,40,16,5],
    [16,41,20,3],[-5,49,27,1],[6,60,19,6]
  ]){
    const idx=(floor(t*.21+delay)%8+8)%8;
    const height=max(1,round(sz*k)),width=max(1,round((sz*.55)*k));
    c.drawImage(f.canvas,idx*16,0,16,30,round(x+dx-width/2),round(y-rise*crown-height),width,height);
  }
  for(let i=0;i<13;i++){
    const n=hash32(388,i),age=(t+n%77)%77;
    c.fillStyle=P.ember[age<40?5:4];c.globalAlpha=k*(1-age/90);
    c.fillRect(round(x+n%39-19+sin(age*.067+i)*4),round(y-8-age*.88),age<32?2:1,2);
  }
  c.restore();
}

export function motionDetail(st,s,result) {
  const trail=st.tableaux.trail;
  if(!result.advanced)return;
  for(const p of trail)p.age++;
  while(trail.length&&trail[0].age>22)trail.shift();
  for(const axe of s.registry.projectiles)if(axe.kind==='axe')
    trail.push({x:axe.x,y:axe.y-axe.h/2,id:axe.id,age:0,turn:axe.turn});
}
export function axeTrace(c,st,v) {
  const trail=st.tableaux.trail;
  if(!trail.length)return;
  c.save();c.setTransform(v.zoom,0,0,v.zoom,v.tx,v.ty);
  for(const p of trail) {
    const k=1-p.age/23;
    c.globalAlpha=k*.56;c.fillStyle=P.silver[p.age<6?5:3];
    c.fillRect(round(p.x+5*cos(p.turn*TAU)),round(p.y+5*sin(p.turn*TAU)),2,1);
    if(p.age===6||p.age===12) {
      c.globalAlpha=k*.30;
      const id=st.resources.art.reliquary.projectileCel('axe',p.turn);
      stamp(c,st.resources.frame(id),p.x,p.y);
    }
  }
  c.restore();
}