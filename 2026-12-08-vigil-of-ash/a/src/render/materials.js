import { hash32 } from '../core/math.js';
import { LAYERS, PALETTES } from '../data/codex.js';
import { makeLayer } from './surface.js';

/*
 * The engravings in this book are sampled in LOCAL native pixels. The
 * caller installs the chunk translation or the moving frame matrix. A
 * patch at {x:128,y:112,w:128,h:112}, for example, is drawn with the CTM
 * translated by (-128,-112) into its private canvas. The mortar bond at
 * the join is then exactly the same as in a single unchunked painting.
 *
 * Only the compiler's terrain primitives go into a terrain patch. Never
 * fill a bounding box obtained by unioning adjacent hills. In particular
 * a trap volume, a false wall contour and an invisible portal are NOT
 * immutable masonry, even if one of them carries the SOLID bit.
 */

const {floor, ceil, round, abs, min, max} = Math;
const mod = (n, p) => n - floor(n / p) * p;
const clamp = (n, lo, hi) => min(hi, max(lo, n));
const P = PALETTES;
const WIDTH = 128;
const HEIGHT = 64;
const CROWN = 9;
const FULL = Object.freeze({x:-Infinity, y:-Infinity, right:Infinity, bottom:Infinity});
const terrainMask = LAYERS.SOLID | LAYERS.ONEWAY;
const BOOK = Symbol('Mournglass material book');

const dies = Object.freeze({
  causeway: {body:'stone', lip:'slate', accent:'silver', mode:'cobble'},
  cloister: {body:'stone', lip:'marble', accent:'bone', mode:'ashlar'},
  crypt:    {body:'slate', lip:'stone', accent:'teal', mode:'crypt'},
  marble:   {body:'marble', lip:'marble', accent:'ivory', mode:'vein'},
  violet:   {body:'slate', lip:'amethyst', accent:'lead', mode:'ashlar'},
  earth:    {body:'timber', lip:'moss', accent:'moss', mode:'earth'},
  shale:    {body:'slate', lip:'slate', accent:'moss', mode:'strata'},
  timber:   {body:'timber', lip:'leather', accent:'iron', mode:'board'},
  iron:     {body:'iron', lip:'lead', accent:'brass', mode:'plate'},
  ossuary:  {body:'stone', lip:'bone', accent:'ivory', mode:'crypt'}
});

function dieFor(tile) {
  const name = String(tile.material ?? tile.spec?.material ?? '').toLowerCase();
  if (/plank|wood|timber|board|rafter|bough|oak|beam/.test(name)) return 'timber';
  if (/iron|metal|steel|brass|copper|gear|grate/.test(name)) return 'iron';
  if (/bone|ossu|tomb|sarcoph/.test(name)) return 'ossuary';
  if (/marble|alabaster|royal|inlay|choir|polished/.test(name)) return 'marble';
  if (/crypt|damp|drown|sluice|cistern|silt|wetbrick/.test(name)) return 'crypt';
  if (/earth|loam|root|moss|fern|path|soil|mulch|turf|peat|mud/.test(name)) return 'earth';
  if (/shale|cliff|rock|slate|scree|crag/.test(name)) return 'shale';
  if (/drum|violet|amethyst|wheel/.test(name)) return 'violet';
  if (/cobb|pav|road|village|causeway|setts|rutted/.test(name)) return 'causeway';
  return 'cloister';
}

const rgb = new Map();
function triplet(color) {
  let value = rgb.get(color);
  if (!value) {
    const n = Number.parseInt(color.slice(1), 16);
    value = [n >>> 16, (n >>> 8) & 255, n & 255];
    rgb.set(color, value);
  }
  return value;
}

/* Small print block. Write opaque, unpremultiplied pixels into a private
 * image; no paths, subpixel strokes, blend modes, gradients or readbacks.
 * The cutter wraps horizontally so a single dressed stone may cross the
 * repeat join. Cropping the stone there would leave a vertical black seam.
 */
