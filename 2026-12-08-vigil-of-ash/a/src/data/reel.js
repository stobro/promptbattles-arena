import { ACTORS, REGALIA, LORE } from './codex.js';
import { TICK_HZ } from '../core/clock.js';

export const REEL_SECONDS=60;
function freeze(v) {
  if(v&&typeof v==='object'&&!Object.isFrozen(v)){
    for(const q of Object.values(v))freeze(q);
    Object.freeze(v);
  }
  return v;
}
const caption=(text,extra={})=>({text,margin:'lowerCentre',face:'blackletter',ramp:'ivory',shadow:'ink',...extra});
export const CAPTIONS=freeze({
  'wet-procession':caption('The Drowned Toll',{initial:'I'}),
  'first-levy':caption('Bellmaker’s Lane'),'curtain-watch':caption('Before the Vesper Gate'),
  'drain-comber':caption('The Flooded Bellworks'),'gibbet-path':caption('The Unshriven Wood'),
  'axe-window':caption('Flight of the Sill Rook'),'empty-palms':caption('Nave of the Empty Palms'),
  'silver-transfer':caption('The Suspended Vigil'),'lamp-ride':caption('The Candle Ferry'),
  'breaking-procession':caption('The Slate Procession'),'walking-choir':caption('The Walking Choir'),
  'counterturn':caption('The Orrery of Arrears'),'armorial-passage':caption('Behind the Arms of Ordel'),
  'dry-choir':caption('The Dry Choir'),'silk-tremor':caption('Font of the Unbaptised Hours'),
  'royal-audience':caption('Hall of Investiture'),
  'heir-name':caption(LORE.heir,{treatment:'cartouche'}),
  'kiln-open':caption(LORE.phaseTwo),'last-receipt':caption('A Debt Discharged'),
  'moon-dais':caption(LORE.clear,{treatment:'clearSeal'})
});
const entry=(room,landmark,checkpoint,secondary,encounters=[],extra={})=>({
  room,landmark,checkpoint,facing:1,secondary,encounters,hp:ACTORS.hunter.hp,
  charge:REGALIA.charge.starting,flags:[],machineTick:0,...extra
});
const cam=(interest,zoom,ahead,extra={})=>({subject:'hunter',interest,zoom,ahead,headroom:56,
  safeX:[.08,.92],safeY:[.15,.84],portrait:{fitInterest:true,minZoom:.56,maxAhead:12},...extra});
