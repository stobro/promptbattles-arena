import { hash32, sinTurn, cosTurn } from '../core/math.js';
import { KEEP_ROOMS, KEEP_VISTAS } from '../data/keep.js';
import { DEEP_ROOMS, DEEP_VISTAS } from '../data/underkeep.js';
import { defineCel } from './loom.js';
import { wildProp } from './wilds.js';

/*
 * The royal works. All drawings are registered in their survey coordinate
 * system, not at the centre of the opaque pixels. In particular, the centre
 * of a wedge can be OUTSIDE its little rectangle of atlas.
 *
 * architectureParts(placement) or architectureParts(placement.id) gives
 * stamps relative to the placement's pin. Apply its named frame FIRST.
 * For a reusable bay one can also ask for architectureParts(kind,width).
 * A numeric width selects the nearest surveyed span, without stretching.
 * Strips have their pin at the left end of the baseline.
 *
 * leadedWindow returns the stone case ONLY. Draw the sky/recess, then
 * windowStamps(placement.id, brokenMask), then the case, at the same pin.
 * Do not erase the opening to break a window; the case survives the Heir.
 */

const R = name => Array.from({length:6},(_,i)=>`${name}:${i}`);
const st=R('stone'), ma=R('marble'), sl=R('slate'), ir=R('iron');
const br=R('brass'), au=R('gold'), wd=R('timber'), bo=R('bone');
const am=R('amethyst'), ru=R('ruby'), cb=R('cobalt'), gh=R('ghost');
const te=R('teal'), mo=R('moss'), wa=R('water'), iv=R('ivory');
const ld=R('lead'), bg=R('night'), cloth=R('burgundy'), wx=R('wax');
const { floor,ceil,round,min,max,abs }=Math;
const idHash=s=>hash32(s.id||s.kind, s.variant||0);
const mod=(x,n)=>(x%n+n)%n;
const pal={stone:st,marble:ma,slate:sl,brass:br,iron:ir,lead:ld,
  ruby:ru,amethyst:am,cobalt:cb,bone:bo,teal:te};

function bench(p,ox,oy,flip=1) {
  const X=x=>ox+flip*x,Y=y=>oy+y;
  return {
    at(x,y,dir=1){return bench(p,X(x),Y(y),flip*dir);},
    dot(k,x,y){p.pixel(X(x),Y(y),k);},
    bar(k,x,y,w,h){p.rect(flip<0?X(x+w-1):X(x),Y(y),w,h,k);},
    line(k,x,y,a,b){p.line(X(x),Y(y),X(a),Y(b),k);},
    path(k,pts){
      for(let i=1;i<pts.length;i++) this.line(k,...pts[i-1],...pts[i]);
    },
    poly(k,...pts){p.poly(pts.map(([x,y])=>[X(x)+(flip<0?1:0),Y(y)]),k);},
    oval(k,x,y,a,b){p.ellipse(X(x),Y(y),a,b,k);},
    rows(x,y,rows,ink){
      if(flip>0)p.rows(X(x),Y(y),rows,ink);
      else rows.forEach((r,i)=>p.rows(X(x+r.length-1),Y(y+i),
        [Array.from(r).reverse().join('')],ink));
    }
  };
}

function ashlar(d,x,y,w,h,r,seed,bw=13,bh=6,damp=false) {
  d.bar(r[0],x,y,w,h);
  for(let row=0;row*bh<h;row++) {
    const yy=y+row*bh,hh=min(bh,h-row*bh),offset=(row&1)*(bw>>1);
    for(let j=-1;j*bw-offset<w;j++) {
      const a=max(0,j*bw-offset),b=min(w,(j+1)*bw-offset);
      if(b<=a)continue;
      const n=hash32(seed,row,j),xx=x+a,ww=b-a;
      d.bar(r[n%7<2?1:2],xx,yy,max(1,ww-1),max(1,hh-1));
      if(ww<3)continue;
      d.bar(r[3],xx+1,yy,ww-2,1);
      if(hh>3&&n%5===0)d.path(r[1],[[xx+2,yy+1],[xx+3,yy+2],[xx+2,yy+3]]);
      if(damp&&hh>=4&&n%3===0){
        d.bar(mo[1],xx+1,yy+hh-2,min(ww-2,4),1);
        d.dot(te[2],xx+1,yy+hh-3);
      }
    }
  }
}

// A horizontal moulding with a hollow under the projecting front lip.
function sill(d,x,y,w,r=st) {
  d.bar(r[0],x,y,w,5);
  d.bar(r[3],x,y,w,1);
  d.bar(r[2],x+1,y+1,w-2,1);
  d.bar(r[1],x+2,y+3,w-4,2);
  if(w>=9)d.bar(r[4],x+1,y,min(11,w-2),1);
}
function peg(d,x,y,r=br) {
  d.rows(x-1,y-1,['.3.','254','.1.'],r);
}
function plaque(d,x,y,sign,r=br) {
  const forms={
    splitBell:['..3..','..4..','.232.','.2.3.','24.32','..2..'],
    obol:['..32.','.4.32','32.12','23.31','.232.'],
    openCrown:['2..3..2','32.4.23','.23232.','.23432.'],
    eye:['..3..','.432.','32.32','.232.','..1..'],
    palm:['2.3.2','.343.','23332','.232.','..2..'],
    wick:['..4..','.35..','..2..','.23..','.23..'],
    key:['.343.','3..32','.232.','..2..','..232','..23.'],
    reed:['.3..3','..32.','3.2..','.32..','..2..'],
    wave:['...3..','..343.','.32.32','32...1'],
    vine:['...3.','..32.','232..','..32.','.32..']
  };
  d.rows(x-3,y-3,forms[sign]||forms.splitBell,r);
}

function polar(r,t,x=0,y=0){return [x+r*cosTurn(t),y+r*sinTurn(t)];}
function annulus(d,x,y,inner,outer,a,b,n,k) {
  const pts=[];
  for(let j=0;j<=n;j++)pts.push(polar(outer,a+(b-a)*j/n,x,y));
  for(let j=n;j>=0;j--)pts.push(polar(inner,a+(b-a)*j/n,x,y));
  d.poly(k,...pts);
}
function wheel(d,x,y,r,teeth,phase=0) {
  for(let i=0;i<teeth;i++) {
    const a=i/teeth+phase;
    d.poly(ir[1],polar(r-3,a-.46/teeth,x,y),polar(r+1,a-.26/teeth,x,y),
      polar(r+1,a+.20/teeth,x,y),polar(r-2,a+.44/teeth,x,y));
    d.line(ir[3],...polar(r,a-.25/teeth,x,y),...polar(r,a+.1/teeth,x,y));
  }
  annulus(d,x,y,r-6,r-2,0,1,32,ir[2]);
  annulus(d,x,y,r-4,r-3,.50,.90,14,ir[4]);
  for(let i=0;i<6;i++){
    const t=i/6+phase;
    d.poly(ir[1],polar(3,t-.08,x,y),polar(r-5,t-.018,x,y),
      polar(r-5,t+.018,x,y),polar(3,t+.08,x,y));
    d.line(ir[3],...polar(4,t,x,y),...polar(r-5,t,x,y));
  }
  d.oval(br[1],x,y,5,5);d.oval(br[3],x-1,y-1,3,3);peg(d,x,y);
}