function cut(width, height, draw) {
  const layer = makeLayer(width, height);
  const image = layer.ctx.createImageData(width, height);
  const data = image.data;
  function dot(x, y, color) {
    x = mod(floor(x), width);
    y = floor(y);
    if (y < 0 || y >= height) return;
    const i = (y * width + x) * 4, v = triplet(color);
    data[i] = v[0]; data[i + 1] = v[1]; data[i + 2] = v[2]; data[i + 3] = 255;
  }
  function bar(x, y, w, h, color) {
    x = floor(x); y = floor(y);
    for (let v = max(0, y); v < min(height, y + h); v++) {
      for (let u = x; u < x + w; u++) dot(u, v, color);
    }
  }
  function line(x, y, u, v, color) {
    x = round(x); y = round(y); u = round(u); v = round(v);
    const dx = abs(u-x), dy = -abs(v-y);
    const sx = x < u ? 1 : -1, sy = y < v ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      dot(x, y, color);
      if (x === u && y === v) break;
      const e = 2 * err;
      if (e >= dy) { err += dy; x += sx; }
      if (e <= dx) { err += dx; y += sy; }
    }
  }
  draw({dot, bar, line, width, height});
  layer.ctx.putImageData(image, 0, 0);
  return layer;
}

/* Variable-width stones, but exactly one repeat's worth per course.
 * An independent perturbation on each JOINT, not on each stone's width:
 * the right face of one stone remains the left boundary of the next.
 */
function course(seed, row, n, width, mason) {
  const pitch = width / n;
  const offset = floor((row & 1) * pitch * .53);
  const joint = i => offset + floor(i * pitch) +
    (hash32(seed, row, mod(i, n)) % 5) - 2;
  for (let i = 0; i < n; i++) {
    const x = joint(i), w = joint(i + 1) - x;
    mason(x, w, hash32(seed ^ 0x58d1, row, i));
  }
}

function masonry(d, die, seed) {
  const s = P[die.body], a = P[die.accent];
  const old = die.mode === 'crypt', smooth = die.mode === 'vein';
  const small = die.mode === 'cobble';
  const rows = small ? 8 : old ? 8 : 4;
  const h = HEIGHT / rows, count = small ? 10 : old ? 7 : 5;
  d.bar(0, 0, WIDTH, HEIGHT, s[0]);
  for (let j = 0; j < rows; j++) {
    course(seed, j, count, WIDTH, (left, width, k) => {
      const y = j * h, x = left + 1, w = width - 1;
      const face = smooth ? 2 + (k % 3 === 0 ? 1 : 0) : 1 + (k % 5 < 3 ? 1 : 0);
      // Shoulders clipped at the four corners. A hard square course in
      // the upper keep has only a single chipped corner, not a cartoon
      // highlight running around every brick.
      const shoulder = small ? 2 : 1;
      d.bar(x, y+2, w, h-4, s[face]);
      d.bar(x+shoulder, y+1, w-shoulder-1, h-2, s[face]);
      d.bar(x+1, y+h-2, w-2, 1, s[max(0, face-1)]);
      d.bar(x+w-1, y+3, 1, h-5, s[1]);
      const gleam = min(w-3, 2 + ((k >>> 5) % max(3, w-4)));
      d.bar(x+2, y+1, gleam, 1, s[min(4, face+1)]);
      d.dot(x, y+2, s[face+1]);
      if (small) {
        d.bar(x+2, y+2, max(1, gleam>>1), 1, P.slate[3]);
        if ((k & 7) === 1) d.bar(x+w-3, y+h-2, 2, 1, P.water[3]);
      } else {
        // Shallow pitching from the mason's toothed chisel.
        for (let i = 0; i < (smooth ? 2 : 4); i++) {
          const m = hash32(k, i, 0xde);
          const px = x+2+(m % max(1,w-5)), py = y+3+((m>>>12) % (h-5));
          d.bar(px, py, 1+(m>>>21)%3, 1, s[(m & 16) ? face : max(0,face-1)]);
        }
      }
      if (!smooth && !small && ((k>>>2) & 3) === 1) {
        const u = x+floor(w*.59);
        d.line(u, y+1, u-2, y+4, s[1]);
        d.line(u-2, y+4, u, y+5, s[1]);
        d.line(u, y+5, u-2, y+7, s[1]);
        d.dot(u-1, y+3, s[3]);
      }
      if (old && (k&3) !== 0) {
        const u = x+(k>>>17)%(w-2);
        d.bar(u, y+1, 2, 2, P.moss[1]);
        d.bar(u+1, y+3, 1, 1+((k>>>23)&3), P.teal[1]);
        if ((k&7) === 3) d.dot(u+1, y+4, a[3]);
      }
      if (smooth && (k&3) !== 2) {
        const v = y+4+((k>>>7)&3);
        d.line(x+1, v+4, x+floor(w*.36), v+2, s[face-1]);
        d.line(x+floor(w*.36), v+2, x+floor(w*.63), v+2, s[face-1]);
        d.line(x+floor(w*.63), v+2, x+w-2, v-2, s[face-1]);
        d.bar(x+floor(w*.45), v+1, max(1,w>>3), 1, s[face+1]);
      }
    });
  }
}

