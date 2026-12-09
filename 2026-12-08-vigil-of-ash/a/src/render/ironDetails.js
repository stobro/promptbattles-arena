import { PALETTES as P } from '../data/codex.js';
import { makeLayer } from './surface.js';
import { attachmentPose } from '../world/machinery.js';

function line(c,color,x,y,u,v) {
  x=Math.round(x);y=Math.round(y);u=Math.round(u);v=Math.round(v);
  const dx=Math.abs(u-x),dy=-Math.abs(v-y),sx=x<u?1:-1,sy=y<v?1:-1;
  let err=dx+dy;c.fillStyle=color;
  for(;;){
    c.fillRect(x,y,1,1);if(x===u&&y===v)break;
    const e=2*err;
    if(e>=dy){err+=dy;x+=sx;}if(e<=dx){err+=dx;y+=sy;}
  }
}
function ring(){
  const l=makeLayer(23,25),c=l.ctx;
  // Real opening, dark inner bevel, white glancing rim. Register the
  // centre of the opening (not the top of its staple) on the cast pin.
  for(let y=-10;y<=10;y++)for(let x=-10;x<=10;x++){
    const d=Math.hypot(x,y);
    if(d>9.3||d<5.5)continue;
    c.fillStyle=d<6.4||d>8.8?P.iron[0]:x+y< -4?P.gold[5]:x+y<4?P.brass[4]:P.brass[2];
    c.fillRect(11+x,13+y,1,1);
  }
  c.fillStyle=P.iron[1];c.fillRect(9,0,5,6);
  c.fillStyle=P.silver[4];c.fillRect(10,1,1,4);
  return l;
}
function ferry(t){
  const l=makeLayer(53,98),c=l.ctx;
  c.translate(26,0);
  // A crown of linked stays opens from the bail to the four candle
  // dishes. The wide gallery meets the physical deck at local y=79.
  for(const side of [-1,1]){
    for(let j=0;j<12;j++){
      const x=side*(2+17*j/12),y=37+j*2.8;
      line(c,P.iron[0],x,y,x+side*2,y+3);
      line(c,j%2?P.brass[4]:P.silver[3],x,y,x+side,y+1);
    }
    line(c,P.brass[3],side*20,74,side*13,80);
    line(c,P.gold[4],side*19,75,side*12,80);
    line(c,P.iron[2],side*12,80,side*4,86);
  }
  for(const [i,[x,y]] of [[-20,72],[-10,68],[10,68],[20,72]].entries()){
    c.fillStyle=P.brass[1];c.fillRect(x-4,y,9,2);c.fillRect(x-2,y+2,5,2);
    c.fillStyle=P.gold[4];c.fillRect(x-4,y,8,1);
    c.fillStyle=P.wax[2];c.fillRect(x-1,y-8,3,8);
    c.fillStyle=P.wax[5];c.fillRect(x-1,y-8,1,6);
    const d=(t+i)%3-1;
    line(c,P.ember[3],x+d,y-14,x,y-9);
    c.fillStyle=P.ember[5];c.fillRect(x,y-11,1,3);
  }
  c.fillStyle=P.brass[2];c.fillRect(-20,79,41,3);
  c.fillStyle=P.gold[4];c.fillRect(-19,79,39,1);
  c.fillStyle=P.ruby[3];c.fillRect(-2,83,5,6);
  c.fillStyle=P.gold[5];c.fillRect(-1,83,2,2);
  return l;
}
let eye,lamps,hand;
function pointer(){
  const l=makeLayer(25,90),c=l.ctx;
  c.translate(12,84);
  for(let y=-81;y<=0;y++){
    const w=y< -59?Math.max(0,Math.floor((y+81)/3)):y< -46?Math.floor((-46-y)/2)+1:2;
    c.fillStyle=P.brass[1];c.fillRect(-w,y,2*w+1,1);
    c.fillStyle=P.brass[4];c.fillRect(-w,y,1,1);
    c.fillStyle=y< -47?P.ruby[3]:P.gold[3];c.fillRect(0,y,Math.max(1,w),1);
  }
  line(c,P.gold[5],0,-78,-4,-63);
  line(c,P.ruby[5],1,-71,2,-63);
  return l;
}
function matrix(c,m,v){
  c.setTransform(v.zoom*m.a,v.zoom*m.b,v.zoom*m.c,v.zoom*m.d,
    v.tx+v.zoom*m.e,v.ty+v.zoom*m.f);
}
export function movingDetail(c,s,v,u,plane) {
  if(s.room.id==='turning-chamber'&&plane==='back'){
    const m=s.room.framePose('drum',u);
    c.save();matrix(c,m.matrix,v);c.imageSmoothingEnabled=false;
    c.drawImage((hand??=pointer()).canvas,-12,-84);c.restore();return;
  }
  if(s.room.id!=='spike-gulf'||plane!=='metal')return;
  c.save();c.imageSmoothingEnabled=false;
  const lamp=attachmentPose(s.machines,'vigil-lamp',u);
  if(lamp){
    lamps??=Array.from({length:6},(_,i)=>ferry(i));
    matrix(c,lamp.matrix,v);c.drawImage(lamps[Math.floor(s.simTick/5)%6].canvas,-26,0);
  }
  const pin=attachmentPose(s.machines,'toll-ring/eye',u);
  if(pin){
    matrix(c,pin.matrix,v);
    c.drawImage((eye??=ring()).canvas,-11,-13);
  }
  c.restore();
}