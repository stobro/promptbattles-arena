import { createSession, tickSession } from '../src/systems/play.js';
import { createPilot, drivePilot, observePlay } from '../src/systems/pilot.js';
import { createDirector, updateDriver, activeSession, nextCommand } from '../src/systems/director.js';
import { neutralCommand } from '../src/core/input.js';
import { TAKES } from '../src/data/reel.js';

// Isolated browser regression, usable with the renderer's resource stock
// or headless simulation resources. No DOM events, storage or audio.
// Check the photographed beats at their actual addresses, not merely
// whether a boss or a machine existed somewhere in a 12-second block.
export function verifyExposures(resources={}) {
  const checks=[],samples=[],d=createDirector(resources,null,0);
  const note=(name,pass,detail)=>checks.push({name,pass:!!pass,detail});
  for(const t of TAKES){
    const s=createSession(resources,t.entry,t.seed),p=createPilot(t,t.seed),ob={};
    let phaseAt=-1,fireAt=-1,clearAt=-1,guard=0,travel=0;
    const receipts=new Map(),supports=new Set();
    for(let i=0;i<t.ticks-1;i++){
      const r=tickSession(s,drivePilot(p,observePlay(s,ob),s.tick));
      const a=s.hunter.arsenal;
      if(a.phase==='guard'&&r.advanced){guard++;travel+=Math.abs(a.guardSpeed);}
      supports.add(s.hunter.support);
      for(const e of r.events){
        if(!receipts.has(e.type))receipts.set(e.type,s.tick);
        if(e.type==='leadFracture')phaseAt=s.tick;
        if(e.type==='pixelFire')fireAt=s.tick;
        if(e.type==='bossDeathEnd')clearAt=s.tick;
        if(e.type==='hit')receipts.set(`${e.weapon}/${e.targetKind}`,s.tick);
      }
      if(s.tick!==Math.floor(t.ticks*.82)&&s.tick!==t.ticks-1)continue;
      const ms=(t.startTick+s.tick)*1000/60+.00001;
      const driver=updateDriver(d,{command:neutralCommand(),activityMs:-Infinity},ms);
      const exposed=activeSession(d);
      while(exposed.tick<driver.targetTick)tickSession(exposed,nextCommand(d));
      const same=exposed.tick===s.tick&&exposed.simTick===s.simTick&&exposed.room.id===s.room.id&&
        exposed.hunter.x===s.hunter.x&&exposed.hunter.y===s.hunter.y&&
        exposed.boss?.hp===s.boss?.hp&&exposed.cleared===s.cleared;
      note(`${t.id}: sparse exposure ${s.tick}`,same);
      samples.push({seconds:ms/1000,room:exposed.room.id,hp:exposed.boss?.hp});
    }
    if(t.id==='drain-comber')note('bellworks: downward fight and taper',
      receipts.has('chain/tollkeeper')&&receipts.has('candleBreak'),[...receipts]);
    if(t.id==='breaking-procession')note('loaded leaves actually fall',receipts.has('bridgeFall'));
    if(t.id==='walking-choir')note('travels between moving treads',
      [...supports].filter(id=>String(id).startsWith('choir-tread')).length>=2,[...supports]);
    if(t.id==='counterturn')note('sustained guard with a real knight contact',
      guard>=24&&travel>.9&&(receipts.has('guard/knight')||receipts.has('deflect')),{guard,travel});
    if(t.id==='armorial-passage')note('armorial seal removed',receipts.has('passage'));
    if(t.id==='silk-tremor')note('widow leaves the ceiling',receipts.has('spiderDrop'));
    if(t.id==='royal-audience'){
      note('glassfall precedes fracture',receipts.get('glassBreak')<phaseAt);
      note('relic hits the exposed Heir',receipts.get('relic/heir')>phaseAt);
      note('fire before clear',fireAt>phaseAt&&clearAt>fireAt);
      note('moonlight victory has a readable hold',s.cleared&&s.room.id==='peal-terrace'&&clearAt<t.ticks-90,
        {phaseAt,fireAt,clearAt,room:s.room.id});
    }
  }
  return {ok:checks.every(q=>q.pass),checks,samples};
}