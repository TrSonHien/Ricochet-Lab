import {BULLET,HIT,SHOT,SPEED,angle,clamp,dist,sq,wrap} from './geometry.mjs';
export const HORIZON=12;
const AIM_TICKS=40;
const DROP=Array.from({length:AIM_TICKS},(_,i)=>[.994**i,.975**i,.855**i,.85**i,Math.exp(-i/42)]);
const WEIGHT=[.48,.34,.18];
export function predict(enemies,last,g) {
  return enemies.map(e=>{
    const old=last.get(e.id)??e;
    const vx=e.x-old.x,vy=e.y-old.y;
    const speed=clamp(vx*Math.cos(e.angle)+vy*Math.sin(e.angle),-SPEED,SPEED);
    const da=wrap(e.angle-old.angle);
    const tracks=[[],[],[]];
    for(let j=0;j<3;j++){
      const p={x:e.x,y:e.y}; let a=e.angle;
      for(const decay of DROP){
        if(j===1) a+=da*decay[3];
        g.move(p,a,speed*decay[j]/SPEED);
        tracks[j].push({...p});
      }
    }
    return {...e,tracks};
  });
}
export function incoming(state,me,self,g) {
  const risk=Array.from({length:HORIZON},()=>[]);
  let count=0;
  for(const shot of state.shots){
    if(sq(shot.x-me.x,shot.y-me.y)>((SHOT+SPEED)*HORIZON+.58)**2)continue;
    const p={...shot,vx:shot.vx/4,vy:shot.vy/4};
    outer:for(let t=0;t<HORIZON && --p.life>0;t++)for(let k=0;k<4;k++){
      if(!g.advance(p))break outer;
      if((p.bounces||p.owner!==self)&&sq(p.x-me.x,p.y-me.y)<(SPEED*(t+1)+.59)**2){risk[t].push(p.x,p.y);count++;}
    }
  }
  return count ? risk : null;
}
function intercept(me,track,reflect=p=>p){
  let p=reflect(track[0]);
  for(let k=0;k<4;k++) p=reflect(track[clamp(Math.round(dist(me,p)/SHOT)-1,0,AIM_TICKS-1)]);
  return p;
}
export function shotOptions(me,enemies,g,allowBanks){
  const options=[];
  for(const e of enemies){
    const d=dist(me,e), direct=g.clear(me,e,.05);
    if(d>10.2)continue;
    for(let j=0;j<3;j++){
      const p=intercept(me,e.tracks[j]);
      if(g.clear(me,p,.042)) options.push({heading:angle(me,p),priority:3.3-.23*d-.21*j});
    }
    if(direct) options.push({heading:angle(me,e),priority:2.8-.22*d});
    if(!allowBanks || d>6.4) continue;
    const banks=[];
    for(const [axis,face,low,high,sign] of g.faces){
      const m=axis?me.y:me.x, u=axis?me.x:me.y;
      if ((m-face)*sign<.14 || Math.abs(m-face)>4.4 || u<low-5 || u>high+5)continue;
      const reflect=p=>axis?{x:p.x,y:2*face-p.y}:{x:2*face-p.x,y:p.y};
      const p=intercept(me,e.tracks[0],reflect);
      const far=axis?p.y:p.x;
      if((far-face)*sign>-.12)continue;
      const len=dist(me,p);
      if(len>8.3)continue;
      const f=(face-m)/(far-m), side=u+((axis?p.x:p.y)-u)*f;
      if(side<low+.06 || side>high-.06)continue;
      // Shorten both legs slightly to remove the reflecting surface from LOS.
      const offset=face+sign*.085;
      const q=axis?{x:side,y:offset}:{x:offset,y:side};
      if(!g.clear(me,q,.04)||!g.clear(q,reflect(p),.04))continue;
      banks.push({heading:angle(me,p),priority:1.68-.11*len});
    }
    banks.sort((a,b)=>b.priority-a.priority);
    for(const {heading,priority} of banks.slice(0,2)) {
      options.push({heading,priority},{heading:heading+.035,priority:priority-.04},{heading:heading-.035,priority:priority-.04});
    }
  }
  options.sort((a,b)=>b.priority-a.priority);
  return options.filter((o,i)=>!options.slice(0,i).some(p=>Math.abs(wrap(o.heading-p.heading))<.017)).slice(0,11);
}
export function opportunity(plan,enemies,g){
  const p={...plan.path[0],vx:Math.cos(plan.heading)*SHOT/4,vy:Math.sin(plan.heading)*SHOT/4,bounces:0};
  const remaining=[7,7];
  let value=0;
  for(let t=0;t<AIM_TICKS;t++){
    for(let sub=0;sub<4;sub++){
      if(!g.advance(p))return value;
      const own=plan.path[Math.min(t,HORIZON-1)];
      if(p.bounces&&t<23&&(sq(p.x-own.x,p.y-own.y)<.34**2||sq(p.x-plan.path[0].x,p.y-plan.path[0].y)<.26**2))return -.4;
      for(let i=0;i<enemies.length;i++){
        const e=enemies[i];
        for(let j=0;j<3;j++){
          if(!(remaining[i]&(1<<j)))continue;
          const q=e.tracks[j][t];
          if(sq(p.x-q.x,p.y-q.y)<HIT**2){
            remaining[i]^=1<<j;
            value+=WEIGHT[j]*DROP[t][4]*(p.bounces?.91:1)*(e.hp===1?1.12:1);
          }
        }
      }
      if(value>=.69)return value;
    }
  }
  return value;
}
