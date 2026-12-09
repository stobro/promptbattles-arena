import { beginPixels } from './surface.js';
import { paintPanorama, vistaInterests } from './panorama.js';
import { createScenery, prepareScenery, paintScenery, discardScenery } from './scenery.js';
import { createFigurePainter, paintFigures, figureScreenBounds } from './figures.js';
import { createWeather, stepWeather, paintSkyWeather, paintNearWeather, paintWater } from './weather.js';
import { createEffects, clearEffects, ingestEffects, stepEffects, paintEffects, sampleImpact } from './effects.js';
import { tableaux, drumDepth, beyondGlass, funeralFire, motionDetail, axeTrace } from './tableaux.js';
import { heirDeathPieces } from '../art/sovereign.js';
import { bearingExposure } from './bearing.js';
import { movingDetail } from './ironDetails.js';
import { figureStock, backdropDetail, recordGesture, paintGestures } from './accents.js';

function channels(st,room,z) {
  let spans=st.water.get(room.spec);
  if(!spans) {
    spans=[...room.spec.waterSpans];
    for(const [i,p] of (room.vistaSpec?.pools??[]).entries()){
      const win=room.spec.props.find(q=>q.reflectionY!=null&&Math.abs(q.x-p.x)<=p.w/2);
      spans.push({id:`film-${i}`,x:p.x-p.w/2,y:win?.reflectionY??p.y,w:p.w,
        depth:win?.reflectionHeight??p.h,ramp:'water',flow:.075,lift:win?Math.max(0,win.reflectionY-win.y):0});
    }
    st.water.set(room.spec,spans);
  }
  for(const p of spans)if(p.lift)p.sampleLift=Math.round(p.lift*z);
  return spans;
}
const climate=(st,s)=>({room:s.room,climate:s.room.spec.climate,reducedFlashes:st.reducedFlashes});
export function createStage(surface,resources) {
  return {surface,resources,scenery:createScenery(resources),figures:createFigurePainter(figureStock(resources)),
    tableaux:tableaux(),gestures:[],effects:createEffects(),weather:createWeather(),water:new WeakMap(),session:null,
    room:null,cut:-1,serial:null,reducedFlashes:false,impulse:null,deliveredTick:-1,prepared:null,bearing:null,dead:false};
}
export function resetStage(st,s,cue={}) {
  clearEffects(st.effects);st.tableaux.trail.length=st.gestures.length=0;
  Object.assign(st,{impulse:null,session:s,room:s.room,cut:s.cut,serial:cue.shotSerial??cue.serial??null,
    deliveredTick:-1,prepared:null});
  st.weather.previousTick=null;st.weather.seed=(s.seed^0x933b)>>>0;
  stepWeather(st.weather,climate(st,s),s.simTick,null);
}
const same=(st,s)=>st.session===s&&st.room===s.room&&st.cut===s.cut;
function deathPicture(e,b) {
  if(!b||b.hp>0)return e;
  if(e.type==='robeBurn')return {...e,type:'pixelFire',x:b.x,y:b.y-14,count:14};
  if((e.type==='handShed'||e.type==='crownFall')&&b.parts){
    const near=e.socket==='nearHand'||(e.socket!=='farHand'&&b.stateTick>=43);
    const fragments=heirDeathPieces(b.parts).filter(p=>p.event===e.type&&
      (e.type==='crownFall'||p.part.startsWith(near?'near':'far')))
      .map(p=>({...p,delay:0,life:Math.min(54,p.life)}));
    return {...e,x:b.x,y:b.y,facing:b.facing,fragments};
  }
  return e;
}
export function deliverStageTick(st,s,result,opt={}) {
  if(st.dead||!result)return [];
  if(opt.reducedFlashes!=null)st.reducedFlashes=!!opt.reducedFlashes;
  if(!same(st,s))resetStage(st,s,opt.cue);
  if(st.deliveredTick===result.tick)return [];
  st.deliveredTick=result.tick;
  if(opt.silent||opt.historical){
    clearEffects(st.effects);st.tableaux.trail.length=st.gestures.length=0;st.impulse=null;
    stepWeather(st.weather,climate(st,s),s.simTick,null);return [];
  }
  const batch=result.events;
  let first=0;
  if(result.cut)for(let i=batch.length-1;i>=0;i--)
    if(batch[i].type==='portal'||batch[i].type==='respawn'){first=i;break;}
  const out=batch.slice(first).filter(e=>!e.roomId||e.roomId===s.room.id);
  if(result.advanced){stepEffects(st.effects,s.space);stepWeather(st.weather,climate(st,s),s.simTick,out);}
  motionDetail(st,s,result);recordGesture(st,s,result);
  // A lethal contact already has a full, pose-specific disassembly. Keep
  // the metallic sound and shake, but don't print a white star on its skull.
  const pictures=out.filter(e=>!(e.type==='hit'&&e.hp===0&&e.targetKind!=='heir'&&e.targetKind!=='hunter'));
  ingestEffects(st.effects,s.boss?.hp<=0?pictures.map(e=>deathPicture(e,s.boss)):pictures,s);
  st.impulse=sampleImpact(st.effects);return out;
}
export function stageImpact(st){const p=st.impulse;st.impulse=null;return p;}

