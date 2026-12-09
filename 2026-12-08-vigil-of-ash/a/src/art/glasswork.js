import { hash32 } from '../core/math.js';
import { KEEP_ROOMS } from '../data/keep.js';
import { defineCel } from './loom.js';

/*
 * Cartoons of the three firings. Build at the actual dimensions of each
 * window; making the smallest lancet by shrinking the royal one destroys
 * both the face and its fine leading.
 *
 * windowPattern(id) returns the individual physical panes. Coordinates x,y
 * are each piece's pin relative to the window's bottom centre. Pixel runs
 * in `runs` are [row,start,length] triples in the full window's top-left
 * coordinate system. Apart from the transparent outer cut, every pixel
 * belongs to EXACTLY one pane, including the solder along the came.
 *
 * id may be a survey prop, its placement ID, or a pattern name (the master
 * cartoon). The placement ID picks its surveyed width and height. In the
 * royal hall use 'investiture-glass' for the window AND for the fragments.
 *
 * windowStamps(id, brokenMask) returns stamps about that same bottom pin.
 * null/false = whole; true/'all' = completely out. Partial masks may be a
 * Set of indices or pane IDs, BigInt bitset, low-32 numeric bitset, a
 * Uint32Array of bit words, or an array of booleans indexed by pane.
 * Render the returned stamps into a reflected layer too: no second window
 * or unrelated reflection survives the shatter.
 *
 * glassFragments(id,{x,y,impulse,brokenMask,radius}) takes a WINDOW-LOCAL
 * impact point (default: the sitter's breast). radius optionally confines
 * a small hit. Add the placement position to each fragment at emission.
 * Use the returned `index` to mark what actually broke. Turning off debris
 * for a reduced-effects setting must not change the broken mask.
 */

const root='glass/';
const {round,floor,ceil,min,max,abs,sqrt}=Math;
const W=96,H=144;
const dims={
  'the-levy':[40,96],
  'first-firing':[46,106],
  investiture:[91,134]
};
const ramps=['cobalt','ruby','amethyst','teal','gold','ivory','ghost','ember',
  'burgundy','brass','slate','furnace','moon','lead','iron'];
const [BLUE,RED,PLUM,GREEN,GOLD,WHITE,GHOST,EMBER,WINE,BRASS,SLATE,FIRE,MOON,LEAD,IRON]=ramps.map((_,i)=>i);
const inks=ramps.flatMap(name=>Array.from({length:6},(_,i)=>`${name}:${i}`));
const color=(r,v)=>r*6+max(0,min(5,v));
const seedOf=(n,k)=>hash32(0x7f17,n,k);
const art=new Map(),names=new Map(),windows=[];

function identify(pattern,w,h){
  const key=`${pattern}/${w}x${h}`;
  let b=art.get(key);
  if(!b){
    b={key,pattern,w,h,px:w>>1,py:h,seed:hash32(pattern,w,h),built:false};
    b.cel=root+key+'/whole';
    art.set(key,b);windows.push(b);
  }
  return b;
}
for(const [pattern,[w,h]] of Object.entries(dims)){
  names.set(pattern,identify(pattern,w,h));
}
for(const room of KEEP_ROOMS)for(const p of room.props){
  if(p.kind==='leadedWindow')names.set(p.id,identify(p.pattern,p.w,p.h));
}
function locate(id){
  if(typeof id==='object'&&id){
    const b=names.get(id.id)||art.get(`${id.pattern}/${id.w}x${id.h}`);
    if(b)return b;
    id=id.pattern;
  }
  const b=names.get(id)||art.get(id);
  if(!b)throw new RangeError(`No glass cartoon "${id}"`);
  return b;
}

