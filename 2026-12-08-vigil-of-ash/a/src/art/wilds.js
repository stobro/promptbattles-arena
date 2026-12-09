import { hash32, makeRng } from '../core/math.js';
import { ROAD_ROOMS, ROAD_VISTAS } from '../data/road.js';
import { defineCel } from './loom.js';

/*
 * The west road, painted in native pixels. Nothing in this file reads the
 * simulation RNG. A stamp is the same painting before and after a camera cut.
 *
 * wildProp(kind, numericVariant) addresses a reusable drawing. For an authored
 * placement use wildProp(prop.kind, prop.id); this also picks up such things as
 * the height of a particular stump. For a panorama use wildProp(layer.cel,
 * layer.id). This is important: the three banks of firs are different widths,
 * species mixes and values, not three copies of the darkest bank.
 *
 * Panorama strips register at LEFT / BOTTOM. The disc registers at its centre.
 * Other motifs and scenery register at bottom centre, except explicitly
 * top-mounted ivy, branch-mounted cages and lip-mounted water outlets.
 * Tiles register at top left. Never scale a terrain tile to fit a slope;
 * clip a run of tiles to the actual ground contour.
 */

const ROOT = 'wild/';
const ramp = name => Array.from({length:6}, (_,i) => `${name}:${i}`);
const ink = ramp('ink'), night = ramp('night'), snow = ramp('mist');
const hill = ramp('mountain'), moon = ramp('moon'), pine = ramp('pine');
const moss = ramp('moss'), wood = ramp('timber'), hide = ramp('leather');
const slate = ramp('slate'), stone = ramp('stone'), marble = ramp('marble');
const iron = ramp('iron'), tin = ramp('silver'), gold = ramp('brass');
const wine = ramp('burgundy'), coal = ramp('ember'), wax = ramp('wax');
const water = ramp('water'), teal = ramp('teal'), bone = ramp('bone');
const violet = ramp('amethyst'), blue = ramp('cobalt');
const floor = Math.floor, round = Math.round, ceil = Math.ceil;
const mod = (x,n) => ((x%n)+n)%n;
const P = (x,y) => ({x,y});

/* A little printmaker's bench. Mirroring never re-rasterizes a completed
 * canvas. Lines address pixel centres; filled polygons address pixel edges. */
function bench(p, ox=0, oy=0, facing=1) {
  const X = x => ox + x*facing;
  const Y = y => oy + y;
  return {
    at(x,y,face=1) { return bench(p,X(x),Y(y),face*facing); },
    dot(k,x,y) { p.pixel(X(x),Y(y),k); },
    bar(k,x,y,w,h) { p.rect(facing<0?X(x+w-1):X(x),Y(y),w,h,k); },
    line(k,x,y,a,b) { p.line(X(x),Y(y),X(a),Y(b),k); },
    path(k,...pts) {
      for(let i=1;i<pts.length;i++) {
        const [x,y]=pts[i-1], [a,b]=pts[i];
        p.line(X(x),Y(y),X(a),Y(b),k);
      }
    },
    poly(k,...pts) {
      p.poly(pts.map(([x,y])=>[X(x)+(facing<0?1:0),Y(y)]),k);
    },
    oval(k,x,y,rx,ry) { p.ellipse(X(x),Y(y),rx,ry,k); },
    rows(x,y,rows,alphabet) {
      if(facing===1) p.rows(X(x),Y(y),rows,alphabet);
      else for(let j=0;j<rows.length;j++) {
        const row=rows[j];
        p.rows(X(x+row.length-1),Y(y+j),[row.split('').reverse().join('')],alphabet);
      }
    }
  };
}

function stud(d,x,y) {
  d.bar(iron[0],x-1,y,3,2);
  d.dot(gold[4],x,y); d.dot(gold[2],x+1,y+1);
}

function course(d,x,y,w,h,r,seed,bw=8,bh=4) {
  // Raised ashlar: mortar under the horizontal bed, not outlines round
  // every block. The largely unbroken shadow side reads as one big mass.
  for(let j=0;j*bh<h;j++) {
    const yy=y+j*bh, hh=Math.min(bh,h-j*bh);
    for(let i=-1;i*bw<w;i++) {
      const raw=i*bw+((j&1)?bw>>1:0);
      const a=Math.max(0,raw), b=Math.min(w,raw+bw);
      if(b<=a)continue;
      const n=hash32(seed,i,j);
      d.bar(r[n%5===0?2:1],x+a,yy,b-a,hh);
      if(b-a>1&&hh>1) {
        d.bar(r[n%7<2?3:2],x+a,yy,b-a-1,1);
        if(n%3===0)d.dot(r[2],x+a,yy+1);
      }
    }
  }
}

function lancet(d,x,sill,w,h,r,lit=false) {
  // A narrow two-centred arch seen frontally. The shoulders taper to ONE
  // terminal pixel, including on the tiny distant castle windows.
  const a=floor((w-1)/2);
  const tip=sill-h;
  for(let j=0;j<h;j++) {
    const cut=Math.max(0,a-j);
    d.bar(r[0],x+cut,tip+j,w-cut*2,1);
  }
  if(w>=4) {
    d.path(r[2],[x-1,sill-1],[x-1,tip+a],[x+a,tip-1]);
    d.line(r[3],x-1,sill,x+w,sill);
  }
  if(lit) {
    d.line(lit===true?gold[3]:lit,x+a,tip+2,x+a,sill-2);
    if(w>=5)d.bar(wax[3],x+1,sill-4,2,2);
  }
}

/* ------------------------ Moon and distant stone ------------------------ */

function mourningMoon(d) {
  // The small tarnished spots are patches of the glaze, not a field of
  // random grey pixels. Resolve the disc by runs so its rim is never
  // antialiased against a preselected sky colour.
  const seas=[
    [-11,-6,9,5,0.4],[-9,-11,6,4,-0.3],[-2,-9,5,3,0.4],
    [6,-14,6,4,0.1],[13,-10,3,6,-0.2],[8,-4,5,3,0.2],
    [-5,6,4,3,-0.4],[-13,12,4,6,-0.4],[1,14,6,3,0.3],
    [13,8,4,2,-0.6],[-17,-1,3,5,0]
  ];
  const cx=28,cy=28;
  for(let y=-28;y<=28;y++) {
    let run=0,prev=null;
    for(let x=-28;x<=29;x++) {
      const r2=x*x+y*y;
      let k=null;
      if(x<29&&r2<=28*28) {
        const dust=hash32(708,floor(x/2),floor(y/2));
        let v=4;
        if(r2>27.1**2)v=2;
        else if(r2>25.7**2)v=x+y<3?4:3;
        else {
          v=(x+0.5*y>16)?3:(x+0.4*y<-13?5:4);
          for(const [sx,sy,rx,ry,tilt] of seas) {
            const a=x-sx, b=y-sy+a*tilt;
            const q=a*a/(rx*rx)+b*b/(ry*ry);
            if(q<0.83+(dust%7)*0.052) {
              v=Math.min(v,q<0.6?2:3); break;
            }
          }
          if(v===4&&dust%57===0)v=3;
        }
        k=moon[v];
      }
      if(k!==prev) {
        if(prev!==null)d.bar(prev,cx+run,cy+y,x-run,1);
        prev=k; run=x;
      }
    }
  }
  for(const [x,y,r] of [[17,36,2],[36,16,2],[40,42,3],[24,13,1],[11,25,2],[27,48,1]]) {
    d.path(moon[2],[x-r,y],[x-r+1,y-1],[x+1,y-1]);
    d.line(moon[5],x,y+1,x+r,y+1);
  }
}

// Castle coordinates are a real miniature elevation, not a row of tower
// icons placed along a noise curve. The high needle belongs to the west
// choir; the chalk-white slit halfway up it remains visible in silhouette.
function needle(d,x,base,w,roof,spire,r,lit=false,flag=false) {
  const l=x-(w>>1), right=l+w-1;
  const eave=roof;
  d.bar(r[0],l,eave,w,base-eave);
  d.bar(r[1],l,eave,ceil(w*0.58),base-eave);
  d.line(r[2],l,eave+1,l,base-2);
  d.bar(r[0],l-2,eave-1,w+4,3);
  d.bar(r[2],l-2,eave-2,w+4,1);
  d.poly(r[0],[l-2,eave-2],[x,spire],[right+3,eave-2]);
  d.poly(r[2],[l-2,eave-2],[x,spire],[x-1,eave-2]);
  d.line(r[3],l-1,eave-3,x,spire+1);
  if(w>=9) {
    d.bar(r[1],l-1,eave+5,w+2,2);
    d.bar(r[2],l-1,eave+5,w,1);
    lancet(d,l+2,eave+16,3,7,r,lit);
    if(w>=13)lancet(d,right-4,eave+16,3,7,r);
    if(base-eave>25) {
      d.line(r[0],l+2,eave+22,right-1,eave+22);
      d.bar(r[2],l+1,eave+21,floor(w/2),1);
      d.bar(r[0],right-3,eave+24,1,4);
    }
  } else if(lit) d.bar(gold[3],x-1,eave+4,1,3);
  if(flag) {
    d.line(iron[1],x,spire-5,x,spire);
    d.poly(wine[2],[x,spire-5],[x-5,spire-5],[x-9,spire-3],[x-6,spire-3],[x-3,spire-2],[x,spire-3]);
  }
}

