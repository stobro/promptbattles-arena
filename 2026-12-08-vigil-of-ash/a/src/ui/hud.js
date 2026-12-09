import { PALETTES as P, ACTORS } from '../data/codex.js';
import { makeLayer } from '../render/surface.js';

const {min,max,round,floor,ceil}=Math,unit=x=>max(0,min(1,x));
const inks=new WeakMap();
function plate(f,color) {
  if(!color)return f;
  let cache=inks.get(f);
  if(!cache)inks.set(f,cache=new Map());
  let p=cache.get(color);
  if(!p){
    const page=makeLayer(f.w,f.h);
    page.ctx.drawImage(f.page.canvas,f.x,f.y,f.w,f.h,0,0,f.w,f.h);
    page.ctx.globalCompositeOperation='source-in';page.ctx.fillStyle=color;page.ctx.fillRect(0,0,f.w,f.h);
    p={...f,page,x:0,y:0};cache.set(color,p);
  }
  return p;
}
export function inscription(c,l,text,x,y,{family='small',align='left',scale=1,maxWidth=Infinity,
  color=null,alpha=1,shadow=true}={}) {
  const run=l.measure(String(text),family);
  if(!run.glyphs.length||!(alpha>0&&maxWidth>0))return;
  const k=min(scale,maxWidth/max(1,run.width)),left=x-run.width*k*(align==='right'?1:align==='center'?.5:0);
  c.save();c.globalAlpha*=unit(alpha);c.translate(round(left),round(y));c.scale(k,k);c.imageSmoothingEnabled=false;
  const print=(col,dx,dy)=>{for(const g of run.glyphs){
    const f=plate(g.frame,col);c.drawImage(f.page.canvas,f.x,f.y,f.w,f.h,g.x+dx,g.y+dy,f.w,f.h);
  }};
  if(shadow==='key')for(const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1],[1,1]])print(P.ink[0],dx,dy);
  else if(shadow)print(P.ink[0],0,1);
  print(color,0,0);c.restore();
}
export function printBlock(c,l,b,opt={}) {
  if(b)b.lines.forEach((t,i)=>inscription(c,l,t,b.pinX,b.pinY+i*b.leading*b.scale,
    {family:b.family,align:b.align,scale:b.scale,maxWidth:b.contentWidth??b.w,...opt}));
}
function fill(c,col,x,y,w,h=1){if(w>0&&h>0){c.fillStyle=col;c.fillRect(x,y,w,h);}}
export function cartouche(c,b,opacity=.89,ornate=false) {
  if(!b||b.w<2||b.h<2)return;
  const x=floor(b.x),y=floor(b.y),w=floor(b.w),h=floor(b.h);
  c.save();c.globalAlpha*=opacity;fill(c,P.ink[0],x+1,y,w-2,h);fill(c,P.ink[0],x,y+1,1,h-2);
  fill(c,P.ink[0],x+w-1,y+1,1,h-2);c.restore();
  const len=min(ornate?14:5,w>>2);
  for(const side of [0,1]){
    const u=side?x+w-1:x,dir=side?-1:1;
    for(const [v,dy] of [[y,1],[y+h-1,-1]]){
      fill(c,P.brass[2],side?u-len:u+1,v,len);fill(c,P.brass[3],u,dy<0?v-2:v+1,1,2);
      fill(c,P.gold[4],u+dir,v+dy,1);
      if(ornate&&w>34&&h>15)fill(c,P.brass[3],u+dir*3,v+dy*2,1);
    }
  }
}