// Half of a two-centred Gothic arch, from springer to apex. Using
// separate breadth and rise also gives the squat ogees of the drains.
function arcPoint(r,rise,t,side,x,sy){
  const angle=t*Math.PI/3;
  return [x+side*r*(2*Math.cos(angle)-1),sy-rise*Math.sin(angle)/.8660254037844386];
}
function arch(d,x,sy,r,rise,band,n,colors=st,detail=true){
  for(const side of [-1,1]) for(let i=0;i<n;i++) {
    const a=i/n,b=(i+1)/n,mid=(a+b)/2;
    const inner=t=>arcPoint(r,rise,t,side,x,sy);
    const outer=t=>arcPoint(r+band,rise+band,t,side,x,sy);
    d.poly(colors[(i+(side===1?2:0))%5===1?1:2],
      inner(a),inner(mid),inner(b),outer(b),outer(mid),outer(a));
    d.path(colors[side<0?4:3],[outer(a),outer(mid),outer(b)]);
    d.path(colors[0],[inner(a),inner(mid),inner(b)]);
    if(detail){
      d.line(colors[1],...inner(a),...outer(a));
      const start=arcPoint(r+band*.66,rise+band*.66,a+.025/n,side,x,sy);
      d.line(colors[3],...start,...arcPoint(r+band*.66,rise+band*.66,mid,side,x,sy));
    }
  }
}
function lancet(d,x,base,w,h,r,lit=false) {
  const a=w*.5, rise=min(h*.47,a*1.65),sy=base-h+rise;
  const path=[[x-a,base]];
  for(let i=0;i<=8;i++)path.push(arcPoint(a,rise,i/8,-1,x,sy));
  for(let i=8;i>=0;i--)path.push(arcPoint(a,rise,i/8,1,x,sy));
  path.push([x+a,base]);
  d.poly(r[0],...path);
  arch(d,x,sy,a,rise,2,3,r,false);
  d.line(r[2],x-a-1,base,x-a-1,sy);d.line(r[1],x+a+1,base,x+a+1,sy);
  if(lit) {
    d.line(lit,x,base-3,x,base-h+4);
    d.bar(r[1],x-a+1,base-h*.45,w-2,1);
  }
}
function shaft(d,x,foot,sy,r=st,heavy=false) {
  const w=heavy?6:4;
  d.bar(r[0],x-w,sy,w*2+1,foot-sy);
  for(const [dx,k,ww] of [[-w,2,2],[-w+1,3,1],[-1,2,3],[0,4,1],[w-2,1,2]]) {
    d.bar(r[k],x+dx,sy,ww,foot-sy);
  }
  for(let y=foot-18;y>sy+7;y-=17){
    d.bar(r[1],x-w,y,w*2,1);d.bar(r[3],x-1,y+1,2,1);
  }
  d.poly(r[2],[x-w-3,sy-2],[x+w+4,sy-2],[x+w,sy+5],[x-w,sy+5]);
  d.rows(x-5,sy-2,['3...3...3..','.32.43.23..','..232332...','...2322....'],ma);
  sill(d,x-w-3,sy-5,w*2+7,r);
  sill(d,x-w-2,foot-8,w*2+5,r);
  d.bar(r[2],x-w-3,foot-4,w*2+7,4);
}

const FACE=[
  '..12321..','.1234432.','123455432','123443332','132013031',
  '.2312303.','.2323432.','..232232.','...2332..','....12...'
];
function effigy(d,s) {
  const h=s.h||100,w=s.w||44,face=s.facing||1,g=d.at(0,0,face);
  const a=w*.39,neck=-h*.72,hip=-h*.36;
  const hand=s.handY==null?-h*.44:s.handY-s.y;
  const r=s.variant===3?sl:ma;
  ashlar(g,-a,-10,w*.78,10,st,idHash(s),11,5);sill(g,-a-2,-12,w*.78+4);
  g.poly(r[0],[-a+2,-13],[-a*.68,hip],[-a*.88,neck+7],[-a*.55,neck-2],
    [-2,neck-6],[a*.63,neck+1],[a*.77,hip-4],[a-1,-14],
    [a*.53,-12],[a*.2,-14],[-2,-11],[-a*.49,-14]);
  for(const [u,v,k] of [[-.62,-.83,2],[-.43,-.58,3],[-.11,-.25,2],
    [.18,.08,3],[.39,.53,2],[.53,.85,1]]) {
    const end=-14-(abs(v)*3);
    g.poly(r[k],[a*u,neck+5],[a*(u+.23),neck+10],[a*(u+.12),hip],
      [a*(v+.17),end],[a*v,end+1],[a*(u-.09),hip]);
    g.path(r[min(4,k+1)],[[a*u,neck+10],[a*(u-.04),hip],[a*v,end-2]]);
  }
  // The tall, hollow nimbus has genuine gaps between its chiselled rays.
  const cy=-h*.83,hr=w*.22;
  annulus(g,0,cy,hr-2,hr,0,1,32,r[2]);
  for(let i=0;i<9;i++) {
    const t=.45+i*.073;
    g.line(r[3],...polar(hr+1,t,0,cy),...polar(hr+4,t,0,cy));
  }
  g.poly(r[1],[-hr+2,cy+4],[-hr*.7,cy-7],[0,-h+2],[hr*.64,cy-7],
    [hr-1,cy+5],[hr*.72,neck+5],[0,neck+2],[-hr*.76,neck+3]);
  g.path(r[4],[[-hr+3,cy+2],[-hr*.58,cy-6],[0,-h+4],[hr*.55,cy-5]]);
  g.rows(-3,cy-3,FACE,r);
  g.path(r[3],[[-hr*.64,cy+5],[-4,neck],[1,neck+4],[hr*.72,cy+6]]);
  g.poly(r[1],[-a*.74,neck+4],[-a*.33,neck+6],[-a*.10,hand+4],
    [a*.30,hand-1],[a*.4,hand+3],[-a*.18,hand+10],[-a*.57,hand+6]);
  g.path(r[4],[[-a*.62,neck+7],[-a*.34,hand+4],[-a*.14,hand+5]]);
  g.poly(r[2],[a*.42,neck+4],[a*.71,neck+6],[a*.96,hand+3],
    [a*1.23,hand+1],[a*1.27,hand+4],[a*.70,hand+8],[a*.38,hand+4]);
  g.rows(a*.79,hand-4,['..2..3.3.','..3.34.32','.23334342','23444432.','.233321..'],r);
  g.line(r[3],-1,neck+6,1,hip+2);plaque(g,1,hip+2,s.emblem,br);
}