function merlons(d,x,y,w,r) {
  d.bar(r[0],x,y,w,4); d.bar(r[2],x,y,w,1);
  for(let i=0;i<w;i+=6) {
    d.bar(r[0],x+i,y-3,Math.min(3,w-i),4);
    d.bar(r[2],x+i,y-3,Math.min(3,w-i),1);
  }
}

function castleWest(d) {
  const far=[night[1],night[2],hill[2],hill[3]];
  const fore=[ink[1],night[1],hill[1],hill[3]];
  d.poly(hill[2],[0,96],[10,84],[22,78],[27,71],[50,73],[73,58],
    [110,53],[138,60],[153,74],[167,80],[182,90],[182,99],[0,99]);
  needle(d,42,84,8,53,38,far);
  needle(d,62,78,10,39,18,far);
  needle(d,99,75,12,37,19,far);
  needle(d,152,84,8,63,47,far);
  d.poly(far[0],[30,75],[52,55],[79,55],[92,64],[134,53],[148,76],[148,84],[30,89]);
  d.poly(hill[2],[49,57],[56,47],[77,47],[83,57]);
  course(d,52,57,28,19,far,715,6,3);
  for(let x=55;x<=73;x+=6)lancet(d,x,69,3,8,far,x===67);
  // A high covered passage. Two large open arches admit the sky below.
  d.bar(far[0],107,43,35,4);
  for(let x=108;x<140;x+=10) {
    d.poly(far[1],[x,46],[x+9,46],[x+6,48],[x+3,53],[x+3,58],[x,58]);
  }
  needle(d,136,76,13,34,11,far,true);
  needle(d,86,74,14,29,5,fore,true,true);
  d.poly(fore[0],[64,68],[75,49],[88,46],[110,49],[120,65],[119,83],[63,84]);
  d.poly(hill[2],[66,65],[77,49],[94,48],[85,65]);
  d.poly(fore[1],[84,65],[94,48],[105,51],[117,66]);
  d.line(hill[3],66,65,77,49);
  course(d,68,66,45,16,fore,317,8,3);
  for(let x=72;x<108;x+=7) lancet(d,x,78,3,8,fore,x===86);
  // A little quatrefoil under the steepest gable.
  d.oval(ink[0],100,60,3,4);
  d.bar(violet[2],99,58,2,2); d.dot(gold[3],101,61);
  d.poly(fore[1],[17,81],[46,69],[68,68],[79,73],[124,68],[152,77],
    [161,86],[157,90],[45,91],[18,91]);
  needle(d,26,90,9,71,57,fore);
  needle(d,52,86,12,58,35,fore,false,true);
  needle(d,118,82,14,51,26,fore,true);
  merlons(d,56,76,28,fore);
  merlons(d,122,72,24,fore);
  d.poly(ink[1],[0,98],[14,89],[29,88],[36,84],[51,85],[71,79],
    [87,81],[109,77],[126,79],[140,82],[150,81],[162,90],[182,95],[182,99],[0,99]);
  for(const [x,y,l] of [[14,93,7],[35,89,10],[55,87,9],[76,84,5],[113,81,7],[140,87,8]]) {
    d.line(hill[1],x,y,x+l,y-2);
  }
}

function castleCurtain(d) {
  const r=[slate[0],slate[1],slate[2],hill[4]];
  d.at(14,10); // the far towers stay fixed in the wall's local frame
  needle(d,54,126,17,65,36,r,true);
  needle(d,96,111,21,50,17,r);
  needle(d,138,106,15,36,6,r,true,true);
  needle(d,218,118,20,59,21,r);
  d.poly(r[0],[25,108],[76,80],[185,75],[246,96],[265,125],[265,145],[0,145]);
  course(d,40,97,197,43,r,863,12,5);
  merlons(d,40,96,197,r);
  for(const x of [61,91,158,189,216]) {
    d.poly(r[0],[x,97],[x+5,97],[x+7,116],[x+11,141],[x-4,141],[x,118]);
    d.line(r[2],x,98,x,116);
    lancet(d,x+9,117,3,8,r,x===91||x===189);
  }
  needle(d,33,141,20,88,66,r);
  needle(d,119,140,24,76,45,r,true);
  needle(d,247,144,19,91,64,r,false,true);
  lancet(d,128,142,19,37,r);
  d.poly(pine[0],[0,139],[16,132],[40,136],[57,132],[80,138],[104,133],
    [127,139],[154,135],[180,137],[206,131],[224,136],[250,133],[265,139],[265,145],[0,145]);
}

/* ----------------------------- Horizons ------------------------------- */

const RIDGES={
  peakShelf:[[0,39],[12,37],[29,40],[48,30],[60,29],[76,16],[81,17],
    [90,10],[102,20],[117,23],[130,35],[149,31],[165,34],[185,18],
    [195,20],[213,6],[218,8],[229,4],[241,17],[258,22],[272,37],
    [291,31],[303,32],[320,22],[337,28],[350,39],[364,36],[383,39]],
  peakKnife:[[0,44],[13,38],[20,39],[36,27],[42,30],[56,16],[60,18],
    [73,5],[86,19],[94,20],[108,39],[121,34],[131,35],[145,25],
    [154,27],[167,14],[174,18],[180,12],[197,33],[207,36],[218,48],
    [239,38],[248,39],[265,19],[271,23],[277,19],[294,39],[305,40],[313,44]],
  hillScar:[[0,25],[17,23],[30,25],[45,18],[64,17],[82,8],[98,11],
    [116,18],[129,17],[143,22],[160,17],[181,8],[196,10],[210,16],
    [226,15],[240,22],[253,21],[261,25]]
};

function ridge(d,s,w,h,r) {
  const source=RIDGES[s.cel], span=source[source.length-1][0];
  const pts=source.map(([x,y])=>[round(x*w/span),y]);
  d.poly(r[1],[0,h],...pts,[w,h]);
  for(let i=1;i<pts.length;i++) {
    const [x,y]=pts[i-1], [a,b]=pts[i], dx=a-x;
    const lipX=round(a+dx*0.45), lipY=Math.min(h,round(b+10+dx*0.71));
    const k=b<y?2:0;
    d.poly(r[k],[x,y],[a,b],[lipX,lipY],[x+dx*0.38,y+9]);
    if(b<y-4) {
      d.path(r[3],[x+1,y],[x+dx*.47,y+(b-y)*.41],[a,b]);
      d.poly(r[2],[a-1,b+1],[a+2,b+3],[a+1,b+6],[a+4,b+9],[a+2,b+8]);
      if(s.cel!=='hillScar'&&Math.abs(y-b)>9) {
        d.path(r[3],[a-2,b+3],[a-4,b+6],[a-6,b+6],[a-8,b+9]);
      }
    }
  }
  // The lowest sediment bands are broad and quiet behind the black trees.
  const line=h-8;
  d.poly(r[1],[0,line],[w*.13,line-5],[w*.26,line+1],[w*.44,line-4],
    [w*.64,line-2],[w*.78,line-8],[w*.92,line-2],[w,line],[w,h],[0,h]);
}

function fir(d,x,y,w,h,r,rich,n) {
  const c=d.at(x,y);
  c.bar(r[0],-1,-h*.73,2,h*.73);
  for(let j=0;j<5;j++) {
    const top=-h+floor(j*h*0.136), base=Math.min(-1,top+h*(0.35+j*.018));
    const a=Math.max(1,round((j+1)*w/11)), b=a+(n+j)%2;
    c.poly(r[0],[0,top],[-a,base-1],[-a+2,base-1],[-a+1,base+1],
      [0,base-1],[b,base+1],[b-1,base-2],[b+1,base-2]);
    if(rich) {
      c.poly(r[1],[0,top+2],[-a+1,base-2],[-1,base-4],[1,base-2]);
      if(a>3)c.line(r[2],-a+1,base-2,-a+3,base-4);
    }
  }
}