// A cartoon is drawn in a 96-by-144 workshop grid, with an origin at
// its upper left. Each cut has its own identity even beside glass of the
// same colour. Overpainting at this stage is paper collage: the hidden
// bits will be removed, not left as extra flying panes behind the window.
function cartoon(b,field){
  const {w,h}=b,sx=w/W,sy=h/H;
  const cuts=[null];
  const cut=(r,tone=2,role='quarry',lead=1)=>{
    cuts.push({r,tone,role,lead});return cuts.length-1;
  };

  function polygon(id,pts){
    // Pixel centres and half-open edge rules agree on a shared edge.
    let low=h,high=0;
    for(const [,y] of pts){
      low=min(low,ceil(y*sy-.5));high=max(high,ceil(y*sy-.5));
    }
    const xs=[];
    for(let y=max(0,low);y<min(h,high);y++){
      xs.length=0;
      const scan=(y+.5)/sy;
      for(let j=0,k=pts.length-1;j<pts.length;k=j++){
        const [ax,ay]=pts[k],[bx,by]=pts[j];
        if((ay<=scan)===(by<=scan))continue;
        xs.push((ax+(scan-ay)*(bx-ax)/(by-ay))*sx);
      }
      xs.sort((a,b)=>a-b);
      for(let i=1;i<xs.length;i+=2){
        const l=max(0,min(w,ceil(xs[i-1]-.5))),r=max(0,min(w,ceil(xs[i]-.5)));
        if(r>l)field.fill(id,y*w+l,y*w+r);
      }
    }
  }
  function pane(r,t,role,pts,l=1){polygon(cut(r,t,role,l),pts);}
  function rect(r,t,role,x,y,ww,hh,l=1){
    pane(r,t,role,[[x,y],[x+ww,y],[x+ww,y+hh],[x,y+hh]],l);
  }
  function disc(r,t,role,cx,cy,rx,ry,l=1){
    const pts=[];
    for(let i=0;i<28;i++){
      const a=i*Math.PI/14;
      pts.push([cx+rx*Math.cos(a),cy+ry*Math.sin(a)]);
    }
    pane(r,t,role,pts,l);
  }
  function kite(r,t,role,x,y,rx,ry,l=1){
    pane(r,t,role,[[x,y-ry],[x+rx,y],[x,y+ry],[x-rx,y]],l);
  }

  // A tessellated sky of broad quarries. Each row's tips meet the
  // neighbouring row on the same grid; no stochastic "cracked glass".
  rect(BLUE,2,'deep field',0,0,W,H);
  const royal=b.pattern==='investiture';
  const fieldColors=royal?[PLUM,BLUE,WINE,PLUM]:[BLUE,GREEN,PLUM,BLUE];
  for(let j=-1;j<11;j++)for(let i=-1;i<5;i++){
    const x=i*28+((j&1)?14:0),y=j*15;
    kite(fieldColors[(i+j+12)%4],(i+j+12)%4===0?3:2,'quarry',x,y,14,15);
  }

  // A hand is in two or three pieces, not a five-pronged line icon.
  // Local coordinates allow the two hands on a pyre to have opposing palms.
  function hand(x,y,side,scale,light=WHITE){
    const tf=pts=>pts.map(([a,b])=>[x+a*side*scale,y+b*scale]);
    pane(light,3,'palm',tf([[-5,1],[-5,-4],[-2,-8],[-1,-7],[-2,-3],
      [1,-4],[3,-9],[5,-10],[4,-5],[8,-8],[9,-7],[6,-2],[2,2],[-2,3]]),0);
    pane(light,2,'wrist',tf([[-7,2],[-4,-1],[0,2],[-3,6],[-6,6]]),0);
  }
  function head(x,y,scale,side,mask=WHITE,hood=PLUM) {
    const tf=pts=>pts.map(([a,b])=>[x+scale*side*a,y+scale*b]);
    pane(hood,3,'coif',tf([[-11,5],[-10,-7],[-6,-14],[0,-17],[6,-14],
      [10,-9],[9,-3],[6,4],[1,11],[-5,14],[-10,11]]));
    pane(mask,3,'mask',tf([[-4,-10],[1,-12],[6,-9],[7,-5],[9,-1],[6,0],
      [6,4],[3,8],[0,8],[-4,5],[-6,-1]]),0);
    pane(mask,4,'brow',tf([[-3,-9],[1,-10],[5,-8],[5,-6],[1,-7],[-3,-5]]),0);
    pane(LEAD,1,'eye',tf([[0,-4],[5,-5],[5,-3],[1,-2]]),0);
    pane(mask,2,'cheek',tf([[1,0],[4,-1],[4,2],[0,5],[-2,3]]),0);
    pane(WINE,1,'mouth',tf([[2,4],[6,3],[5,5],[2,6]]),0);
    pane(hood,2,'veil',tf([[-10,4],[-7,-2],[-4,5],[1,9],[-1,16],[-7,20],[-9,15]]));
  }
  function roundLight(x,y,r,colors){
    disc(BRASS,3,'rose rim',x,y,r+2,r+2);
    disc(BLUE,1,'rose well',x,y,r,r);
    for(let j=0;j<6;j++){
      const a=(j/6-.25)*Math.PI*2,c=Math.cos(a),s=Math.sin(a);
      const p=(u,v)=>[x+c*u-s*v,y+s*u+c*v];
      pane(colors[j%colors.length],j%3?3:4,'rose petal',
        [p(1,0),p(r*.46,-r*.28),p(r*.84,-r*.16),p(r*.91,0),
          p(r*.8,r*.19),p(r*.45,r*.27)],0);
    }
    disc(GOLD,4,'rose boss',x,y,r*.21,r*.21,0);
  }

  if(b.pattern==='the-levy'){
    // A collector weighing the last silver obol. The chain of the scale
    // splits the pale field of the little dish, not the collector's face.
    disc(GOLD,3,'nimbus',38,57,19,20);
    disc(GREEN,2,'aureole',38,57,16,17);
    pane(WINE,2,'left train',[[22,75],[37,68],[46,73],[49,91],[56,118],
      [68,132],[63,137],[20,135],[11,132],[19,110]]);
    pane(RED,3,'lit mantle',[[22,73],[38,67],[48,72],[46,79],[35,83],
      [27,97],[21,119],[14,129],[17,103]]);
    pane(PLUM,3,'skirt',[[35,85],[44,81],[49,97],[54,121],[62,134],
      [41,133],[34,123],[32,105]]);
    pane(BLUE,2,'turned fold',[[33,93],[35,105],[33,121],[38,134],
      [23,134],[26,119]]);
    pane(GOLD,3,'orfrey',[[41,79],[45,78],[43,89],[46,103],[45,112],
      [50,130],[46,132],[41,115],[42,103],[39,91]]);
    head(38,61,.91,1,WHITE,WINE);
    pane(RED,2,'collecting sleeve',[[27,77],[34,76],[41,88],[50,87],
      [53,92],[42,99],[34,97],[28,89]]);
    pane(GOLD,4,'cuff',[[47,86],[52,84],[56,90],[51,94]]);
    hand(56,87,1,.8);
    pane(BRASS,4,'balance beam',[[54,81],[75,78],[76,80],[54,83]],0);
    pane(GOLD,3,'left suspension',[[62,82],[63,82],[59,100],[58,100]],0);
    pane(GOLD,3,'right suspension',[[73,80],[74,80],[79,99],[78,99]],0);
    pane(GOLD,3,'scale dish',[[56,99],[80,97],[76,103],[69,107],[62,105]]);
    disc(MOON,4,'obol',68,94,4,5,0);
    roundLight(48,29,9,[RED,MOON,PLUM]);
  }else if(b.pattern==='first-firing'){
    // A brick kiln seen from the side, with its glowing lancet mouth.
    // The fire is reserved yellow glass next to copper-red flashed glass.
    pane(SLATE,3,'kiln stack',[[46,123],[44,81],[49,76],[51,57],[57,52],
      [59,40],[67,38],[67,54],[72,57],[74,75],[81,83],[85,123]]);
    pane(PLUM,3,'stack shade',[[65,45],[67,42],[67,55],[72,58],[74,76],
      [67,74],[63,63]]);
    for(let i=0;i<4;i++)rect(BRASS,i%2?2:3,'kiln band',50+i*.4,60+i*5,20,2,0);
    pane(RED,2,'fire arch',[[42,121],[42,89],[48,81],[59,71],[71,79],[80,90],[81,120]]);
    pane(FIRE,3,'kiln mouth',[[48,117],[48,90],[53,83],[60,77],[69,84],[75,91],[75,117]]);
    pane(EMBER,4,'flame',[[51,114],[50,97],[55,101],[54,91],[61,83],[61,96],
      [66,92],[66,99],[71,93],[70,105],[67,113],[60,116]],0);
    pane(GOLD,5,'flame heart',[[55,110],[57,101],[60,105],[63,97],[64,104],
      [67,102],[65,112],[60,114]],0);
    for(let j=0;j<3;j++)rect(BRASS,2+j%2,'fire grate',46,116+j*3,33,2,0);
    pane(GREEN,2,'blower gown',[[19,82],[30,77],[39,84],[39,97],[34,108],
      [41,133],[35,137],[13,133],[18,115],[13,99]]);
    pane(BLUE,3,'blower fold',[[24,93],[31,99],[31,111],[36,133],
      [23,132],[25,116],[21,104]]);
    head(25,74,.72,1,WHITE,GREEN);
    pane(WINE,3,'bellows leather',[[28,94],[34,90],[46,101],[50,102],
      [47,107],[41,107],[29,101]]);
    pane(GOLD,3,'bellows ribs',[[29,93],[33,91],[45,103],[42,103]],0);
    pane(BRASS,3,'bellows nozzle',[[44,103],[57,106],[58,108],[44,106]],0);
    hand(32,94,1,.64);
    roundLight(47,29,10,[EMBER,RED,MOON]);
  }else{
    // Investiture: the seated child flanked by the two witnesses. The
    // empty interval between the ribs is the shape of an open kiln door.
    disc(BRASS,3,'great halo',48,60,30,31);
    disc(PLUM,2,'great halo bed',48,60,27.5,28.5);
    for(let j=0;j<14;j++){
      const a=j*Math.PI/7,c=Math.cos(a),s=Math.sin(a);
      pane(j%2?GOLD:MOON,3,'ray',[[48+26*c-s,60+27*s+c],[48+27*c+s,60+28*s-c],
        [48+20*c+s,60+20*s-c],[48+19*c-s,60+19*s+c]],0);
    }
    pane(WINE,2,'throne back',[[17,130],[16,84],[21,76],[26,78],[27,53],
      [35,57],[48,47],[61,57],[69,53],[69,78],[76,74],[81,83],[80,131]]);
    for(const x of [21,74]){
      pane(BRASS,3,'pinnacle',[[x-3,121],[x-3,78],[x,65],[x+4,78],[x+3,121]]);
      kite(GOLD,4,'pinnacle lamp',x,80,2,4,0);
    }
    pane(PLUM,3,'coronation mantle',[[36,67],[48,64],[60,66],[68,74],
      [69,94],[65,101],[73,120],[80,134],[67,136],[59,133],[47,138],
      [38,134],[26,137],[16,132],[27,117],[32,99],[27,89],[28,76]]);
    pane(BLUE,3,'left velvet',[[29,79],[38,70],[41,77],[36,90],[37,101],
      [32,115],[25,130],[19,132],[28,113],[32,100]]);
    pane(RED,3,'right velvet',[[57,69],[66,74],[68,90],[61,87],[58,97],
      [52,96],[55,85]]);
    for(const [x,y,tip,base,k] of [[36,98,23,132,BLUE],[43,96,35,134,RED],
      [53,97,58,134,PLUM],[59,100,69,132,WINE]]){
      pane(k,3,'skirt gusset',[[x,y],[x+4,y+4],[tip+4,base-4],[tip,base],
        [tip-2,base-2],[x-2,y+12]]);
    }
    pane(GOLD,3,'great collar',[[29,72],[38,69],[47,76],[56,70],[65,72],
      [58,80],[51,81],[48,87],[43,81],[36,79]]);
    for(const [x,y] of [[36,74],[41,77],[54,77],[60,74]]){
      kite(x<48?BLUE:RED,4,'collar light',x,y,2.7,3,0);
    }
    pane(BRASS,4,'kiln bezel',[[40,99],[39,91],[42,85],[48,81],[54,85],
      [57,92],[55,100],[48,104]]);
    pane(RED,3,'kiln pane',[[43,98],[42,91],[48,85],[53,91],[52,98],[48,101]]);
    kite(EMBER,5,'cinder',48,94,2.5,5,0);
    head(48,61,.91,1,WHITE,PLUM);
    pane(BRASS,4,'threefold crown',[[34,51],[29,35],[39,43],[38,28],
      [46,39],[49,24],[54,39],[62,30],[60,44],[69,36],[62,52],
      [54,50],[47,52],[40,49]]);
    for(const [x,y,r] of [[36,44,BLUE],[42,39,RED],[49,35,PLUM],[57,41,GREEN],[62,45,RED]]){
      kite(r,4,'crown eye',x,y,2,4,0);
    }
    for(const side of [-1,1]){
      const x=48+side*20;
      pane(side<0?BLUE:RED,3,'processional cuff',[[x-6,100],[x-4,87],
        [x,85],[x+4,87],[x+6,98],[x+1,105]]);
      hand(x,85,side,.85);
      head(48+side*35,101,.55,-side,GHOST,side<0?BLUE:WINE);
      pane(side<0?GREEN:PLUM,2,'witness vestment',[[x+side*13,105],
        [x+side*20,103],[x+side*25,128],[x+side*9,130],[x+side*8,117]]);
    }
    rect(BRASS,3,'footboard',16,133,65,4);
    for(let j=0;j<6;j++)kite(j%2?RED:BLUE,3,'footboard jewel',22+j*10,135,3,1.8,0);
  }

  // A jewelled lower inscription in lieu of text too small to read.
  rect(BRASS,2,'lower bar',0,138,96,6,0);
  rect(GOLD,4,'lower bead',0,138,96,1.8,0);
  for(let x=8;x<95;x+=10)kite(x%3?BLUE:RED,3,'predella',x,142,4,2,0);

  return {cuts,cut};
}