function seat(d,w,h,royal=false) {
  const a=w/2,r=royal?br:st;
  d.poly(r[0],[-a,0],[-a,-h*.59],[-a+4,-h*.64],[-a+6,-h*.86],
    [0,-h],[a-6,-h*.86],[a-4,-h*.64],[a,-h*.59],[a,0]);
  lancet(d,0,-h*.34,w*.52,h*.52,r);
  for(const side of [-1,1]) {
    const x=side*(a-4);
    shaft(d,x,-2,-h*.65,r);
    d.poly(r[3],[x-3,-h*.68],[x,-h*.92],[x+3,-h*.68]);
    peg(d,x,-h*.90);
  }
  d.bar(royal?cloth[2]:sl[1],-a+5,-h*.32,w-10,h*.13);
  sill(d,-a+3,-h*.24,w-6,r);plaque(d,0,-h*.65,'openCrown',r);
}
function grate(d,x,y,w,h,r,step=5) {
  for(let i=1;i<w-1;i+=step) {
    d.bar(r[0],x+i,y,2,h);d.bar(r[3],x+i,y,1,h-1);
  }
  for(let yy=y+3;yy<y+h;yy+=11){
    d.bar(r[1],x,yy,w,2);d.bar(r[3],x+1,yy,w-2,1);
  }
}

function vault(d,s) {
  const r=s.variant===2?ma:st,w=s.w,a=w/2;
  const sy=s.springY-s.y,rise=s.springY-s.apexY;
  for(const side of [-1,1]) {
    const x=side*(a-6);
    shaft(d,x,0,sy+5,r,true);
    d.path(r[1],[[x,sy],[x*.88,sy-rise*.48],[x*.53,sy-rise*.77],[0,sy-rise-2]]);
    d.path(r[3],[[x-side*2,sy],[x*.86,sy-rise*.48],[x*.51,sy-rise*.78],[0,sy-rise-2]]);
  }
  arch(d,0,sy,a-8,rise,6,9,r);
  arch(d,0,sy+1,a-13,rise-3,3,8,sl,false);
  d.rows(-4,sy-rise-5,['...23...','..3432..','.234432.','..2332..','...12...'],ma);
}
function windowCase(d,s) {
  const {w,h}=s,a=w/2, rise=min(w*.82,h*.38),sy=-h+rise;
  arch(d,0,sy,a,rise,4,8,st);
  arch(d,0,sy,a+4,rise+4,2,8,ma,false);
  for(const f of [-1,1]){
    const x=f*(a+2);
    d.bar(st[1],x-1,sy,3,-sy);
    d.line(st[3],x-1,sy,x-1,-1);peg(d,x,sy);
  }
  sill(d,-a-5,0,w+10,ma);
}

// Machinery backgrounds are not supports. Bright tops on the moving
// shoes/treads are supplied by the mechanism kit, never drawn here.
function drumBed(d,s) {
  const rr=s.radius;
  d.oval(sl[0],0,0,rr,rr);
  for(let i=0;i<32;i++) {
    annulus(d,0,0,rr-10,rr-1,i/32,(i+1)/32,3,sl[i%5?2:1]);
    d.line(sl[0],...polar(rr-10,i/32),...polar(rr-1,i/32));
    d.line(sl[3],...polar(rr-3,i/32),...polar(rr-3,(i+.8)/32));
  }
  for(let i=0;i<s.spokes;i++) {
    const t=i/s.spokes;
    d.poly(ir[1],polar(8,t-.04),polar(rr-12,t-.012),
      polar(rr-12,t+.013),polar(8,t+.045));
    d.line(ir[3],...polar(12,t-.02),...polar(rr-14,t-.009));
    for(const r of [29,55,71])peg(d,...polar(r,t));
  }
  for(const [i,r] of s.rings.entries()){
    annulus(d,0,0,r-3,r,0,1,64,i===0?br[2]:sl[2]);
    annulus(d,0,0,r-1,r,.50,.88,28,i===0?br[4]:sl[3]);
  }
  wheel(d,0,0,17,12);
}
function wedge(d,s) {
  const {startTurn:a,spanTurn:len,innerRadius:r,outerRadius:R}=s;
  const b=a+len,mat=pal[s.material]||st;
  annulus(d,0,0,r,R,a,b,6,mat[0]);
  annulus(d,0,0,r+1,R-1,a+.001,b-.001,6,mat[2]);
  annulus(d,0,0,r+3,r+5,a+.002,b-.002,5,mat[3]);
  annulus(d,0,0,R-4,R-2,a+.002,b-.002,5,mat[3]);
  const c=a+len/2;
  const [x,y]=polar((r+R)/2,c);
  d.oval(mat[1],x,y,6,6);plaque(d,x,y,s.emblem,pal[s.inlay]||br);
  peg(d,...polar(R-8,a+.01),mat);
}
function roundel(d,s) {
  const r=s.radius;
  d.oval(ld[0],0,0,r+2,r+2);
  for(let i=0;i<8;i++){
    annulus(d,0,0,4,r-2,i/8+.008,(i+1)/8-.008,5,
      (s.variant?[am,ru,cb,br]:[cb,te,am,br])[i%4][i%2?3:2]);
    d.line(iv[2],...polar(r-5,(i+.17)/8),...polar(r-3,(i+.52)/8));
  }
  annulus(d,0,0,r-1,r+1,0,1,40,br[2]);d.rows(-3,-4,FACE,bo);
}
function wallArms(d,crack) {
  ashlar(d,-9,-48,18,48,st,818,10,8);
  sill(d,-11,-47,22,ma);sill(d,-11,-4,22,st);
  d.poly(br[0],[-8,-39],[0,-41],[8,-39],[8,-25],[4,-17],[0,-14],[-6,-19],[-8,-24]);
  d.poly(br[3],[-7,-38],[0,-40],[7,-38],[6,-25],[0,-16],[-6,-23]);
  d.poly(cloth[1],[-5,-36],[0,-38],[5,-36],[5,-25],[0,-19],[-5,-25]);
  plaque(d,0,-32,'openCrown',au);plaque(d,0,-24,'splitBell',ma);
  if(crack){
    const pts=[[-2,-48],[0,-42],[-3,-38],[-1,-31],[2,-29],[-2,-23],[1,-17],[-1,-12],[1,-6],[0,-1]];
    d.path(st[0],pts);d.path(st[3],pts.slice(5).map(([x,y])=>[x+1,y]));
    d.path(st[0],[[2,-29],[4,-31],[5,-30],[10,-34]]);
  }
}