function marchWrap(w,xMin,xMax,step,fn) {
  // Repeat a spatial motif crossing x=0 WITH its overhang on the opposite
  // edge. For a repeated canvas merely clamping its x would leave a notch.
  for(let offset=-w;offset<=w;offset+=w) {
    for(let i=xMin;i<xMax;i+=step) fn(i,i+offset);
  }
}

function cloudBank(d,s,w,h) {
  const rng=makeRng(s.seed);
  const clouds=[];
  for(let i=0;i<8;i++)clouds.push([rng.int(0,w-1),rng.int(6,h-7),rng.int(18,59),rng.int(2,5)]);
  for(const off of [-w,0,w]) for(const [pos,y,a,b] of clouds) {
    const x=pos+off;
    d.poly(night[2],[x-a,y+2],[x-a*.72,y],[x-a*.33,y],[x-4,y-b],
      [x+7,y-b],[x+14,y-2],[x+a*.8,y-2],[x+a,y],[x+a*.52,y+1],[x+4,y+2]);
    d.line(night[3],x-a*.48,y+2,x-4,y+2);
    d.bar(night[1],x-14,y-b,19,1);
  }
}

function forestStrip(d,s,w,h,r) {
  const rich=s.parallax>.24;
  const spacing=s.cel==='thinTrunks'?11:s.cel==='firBank'?6:9;
  const count=ceil(w/spacing);
  for(const off of [-w,0,w]) for(let i=0;i<count;i++) {
    const n=hash32(s.seed,i), x=floor(i*w/count)+off;
    if(s.cel==='firBank') {
      const ht=12+(n%25)+floor(4*Math.sin(i*6.283/count));
      fir(d,x,h-1,7+((n>>>8)%10),ht,r,rich,n);
    } else if(s.cel==='thinTrunks') {
      const ht=28+n%31, lean=(n%11)-5, g=d.at(x,h);
      g.poly(r[0],[-4,0],[-1,-18],[lean,-ht],[lean+2,-ht+1],[2,-19],[4,0]);
      g.path(r[1],[0,-5],[1,-22],[lean,-ht+4]);
      for(let j=0;j<4;j++) {
        const y=-ht+7+j*6, side=j%2?1:-1, a=side*(5+((n>>>j)%7));
        g.path(r[0],[lean/2,y+5],[a/2,y+1],[a,y-2],[a+side*2,y-8]);
        g.line(r[1],a/2,y,a+side,y-4);
      }
    } else if(s.cel==='reedBank') {
      const ht=4+n%11;
      d.poly(r[1],[x-6,h],[x-3,h-ht+3],[x-4,h-ht],[x+2,h-ht+4],[x+4,h-ht-3],[x+7,h]);
      d.line(r[2],x,h-1,x-2,h-ht+1);
    } else {
      const side=(n&4)?1:-1, ht=7+n%14;
      d.path(r[0],[x-4,h],[x,h-6],[x+side*3,h-ht+4],[x+side*6,h-ht]);
      d.path(r[1],[x,h-4],[x+3,h-10],[x+9,h-12],[x+10,h-16]);
      d.poly(r[0],[x-6,h],[x,h-9],[x+3,h-7],[x+8,h-9],[x+11,h]);
    }
  }
  d.bar(r[0],0,h-3,w,3);
}

function roofStrip(d,s,w,h,r) {
  const rng=makeRng(s.seed), houses=[];
  for(let x=0;x<w;) {
    const span=rng.int(16,34), y=h-rng.int(9,25);
    houses.push([x,span,y,rng.int(5,13)]);
    x+=span-5;
  }
  for(const off of [-w,0,w])for(const [left,span,y,peak] of houses) {
    const x=left+off;
    d.poly(r[0],[x-2,y],[x+span*.34,y-peak],[x+span*.78,y-peak+1],
      [x+span+2,y+1],[x+span,h],[x,h]);
    d.poly(r[1],[x-1,y],[x+span*.34,y-peak],[x+span*.64,y-peak+1],[x+span*.38,y]);
    d.bar(r[0],x+span*.65,y-peak-4,3,7);
    if(s.cel==='chimneyBank') {
      d.bar(r[1],x+span*.65-1,y-peak-6,5,2);
      d.line(r[2],x+span*.65,y-peak-4,x+span*.65,y-peak);
    } else d.bar(r[2],x+5,y+3,2,3);
  }
}

const stripHeight={
  cloudSpindle:40,peakShelf:60,peakKnife:65,hillScar:42,
  firBank:44,reedBank:23,distantGables:45,chimneyBank:47,thinTrunks:64,thornBrake:25
};
function panorama(d,s,w,h) {
  const r=ramp(s.ramp);
  if(RIDGES[s.cel])ridge(d,s,w,h,r);
  else if(s.cel==='cloudSpindle')cloudBank(d,s,w,h);
  else if(s.cel==='chimneyBank'||s.cel==='distantGables')roofStrip(d,s,w,h,r);
  else forestStrip(d,s,w,h,r);
}

/* ---------------------- Timber, slate and thatch ----------------------- */

// Paint the roof in its sloping plane. Individual slate ends have eccentric
// widths, but stay in their course at the verge; no grains stick into sky.
function roofPlane(d,A,B,C,D,seed) {
  const uv=(u,v)=>[
    (A[0]*(1-u)+B[0]*u)*(1-v)+(D[0]*(1-u)+C[0]*u)*v,
    (A[1]*(1-u)+B[1]*u)*(1-v)+(D[1]*(1-u)+C[1]*u)*v
  ];
  d.poly(slate[1],A,B,C,D);
  const across=Math.max(3,ceil(Math.hypot(C[0]-D[0],C[1]-D[1])/6));
  const rows=Math.max(3,round(Math.hypot(D[0]-A[0],D[1]-A[1])/4));
  for(let j=0;j<rows;j++) for(let i=-1;i<across;i++) {
    const a=Math.max(0,(i+(j%2)*.5)/across);
    const b=Math.min(1,(i+1+(j%2)*.5)/across);
    if(a>=b)continue;
    const n=hash32(seed,i,j), t=j/rows, e=(j+1)/rows;
    d.poly(slate[n%6===0?3:n%3===0?1:2],uv(a,t),uv(b,t),uv(b,e),uv(a,e));
    const [x,y]=uv(a,e), [u,v]=uv(b,e);
    d.line(slate[0],x,y,u,v);
    if(n%3!==0)d.line(slate[3],...uv(a+.02,t+.03),...uv(a+.01,e-.04));
  }
  d.line(slate[4],...A,...B);
  d.line(wood[0],...D,...C);
}

function timber(d,x,y,a,b,thick=3) {
  const dx=a-x,dy=b-y,len=Math.hypot(dx,dy)||1;
  const nx=-dy/len*thick*.5,ny=dx/len*thick*.5;
  d.poly(wood[0],[x+nx,y+ny],[a+nx,b+ny],[a-nx,b-ny],[x-nx,y-ny]);
  d.line(wood[2],x,y,a,b);
  if(thick>2)d.line(wood[3],x+nx*.6,y+ny*.6,a+nx*.6,b+ny*.6);
}

function cottageWindow(d,x,y,w,h,lit,crossed) {
  d.bar(wood[0],x-2,y-2,w+4,h+4);
  d.bar(stone[3],x-2,y-2,w+4,1);
  d.bar(lit?gold[1]:blue[0],x,y,w,h);
  for(let j=0;j<h;j+=4)for(let i=0;i<w;i+=3) {
    const v=(j+i)%3;
    d.bar(lit?(v===0?wax[3]:gold[3]):blue[1+v%2],x+i,y+j,Math.min(2,w-i),Math.min(3,h-j));
  }
  d.line(wood[0],x+floor(w/2),y,x+floor(w/2),y+h);
  if(crossed)d.line(wood[2],x-1,y+h-1,x+w,y+1);
  d.bar(wood[3],x-2,y+h+1,w+4,1);
}

