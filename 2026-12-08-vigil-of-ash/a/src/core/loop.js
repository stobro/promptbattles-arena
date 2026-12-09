import { createClock, advanceClock } from './clock.js';
import { neutralCommand } from './input.js';
import { acknowledgeInput, applyManualMilestones, applyOptions, presentAudio } from './platform.js';
import { TAKES, CAPTIONS } from '../data/reel.js';
import { TERRACE } from '../data/production.js';
import { createDirector, updateDriver, activeSession, nextCommand, presentationCue } from '../systems/director.js';
import { tickSession } from '../systems/play.js';
import { createCamera, cutCamera, stepCamera, sampleCamera } from '../systems/camera.js';
import { prepareOpening, warmResources } from '../render/resources.js';
import { createStage, resetStage, deliverStageTick, stageImpact, paintStage, disposeStage } from '../render/stage.js';
import { createLayout, arrangeOverlay } from '../ui/layout.js';
import { createHud, deliverHudTick, resetHud, drawHud } from '../ui/hud.js';
import { createMenus, syncMenuOptions, menuInput, drawMenus } from '../ui/menus.js';

const following=new Map(TAKES.map((t,i)=>[t.id,TAKES[(i+1)%TAKES.length]]));
const now=()=>performance.now();
const levels=c=>({...neutralCommand(),moveX:c.moveX,aimX:c.aimX,aimY:c.aimY,crouch:c.crouch,
  jump:c.jump,strike:c.strike,secondary:c.secondary});

