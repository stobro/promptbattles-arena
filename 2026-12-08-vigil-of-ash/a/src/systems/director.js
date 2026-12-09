import { reelPhase, TICK_HZ } from '../core/clock.js';
import { sampleInput, lastActivity, neutralCommand } from '../core/input.js';
import { TAKES, CAPTIONS, REEL_SECONDS, findTake } from '../data/reel.js';
import { createSession, tickSession, snapshotSession, restoreSession } from './play.js';
import { createPilot, restorePilot, observePlay, drivePilot } from './pilot.js';

const HZ=TICK_HZ,IDLE_MS=3000,STEP=1000/HZ;
const finite=Number.isFinite;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const address=(take,phase)=>clamp(Math.floor(phase*HZ+1e-7)-take.startTick,0,take.ticks-1);

// An anchor is a photograph of BOTH machines (simulation and controller).
// Do not cache presentation events as gameplay or use a future photograph
// just because it is closer. There is one bank per deterministic take.
function remember(d) {
  const s=d.reel;
  if(!s||!s.tick||s.tick%60||s.tick>=d.take.ticks)return;
  let bank=d.anchors.get(d.take.id);
  if(!bank)d.anchors.set(d.take.id,bank=new Map());
  if(bank.has(s.tick))return;
  bank.set(s.tick,{session:snapshotSession(s),memory:structuredClone(d.pilot.memory)});
}
function enter(d,t) {
  d.take=t;d.reel=createSession(d.resources,t.entry,t.seed);
  d.pilot=createPilot(t,t.seed);d.observation={};d.shotSerial++;
}
function command(d) {
  return drivePilot(d.pilot,observePlay(d.reel,d.observation),d.reel.tick);
}
function rollTo(d,goal) {
  while(d.reel.tick<goal){remember(d);tickSession(d.reel,command(d));}
}
function position(d,t,goal,reconstruct=false) {
  if(!d.reel||t!==d.take)enter(d,t);
  let best=-1,anchor=null;
  for(const [k,a] of d.anchors.get(t.id)??[])if(k<=goal&&k>best){best=k;anchor=a;}
  if(anchor&&(reconstruct||d.reel.tick>goal||best>d.reel.tick)){
    restoreSession(d.reel,anchor.session);restorePilot(d.pilot,anchor);
    d.observation={};d.shotSerial++;
  }else if(d.reel.tick>goal||(reconstruct&&d.reel.tick!==0))enter(d,t);
  rollTo(d,goal);
}

export function activeSession(d){return d.mode==='manual'?d.manual:d.reel;}

export function seekReel(d,seconds) {
  d.phase=finite(seconds)?((seconds%REEL_SECONDS)+REEL_SECONDS)%REEL_SECONDS:0;
  const take=findTake(d.phase);
  d.targetTick=address(take,d.phase);
  position(d,take,d.targetTick,true);
  d.seekDebt=0;
  // On display, re-expose the preceding effects rather than painting a
  // correct HP value in an empty hall with all of its shards missing.
  d.reexpose=true;
  return d.reel;
}