function house(d,s) {
  const w=s.w,h=s.h,peak=s.ridge, seed=hash32(s.id);
  const l=-floor(w/2)+3, r=l+w-7;
  const seam=l+floor(w*.40), g=l+floor(w*.21), y=-h, top=y-peak;
  const plaster=s.plaster==='slate'?slate:stone;
  const lift=s.variant===3?2:0;
  // Recessed ground floor; the first floor projects beyond its carved feet.
  d.poly(wood[0],[l,0],[l+1,y+3],[seam,y-1],[r,y+1],[r-1,0]);
  d.poly(plaster[2],[l+2,-3],[l+1,y],[g,top+1],[seam+1,y+1],[seam,-3]);
  d.poly(plaster[1],[seam,-3],[seam,y+1],[r,y-lift],[r-1,-3]);
  for(let i=0;i<24;i++) {
    const n=hash32(seed,i,1), x=l+2+n%(r-l-3), yy=-4-((n>>>9)%(h-6));
    d.bar(plaster[x<seam?3:2],x,yy,1+(n%3),1);
  }
  course(d,l,-5,r-l,5,stone,seed,9,4);
  const rail=y+floor(h*.43);
  timber(d,l,-4,l-1,y,4); timber(d,seam,0,seam+2,y,4);
  timber(d,r-1,-4,r,y,4);
  timber(d,l-2,rail,seam+1,rail-1,4);
  timber(d,seam+1,rail-1,r+1,rail-2,4);
  for(const x of [l+2,seam+4,round((seam+r)/2)]) {
    const span=x<seam?seam-l-4:floor((r-seam)/2)-4;
    timber(d,x,rail-1,x+span,y+2,2);
    timber(d,x+span,rail-1,x+span,y+1,2);
  }
  // Crow-stepped gable timbers; a little blind quatrefoil at the apex.
  timber(d,g,top+2,g,y+1,3);
  timber(d,l-2,y+2,seam+2,y+1,4);
  d.bar(wood[1],g-1,top+6,3,3);
  const chimney=r-floor(w*.20);
  course(d,chimney,top-5,7,peak+6,slate,seed^700,4,3);
  d.bar(slate[0],chimney-1,top-7,9,3);
  d.bar(stone[3],chimney-1,top-7,9,1);
  roofPlane(d,[g,top],[r-11,top-lift+1],[r+3,y],[seam+3,y+2],seed);
  d.path(slate[0],[l-3,y+2],[g,top-2],[seam+4,y+2]);
  d.path(slate[4],[l-3,y],[g,top-3],[seam+3,y]);
  d.path(wood[2],[l-2,y+3],[g,top],[seam+1,y+3]);
  // The notched bargeboard hangs clear of the wall.
  for(let i=1;i<5;i++) {
    const t=i/5;
    d.bar(wood[3],round(l+(g-l)*t),round(y+(top-y)*t)+3,1,2);
  }
  const doorX=l+4, doorW=Math.max(7,floor((seam-l)*.56));
  d.bar(wood[0],doorX,-16,doorW,13);
  for(let i=1;i<doorW-1;i+=3)d.bar(wood[1+(i%2)],doorX+i,-15,2,12);
  d.line(iron[1],doorX+1,-12,doorX+doorW-2,-12);
  d.line(iron[1],doorX+1,-6,doorX+doorW-2,-6);
  d.dot(gold[4],doorX+doorW-3,-9);
  const lit=s.lit||[];
  cottageWindow(d,l+3,y+4,Math.min(8,seam-l-5),Math.min(9,rail-y-6),
    lit.includes(0),s.shutters==='crossed');
  for(let i=0;i<2;i++) {
    const x=seam+5+i*floor((r-seam-2)/2);
    cottageWindow(d,x,y+4,Math.min(7,Math.max(4,r-x-2)),Math.min(10,rail-y-5),lit.includes(i+1),false);
  }
  if(r-seam>22)cottageWindow(d,r-13,-18,8,10,lit.includes(3),s.shutters==='crossed');
  if(s.awning) {
    d.poly(wine[1],[seam+1,rail],[r+1,rail-1],[r+4,rail+4],[seam-1,rail+6]);
    for(let x=seam;x<r;x+=6)d.line(wine[3],x+1,rail,x-1,rail+4);
    d.line(wine[2],seam,rail+6,r+3,rail+4);
  }
  if(s.symbol==='splitBell')bell(d.at(g,rail-5),6,7,true);
  if(s.shutters==='missing') {
    d.poly(ink[0],[r-12,y+6],[r-7,y+5],[r-7,y+14],[r-11,y+13]);
    d.line(wood[3],r-8,y+11,r-5,y+16);
  }
}

function bell(d,w,h,small=false) {
  const a=w/2;
  d.poly(gold[0],[-a,h*.28],[-a*.65,0],[-a*.55,-h*.55],[-1,-h*.77],
    [2,-h*.75],[a*.56,-h*.48],[a*.65,0],[a+1,h*.28],[a,h*.4],[-a,h*.41]);
  d.poly(gold[2],[-a+1,h*.2],[-a*.5,-1],[-a*.4,-h*.47],[0,-h*.62],
    [-1,-h*.12],[a*.15,h*.19]);
  d.line(gold[4],-a,h*.22,a,h*.22);
  d.bar(iron[1],-1,h*.4,3,small?1:3);
  if(!small)d.path(gold[0],[1,-h*.26],[0,-h*.09],[2,0],[1,h*.22]);
}

function wheel(d,x,y,r,broken=false) {
  const n=12;
  const circ=(i,rx,ry)=>[x+round(Math.cos(i*Math.PI/6)*rx),y+round(Math.sin(i*Math.PI/6)*ry)];
  for(let i=0;i<n;i++) {
    if(broken&&i>=7&&i<10)continue;
    const a=circ(i,r,r), b=circ(i+1,r,r);
    d.poly(wood[1],a,b,circ(i+1,r-2,r-2),circ(i,r-2,r-2));
    d.line(i>5?iron[3]:iron[1],...a,...b);
    if((i&1)===0)d.line(wood[3],x,y,...circ(i,r-2,r-2));
  }
  d.oval(wood[1],x,y,2,2); d.dot(gold[4],x,y);
}

function skiff(d,s,hulk) {
  const a=hulk?25:15,h=hulk?10:7;
  d.poly(wood[0],[-a,-h-3],[-a+7,-h+1],[a-5,-h+1],[a,-h-2],
    [a-4,-3],[a-9,-1],[-a+9,0],[-a+4,-4]);
  d.path(wood[3],[-a,-h-2],[-a+7,-h],[a-5,-h],[a,-h-2]);
  for(let j=0;j<2;j++) {
    d.path(wood[2],[-a+3+j*2,-h+j+1],[-a+8,-h+j*2+3],[a-8,-h+j*2+2],[a-4,-h+j]);
  }
  d.line(slate[3],-a+9,-2,a-9,-3);
  if(hulk) {
    timber(d,-5,-h,-9,-23,3);
    d.path(wood[2],[-9,-22],[-4,-15],[11,-h]);
    d.poly(hide[2],[-9,-20],[-2,-14],[-4,-11],[-6,-13],[-5,-12],[-8,-14]);
    d.line(wood[4],3,-h+2,13,-h-4);
  }
}

function cask(d,x,y,h) {
  const a=round(h*.32);
  d.poly(wood[1],[x-a+1,y-h],[x+a-1,y-h],[x+a+1,y-h+4],[x+a+1,y-4],
    [x+a-1,y],[x-a+1,y],[x-a-1,y-3],[x-a-1,y-h+4]);
  for(let i=-a+1;i<a;i+=3) d.line(wood[i<0?3:2],x+i,y-h+2,x+i-1,y-2);
  d.oval(wood[3],x,y-h,a-1,2);
  d.line(wood[2],x-a+2,y-h,x+a-2,y-h);
  for(const yy of [y-h+3,y-4]) {
    d.bar(iron[1],x-a,yy,a*2+1,2);
    d.line(iron[3],x-a,yy,x,yy);
  }
}

function masonryArch(d,l,r,top,base,material) {
  const mid=(l+r)/2, half=(r-l)/2;
  const inner=[[l+4,base],[l+4,top+10],[l+half*.53,top+5],[mid,top],
    [r-half*.53,top+5],[r-4,top+10],[r-4,base]];
  d.poly(material[1],[l,base],[l,top-5],[r,top-5],[r,base],...inner.slice().reverse());
  d.path(material[3],...inner);
  for(const [x,y] of inner.slice(1,-1)) {
    d.line(material[0],x,y-1,x+(x<mid?-2:x>mid?2:0),y-5);
  }
}

/* ------------------------- Roots and memorials ------------------------- */