function stratigraphy(d, die, seed) {
  const earth = die.mode === 'earth', r = P[die.body];
  d.bar(0, 0, WIDTH, HEIGHT, r[1]);
  // Horizons are periodic functions of x. A change of course elevation
  // uncovers a thin ribbon of shale, rather than sliding the entire tile.
  for (let j=0; j<8; j++) {
    const phi = (hash32(seed, j)&255) / 256;
    for (let x=0; x<WIDTH; x++) {
      const t = x/WIDTH*2*Math.PI;
      const v = floor(1.7*Math.sin(2*t+phi*6.28) + .8*Math.sin(5*t+phi*3.14));
      const y = mod(j*8+v, HEIGHT);
      d.dot(x,y,r[0]);
      d.dot(x,mod(y+1,HEIGHT),r[2]);
      if (((x+9*j)%23)<13) d.dot(x,mod(y+2,HEIGHT),r[2]);
    }
  }
  for (let i=0; i<106; i++) {
    const k=hash32(seed,i,0x8c91), x=k%WIDTH, y=(k>>>9)%HEIGHT;
    const len=2+(k>>>17)%7, shade=1+(k>>>26)%3;
    d.bar(x,y,len,1,r[shade]);
    if (len>5) {
      d.bar(x+1,y-1,len-3,1,earth ? P.stone[2] : r[3]);
      d.bar(x+2,y+1,len-2,1,r[0]);
    }
  }
  if (!earth) return;
  // Exposed hair roots. Branches diverge from the actual fork, with a
  // single pale cut face where the wet bank broke away.
  for (let i=0;i<9;i++) {
    const k=hash32(seed, i, 0x10af);
    const x=k%WIDTH, y=(k>>>13)%HEIGHT, sign=k&256?1:-1;
    d.line(x,y,x-sign,y+3,P.timber[3]);
    d.line(x-sign,y+3,x+sign*3,y+7,P.timber[2]);
    d.line(x+sign*3,y+7,x+sign*2,y+12,P.timber[2]);
    d.line(x+sign,y+5,x-sign*3,y+8,P.timber[3]);
    d.dot(x,y,P.moss[4]);
  }
}

function boards(d, die, seed) {
  const r=P[die.body];
  d.bar(0,0,WIDTH,HEIGHT,r[0]);
  for (let j=0;j<8;j++) {
    const y=j*8;
    course(seed,j,3,WIDTH,(left,width,k)=>{
      const x=left+1, w=width-1, end=x+w;
      d.bar(x,y,w,7,r[1+(k&1)]);
      d.bar(x+1,y,w-2,1,r[3]);
      d.bar(x+1,y+6,w-3,1,r[1]);
      const knot=x+floor(w*.42);
      d.line(x+1,y+3,knot-4,y+3,r[2]);
      d.line(knot-4,y+3,knot-1,y+1,r[2]);
      d.bar(knot,y+1,4,1,r[2]);
      d.line(knot+4,y+1,knot+8,y+3,r[2]);
      d.line(knot+8,y+3,end-2,y+4,r[2]);
      d.bar(knot-1,y+3,5,1,r[0]);
      d.dot(knot-1,y+4,r[3]);
      d.line(knot+2,y+5,end-6,y+5,r[1]);
      for (const u of [x+2,end-3]) {
        d.bar(u,y+2,2,2,P.iron[0]);
        d.dot(u,y+2,P.iron[3]);
      }
    });
  }
}