function duct(d,s,r=sl){
  const w=s.w||96,h=s.h||41,a=w/2;
  const n=max(2,round(w/36)),bay=w/n;
  for(let j=0;j<n;j++){
    const x=-a+bay*(j+.5);
    shaft(d,x-bay*.47,0,-h*.62,r);
    arch(d,x,-h*.61,bay*.43,h*.29,4,5,r);
  }
  sill(d,-a,-h,w,r);
}
function door(d,s,kind) {
  const w=s.w||44,h=s.h||70,a=w*.35,sy=-h*.53,r=kind==='sluiceDoor'?sl:st;
  if(kind==='spiralMouth'){
    lancet(d,0,0,w*.76,h*.91,r);
    for(let j=0;j<7;j++){
      const x=round(Math.sin(j*.60)*a*.32),yy=-j*4-2;
      d.bar(sl[j%3+1],x-a*.74,yy,a*1.48,3);
      d.line(ma[3],x-a*.74,yy,x+a*.64,yy-1);
    }
  } else{
    lancet(d,0,-1,a*2,h*.90,r);
    const top=-h*.86;
    for(let i=-a+2;i<a-1;i+=4) {
      const y=top+abs(i/a)**1.4*h*.30;
      d.bar(kind==='sluiceDoor'?ir[1]:wd[1],i,y,3,-y-1);
      d.line(kind==='sluiceDoor'?ir[2]:wd[2],i,y+1,i,-2);
    }
    d.line(ir[0],0,-h*.85,0,-2);
    for(const f of [-1,1])for(const y of [-h*.23,-h*.49]){
      d.bar(ir[2],f<0?-a+1:2,y,a-3,2);
      peg(d,f*a*.73,y);
    }
    d.oval(br[1],4,-h*.31,2,3);d.dot(br[4],3,-h*.31-2);
  }
  arch(d,0,sy,a,-sy*-1+h*.95,4,6,r);
  for(const f of [-1,1])shaft(d,f*(a+3),0,sy,r);
  if(kind==='curtainPortal'){
    for(const f of [-1,1]){
      const x=f*w*.45;
      ashlar(d,x-3,-h+11,7,h-11,sl,111+f,7,6);
      sill(d,x-6,-h+9,12,st);
    }
    sill(d,-w*.49,-h+5,w*.98,r);
  }
}
function silk(d,s) {
  const {x,y}=s.end;
  d.path(gh[2],[[0,0],[x*.27,y*.27+s.sag*.75],[x*.60,y*.6+s.sag],[x,y]]);
  d.line(gh[4],x*.27,y*.27+s.sag*.75,x*.41,y*.41+s.sag*.85);
}
function canopy(d,s){
  const a=s.w*.5;
  d.poly(st[0],[-a,-3],[-a+2,-15],[-a*.7,-18],[-a*.35,-31],[0,-s.h],
    [a*.36,-30],[a*.72,-17],[a-2,-15],[a,-3]);
  for(let i=-3;i<=3;i++){
    const x=i*a/3;
    d.poly(sl[2],[0,-s.h+3],[x,-12],[x+7,-10],[x+3,-8]);
    d.line(sl[3],0,-s.h+3,x,-12);
  }
  sill(d,-a,-12,s.w,ma);
  for(const x of s.pendants){
    d.poly(ma[1],[x-5,-8],[x+5,-8],[x+2,-3],[x+2,0],[x,4],[x-2,-2]);
    d.line(ma[4],x-3,-7,x,0);
  }
}
function drainFont(d,s) {
  const w=s.w||38,h=s.h||25,a=w/2;
  d.bar(ma[1],-4,-h*.55,8,h*.55);
  d.bar(ma[3],-3,-h*.55,2,h*.55);
  sill(d,-8,-4,16);
  d.poly(ma[1],[-a,-h+2],[a,-h+2],[a-4,-h+9],[3,-h*.35],[-3,-h*.35],[-a+3,-h+8]);
  d.poly(ma[2],[-a+1,-h+2],[1,-h+2],[-1,-h*.37],[-a+4,-h+8]);
  for(let i=-2;i<=2;i++)d.line(ma[3],i*a*.38,-h+3,i,-h*.45);
  d.oval(ma[4],0,-h+1,a,2);d.oval(wa[2],0,-h+1,a-2,1);
}
function tablets(d,s) {
  const {w,h}=s, cols=max(3,round(w/12)),rows=s.rows||max(1,floor(h/12));
  const bw=w/cols,bh=h/rows;
  ashlar(d,-w/2,-h,w,h,sl,idHash(s));
  for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
    const x=-w/2+i*bw+1,y=-h+j*bh+1;
    d.bar(ld[0],x,y,bw-2,bh-2);
    if(s.missing?.includes(j*cols+i))continue;
    d.bar(ld[2],x,y,bw-3,bh-3);d.line(ld[4],x,y,x+bw-5,y);
    for(let t=3;t<bh-3;t+=3){
      d.bar(ld[1],x+2,y+t,max(2,bw-6-(i+t)%3),1);
    }
  }
}
function baluster(d,x,y){
  d.rows(x-2,y,['23332','.231.','..3..','.232.','23332','.232.','..3..','.232.'],ma);
}
function balustrade(d,s){
  const w=s.w||56,a=w/2;
  for(let j=0,x=-a+4;x<a-2;x+=8,j++){
    if(s.broken?.includes(j))d.bar(st[1],x-2,-4,4,3);
    else baluster(d,x,-11);
  }
  for(let i=0;i<w;i+=8){
    if(!s.broken?.includes(i>>3))sill(d,-a+i,-14,min(9,w-i+1),st);
  }
  sill(d,-a,-3,w);
}
function choirCase(d,s){
  const w=s.w,h=s.h,a=w/2;
  ashlar(d,-a,-h+8,w,h-8,sl,idHash(s),10,5);
  for(let i=0;i<s.niches;i++){
    const span=(w-8)/s.niches;
    lancet(d,-a+4+(i+.5)*span,s.shelfY,span-3,h*.45,ma);
  }
  sill(d,-a-1,s.shelfY,w+2,ma);
  arch(d,0,-h+19,a-1,17,4,7,ma);
  for(const f of [-1,1])shaft(d,f*(a-2),0,-h+17,st);
  plaque(d,0,-h+13,'palm',br);
}