// A limb is specified by a sequence of centre pins and radii. The outer
// bark, exposed dry wood and the dark seam follow the SAME bends. Avoid a
// smooth vector stroke: sharp ledges of colour make bark read at 1x.
function limb(d,nodes,r,shine=true) {
  for(let i=1;i<nodes.length;i++) {
    const [x,y,a]=nodes[i-1], [u,v,b]=nodes[i];
    const dx=u-x,dy=v-y, len=Math.hypot(dx,dy)||1;
    let nx=dy/len, ny=-dx/len;
    if(nx+ny>0){nx=-nx;ny=-ny;}
    const q=(x,y,s)=>[x+nx*s,y+ny*s];
    d.poly(r[0],q(x,y,a),q(u,v,b),q(u,v,-b),q(x,y,-a));
    d.poly(r[2],q(x,y,a*.78),q(u,v,b*.72),q(u,v,b*.02),q(x,y,-a*.15));
    if(shine)d.line(r[a>=3?3:2],...q(x,y,a*.6),...q(u,v,b*.54));
    if(a>4)d.line(r[1],...q(x,y,a*.25),...q(u,v,b*.15));
  }
}

function twig(d,x,y,dx,dy,r,t=0) {
  d.path(r[1],[x,y],[x+dx*.48,y+dy*.66],[x+dx*.78,y+dy*.63],[x+dx,y+dy]);
  d.path(r[2],[x+dx*.48,y+dy*.66],[x+dx*.42,y+dy*.91],[x+dx*.56,y+dy-2-t]);
}

function tree(d,s,maple=false,far=false) {
  const n=s.variant||0;
  const h=far?109:maple?81:100+n*3;
  const branch=s.branchY!=null?s.branchY-s.y:-46;
  const r=far?[pine[0],pine[1],pine[2],pine[3]]:[wood[0],pine[1],wood[2],moss[3]];
  const a=maple?-4:2+(n%2)*3;
  // Three buttress roots, each a continuous extension of its own flute.
  limb(d,[[0,-18,7],[-3,-6,7],[-14,-3,3],[-24,-1,.6]],r);
  limb(d,[[3,-17,6],[7,-5,5],[16,-4,2],[23,-1,.7]],r);
  limb(d,[[0,-12,4],[0,-4,5],[-6,-1,2],[-11,0,.5]],r);
  limb(d,[[0,-3,8],[a,-25,6],[a-3,branch-2,5],[a+3,-h*.70,4],
    [a-2,-h*.85,2.8],[a-8,-h+4,1],[a-6,-h,.5]],r);
  // The broad supporting bough is a real, flat-topped rest for a boot.
  limb(d,[[a-2,branch+7,5],[-10,branch+2,4],[-21,branch+2,3],[-34,branch+1,1.2]],r);
  limb(d,[[a-2,branch+4,4],[11,branch+3,4],[19,branch+2,3],[30,branch+1,1.2]],r);
  d.path(moss[3],[-30,branch],[-20,branch-1],[-11,branch],[a,branch-1]);
  d.line(far?pine[2]:moss[4],10,branch,26,branch);
  limb(d,[[a,-h*.63,4],[-11,-h*.67,3],[-17,-h*.82,2],[-28,-h*.88,.6]],r);
  limb(d,[[a+2,-h*.72,3],[14,-h*.78,2.8],[19,-h*.89,1.8],[28,-h*.96,.7]],r);
  for(const [x,y,dx,dy] of [
    [-22,branch, -12,-18],[19,branch,11,-19],[-18,-h*.82,-7,-15],
    [-24,-h*.85,-13,-7],[14,-h*.78,2,-20],[21,-h*.91,7,-8],
    [a-3,-h*.86,-10,-15],[a-7,-h+5,3,-10]
  ])twig(d,x,y,dx,dy,r,n);
  // The severed branch-end and woodpecker hollow sell the girth of the
  // tree more effectively than a random dither over the entire trunk.
  d.oval(r[1],a-1,-31,3,5); d.oval(r[0],a,-32,2,3);
  d.line(r[3],a-3,-33,a-2,-35);
  for(const [x,y,l] of [[a-2,-21,13],[a+2,-39,9],[a-3,-58,8]]) {
    d.path(r[1],[x,y],[x+1,y+l/2],[x-1,y+l]);
  }
  if(maple||far) {
    const rng=makeRng(hash32(s.id,'foliage'));
    for(const [x,y] of [[-21,-h*.86],[21,-h*.92],[-7,-h+4],[12,-h*.82]]) {
      for(let j=0;j<12;j++) {
        const tx=x+rng.int(-8,8),ty=y+rng.int(-4,4);
        d.path(pine[1],[tx-2,ty+1],[tx,ty],[tx+3,ty]);
        if(j%3===0)d.dot(moss[3],tx,ty-1);
      }
    }
  } else {
    d.path(pine[2],[-18,branch+5],[-18,branch+14],[-15,branch+16],[-15,branch+21]);
    d.line(moss[2],15,branch+5,14,branch+13);
  }
}

function stump(d,s) {
  const h=s.lipY!=null?s.y-s.lipY:25;
  const r=[wood[0],wood[1],wood[2],wood[4]];
  limb(d,[[-7,-h+3,7],[-6,-10,8],[-13,-3,5],[-22,-1,1]],r);
  limb(d,[[6,-h+3,8],[4,-8,9],[13,-3,5],[22,0,.7]],r);
  d.poly(wood[1],[-15,-h+2],[-5,-h+4],[0,-h+8],[3,-h+2],
    [15,-h+1],[12,-3],[4,0],[-11,-1]);
  for(const x of [-12,-8,1,5,10]) {
    d.path(wood[x===1?0:3],[x,-h+4],[x-1,-h*.6],[x+1,-4]);
  }
  d.oval(wood[3],0,-h+2,15,3);
  d.path(wood[4],[-14,-h+1],[-10,-h],[2,-h],[13,-h+1]);
  d.path(wood[1],[-6,-h+1],[-2,-h+2],[2,-h+1],[7,-h+2],[4,-h+3]);
  d.path(wood[0],[2,-h-1],[0,-h+1],[2,-h+3],[0,-h+5]);
  d.bar(moss[3],-14,-h+3,6,1); d.dot(moss[4],-13,-h+2);
}

function mourner(d,s) {
  const g=d.at(0,0,s.facing||1), h=s.h||57;
  const lift=h-57;
  // Plinth and deeply pleated coat. Face withheld: two hands carry its
  // detached marble likeness out in front of the bowed head.
  course(g,-12,-6,24,6,stone,831,9,3);
  g.bar(marble[3],-13,-7,26,2);
  g.poly(stone[0],[-10,-8],[-6,-28-lift],[-7,-37-lift],[-3,-43-lift],
    [4,-43-lift],[7,-31-lift],[6,-23],[11,-8],[7,-7],[2,-9],[-2,-7]);
  for(const [a,b] of [[-4,-8],[0,-2],[3,5]]) {
    g.poly(stone[a===0?3:2],[a,-36-lift],[a+2,-32-lift],[b+2,-10],[b-1,-9]);
    g.line(stone[3],a,-32-lift,b,-12);
  }
  g.poly(marble[1],[-7,-38-lift],[-7,-48-lift],[-3,-54-lift],
    [2,-56-lift],[7,-51-lift],[8,-44-lift],[4,-38-lift]);
  g.path(marble[4],[-6,-46-lift],[-5,-50-lift],[-1,-54-lift],[2,-54-lift]);
  g.poly(stone[0],[2,-50-lift],[6,-49-lift],[6,-44-lift],[2,-42-lift]);
  limb(g,[[-3,-38-lift,3],[2,-31-lift,3],[10,-34-lift,1.6]],marble);
  g.rows(8,-42-lift,['.2332.','234432','230032','.3123.','.2321.','..12..'],marble);
  g.line(marble[4],8,-33-lift,13,-35-lift);
}

function plaque(d,x,y,r,mark) {
  d.rows(x,y,mark==='coin'?['.232.','23.32','24.32','.232.']:
    ['..3..','.343.','23.32','.343.','..3..'],r);
}

function shrine(d,s) {
  const high=s.variant===2;
  d.bar(stone[1],-10,-4,20,4); d.bar(stone[4],-11,-5,22,1);
  course(d,-7,-25,14,20,stone,163,6,4);
  d.poly(slate[0],[-11,-23],[-9,-30],[0,-40],[9,-29],[11,-23]);
  d.path(slate[4],[-11,-25],[-1,-39],[0,-40],[10,-26]);
  lancet(d,-5,-12,11,18,stone);
  d.rows(-3,-25,['..3..','.343.','..32.','.122.','.122.','12321'],high?bone:marble);
  d.bar(wood[3],-8,-11,16,2);
  for(const x of [-6,5]) {
    d.bar(wax[3],x,-15,2,4); d.dot(coal[4],x,-16);
  }
  d.line(iron[2],0,-40,0,-44); d.line(iron[3],-2,-42,2,-42);
}

