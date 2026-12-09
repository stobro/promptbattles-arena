const {min,max,ceil,floor,round}=Math;
const heights={small:8,blackletter:13,initial:20};
const rect=(x,y,w,h)=>({x,y,w,h}),right=b=>b.x+b.w,bottom=b=>b.y+b.h;
const pad=(b,d)=>rect(b.x-d,b.y-d,b.w+d*2,b.h+d*2);
function area(a,b){return max(0,min(right(a),right(b))-max(a.x,b.x))*max(0,min(bottom(a),bottom(b))-max(a.y,b.y));}
function cached(map,key,v,limit){if(map.size>=limit)map.delete(map.keys().next().value);map.set(key,v);return v;}
function measure(l,text,family,tracking) {
  const key=`${family}/${tracking}/${text}`;
  if(l.metrics.has(key))return l.metrics.get(key);
  let pen=0,x=Infinity,y=Infinity,r=-Infinity,b=-Infinity,last='';
  const glyphs=[];
  for(let ch of String(text)){
    if(family==='initial')ch=ch.toUpperCase();
    if(/\s/u.test(ch)){pen+=(family==='small'?2:family==='initial'?5:3)+tracking;last='';continue;}
    const id=(ch,f)=>`type/${f}/${ch.codePointAt(0).toString(16)}`;
    let k=id(ch,family);
    if(!l.resources.typeIds.has(k))k=id(ch==='’'?"'":ch==='—'?'-':'?',family);
    if(!l.resources.typeIds.has(k))k=id('?','small');
    let f=l.glyphs.get(k);
    if(!f){f=l.resources.frame(k);l.glyphs.set(k,f);}
    if(family==='blackletter'&&/^(Ta|Te|To|Tr|Tu|Va|Vo|Wa|Wo|Ya|Yo|Av|Aw|Ay|Fa|Fo|Pa|Ty|Ly)$/.test(last+ch))pen--;
    glyphs.push({id:k,x:pen,y:0,frame:f});
    const box=f.bounds??rect(0,0,f.w,f.h);
    x=min(x,pen+box.x);r=max(r,pen+box.x+box.w);y=min(y,box.y);b=max(b,box.y+box.h);
    pen+=f.w+tracking;last=ch;
  }
  const advance=max(0,pen-tracking);
  return cached(l.metrics,key,{width:max(advance,r),height:heights[family],advance,
    ink:x===Infinity?rect(0,0,0,0):rect(x,y,r-x,b-y),glyphs},384);
}
export function createLayout(resources) {
  const l={resources,glyphs:new Map(),metrics:new Map(),wraps:new Map(),legends:new Map(),cuts:{},
    preferred:new Map(),serial:null};
  for(const id of resources.typeIds)if(id.startsWith('type/wordmark/')){
    const f=resources.frame(id);l.cuts[id.endsWith('/compact')?'compact':'splitBell']={w:f.w,h:f.h};
  }
  l.measure=(text,f='small',tracking=1)=>measure(l,text,f,tracking);return l;
}
export function wrapLegend(l,text,f='small',maxWidth=320) {
  const w=max(1,floor(maxWidth)),key=`${f}:${w}:${text}`;
  if(l.wraps.has(key))return l.wraps.get(key).slice();
  const lines=[];
  for(const para of String(text??'').split('\n')){
    let line='';
    for(const word of para.trim().split(/\s+/u)){
      const next=line?line+' '+word:word;
      if(l.measure(next,f).width<=w){line=next;continue;}
      if(line)lines.push(line);line='';
      for(const ch of word){
        if(line&&l.measure(ch+line,f).width>w){lines.push(line);line='';}
        line+=ch;
      }
    }
    lines.push(line);
  }
  cached(l.wraps,key,lines,160);return lines.slice();
}
function slot(s,w,h,x,y){return rect(round(s.x+(s.w-w)*x),round(s.y+(s.h-h)*y),w,h);}
function choose(l,id,boxes,occupied) {
  let best=Infinity,which=0;
  for(const [i,b] of boxes.entries()){
    let cost=.9*i-(l.preferred.get(id)===i?12:0);
    for(const o of occupied)cost+=area(b,o)*(o.weight??2);
    if(cost<best){best=cost;which=i;}
  }
  l.preferred.set(id,which);return boxes[which];
}
function reserve(b,occ,weight=25){if(b)occ.push({...pad(b,1),weight});return b;}
function lettering(b,lines,f='blackletter',scale=1,inset=3,align='center'){
  return {...b,lines,text:lines.join('\n'),family:f,align,scale,leading:heights[f],
    contentWidth:max(1,b.w-2*inset),
    pinX:align==='left'?b.x+inset:b.x+b.w/2,pinY:b.y+inset};
}
const rows=['Arrows / WASD: move + aim','Down: crouch','Z / J: jump','X / K: 8-way chain',
  'Hold strike: swing freely','Up + strike at ring: grapple','C / L: throw    V: switch','Enter: pause',
  'Pad: stick / D-pad aim + move','A jump  X chain  B throw','Y switch    Start pause'];