function ironwork(d, die, seed) {
  const r=P.iron;
  d.bar(0,0,WIDTH,HEIGHT,r[0]);
  for (let j=0;j<4;j++) course(seed,j,4,WIDTH,(left,width,k)=>{
    const y=j*16,x=left+1,w=width-1;
    d.bar(x,y+1,w,14,r[1]);
    d.bar(x+1,y+1,w-2,1,r[3]);
    d.bar(x,y+2,1,11,r[2]);
    d.bar(x+2,y+13,w-4,1,P.lead[1]);
    // A pressed lozenge, not a field of shiny, equally spaced dots.
    const mid=x+(w>>1);
    d.line(mid-5,y+8,mid,y+4,r[2]);d.line(mid,y+4,mid+5,y+8,r[2]);
    d.line(mid+5,y+8,mid,y+11,r[0]);d.line(mid,y+11,mid-5,y+8,r[0]);
    d.bar(mid-2,y+7,5,1,P.lead[2]);
    for (const u of [x+3,x+w-5]) {
      d.bar(u,y+4,2,3,r[0]);
      d.bar(u,y+4,2,1,r[3]);
      d.dot(u,y+5,(k&1)?P.brass[2]:r[2]);
    }
  });
}

function facePlate(die, seed) {
  return cut(WIDTH, HEIGHT, d => {
    switch (die.mode) {
      case 'board': boards(d,die,seed); break;
      case 'plate': ironwork(d,die,seed); break;
      case 'earth': case 'strata': stratigraphy(d,die,seed); break;
      default: masonry(d,die,seed);
    }
  });
}

function coping(die, seed) {
  const face=P[die.body], lip=P[die.lip], accent=P[die.accent];
  return cut(WIDTH,CROWN,d=>{
    const earth=die.mode==='earth', shale=die.mode==='strata';
    const board=die.mode==='board', metal=die.mode==='plate';
    const polished=die.mode==='vein';
    const small=die.mode==='cobble';
    const n=earth?18:shale?12:small?11:board?4:metal?5:7;
    course(seed,1,n,WIDTH,(x,w,k)=>{
      if (earth || shale) {
        const depth=earth?3+(k&3):3+((k>>3)&1);
        d.bar(x,0,w,depth,lip[2]);
        d.bar(x+1,0,w-1,1,lip[3]);
        d.bar(x+1,1,max(1,w-3),1,lip[4]);
        d.bar(x+1,depth-1,w-2,1,face[1]);
        if (earth) {
          d.dot(x+w-2,depth,lip[2]);d.dot(x+w-2,depth+1,lip[1]);
          d.line(x+1,depth-1,x+3,depth+2,P.timber[3]);
          if ((k&7)===0) d.dot(x+2,0,P.mist[4]);
        } else {
          d.bar(x+1,depth,max(1,w-4),1,face[0]);
          d.dot(x+2,2,lip[5]);
        }
      } else if (board) {
        d.bar(x,0,w,6,face[2]);d.bar(x+1,0,w-2,1,face[4]);
        d.bar(x,1,w-1,1,face[3]);d.bar(x+2,3,w-5,1,face[1]);
        d.bar(x+3,3,5,1,face[3]);d.bar(x,5,w,1,face[0]);
        d.bar(x,0,1,5,face[0]);
        d.dot(x+3,1,P.iron[4]);d.dot(x+3,2,P.iron[0]);
      } else {
        const h=small?5:metal?5:7;
        d.bar(x,0,w,h,face[1]);
        d.bar(x+1,0,w-2,1,lip[4]);
        d.bar(x+1,1,w-1,1,lip[3]);
        d.bar(x+2,2,w-3,small?1:2,lip[2]);
        d.bar(x+2,2,1+(k>>>12)%max(1,w-4),1,lip[3]);
        d.bar(x+1,h-2,w-2,1,face[2]);
        d.bar(x,h-1,w,1,face[0]);
        d.dot(x+w-2,1,lip[2]);
        if ((k&3)===1) d.bar(x+1,0,min(w-2,3),1,polished?accent[4]:lip[5]);
        if (metal) {
          d.bar(x+w-5,1,2,2,P.iron[0]);d.dot(x+w-5,1,P.brass[4]);
        }
        if (polished) {
          d.bar(x+1,4,w-2,1,P.brass[2]);
          d.bar(x+2,4,max(1,(w-4)>>1),1,P.brass[3]);
        }
        if (die.mode==='crypt' && ((k>>>2)&1)) {
          d.bar(x+2,h-1,3,1,P.teal[1]);d.dot(x+3,h,P.water[3]);
        }
      }
    });
  });
}

