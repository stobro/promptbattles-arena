import { LAYERS } from '../data/codex.js';
import { queryTiles } from './rooms.js';
import { machineFaces, attachmentPose } from './machinery.js';
import { queryActors } from '../entities/actors.js';

/*
 * All positions here are ROOM LOCAL. Body coordinates are the centre of
 * the soles, not the centre of the collision rectangle. w,h are the live
 * collision dimensions, in pixels. Gravity and acceleration are applied
 * by the controller, once per tick, BEFORE calling moveBody.
 *
 * Space = {room, machines?, registry?, ignoreId?}. An opened Room can
 * also be passed directly. A detached collision rig can supply arrays of
 * tiles and faces instead. Faces use the machinery/rooms.js convention.
 *
 * moveBody mutates position and clips velocity. delta is the intended
 * motion EXCLUDING support transport. A jump controller must clear
 * grounded before moving, adding supportVx/Vy ONCE if inheriting them.
 * Ordinary ground motion never adds chassis velocity to walking speed.
 *
 * Hit.t is a fraction of the supplied sweep. Hit.point is on the struck
 * feature; Hit.centre is the position of the travelling circle at impact.
 * Casts are ordered nearest first, with masonry before flesh at equal t.
 * A line-of-sight cast samples the current scene; sweepCapsule spans the
 * previous -> current tick. Set space.fromAlpha/toAlpha to narrow either
 * endpoint of a capsule sweep (both 1 for an instantaneous extended lash).
 */

const EPS = 1e-8;
const TIME_EPS = 1e-8;
const CONTACT = 0.001;
const SOLE = 0.54;             // minimum upward component of walkable normal
const MAX_CONTACTS = 10;
const BLOCK = LAYERS.SOLID | LAYERS.ONEWAY;
const EMPTY = Object.freeze([]);
const finite = Number.isFinite;
const num = (x, d = 0) => finite(x) ? x : d;
const sat = t => Math.max(0, Math.min(1, t));
const mix = (a, b, t) => a + (b - a) * t;
const pt = (x, y) => ({ x, y });
const cross = (x, y, u, v) => x * v - y * u;
const dot = (x, y, u, v) => x * u + y * v;
const mixPt = (a, b, t) => pt(mix(a.x,b.x,t), mix(a.y,b.y,t));

function rect(x, y, w, h) { return { x, y, w, h }; }

function span(x, y, dx, dy, rx, ry) {
  return rect(Math.min(x,x+dx)-rx, Math.min(y,y+dy)-ry,
    Math.abs(dx)+2*rx, Math.abs(dy)+2*ry);
}

function meets(a,b) {
  return a.x <= b.x+b.w && a.x+a.w >= b.x &&
    a.y <= b.y+b.h && a.y+a.h >= b.y;
}

function verts(r) {
  return [pt(r.x,r.y), pt(r.x+r.w,r.y), pt(r.x+r.w,r.y+r.h), pt(r.x,r.y+r.h)];
}

function dims(body) {
  const w = Math.max(CONTACT,num(body.w, num(body.width, 10)));
  const h = Math.max(CONTACT,num(body.h, num(body.height, 28)));
  return { w, h, hx:w/2, hy:h/2 };
}

function roomOf(space) { return space?.room ?? (space?.compiled ? space : null); }

function machinesOf(space) {
  const m = space?.machines;
  return m?.byId ? m : space?.machineSet ?? roomOf(space)?.machineSet;
}

function tilesIn(space,b,mask) {
  const room = roomOf(space);
  if (room?.compiled) return queryTiles(room,b,mask,[]);
  return (space?.tiles ?? EMPTY).filter(t =>
    (t.layer & mask) && meets(t.bounds ?? t,b));
}

function facesIn(space,b) {
  const faces = [];
  for (const t of tilesIn(space,b,BLOCK)) {
    for (const f of t.faces) if (!f.bounds || meets(f.bounds,b)) faces.push(f);
  }
  const m = machinesOf(space);
  if (m) faces.push(...machineFaces(m,b,[]));
  for (const f of space?.faces ?? EMPTY) {
    if (f.active !== false && (!f.bounds || meets(f.bounds,b))) faces.push(f);
  }
  return faces;
}

// The left-hand normal of a segment in y-down space is the outward normal
// of a clockwise boundary. A machine may declare the other side outward.
function orientation(f) {
  if (!f.normal) return 1;
  const dx=f.b.x-f.a.x, dy=f.b.y-f.a.y;
  return dy*f.normal.x-dx*f.normal.y < 0 ? -1 : 1;
}