function reeds(d,s,fern) {
  const rng=makeRng(hash32(s.id,37,s.variant));
  const r=fern?moss:pine;
  for(let i=0;i<(fern?11:19);i++) {
    const x=rng.int(-12,11), a=rng.int(-10,9), h=rng.int(5,fern?20:23);
    const mid=x+a*.38, yy=-h*.69;
    d.path(r[1],[x,0],[mid,yy],[x+a,-h]);
    if(fern) {
      for(let j=1;j<6;j++) {
        const t=j/6, px=x+a*t*.8,py=-h*t, l=(1-t)*5+1;
        d.poly(r[i%3+1],[px,py+1],[px-l,py-3],[px-1,py-2],[px,py]);
        d.line(r[2],px,py,px+l,py-3);
      }
    } else if(i%4===0) {
      d.line(wood[2],x+a,-h-3,x+a,-h);
      d.dot(wood[4],x+a,-h-3);
    } else d.line(r[2],x,0,mid,yy);
  }
}

function ropeCoil(d) {
  for(const [x,y,rx] of [[-4,-2,8],[3,-2,9],[-1,-4,8],[-1,-6,7]]) {
    d.oval(wood[1],x,y,rx,2); d.line(gold[2],x-rx+1,y,x-2,y-1);
    d.line(wood[4],x-2,y-1,x+4,y-1);
  }
  d.path(wood[2],[4,-5],[9,-4],[12,-1],[16,-1]);
}

function rootArch(d) {
  const r=[wood[0],wood[1],wood[2],moss[3]];
  for(const [dx,dy] of [[-3,1],[1,-2],[5,0]]) {
    limb(d.at(dx,dy),[[-25,0,3],[-16,-4,4],[-10,-14,3],[-3,-19,3],
      [6,-17,3],[13,-7,4],[21,-3,2],[28,-1,.6]],r);
  }
  twig(d,-10,-12,-7,-15,r);
  d.path(moss[2],[4,-18],[6,-13],[4,-8],[5,-5]);
}

function stave(d,x,y,h,lean=0) {
  timber(d,x,y,x+lean,y-h,4);
  d.line(wood[4],x+lean-2,y-h,x+lean+1,y-h);
}

function gateDoor(d,s) {
  const w=s.w||91,h=s.h||110,l=-floor(w/2),r=l+w, a=floor(w*.24);
  const top=-h+10;
  course(d,l,top,w,h-10,slate,skipSeed(s),11,5);
  d.bar(stone[3],l-1,top-2,w+2,2);
  for(let x=l;x<r-4;x+=10) {
    d.bar(slate[1],x,top-8,6,7); d.bar(stone[3],x,top-8,6,1);
  }
  const pts=[[-a,0],[-a,-h*.42],[-a*.78,-h*.53],[-a*.34,-h*.62],
    [0,-h*.67],[a*.34,-h*.62],[a*.78,-h*.53],[a,-h*.42],[a,0]];
  d.poly(ink[0],...pts);
  for(let i=1;i<pts.length;i++) {
    const [x,y]=pts[i-1],[b,c]=pts[i];
    const f=(x,y)=>[x*1.29,y*1.13];
    d.poly(stone[(i&1)?2:3],[x,y],[b,c],f(b,c),f(x,y));
    d.line(stone[0],x,y,...f(x,y));
  }
  // A half-raised portcullis, negative space below it leads into the nave.
  for(let x=-a+3;x<a;x+=5) {
    const y=-h*.61+Math.abs(x)*.78;
    d.bar(iron[1],x,y,2,-h*.35-y);
    d.line(iron[3],x,y+2,x,-h*.36);
    d.poly(iron[1],[x,-h*.36],[x+3,-h*.36],[x+1,-h*.31]);
  }
  d.bar(iron[1],-a+2,-h*.41,2*a-4,2);
  for(const x of [l+4,r-9]) {
    d.poly(stone[1],[x,-1],[x+1,-h*.50],[x+4,-h*.55],[x+6,-h*.46],[x+9,-1]);
    d.line(stone[3],x+1,-h*.46,x,-4);
  }
  plaque(d,-2,top+6,gold,'coin');
}
function skipSeed(s) { return hash32(s.id,0xc671); }

/* -------------------------- Roadside inventory ------------------------- */