export function createMaterialBook(resources) {
  const caches=resources?.caches;
  if (caches?.has(BOOK)) return caches.get(BOOK);
  const book={
    faces:new Map(), traps:new Map(), patterns:new WeakMap(),
    dispose() {
      this.faces.clear();this.traps.clear();this.patterns=new WeakMap();
      if (caches?.get(BOOK)===this) caches.delete(BOOK);
    }
  };
  caches?.set(BOOK,book);
  return book;
}

function material(book,key) {
  let entry=book.faces.get(key);
  if (entry) return entry;
  const die=dies[key], seed=hash32(0x5acb,key);
  entry={key,body:facePlate(die,seed),crown:coping(die,seed^0x4291)};
  book.faces.set(key,entry);
  return entry;
}

function facePattern(ctx,book,m) {
  let cache=book.patterns.get(ctx);
  if (!cache) book.patterns.set(ctx,cache=new Map());
  let p=cache.get(m.key);
  if (!p) {
    p=ctx.createPattern(m.body.canvas,'repeat');
    if (!p) throw new Error(`Cannot make terrain pattern "${m.key}"`);
    cache.set(m.key,p);
  }
  return p;
}

function limits(b) {
  if (!b) return FULL;
  return {
    x:b.x??b.left,y:b.y??b.top,
    right:b.right??(b.x+b.w),bottom:b.bottom??(b.y+b.h)
  };
}

// Integer sample domain of a continuous half-open interval. Exactly one
// side of a shared boundary owns a pixel whose centre lies on it.
const pix = u => ceil(u-.5);
const px = p => Array.isArray(p)?p[0]:p.x;
const py = p => Array.isArray(p)?p[1]:p.y;

function extent(points) {
  let x=Infinity,y=Infinity,r=-Infinity,b=-Infinity;
  for (const p of points) {
    x=min(x,px(p));r=max(r,px(p));y=min(y,py(p));b=max(b,py(p));
  }
  return {x,y,w:r-x,h:b-y};
}

/*
 * Emit maximal adjacent column runs of equal top and bottom. Sampling
 * the full original polygon (NOT one already cut to the chunk bounds)
 * preserves the y phase of the coping at a horizontal chunk boundary.
 *
 * Rectilinear floor spans ordinarily collapse to one fillRect. Concave
 * hazard boundaries can yield several disjoint intervals in one column.
 */
function scan(points,bounds,clip,emit) {
  if (!points?.length || bounds.y>=clip.bottom || bounds.y+bounds.h<=clip.y) return;
  const l=pix(max(clip.x,bounds.x)),r=pix(min(clip.right,bounds.x+bounds.w));
  if (l>=r) return;
  const top=pix(clip.y),bottom=pix(clip.bottom);
  const ys=[];
  let start=l, yt=0, yb=0, live=false;
  function flush(x) {
    if (live) {
      const a=max(top,yt),b=min(bottom,yb);
      if (a<b) emit(start,x,yt,yb,a,b);
      live=false;
    }
  }
  for (let x=l;x<r;x++) {
    ys.length=0;
    const u=x+.5;
    for (let i=0,j=points.length-1;i<points.length;j=i++) {
      const a=points[j],b=points[i],ax=px(a),bx=px(b);
      if ((ax<=u && u<bx) || (bx<=u && u<ax)) {
        const ay=py(a);
        ys.push(ay+(py(b)-ay)*((u-ax)/(bx-ax)));
      }
    }
    if (ys.length===2) {
      const a=pix(min(ys[0],ys[1])),b=pix(max(ys[0],ys[1]));
      if (live && yt===a && yb===b) continue;
      flush(x);
      if (a<b) { live=true; start=x; yt=a; yb=b; }
    } else {
      flush(x);
      ys.sort((a,b)=>a-b);
      for (let j=1;j<ys.length;j+=2) {
        const a=pix(ys[j-1]),b=pix(ys[j]),at=max(top,a),end=min(bottom,b);
        if (at<end) emit(x,x+1,a,b,at,end);
      }
    }
  }
  flush(r);
}

