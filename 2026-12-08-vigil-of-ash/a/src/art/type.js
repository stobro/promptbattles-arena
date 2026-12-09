import { defineCel, getFrame, stamp } from './loom.js';

/*
 * Three hands from the royal scriptorium:
 *   small       a punched copper matrix, 5-pixel body on an 8-pixel line
 *   blackletter a cut-quill hand, 10-pixel body on a 13-pixel line
 *   initial     an illuminated versal in a 17-pixel case
 *
 * Coordinates to inkText are the top of the line and its alignment pin.
 * Options: {align:'left'|'center'|'right', ramp, color, shadow, alpha,
 *           scale, tracking, leading}. 'color' may be an opaque hex or a
 * palette swatch. 'ramp' retains the lettering's multiple nib values.
 * shadow:false removes the usual one-pixel lower shadow. Glyph bearings,
 * line breaks, metrics and imprint do not depend on a system font.
 *
 * drawWordmark's pin is TOP CENTRE. The ordinary variant is 'splitBell';
 * 'compact' is a separately inked title for a narrow portrait. An object
 * {variant,alpha,scale,maxWidth} fits either cut without changing aspect.
 */

const ROOT='type/';
const {max,min,floor,round,ceil}=Math;
const ID=(family,ch)=>`${ROOT}${family}/${ch.codePointAt(0).toString(16)}`;
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);

/* Rows delimited with slashes. Leading bearings inside these rows are
 * intentional: in particular 1, I and the two slashes register differently.
 * Lower case in the small face has real ascenders; short control legends
 * needn't resort to spaced capitals to be legible. */
const matrix={
  A:'.##./#..#/####/#..#/#..#', B:'###./#..#/###./#..#/###.',
  C:'.###/#.../#.../#.../.###', D:'###./#..#/#..#/#..#/###.',
  E:'####/#.../###./#.../####', F:'####/#.../###./#.../#...',
  G:'.###/#.../#.##/#..#/.###', H:'#..#/#..#/####/#..#/#..#',
  I:'###/.#./.#./.#./###', J:'..##/...#/...#/#..#/.##.',
  K:'#..#/#.#./##../#.#./#..#', L:'#.../#.../#.../#.../####',
  M:'#...#/##.##/#.#.#/#...#/#...#', N:'#..#/##.#/#.##/#..#/#..#',
  O:'.##./#..#/#..#/#..#/.##.', P:'###./#..#/###./#.../#...',
  Q:'.##./#..#/#..#/#.##/.###', R:'###./#..#/###./#.#./#..#',
  S:'.###/#.../.##./...#/###.', T:'#####/..#../..#../..#../..#..',
  U:'#..#/#..#/#..#/#..#/.##.', V:'#...#/#...#/.#.#./.#.#./..#..',
  W:'#...#/#...#/#.#.#/##.##/#...#', X:'#..#/#..#/.##./#..#/#..#',
  Y:'#...#/.#.#./..#../..#../..#..', Z:'####/...#/..#./.#../####',
  a:'..../.##./...#/.###/.###', b:'#.../#.../###./#..#/###.',
  c:'.../.##/#../#../.##', d:'...#/...#/.###/#..#/.###',
  e:'..../.##./####/#.../.###', f:'.##/.#./###/.#./.#.',
  g:'..../.###/#..#/.###/...#/.##.', h:'#.../#.../###./#..#/#..#',
  i:'#/./#/#/#', j:'..#/.../..#/..#/#.#/.#.',
  k:'#../#.#/##./##./#.#', l:'##./.#./.#./.#./..#',
  m:'...../...../####./#.#.#/#.#.#', n:'..../..../###./#..#/#..#',
  o:'..../.##./#..#/#..#/.##.', p:'..../###./#..#/###./#.../#...',
  q:'..../.###/#..#/.###/...#/...#', r:'.../.../###/#../#..',
  s:'..../.###/##../..##/###.', t:'.#./###/.#./.#./..#',
  u:'..../..../#..#/#..#/.###', v:'...../...../#...#/.#.#./..#..',
  w:'...../...../#...#/#.#.#/.#.#.', x:'.../.../#.#/.#./#.#',
  y:'..../..../#..#/.###/...#/.##.', z:'.../.../###/.#./###',
  0:'.##./#..#/#..#/#..#/.##.',1:'.#./##./.#./.#./###',
  2:'###./...#/.##./#.../####',3:'###./...#/.##./...#/###.',
  4:'#..#/#..#/####/...#/...#',5:'####/#.../###./...#/###.',
  6:'.##./#.../###./#..#/.##.',7:'####/...#/..#./.#../.#..',
  8:'.##./#..#/.##./#..#/.##.',9:'.##./#..#/.###/...#/.##.',
  '.':'././././#',',':'../../../../.#/#.',':':'./#/./#/.',
  ';':'../.#/../.#/#.','!':'#/#/#/./#','?':'##./..#/.#./.../.#.',
  '-':'.../.../###/.../...','–':'..../..../####/..../....',
  '—':'....../....../######/....../......','_':'..../..../..../..../####',
  '+':'.../.#./###/.#./...','=':'.../###/.../###/...',
  '/':'...#/..#./..#./.#../#...', '\\':'#.../.#../.#../..#./...#',
  '(':' .#/#./#./#./.#'.trim(),')':'#./.#/.#/.#/#.',
  '[':'##/#./#./#./##',']':'##/.#/.#/.#/##',
  '<':'..#/.#./#../.#./..#','>':'#../.#./..#/.#./#..',
  "'":'.#/#./../../..','’':'.#/#./../../..','‘':'.#/#./../../..',
  '"':'#.#/#.#/.../.../...','&':'.#../#.#./.#../#.#./.###',
  '%':'#..# /..#./.#../#..#'.replace(' ',''),
  '*':'...../#.#.#/.###./.#.#./.....','|':'#/#/#/#/#',
  '#':'.#.#/####/.#.#/####/.#.#',
  '·':'././#/./.','…':'...../...../...../...../#.#.#',
  '↑':'..#../.###./#.#.#/..#../..#..',
  '↓':'..#../..#../#.#.#/.###./..#..',
  '←':'..#../.#.../#####/.#.../..#..',
  '→':'..#../...#./#####/...#./..#..',
  '↖':'####./##.../#.#../#..#./....#',
  '↗':'.####/...##/..#.#/.#..#/#....',
  '↙':'....#/#..#./#.#../##.../####.',
  '↘':'#..../.#..#/..#.#/...##/.####',
  '×':'...../.#.#./..#../.#.#./.....',
  '◆':'..#../.###./#####/.###./..#..',
  '◇':'..#../.#.#./#...#/.#.#./..#..',
  '♥':'.#.#./#####/#####/.###./..#..',
  '♪':'..##/..#./..#./###./##..',
  '□':'#####/#...#/#...#/#...#/#####',
  '△':'..#../.#.#./.#.#./#...#/#####',
  '○':'.###./#...#/#...#/#...#/.###.'
};