// Entries give the native envelope INCLUDING projecting eaves and roots.
// A renderer may cull by the baked silhouette; a stump's physics is still
// the authored flat ledge, not the bounding rectangle of the roots.
const props = {
  timberHouse:[94,98,house],
  tollStone:[20,30,(d,s)=>{
    d.poly(stone[0],[-8,0],[-6,-3],[-5,-21],[-2,-26],[4,-25],[6,-20],[6,-4],[9,-1]);
    d.poly(stone[2],[-5,-2],[-4,-21],[-1,-24],[3,-24],[3,-3]);
    d.path(stone[4],[-4,-20],[-2,-24],[3,-24]);
    plaque(d,-3,-20,marble,'coin');
    for(let j=0;j<3;j++)d.bar(stone[0],-3,-12+j*2,4-(j&1),1);
    d.bar(moss[3],-6,-2,5,1); if(s.variant===2)d.dot(gold[4],1,-14);
  }],
  mooringPosts:[36,24,(d,s)=>{
    for(const [x,h,lean] of [[-12,13,-1],[4,20,2],[13,9,1]]) {
      stave(d,x,-1,h-(s.variant&1),lean);
      d.bar(iron[2],x+lean-2,-h+3,5,2);
    }
    d.path(wood[2],[-12,-10],[-8,-7],[-5,-7],[4,-16],[9,-9],[13,-7]);
  }],
  ferryHulk:[54,26,(d,s)=>skiff(d,s,true)],
  skiff:[35,13,(d,s)=>skiff(d,s,false)],
  hangingBoard:[28,39,d=>{
    stave(d,-9,0,36,1); timber(d,-9,-28,-2,-34,2);
    timber(d,-11,-35,11,-35,3);
    for(const x of [-3,8])d.line(iron[3],x,-34,x,-28);
    d.poly(wood[0],[-6,-28],[11,-29],[12,-17],[-5,-16]);
    d.line(wood[4],-5,-27,10,-28); plaque(d,0,-25,gold,'coin');
  }],
  piledBridge:[58,27,(d,s)=>{
    const a=floor((s.w||54)/2);
    for(const x of [-a+5,-8,8,a-6]) {
      stave(d,x,19,24,x%3===0?1:-1);
      d.bar(iron[1],x-3,4,6,2);
    }
    timber(d,-a,10,-7,2,3); timber(d,7,2,a-2,10,3);
    d.bar(wood[0],-a,-2,2*a,6);
    for(let x=-a;x<a;x+=6)d.bar(wood[3],x,-2,Math.min(5,a-x),1);
    d.line(wood[2],-a,2,a-1,2);
  },6],
  boundCasks:[38,27,d=>{cask(d,7,-2,19);cask(d,-9,-1,14);}],
  stoneBench:[41,13,(d,s)=>{
    const a=floor((s.w||35)/2);
    for(const x of [-a+4,a-9])course(d,x,-7,6,7,stone,x);
    d.bar(stone[0],-a,-9,2*a,5); d.bar(stone[3],-a,-8,2*a-1,2);
    d.bar(marble[4],-a+1,-9,2*a-3,1); d.dot(moss[3],-a+3,-7);
  }],
  blankRood:[27,44,d=>{
    course(d,-7,-6,14,6,stone,141);
    timber(d,0,-5,1,-40,5); timber(d,-12,-29,12,-30,4);
    for(const [x,y] of [[1,-34],[-8,-29],[8,-30],[0,-11]])stud(d,x,y);
    d.poly(wine[1],[-7,-31],[-3,-30],[-3,-22],[-6,-18],[-5,-27]);
  }],
  gutterMouth:[14,10,d=>{
    d.poly(leadShade(),[-6,-4],[-1,-6],[5,-5],[6,-1],[3,1],[-3,0]);
    d.line(slate[4],-5,-3,2,-4);d.bar(ink[0],1,-2,4,2);
    d.dot(water[4],3,1);
  },7],
  wetReeds:[46,27,(d,s)=>reeds(d,s,false)],
  ropeCoil:[36,11,ropeCoil],
  bellBarrow:[49,34,d=>{
    wheel(d,-8,-7,7); wheel(d,12,-6,5);
    d.poly(wood[0],[-19,-20],[13,-21],[15,-13],[-17,-12]);
    d.line(wood[3],-21,-20,13,-21);d.line(wood[2],-17,-15,13,-16);
    bell(d.at(-2,-23),16,12);
    timber(d,9,-14,23,-20,3);stud(d,-14,-16);
  }],
  bellRope:[58,16,(d,s)=>{
    const a=floor((s.w||53)/2);
    d.path(iron[2],[-a,-4],[-a/2,-2],[0,-1],[a/2,-2],[a,-5]);
    d.path(wood[3],[-a,-3],[-a/2,-1],[0,0],[a/2,-1],[a,-4]);
    for(const x of [-14,2,19])d.line(gold[2],x,-1,x,3);
  },9],
  emptyYoke:[26,27,d=>{
    stave(d,-10,-1,22);stave(d,9,-1,23);
    d.bar(wood[1],-12,-24,24,4); d.line(wood[4],-11,-24,10,-24);
    d.path(iron[2],[-3,-20],[-2,-16],[1,-15],[4,-17],[4,-20]);
    d.line(wood[3],6,-18,10,-11);stud(d,-10,-21);
  }],
  sluiceFace:[36,20,d=>{
    d.poly(stone[1],[-17,0],[-17,-11],[-8,-17],[8,-17],[16,-11],[16,0]);
    lancet(d,-11,0,21,16,slate);
    for(let x=-9;x<10;x+=4)d.line(iron[2],x,-12+Math.abs(x)/2,x,-1);
    d.bar(iron[1],-11,-5,21,2);d.line(water[3],-14,-1,12,-1);
  }],
  treadStones:[33,28,d=>{
    for(let i=0;i<4;i++) {
      const x=-16+7*i,h=5+i*6;
      course(d,x,-h,9,h,stone,i);
      d.bar(stone[4],x-1,-h,10,1);
    }
  }],
  roadShrine:[26,47,shrine],
  wattleGate:[42,30,(d,s)=>{
    const side=s.variant?-1:1,g=d.at(0,0,side);
    stave(g,-16,0,26,1);stave(g,15,-1,22,-2);
    for(let i=-12;i<14;i+=5)timber(g,i,-3,i-2,-21-(i%3),2);
    for(let y=-18;y<-4;y+=4)g.path(wood[3],[-16,y],[-8,y+1],[2,y],[10,y+2],[14,y+1]);
    timber(g,-14,-5,12,-19,2);
  }],
  buriedBell:[35,24,d=>{bell(d.at(0,-8),31,18);d.path(moss[2],[-16,-3],[-12,-4],[-2,-2],[8,-3],[14,-2]);}],
  cartRim:[30,28,d=>wheel(d,0,-13,12,true)],
  crookedMarkers:[52,30,d=>{
    for(const [x,h,w] of [[-18,13,8],[-5,26,10],[10,17,7],[19,9,6]]) {
      const b=floor(w/2);
      d.poly(slate[1],[x-b,0],[x-b-2,-h+3],[x-1,-h],[x+b,-h+1],[x+b+1,-2]);
      d.path(stone[3],[x-b,-1],[x-b-1,-h+4],[x-1,-h+1],[x+b-1,-h+2]);
      d.bar(slate[0],x-b+1,-h+6,w-3,1); d.dot(moss[3],x-b,-2);
    }
  }],
  clovenStump:[47,34,stump],
  widowLarch:[83,118,(d,s)=>tree(d,s,false,s.id==='gibbet-tree')],
  splitMaple:[80,95,(d,s)=>tree(d,s,true)],
  rookCages:[49,32,d=>{
    for(const [x,y,w] of [[-12,11,10],[3,16,8],[14,7,8]]) {
      d.line(iron[2],x,0,x,y);
      d.path(iron[3],[x-w/2,y+4],[x,y],[x+w/2,y+4]);
      for(let i=-w/2;i<=w/2;i+=3)d.line(iron[1],x+i,y+4,x+i,y+13);
      d.bar(iron[2],x-w/2,y+4,w+1,1);d.bar(iron[2],x-w/2,y+13,w+1,2);
    }
  },0],
  twinedRoots:[68,31,rootArch],
  floatingBole:[49,16,d=>{
    d.poly(wood[0],[-24,-6],[-19,-9],[-4,-7],[14,-9],[22,-8],[23,-3],[12,-1],[-19,0]);
    d.path(moss[3],[-21,-7],[-14,-8],[-2,-7],[8,-8],[16,-8]);
    d.line(wood[2],-17,-3,12,-5);d.oval(wood[3],19,-5,3,3);
    d.dot(wood[1],19,-5);
  }],
  waxBundle:[21,37,d=>{
    stave(d,0,0,32,1);
    d.poly(hide[0],[-4,-28],[3,-30],[7,-23],[5,-12],[2,-8],[-6,-11],[-8,-22]);
    for(let i=0;i<3;i++)d.path(wax[i+1],[-6,-24+i*4],[-1,-21+i*4],[5,-24+i*4]);
    d.rows(-4,-32,['.232.','23432','20032','.323.','..2..'],wax);
    d.line(wax[4],3,-15,3,-9);
  }],
  fernFan:[49,24,(d,s)=>reeds(d,s,true)],
  curtainIvy:[35,48,(d,s)=>{
    const rng=makeRng(skipSeed(s));
    for(let j=0;j<5;j++) {
      const x=j*6-13, end=rng.int(18,44);
      d.path(pine[1],[x,0],[x+2,8],[x-1,end*.6],[x+1,end]);
      for(let y=4;y<end;y+=4) {
        const side=(y&4)?1:-1;
        d.poly(moss[1+j%2],[x,y],[x+4*side,y-1],[x+3*side,y+3],[x+side,y+4]);
      }
    }
  },0],
  roadMourner:[42,62,mourner],
  ogiveBridge:[136,47,(d,s)=>{
    const bays=s.bays||3,w=s.w||130,span=w/bays;
    for(let i=0;i<bays;i++)masonryArch(d,round(-w/2+span*i),round(-w/2+span*(i+1)),-12,25,stone);
    d.bar(stone[2],-w/2,-17,w,5); d.bar(stone[4],-w/2,-16,w,1);
    for(let x=-w/2+4;x<w/2;x+=9)d.line(stone[1],x,-15,x+1,-13);
  },20],
  roadPulpit:[49,48,d=>{
    course(d,-7,-24,14,24,stone,169);
    d.poly(stone[2],[-20,-24],[-16,-20],[-6,-15],[6,-15],[19,-22],[20,-24]);
    d.bar(marble[3],-22,-25,44,3);
    for(let x=-18;x<19;x+=7){
      d.bar(stone[2],x,-37,3,12); d.bar(stone[4],x,-36,1,10);
    }
    d.bar(stone[2],-21,-39,42,3); d.line(marble[4],-21,-39,20,-39);
    plaque(d,-3,-20,gold);
  }],
  curtainPortal:[98,114,gateDoor]
};
function leadShade() { return iron[1]; }

function sunkenBelfry(d) {
  const r=[slate[0],slate[1],slate[2],hill[3]];
  d.poly(r[1],[5,48],[8,20],[24,19],[23,48]);
  d.poly(r[0],[18,48],[19,19],[24,19],[23,48]);
  d.poly(r[0],[4,21],[11,11],[16,3],[19,11],[27,20]);
  d.path(r[3],[5,20],[13,10],[16,3]);
  lancet(d,11,33,7,11,r);
  d.line(r[2],8,36,22,35); d.line(r[1],16,3,17,0);
  d.path(water[2],[1,46],[8,45],[17,46],[29,45]);
}

/* ----------------------- Terrain engraving blocks ---------------------- */

const SIDE=16, variants=4;
const strata=['cobble','stone','timber','slate','earth','root','marble'];
function faceMask(n) {
  // Bits mean OCCUPIED neighbours, in the order N E S W. A fully buried
  // tile therefore has no exposed lip. No neighbours supplied = road top.
  if(n==null)return 14;
  if(typeof n==='number')return n&15;
  if(Array.isArray(n))return +!!n[0]|(+!!n[1]<<1)|(+!!n[2]<<2)|(+!!n[3]<<3);
  return +!!(n.n??n.north??n.top)|(+!!(n.e??n.east??n.right)<<1)|
    (+!!(n.s??n.south??n.bottom)<<2)|(+!!(n.w??n.west??n.left)<<3);
}

export function wildTile(material='cobble',neighbours=14,variant=0) {
  if(!strata.includes(material))throw new RangeError(`Not west-road terrain: ${material}`);
  return `${ROOT}tile/${material}/${faceMask(neighbours)}/${mod(variant|0,variants)}`;
}