// Copy an equal-sized region of an engraved strip with horizontal repeat.
// No stretch to fit ledge width, head height or the tail of a chunk.
function strip(ctx,sheet,x,right,y,sy,h,origin=0) {
  if (h<=0) return;
  while (x<right) {
    const u=mod(x-origin,sheet.width);
    const w=min(right-x,sheet.width-u);
    ctx.drawImage(sheet.canvas,u,sy,w,h,x,y,w,h);
    x+=w;
  }
}

function paintBlock(ctx,book,t,clip) {
  if (!t || !(t.layer&terrainMask) || t.owner || t.sensor ||
      (t.kind!=='profile' && t.kind!=='solid' && t.kind!=='ledge')) return;
  const bounds=t.bounds;
  if (!bounds || bounds.w<=0 || bounds.h<=0 || bounds.x>=clip.right ||
      bounds.x+bounds.w<=clip.x || bounds.y>=clip.bottom || bounds.y+bounds.h<=clip.y) return;
  const m=material(book,dieFor(t)),p=facePattern(ctx,book,m);
  const ledge=t.kind==='ledge';
  const dressed=!t.top || t.top.normal.y<-.12;
  const edge=P[dies[m.key].body][0];
  ctx.fillStyle=p;
  scan(t.polygon,bounds,clip,(x,r,top,base,a,b)=>{
    ctx.fillRect(x,a,r-x,b-a);
    if (dressed) {
      const end=min(b,top+CROWN);
      strip(ctx,m.crown,x,r,a,a-top,end-a);
    }
    if (ledge && base===b && base-top>2) {
      ctx.fillStyle=edge;
      ctx.fillRect(x,b-1,r-x,1);
      ctx.fillStyle=p;
    }
  });
}

export function paintTerrainPatch(ctx,book,tiles,localBounds) {
  if (!tiles?.length) return;
  const clip=limits(localBounds);
  ctx.save();
  try {
    ctx.imageSmoothingEnabled=false;
    for (const t of tiles) paintBlock(ctx,book,t,clip);
  } finally {
    ctx.restore();
  }
}

/* ------------------ The gaoler's floor furniture ------------------
 *
 * A hazard field is painted only INSIDE its authored volume. A spike's
 * white edge can glint, but the damaging bed doesn't grow or slide back
 * and forth independently of its sensor. Drowning and fall sensors are
 * purposely unpainted: the water and real absence of floor identify them.
 */

function trapKind(s) {
  const name=String(s.kind??s.type??'').toLowerCase();
  if (/abyss|void|pitfall|killplane|fallplane|deathplane|outofbounds|drown|undertow|water|current/.test(name))
    return 'none';
  if (/spik|thorn|pike|lance|stake|caltrop|portcullis/.test(name)) {
    return /thorn|briar|root/.test(name)?'briar':'pikes';
  }
  if (/burn|flame|kiln|furnace|fire|ember|vent|lava/.test(name)) return 'kiln';
  if (/gear|saw|wheel|cog/.test(name)) return 'cutter';
  if (/glass|shard|crystal/.test(name)) return 'shards';
  if (/blade|tooth|teeth|razor|iron/.test(name)) return 'pikes';
  // An unillustrated gameplay sensor is not permission to invent an
  // obstacle. The mechanism or water painter may already depict it.
  return 'none';
}