function normal(x,y,fallbackX=0,fallbackY=-1) {
  const l = Math.hypot(x,y);
  return l > EPS ? pt(x/l,y/l) : pt(fallbackX,fallbackY);
}

function closest(x,y,ax,ay,bx,by) {
  const dx=bx-ax,dy=by-ay,len2=dx*dx+dy*dy;
  const u=len2 > EPS*EPS ? sat(((x-ax)*dx+(y-ay)*dy)/len2) : 0;
  const px=ax+dx*u, py=ay+dy*u;
  return {x:px,y:py,u,d2:(x-px)**2+(y-py)**2};
}

function interval(f,from,to) {
  const a=f.prevA ?? f.a, b=f.prevB ?? f.b;
  return {
    a:mixPt(a,f.a,from), b:mixPt(b,f.b,from),
    endA:mixPt(a,f.a,to), endB:mixPt(b,f.b,to)
  };
}

// Intersect a finite segment with a closed axis-aligned box. Also works
// for a point, a zero-width query or a segment parallel to a side.
function clipBox(ax,ay,bx,by,left,top,right,bottom) {
  let enter=0,leave=1;
  for (let i=0;i<2;i++) {
    const a=i?ay:ax, v=i?by-ay:bx-ax;
    const lo=i?top:left,hi=i?bottom:right;
    if (Math.abs(v)<EPS) {
      if (a<lo-EPS || a>hi+EPS) return null;
      continue;
    }
    let p=(lo-a)/v,q=(hi-a)/v;
    if (p>q) [p,q]=[q,p];
    enter=Math.max(enter,p); leave=Math.min(leave,q);
    if (enter>leave+EPS) return null;
  }
  return { enter:sat(enter),leave:sat(leave) };
}