const dies={
  blade:['..........5','.........54','........543','.......543.','......543..','..g..543...',
    '...G543....','....G3.....','...g.G.....','..g...g....','.G.........'],
  axe:['.....432...','....54322..','...5432g43.','...542g.543','....3g..432','....G...32.',
    '...G.......','..G........','.G.........','G..........'],
  relic:['.....G.....','....G5G....','.....G.....','...ggGgg...','..gG555Gg..','.gG5rrr5Gg.',
    '.gG5r5r5Gg.','..gG555Gg..','...ggGgg...','....gGg....','.....G.....']
};
function emblem(c,id,x,y,scale){
  const r=id==='relic'?P.gold:P.silver;
  (dies[id]??dies.blade).forEach((row,j)=>{for(let i=0;i<row.length;i++){
    const a=row[i];if(a!=='.')fill(c,a==='G'?P.gold[4]:a==='g'?P.brass[2]:a==='r'?P.ruby[4]:r[+a],
      x+i*scale,y+j*scale,scale,scale);
  }});
}
function gauge(c,x,y,w,fraction,r,divisions,ghost=fraction,h=7) {
  w=floor(w);if(w<4)return;
  fill(c,P.brass[4],x,y,w,h);fill(c,P.ink[0],x+1,y+1,w-2,h-2);
  const n=ceil((w-4)*unit(fraction));
  fill(c,P.wax[2],x+2,y+2,ceil((w-4)*unit(ghost)),h-4);
  fill(c,r[4],x+2,y+2,n,h-4);fill(c,r[5],x+2,y+2,n);
  if(h>6)fill(c,r[2],x+2,y+h-3,n);
  if(w>=divisions*3)for(let i=1;i<divisions;i++)fill(c,P.lead[1],x+2+floor(i*(w-4)/divisions),y+h-3,1);
}
const labels={draught:'Rain cordial',seal:'Cold Investiture',clasp:'The silver clasp',wick:'Bellmaker’s Wick',
  purse:'Sealed alms',tithe:'Red obol',blade:'Receipt knife',axe:'Lunette axe',relic:'Holy relic'};