export function paintStage(st,s,screen,cue={},alpha=1) {
  if(st.dead)throw new Error('Disposed stage');
  if(!same(st,s))resetStage(st,s,cue);
  const u=s.frozen||cue.paused?1:Math.max(0,Math.min(1,alpha));
  const display=beginPixels(st.surface),roll=bearingExposure(st,s,screen,u);
  const c=roll?.ctx??display,view=roll?.view??screen;
  const death=s.boss?.hp<=0&&s.room.spec.arena;
  st.figures.reduced=st.reducedFlashes||!s.room.spec.arena;
  if(st.prepared!==s.room){prepareScenery(st.scenery,s.room,view);st.prepared=s.room;}
  const scenery=p=>paintScenery(c,st.scenery,s,view,p,u);
  const actors=p=>paintFigures(c,st.figures,s,view,p,u);
  const fx=p=>paintEffects(c,st.resources.loom,st.effects,view,p,u);
  if(roll){
    c.setTransform(1,0,0,1,0,0);c.fillStyle='#232842';c.fillRect(0,0,view.pixelWidth,view.pixelHeight);
  }
  paintPanorama(c,st.resources,s.room,view,Math.max(0,s.simTick-1+u)/60);
  paintSkyWeather(c,st.weather,view);drumDepth(c,st,s,view,u);
  scenery('recess');movingDetail(c,s,view,u,'back');
  beyondGlass(c,st.resources,s,view);actors('behindGlass');scenery('glass');scenery('case');
  backdropDetail(c,s,view);
  fx('back');scenery('ground');scenery('apparatus');movingDetail(c,s,view,u,'metal');
  if(death){
    c.save();c.setTransform(1,0,0,1,0,0);c.fillStyle='rgba(27,23,40,.25)';
    c.fillRect(0,0,view.pixelWidth,view.pixelHeight);c.restore();
  }
  axeTrace(c,st,view);paintGestures(c,st,s,view);
  actors('company');if(death)funeralFire(c,st,s,view,u);
  fx('front');
  if(!st.reducedFlashes)fx('light');
  else {
    // Accessibility: suppress sparks, not the tell of the holy relic.
    const relic=s.registry.projectiles.find(a=>a.kind==='relic');
    if(relic?.radius>1){
      c.save();c.setTransform(view.zoom,0,0,view.zoom,view.tx,view.ty);
      c.fillStyle='#c8b68c';c.globalAlpha=.65;
      for(let i=0;i<64;i++){
        const a=i*Math.PI/32;
        c.fillRect(Math.round(relic.x+Math.cos(a)*relic.radius),
          Math.round(relic.y-relic.h/2+Math.sin(a)*relic.radius),2,1);
      }
      c.restore();
    }
  }
  // The hunter, the true grip, and the flight silhouettes share the last
  // actor plane. A deflection can no longer bleach the face during hitstop.
  actors('hunter');
  paintWater(c,st.weather,channels(st,s.room,view.zoom),view);
  if(!death)scenery('foreground');
  paintNearWeather(c,st.weather,view);
  roll?.finish(display);
  display.setTransform(1,0,0,1,0,0);display.globalAlpha=1;
  display.globalCompositeOperation='source-over';display.imageSmoothingEnabled=false;
  const bounds=figureScreenBounds(st.figures,s,screen,u).concat(vistaInterests(s.room,screen));
  for(const h of s.room.hazards){
    const b=h.bounds;bounds.push({kind:'hazard',weight:16,x:b.x*screen.zoom+screen.tx,
      y:b.y*screen.zoom+screen.ty,w:b.w*screen.zoom,h:b.h*screen.zoom});
  }
  for(const p of s.room.spec.props)if(p.kind==='leadedWindow'){
    bounds.push({kind:'window',weight:2.4,x:(p.x-p.w/2)*screen.zoom+screen.tx-4,
      y:(p.y-p.h)*screen.zoom+screen.ty-4,w:p.w*screen.zoom+8,h:p.h*screen.zoom+8});
  }
  return roll?bounds.map(roll.screenBox):bounds;
}
export function disposeStage(st) {
  if(st.dead)return;
  st.dead=true;discardScenery(st.scenery);clearEffects(st.effects);
  st.weather.skyBanks.clear();st.weather.wick=st.weather.mirror=null;
  st.gestures.length=0;
  st.tableaux=st.figures=st.effects=st.weather=st.session=st.room=st.prepared=st.impulse=st.bearing=null;
  st.surface=st.resources=null;st.water=new WeakMap();
}