let cursor=0;
function shot(id,endTick,seed,e,route,phrases,camera,cue,extra={}) {
  const startTick=cursor;cursor=endTick;
  let last=0;
  const goals=phrases.map(([to,action,at,details])=>{
    const g={from:last,to,action,at,...details};
    if(to<=last)throw new Error(`Empty phrase in ${id}`);
    last=to;return g;
  });
  if(last!==endTick-startTick)throw new Error(`Bad splice in ${id}`);
  return {id,startTick,endTick,ticks:last,start:startTick/TICK_HZ,end:endTick/TICK_HZ,
    seed,entry:e,route,goals,camera,cue,caption:id,cut:'matchFoot',title:false,...extra};
}
export const TAKES=freeze([
  shot('wet-procession',360,0x19b10001,
    entry('floodtoll','mile-stone','road-start','blade'),
    'wet-procession',[
      [156,'march','bridge-mouth',{pace:.82}],
      [264,'cross','dry-post',{pace:.88}],
      [316,'march','chapel-turn',{pace:.85}],
      [360,'strike','chapel-turn',{target:'chapel-collector',aim:[1,0]}]
    ],cam('crown-fort',1.13,18,{dolly:[[0,-9],[178,1],[359,9]],horizon:.51}),'peal',
    {cut:'open',title:true,titleTicks:[0,360],titleOut:[326,360],controls:true,
      flashSource:'climate',titleVariant:'splitBell'}),

  shot('first-levy',505,0x6e8b1002,entry('bell-lane','first-watch','road-start','blade',['shop-levy'],
    {foot:{x:18,y:181}}),'collectors-row',[
    [36,'strike','first-watch',{target:'tax-west',aim:[1,0]}],
    [93,'jump','barrow-wheel',{support:'barrow-bed'}],
    [145,'strike','barrow-wheel',{target:'roof-listener',aim:[1,-1],allowJump:true}]
  ],cam('tax-west',1.61,8,{interestBeats:[[66,'roof-listener']]}),'procession'),

  shot('drain-comber',628,0x6e8b1004,entry('bell-lane','drain-toe','road-start','blade',
    ['grate-levy','kiln-flight'],{foot:{x:325,y:154},support:'gutter-walk'}),'collectors-row',[
    [33,'strike','drain-toe',{target:'drain-comber',aim:[0,1],maintainSupport:'gutter-walk'}],
    [69,'strike','drain-toe',{target:'grate-light',aim:[1,1],alignX:325,maintainSupport:'gutter-walk'}],
    [102,'collect','drain-bottom',{item:'tithe',dropThrough:true}],
    [123,'strike','drain-bottom',{target:'kiln-rook',aim:[1,-1],allowJump:true}]
  ],cam('drain-comber',1.66,8,{interestBeats:[[31,'grate-light'],[80,'kiln-rook']]}),'procession'),

  shot('gibbet-path',763,0xbd6e1005,entry('rookwood','hanging-path','ward-altar','axe',['rook-gibbet']),
    'rook-flight',[
    [49,'dropStrike','hanging-path',{target:'root-watch',aim:[-1,1],dropFrom:'gibbet-limb'}],
    [85,'approach','brook-lip',{stopX:242}],
    [135,'strike','brook-lip',{target:'cage-bones',aim:[-1,-1],allowJump:true}]
  ],cam('cage-bones',1.49,1),'rook-antiphon'),
  shot('axe-window',956,0xbd6e1006,entry('rookwood','axe-window','ward-altar','axe',['ward-intercept']),
    'rook-flight',[
    [149,'throw','axe-window',{weapon:'axe',target:'ward-rook',lead:true,allowJump:true}],
    [172,'collect','axe-window',{followDrop:true}],[193,'march','ward-altar',{pace:.87}]
  ],cam('ward-rook',1.56,13,{followProjectile:'axe'}),'rook-antiphon'),
  shot('curtain-watch',1080,0x6e8b1003,entry('vesper-gate','bridge-vigil','keep-watch','blade',['west-vigil'],
    {facing:-1,foot:{x:309,y:171}}),'curtain-ascent',[
    [38,'strike','bridge-vigil',{target:'bridge-duty',aim:[-1,0]}],
    [77,'approach','sealed-palm',{alignX:'arch-rook',handOffset:true}],
    [124,'strike','sealed-palm',{target:'arch-rook',aim:[0,-1],allowJump:true}]
  ],cam('bridge-duty',1.39,6,{interestBeats:[[48,'arch-rook']]}),'rook-antiphon'),

  shot('empty-palms',1176,0x7ab11007,entry('statue-nave','worn-names','first-vigil','axe',['aisle-warden'],
    {foot:{x:220,y:174}}),'palm-procession',[
    [44,'strike','statue-fight',{target:'palm-warden',aim:[1,0]}],
    [96,'bait','statue-fight',{target:'palm-warden',evade:'jump',punish:'strike'}]
  ],cam('palm-warden',1.36,7),'stone-litany',{cut:'matchArch'}),
  shot('silver-transfer',1272,0x7ab11008,entry('spike-gulf','ring-cast','ring-vigil','axe',[],
    {machineTick:91,foot:{x:98,y:175}}),'silver-transfer',[
    [22,'grapple','ring-cast',{machine:'toll-ring',socket:'eye',aim:[1,-1]}],
    [96,'pumpRelease','ring-release',{machine:'toll-ring',direction:1,toward:'vigil-lamp',minVX:1.25}]
  ],cam('toll-ring/eye',1.46,8,{interestBeats:[[67,'vigil-lamp/deck']]}),'stone-litany'),
  shot('lamp-ride',1380,0x7ab1ca11,entry('spike-gulf','lamp-seat','ring-vigil','axe',[],
    {support:'vigil-lamp',local:{x:0,y:79},machineTick:51}),'silver-transfer',[
    [64,'ride','lamp-seat',{machine:'vigil-lamp'}],
    [98,'jump','far-lip',{fromSupport:'vigil-lamp',direction:1}],
    [108,'approach','far-lip']
  ],cam('vigil-lamp/deck',1.42,4),'stone-litany'),
  shot('breaking-procession',1606,0x7ab11009,entry('processional-bridge','first-leaf','ring-vigil','blade',[],
    {foot:{x:75,y:175}}),'breaking-procession',[
    [157,'cross','safe-flags',{noWait:true,pace:.88}],
    [194,'strike','safe-flags',{target:'stair-votive',aim:[1,0],crouch:true}],
    [226,'march','stair-entry',{pace:.8}]
  ],cam('middle-leaf',1.47,-23),'stone-litany'),
  shot('walking-choir',1800,0x7ab1100a,entry('choir-stairs','third-tread','choir-vigil','axe',['choir-harness'],
    {support:'choir-tread-3',local:{x:-6,y:0},machineTick:62}),'walking-choir',[
    [45,'jump','fourth-tread',{support:'choir-tread-4'}],
    [96,'bait','fourth-tread',{target:'walking-harness',evade:'jump',punish:'strike'}],
    [150,'jumpStrike','harness-tread',{support:'choir-tread-5',target:'walking-harness',aim:[1,0]}],
    [194,'jump','sixth-tread',{support:'choir-tread-6'}]
  ],cam('walking-harness',1.49,10),'stone-litany'),

  shot('counterturn',2004,0x8ade100b,entry('turning-chamber','axle-centre','axle-vigil','blade',
    ['counterweight-knights'],{support:'level-dais',local:{x:0,y:49},machineTick:32}),'counterturn',[
    [25,'strikeHold','axle-centre',{target:'axle-paladin',aim:[1,0]}],
    [181,'guard','axle-centre',{support:'level-dais',target:'axle-paladin',rearTarget:'bearing-ghost',
      sweep:[[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]],octantTicks:4}],
    [204,'cross','level-east']
  ],cam('axle-paladin',1.86,0,{horizonLock:true,interestBeats:[[70,'bearing-ghost']]}),
  'uneven-measure',{cut:'matchAxle'}),
  shot('armorial-passage',2130,0x8ade100c,entry('turning-chamber','wall-cast','axle-vigil','blade',[],
    {machineTick:312}),'counterturn',[
    [67,'strike','wall-cast',{target:'arms-of-ordel',aim:[1,0],untilFlag:'ordel-arms-open'}],
    [100,'approach','behind-arms',{requireFlag:'ordel-arms-open'}],[126,'exit','clasp-door',{portal:'east-high'}]
  ],cam('arms-of-ordel',1.5,13),'uneven-measure'),
  shot('dry-choir',2250,0x8ade100d,entry('hidden-ossuary','clasp-niche','axle-vigil','blade',[],
    {foot:{x:104,y:103},flags:['ordel-arms-open']}),'dry-choir-descent',[
    [38,'strike','clasp-niche',{target:'choir-clasp',aim:[1,0],crouch:true}],
    [74,'collect','clasp-niche',{item:'clasp'}],[120,'approach','choir-end',{continueTo:'confluence'}]
  ],cam('ivory-case',1.50,5),'buried-voices'),
  shot('silk-tremor',2520,0x8ade100e,entry('water-crypt','west-island','font-vigil','axe',['font-descent']),
    'font-passage',[
    [39,'approach','widow-listen',{look:'thread-rosette'}],
    [89,'approach','thread-shadow'],
    [160,'strike','thread-shadow',{target:'font-widow',aim:[0,-1],repeat:true}],
    [212,'evade','west-lid',{target:'font-widow',punish:'strike'}],
    [270,'approach','font-launch',{allowJump:true}]
  ],cam('font-widow',1.31,6,{fit:['thread','hunter','basin']}),'buried-voices'),

  shot('royal-audience',3600,0xc01d100f,entry('glass-throne','glassfall','last-vigil','axe',['many-paned-heir'],
    {charge:17,foot:{x:264,y:177}}),'final-investiture',[
    [91,'march','hand-bait',{look:'investiture-glass',pace:.8}],
    [234,'bait','hand-bait',{target:'heir-behind-lead',evade:'jump',punish:'strike'}],
    [414,'duel','furnace-reach',{target:'heir-behind-lead',throwOn:'rain-of-names',stopThrowingAtHP:36}],
    [522,'duel','furnace-reach',{target:'heir-behind-lead',followSocket:'furnace',equipNext:'relic'}],
    [685,'throw','furnace-reach',{target:'heir-behind-lead',weapon:'relic',requirePhase:'unleaded',once:true}],
    [878,'duel','furnace-reach',{target:'heir-behind-lead',preferLethal:'chain'}],
    [1080,'collect','moon-dais',{after:'bossDeathEnd',item:'seal',whileWaiting:'finishDuel'}]
  ],cam('heir-behind-lead',1.52,6,{fit:['hunter','crown','nearHand'],headroom:125}),
  'crown-in-lead',{cut:'matchPane',
    react:[{event:'glassBreak',framing:'shardFan',impulse:2.2,decayTicks:15},
      {event:'bossName',caption:'heir-name',hold:81},
      {event:'leadFracture',caption:'kiln-open',music:'furnace-inversion'},
      {event:'lastReceipt',caption:'last-receipt',framing:'finalLash'},
      {event:'bossDeathEnd',caption:'moon-dais',music:'rain-answer',framing:'moonlight',holdToCut:true}]})
]);

if(cursor!==REEL_SECONDS*TICK_HZ)throw new Error('Reel does not close on the downbeat');
export const SEEK_ANCHORS=freeze(Object.fromEntries(TAKES.map((t,i)=>[t.id,
  Array.from({length:Math.ceil(t.ticks/30)},(_,j)=>({id:`${t.id}:${30*j}`,take:t.id,tick:30*j,
    pageTick:t.startTick+30*j,seed:t.seed,parentTick:j?30*(j-1):null,source:j?'simulation':'entry',
    warmFrom:TAKES[Math.max(0,i-1)].id}))])));

export function findTake(seconds) {
  if(!Number.isFinite(seconds))return TAKES[0];
  const tick=Math.floor((((seconds%REEL_SECONDS)+REEL_SECONDS)%REEL_SECONDS)*TICK_HZ+1e-7);
  return TAKES.find(t=>tick<t.endTick)??TAKES.at(-1);
}