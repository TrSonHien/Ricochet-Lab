// Ricochet Lab Triad controller. Public observation in, one arcade action out.
const TAU = 2 * Math.PI;
const TURN = .18, SPEED = .098, SHOT = .26;
const TANK_R = .24, SHOT_R = .036, HIT = TANK_R + SHOT_R;
const HORIZON = 15;
const STOP = Object.freeze({move:0, turn:0, fire:false});
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const wrap = a => a - TAU * Math.floor((a + Math.PI) / TAU);
const aimBetween = (a,b) => Math.atan2(b.y-a.y,b.x-a.x);
const norm2 = (x,y) => x*x+y*y;
const deadZone = (angle, goal) => clamp(wrap(goal-angle), -TURN, TURN);
const DECAYS = Array.from({length:49}, (_,t) => [.99**t,.984**t,.84**t,.93**t,.5**t,.83**t]);

function barriers(s, pad) {
  return s.walls.map(w => [w.x-pad,w.y-pad,w.x+w.w+pad,w.y+w.h+pad]);
}
function blocked(x, y, walls, width, height, pad) {
  if (x < pad || y < pad || x > width-pad || y > height-pad) return true;
  for (const [l,t,r,b] of walls) if (x>l && x<r && y>t && y<b) return true;
  return false;
}
function hasLine(x,y,u,v,walls) {
  const dx = u-x, dy = v-y;
  for (const [l,t,r,b] of walls) {
    if ((x<l && u<l) || (x>r && u>r) || (y<t && v<t) || (y>b && v>b)) continue;
    const a = dx ? (l-x)/dx : -Infinity, c = dx ? (r-x)/dx : Infinity;
    const d = dy ? (t-y)/dy : -Infinity, e = dy ? (b-y)/dy : Infinity;
    if (Math.max(0,Math.min(a,c),Math.min(d,e)) <= Math.min(1,Math.max(a,c),Math.max(d,e))) return false;
  }
  return true;
}
function rollTank(x,y,a,move,env) {
  const dx = Math.cos(a)*move*SPEED, dy = Math.sin(a)*move*SPEED;
  if (!blocked(x+dx,y,env.body,env.w,env.h,TANK_R)) x += dx;
  if (!blocked(x,y+dy,env.body,env.w,env.h,TANK_R)) y += dy;
  return [x,y];
}
// Same axis-order and substep size as the public game's projectile integrator.
function bulletStep(p, env) {
  const {wall,w,h}=env;
  let bounce=false;
  if (blocked(p.x+p.vx,p.y,wall,w,h,SHOT_R)) {p.vx=-p.vx; bounce=true;}
  else p.x+=p.vx;
  if (blocked(p.x,p.y+p.vy,wall,w,h,SHOT_R)) {p.vy=-p.vy; bounce=true;}
  else p.y+=p.vy;
  if (bounce) p.bounces++;
  return p.bounces<=4;
}
function incoming(s, self, myself, env) {
  const points=Array.from({length:HORIZON}, () => []);
  for (const shot of s.shots) {
    if (norm2(shot.x-myself.x,shot.y-myself.y)>norm2(HORIZON*(SHOT+SPEED)+.45,0)) continue;
    const p={...shot,vx:shot.vx/4,vy:shot.vy/4};
    outer: for(let t=0;t<HORIZON && --p.life>0;t++) {
      for(let k=0;k<4;k++) {
        if(!bulletStep(p,env)) break outer;
        if(p.owner!==self || p.bounces) points[t].push(p.x,p.y);
      }
    }
  }
  return points;
}
function tracks(enemy, previous, env) {
  const {x,y,angle,id}=enemy;
  const last=previous.get(id);
  const dx=last ? x-last.x : 0, dy=last ? y-last.y : 0;
  const speed=clamp(dx*Math.cos(angle)+dy*Math.sin(angle),-SPEED,SPEED);
  const turn=last ? clamp(wrap(angle-last.angle),-TURN,TURN) : 0;
  const models=[[],[],[]];
  const turnFade = Math.abs(turn) > .07 ? 4 : 5;
  for (let k=0;k<models.length;k++) {
    let px=x,py=y,a=angle;
    for(const decay of DECAYS) {
      if(k===1) a+=turn*decay[3];
      if(k===2) a+=turn*decay[turnFade];
      [px,py]=rollTank(px,py,a,speed*decay[k]/SPEED,env);
      models[k].push({x:px,y:py});
    }
  }
  return {...enemy,models};
}
// Generate aim lines against possible future positions, including one frame ricochet.
function shotAngles(me, enemies, env) {
  const aims=[];
  for (const e of enemies) for (let mirror=0;mirror<5;mirror++) {
    const model=e.models[0];
    const reflect=p=>({x:mirror===1 ? 2*SHOT_R-p.x : mirror===2 ? 2*(env.w-SHOT_R)-p.x:p.x,
      y:mirror===3 ? 2*SHOT_R-p.y : mirror===4 ? 2*(env.h-SHOT_R)-p.y:p.y});
    let pt=reflect(e), d=0;
    for(let i=0;i<4;i++) {
      d=Math.hypot(me.x-pt.x,me.y-pt.y);
      pt=reflect(model[clamp(Math.round(d/SHOT)-1,0,model.length-1)]);
    }
    if(mirror && d>10.2) continue;
    if(!mirror && !hasLine(me.x,me.y,pt.x,pt.y,env.wall)) continue;
    const a=aimBetween(me,pt);
    aims.push({angle:a,weight:(mirror ? .62:1)*Math.exp(-d/13)*(e.hp===1 ? 1.1:1)});
    if(!mirror) aims.push({angle:aimBetween(me,e),weight:.82*Math.exp(-d/13)});
  }
  return aims;
}
function shotWorth(plan, enemies, env) {
  const {x,y,angle}=plan;
  // A plan is an evasion hypothesis, not a promise to stay put; center fire
  // and a bounced return too close to the intended path are rejected.
  const p={x,y,vx:Math.cos(angle)*SHOT/4,vy:Math.sin(angle)*SHOT/4,bounces:0};
  let benefit=0;
  const tried=enemies.map(()=>[false,false,false]);
  for(let t=0;t<48;t++) {
    for(let k=0;k<4;k++) {
      if(!bulletStep(p,env)) return benefit;
      if(p.bounces && t<26) {
        const own=plan.path[Math.min(t,HORIZON-1)];
        if(norm2(p.x-own[0],p.y-own[1])<.34**2) return benefit ? benefit*.64 : -1;
      }
      enemies.forEach((e,i)=>{
        for(let j=0;j<3;j++) {
          const u=e.models[j][t];
          if(!tried[i][j] && norm2(p.x-u.x,p.y-u.y)<HIT*HIT) {
            tried[i][j]=true;
            benefit+=(j===0 ? .45 : j===1 ? .36 : .19)*Math.exp(-t/65)*(p.bounces ? .85:1)*(e.hp===1 ? 1.13:1);
          }
        }
      });
    }
  }
  return benefit;
}
function nearest(e, x, y) {
  return Math.hypot(e.x-x,e.y-y);
}
function positionScore(x,y,enemies,env,hold) {
  let visible=0, nearestDist=Infinity, crossfire=0, bestAim=-Infinity;
  for(const e of enemies) {
    const d=nearest(e,x,y);
    nearestDist=Math.min(d,nearestDist);
    const opening=hasLine(e.x,e.y,x,y,env.wall);
    if(opening) visible++;
    const angle=aimBetween(e,{x,y});
    const exposed=Math.abs(wrap(e.angle-angle));
    if(opening) crossfire+=Math.max(0,1-exposed/1.8)*Math.max(0,1-d/10)*(e.cooldown<=2 ? 1.2:.9);
    const desired=hold ? 5.6 : 3.45;
    bestAim=Math.max(bestAim, -Math.abs(d-desired)*.33 - (opening ? 0:1.08) + Math.min(1.25,exposed)*.21);
  }
  const edge=Math.min(x,y,env.w-x,env.h-y)-TANK_R;
  const wallPenalty=Math.max(0,.82-edge)*1.1;
  const collision=Math.max(0,1.55-nearestDist)*2;
  const separation=enemies.length>1 ? Math.max(0,visible-1)*(hold ? .95:.43) : 0;
  const preserving=hold ? (visible ? 0 : .85) + Math.min(8,nearestDist)*.21 : 0;
  return bestAim+preserving-separation-crossfire*(hold ? .91:.68)-wallPenalty-collision;
}
function makePlan(me,enemies,env,bullet,goal,move,aims,hold,sideBias) {
  let {x,y,angle}=me;
  const turn=deadZone(angle,goal)/TURN;
  let danger=0, graze=0, first;
  const path=[];
  for(let k=0;k<HORIZON;k++) {
    angle+=deadZone(angle,goal);
    const [u,v]=rollTank(x,y,angle,move,env);
    if(!enemies.some(e=>norm2(e.models[0][k].x-u,e.models[0][k].y-v)<.478**2)) { x=u; y=v; }
    if(!k) first={x,y,angle};
    path.push([x,y]);
    const points=bullet[k];
    let close=Infinity;
    for(let i=0;i<points.length;i+=2) close=Math.min(close,norm2(x-points[i],y-points[i+1]));
    if(close<HIT*HIT) danger=Math.max(danger,17+(HORIZON-k)*1.17);
    if(close<.69**2) graze+=4*(.69-Math.sqrt(close))*(1-k/(HORIZON+3));

  }
  let orientation=0;
  for(const t of aims) orientation=Math.max(orientation,t.weight/(1+1.9*Math.abs(wrap(t.angle-angle))));
  const current=positionScore(x,y,enemies,env,hold);
  const mid=path[5];
  const moving=Math.hypot(me.x-x,me.y-y);
  const bias=sideBias ? Math.max(0,Math.sin(wrap(aimBetween(me,enemies[0])-Math.atan2(y-me.y,x-me.x)))*sideBias)*.11 : 0;
  const score=current+.36*positionScore(mid[0],mid[1],enemies,env,hold)+orientation*(hold ? .72:1.36)
    + Math.min(1,moving)* (hold ? .21:.3)+bias-danger-graze-.03*Math.abs(turn);
  return {...first,turn,move,path,score,danger};
}