// Remove everything outside the lancet. The extrados of the narrow rim
// agrees with masonry's two-centred arch, including on a royal-size window.
function trim(b,field,cut){
  const {w,h}=b,r=w/2,rise=min(w*.82,h*.38);
  const lead=cut(LEAD,1,'outer lead',0);
  const borders=[];
  for(let side=0;side<2;side++){
    const pieces=[];
    for(let j=0;j<12;j++){
      pieces.push(cut([GOLD,RED,PLUM,BLUE][(j+side)%4],3,'corded selvage',0));
    }
    borders.push(pieces);
  }
  for(let y=0;y<h;y++){
    const v=(rise-(y+.5))/rise;
    const radius=v>0?r*(2*sqrt(max(0,1-.75*v*v))-1):r;
    for(let x=0;x<w;x++){
      const i=y*w+x,a=x+.5-r,edge=radius-abs(a);
      if(edge<=0){field[i]=0;continue;}
      if(edge<.83||y===h-1){field[i]=lead;continue;}
      if(edge<max(1.65,w*.042)){
        field[i]=borders[a>0?1:0][min(11,floor(y*12/h))];
      }
    }
  }
}

function build(b){
  if(b.built)return b;
  const {w,h}=b,N=w*h;
  const field=new Uint16Array(N);
  const {cuts,cut}=cartoon(b,field);
  trim(b,field,cut);

  // Label connected components after all overlaps. A long blue quarry
  // divided in two by a sleeve becomes two separate pieces, never one
  // large shard consisting of two floating islands.
  const tags=new Int32Array(N);
  tags.fill(-1);
  const stack=new Int32Array(N),panes=[];
  const add=(i,label,tag,top)=>{
    if(tags[i]<0&&field[i]===label){tags[i]=tag;stack[top++]=i;}
    return top;
  };
  for(let i=0;i<N;i++){
    const label=field[i];
    if(!label||tags[i]>=0)continue;
    const index=panes.length,mat=cuts[label];
    let left=w,right=0,up=h,down=0,sumX=0,sumY=0,area=0;
    let top=1;
    stack[0]=i;tags[i]=index;
    while(top){
      const j=stack[--top],x=j%w,y=floor(j/w);
      left=min(left,x);right=max(right,x);up=min(up,y);down=max(down,y);
      sumX+=x;sumY+=y;area++;
      if(x>0)top=add(j-1,label,index,top);
      if(x+1<w)top=add(j+1,label,index,top);
      if(y>0)top=add(j-w,label,index,top);
      if(y+1<h)top=add(j+w,label,index,top);
    }
    const cx=round(sumX/area),cy=round(sumY/area);
    const id=`${b.key}#${index}`;
    panes.push({
      id,index,cel:`${root}${b.key}/pane/${index}`,area,role:mat.role,
      ramp:ramps[mat.r],material:'glass',label,
      left,top:up,w:right-left+1,h:down-up+1,cx,cy,
      x:cx-b.px,y:cy-b.py,runs:[],contacts:new Set()
    });
  }

  // Construct the palette image once. A lead edge belongs to the pane on
  // its shadow side. Do NOT outline both neighbours: a double black line
  // is enough to obliterate the smaller faces in the village lancets.
  const pixels=new Uint8Array(N);
  const salt=Array.from({length:cuts.length},(_,i)=>seedOf(b.seed,i));
  for(let y=0;y<h;y++){
    let old=-1,first=0;
    for(let x=0;x<=w;x++){
      const i=y*w+x,tag=x<w?tags[i]:-1;
      if(tag!==old){
        if(old>=0)panes[old].runs.push(y,first,x-first);
        first=x;old=tag;
      }
      if(tag<0)continue;
      const p=panes[tag],mat=cuts[p.label],n=salt[p.label];
      const left=x?tags[i-1]:-1,above=y?tags[i-w]:-1;
      if(left!==tag&&left>=0){p.contacts.add(left);panes[left].contacts.add(tag);}
      if(above!==tag&&above>=0){p.contacts.add(above);panes[above].contacts.add(tag);}
      const dx=x-p.left,dy=y-p.top;
      const edgeL=left!==tag,edgeT=above!==tag;
      const major=p.area>=max(7,w*.14)&&p.w>=3&&p.h>=3;
      let v=mat.tone;
      // Broad pale folds along the draw direction of the blown sheet;
      // tiny bubbles are highlights in the glass, not transparent noise.
      const fold=mod(3*dx+dy+((n>>>5)&31),33);
      if(p.area>12){
        if(fold<6)v++;
        else if(fold>24&&dx>p.w*.43)v--;
        if(dy>p.h*.81&&p.h>7)v--;
      }
      let col=color(mat.r,v);
      if(major&&mat.lead&&(edgeL||edgeT)){
        const fine=p.w<6||p.h<6;
        if(!fine||edgeL)col=color(LEAD,edgeT&&!edgeL?2:1);
        if(edgeT&&edgeL&&p.area>45)col=color(IRON,3);
      }else if(major&&dx+dy>1&&(x*23+y*29+(n&255))%149===0){
        col=color(mat.r,min(5,mat.tone+2));
      }
      pixels[i]=col;
    }
  }
  b.tags=tags;b.pixels=pixels;
  b.panes=Object.freeze(panes.map(p=>{
    const {contacts,...q}=p;
    q.runs=Uint16Array.from(q.runs);
    q.neighbours=Object.freeze([...contacts].sort((a,b)=>a-b));
    return Object.freeze(q);
  }));
  b.built=true;
  return b;
}
function mod(x,n){return (x%n+n)%n;}