// The chapter hand. Uprights terminate at DIFFERENT heights. The tiny
// white gaps between strokes in m, n, u and w are not interchangeable:
// the overhead join on n must remain distinct from the foot join on u.
const quill={
  A:'...##../..####./.#..##./##..##./##..##./######./##..##./#...##./##..###',
  B:'.####../##..##./.#..##./.#.##../.####../##..##./.#...##/.#..##./#####..',
  C:'...###./..##..#/.##..#./##...../##...../##...../.##...#/.##..#./..###..',
  D:'.####../##..##./.#...##/.#...##/.#...##/##...##/.#...##/.#..##./#####..',
  E:'..#####/.##...#/##..#../##.##../####.../##.##../##....#/.##..#./..###..',
  F:'..#####/.##...#/##..#../.#.##../.####../.#.##../.#...../.#...../###....',
  G:'...###../..##..#./.##..#../##....../##..####/##....#./.##...#./..##.##./...###..',
  H:'.##..##/##..##./.#..##./.#..##./.#####./##..##./.#..##./.#..##./###..##',
  I:'.####/##..#/..##./..##./..##./.##../.##../.##.#/####.',
  J:'..####/.##..#/...##./...##./...##./...##./...##./#.##../.##....',
  K:'.##..##/##..##./.#.##../.###.../.####../##..##./.#..##./.#...##/###..##',
  L:'.###.../##.##../.#..#../.#...../.#...../##...../.#...#./.#..###/####..#',
  M:'.##...##./##.#.####/.##.#..##/.##.#..##/.##.#..##/###.#..##/.##.#..##/.##.#..##/###....##',
  N:'.##..##/####..#/.###..#/.#.##.#/.#.##.#/##..###/.#..###/.#...##/###...#',
  O:'...##../..####./.##..##/##...##/##...##/##...##/.##..##/.####../..##...',
  P:'.####../##..##./.#...##/.#...##/.#..##./#####../.#...../.#...../###....',
  Q:'...##.../..####../.##..##./##...##./##...##./##...##./.##.##../.####.../..##.###',
  R:'.####../##..##./.#...##/.#..##./.####../##.##../.#..##./.#..##./###..##',
  S:'...####/..##..#/.##..#./.###.../..####./....###/#....##/##..##./.####..',
  T:'####.###/#..###.#/...##.../...##.../...##.../..###.../...##.../...##.#./..####..',
  U:'.##..##/##..##./.#..##./.#..##./.#..##./##..##./##..##./.##.##./..##.##',
  V:'.##...##/####..#./.##...#./.##..#../.##..#../.##..#../..###.../..###.../...#....',
  W:'.##.....##/##..##..#./.#..##..#./.#..##..#./##..##..#./##..##..#./.##.##.#../..##.##.../...#..#...',
  X:'##...##/.##..#./..###../..###../...#.../..###../.##.##./.#..##./##...##',
  Y:'.##...##/####..#./.##..#../..####../...##.../...##.../...##.../...##.#./..####..',
  Z:'.######/##...##/#...##./...##../..##.../.##..../##....#/##..###/.###..#',
  a:'....../....../..##../.#.##./#..##./.####./##.##./##.##./.##.##',
  b:'.##.../##..../.##.../.####./.##.##/.##.##/.##.##/##..##/.####.',
  c:'...../...../..##./.#.##/##..#/##.../##.../.##.#/..##.',
  d:'...##./..##../...##./..####/.##.##/##..##/##..##/.##.##/..###.',
  e:'...../...../..##./.#.##/##..#/####./##.../.##.#/..##.',
  f:'...##/..#.#/.##../.##../####./.##../.##../.##../##.../.#...',
  g:'....../....../..####/.##.##/##..##/.##.##/..###./.##.../..####/#...##/.####.',
  h:'.##.../##..../.##.../.##.#./.#####/.##.##/.##.##/.##.##/##..##/....#.',
  i:'.#./.#./.../.#./##./.#./.#./.#./..#',
  j:'..#./..#./..../..#./.##./..#./..#./..#./..#./#.#./.#..',
  k:'.##.../##..../.##.../.##.##/.#.##./.###../.####./.##.##/##...#',
  l:'.##/##./.#./.#./.#./.#./.#./.#./..#',
  m:'........./........./.#..#..#./##.##.##./.##.##.##/.##.##.##/.##.##.##/.##.##.##/##..#...#',
  n:'....../....../.#..#./##.##./.##.##/.##.##/.##.##/.##.##/##...#',
  o:'....../....../..##../.####./##..##/##..##/##..##/.####./..##..',
  p:'....../....../.#..#./##.###/.##.##/.##.##/.##.##/.####./.##.../.##.../##....',
  q:'....../....../..##.#/.##.##/##..##/##..##/.##.##/..####/....##/....##/...##.',
  r:'...../...../.#.#./##.##/.##.#/.##../.##../.##../##...',
  s:'...../...../..###/.##.#/###../.###./...##/#..##/####.',
  t:'...../..#../.##../####./.##../.##../.##../.##.#/..##.',
  u:'....../....../.#..#./##.##./.##.##/.##.##/.##.##/.##.##/..##.#',
  v:'....../....../.#..#./##.###/.##..#/.##..#/.##.#./..##../...#..',
  w:'........./........./.#..#..#./##.##.###/.##.##..#/.##.##..#/.##.##.#./..##.##../...#..#..',
  x:'....../....../##..##/.##.#./..##../..##../.#.##./##.##./#...##',
  y:'....../....../.#..#./##.##./.##.##/.##.##/.##.##/..####/....##/#..##./.###..',
  z:'...../...../.####/##.##/..##./.##../##.../##.##/.###.',
  '0':'..##../.####./##..##/##..##/##..##/##..##/##..##/.####./..##..',
  '1':'..#./.##./###./.##./.##./.##./.##./.##./####',
  '2':'..##../.####./#..###/...##./..##../.##.../##..../##..##/.####.',
  '3':'.####./##..##/....##/...##./..###./....##/....##/#..##./.###..',
  '4':'...##./..###./.#.##./#..##./#..##./######/...##./...##./..####',
  '5':'.#####/.##.../.##.../.####./....##/....##/....##/#..##./.###..',
  '6':'...##./..##../.##.../#####./##..##/##..##/##..##/.####./..##..',
  '7':'######/#...##/...##./...##./..##../..##../.##.../.##.../.#....',
  '8':'..##../.####./##..##/.##.#./..###./.#..##/##..##/.####./..##..',
  '9':'..##../.####./##..##/##..##/.#####/....##/...##./..##../.##...'
};

