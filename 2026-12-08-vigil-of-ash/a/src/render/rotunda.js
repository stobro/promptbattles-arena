import { PALETTES as P } from '../data/codex.js';
import { hash32 } from '../core/math.js';
import { stamp } from '../art/loom.js';
import { inkText } from '../art/type.js';
import { windowStamps } from '../art/glasswork.js';
import { architectureParts } from '../art/masonry.js';
import { makeLayer } from './surface.js';

/*
 * Native-pixel inverse mapper. The old painting baked oblique windows
 * into a second bitmap, then rotated that bitmap again every exposure.
 * Even nearest sampling cannot recover a one-pixel lead line lost in
 * the first rotation. Keep eight upright cartoons; compose their mount
 * and the live bearing before the one and only sample.
 */
const {floor,ceil,min,max,cos,sin,PI}=Math;
const SIZE=512,HALF=SIZE/2,BW=116,BH=130;
function pixels(l) {
  const image=l.ctx.getImageData(0,0,l.width,l.height);
  return new Uint32Array(image.data.buffer,image.data.byteOffset,l.width*l.height);
}
function bay(r,i) {
  const l=makeLayer(BW,BH),c=l.ctx,id=['fire-lights','obol-lights','choir-window','votive-lights'][i%4];
  c.translate(60,109);
  for(const part of [...windowStamps(id,null),...architectureParts(id)]) {
    const p=typeof part==='string'?{cel:part}:part;
    if(p.cel&&p.visible!==false)stamp(c,r.frame(p.cel),p.x??0,p.y??0,p);
  }
  const col=i===0?P.ruby:i===3?P.teal:P.cobalt;
  c.fillStyle=P.brass[4];c.fillRect(-52,-70,22,2);
  for(let x=0;x<16;x++){
    c.fillStyle=col[x===1?4:x<5?3:x<10?2:1];
    c.fillRect(x-49,-68,1,(i===0?64:45)-min(x,15-x));
  }
  c.fillStyle=P.gold[4];c.fillRect(-43,-56,3,13);c.fillRect(-46,-52,9,2);
  inkText(c,r.loom,'blackletter',['I','II','III','IV','V','VI','VII','VIII'][i],0,6,
    {align:'center',ramp:'gold'});
  return pixels(l);
}
function engraving(r) {
  const l=makeLayer(SIZE,SIZE),c=l.ctx;
  c.fillStyle=P.night[1];c.fillRect(0,0,SIZE,SIZE);
  for(let j=0;j<SIZE/16;j++)for(let i=-1;i<SIZE/32;i++){
    const n=hash32(991,j,i),x=i*32+(j&1)*16,y=j*16;
    c.fillStyle=P.slate[1+n%2];c.fillRect(x,y,31,15);
    c.fillStyle=P.slate[2];c.fillRect(x+1,y,27,1);
    c.fillStyle=P.lead[1];c.fillRect(x+3,y+12,12+(n>>>5)%13,1);
  }
  // Sector addresses and the stonework are static. The fine ink on the
  // glass is sampled using fractional local coordinates, NOT this LUT's
  // rounded stone address.
  const sector=new Uint8Array(SIZE*SIZE);
  for(let y=0;y<SIZE;y++)for(let x=0;x<SIZE;x++)
    sector[y*SIZE+x]=(Math.round(Math.atan2(x+.5-HALF,HALF-y-.5)*4/PI)+8)&7;
  const bays=Array.from({length:8},(_,i)=>({
    cs:cos(i*PI/4),sn:sin(i*PI/4),bits:bay(r,i)
  }));
  return {stone:pixels(l),sector,bays,buffer:null,image:null,words:null};
}

export function paintRotunda(c,st,s,v,u) {
  if(s.room.id!=='turning-chamber')return;
  // The upper heraldic passage is OUTSIDE the bearing. It must not
  // acquire rotating stained glass in the space behind its broken seal.
  const z=v.zoom,lo=max(0,ceil(65*z+v.tx)),hi=min(v.pixelWidth,ceil(274*z+v.tx));
  if(hi<=lo)return;
  const b=st.tableaux.vault??=engraving(st.resources);
  const w=hi-lo,h=v.pixelHeight;
  if(!b.buffer||b.buffer.width<w||b.buffer.height!==h) {
    const width=min(v.pixelWidth,max(w,ceil(214*z)+4));
    b.buffer=makeLayer(width,h);
    b.image=b.buffer.ctx.createImageData(width,h);
    b.words=new Uint32Array(b.image.data.buffer);
  }
  const M=s.room.framePose('drum',u).matrix,det=M.a*M.d-M.c*M.b;
  const ux=M.d/(det*z),uy=-M.b/(det*z),vx=-M.c/(det*z),vy=M.a/(det*z);
  const X=lo+.5-v.tx-z*M.e,Y=.5-v.ty-z*M.f;
  const stride=b.buffer.width,dst=b.words;
  let rx=X*ux+Y*vx,ry=X*uy+Y*vy;
  for(let y=0;y<h;y++,rx+=vx,ry+=vy){
    let x=rx,t=ry,j=y*stride;
    for(let i=0;i<w;i++,j++,x+=ux,t+=uy){
      const sx=floor(x+HALF),sy=floor(t+HALF);
      if(sx<0||sx>=SIZE||sy<0||sy>=SIZE){dst[j]=0;continue;}
      const k=sy*SIZE+sx,bay=b.bays[b.sector[k]];
      const a=floor(bay.cs*x+bay.sn*t+60),bY=floor(-bay.sn*x+bay.cs*t+112+109);
      const ink=a>=0&&a<BW&&bY>=0&&bY<BH?bay.bits[bY*BW+a]:0;
      dst[j]=ink||b.stone[k];
    }
  }
  b.buffer.ctx.putImageData(b.image,0,0,0,0,w,h);
  c.save();c.setTransform(1,0,0,1,0,0);c.imageSmoothingEnabled=false;
  c.drawImage(b.buffer.canvas,0,0,w,h,lo,0,w,h);c.restore();
}