export function createFreeForAllBot() {
  let previous=new Map(), env;
  return (state, side) => {
    const self=state.tanks.findIndex(t=>t.id===side), me=state.tanks[self];
    if(!me?.hp) return STOP;
    if (!env || state.tick===0) env={w:state.width,h:state.height,body:barriers(state,TANK_R),wall:barriers(state,SHOT_R)};
    if(state.tick===0) previous.clear();
    const enemies=state.tanks.filter(t=>t.id!==side && t.hp>0).map(t=>tracks(t,previous,env));
    previous=new Map(state.tanks.map(t=>[t.id,t]));
    if(!enemies.length) return STOP;
    const lead=me.hp-Math.max(...enemies.map(t=>t.hp));
    const hold=lead>0 && (enemies.length>1 || state.tick>(state.tickLimit??900)*.57);
    enemies.sort((a,b)=>nearest(a,me.x,me.y)-nearest(b,me.x,me.y));
    const aims=shotAngles(me,enemies,env);
    const bullets=incoming(state,self,me,env);
    const plans=[];
    const prefer=Math.sin((state.tick+env.h*me.y)/68)>0 ? 1:-1;
    const add=(a,move)=>plans.push(makePlan(me,enemies,env,bullets,a,move,aims,hold,prefer));
    for(let i=0;i<16;i++) add(me.angle+i*TAU/16, i<5 || i>11 ? 1 : -1);
    for(let i=-3;i<=3;i++) {
      const a=me.angle+i*TAU/16;
      add(a,-1);
    }
    for(const t of aims) {add(t.angle,1); add(t.angle,-1); add(t.angle,0);}
    if(!aims.length) for(const e of enemies) add(aimBetween(me,e),0);
    plans.sort((a,b)=>b.score-a.score);
    let best=plans[0], bestScore=best.score, fire=false;
    if(me.cooldown<=1) {
      const checked=new Set();
      for(const plan of plans.slice(0,15)) {
        if(plan.score<best.score-2 || plan.danger>best.danger) continue;
        const key=[plan.x,plan.y,plan.angle].map(n=>n.toFixed(5)).join(',');
        if(checked.has(key)) continue;
        checked.add(key);
        const value=shotWorth(plan,enemies,env);
        if(value<.16) continue;
        const score=plan.score+value*(hold ? 1.85:2.8);
        if(score>bestScore) { best=plan; bestScore=score; fire=true; }
      }
    }
    return {move:best.move,turn:best.turn,fire};
  };
}