const faces={small:new Map(),blackletter:new Map(),initial:new Map()};
const heights={small:8,blackletter:13,initial:20};
const spaces={small:2,blackletter:3,initial:5};
const aliasChar=new Map(Object.entries({
  '“':'"','”':'"','ʼ':'’','′':"'",'−':'-','‑':'-','‑':'-',
  '✕':'×','✧':'◇','♦':'◆','▲':'△','●':'○','◀':'←','▶':'→',
  '\u00a0':' ','\u2009':' ','\u2002':' ','\u2003':' '
}));

function faceOf(f){
  if(f==='initial'||f==='illuminated'||f==='versal')return 'initial';
  if(f==='blackletter'||f==='display'||f==='gothic')return 'blackletter';
  return 'small';
}
function glyph(rows){
  const width=rows.reduce((v,r)=>max(v,r.length),0);
  return {rows,w:width,h:rows.length};
}
for(const [ch,spec] of Object.entries(matrix)){
  const g=glyph(spec.split('/'));
  faces.small.set(ch,g);
  // Punctuation uses a slightly lower nib line in the chapter hand.
  if(!own(quill,ch))faces.blackletter.set(ch,glyph(['','','',...g.rows]));
}
for(const [ch,spec] of Object.entries(quill))faces.blackletter.set(ch,glyph(spec.split('/')));
for(const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789?'){
  faces.initial.set(ch,{w:17,h:18,letter:faces.blackletter.get(ch)});
}