// Small carvings use actual pierced rows; the head and shaft modules above
// supply the larger silhouettes. Envelope = [width,height,pinFromTop].
const SMALL={
  carvedKneeler:[39,7,(d,s)=>{
    const y=s.lipY==null?-16:s.lipY-s.y;
    d.bar(wd[1],-16,y,32,4);d.bar(wd[4],-16,y,32,1);
    for(const x of [-12,11]){
      d.rows(x-2,y+3,['23332','.232.','..3..','.232.','23332'],wd);
      d.bar(wd[2],x-1,y+9,3,-y-9);
    }
  }],
  reedShaftFoot:[35,43,d=>{shaft(d,0,0,-35,sl,true);sill(d,-14,-5,28,st);}],
  taperTray:[37,15,d=>{
    d.oval(br[1],0,-4,17,4);d.oval(br[3],-1,-5,16,2);
    for(const [x,h] of [[-11,3],[-6,7],[-1,4],[4,5],[10,3]]){
      d.bar(wx[2],x,-5-h,3,h);d.bar(wx[4],x,-5-h,1,h-1);
      d.dot(ld[1],x+1,-6-h);
    }
  }],
  brokenEffigy:[44,20,d=>{
    d.poly(st[1],[-20,-2],[-16,-8],[-9,-7],[-3,-13],[4,-10],[11,-11],[16,-6],[13,-3],[21,-2],[17,0],[-17,0]);
    d.rows(2,-13,FACE,st);d.path(ma[3],[[-18,-4],[-14,-7],[-9,-6],[-3,-11]]);
    d.line(st[0],-4,-8,-1,-4);
  }],
  chainCorbel:[26,18,d=>{
    d.poly(st[1],[-12,-17],[12,-17],[11,-11],[6,-8],[3,-2],[0,0],[-6,-5],[-8,-10]);
    sill(d,-12,-17,24,ma);d.rows(-4,-11,FACE,st);peg(d,1,-2);
  }],
  ceilingWinch:[39,26,d=>{
    d.poly(ir[0],[-18,-24],[-9,-24],[-4,-9],[5,-10],[9,-23],[17,-24],[14,-11],[6,-2],[-7,-2],[-15,-13]);
    wheel(d,0,-12,10,12);peg(d,-13,-20);peg(d,13,-20);
  }],
  bellCradle:[42,17,d=>{
    d.bar(wd[1],-18,-8,36,7);sill(d,-19,-8,38,ir);
    for(const x of [-14,13]){d.line(ir[3],x,-8,x+2,-16);peg(d,x,-5);}
  }],
  crackedMerlon:[31,26,d=>{
    ashlar(d,-13,-17,26,17,st,831,9,6);
    ashlar(d,-12,-25,11,9,st,414,11,5);
    sill(d,-14,-22,14,st);
    d.path(st[0],[[5,-17],[3,-12],[6,-10],[4,-5],[7,-1]]);
  }],
  ironComb:[33,20,d=>{
    for(let x=-13;x<15;x+=4)d.poly(ir[2],[x,-3],[x+1,-17+(x&3)],[x+3,-3]);
    sill(d,-16,-5,32,ir);peg(d,-11,-4);peg(d,11,-4);
  }],
  weightCage:[26,33,d=>{
    d.poly(ir[1],[-10,-25],[0,-32],[10,-25],[10,-4],[7,0],[-7,0],[-10,-3]);
    ashlar(d,-7,-22,14,18,sl,15,9,4);grate(d,-10,-25,21,24,ir,5);
    peg(d,0,-29);
  }],
  plumbScale:[44,15,d=>{
    sill(d,-21,-10,42,br);
    for(let i=0;i<19;i++)d.bar(br[i%3?2:4],-18+i*2,-9,1,i%3?2:4);
    d.poly(ru[3],[-2,-13],[2,-13],[0,-9]);
  }],
  keelWeight:[34,28,d=>{
    d.poly(ir[0],[-4,-26],[4,-26],[4,-21],[14,-14],[12,-4],[0,0],[-12,-4],[-14,-14],[-4,-21]);
    d.poly(ir[2],[-12,-14],[-2,-22],[-2,-3],[-10,-6]);
    d.line(ir[4],-12,-14,-3,-21);peg(d,0,-14);
  }],
  wallIron:[31,11,d=>{
    d.bar(ir[0],-13,-5,26,5);d.bar(ir[3],-13,-5,26,1);
    for(const x of [-11,10]){d.bar(ir[2],x,-7,2,8);peg(d,x,-6);}
  }],
  dripMould:[29,11,d=>sill(d,-13,-10,26,ma)],
  openLedger:[24,12,d=>{
    d.poly(wd[0],[-11,-6],[-2,-9],[1,-7],[9,-9],[12,-3],[1,0],[-9,-1]);
    d.poly(bo[3],[-10,-7],[-3,-9],[0,-7],[0,-2],[-8,-3]);
    d.poly(bo[4],[0,-7],[8,-9],[10,-4],[1,-2]);
    for(let i=0;i<2;i++)d.line(bo[1],2,-5+i,7,-6+i);
  }],
  webRosette:[24,18,d=>{
    for(let i=0;i<8;i++){
      const t=i/8;
      d.poly(ma[2],[0,-3],polar(7,t),polar(5,t+.07));
      d.line(ma[4],...polar(5,t),...polar(2,t+.04));
    }
    peg(d,0,0,gh);
  }],
  waterSpout:[20,14,d=>{
    d.poly(st[1],[-9,-11],[-4,-12],[1,-8],[8,-8],[8,-2],[4,0],[-7,-2]);
    d.path(ma[3],[[-8,-10],[-3,-10],[1,-7],[7,-7]]);
    d.oval(sl[0],4,-3,3,2);d.line(wa[3],3,-1,5,-1);
  }],
  sunkenLectern:[32,23,(d,s)=>{
    const y=s.lipY!=null?s.lipY-s.y:-13;
    shaft(d,1,0,y+1,st);
    sill(d,-14,y,28,ma);d.path(mo[2],[[-12,y+1],[-9,y+3],[-6,y+2]]);
  }],
  escutcheonRebate:[33,55,d=>{
    d.bar(te[0],-11,-49,22,49);
    d.bar(st[0],-8,-48,16,48);d.bar(te[1],4,-44,3,42);
    sill(d,-14,-50,28,st);sill(d,-13,-2,26);
    d.line(st[3],-11,-44,-11,-4);
  }],
  sealedArms:[25,52,d=>wallArms(d,false)],
  splitArms:[25,52,d=>wallArms(d,true)]
};

