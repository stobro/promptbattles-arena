import { PALETTES as P } from '../data/codex.js';
import { makeLayer } from './surface.js';

const {sin,cos,round,atan2,hypot,abs,min,max}=Math;
const TAU=2*Math.PI,ANGLES=16,SIDE=11;
let sheet;

// Sample the hollow of each obverse link as negative space. The reverse
// link shows its narrow edge. There is deliberately no line underneath.
function dies() {
  if(sheet)return sheet;
  const l=makeLayer(ANGLES*SIDE,2*SIDE),c=l.ctx;
  for(let i=0;i<ANGLES;i++)for(let face=0;face<2;face++){
    const a=i*TAU/ANGLES,cs=cos(a),sn=sin(a);
    for(let y=-4;y<=4;y++)for(let x=-4;x<=4;x++) {
      const u=x*cs+y*sn,v=y*cs-x*sn;
      const ex=max(abs(u)-1.25,0);
      const r=hypot(ex,v*(face?1.8:1));
      if(r>2.13||!face&&r<.98)continue;
      c.fillStyle=r>1.82?P.iron[0]:y<0||y===0&&x<0?P.silver[5]:
        face?P.silver[3]:P.iron[3];
      c.fillRect(i*SIDE+5+x,face*SIDE+5+y,1,1);
    }
  }
  return sheet=l.canvas;
}

export function printChain(c,p,h,d,v,t,arenaFloor=Infinity) {
  const a=h.arsenal;
  if(!a.initialised||!a.nodes?.length)return;
  const nodes=p.nodes,arc=p.arc;
  let length=0;
  // Stop the METAL, not just the centre of the terminal, at pavement.
  // Don't use the hunter's soles as a floor: downward air casts over a
  // gap and through a one-way gallery must retain their full length.
  const limit=arenaFloor-2.8;
  nodes.length=arc.length=a.nodes.length;
  for(let i=0;i<nodes.length;i++) {
    const n=a.nodes[i],old=a.prevNodes[i]??n,q=nodes[i]??(nodes[i]={});
    q.x=old.x+(n.x-old.x)*t;q.y=old.y+(n.y-old.y)*t;
    if(!i&&d.grip)Object.assign(q,d.grip);
    if(i&&q.y>=limit){
      const b=nodes[i-1],u=max(0,min(1,(limit-b.y)/(q.y-b.y||1)));
      q.x=b.x+(q.x-b.x)*u;q.y=limit;nodes.length=arc.length=i+1;
    }
    if(i)length+=hypot(q.x-nodes[i-1].x,q.y-nodes[i-1].y);
    arc[i]=length;
  }
  if(nodes.length<2||length<1)return;
  const tip=nodes.at(-1),z=v.zoom;
  if(!c){
    if(a.phase==='idle')return;
    for(let i=1;i<nodes.length;i+=2){
      const n=nodes[i-1],b=nodes[min(nodes.length-1,i+1)];
      p.bounds.push({x:min(n.x,b.x)*z+v.tx-2,y:min(n.y,b.y)*z+v.ty-2,
        w:abs(n.x-b.x)*z+4,h:abs(n.y-b.y)*z+4,kind:'chain',weight:1.3});
    }
    p.bounds.push({x:tip.x*z+v.tx-4,y:tip.y*z+v.ty-4,w:8,h:8,kind:'chainTip',weight:3});
    return;
  }
  const count=max(1,min(48,round(length/4.7))),step=length/count;
  const art=dies();
  c.save();c.setTransform(z,0,0,z,v.tx,v.ty);c.imageSmoothingEnabled=false;
  if(Number.isFinite(arenaFloor)){
    c.beginPath();c.rect(v.left-8,v.top-8,v.width+16,max(0,arenaFloor-v.top+8));c.clip();
  }
  for(let i=0,j=1;i<count;i++){
    const s=(i+.5)*step;
    while(j+1<arc.length&&arc[j]<s)j++;
    const n=nodes[j-1],b=nodes[j],u=(s-arc[j-1])/(arc[j]-arc[j-1]||1);
    const angle=(round(atan2(b.y-n.y,b.x-n.x)*ANGLES/TAU)+ANGLES)%ANGLES;
    const x=n.x+(b.x-n.x)*u,y=n.y+(b.y-n.y)*u;
    c.drawImage(art,angle*SIDE,(i&1)*SIDE,SIDE,SIDE,round(x)-5,round(y)-5,SIDE,SIDE);
  }
  if(!a.grapple&&a.phase!=='idle'){
    const x=round(tip.x),y=round(tip.y);
    c.fillStyle=P.iron[0];c.fillRect(x-2,y-1,5,3);c.fillRect(x-1,y-2,3,5);
    c.fillStyle=P.silver[3];c.fillRect(x-1,y-1,3,3);
    c.fillStyle=P.ghost[5];c.fillRect(x-1,y-1,2,1);
    c.fillStyle=P.amethyst[4];c.fillRect(x,y,1,1);
  }
  c.restore();
}