function normalise(s){
  return String(s??'').replace(/\r\n?/g,'\n').replace(/\t/g,'    ')
    .normalize('NFD').replace(/[\u0300-\u036f]/g,'');
}
function character(f,ch){
  ch=aliasChar.get(ch)??ch;
  if(ch===' ')return ch;
  if(f==='initial')ch=ch.toUpperCase();
  return faces[f].has(ch)?ch:'?';
}

// Only pairs which actually approach a shared diagonal receive kerning.
// A negative bearing is not simulated by cropping either letter's ink.
const tight=new Set(['Ta','Te','To','Tr','Tu','Va','Vo','Wa','Wo','Ya','Yo',
  'Av','Aw','Ay','Fa','Fo','Pa','Ty','Ly','T’','’s']);
function lineMetrics(f,text,track=0,visit){
  let x=0,last='',count=0;
  for(const raw of text){
    const ch=character(f,raw);
    if(count++) x+=1+track;
    if(f==='blackletter'&&tight.has(last+ch))x-=1;
    if(ch===' ')x+=spaces[f];
    else{
      if(visit)visit(ch,x);
      x+=faces[f].get(ch).w;
    }
    last=ch;
  }
  return x;
}

export function measureTextPx(face,text){
  const f=faceOf(face);
  let width=0;
  for(const line of normalise(text).split('\n'))width=max(width,lineMetrics(f,line));
  return width;
}

export function wrapTextPx(face,text,width){
  const f=faceOf(face),limit=Number.isFinite(width)?max(1,width):Infinity;
  const output=[];
  for(const paragraph of normalise(text).split('\n')){
    let line='';
    for(const word of paragraph.split(/[\s]+/u).filter(Boolean)){
      const merged=line?line+' '+word:word;
      if(lineMetrics(f,merged)<=limit){line=merged;continue;}
      if(line){output.push(line);line='';}
      // On an unusually narrow screen a control name can be longer
      // than a line. Always consume at least one glyph, even if it alone
      // overhangs. No unbounded loop on a one-pixel viewport.
      for(const ch of word){
        if(line&&lineMetrics(f,line+ch)>limit){output.push(line);line='';}
        line+=ch;
      }
    }
    output.push(line);
  }
  return output;
}