function saved(d) {
  const p=d.progress??{};
  d.manual=createSession(d.resources,{
    checkpoint:p.checkpoint?.id??p.checkpoint,secondary:p.secondary,charge:p.charge,
    flags:p.flags,openedPassages:p.openedPassages,visited:p.visitedRooms??p.visited,
    regalia:p.regalia,discoveries:p.discoveries,cleared:p.cleared===true
  },0x76656e6e);
  d.mode='manual';d.paused=false;d.lastTouch=d.lastMs;d.shotSerial++;
  return d.manual;
}
export function createDirector(resources={},progress=null,pageOrigin=performance.now()) {
  if(!finite(pageOrigin))throw new TypeError('Invalid reel time origin');
  const d={
    resources,progress,pageOrigin,lastMs:pageOrigin,phase:0,cycle:0,mode:'director',
    paused:false,manual:null,reel:null,pilot:null,take:null,targetTick:0,seekDebt:0,
    observation:{},shotSerial:0,anchors:new Map(),reserve:[],
    command:neutralCommand(),lastTouch:-Infinity,lastSourceActivity:-Infinity,
    pauseLatched:false,driverState:null,historicalUntil:0,reexpose:false
  };
  enter(d,TAKES[0]);
  d.continueCheckpoint=()=>saved(d);
  d.resume=()=>{if(d.mode==='manual'){d.paused=false;d.lastTouch=d.lastMs;}};
  return d;
}
function read(input,ms) {
  if(!input)return [neutralCommand(),-Infinity];
  if(input.command)return [input.command,input.activityMs??input.lastActivityMs??-Infinity];
  if('moveX' in input||'strikePressed' in input||'pausePressed' in input)
    return [input,input.activityMs??-Infinity];
  return [sampleInput(input,ms),lastActivity(input)];
}
function human(c) {
  return !!(c.moveX||c.aimX||c.aimY||c.crouch||c.strike||c.jump||c.secondary||
    c.jumpPressed||c.jumpReleased||c.strikePressed||c.strikeReleased||
    c.secondaryPressed||c.secondaryReleased||c.switchPressed||c.pausePressed||c.sweep?.length);
}
export function updateDriver(d,input,nowMs=performance.now()) {
  const ms=finite(nowMs)?Math.max(nowMs,d.pageOrigin):d.lastMs,dt=ms-d.lastMs;
  const phase=reelPhase(ms,d.pageOrigin),cycle=Math.floor((ms-d.pageOrigin)/(1000*REEL_SECONDS));
  const wrap=cycle!==d.cycle;
  d.lastMs=ms;d.phase=phase;d.cycle=cycle;d.historicalUntil=-1;
  const [cmd,at]=read(input,ms);d.command=cmd;
  const fresh=finite(at)&&at>d.lastSourceActivity&&at<=ms+STEP&&ms-at<IDLE_MS;
  if(finite(at))d.lastSourceActivity=Math.max(at,d.lastSourceActivity);
  const activity=human(cmd)||fresh;
  if(activity)d.lastTouch=ms;
  let returned=false;
  if(d.mode==='director'&&activity){
    // Claim the frame the player actually saw, not the other end of a
    // seek that happened to fall on the key-down timestamp.
    if(!d.manual){
      d.manual=d.reel;d.reel=null;d.pilot=null;
    }
    d.mode='manual';d.paused=false;d.shotSerial++;d.seekDebt=0;
  }else if(d.mode==='manual'&&!d.paused&&!activity&&ms-d.lastTouch>=IDLE_MS){
    d.mode='director';d.shotSerial++;returned=true;
  }

  if(d.mode==='director'){
    const take=findTake(phase),goal=address(take,phase);
    const changed=d.take!==take||!d.reel||wrap;
    if(changed)enter(d,take);
    const due=goal-d.reel.tick;
    // Normal 30/60/120 Hz rendering never takes a historical shortcut.
    // On a cold seek reconstruct the last exposure interval (in the loop,
    // through the real event consumers). Bounded *lag* here used to show
    // tick 15 of the entrance at a page address in the final duel.
    if(returned||d.reexpose||due<0||due>6||dt>250||dt<0){
      const head=Math.max(0,goal-96);
      position(d,take,head,returned||d.reexpose||due<0);
      d.historicalUntil=goal;d.shotSerial++;
    }
    d.targetTick=goal;d.seekDebt=Math.max(0,goal-d.reel.tick);d.reexpose=false;
  }
  if(d.mode==='manual'&&cmd.pausePressed){
    if(!d.pauseLatched){d.paused=!d.paused;d.lastTouch=ms;}
    d.pauseLatched=true;
  }else d.pauseLatched=false;

  const manual=d.mode==='manual',s=activeSession(d);
  return d.driverState={mode:d.mode,driver:d.mode,manual,director:!manual,session:s,
    paused:d.paused,active:activity,command:cmd,targetTick:manual?Infinity:d.targetTick,
    due:d.paused?0:manual?Infinity:d.seekDebt,take:manual?null:d.take,phase,
    shotSerial:d.shotSerial,idleMs:Math.max(0,ms-d.lastTouch)};
}
export function nextCommand(d,manual=d.command) {
  if(d.paused)return neutralCommand();
  if(d.mode==='manual')return manual??neutralCommand();
  remember(d);return command(d);
}

export function presentationCue(d) {
  const film=d.mode==='director',s=activeSession(d),take=film?d.take:null;
  const t=film?s.tick:s.simTick,title=!!take?.title;
  const card=film?CAPTIONS[take.caption]??{text:take.id}:null,b=s.boss;
  const entered=!!b&&b.state==='entrance',clear=s.cleared;
  return {
    driver:d.mode,mode:d.mode,manual:!film,director:film,paused:d.paused,
    serial:d.shotSerial,shotSerial:d.shotSerial,phaseSeconds:d.phase,reelSeconds:d.phase,
    take,takeId:take?.id??null,takeTick:t,localSeconds:t/HZ,
    simTick:s.simTick,poseTick:s.tick,title,showTitle:title,camera:take?.camera,shot:take?.camera,
    caption:card?.text??'',captionSpec:card,
    captionAlpha:card?clamp(Math.min((t+5)/12,(take.ticks-t+1)/10),0,1):0,
    logoAlpha:title?clamp((6-d.phase)*2.5,0,1):0,controls:title,
    checkpoint:d.progress?.checkpoint??null,bossName:b?'The Many-Paned Heir':null,
    bossEntrance:entered,bossNameAlpha:entered?clamp((b.stateTick+2)/15,0,1):0,
    bossPhase:b?.phase??null,cleared:clear,stageClear:clear&&s.clearTick!=null,
    clearTicks:clear&&s.clearTick!=null?Math.max(0,s.simTick-s.clearTick):0,
    music:clear?'rain-answer':b?.phase==='unleaded'?'furnace-inversion':take?.cue,
    cut:s.cut,catchingUp:film&&d.seekDebt>6
  };
}