function footing(d,w,h,r) {
  const y=h-5;
  d.bar(0,y,w,5,r[0]);d.bar(0,y,w,1,r[3]);
  d.bar(0,y+1,w,2,r[1]);
  for (let i=0;i<w;i+=8) {
    d.bar(i+1,y+1,5,1,r[2]);
    d.dot(i+6,y+1,r[4]);d.dot(i+6,y+2,r[0]);
    d.bar(i+1,y+4,4,1,r[1]);
  }
}

function spines(d,w,h,kind,k,phase) {
  const glass=kind==='shards',natural=kind==='briar';
  const r=natural?P.moss:glass?P.cobalt:P.iron;
  const light=natural?P.bone:glass?P.amethyst:P.silver;
  const mount=max(0,h-min(5,max(1,h>>2)));
  if (h>=8) footing(d,w,h,natural?P.timber:glass?P.lead:P.iron);
  else d.bar(0,h-1,w,1,r[1]);
  for (let i=0;i<8;i++) {
    const q=hash32(k,i),step=w/8,x=floor(i*step);
    const head=x+floor(step*.5), lean=natural?-3+(q%5):glass?(i&1?3:-3):1;
    const height=max(1,mount-((i&1)?min(4,max(0,mount>>2)):0));
    for (let j=0;j<height;j++) {
      const u=(j+.5)/height,y=mount-height+j;
      const mid=round(head+(1-u)*(natural?lean*(1-u):lean));
      const a=floor(u*(natural?3:glass?4:2.8)),b=ceil(u*(glass?2:2.5));
      d.bar(mid-a,y,1+a+b,1,r[0]);
      if (j>0) {
        d.bar(mid-a+1,y,max(1,a),1,r[3]);
        if (b>1) d.bar(mid+1,y,b-1,1,r[2]);
        if (u<.83) d.dot(mid-a,y,light[u<.22?5:4]);
        if (glass && (j+(q&3))%6===0) d.bar(mid-a+1,y,max(1,a),1,P.teal[3]);
      } else d.dot(mid,y,light[4]);
      if (natural && j===floor(height*.5)) {
        d.line(mid+1,y+1,mid+4,y-3,P.timber[2]);
        d.dot(mid+4,y-3,P.bone[3]);
      }
    }
    if (!natural && !glass && h>=9) {
      d.bar(head-3,mount-2,7,2,P.lead[1]);
      d.bar(head-2,mount-2,5,1,P.brass[3]);
      d.dot(head-1,mount-2,P.brass[4]);
    }
    if (!natural && phase===(q&7) && height>=7) {
      const cy=mount-height+2;
      d.bar(head+lean-1,cy,3,1,light[4]);
      d.dot(head+lean,cy-1,light[5]);
    }
  }
}

function furnaces(d,w,h,k,phase) {
  footing(d,w,h,P.iron);
  const base=max(1,h-4),r=P.furnace;
  for (let i=0;i<w;i+=8) {
    const q=hash32(k,i),cycle=mod(phase+(q&7),8);
    const fire=max(1,floor(base*(.52+.46*Math.sin(cycle*Math.PI/8))));
    d.bar(i+1,base-1,6,2,P.iron[0]);
    for (let j=0;j<fire;j++) {
      const u=j/fire,y=base-fire+j,dx=round((1-u)*Math.sin((phase+i/8)*.78)*2);
      const mid=i+4+dx,wide=1+floor(u*2.8);
      d.bar(mid-wide+1,y,wide*2-1,1,r[j===0?2:3]);
      if (j>fire*.24) d.bar(mid-1,y,2,1,r[4]);
      if (j>fire*.69) d.dot(mid,y,P.ember[5]);
    }
    d.bar(i,base,2,3,P.iron[2]);d.dot(i,base,P.iron[4]);
  }
}