function isInk(g,x,y){return g.rows[y]?.[x]==='#';}
function printLetter(p,g,face,colour,ramp,ox=0,oy=0){
  const small=face==='small';
  for(let y=0;y<g.h;y++){
    const row=g.rows[y];
    for(let x=0;x<row.length;x++){
      if(row[x]!=='#')continue;
      // A diamond nib has a lit upper-left edge and a half-tone on its
      // lower arris. Keep single-pixel counters and crossbars full value.
      let v=5;
      if(!small){
        const top=!isInk(g,x,y-1),left=!isInk(g,x-1,y);
        v=top?5:left?4:isInk(g,x,y+1)?3:4;
      }
      p.pixel(ox+x,oy+y,colour??`${ramp}:${v}`);
    }
  }
}
function initialCase(p,g,colour,r){
  // A blue-black enamel plaque, open diagonally at each corner. The
  // border is drawn before the upright so the latter stays readable.
  p.poly([[0,2],[2,0],[14,0],[17,3],[17,15],[14,18],[2,18],[0,16]],'brass:1');
  p.rect(1,2,15,14,'gold:3');p.rect(2,1,12,16,'brass:3');
  p.rect(2,2,13,14,'lead:0');p.rect(3,3,11,12,'burgundy:1');
  p.poly([[3,3],[14,3],[14,6],[3,13]],'burgundy:2');
  p.line(2,1,12,1,'gold:5');p.line(1,3,1,12,'gold:4');
  p.line(4,16,13,16,'brass:2');
  for(const [x,y] of [[2,2],[14,2],[2,15],[14,15]]){
    p.pixel(x,y,'brass:4');
    p.pixel(x===2?x+1:x-1,y===2?y+1:y-1,'ruby:4');
  }
  const a=g.letter,x=floor((17-a.w)/2),y=floor((18-a.h)/2);
  printLetter(p,a,'blackletter','lead:0',r,x+1,y+1);
  printLetter(p,a,'blackletter',colour,r,x,y);
}

const canonicalRamp={small:'ivory',blackletter:'ivory',initial:'gold'};
function install(l,f,ch,k,colour,ramp,priority){
  const g=faces[f].get(ch);
  defineCel(l,k,{
    w:g.w,h:g.h,pivot:{x:0,y:0},priority,
    paint(p){
      if(f==='initial')initialCase(p,g,colour,ramp);
      else printLetter(p,g,f,colour,ramp);
    }
  });
}
function solidInk(l,value,defaultValue){
  if(typeof value!=='string')return defaultValue;
  if(l.ramps.has(value))return value+':4';
  if(l.colours.has(value)||/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value))return value;
  return defaultValue;
}

// Coloured impressions are registered lazily. A caption using one gold
// initial does not require baking a complete alphabet in every ramp.
function impression(l,f,ch,colour,r){
  const base=ID(f,ch);
  if(!colour&&r===canonicalRamp[f])return getFrame(l,base);
  const id=base+'/ink/'+(colour??r);
  if(!l.recipes.has(id))install(l,f,ch,id,colour,r,80);
  return getFrame(l,id);
}

export function inkText(ctx,loom,face,text,x,y,style={}){
  const f=faceOf(face);
  if(typeof style==='string')style={color:style};
  const r=loom.ramps.has(style.ramp)?style.ramp:canonicalRamp[f];
  const color=solidInk(loom,style.color,null);
  const shadow=style.shadow===false?null:
    style.shadow===undefined||style.shadow===true?'ink:0':
    style.shadow==='ink'?'ink:0':solidInk(loom,style.shadow,'ink:0');
  const scale=Number.isFinite(style.scale)?max(.01,style.scale):1;
  const tracking=Number.isFinite(style.tracking)?round(style.tracking):0;
  const leading=Number.isFinite(style.leading)?max(1,round(style.leading)):heights[f];
  const lines=normalise(text).split('\n');
  ctx.save();
  ctx.translate(round(x),round(y));
  if(scale!==1)ctx.scale(scale,scale);
  if(Number.isFinite(style.alpha))ctx.globalAlpha*=min(1,max(0,style.alpha));
  ctx.imageSmoothingEnabled=false;
  for(let j=0;j<lines.length;j++){
    const line=lines[j],w=lineMetrics(f,line,tracking);
    const x0=style.align==='right'?-w:/^(center|centre|middle)$/.test(style.align)?-floor(w/2):0;
    const yy=j*leading;
    // Shadow first, THEN the whole inscription. With close kerning a
    // later shadow should never eat a lit pixel of the preceding glyph.
    if(shadow&&f!=='initial'){
      lineMetrics(f,line,tracking,(ch,dx)=>{
        stamp(ctx,impression(loom,f,ch,shadow,r),x0+dx+1,yy+1);
      });
    }
    lineMetrics(f,line,tracking,(ch,dx)=>{
      stamp(ctx,impression(loom,f,ch,color,r),x0+dx,yy);
    });
  }
  ctx.restore();
}