const short=['Arrows/WASD move + aim','Down crouch  Z/J jump','X/K 8-way chain','Hold: free swing',
  'Up+X/K at ring: grapple','C/L throw  V switch','Enter pause','Pad stick/D-pad move + aim',
  'A jump  X chain  B throw','Y switch  Start pause'];

function variants(l,w,page) {
  const key=`${w}/${page}`;if(l.legends.has(key))return l.legends.get(key);
  const narrow=w<176,content=narrow?(page?short.slice(7):short.slice(0,7)):rows,result=[];
  for(let n=1;n<=(w>=398?3:narrow?1:2);n++){
    const gap=6,margin=3,cw=max(1,floor((w-2*margin-gap*(n-1))/n));
    const wrapped=content.map(t=>wrapLegend(l,t,'small',cw));
    let best=null;
    function split(start,count,cols){
      if(count>1){
        for(let i=start+1;i<=wrapped.length-count+1;i++)split(i,count-1,[...cols,wrapped.slice(start,i).flat()]);
        return;
      }
      const columns=[...cols,wrapped.slice(start).flat()],sizes=columns.map(lines=>({
        w:max(0,...lines.map(t=>l.measure(t).width)),h:8*lines.length}));
      const width=2*margin+gap*(n-1)+sizes.reduce((v,s)=>v+s.w,0),height=max(...sizes.map(s=>s.h))+2*margin;
      const cost=height*4+width*.016;
      if(!best||cost<best.cost)best={columns,sizes,w:width,h:height,margin,gap,cost};
    }
    split(0,n,[]);if(best)result.push(best);
  }
  return cached(l.legends,key,result,32);
}
function legend(l,s,q,occ) {
  const page=q.phaseSeconds<3.5?0:1;let best=null,score=Infinity,i=0;
  for(const v of variants(l,s.w,page)){
    const k=min(1,s.h*.46/v.h,s.w/v.w);
    for(const [nx,ny] of [[0,1],[1,1],[.5,1],[0,.46],[1,.46],[1,0],[0,0]]){
      const b=slot(s,ceil(v.w*k),ceil(v.h*k),nx,ny);
      let cost=b.w*b.h*.07+(1-k)*900+b.y*.006-(i===l.preferred.get('legend')?22:0);
      for(const o of occ)cost+=area(b,o)*o.weight;
      if(cost<score){best={...b,i,v,k};score=cost;}
      i++;
    }
  }
  if(!best)return null;
  l.preferred.set('legend',best.i);
  const {v,k}=best;let x=best.x+v.margin*k;
  const columns=v.columns.map((lines,j)=>{
    const box=lettering(rect(round(x),round(best.y+v.margin*k),ceil(v.sizes[j].w*k),ceil(v.sizes[j].h*k)),
      lines,'small',k,0,'left');x+=(v.sizes[j].w+v.gap)*k;return box;
  });
  return {...best,columns,lines:columns.flatMap(b=>b.lines),page};
}