function inPoly(p,vs) {
  let inside=false;
  for(let j=vs.length-1,i=0;i<vs.length;j=i++) {
    const a=vs[j],b=vs[i];
    if ((a.y>p.y)!==(b.y>p.y) &&
      p.x < (b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x) inside=!inside;
  }
  return inside;
}

function boxVsPoly(r,vs) {
  if (!vs?.length) return false;
  if (inPoly(pt(r.x+r.w*.5,r.y+r.h*.5),vs)) return true;
  for (let j=vs.length-1,i=0;i<vs.length;j=i++) {
    const a=vs[j], b=vs[i];
    if (clipBox(a.x,a.y,b.x,b.y,r.x,r.y,r.x+r.w,r.y+r.h)) return true;
  }
  return false;
}

/*
 * Polynomial roots on [0,1]. The common stationary-feature path needs
 * at most a quadratic. A hinged, changing-length face needs a quartic
 * for a round tip. Split at derivative roots: each remaining interval is
 * monotone, so neither a narrow impact nor a double (grazing) root relies
 * on a fixed number of temporal samples.
 */
function roots(coeff) {
  let n=coeff.length-1,scale=0;
  for(const a of coeff) scale=Math.max(scale,Math.abs(a));
  if(scale===0) return [];
  const tol=scale*3e-13;
  while(n>0 && Math.abs(coeff[n])<=tol) n--;
  const r=[];
  const add=v=>{
    if(finite(v) && v>=-TIME_EPS && v<=1+TIME_EPS) {
      v=sat(v);
      if (!r.some(x=>Math.abs(x-v)<1e-10)) r.push(v);
    }
  };
  if(n===1) add(-coeff[0]/coeff[1]);
  else if(n===2) {
    const [c,b,a]=coeff;
    const disc=b*b-4*a*c;
    if(disc>=-1e-14*(b*b+Math.abs(4*a*c))) {
      const s=Math.sqrt(Math.max(0,disc));
      const q=-.5*(b+(b<0?-s:s));
      if(q===0) add(-b/(2*a));
      else {add(q/a);add(c/q);}
    }
  } else if(n>2) {
    const derivative=coeff.slice(1,n+1).map((k,i)=>k*(i+1));
    const bounds=[0,...roots(derivative).filter(t=>t>0&&t<1),1];
    const value=t=>{
      let v=coeff[n];
      for(let i=n-1;i>=0;i--) v=v*t+coeff[i];
      return v;
    };
    let lo=bounds[0],v=value(lo);
    if(Math.abs(v)<=tol) add(lo);
    for(let j=1;j<bounds.length;j++) {
      const hi=bounds[j],w=value(hi);
      if(Math.abs(w)<=tol) add(hi);
      if((v<0)!==(w<0)) {
        let l=lo,h=hi;
        for(let k=0;k<42;k++) {
          const m=(l+h)*.5;
          if((value(m)<0)===(v<0)) l=m; else h=m;
        }
        add((l+h)*.5);
      }
      lo=hi;v=w;
    }
  }
  return r.sort((a,b)=>a-b);
}

// Coefficients of (B(t)-A(t)) cross (P(t)-A(t)).
function signedPolynomial(ex,ey,dex,dey,px,py,dpx,dpy) {
  return [cross(ex,ey,px,py),
    cross(ex,ey,dpx,dpy)+cross(dex,dey,px,py),
    cross(dex,dey,dpx,dpy)];
}

function approach(f,path,t,u,dx,dy) {
  const {a,b,endA:c,endB:d}=path;
  const sx=mix(b.x-a.x,d.x-c.x,t),sy=mix(b.y-a.y,d.y-c.y,t);
  const sign=orientation(f),n=normal(sign*sy,-sign*sx);
  const vx=mix(c.x-a.x,d.x-b.x,u),vy=mix(c.y-a.y,d.y-b.y,u);
  return {n,vx,vy,inward:(dx-vx)*n.x+(dy-vy)*n.y};
}

function oneWay(f) { return f.oneWay ?? ((f.layer & BLOCK)===LAYERS.ONEWAY); }
function dropThrough(body,f) {
  return oneWay(f) && (body.dropTicks>0 || body.dropThrough===true ||
    (body.dropThrough!=null && body.dropThrough===f.support));
}

/*
 * CCD of a translating body against a moving segment. At first contact
 * either a body corner meets the segment interior, or an endpoint enters
 * the body. Both events are solved analytically. Checking just the four
 * corners misses a narrow tread wholly underneath a wide pair of feet.
 */
function bodyFace(cx,cy,hx,hy,dx,dy,f,from,to) {
  const path=interval(f,from,to),{a,b,endA:c,endB:d}=path;
  const ex=b.x-a.x,ey=b.y-a.y,dex=d.x-c.x-ex,dey=d.y-c.y-ey;
  const rx=dx-(c.x-a.x),ry=dy-(c.y-a.y);
  const sign=orientation(f),n0=normal(sign*ey,-sign*ex);
  const centreGap=dot(cx-a.x,cy-a.y,n0.x,n0.y);
  const gap=centreGap-hx*Math.abs(n0.x)-hy*Math.abs(n0.y);
  if(oneWay(f) && gap < -0.32) return null;

  let best=null;
  function enter(t,u,depth=0) {
    if(t < -TIME_EPS || t>1+TIME_EPS || (best && t>=best.t-TIME_EPS)) return;
    t=sat(t);
    const {n,vx,vy,inward}=approach(f,path,t,u,dx,dy);
    if(inward>=-EPS && depth<=CONTACT) return;
    const ax=mix(a.x,c.x,t),ay=mix(a.y,c.y,t);
    const bx=mix(b.x,d.x,t),by=mix(b.y,d.y,t);
    const x=cx+t*dx,y=cy+t*dy;
    // Walking ALONG a wall's top endpoint is not walking INTO the wall.
    if(Math.abs(n.y)<EPS &&
       ((Math.min(ay,by)>=y+hy-EPS && dy-vy<=EPS) ||
        (Math.max(ay,by)<=y-hy+EPS && dy-vy>=-EPS))) return;
    if(Math.abs(n.x)<EPS &&
       ((Math.min(ax,bx)>=x+hx-EPS && dx-vx<=EPS) ||
        (Math.max(ax,bx)<=x-hx+EPS && dx-vx>=-EPS))) return;
    best={t,u,face:f,normal:n,point:pt(mix(ax,bx,u),mix(ay,by,u)),
      surfaceX:vx,surfaceY:vy,depth};
  }

  const l=cx-hx,r=cx+hx,t0=cy-hy,bot=cy+hy;
  const atStart=clipBox(a.x,a.y,b.x,b.y,l,t0,r,bot);
  if(atStart && centreGap>=-CONTACT) {
    // Clamp the correction to the REAL surface under the body. Extending
    // an uphill line beyond its endpoint can erroneously lift the body.
    const p0=atStart.enter,p1=atStart.leave;
    let u=(p0+p1)*.5, depth=Math.max(0,-gap);
    if(n0.y < -SOLE) {
      u=Math.abs(ey)<EPS?sat((cx-a.x)/(ex||1)):ey>0?p0:p1;
      depth=Math.min(depth,Math.max(0,bot-mix(a.y,b.y,u))*(-n0.y));
    }
    enter(0,sat(u),depth);
    if(best) return best;
  }

  for(const sx of [-hx,hx]) for(const sy of [-hy,hy]) {
    const px=cx+sx-a.x,py=cy+sy-a.y;
    const coeff=signedPolynomial(ex,ey,dex,dey,px,py,rx,ry);
    for(const t of roots(coeff)) {
      const fx=ex+t*dex,fy=ey+t*dey,len2=fx*fx+fy*fy;
      if(len2<EPS) continue;
      // Only the leading corner for this normal. A trailing corner
      // crossing the plane is an exit, not a second impact.
      if(sx*sign*fy>EPS || sy*(-sign*fx)>EPS) continue;
      const u=dot(px+rx*t,py+ry*t,fx,fy)/len2;
      if(u>=-EPS && u<=1+EPS) enter(t,sat(u));
    }
  }

  for(let i=0;i<2;i++) {
    const start=i?b:a,end=i?d:c;
    const hit=clipBox(start.x,start.y,end.x-dx,end.y-dy,l,t0,r,bot);
    if(!hit || (hit.enter===0 && centreGap<0)) continue;
    if(hit.enter===0 && atStart && gap < -CONTACT) continue;
    enter(hit.enter,i);
  }
  return best;
}

function supportMotion(f,u) {
  if(!f) return pt(0,0);
  const a=f.prevA ?? f.a,b=f.prevB ?? f.b;
  return pt(mix(f.a.x-a.x,f.b.x-b.x,u),mix(f.a.y-a.y,f.b.y-b.y,u));
}

function findFloor(body,hx,space,down,up,oldFace) {
  let hit=null,rank=Infinity;
  const b=rect(body.x-hx-CONTACT,body.y-up-CONTACT,
    2*hx+2*CONTACT,up+down+2*CONTACT);
  for(const f of facesIn(space,b)) {
    if(dropThrough(body,f)) continue;
    const {a,b:end}=f,dx=end.x-a.x,dy=end.y-a.y;
    const n=f.normal ?? normal(dy,-dx);
    if(n.y>=-SOLE || Math.abs(dx)<EPS) continue;
    const left=Math.max(body.x-hx,Math.min(a.x,end.x));
    const right=Math.min(body.x+hx,Math.max(a.x,end.x));
    if(right-left<EPS) continue;
    const x=Math.abs(dy)<EPS ? Math.min(right,Math.max(left,body.x)) :
      dy/dx>0 ? left : right;
    const u=sat((x-a.x)/dx),y=a.y+u*dy,dist=y-body.y;
    if(dist < -up-EPS || dist>down+EPS) continue;
    // Highest compatible support wins; prefer the existing shoe at the
    // exact seam so two neighbouring faces don't swap control every tick.
    const v=dist+(f.id===oldFace?-0.0001:0);
    if(v<rank) {
      rank=v;
      hit={t:1,face:f,normal:pt(n.x,n.y),point:pt(x,y),u,depth:0};
    }
  }
  return hit;
}

function setSupport(body,hit) {
  const f=hit?.face, u=hit?.u ?? 0;
  const v=supportMotion(f,u);
  body.grounded=!!hit;
  body.support=f?.support ?? f?.id ?? null;
  body.supportFace=f?.id ?? null;
  body.supportU=u;
  body.supportVx=v.x;body.supportVy=v.y;
}

export function moveBody(body,delta,space,out={}) {
  const {hx,hy}=dims(body);
  const x0=body.x,y0=body.y, grounded=!!body.grounded,oldFace=body.supportFace;
  let dx=num(delta?.x, num(delta?.dx, num(body.vx)));
  let dy=num(delta?.y, num(delta?.dy, num(body.vy)));
  const hits=out.hits ?? (out.hits=[]);
  hits.length=0;
  out.left=out.right=out.ceiling=out.truncated=false;
  out.carriedX=out.carriedY=0;
  out.floor=null;
  if(grounded && body.support!=null) {
    const f=facesIn(space,rect(x0-hx-2,y0-4,hx*2+4,8)).find(f=>
      (oldFace!=null ? f.id===oldFace : f.support===body.support) && !dropThrough(body,f));
    if(f) {
      const v=supportMotion(f,sat(num(body.supportU,.5)));
      out.carriedX=v.x;out.carriedY=v.y;
      dx+=v.x;dy+=v.y;
    }
  }

  let from=0,lastFloor=null;
  for(let iter=0;iter<MAX_CONTACTS && from<1-EPS;iter++) {
    const cx=body.x,cy=body.y-hy;
    const candidates=facesIn(space,span(cx,cy,dx,dy,hx+.4,hy+.4));
    let first=null;
    for(const f of candidates) {
      if(dropThrough(body,f)) continue;
      const h=bodyFace(cx,cy,hx,hy,dx,dy,f,from,1);
      if(!h) continue;
      if(!first || h.t<first.t-TIME_EPS ||
        (Math.abs(h.t-first.t)<=TIME_EPS &&
          (h.depth>first.depth+CONTACT ||
            (Math.abs(h.depth-first.depth)<=CONTACT && h.normal.y<first.normal.y)))) first=h;
    }
    if(!first) {body.x+=dx;body.y+=dy;from=1;break;}
    const t=first.t, n=first.normal, remains=1-t;
    const at=mix(from,1,t);
    body.x+=dx*t;body.y+=dy*t;
    if(first.depth>CONTACT) {
      body.x+=n.x*(first.depth+CONTACT);
      body.y+=n.y*(first.depth+CONTACT);
    }

    let rx=(dx-first.surfaceX)*remains,ry=(dy-first.surfaceY)*remains;
    const inward=dot(rx,ry,n.x,n.y);
    if(n.y < -SOLE) {
      lastFloor=first;
      // Deliberate walk speed is specified horizontally, not along the
      // hypotenuse. Gravity against a slope must not creep sideways.
      if(inward<0) ry=-rx*n.x/n.y;
      if(num(body.vy)>0) body.vy=0;
    } else {
      if(n.y>SOLE) {
        out.ceiling=true;
        if(num(body.vy)<0) body.vy=0;
      } else if(n.x>0) {
        out.left=true;
        if(num(body.vx)<0) body.vx=0;
      } else {
        out.right=true;
        if(num(body.vx)>0) body.vx=0;
      }
      if(inward<0) {rx-=inward*n.x;ry-=inward*n.y;}
    }
    dx=rx+first.surfaceX*remains;
    dy=ry+first.surfaceY*remains;
    first.t=at;
    first.support=first.face.support;
    hits.push(first);
    from=at;
    if(iter===MAX_CONTACTS-1 && from<1-EPS) out.truncated=true;
  }

  const stay=grounded && num(body.vy)>=-CONTACT;
  const snap=stay ? Math.min(5,0.36+Math.abs(body.x-x0-out.carriedX)*1.5) : .035;
  const floor=lastFloor || stay || num(body.vy)>=0 ?
    findFloor(body,hx,space,snap,lastFloor?.face.prevA ? .38 : .06,oldFace) : null;
  if(floor) {
    body.y=floor.point.y;
    body.vy=0;
  }
  setSupport(body,floor);
  out.floor=floor;
  out.grounded=body.grounded;
  out.support=body.support;
  out.supportFace=body.supportFace;
  out.supportU=body.supportU;
  out.supportVx=body.supportVx;out.supportVy=body.supportVy;
  out.landed=!grounded && body.grounded;
  out.leftGround=grounded && !body.grounded;
  out.dx=body.x-x0;out.dy=body.y-y0;
  return out;
}

/* Continuous round tip vs a segment with two independently moving ends.
 * The round caps are tested separately; it is NOT a sweep against the
 * feature's enlarged axis-aligned bounding box (wrong at diagonal tips).
 */
function roundEdge(start,end,r,path,f=null) {
  const {a,b,endA:c,endB:d}=path;
  const dx=end.x-start.x,dy=end.y-start.y;
  const ex=b.x-a.x,ey=b.y-a.y,deX=d.x-c.x-ex,deY=d.y-c.y-ey;
  const px=start.x-a.x,py=start.y-a.y,dpx=dx-(c.x-a.x),dpy=dy-(c.y-a.y);
  const r2=r*r,way=f && oneWay(f),sign=f?orientation(f):1;
  const startN=normal(sign*ey,-sign*ex);
  if(way && dot(px,py,startN.x,startN.y)<-CONTACT) return null;
  let best=null;
  function take(t) {
    if(best && t>=best.t) return;
    const centre=mixPt(start,end,t),atA=mixPt(a,c,t),atB=mixPt(b,d,t);
    const q=closest(centre.x,centre.y,atA.x,atA.y,atB.x,atB.y);
    if(q.d2>(r+1e-6)**2) return;
    const vx=dx-mix(c.x-a.x,d.x-b.x,q.u),vy=dy-mix(c.y-a.y,d.y-b.y,q.u);
    const faceN=normal(sign*(atB.y-atA.y),-sign*(atB.x-atA.x));
    if(way && dot(vx,vy,faceN.x,faceN.y)>=-EPS) return;
    let n=q.d2>EPS*EPS ? normal(centre.x-q.x,centre.y-q.y) : faceN;
    if(!way && q.d2<=EPS*EPS && dot(n.x,n.y,vx,vy)>0) n=pt(-n.x,-n.y);
    best={t,u:q.u,centre,point:pt(q.x,q.y),normal:n};
  }
  take(0);
  if(best) return best;

  for(let k=0;k<2;k++) {
    const x=k?px-ex:px,y=k?py-ey:py,vx=k?dpx-deX:dpx,vy=k?dpy-deY:dpy;
    for(const t of roots([x*x+y*y-r2,2*(x*vx+y*vy),vx*vx+vy*vy])) take(t);
  }

  const [e0,e1,e2]=signedPolynomial(ex,ey,deX,deY,px,py,dpx,dpy);
  let coeff;
  if(r===0) coeff=[e0,e1,e2];
  else {
    coeff=[e0*e0-r2*(ex*ex+ey*ey),
      2*(e0*e1-r2*(ex*deX+ey*deY)),
      2*e0*e2+e1*e1-r2*(deX*deX+deY*deY),2*e1*e2,e2*e2];
  }
  for(const t of roots(coeff)) take(t);
  return best;
}

function insideHit(start,end) {
  return {t:0,u:0,centre:pt(start.x,start.y),point:pt(start.x,start.y),
    normal:normal(start.x-end.x,start.y-end.y)};
}

function sweptPolygon(start,end,r,before,after) {
  if(inPoly(start,before)) return insideHit(start,end);
  let hit=null;
  for(let i=0,j=before.length-1;i<before.length;j=i++) {
    const h=roundEdge(start,end,r,{a:before[j],b:before[i],endA:after[j],endB:after[i]});
    if(h && (!hit || h.t<hit.t)) hit=h;
  }
  return hit;
}

function tileVertices(room,t,alpha) {
  if(!t.local || alpha===1) return t.polygon;
  const pose=room?.framePose?.(t.frame,alpha);
  if(!pose) return t.polygon;
  const m=pose.matrix;
  return t.local.polygon.map(p=>pt(m.e+m.a*p.x+m.c*p.y,m.f+m.b*p.x+m.d*p.y));
}

function boxAt(old,b,alpha) {
  if(!old || alpha===1) return b;
  if(alpha===0) return old;
  return rect(mix(old.x,b.x,alpha),mix(old.y,b.y,alpha),
    mix(old.w,b.w,alpha),mix(old.h,b.h,alpha));
}

function ignore(space,id) {
  return id!=null && (space?.ignoreId===id || space?.ignoreIds?.has(id));
}

function sweep(space,a,b,r,mask,out,from,to) {
  out.length=0;
  if(!mask) return out;
  const dx=b.x-a.x,dy=b.y-a.y,distance=Math.hypot(dx,dy),room=roomOf(space);
  const broad=span(a.x,a.y,dx,dy,r+CONTACT,r+CONTACT);
  function add(h,kind,id,layer,mat,fields) {
    if(!h) return;
    h.kind=kind;h.id=id;h.layer=layer;h.material=mat;h.distance=distance*h.t;
    h.x=h.point.x;h.y=h.point.y;
    Object.assign(h,fields);out.push(h);
  }
  for(const tile of tilesIn(space,broad,mask)) {
    if(ignore(space,tile.id)) continue;
    let h=null,fHit=null;
    const open=tile.oneWay || tile.kind==='ledge';
    if(!open && tile.polygon?.length>=3 &&
      inPoly(a,tileVertices(room,tile,from))) h=insideHit(a,b);
    if(!h && tile.faces?.length) {
      for(const f of tile.faces) {
        const z=roundEdge(a,b,r,interval(f,from,to),f);
        if(z && (!h || z.t<h.t)) {h=z;fHit=f;}
      }
    } else if(!h && tile.polygon) {
      h=sweptPolygon(a,b,r,tileVertices(room,tile,from),tileVertices(room,tile,to));
    }
    add(h,'tile',tile.id,tile.layer,tile.material,{tile,face:fHit,target:tile});
  }
  const machines=machinesOf(space);
  for(const f of [...machineFaces(machines,broad,[]),...(space?.faces ?? EMPTY)]) {
    if(f.active===false || !((f.layer ?? LAYERS.SOLID)&mask) || ignore(space,f.machine)) continue;
    const h=roundEdge(a,b,r,interval(f,from,to),f);
    add(h,'face',f.id,f.layer ?? LAYERS.SOLID,f.material,
      {face:f,machineId:f.machine,target:f});
  }
  if(machines) {
    for(const pin of machines.anchors) {
      const layer=pin.spec.layer ?? LAYERS.GRAPPLE ?? LAYERS.ANCHOR;
      if(!(mask&layer) || ignore(space,pin.id)) continue;
      const id=`${pin.machine.id}/${pin.id}`;
      const p=attachmentPose(machines,id,from),q=attachmentPose(machines,id,to);
      if(!p || !q) continue;
      const rad=num(pin.spec.radius,4);
      const h=roundEdge(a,b,r+rad,{a:p,b:p,endA:q,endB:q});
      if(h) {
        h.point.x+=h.normal.x*rad;h.point.y+=h.normal.y*rad;
        add(h,'anchor',id,layer,'brass',{pin,machineId:pin.machine.id,target:pin});
      }
    }
  }
  const registry=space?.registry;
  if(registry) {
    broad.swept=from!==1 || to!==1;
    for(const actor of queryActors(registry,broad,mask,[])) {
      if(ignore(space,actor.id)) continue;
      let first=null,box=null;
      for(const h of actor.worldBoxes) {
        if(!(mask&h.layer)) continue;
        const start=boxAt(h.previous,h,from),end=boxAt(h.previous,h,to);
        const z=sweptPolygon(a,b,r,verts(start),verts(end));
        if(z && (!first || z.t<first.t)) {first=z;box=h;}
      }
      add(first,'actor',actor.id,box?.layer,box?.material ?? actor.material,
        {actor,target:actor,actorId:actor.id,hurtbox:box});
    }
  }
  // Stable sort preserves physical survey order at exact ties. This also
  // keeps adjacent panes with the same contact time in painter's order.
  out.sort((u,v)=>u.t-v.t);
  return out;
}

export function sweepCapsule(space,a,b,radius=0,mask=-1,out=[]) {
  return sweep(space,a,b,Math.max(0,num(radius)),mask,out,
    sat(num(space?.fromAlpha,0)),sat(num(space?.toAlpha,1)));
}

export function castSegment(space,a,b,mask=BLOCK) {
  return sweep(space,a,b,0,mask,[],1,1)[0] ?? null;
}

/*
 * Rope pin is specified relative to the sole in WORLD-facing axes.
 * Gravity is external. Call once per attached tick. The correction only
 * shortens an overstretched rope; moving toward the bail can make slack.
 * Return tension and tangent speed for link geometry and release cues.
 * To sweep the correction as part of the body's motion, use the result
 * on a predicted body and give that delta to moveBody on the real one.
 */
export function constrainRope(body,anchor,length,input=0) {
  if(!anchor || !finite(length) || length<=0) throw new RangeError('Invalid rope constraint');
  const socket=input?.socket ?? body.ropeSocket;
  const x=body.x+num(socket?.x)-anchor.x,y=body.y+num(socket?.y)-anchor.y;
  const dist=Math.hypot(x,y),nx=dist>EPS?x/dist:0,ny=dist>EPS?y/dist:1;
  const tx=ny,ty=-nx,over=Math.max(0,dist-length);
  body.x-=nx*over;body.y-=ny*over;
  const avx=num(anchor.vx),avy=num(anchor.vy);
  let vx=num(body.vx)-avx,vy=num(body.vy)-avy;
  const radial=dot(vx,vy,nx,ny),taut=dist>=length-CONTACT;
  if(taut && radial>0) {vx-=nx*radial;vy-=ny*radial;}
  let drive=Math.max(-1,Math.min(1,num(input?.moveX,num(input))));
  const speed=dot(vx,vy,tx,ty),limit=Math.max(0,num(input?.maxSwingSpeed,5.5));
  // Horizontal effort has the greatest leverage at the bottom of the
  // swing. At a horizontal radius it can't inject arbitrary climb speed.
  drive*=tx*Math.max(0,num(input?.pump,.068));
  if(taut && speed*drive<limit*Math.abs(drive)) {
    const pump=Math.sign(drive)*Math.min(Math.abs(drive),Math.max(0,limit-Math.sign(drive)*speed));
    vx+=tx*pump;vy+=ty*pump;
  }
  body.vx=vx+avx;body.vy=vy+avy;
  return {taut,tension:taut?Math.max(0,radial)+over:0,
    tangentSpeed:dot(vx,vy,tx,ty),dx:-nx*over,dy:-ny*over};
}

export function canStand(body,space) {
  const {hx,h}=dims(body);
  const stand=Math.max(h,num(body.standHeight,num(body.standH,h)));
  if(stand<=h+EPS) return true;
  // Only the newly occupied slice is tested. A sole already resting on
  // a floor is not an obstruction, nor is the underside of a one-way.
  const b=rect(body.x-hx+CONTACT,body.y-stand+CONTACT,
    Math.max(EPS,hx*2-2*CONTACT),Math.max(EPS,stand-h-CONTACT));
  for(const t of tilesIn(space,b,LAYERS.SOLID)) {
    if(!t.oneWay && boxVsPoly(b,t.polygon)) return false;
  }
  for(const f of [...machineFaces(machinesOf(space),b,[]),...(space?.faces ?? EMPTY)]) {
    if(f.active!==false && !oneWay(f) &&
      clipBox(f.a.x,f.a.y,f.b.x,f.b.y,b.x,b.y,b.x+b.w,b.y+b.h)) return false;
  }
  return true;
}

// Two-sided area test, deliberately independent of support normals. A
// spike sensor may be concave, and a fast fall mustn't skip a thin blade.
export function testHazards(body,space,out=[]) {
  out.length=0;
  const {hx,hy}=dims(body),x0=num(body.prevX,body.x),y0=num(body.prevY,body.y);
  const dx=body.x-x0,dy=body.y-y0,oldH=num(body.prevH,2*hy),oldW=num(body.prevW,2*hx);
  const r0=rect(x0-oldW/2,y0-oldH,oldW,oldH);
  const r1=rect(body.x-hx,body.y-2*hy,2*hx,2*hy);
  const l=Math.min(r0.x,r1.x),t=Math.min(r0.y,r1.y);
  const broad=rect(l,t,Math.max(r0.x+r0.w,r1.x+r1.w)-l,Math.max(y0,body.y)-t);
  const oldCorners=verts(r0),newCorners=verts(r1),room=roomOf(space);
  for(const tile of tilesIn(space,broad,LAYERS.HAZARD)) {
    const before=tileVertices(room,tile,0),after=tileVertices(room,tile,1);
    let when=boxVsPoly(r0,before)?0:Infinity;
    if(when!==0) {
      for(let j=before.length-1,i=0;i<before.length;j=i++) {
        const path={a:before[j],b:before[i],endA:after[j],endB:after[i]};
        for(let k=0;k<4;k++) {
          const hit=roundEdge(oldCorners[k],newCorners[k],0,path);
          if(hit) when=Math.min(when,hit.t);
        }
        // Endpoint enters the expanding/contracting body. Clip four
        // linear inequalities, including a height change on landing.
        let enter=0,leave=1;
        const a=before[i],b=after[i];
        for(const [v,w] of [[a.x-r0.x,b.x-r1.x],[r0.x+r0.w-a.x,r1.x+r1.w-b.x],
          [a.y-r0.y,b.y-r1.y],[y0-a.y,body.y-b.y]]) {
          if(v<0 && w<0) {enter=2;break;}
          if(v<0) enter=Math.max(enter,-v/(w-v));
          if(w<0) leave=Math.min(leave,v/(v-w));
        }
        if(enter<=leave) when=Math.min(when,enter);
      }
    }
    if(finite(when)) out.push({
      t:when,id:tile.id,kind:tile.spec.kind,material:tile.material,
      tile,hazard:tile.spec,x:x0+dx*when,y:y0+dy*when
    });
  }
  out.sort((a,b)=>a.t-b.t || a.tile.index-b.tile.index);
  return out;
}