export function createHud(resources){return {resources,message:'',remaining:0,priority:0,scar:0,wound:0,last:null,roomId:null};}
export function resetHud(h){Object.assign(h,{message:'',remaining:0,priority:0,scar:0,wound:0,last:null,roomId:null});}
export function deliverHudTick(h,r){
  if(!r||h.last===r)return;
  if(r.cut||h.roomId&&h.roomId!==r.roomId)resetHud(h);
  h.last=r;h.roomId=r.roomId;
  if(r.advanced){if(h.remaining&&!--h.remaining)h.priority=0;if(h.wound)h.wound--;}
  let start=0;
  if(r.cut)for(let i=r.events.length-1;i>=0;i--)
    if(['respawn','portal'].includes(r.events[i].type)){start=i;break;}
  function note(message,priority,remaining){
    if(priority>=h.priority||h.remaining<=12)Object.assign(h,{message,priority,remaining});
  }
  for(let i=start;i<r.events.length;i++){
    const e=r.events[i];if(e.roomId&&e.roomId!==r.roomId)continue;
    switch(e.type){
      case 'pickup':note(labels[e.item]??'Relic recovered',1,65);break;
      case 'equip':note(labels[e.secondary??e.weapon]??'Iron changed',1,55);break;
      case 'checkpoint':note('Vigil kindled',2,88);break;
      case 'discovery':note('A forgotten sanctuary',3,116);break;
      case 'passage':note('The herald yields',3,104);break;
      case 'hit':if(e.targetKind==='hunter'){h.scar=e.hp+e.damage;h.wound=30;}break;
    }
  }
}
function status(c,h,s,p) {
  const b=p.status,a=s.hunter,l=p.layout,f=a.hp/max(1,a.maxHp);
  cartouche(c,b,.91);
  if(b.w<41){
    gauge(c,b.x+2,b.y+20,b.w-4,f,P.mantle,4);
    inscription(c,l,`Tithes ${a.charge}`,b.x+2,b.y+5,{maxWidth:b.w-4});return;
  }
  const scale=b.w>=79?2:1,side=11*scale;
  const x=b.x+3,y=b.y+floor((b.h-side)/2);
  fill(c,P.slate[1],x,y,side,side);
  emblem(c,a.secondary,x,y,scale);
  const u=x+side+4,end=b.x+b.w-4,w=end-u;
  const hp=`${a.hp}/${a.maxHp}`,room=w-l.measure(hp).width-4;
  if(room>19)inscription(c,l,w>84?'Ysra Venn':'Ysra',u,b.y+3,{maxWidth:room,color:P.ivory[5]});
  inscription(c,l,hp,end,b.y+3,{align:'right',maxWidth:w,color:P.ivory[5]});
  gauge(c,u,b.y+11,w,f,P.mantle,8,max(f,f+(h.scar/a.maxHp-f)*h.wound/30));
  const text=`Tithes ${a.charge}`,cost=l.measure(text).width;
  inscription(c,l,text,end,b.y+21,{align:'right',maxWidth:w,color:P.gold[5]});
  if(w-cost>=19)inscription(c,l,a.secondary.toUpperCase(),u,b.y+21,{maxWidth:w-cost-3,color:P.ghost[4]});
}
function crownMeter(c,l,bar,b){
  const x=bar.x+4,y=bar.y+3,w=bar.w-8,second=b.phase==='unleaded'||b.phaseIndex===2;
  cartouche(c,bar,.91);
  const text=bar.h<20?(second?'II  Open Kiln':'I  Lead Crown'):ACTORS.heir.name;
  inscription(c,l,text,x,y,{color:second?P.furnace[5]:P.ivory[5],maxWidth:w});
  if(bar.h>=20)inscription(c,l,second?'II  UNLEADED':'I  LEADED',x,y+8,
    {color:second?P.ember[4]:P.amethyst[4],maxWidth:w});
  gauge(c,x,bar.y+bar.h-9,w,b.hp/(b.maxHp||ACTORS.heir.hp),second?P.furnace:P.amethyst,10,undefined,6);
}
function victory(c,l,b,t){
  c.save();c.globalAlpha*=unit((t+2)/19);
  printBlock(c,l,b,{color:P.ivory[5],shadow:'key'});
  const x=round(b.pinX),y=round(b.pinY+b.lines.length*b.leading*b.scale+1),w=floor(b.w*.41);
  fill(c,P.brass[3],x-w,y,w-4);fill(c,P.brass[3],x+5,y,w-4);
  fill(c,P.gold[4],x-2,y,5);fill(c,P.gold[5],x,y-1,1,3);fill(c,P.ruby[4],x,y,1);
  inscription(c,l,'The toll is ended',x,y+6,{align:'center',maxWidth:b.w,color:P.wax[5],shadow:'key'});
  c.restore();
}
export function drawHud(c,h,s,q,p){
  c.save();
  try {
    c.setTransform(1,0,0,1,0,0);c.globalCompositeOperation='source-over';c.globalAlpha=1;c.imageSmoothingEnabled=false;
    if(p.status)status(c,h,s,p);
    const b=s.boss;
    if(p.bossBar&&b?.shattered&&b.hp>0&&!b.deathComplete&&!s.cleared)crownMeter(c,p.layout,p.bossBar,b);
    if(p.caption&&q.captionAlpha>0)printBlock(c,p.layout,p.caption,{alpha:q.captionAlpha,shadow:'key'});
    if(p.bossName&&q.bossEntrance)
      printBlock(c,p.layout,p.bossName,{color:P.gold[5],alpha:q.bossNameAlpha,shadow:'key'});
    if(h.remaining&&!q.director&&!q.title&&!q.paused&&!q.stageClear&&!q.bossEntrance){
      const box={...p.notice,w:min(p.notice.w,p.layout.measure(h.message).width+8)};
      c.save();c.globalAlpha*=min(1,h.remaining/10);cartouche(c,box,.86);
      inscription(c,p.layout,h.message,box.x+4,box.y+3,{maxWidth:box.w-8,color:P.wax[5]});c.restore();
    }
    if(q.stageClear&&p.stageClear)victory(c,p.layout,p.stageClear,q.clearTicks);
  } finally{c.restore();}
}