// All location supers have the same baseline. Don't move them to the
// other side of the picture because an animated wrist crossed a corner.
// Short alternate inscriptions are for the portrait cut, not tiny type.
const narrowNames={
  'Font of the Unbaptised Hours':'The Font','Nave of the Empty Palms':'Empty Palms',
  'The Flooded Bellworks':'The Bellworks','Flight of the Sill Rook':'The Sill Rook',
  'Before the Vesper Gate':'Vesper Gate','Behind the Arms of Ordel':'The Hidden Arms',
  'The Orrery of Arrears':'The Orrery','The Many-Paned Heir':'The Heir'
};
function supertitle(l,s,text,large=false) {
  const inset=2,w=max(1,s.w-8);
  if(l.measure(text,'blackletter').width>w&&narrowNames[text])text=narrowNames[text];
  const natural=l.measure(text,'blackletter').width;
  const scale=min(1,w/max(1,natural)),h=ceil(13*scale)+2*inset;
  const b=slot(s,min(s.w,ceil(natural*scale)+2*inset+(large?6:0)),h,.5,1);
  return lettering(b,[text],'blackletter',scale,inset);
}

export function arrangeOverlay(l,viewport,q={},exclusions=[]) {
  const width=max(1,floor(viewport.visibleWidth??viewport.width)),height=max(1,floor(viewport.height??224));
  const d=min(width<140?3:6,floor((width-1)/2),floor((height-1)/2)),s=rect(d,d,width-2*d,height-2*d);
  const serial=q.shotSerial??q.serial;if(l.serial!==serial){l.preferred.clear();l.serial=serial;}
  const occ=exclusions.filter(b=>b&&Number.isFinite(b.w+b.h)).map(b=>({...pad(b,1),weight:b.weight??2}));
  const plan={width,height,safe:s,compact:width<180,layout:l,wordmark:null,legend:null,status:null,bossBar:null,
    bossName:null,caption:null,stageClear:null,notice:null,pause:{...slot(s,min(171,s.w),min(130,s.h),.5,.5),compact:s.w<130}};
  let below=s.y;
  if(q.caption&&!q.bossEntrance&&!q.stageClear)plan.caption=reserve(supertitle(l,s,q.caption),occ,50);
  if(q.bossEntrance&&q.bossName)plan.bossName=reserve(supertitle(l,s,q.bossName,true),occ,50);
  if(q.title||q.showTitle){
    const field={...s,h:plan.caption?max(1,plan.caption.y-s.y-3):s.h};
    const variant=s.w<(l.cuts.splitBell?.w??180)*.9?'compact':'splitBell';
    const size=l.cuts[variant]??{w:180,h:49},scale=min(1,s.w/size.w);
    const choices=[[.5,0],[0,0],[1,0],[.5,.1],[0,.12],[1,.12]]
      .map(([x,y])=>slot(field,ceil(size.w*scale),ceil(size.h*scale),x,y));
    const b=choose(l,'logo',choices,occ);
    plan.wordmark=reserve({...b,variant,scale,maxWidth:b.w,pinX:round(b.x+b.w/2),pinY:b.y},occ,45);
    if(q.controls!==false)plan.legend=reserve(legend(l,field,q,occ),occ,40);
  } else if(!q.stageClear){
    const w=min(s.w,129);
    plan.status=reserve({...rect(s.x,s.y,w,29),compact:w<95},occ,32);
    below=bottom(plan.status)+2;
    if(q.bossName&&!q.bossEntrance&&q.bossMeter){
      const natural=max(127,l.measure(q.bossName).width+21);
      const bw=min(natural,s.w),inline=s.w-w>=bw+4;
      plan.bossBar=reserve(rect(right(s)-bw,inline?s.y:below,bw,inline?26:18),occ,32);
      below=max(below,bottom(plan.bossBar)+2);
    }
  }
  if(q.stageClear){
    const text='Stage Clear',scale=min(2,(s.w-4)/max(1,l.measure(text,'blackletter').width));
    const b=slot(s,min(s.w,ceil(l.measure(text,'blackletter').width*scale)+4),ceil(13*scale)+4,.5,.11);
    plan.stageClear=reserve(lettering(b,[text],'blackletter',max(.01,scale),2),occ);
  }
  const head=rect(s.x,below,s.w,max(16,height*.46-below)),nw=min(122,s.w);
  plan.notice=choose(l,'notice',[[0,0],[1,0],[0,.52],[1,.52],[.5,.8]]
    .map(([x,y])=>slot(head,nw,11,x,y)),occ);
  return plan;
}