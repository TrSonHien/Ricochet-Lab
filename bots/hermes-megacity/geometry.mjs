// Geometry for the public, axis-ordered Ricochet Lab arcade integrator.
export const TURN=.18, SPEED=.098, BODY=.24, BULLET=.036, HIT=BODY+BULLET, SHOT=.26;
const TAU=2*Math.PI, BIN=2;
export const wrap=a=>a-TAU*Math.floor((a+Math.PI)/TAU);
export const clamp=(x,l,h)=>Math.max(l,Math.min(h,x));
export const sq=(x,y)=>x*x+y*y;
export const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
export const angle=(a,b)=>Math.atan2(b.y-a.y,b.x-a.x);
function segment(x,y,dx,dy,l,t,r,b) {
  if (!dx && (x<l||x>r) || !dy && (y<t||y>b)) return false;
  let enter=0,exit=1;
  if(dx) { const a=(l-x)/dx,c=(r-x)/dx; enter=Math.max(enter,Math.min(a,c)); exit=Math.min(exit,Math.max(a,c)); }
  if(dy) { const a=(t-y)/dy,c=(b-y)/dy; enter=Math.max(enter,Math.min(a,c)); exit=Math.min(exit,Math.max(a,c)); }
  return enter<=exit;
}
export function geometry(s) {
  const w=s.width,h=s.height,nx=Math.ceil(w/BIN),ny=Math.ceil(h/BIN);
  const cols=x=>clamp(Math.floor(x/BIN),0,nx-1),rows=y=>clamp(Math.floor(y/BIN),0,ny-1);
  const boxes=s.walls.map(({x,y,w,h})=>[x,y,x+w,y+h]);
  const buckets=Array.from({length:nx*ny},()=>[]);
  // Buckets already include the largest point-query clearance.
  for (const wall of boxes) {
    const [l,t,r,b]=wall;
    for(let j=rows(t-.5);j<=rows(b+.5);j++) for(let i=cols(l-.5);i<=cols(r+.5);i++) buckets[j*nx+i].push(wall);
  }
  function block(x,y,pad=BODY) {
    if (x<pad||y<pad||x>w-pad||y>h-pad) return true;
    for(const [l,t,r,b] of buckets[rows(y)*nx+cols(x)]) if(x>l-pad&&x<r+pad&&y>t-pad&&y<b+pad) return true;
    return false;
  }
  function clear(a,b,pad=BULLET) {
    if (Math.min(a.x,b.x,a.y,b.y)<pad||Math.max(a.x,b.x)>w-pad||Math.max(a.y,b.y)>h-pad) return false;
    const dx=b.x-a.x,dy=b.y-a.y;
    const x0=Math.min(a.x,b.x),x1=Math.max(a.x,b.x),y0=Math.min(a.y,b.y),y1=Math.max(a.y,b.y);
    for(const [l,t,r,k] of boxes) {
      if(x1<l-pad||x0>r+pad||y1<t-pad||y0>k+pad) continue;
      if(segment(a.x,a.y,dx,dy,l-pad,t-pad,r+pad,k+pad)) return false;
    }
    return true;
  }
  function move(p,hd,throttle) {
    const dx=Math.cos(hd)*SPEED*throttle,dy=Math.sin(hd)*SPEED*throttle;
    if(!block(p.x+dx,p.y)) p.x+=dx;
    if(!block(p.x,p.y+dy)) p.y+=dy;
  }
  function advance(p) {
    let rebound=false;
    if(block(p.x+p.vx,p.y,BULLET)){p.vx=-p.vx;rebound=true;} else p.x+=p.vx;
    if(block(p.x,p.y+p.vy,BULLET)){p.vy=-p.vy;rebound=true;} else p.y+=p.vy;
    if(rebound) p.bounces++;
    return p.bounces<=4;
  }
  // Only the outward-facing sides are valid banks; exact tracing refines the candidate.
  const faces=[[0,BULLET,0,h,1],[0,w-BULLET,0,h,-1],[1,BULLET,0,w,1],[1,h-BULLET,0,w,-1]];
  for(const [l,t,r,b] of boxes) faces.push([0,l-BULLET,t,b,-1],[0,r+BULLET,t,b,1],[1,t-BULLET,l,r,-1],[1,b+BULLET,l,r,1]);
  return {w,h,block,clear,move,advance,faces};
}