/*
 * Title punches. These are independent, large-scale drawings rather than
 * an enlarged chapter font. Coordinates below are the steel die. Carving
 * with ink 0 removes metal BEFORE burnishing; the openings in the g and
 * the split bell of M show the actual sky beyond.
 */
function die(w,h){
  const bits=new Uint8Array(w*h);
  function poly(pts,on=1){
    let y0=h,y1=0;
    for(const [,y] of pts){y0=min(y0,floor(y));y1=max(y1,ceil(y));}
    for(let y=max(0,y0);y<min(h,y1);y++){
      const yy=y+.5,edges=[];
      for(let i=0,j=pts.length-1;i<pts.length;j=i++){
        const [x,a]=pts[i],[u,b]=pts[j];
        if((a<=yy)!==(b<=yy))edges.push(x+(u-x)*(yy-a)/(b-a));
      }
      edges.sort((a,b)=>a-b);
      for(let i=1;i<edges.length;i+=2){
        const a=max(0,ceil(edges[i-1]-.5)),b=min(w,ceil(edges[i]-.5));
        if(b>a)bits.fill(on,y*w+a,y*w+b);
      }
    }
  }
  return {bits,w,h,poly};
}
function letters(d,x,y){
  const P=(...pts)=>d.poly(pts.map(([u,v])=>[x+u,y+v]));
  const cut=(...pts)=>d.poly(pts.map(([u,v])=>[x+u,y+v]),0);
  // Upper catching serif, upright, broken foot. The shoulder and foot
  // do not share a rectangle; both turn under the pressure of the nib.
  const stem=(u,t,b,sw=4)=>{
    P([u-3,t+3],[u+1,t],[u+sw+1,t+2],[u+sw,t+4],[u+sw,b-3],
      [u+sw+2,b-2],[u+1,b+1],[u-1,b],[u,b-4],[u,t+4]);
  };
  return {P,cut,stem};
}