// Paint contiguous runs directly. Never read the destination canvas or
// threshold an antialiased copy to obtain glass splinters.
function paintRuns(pen,b,pane,ox,oy){
  const runs=pane.runs,pixels=b.pixels;
  for(let i=0;i<runs.length;i+=3){
    const y=runs[i],start=runs[i+1],end=start+runs[i+2],off=y*b.w;
    let a=start,ink=pixels[off+a];
    for(let x=start+1;x<=end;x++){
      if(x===end||pixels[off+x]!==ink){
        pen.rect(a+ox,y+oy,x-a,1,inks[ink]);
        a=x;ink=pixels[off+x];
      }
    }
  }
}

export function registerGlass(loom){
  for(const win of windows){
    const b=build(win);
    defineCel(loom,b.cel,{
      w:b.w,h:b.h,pivot:{x:b.px,y:b.py},priority:b.pattern==='investiture'?46:30,
      sockets:{centre:{x:b.px,y:round(b.h*.53)},breast:{x:b.px,y:round(b.h*.62)}},
      paint(p){for(const q of b.panes)paintRuns(p,b,q,0,0);}
    });
    for(const q of b.panes){
      defineCel(loom,q.cel,{
        w:q.w,h:q.h,pivot:{x:q.cx-q.left,y:q.cy-q.top},priority:96,
        paint(p){paintRuns(p,b,q,-q.left,-q.top);}
      });
    }
  }
}