function broad(d,s){
  const k=s.kind,w=s.w||50,h=s.h||48,a=w/2;
  switch(k){
    case 'ribVault':return vault(d,s);
    case 'leadedWindow':return windowCase(d,s);
    case 'processionalSaint':return effigy(d,s);
    case 'curtainPortal':case 'spiralMouth':case 'sluiceDoor':case 'trefoilDoor':
      return door(d,s,k);
    case 'emptyCathedra':case 'vacantSedile':return seat(d,w,h,k==='emptyCathedra');
    case 'blindBalcony':
      for(let x=-a+4;x<a-4;x+=11)arch(d,x+5,-3,4,4,2,3,st,false);
      sill(d,-a,-9,w,ma);return;
    case 'wornInlay':
      for(let i=0;i<8;i++) {
        const x=-a+i*w/8;
        d.poly(i%3?br[2]:ma[2],[x,0],[x+3,-2],[x+w/8,-2],[x+w/8-2,0]);
      }
      d.oval(br[2],0,-1,w*.28,2);d.oval(st[2],0,-1,w*.23,1);return;
    case 'piercedScreen':
      for(let j=0;j<2;j++) {
        const n=max(2,floor(w/10));
        for(let i=0;i<n;i++) {
          const x=-a+(i+.5)*w/n,sy=-j*h*.47-h*.28;
          d.bar(st[1],x-w/n*.45,sy,2,h*.28);
          arch(d,x,sy,w/n*.36,h*.17,2,3,st,false);
        }
        sill(d,-a,-j*h*.47-4,w,st);
      }return;
    case 'fixedHanger':{
      const len=s.y-s.topY;
      for(let y=-len;y<=-3;y+=5){
        d.rows(-2,y,['.23.','2..3','1..2','.21.','..2.'],ir);
      }
      if(s.bob)d.poly(br[3],[-3,-5],[3,-5],[0,1]);return;
    }
    case 'ironThorns':{
      const y=s.tipY-s.y;
      for(let x=-a;x<a;x+=8){
        d.poly(ir[0],[x,0],[x+4,y],[x+8,0]);
        d.poly(ir[3],[x+1,-1],[x+4,y+1],[x+4,-2]);
      }return;
    }
    case 'carvedSpandrel':case 'brokenSpandrel':{
      const g=d.at(0,0,s.facing||1),ht=s.h||29;
      g.poly(st[1],[-a,0],[-a,-ht],[a,-ht],[a-3,-ht+6],[4,-ht+9],[-3,-ht+12],[-a+8,-3]);
      g.path(st[3],[[-a+4,-2],[-a*.5,-ht*.53],[0,-ht*.71],[a-3,-ht+5]]);
      g.path(st[0],[[-a+8,-ht],[2,-ht+3],[-1,-ht+7],[3,-ht+9]]);
      sill(g,-a,-ht,w);return;
    }
    case 'workStageRopes':{
      const top=s.topY-s.y;
      for(const x of [-a+2,a-2]){
        d.line(wd[1],x,top,x,0);d.line(wd[3],x+1,top+1,x+1,-1);
        for(let y=top+1;y<0;y+=6)d.dot(wd[4],x,y);
      }sill(d,-a,-2,w,wd);return;
    }
    case 'stoneBalusters':return balustrade(d,s);
    case 'chainConduit':{
      d.poly(ir[0],[-a,-4],[a,-s.rise-5],[a,-s.rise+4],[-a,6]);
      for(let i=0;i<w;i+=5){
        const x=-a+i,y=-i*s.rise/w;
        d.rows(x,y-3,['.232.','2..32','.221.'],ir);
      }return;
    }
    case 'pinnedBarrel':{
      d.oval(wd[0],0,-h*.44,a,h*.43);
      for(let i=-3;i<=3;i++){
        const y=-h*.44+i*h*.095,rx=a*Math.sqrt(1-(i/4.6)**2);
        d.bar(wd[2],-rx,y,rx*2,3);d.bar(wd[3],-rx,y,rx*2,1);
        for(let x=-rx+3+(i&3);x<rx-3;x+=13)peg(d,x,y+1);
      }
      for(const x of [-a*.65,a*.65])d.bar(ir[2],x,-h*.75,3,h*.62);
      return;
    }
    case 'cogHousing':
      ashlar(d,-a,-12,w,12,sl,idHash(s));
      d.poly(sl[1],[-a,0],[-a+2,-h*.67],[-a*.5,-h*.86],[a*.24,-h],[a,-h*.57],[a,0]);
      wheel(d,0,-h*.47,min(w,h)*.38,14,.02);return;
    case 'annularBed':return drumBed(d,s);
    case 'armorialWedge':return wedge(d,s);
    case 'wheelLunette':return roundel(d,s);
    case 'heraldicPassage':case 'drainArcade':
      duct(d,s,k==='heraldicPassage'?st:sl);
      if(k==='heraldicPassage')plaque(d,-a+15,-h+12,'openCrown',br);
      return;
    case 'nameTablets':return tablets(d,s);
    case 'choirReliquary':return choirCase(d,s);
    case 'foldedShrouds':
      for(let i=0;i<s.count;i++){
        const x=-a+(i+.5)*w/s.count;
        d.oval(bo[1],x,-5,4,5);d.rows(x-3,-12,
          ['..32..','.2342.','232321','.0203.','.2322.','..21..'],bo);
        d.line(gh[3],x-2,-5,x+1,-2);d.dot(ld[1],x,-4);
      }return;
    case 'fontBowl':return drainFont(d,s);
    case 'stoneCoffer':
      ashlar(d,-a,-h+4,w,h-4,st,idHash(s),12,5);sill(d,-a-1,-h,w+2,ma);
      for(let x=-a+7;x<a-4;x+=10)lancet(d,x,-4,6,h-12,st);
      d.oval(ma[2],-3,-h-1,w*.29,3);
      d.rows(a*.37,-h-6,['.232.','23432','20031','.231.'],ma);return;
    case 'burialCanopy':return canopy(d,s);
    case 'abandonedSilk':return silk(d,s);
    default:throw new Error(`Unsurveyed masonry: ${k}`);
  }
}