function cutTile(d,mat,v) {
  const r=mat==='marble'?marble:mat==='slate'?slate:stone;
  const seed=hash32('road-surface',mat,v);
  const rng=makeRng(seed);
  if(mat==='earth'||mat==='root') {
    d.bar(wood[1],0,0,16,16);
    for(let i=0;i<14;i++) {
      const x=rng.int(-1,15), y=rng.int(0,15),a=rng.int(2,7);
      d.poly(i%4?wood[2]:moss[1],[x,y],[x+a/2,y-1],[x+a,y],[x+a-2,y+2],[x+1,y+2]);
      if(i%4===1)d.line(wood[3],x+1,y,x+3,y-1);
    }
    if(mat==='root'){
      limb(d,[[-3,13,4],[4,9,4],[8,6,3],[12,7,3],[19,4,2]],wood);
      d.path(moss[3],[-1,10],[4,7],[7,5]);
    }
  } else if(mat==='timber') {
    d.bar(wood[1],0,0,16,16);
    for(let j=0;j<2;j++) {
      const y=j*8;
      d.bar(wood[2],0,y,16,6); d.bar(wood[3],0,y,16,1);
      const a=rng.int(1,7);
      d.path(wood[1],[-1,y+4],[a-1,y+4],[a+2,y+2],[a+5,y+3],[18,y+3]);
      d.line(wood[4],a+1,y+4,a+3,y+3);
      d.bar(wood[0],0,y+7,16,1);
    }
  } else {
    d.bar(r[0],0,0,16,16);
    const bh=mat==='cobble'?4:mat==='slate'?4:8;
    for(let j=0;j<16/bh;j++) {
      const bw=mat==='cobble'?8:16,shift=(j%2)*(bw>>1);
      for(let i=-1;i*bw<16;i++) {
        const x=i*bw+shift,y=j*bh, n=hash32(seed,j,i);
        const k=n%3?2:1;
        d.poly(r[k],[x+1,y],[x+bw-2,y],[x+bw-1,y+1],[x+bw-1,y+bh-2],
          [x+bw-3,y+bh-1],[x+1,y+bh-1],[x,y+bh-2],[x,y+1]);
        d.bar(r[3],x+1,y,bw-3,1);
        if(mat==='cobble'&&n%3===1)d.bar(slate[4],x+2,y,3,1);
        if(bh>4) {
          d.line(r[1],x+2,y+bh-2,x+bw-4,y+bh-2);
          if(v===2)d.path(r[1],[x+6,y],[x+8,y+2],[x+7,y+3],[x+9,y+4]);
          if(mat==='marble')d.path(r[3],[x+3,y+5],[x+8,y+4],[x+10,y+2],[x+15,y+1]);
        }
      }
    }
  }
}
function tileEdges(d,mat,mask,v) {
  const bank=mat==='earth'||mat==='root';
  const r=bank?moss:mat==='timber'?wood:mat==='marble'?marble:slate;
  if(!(mask&1)) {
    d.bar(r[2],0,0,16,2); d.bar(r[4],1,0,5,1);d.bar(r[3],8,0,7,1);
    if(bank) {
      for(let j=0;j<4;j++) {
        const x=mod(j*5+v,16);
        d.line(r[2],x,1,x-1,2+((j^v)%3));
        d.dot(r[4],x,0);
      }
    } else {
      d.dot(r[1],7+v,0); d.bar(r[2],0,2,6,1);
      if(v===1)d.line(mat==='timber'?gold[3]:snow[4],10,0,14,0);
    }
  }
  if(!(mask&2))d.bar(r[0],15,1,1,15);
  if(!(mask&4))d.bar(r[0],0,14,16,2);
  if(!(mask&8))d.bar(r[2],0,1,1,15);
}

/* ------------------------- Stamps and addresses ------------------------ */

const recipes=[];
const byPlacement=new Map(), byKind=new Map();
function plate(kind,place,variant,w,h,pivot,priority,paint) {
  const key=`${kind}:${place}`;
  if(byPlacement.has(key))throw new Error(`Duplicate road drawing ${key}`);
  const id=`${ROOT}${kind}/${place}`;
  byPlacement.set(key,id);
  if(!byKind.has(kind))byKind.set(kind,new Map());
  const variants=byKind.get(kind);
  if(!variants.has(variant))variants.set(variant,id);
  recipes.push({id,w,h,pivot,priority,paint});
}

// Lookups accept both the exact placement ID and its numeric costume.
// Unknown kinds are errors, not little magenta boxes hidden in a level.
export function wildProp(kind,variant=0) {
  const exact=typeof variant==='string'?byPlacement.get(`${kind}:${variant}`):null;
  if(exact)return exact;
  const family=byKind.get(kind);
  if(!family)throw new RangeError(`Unknown west-road drawing ${kind}`);
  const n=Number(variant)|0;
  return family.get(n)??family.get(0)??family.values().next().value;
}

function addProp(s,priority) {
  const def=props[s.kind];
  if(!def)throw new Error(`West road is missing ${s.kind} (${s.id})`);
  let [w,h,draw,py]=def;
  if(s.kind==='timberHouse'){w=s.w+6; h=s.h+s.ridge+10;}
  if(s.kind==='clovenStump')h=Math.max(h,s.y-s.lipY+6);
  const pivot=P(w>>1,py??h);
  plate(s.kind,s.id,s.variant||0,w,h,pivot,priority,p=>draw(bench(p,pivot.x,pivot.y),s));
}

for(const [j,vista] of ROAD_VISTAS.entries()) {
  for(const s of vista.layers) {
    const w=s.period,h=stripHeight[s.cel];
    plate(s.cel,s.id,0,w,h,P(0,h),j?19+j*2:1,p=>panorama(bench(p),s,w,h));
  }
  for(const s of vista.motifs) {
    // Motifs used again further down the road reuse a plate if the survey
    // requests the same dimensions. A larger silhouette gets clean integer
    // detailing instead of resampling a little one at a fractional zoom.
    if(s.cel==='mourningMoon') {
      const old=byKind.get(s.cel)?.get(0);
      if(old)byPlacement.set(`${s.cel}:${s.id}`,old);
      else plate(s.cel,s.id,0,57,57,P(28,28),0,p=>mourningMoon(bench(p)));
    } else if(s.cel==='widowLarch') {
      addProp({id:s.id,kind:s.cel,variant:0},22);
    } else {
      const w=s.w,h=s.h;
      plate(s.cel,s.id,0,w,h,P(w>>1,h),j?21:1,p=>{
        const d=bench(p);
        if(s.cel==='sunkenBelfry')sunkenBelfry(d);
        else if(s.cel==='castleCurtain')castleCurtain(d);
        else {
          const dx=floor((w-182)/2),dy=h-99;
          castleWest(d.at(dx,dy));
          if(dx>0) {
            d.poly(ink[1],[0,h],[dx,h-5],[dx+5,h-3],[dx+5,h]);
            d.poly(ink[1],[w-dx-4,h],[w-dx-4,h-5],[w,h-1],[w,h]);
          }
        }
      });
    }
  }
}
for(const [j,room] of ROAD_ROOMS.entries()) {
  for(const s of room.props)addProp(s,j===0?(s.x<310?4:10):j===1?17:22+j);
}

// Shared stamps used on the crypt bank and the open castle crossing.
addProp({id:'font-reeds',kind:'wetReeds',variant:0},40);
addProp({id:'font-bench',kind:'stoneBench',variant:2,w:34},40);
addProp({id:'repair-coil',kind:'ropeCoil',variant:1},32);

const firstVista=ROAD_VISTAS[0];
export const OPENING_VISTA_CELS=Object.freeze([
  wildProp('mourningMoon','sickle-disc'),wildProp('castleWest','crown-fort'),
  ...firstVista.layers.map(s=>wildProp(s.cel,s.id)),
  wildProp('sunkenBelfry','reed-belfry'),
  ...ROAD_ROOMS[0].props.filter(s=>s.x<310).map(s=>wildProp(s.kind,s.id)),
  ...[0,1,2,3].map(v=>wildTile('cobble',14,v)),
  ...[0,1,2,3].map(v=>wildTile('cobble',15,v))
]);

export function registerWilds(loom) {
  for(const {id,...spec} of recipes)defineCel(loom,id,spec);
  for(const mat of strata)for(let v=0;v<variants;v++) {
    const id=`${ROOT}block/${mat}/${v}`;
    defineCel(loom,id,{
      w:SIDE,h:SIDE,pivot:P(0,0),priority:mat==='cobble'?4:24,
      paint:p=>cutTile(bench(p),mat,v)
    });
    for(let mask=0;mask<16;mask++) {
      defineCel(loom,wildTile(mat,mask,v),{
        w:SIDE,h:SIDE,pivot:P(0,0),priority:mask>=14?25:84,
        parts:[{cel:id,x:0,y:0}],
        paint:p=>tileEdges(bench(p),mat,mask,v)
      });
    }
  }
}