export function windowPattern(id){
  return build(locate(id)).panes;
}
function missing(mask,p){
  if(!mask)return false;
  if(mask===true||mask==='all')return true;
  const i=p.index;
  if(mask instanceof Set)return mask.has(i)||mask.has(p.id);
  if(typeof mask==='number')return i<32&&!!((mask>>>i)&1);
  if(typeof mask==='bigint')return !!((mask>>BigInt(i))&1n);
  if(mask instanceof Uint32Array)return !!((mask[i>>>5]>>>(i&31))&1);
  if(Array.isArray(mask)||mask instanceof Uint8Array)return !!mask[i];
  return !!(mask[p.id]||mask[i]);
}

export function windowStamps(id,brokenMask=null){
  const b=locate(id);
  if(!brokenMask)return [{cel:b.cel,x:0,y:0}];
  if(brokenMask===true||brokenMask==='all')return [];
  const panes=build(b).panes,result=[];
  for(const p of panes){
    if(!missing(brokenMask,p)){
      result.push({cel:p.cel,x:p.x,y:p.y,index:p.index});
    }
  }
  return result.length===panes.length?[{cel:b.cel,x:0,y:0}]:result;
}

export function glassFragments(id,impact={}){
  const b=build(locate(id));
  const x=Number.isFinite(impact.x)?impact.x:0;
  const y=Number.isFinite(impact.y)?impact.y:-b.h*.42;
  const force=Number.isFinite(impact.impulse)?max(0,min(9,impact.impulse)):2.7;
  const radius=Number.isFinite(impact.radius)?max(0,impact.radius):Infinity;
  const out=[];
  for(const p of b.panes){
    if(missing(impact.brokenMask,p))continue;
    const dx=p.x-x,dy=p.y-y,dist=Math.hypot(dx,dy);
    if(dist>radius)continue;
    const n=seedOf(b.seed,p.index),unit=dist||1;
    const weight=min(1,p.area/110);
    const speed=force*(.50+((n&127)/127)*.49)*(1-.25*weight);
    const drift=((n>>>8&31)-15.5)/39;
    const side=dx===0?(n&1?1:-1):Math.sign(dx);
    out.push({
      id:p.id,index:p.index,cel:p.cel,x:p.x,y:p.y,
      material:'glass',ramp:p.ramp,area:p.area,role:p.role,
      vx:dx/unit*speed+drift+.17*side,
      vy:dy/unit*speed*.72-.75-(n>>>14&15)*.056,
      turn:0,spin:side*(.012+(n>>>19&31)*.0014)*(1-.43*weight),
      gravity:.102+.069*weight+(n>>>24&7)*.0025,
      bounce:.22+(n>>>20&7)*.015,life:54+(n>>>23&31)+round(weight*12),
      delay:min(7,floor(dist/14)),layer:'front'
    });
  }
  return out;
}