export function createLoop({surface,resources,platform,pageOrigin=0}) {
  const director=createDirector(resources,platform.progress,pageOrigin);
  const loop={surface,resources,platform,pageOrigin,director,clock:createClock(pageOrigin),
    stage:createStage(surface,resources),camera:createCamera(),layout:createLayout(resources),
    menus:createMenus(resources,platform.options),hud:createHud(resources),ctx:surface.ctx,
    running:false,disposed:false,raf:null,session:null,serial:-1,cut:-1,room:null,viewport:null,
    endpoint:true,driver:null,timing:null,view:null,cue:null,overlay:null,exclusions:[],
    lastPresentedTick:-1,presentCount:0,warmBudget:1.35,costs:{simulation:0,painting:0,warming:0}};
  prepareOpening(resources,activeSession(director),surface.viewport);
  loop.frame=ms=>{
    loop.raf=null;if(!loop.running||loop.disposed)return;
    try{presentFrame(loop,ms);}catch(e){stopLoop(loop);throw e;}
    if(loop.running)loop.raf=requestAnimationFrame(loop.frame);
  };
  return loop;
}
function edit(l,s,q,v) {
  l.stage.reducedFlashes=!!l.platform.options?.reducedFlashes;
  resetStage(l.stage,s,q);resetHud(l.hud);cutCamera(l.camera,q,s,v);
  Object.assign(l,{session:s,serial:q.serial,cut:s.cut,room:s.room,endpoint:true});
}
function menus(l,state,cmd,ms) {
  const p=l.platform,d=l.director;
  syncMenuOptions(l.menus,p.options);
  for(const a of menuInput(l.menus,cmd,{...state,nowMs:ms})){
    if(a.type==='options')syncMenuOptions(l.menus,applyOptions(p,a.patch));
    else if(a.type==='resume')d.resume();else if(a.type==='checkpoint')d.continueCheckpoint();
  }
}
function titles(l,s,q) {
  const b=s.boss;
  q.bossMeter=!!(b?.shattered&&b.hp>0&&!b.deathComplete);
  if(b){
    const age=b.age??b.stateTick;
    q.bossEntrance=!!(b.shattered&&b.hp>0&&age>=35&&age<112);
    q.bossNameAlpha=q.bossEntrance?Math.min(1,(age-34)/7,(112-age)/10):0;
    if(q.director){
      const id=b.hp<=0?'last-receipt':b.phase==='unleaded'||b.phaseIndex===2?'kiln-open':null;
      if(id){q.captionSpec=CAPTIONS[id];q.caption=q.captionSpec.text;}
    }
  }
  if(s.cleared){
    const age=s.clearTick==null?-1:s.simTick-s.clearTick;
    q.stageClear=age>=0&&(q.director||age<240);
    q.clearTicks=Math.max(0,age-(s.room.id===TERRACE?20:0));
  }
  if(q.bossEntrance||s.cleared||l.platform.options?.captions===false){q.caption='';q.captionAlpha=0;}
  return q;
}
function shakeLevel(v,level) {
  const k=Math.max(0,Math.min(1,level)),sx=Math.round(v.shakeX*k),sy=Math.round(v.shakeY*k);
  v.tx+=sx-v.shakeX;v.ty+=sy-v.shakeY;v.matrix.e=v.tx;v.matrix.f=v.ty;
  v.shakeX=sx;v.shakeY=sy;v.x=v.left=-v.tx/v.zoom;v.y=v.top=-v.ty/v.zoom;
  v.right=v.left+v.width;v.bottom=v.top+v.height;
}
export function presentFrame(l,ms=now()) {
  if(l.disposed)throw new Error('Disposed loop');
  const start=now(),{director:d,platform:p,stage,camera}=l;
  const timing=advanceClock(l.clock,ms),v=l.surface.viewport,resized=v.revision!==l.viewport?.revision;
  const old=activeSession(d),oldTick=old.tick,wasPaused=d.paused;
  const state=updateDriver(d,p.sample(ms),ms),input=state.command;
  menus(l,state,input,ms);
  if(input.pausePressed){acknowledgeInput(p,'pause');d.pauseLatched=false;}
  const menuFrame=wasPaused||state.paused||d.paused;
  if(menuFrame)acknowledgeInput(p,'all');
  const s=activeSession(d),film=d.mode==='director';
  const historical=film&&d.historicalUntil>=0;
  const repair=historical||timing.discontinuity||old===s&&oldTick!==s.tick;
  let q=presentationCue(d),cut=repair||s!==l.session||q.serial!==l.serial||l.room!==s.room||s.cut!==l.cut;
  if(cut)edit(l,s,q,v);else if(resized){cutCamera(camera,q,s,v);l.endpoint=true;}
  stage.reducedFlashes=!!p.options?.reducedFlashes;
  let ran=0,manual=input;
  const audible=[];
  const steps=film?Math.max(0,d.targetTick-s.tick):timing.steps;
  if(!menuFrame&&!d.paused)for(let i=0;i<steps;i++){
    const r=tickSession(s,nextCommand(d,manual));ran++;
    if(!film&&i===0){acknowledgeInput(p,'gameplay');manual=levels(input);}
    q=presentationCue(d);
    if(r.cut||l.room!==s.room||s.cut!==l.cut){audible.length=0;edit(l,s,q,v);cut=true;}
    const delivery=deliverStageTick(stage,s,r,{reducedFlashes:stage.reducedFlashes,cue:q});
    if(!historical)audible.push(...delivery);
    deliverHudTick(l.hud,r);
    if(!film&&r.milestones.length)d.progress=applyManualMilestones(p,r.milestones);
    const impact=stageImpact(stage);stepCamera(camera,s,impact?{...q,impact}:q,v);
    l.endpoint=r.cut||r.frozen||!r.advanced;
  }
  if(film)d.seekDebt=Math.max(0,d.targetTick-s.tick);
  q=titles(l,s,presentationCue(d));
  const alpha=l.endpoint||d.paused||s.frozen||menuFrame||cut||resized?1:timing.alpha;
  const view=sampleCamera(camera,alpha);shakeLevel(view,p.options?.shake??.85);
  const afterTicks=now(),bounds=paintStage(stage,s,view,q,alpha);
  const overlay=arrangeOverlay(l.layout,v,q,bounds);
  drawHud(l.ctx,l.hud,s,q,overlay);drawMenus(l.ctx,l.menus,s,q,overlay);
  presentAudio(p,{...timing,discontinuity:repair},q,s,view,audible);
  const afterPaint=now(),spare=1000/60-(afterPaint-start)-1.7;
  if(l.warmBudget>0&&spare>.25)warmResources(l.resources,following.get(d.take?.id)??TAKES[0],Math.min(spare,l.warmBudget));
  l.costs.simulation=afterTicks-start;l.costs.painting=afterPaint-afterTicks;l.costs.warming=now()-afterPaint;
  Object.assign(l,{driver:{...state,mode:d.mode,paused:d.paused,session:s,ran},viewport:{...v},cue:q,
    view,overlay,exclusions:bounds,timing,lastPresentedTick:s.tick});
  l.presentCount++;return l;
}
export function startLoop(l){if(!l.running&&!l.disposed){l.running=true;l.raf=requestAnimationFrame(l.frame);}}
export function stopLoop(l){l.running=false;if(l.raf!==null)cancelAnimationFrame(l.raf);l.raf=null;}
export function disposeLoop(l) {
  if(!l||l.disposed)return;
  stopLoop(l);l.disposed=true;disposeStage(l.stage);l.director.anchors.clear();l.director.reserve.length=0;
  for(const k of ['frame','session','room','director','camera','hud','layout','menus','stage','ctx','view',
    'driver','cue','overlay','surface','resources','platform'])l[k]=null;
  l.exclusions=[];
}