// Distances in a panorama are compressed by simplifying the decoration,
// not by downsampling the room's foreground architecture.
function distant(d,s,w,h) {
  const base=pal[s.ramp]|| (s.ramp==='night'?bg:s.ramp==='timber'?wd:sl);
  const r=[base[0],base[1],base[2],base[2],base[3],base[4]];
  const type=s.cel, n=max(2,round(w/43)),bw=w/n;
  for(let j=-1;j<=n;j++){
    const x=bw*j,g=d.at(x,0),num=mod(j,n);
    switch(type){
      case 'silentPositif':{
        const count=5;
        for(let i=0;i<count;i++){
          const xx=i*bw/count,y=-h+7+abs(i-2)*5+(num&1)*6;
          g.bar(r[0],xx,y,bw/count-1,-y);
          g.bar(r[1],xx+1,y,3,-y);g.bar(r[3],xx+2,y,1,-y);
          g.line(r[2],xx,y,xx+bw/count-2,y);
          g.poly(r[0],[xx+1,y+16],[xx+4,y+14],[xx+5,y+18],[xx+1,y+19]);
        }break;
      }
      case 'deepWheelNiche':
        lancet(g,bw/2,-3,bw-7,h-7,r);
        wheel(g,bw/2,-h*.4,bw*.29,12);break;
      case 'knifeRoofBank':
        g.poly(r[0],[-3,-17],[bw*.31,-h+5],[bw*.68,-h+3],[bw+3,-18],[bw,0],[0,0]);
        g.poly(r[2],[-2,-18],[bw*.31,-h+5],[bw*.41,-h+5],[bw*.18,-18]);
        lancet(g,bw*.56,-4,5,14,r);break;
      case 'weightGallery':
        for(const xx of [4,bw*.52]){
          g.line(r[1],xx,-h,xx,-17);g.line(r[2],xx+2,-h,xx+2,-17);
          g.poly(r[0],[xx-3,-18],[xx,-23],[xx+5,-19],[xx+5,-7],[xx-3,-7]);
        }break;
      case 'recedingLoculi':
        for(let v=0;v<3;v++)for(let i=0;i<2;i++){
          const xx=bw*(i*.5+.22),y=-3-v*19;
          lancet(g,xx,y,bw*.35,14,r);g.bar(r[2],xx-4,y-3,8,2);
        }break;
      case 'canopiedStalls':
        seat(g.at(bw*.5,0),bw-6,h-4,false);break;
      case 'blindTriforium':
        ashlar(g,0,-h,bw,h,r,s.seed+num,13,6);
        for(let i=0;i<3;i++)lancet(g,bw*(i+.5)/3,-11,bw*.23,h*.64,r);
        sill(g,0,-9,bw,r);break;
      case 'endlessPiers':
        shaft(g,bw*.36,0,-h+8,r,true);
        arch(g,bw*.88,-h+22,bw*.49,23,4,5,r,false);break;
      case 'recedingApse':case 'slenderArcade':case 'openArcade':
      case 'buriedArchivolts':case 'floodedAmbulatory':{
        const rise=type==='buriedArchivolts'?18:29,sy=-h+rise+7;
        shaft(g,1,0,sy+2,r);arch(g,bw/2,sy,bw/2-2,rise,4,7,r,false);
        if(type==='recedingApse')lancet(g,bw/2,-9,13,28,r,am[2]);
        if(type==='floodedAmbulatory')g.bar(wa[2],4,-4,bw-5,1);
        break;
      }
      default:throw new Error(`Unknown ambulatory strip ${type}`);
    }
  }
}

function rose(d,s) {
  const w=s.w||60,h=s.h||60,r=min(w,h)*.46,cy=-h*.5;
  const colors=s.cel==='waterRose'?[te,gh,cb]:[am,cb,ru];
  d.oval(sl[0],0,cy,r,r);
  for(let i=0;i<12;i++){
    const t=i/12;
    annulus(d,0,cy,r*.27,r*.86,t+.006,t+.076,5,colors[i%3][2]);
    const [x,y]=polar(r*.58,t+.04,0,cy);
    d.oval(colors[i%3][3],x,y,2,3);
    d.line(sl[3],...polar(r*.2,t,0,cy),...polar(r*.93,t,0,cy));
  }
  annulus(d,0,cy,r*.90,r,0,1,48,st[2]);plaque(d,0,cy,'eye',br);
}
function distantBell(d,s){
  const a=s.w*.42,h=s.h;
  d.bar(ir[1],-2,-h,4,h*.39);
  d.poly(br[0],[-a,-8],[-a*.73,-16],[-a*.53,-h*.58],[-4,-h*.67],
    [5,-h*.67],[a*.56,-h*.56],[a*.7,-17],[a,-8],[a,-5],[-a,-5]);
  d.poly(br[2],[-a+2,-9],[-a*.58,-20],[-a*.43,-h*.55],[-2,-h*.60],[-3,-23],[0,-9]);
  d.line(br[3],-a,-9,a,-9);d.oval(ir[1],1,-4,3,3);
}

const designs=[],byId=new Map(),byKind=new Map(),byObject=new WeakMap();
function enter(s,kind,w,h,px,py,draw,priority=34,spanW=w) {
  w=max(1,ceil(w));h=max(1,ceil(h));px=round(px);py=round(py);
  const id=`masonry/${kind}/${s.id}`;
  const item={cel:id,span:spanW,kind,id:s.id};
  byId.set(s.id,item);byObject.set(s,item);
  if(!byKind.has(kind))byKind.set(kind,[]);
  byKind.get(kind).push(item);
  designs.push({id,w,h,pivot:{x:px,y:py},priority,paint:p=>draw(bench(p,px,py))});
}
const wildKinds=new Set(['ropeCoil','wetReeds','cartRim','stoneBench','gutterMouth']);
function survey(s,index) {
  const k=s.kind;
  if(wildKinds.has(k)) {
    const item={cel:wildProp(k,s.variant),id:s.id,span:s.w||32,kind:k};
    byId.set(s.id,item);byObject.set(s,item);
    if(!byKind.has(k))byKind.set(k,[]);
    byKind.get(k).push(item);return;
  }
  const sm=SMALL[k];
  let w=s.w||50,h=s.h||48,lower=5,px;
  if(sm){
    w=sm[0]+4;h=sm[1]+4;
    if(k==='carvedKneeler')h=max(h,abs(s.y-s.lipY)+4||22);
    if(k==='webRosette'){h=24;lower=12;}
    enter(s,k,w,h+lower,w/2,h,d=>sm[2](d,s),34+index,s.w||w);
    return;
  }
  switch(k) {
    case 'ribVault':h=s.y-s.apexY+12;break;
    case 'fixedHanger':h=s.y-s.topY+3;w=14;break;
    case 'leadedWindow':h+=10;lower=7;break;
    case 'annularBed':case 'wheelLunette':{
      const r=s.radius+4;w=r*2+1;h=r;lower=r+1;break;
    }
    case 'armorialWedge':{
      const pts=[];
      for(let j=0;j<=8;j++)for(const r of [s.innerRadius-2,s.outerRadius+2])
        pts.push(polar(r,s.startTurn+s.spanTurn*j/8));
      const L=floor(min(...pts.map(p=>p[0])))-2,T=floor(min(...pts.map(p=>p[1])))-2;
      const E=ceil(max(...pts.map(p=>p[0])))+3,B=ceil(max(...pts.map(p=>p[1])))+3;
      enter(s,k,E-L,B-T,-L,-T,d=>wedge(d,s),39);return;
    }
    case 'abandonedSilk':{
      const L=min(0,s.end.x)-2,T=min(0,s.end.y)-2;
      enter(s,k,abs(s.end.x)+5,abs(s.end.y)+s.sag+6,-L,-T,d=>silk(d,s),41);return;
    }
    case 'ironThorns':h=s.y-s.tipY+4;break;
    case 'workStageRopes':h=s.y-s.topY+4;break;
    case 'chainConduit':h=s.rise+6;lower=9;break;
    case 'stoneBalusters':h=18;break;
    case 'wornInlay':h=5;break;
    case 'foldedShrouds':h=16;break;
    case 'burialCanopy':lower=7;break;
    case 'processionalSaint':h+=6;break;
  }
  w+=18;px=w/2;
  enter(s,k,w,h+lower,px,h,d=>broad(d,s),30+index,s.w||w);
}

