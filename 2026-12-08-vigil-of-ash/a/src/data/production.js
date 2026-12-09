import { ROAD_ROOMS, ROAD_VISTAS } from './road.js';
import { KEEP_ROOMS, KEEP_VISTAS } from './keep.js';
import { DEEP_ROOMS, DEEP_VISTAS } from './underkeep.js';
import { buildAtlas } from '../world/rooms.js';

export const HUNTER_SCALE = 1.2;
export const TERRACE = 'peal-terrace';

const lane = ROAD_ROOMS.find(r => r.id === 'bell-lane');
const borrowed = (id,x,y) => ({...lane.props.find(p => p.id === id),x,y,layer:'back'});

function road(r) {
  if (r === lane) return {
    ...r,
    props:r.props.map(p => p.id === 'discarded-bell' ? {...p,x:610,y:178,layer:'back'} : p),
    // Two distinct fighting lanes. The first collector never patrols onto
    // the cart; the second silhouette is on the far side of the shop.
    spawns:r.spawns.map(p => {
      switch(p.id) {
        case 'tax-west': return {...p,x:72,y:181,leash:[36,80]};
        case 'roof-listener': return {...p,x:164,leash:[154,180],variant:1};
        case 'drain-comber': return {...p,x:331,y:186,leash:[316,351]};
        case 'kiln-rook': return {...p,x:418,y:132,flightY:117};
        default: return p;
      }
    }),
    ledges:r.ledges.map(p=>p.id==='gutter-walk'?{...p,x:291,w:55}:p),
    breakables:r.breakables.map(p=>p.id==='grate-light'?{...p,x:366}:p)
  };
  if (r.id !== 'floodtoll') return r;
  return {
    ...r,
    props:[
      borrowed('soot-house',32,181), borrowed('twig-gate',99,184),
      borrowed('wickseller',397,181), borrowed('bell-frame',546,177),
      borrowed('wax-shrine',588,181), ...r.props
    ],
    spawns:r.spawns.map(p => p.id === 'chapel-collector' ?
      {...p,x:511,y:177,leash:[464,571]} : p)
  };
}

function drum(r) {
  if(r.id!=='turning-chamber')return r;
  return {
    ...r,
    machines:r.machines.map(m => m.id !== 'turning-drum' ? m : {
      ...m,motion:{...m.motion,period:196,phase:.092,scaleAmp:.19,scalePeriod:154}
    }),
    // Both opponents have an uninterrupted walkable approach. In
    // particular the rear knight needn't pathfind across a ledge seam.
    spawns:r.spawns.map(p=>{
      if(p.kind!=='knight')return p;
      const dx=p.id==='axle-paladin'?36:-43;
      return {...p,x:177+dx,y:154,support:'level-dais',local:{x:dx,y:49},
        leash:[124,231],variant:dx<0?1:0};
    })
  };
}

const gallery = KEEP_ROOMS.find(r => r.id === 'processional-bridge');
const throne = KEEP_ROOMS.find(r => r.id === 'glass-throne');
const exit = {
  ...throne.portals[0],id:'dais-door',direction:1,
  bounds:{x:489,y:127,w:16,h:56},requires:'unsealed-sky',
  to:{room:TERRACE,landmark:'outer-door'}
};

function keep(r) {
  if (r === throne) return {...r,portals:[...r.portals,exit]};
  if (r.id !== 'spike-gulf') return r;
  return {
    ...r,
    props:r.props.map(p => p.id === 'teeth' ? {...p,y:p.y-12,tipY:p.tipY-12} :
      p.id === 'bell-sled' ? {...p,x:63,y:203} : p),
    hazards:r.hazards.map(p => ({...p,bounds:{...p.bounds,y:p.bounds.y-12,h:p.bounds.h+12}}))
  };
}

const terrace = {
  id:TERRACE,name:'Terrace of the Last Peal',region:'road',
  originX:4464,width:408,height:224,seed:0x61ca7,
  vista:'toll-moon',score:'rain-answer',route:null,
  climate:{kind:'interior',density:0,wind:-.23,mist:.28,lightning:[],runoff:false},
  profiles:[{
    ...throne.profiles[2],id:'open-pavement',
    points:[[0,183],[169,183],[211,176],[408,176]].map(([x,y]) => ({x,y}))
  }],
  props:[
    {...gallery.props.find(p => p.id === 'procession-rail'),x:250,y:176},
    {...gallery.props.find(p => p.id === 'bearer-east'),x:365,y:176},
    {...gallery.props.find(p => p.id === 'near-merlon'),x:99,y:192}
  ],
  landmarks:[
    {id:'outer-door',x:172,y:182,purpose:'portal',radius:5},
    {id:'moon-dais',x:214,y:176,purpose:'clear',radius:5}
  ],
  waterSpans:[],hazards:[],ledges:[],spawns:[],breakables:[],machines:[],triggers:[],
  portals:[{...throne.portals[0],id:'terrace-return',direction:-1,
    bounds:{x:0,y:80,w:6,h:112},to:{room:throne.id,landmark:'east-dodge'}}]
};

export function productionAtlas() {
  const vistas=KEEP_VISTAS.map(v => v.id!=='gulf-height'?v:{
    ...v,motifs:v.motifs.map(m=>({...m,x:-28,y:85}))
  });
  return buildAtlas([
    ROAD_ROOMS.map(road),KEEP_ROOMS.map(keep),DEEP_ROOMS.map(drum),[terrace]
  ],[ROAD_VISTAS,vistas,DEEP_VISTAS]);
}