const punches={
  M:{advance:29,draw(d,x,y){
    const {P,cut}=letters(d,x,y);
    // Three streams of metal. The outer two form the upright and return
    // stroke; the middle one forks into a small bell with a missing lip.
    P([-3,8],[-1,3],[4,0],[8,2],[11,6],[10,11],[8,8],[6,6],[6,25],
      [9,27],[5,29],[-2,30],[-5,32],[-3,28],[1,25],[2,7],[0,5]);
    P([6,3],[9,2],[14,8],[18,2],[21,1],[18,7],[15,11],[15,16],
      [12,17],[12,10],[10,8]);
    P([17,6],[21,1],[25,0],[29,3],[26,4],[25,7],[25,24],[29,27],
      [26,28],[23,27],[26,31],[20,28],[19,25],[20,6]);
    P([10,18],[13,14],[16,14],[18,18],[18,21],[20,24],[20,25],
      [8,25],[8,23],[10,21]);
    cut([14,16],[16,16],[14,20],[16,21],[14,25],[12,25],[14,21],[12,20]);
    P([12,26],[15,26],[14,28],[12,28]);
  }},
  o:{advance:16,draw(d,x,y){
    const {P,cut}=letters(d,x,y);
    P([1,13],[8,8],[12,11],[16,12],[15,15],[15,24],[9,29],
      [5,26],[1,25],[2,22]);
    cut([6,13],[9,14],[11,15],[11,24],[9,25],[6,23]);
  }},
  u:{advance:16,draw(d,x,y){
    const {P,stem}=letters(d,x,y);
    P([0,12],[4,8],[7,11],[6,14],[6,23],[9,25],[11,23],
      [11,26],[7,29],[2,25],[2,14]);
    stem(11,9,27);
  }},
  r:{advance:13,draw(d,x,y){
    const {P,stem}=letters(d,x,y);
    stem(2,9,27);
    P([5,14],[11,8],[15,11],[12,15],[9,12],[6,16]);
  }},
  n:{advance:17,draw(d,x,y){
    const {P,stem}=letters(d,x,y);
    stem(2,9,27);
    P([5,14],[12,8],[16,11],[15,14],[15,24],[17,26],[14,29],
      [11,27],[11,15],[9,13],[6,16]);
  }},
  g:{advance:17,draw(d,x,y){
    const {P,cut}=letters(d,x,y);
    P([1,13],[8,8],[13,11],[17,9],[15,14],[15,24],[12,26],[6,25],
      [5,26],[7,28],[13,28],[17,31],[15,34],[9,38],[3,37],[0,35],
      [4,31],[7,30],[5,33],[6,35],[10,35],[13,33],[12,32],[6,32],
      [1,29],[4,25],[1,23]);
    cut([6,13],[10,14],[11,15],[11,22],[9,23],[6,21]);
  }},
  l:{advance:9,draw(d,x,y){
    const {P}=letters(d,x,y);
    P([0,6],[6,1],[10,0],[7,4],[6,8],[6,23],[9,25],[6,29],[1,26],
      [2,22],[2,7]);
  }},
  a:{advance:16,draw(d,x,y){
    const {P,cut}=letters(d,x,y);
    P([2,12],[8,8],[14,11],[13,14],[13,23],[16,25],[13,29],[10,27],
      [9,25],[5,29],[0,25],[0,20],[6,16],[10,17],[10,14],[6,12],[2,15]);
    cut([4,20],[6,18],[9,19],[9,23],[7,25],[4,23]);
  }},
  s:{advance:13,draw(d,x,y){
    const {P}=letters(d,x,y);
    P([1,13],[9,8],[14,9],[11,13],[7,12],[5,13],[6,16],[12,18],
      [14,21],[13,25],[6,29],[2,27],[-1,28],[1,23],[5,23],[8,25],
      [10,23],[9,21],[3,19],[1,17]);
    P([0,22],[11,13],[12,14],[2,23]);
  }}
};

const WORD='Mournglass';
const LOGO='type/wordmark/splitBell',COMPACT='type/wordmark/compact';
const LW=180,LH=49;

function pinstripe(p,x,y,side){
  // Chain-and-thorn terminal. Three thin separated strokes, not a panel
  // behind the landscape. The last link is open to the rain.
  const a=(u,v)=>[x+side*u,y+v];
  const path=(ink,pts)=>{
    for(let j=1;j<pts.length;j++)p.line(...a(...pts[j-1]),...a(...pts[j]),ink);
  };
  path('brass:1',[[0,0],[8,0],[12,-2],[20,-2],[26,-4]]);
  path('brass:3',[[0,-1],[8,-1],[12,-3],[18,-3]]);
  path('brass:2',[[12,-2],[16,1],[20,0],[22,-2]]);
  path('gold:4',[[19,-3],[21,-5],[24,-5]]);
  p.pixel(...a(25,-6),'gold:4');
  p.pixel(...a(2,-2),'gold:5');
}

function wordDie(){
  const d=die(LW,LH);
  let x=8;
  for(const ch of WORD){
    const s=punches[ch];
    s.draw(d,x,4);
    x+=s.advance;
  }
  // The last s ends at a fine upturned diamond rather than a blunt bar.
  const {P}=letters(d,x-2,4);
  P([-6,26],[0,26],[6,23],[9,20],[9,23],[6,26],[1,28],[-4,29]);
  return d;
}