for(const [i,room] of [...KEEP_ROOMS,...DEEP_ROOMS].entries()){
  for(const s of room.props)survey(s,i);
}
for(const kind of ['sealedArms','splitArms']){
  survey({id:kind,kind},9);
}

const wildVista=new Set(['mourningMoon','peakKnife','roadMourner']);
for(const v of [...KEEP_VISTAS,...DEEP_VISTAS]){
  for(const s of v.layers){
    if(wildVista.has(s.cel)){
      const item={cel:wildProp(s.cel,0),id:s.id,span:s.period,kind:s.cel};
      byId.set(s.id,item);byObject.set(s,item);continue;
    }
    const h=s.cel==='endlessPiers'?175:s.cel==='deepWheelNiche'?101:
      s.cel==='knifeRoofBank'?44:s.cel==='silentPositif'?108:78;
    enter(s,s.cel,s.period,h,0,h,d=>distant(d,s,s.period,h),31,s.period);
  }
  for(const s of v.motifs){
    if(wildVista.has(s.cel)){
      const item={cel:wildProp(s.cel,0),id:s.id,span:s.w,kind:s.cel};
      byId.set(s.id,item);byObject.set(s,item);continue;
    }
    enter(s,s.cel,s.w,s.h,s.w/2,s.h,d=>{
      if(s.cel==='suspendedBell')distantBell(d,s);
      else if(s.cel==='silentChoirFrieze'){
        ashlar(d,-s.w/2,-s.h,s.w,s.h,sl,334);
        for(let i=-3;i<=3;i++){
          lancet(d,i*12,-4,9,29,st);d.rows(i*12-4,-22,FACE,bo);
        }
      }else rose(d,s);
    },34);
  }
}

const floors={stone:st,cryptBrick:sl,marble:ma,slate:sl,iron:ir,
  brass:br,timber:wd,cobble:st};
function bits(m) {
  if(m==null)return 14;
  if(typeof m==='number')return m&15;
  const flags=Array.isArray(m)?m:[m.n??m.north??m.top,m.e??m.east??m.right,
    m.s??m.south??m.bottom,m.w??m.west??m.left];
  return flags.slice(0,4).reduce((b,v,i)=>b|(Number(!!v)<<i),0);
}
export function stoneTile(material='stone',mask=14,variant=0){
  if(!Object.hasOwn(floors,material))throw new RangeError(`No pavement: ${material}`);
  return `masonry/tile/${material}/${bits(mask)}/${mod(variant|0,4)}`;
}
function paving(d,k,v){
  const r=floors[k],seed=hash32(1991,k,v);
  if(k==='timber'){
    d.bar(r[1],0,0,16,16);
    for(const y of [0,8]){
      d.bar(r[2],0,y,16,6);d.line(r[3],0,y,15,y);
      d.path(r[1],[[0,y+4],[4+v,y+4],[7+v,y+2],[10+v,y+3],[15,y+3]]);
    }
  }else if(k==='brass'||k==='iron'){
    d.bar(r[1],0,0,16,16);d.bar(r[2],1,1,14,13);
    d.line(r[3],1,1,14,1);d.line(r[0],1,14,14,14);
    peg(d,3,3,r);peg(d,12,12,r);
    d.path(r[1],[[5,10],[8,7],[8,6],[11,3]]);
  }else{
    const brick=k==='cryptBrick',cob=k==='cobble';
    ashlar(d,0,0,16,16,r,seed,cob?8:16,brick||cob?4:8,brick);
    if(k==='marble'){
      d.path(ma[3],[[0,11],[3,10],[6,11],[7+v,9],[12,9],[15,6]]);
      d.path(ma[1],[[4,1],[5,2],[8,2],[10,4]]);
      if(v===2)d.line(ma[4],12,9,15,7);
    }
    if(brick)d.path(te[2],[[1,15],[4,14],[8,15],[9,14]]);
  }
}
export function registerMasonry(loom){
  for(const {id,...spec} of designs)defineCel(loom,id,spec);
  for(const [k,r] of Object.entries(floors))for(let v=0;v<4;v++){
    const raw=`masonry/quarry/${k}/${v}`,pivot={x:0,y:0};
    defineCel(loom,raw,{w:16,h:16,pivot,priority:38,paint:p=>paving(bench(p,0,0),k,v)});
    for(let m=0;m<16;m++){
      defineCel(loom,stoneTile(k,m,v),{
        w:16,h:16,pivot,priority:m>=14?38:88,parts:[{cel:raw,x:0,y:0}],
        paint(p){
          if(!(m&1)){
            p.rect(0,0,16,2,r[3]);p.rect(1,0,5,1,r[4]);
            p.rect(7+v,0,2,1,r[2]);p.rect(0,2,16,1,r[1]);
          }
          if(!(m&2))p.rect(15,1,1,15,r[0]);
          if(!(m&4))p.rect(0,14,16,2,r[0]);
          if(!(m&8))p.rect(0,1,1,14,r[2]);
        }
      });
    }
  }
}
export function architectureParts(motif,span){
  const obj=motif&&typeof motif==='object'?motif:null;
  const key=obj?.id??motif,kind=obj?.kind??obj?.cel??key;
  let q=(obj&&byObject.get(obj))||byId.get(key);
  if(!q&&typeof span==='string')q=byId.get(span);
  if(!q){
    const fam=byKind.get(kind);
    if(fam?.length){
      const width=Number(span??obj?.w);
      q=Number.isFinite(width)?fam.reduce((a,b)=>abs(b.span-width)<abs(a.span-width)?b:a):fam[0];
    }else if(wildVista.has(kind)){
      q={cel:wildProp(kind,obj?.variant??0)};
    }else throw new RangeError(`No architectural stamp for ${kind}`);
  }
  return [{cel:q.cel,x:0,y:0}];
}