function wheels(d,w,h,k,phase) {
  const rad=max(2,min(14,floor(h*.48)));
  const pitch=2*rad+4, count=max(1,round(w/pitch));
  const r=P.iron,br=P.brass;
  d.bar(0,h-3,w,3,P.lead[1]);
  for (let i=0;i<count;i++) {
    const cx=floor((i+.5)*w/count),cy=h-1-rad;
    const sense=(i&1)?-1:1;
    for (let y=-rad;y<=rad;y++) for (let x=-rad;x<=rad;x++) {
      const dist2=x*x+y*y;
      if (dist2>rad*rad) continue;
      const angle=Math.atan2(y,x);
      const tooth=mod((angle/(2*Math.PI)*10)+sense*phase/8,1);
      if (dist2>(rad-2)**2 && tooth>.61) continue;
      const lit=x*.62+y;
      let col=r[lit<0?3:2];
      if (dist2>(rad-1.5)**2) col=r[lit<0?5:1];
      else if (dist2<(rad*.71)**2) {
        col=tooth<.32?r[2]:P.lead[0];
        if (dist2<(rad*.26)**2) col=br[lit<0?4:2];
      }
      d.dot(cx+x,cy+y,col);
    }
    d.dot(cx,cy,r[0]);
  }
}

function trapSheet(book,kind,height,seed,phase,flipped) {
  const h=clamp(height,1,64),w=96;
  // Eight clock states, two dies. Do not make a canvas per hazard tick.
  const k=seed&1,key=`${kind}:${h}:${k}:${phase}:${flipped?1:0}`;
  let sheet=book.traps.get(key);
  if (sheet) {
    book.traps.delete(key);
    book.traps.set(key,sheet);
    return sheet;
  }
  sheet=cut(w,h,d=>{
    if (kind==='kiln') furnaces(d,w,h,k,phase);
    else if (kind==='cutter') wheels(d,w,h,k,phase);
    else spines(d,w,h,kind,k,phase);
  });
  if (flipped) {
    const reversed=makeLayer(w,h);
    reversed.ctx.translate(0,h);
    reversed.ctx.scale(1,-1);
    reversed.ctx.drawImage(sheet.canvas,0,0);
    sheet=reversed;
  }
  if (book.traps.size>=96) book.traps.delete(book.traps.keys().next().value);
  book.traps.set(key,sheet);
  return sheet;
}

function rectangle(b) {
  let x,y,w,h;
  if (Array.isArray(b)) [x,y,w,h]=b;
  else {
    x=b?.x??b?.left;y=b?.y??b?.top;
    w=b?.w??b?.width??(b?.right-x);h=b?.h??b?.height??(b?.bottom-y);
  }
  if (![x,y,w,h].every(Number.isFinite) || w<=0 || h<=0) return null;
  return {x,y,w,h};
}

function corners(b) {
  return [{x:b.x,y:b.y},{x:b.x+b.w,y:b.y},
    {x:b.x+b.w,y:b.y+b.h},{x:b.x,y:b.y+b.h}];
}

export function paintHazard(ctx,book,hazardSpec,tick=0) {
  if (!hazardSpec) return;
  const hazard=hazardSpec.spec??hazardSpec;
  if (hazard.enabled===false || hazard.visible===false || hazard.art===false) return;
  const kind=trapKind(hazard);
  if (kind==='none') return;
  const poly=hazardSpec.polygon??hazard.polygon??hazard.points;
  const b=poly?.length>=3?extent(poly):rectangle(hazard.bounds??hazard);
  if (!b || !(b.w>0 && b.h>0)) return;
  const top=pix(b.y),base=pix(b.y+b.h),h=base-top;
  if (h<=0) return;
  const seed=hash32(hazard.id??kind);
  const phase=mod(floor(tick/(kind==='kiln'?4:kind==='cutter'?3:9))+(seed&7),8);
  const flipped=hazard.mount==='ceiling' || hazard.facing==='down' ||
    hazard.direction==='down' || hazard.flipY===true;
  const sheet=trapSheet(book,kind,h,seed,phase,flipped);
  const origin=pix(b.x);
  // For deep volumes the teeth begin at the dangerous lip. The rest of
  // the shaft is not a sixty-pixel pike scaled to four hundred pixels.
  const first=flipped?base-sheet.height:top, last=first+sheet.height;
  const points=poly?.length>=3?poly:corners(b);
  ctx.save();
  try {
    ctx.imageSmoothingEnabled=false;
    scan(points,b,FULL,(x,r,yt,yb,a,end)=>{
      const y=max(first,a),stop=min(last,end);
      strip(ctx,sheet,x,r,y,y-first,stop-y,origin);
    });
  } finally {
    ctx.restore();
  }
}