function burnish(p,d){
  const {bits,w,h}=d;
  const has=(x,y)=>x>=0&&x<w&&y>=0&&y<h&&bits[y*w+x]!==0;
  // Thin plum keyline catches against the illuminated clouds; the lower
  // wine-coloured shoulder is two pixels deep like struck enamel.
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    if(!has(x,y))continue;
    p.rect(x-1,y,3,2,'ink:0');
    p.rect(x,y-1,1,1,'burgundy:0');
    p.rect(x+1,y+1,2,2,'ink:0');
  }
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(has(x,y)){
    p.pixel(x+1,y+1,'burgundy:2');
    if(!has(x,y+1))p.pixel(x+1,y+2,'burgundy:1');
  }
  const bands=['ivory:4','ivory:3','moon:3','ivory:4','ivory:3',
    'silver:3','silver:2','amethyst:3','ivory:3','brass:3'];
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(has(x,y)){
    const light=!has(x,y-1),edge=!has(x-1,y),dark=!has(x+1,y);
    const v=floor((y-3)*.30);
    let k=bands[min(9,max(0,v))];
    if(light)k='ivory:5';
    else if(edge)k=y<23?'moon:5':'ivory:4';
    else if(dark)k='brass:2';
    else if(!has(x,y+1))k='brass:3';
    else if(has(x-2,y)&&!has(x-3,y)&&y>15&&y<25)k='silver:4';
    p.pixel(x,y,k);
  }
}
function printWord(p){
  burnish(p,wordDie());
  // Gold on the cloven initial only. The fork remains a cut in the ink.
  p.line(18,27,20,27,'gold:4');p.line(24,27,26,27,'gold:3');
  p.pixel(20,22,'gold:5');p.pixel(22,19,'gold:4');
  pinstripe(p,17,43,1);pinstripe(p,LW-15,43,-1);
  p.line(46,39,78,39,'brass:1');p.line(101,39,134,39,'brass:1');
  p.line(50,39,63,39,'brass:2');p.line(119,39,129,39,'brass:2');
  // The central jewel sits just left of the g's descender.
  p.rows(79,37,['......2......','....23232....','22332RUR23322',
    '....23232....','......2......'],{
    2:'brass:2',3:'brass:4',R:'ruby:3',U:'ruby:5'
  });
}

const CW=88,CH=25;
function printCompact(p){
  // A second die, not the wide title sampled at a non-integral scale.
  // Its solitary tall M contains the two halves of the bell mouth.
  const d=die(CW,CH);
  d.poly([[0,7],[3,3],[6,3],[9,7],[12,3],[16,2],[14,6],[14,15],
    [17,18],[13,17],[12,15],[12,7],[9,11],[6,7],[6,15],
    [8,17],[2,19],[3,15],[3,6]]);
  d.poly([[8,11],[10,10],[11,14],[12,15],[11,16],[7,16],[8,14]]);
  d.poly([[10,12],[11,12],[9,16],[8,16]],0);
  let x=17;
  for(const ch of WORD.slice(1)){
    const g=faces.blackletter.get(ch);
    for(let y=0;y<g.h;y++)for(let j=0;j<g.w;j++){
      if(isInk(g,j,y))d.bits[(y+7)*CW+x+j]=1;
    }
    x+=g.w+1;
  }
  const offset=floor((CW-x)/2);
  for(let y=0;y<CH;y++){
    const row=d.bits.subarray(y*CW,(y+1)*CW);
    if(offset>0){row.copyWithin(offset,0,CW-offset);row.fill(0,0,offset);}
  }
  burnish(p,d);
  p.line(10,22,31,22,'brass:2');p.line(55,22,76,22,'brass:2');
  p.rows(38,20,['....3....','..23R32..','23RUAUR32','..23232..','....2....'],
    {2:'brass:2',3:'brass:3',R:'ruby:3',U:'ruby:4',A:'gold:5'});
}

export function registerType(loom){
  for(const [f,set] of Object.entries(faces)){
    for(const ch of set.keys()){
      install(loom,f,ch,ID(f,ch),null,canonicalRamp[f],
        f==='small'?6:f==='blackletter'?10:45);
    }
  }
  defineCel(loom,LOGO,{w:LW,h:LH,pivot:{x:LW>>1,y:0},priority:0,paint:printWord});
  defineCel(loom,COMPACT,{w:CW,h:CH,pivot:{x:CW>>1,y:0},priority:1,paint:printCompact});
}

export function drawWordmark(ctx,loom,x,y,variant='splitBell'){
  const opt=typeof variant==='object'&&variant?variant:{variant};
  const width=Number.isFinite(opt.maxWidth)?max(1,opt.maxWidth):Infinity;
  const compact=opt.variant==='compact'||(width<LW*.76&&opt.variant!=='wide');
  const f=getFrame(loom,compact?COMPACT:LOGO);
  const scale=min(width/f.w,Number.isFinite(opt.scale)?max(.01,opt.scale):1);
  stamp(ctx,f,x,y,{scale,alpha:opt.alpha??1});
}