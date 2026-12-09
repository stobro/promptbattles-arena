import { PALETTES as P } from '../data/codex.js';
import { hash32 } from '../core/math.js';
import { makeLayer } from './surface.js';

const {floor,round,abs,min,max}=Math;
const world=(c,v)=>c.setTransform(v.zoom,0,0,v.zoom,v.tx,v.ty);
function line(c,color,x,y,u,v) {
  if(!Number.isFinite(x+y+u+v))return;
  x=round(x);y=round(y);u=round(u);v=round(v);
  const dx=abs(u-x),dy=-abs(v-y),sx=x<u?1:-1,sy=y<v?1:-1;
  let err=dx+dy;c.fillStyle=color;
  for(;;){
    c.fillRect(x,y,1,1);
    if(x===u&&y===v)break;
    const d=2*err;
    if(d>=dy){err+=dy;x+=sx;}
    if(d<=dx){err+=dx;y+=sy;}
  }
}

// Colour proof for the royal figure only. Preserve the lead lines and
// metallic highlights, lift the middle values of the pallium into cool
// blue-violet. Once per unique atlas impression, never a screen filter.
export function figureStock(resources) {
  const plates=new WeakMap();
  return {...resources,frame(id,t=0){
    const f=resources.frame(id,t);
    if(!id.startsWith('heir/'))return f;
    if(plates.has(f))return plates.get(f);
    const page=makeLayer(f.w,f.h),c=page.ctx;
    c.drawImage(f.page.canvas,f.x,f.y,f.w,f.h,0,0,f.w,f.h);
    const im=c.getImageData(0,0,f.w,f.h),a=im.data;
    for(let i=0;i<a.length;i+=4)if(a[i+3]){
      const v=max(a[i],a[i+1],a[i+2]);
      const k=min(1,max(0,(v-22)/31))*max(0,1-(v-56)/172);
      a[i]+=round(25*k);a[i+1]+=round(28*k);a[i+2]+=round(42*k);
    }
    c.putImageData(im,0,0);
    const q={...f,page,x:0,y:0};plates.set(f,q);return q;
  }};
}

let mill;
function millPlate() {
  const l=makeLayer(173,111),c=l.ctx;
  const fill=(ink,x,y,w,h)=>{c.fillStyle=ink;c.fillRect(x,y,w,h);};
  // A half-sunken mill bay: voussoirs over a cold tailrace, the iron
  // grate deformed around the bell axle. Transparent outside the roof.
  for(let x=0;x<173;x++){
    const y=11+floor(abs(x-87)*.18);
    fill(P.slate[0],x,y,1,111-y);
    fill(P.silver[3],x,y,1,1);
    fill(P.slate[3],x,y+1,1,3);
  }
  for(let j=0;j<10;j++)for(let i=-1;i<13;i++){
    const x=i*16+(j&1)*8,y=31+j*8,n=hash32(818,i,j);
    fill(P.slate[1+n%2],x,y,15,7);
    fill(P.stone[3],x+1,y,12,1);
    if(n%4===1)fill(P.teal[2],x+12,y+2,1,4);
  }
  for(const [mid,rx,ry] of [[37,25,40],[95,24,47],[145,16,35]]){
    for(let x=-rx;x<=rx;x++){
      const h=round(ry*Math.sqrt(max(0,1-(x/rx)**2))),y=74-h;
      fill(P.iron[0],mid+x,y,1,111-y);
      fill(P.stone[4],mid+x,y-3,1,3);
      fill(P.teal[2],mid+x,y+1,1,1);
      if((x+rx)%7<2){
        fill(P.iron[2],mid+x,y+3,1,108-y);
        fill(P.iron[3],mid+x,y+4,1,5);
      }
    }
    fill(P.slate[2],mid-rx,76,rx*2,2);
  }
  for(const x of [8,67,124,166]){
    fill(P.lead[0],x-3,26,7,84);fill(P.brass[2],x-2,27,2,80);
    for(let y=30;y<108;y+=16)fill(P.gold[4],x-2,y,2,2);
  }
  for(let x=36;x<139;x+=5){
    fill(P.timber[2],x,15+abs(x-87)*.14,4,2);
  }
  return l.canvas;
}
export function backdropDetail(c,s,v) {
  c.save();world(c,v);
  if(s.room.id==='bell-lane'&&v.right>260&&v.left<450){
    mill??=millPlate();c.drawImage(mill,281,83);
    const x=391,y=161,turn=s.simTick*.016,r=24;
    for(let i=0;i<12;i++){
      const a=turn+i*Math.PI/6,b=a+Math.PI/6;
      const dx=Math.cos(a),dy=Math.sin(a),u=x+dx*r,w=y+dy*r;
      line(c,P.timber[1],x,y,u,w);line(c,P.brass[3],x+dx*5,y+dy*5,u,w);
      line(c,P.iron[4],u,w,x+Math.cos(b)*r,y+Math.sin(b)*r);
      line(c,P.timber[3],u-dy*3,w+dx*3,u+dx*4,w+dy*4);
    }
    c.fillStyle=P.brass[4];c.fillRect(x-2,y-2,5,5);
    c.fillStyle=P.water[4];
    for(let i=0;i<11;i++){
      const t=(s.simTick+i*7)%29;
      c.fillRect(x+23+(i%5),y+13+floor(t*t/47),1,2);
    }
  }else if(s.room.id==='turning-chamber'){
    // Stage-black gauze on the bearing. Its surface still turns and
    // scales, but it has a different value range from silver and bone.
    c.fillStyle='rgba(22,24,42,.43)';c.fillRect(63,-200,212,520);
  }else if(s.room.spec.arena&&s.boss?.shattered){
    c.fillStyle='rgba(26,25,47,.24)';c.fillRect(v.left,v.top,v.width,v.height);
  }
  c.restore();
}

export function recordGesture(st,s,r) {
  const g=st.gestures;
  if(!r.advanced)return;
  for(const p of g)p.age++;
  while(g.length&&g[0].age>=11)g.shift();
  const a=s.hunter.arsenal;
  if(a.phase==='guard'&&abs(a.guardSpeed)>.008){
    const n=a.nodes;
    g.push({kind:'link',age:0,x:n[n.length-4].x,y:n[n.length-4].y,
      u:a.tip.x,v:a.tip.y,id:s.hunter.id});
  }
  const b=s.boss;
  if(b?.state==='attack'&&b.hp>0){
    const hand=(b.move?.id??b.move)==='second-signature'?'farHand':'nearHand';
    const p=b.sockets?.[hand],old=b.previousSockets?.[hand];
    if(p&&old&&Math.hypot(p.x-old.x,p.y-old.y)>1.2)
      g.push({kind:'hand',age:0,x:old.x,y:old.y,u:p.x,v:p.y,id:b.id});
  }
}

export function paintGestures(c,st,s,v) {
  c.save();world(c,v);
  let last=null;
  for(const p of st.gestures){
    const k=(11-p.age)/11;
    if(p.kind==='link'){
      c.globalAlpha=.44*k;
      line(c,P.ghost[3],p.x,p.y,p.u,p.v);
      if(last&&last.age-p.age<=2)line(c,P.silver[5],last.u,last.v,p.u,p.v);
      last=p;
    }else{
      c.globalAlpha=.7*k;
      line(c,P.ruby[3],p.x,p.y-2,p.u,p.v-2);
      line(c,P.gold[5],p.x,p.y,p.u,p.v);
    }
  }
  c.restore();
}