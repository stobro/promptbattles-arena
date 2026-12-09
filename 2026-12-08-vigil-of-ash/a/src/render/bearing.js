import { makeLayer } from './surface.js';

// The counterweight keeps the foot carriage horizontal in room space.
// The lens banks with the surrounding shell. Use ONE inverse view extent
// for every pass (including moving collision faces, silk and particles);
// don't rotate a screen-sized postcard and expose its four empty corners.
export function bearingExposure(st,s,v,u) {
  if(s.room.id!=='turning-chamber')return null;
  const m=s.room.framePose('drum',u);
  if(!m)return null;
  const h=s.hunter,x=h.prevX+(h.x-h.prevX)*u,y=h.prevY+(h.y-h.prevY)*u-h.h*.53;
  let weight=Math.max(0,Math.min(1,(111-Math.abs(x-m.x))/55));
  weight*=weight*(3-2*weight);
  if(weight<.001)return null;

  const theta=weight*(-.46+.17*Math.cos(m.turn*Math.PI*2));
  const z=1+weight*.42*(m.scale-1);
  const a=z*Math.cos(theta),b=z*Math.sin(theta),det=z*z;
  const cx=x*v.zoom+v.tx,cy=y*v.zoom+v.ty;
  const W=v.pixelWidth,H=v.pixelHeight;
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(const px of [0,W])for(const py of [0,H]){
    const dx=px-cx,dy=py-cy;
    const sx=cx+(a*dx+b*dy)/det,sy=cy+(-b*dx+a*dy)/det;
    left=Math.min(left,sx);right=Math.max(right,sx);
    top=Math.min(top,sy);bottom=Math.max(bottom,sy);
  }
  left=Math.floor(left)-2;top=Math.floor(top)-2;
  const width=Math.ceil((right-left+3)/32)*32,height=Math.ceil((bottom-top+3)/32)*32;
  let sheet=st.bearing;
  if(!sheet||sheet.width<width||sheet.height<height||sheet.viewport!==W){
    sheet=st.bearing=makeLayer(sheet?.viewport===W?Math.max(sheet.width,width):width,
      sheet?.viewport===W?Math.max(sheet.height,height):height);
    sheet.viewport=W;
  }
  const tx=v.tx-left,ty=v.ty-top,w=sheet.width/v.zoom,hh=sheet.height/v.zoom;
  const view={...v,tx,ty,left:-tx/v.zoom,top:-ty/v.zoom,width:w,height:hh,w,h:hh,
    pixelWidth:sheet.width,pixelHeight:sheet.height,screenWidth:sheet.width,screenHeight:sheet.height,
    matrix:{a:v.zoom,b:0,c:0,d:v.zoom,e:tx,f:ty}};
  view.x=view.left;view.y=view.top;view.right=view.left+w;view.bottom=view.top+hh;
  return {
    ctx:sheet.ctx,view,
    finish(c){
      c.save();c.imageSmoothingEnabled=false;
      c.setTransform(a,b,-b,a,cx+a*(left-cx)-b*(top-cy),cy+b*(left-cx)+a*(top-cy));
      c.drawImage(sheet.canvas,0,0);c.restore();
    },
    // The layout works in the original (unexpanded) viewport's pixels.
    screenBox(r){
      const x=r.x+r.w*.5-cx,y=r.y+r.h*.5-cy;
      const w=Math.abs(a)*r.w+Math.abs(b)*r.h,h=Math.abs(b)*r.w+Math.abs(a)*r.h;
      return {...r,x:cx+a*x-b*y-w*.5,y:cy+b*x+a*y-h*.5,w,h};
    }
  };
}