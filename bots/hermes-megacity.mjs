import {geometry,angle,dist,clamp,wrap,sq,TURN,SPEED,HIT} from './hermes-megacity/geometry.mjs';
import {mazeGraph,chooseObjective,CLEAR} from './hermes-megacity/navigation.mjs';
import {HORIZON,incoming,opportunity,predict,shotOptions} from './hermes-megacity/combat.mjs';
const IDLE={move:0,turn:0,fire:false};
const stepTurn=(a,b)=>clamp(wrap(b-a),-TURN,TURN);
function navigate(g,nav,me,target,goal,recovery) {
  const cell=nav.cell(me), src=nav.nodes[cell];
  const route=nav.route(cell,goal,recovery);
  if(recovery) {
    if(route.length&&g.clear(me,nav.nodes[route[0]],.241))return nav.nodes[route[0]];
    return src;
  }
  let waypoint=src;
  for(let i=0;i<Math.min(4,route.length);i++){
    const p=nav.nodes[route[i]];
    if(dist(me,p)>6.9||!g.clear(me,p,CLEAR))break;
    waypoint=p;
  }
  // A tank grazing a wall may be outside the planning clearance, while
  // retaining a physical lane back to its own cell center.
  if(waypoint===src && route.length && g.clear(me,nav.nodes[route[0]],.242))waypoint=nav.nodes[route[0]];
  if(cell===goal && g.clear(me,target,.25))return target;
  return waypoint;
}
function plan(me,heading,throttle,waypoint,goalDir,focus,g,risk,combat,bank,prefer,retreatDistance) {
  const p={x:me.x,y:me.y};
  let a=me.angle,firstHeading,firstMove,loss=0,grazes=0,firstProgress=0,backspace=0;
  const path=[];
  const horizon=HORIZON;
  for(let i=0;i<horizon;i++){
    a+=stepTurn(a,heading);
    const steering=Math.abs(wrap(heading-a));
    const speed=steering>.7?0:throttle*(steering>.32?.55:1);
    const x=p.x,y=p.y;
    g.move(p,a,speed);
    if(focus.some(e=>{const q=e.tracks[0][i];return sq(q.x-p.x,q.y-p.y)<.475**2;})) {p.x=x;p.y=y;}
    const progress=dist({x,y},waypoint)-dist(p,waypoint);
    if(i<4) firstProgress+=progress;
    if(Math.abs(speed)>.15 && sq(p.x-x,p.y-y)<.01**2) backspace+=.20;
    if(!i){firstHeading=a;firstMove=sq(p.x-x,p.y-y)<.012**2?0:speed;}
    path.push({x:p.x,y:p.y});
    if(risk){
      let near=Infinity;
      const r=risk[i];
      for(let j=0;j<r.length;j+=2)near=Math.min(near,sq(p.x-r[j],p.y-r[j+1]));
      if(near<HIT**2)loss=Math.max(loss,15+(horizon-i)*1.2);
      if(near<.56**2)grazes+=2.7*(.56-Math.sqrt(near))*(1-i/17);
    }
  }
  const displacement=dist(me,p);
  let score=3.3*(dist(me,waypoint)-dist(p,waypoint))+1.3*firstProgress
    -.41*Math.abs(wrap(goalDir-a))*(!combat?1:.15)-backspace-loss-grazes;
  if(combat){
    const closest=focus.reduce((x,e)=>Math.min(x,dist(p,e)),Infinity);
    score=score*.66-.78*Math.max(0,retreatDistance-closest)+Math.min(1,displacement)*.46-loss*.76-grazes*.6;
    const headingQuality=bank.reduce((best,x)=>Math.max(best,Math.max(0,x.priority)/(1+2.3*Math.abs(wrap(x.heading-a)))),0);
    score+=headingQuality*.71;
    if(focus.length>1&&focus.every(e=>dist(p,e)<7&&g.clear(p,e,.05)))score-=.38;
    score+=prefer*.22*Math.sin(wrap(Math.atan2(p.y-me.y,p.x-me.x)-goalDir))*Math.min(1,displacement);
  }
  return {heading:firstHeading,move:firstMove,turn:clamp((firstHeading-me.angle)/TURN,-1,1),path,loss,score};
}
export function createFreeForAllBot() {
  let g,nav,objective,previous,stall,commit,lastCell,lastLastCell,cycle,lastEnemies,refresh;
  return (state,side)=>{
    const self=state.tanks.findIndex(t=>t.id===side),me=state.tanks[self];
    if(!me?.hp)return IDLE;
    const enemies=state.tanks.filter((t,i)=>i!==self&&t.hp>0);
    if(!enemies.length)return IDLE;
    if(!g||state.tick===0){
      g=geometry(state);nav=mazeGraph(g);objective=null;previous=null;stall=0;commit=null;
      lastCell=lastLastCell=-1;cycle=0;lastEnemies=new Map();refresh=-1;
    }
    const cell=nav.cell(me);
    if(previous){
      const moved=dist(me,previous);
      stall=Math.abs(previous.move)>.15 && moved<.012 ? stall+1 : Math.max(0,stall-2);
      if(cell!==lastCell){
        const rapid=state.tick-previous.crossing<50;
        cycle=rapid&&cell===lastLastCell?cycle+1:0;
        lastLastCell=lastCell; lastCell=cell; previous.crossing=state.tick;
      }
    } else lastCell=cell;
    const before=lastEnemies;
    lastEnemies=new Map(enemies.map(t=>[t.id,t]));
    if(!objective||state.tick>=refresh||!enemies.some(t=>t.id===objective.enemy)){
      objective=chooseObjective(me,enemies,nav,g,objective,state.tickLimit??2400,state.tick);
      refresh=state.tick+15;
    }
    const target=enemies.find(t=>t.id===objective.enemy)??enemies[0];
    const visible=enemies.filter(t=>dist(me,t)<9.5&&g.clear(me,t,.047));
    const nearby=enemies.filter(e=>dist(me,e)<10.2);
    const danger=incoming(state,me,self,g);
    const movementGoal=cell===objective.node&&!g.clear(me,target,.07)?nav.cell(target):objective.node;
    if(stall>=4 || cycle>=3){
      const hint={me,bad:nav.next[cell][movementGoal]};
      commit={point:navigate(g,nav,me,target,movementGoal,hint),until:state.tick+34};
      stall=cycle=0;refresh=-1;
    }
    if(commit&&(dist(me,commit.point)<.24 || state.tick>=commit.until))commit=null;
    const waypoint=commit?.point??navigate(g,nav,me,target,movementGoal);
    let dir=angle(me,waypoint), objectivePoint=waypoint;
    const nearestVisible=visible.sort((a,b)=>dist(me,a)-dist(me,b))[0];
    const close=nearestVisible?dist(me,nearestVisible):Infinity;
    let desiredRange=2.75;
    if(nearestVisible){
      const leads=me.hp>nearestVisible.hp;
      desiredRange=leads?3.2:me.hp<nearestVisible.hp?2.2:2.65;
      if(close<desiredRange && !commit){
        // Back out along the lane when crowded; a local rollout permits a
        // flank or dodge when a wall blocks the reversal.
        const away=angle(nearestVisible,me);
        const q={x:me.x+1.12*Math.cos(away),y:me.y+1.12*Math.sin(away)};
        if(g.clear(me,q,.251)){objectivePoint=q;dir=away;}
      }
    }
    const error=Math.abs(wrap(dir-me.angle));
    const reverse=error>Math.PI*.55;
    const heading=dir+(reverse?Math.PI:0), throttle=reverse?-1:1;
    const crossing=previous?.crossing??state.tick;
    const result=(move,turn,fire)=>{previous={x:me.x,y:me.y,move,crossing};return {move,turn,fire};};
    const range=dist(me,objectivePoint);
    const angleAfter=me.angle+stepTurn(me.angle,heading);
    if(!danger && !visible.length && (!nearby.some(e=>dist(me,e)<5.2) || me.cooldown>4) && !commit){
      let move=Math.abs(wrap(heading-angleAfter))>.34?0:throttle*Math.min(1,range/SPEED);
      const next={x:me.x,y:me.y};g.move(next,angleAfter,move);
      if(dist(next,me)<.012)move=0;
      return result(move,clamp((angleAfter-me.angle)/TURN,-1,1),false);
    }
    const predictions=predict(nearby,before,g);
    // Don't drive past a short-lived aperture just because the route was
    // being followed in reverse. Finish aiming if a stationary opponent is
    // exposed and cannot immediately answer down this lane.
    if(!danger && nearestVisible && close<7 && me.cooldown<=5 &&
      before.has(nearestVisible.id) && dist(nearestVisible,before.get(nearestVisible.id))<.007 &&
      (nearestVisible.cooldown>4 || Math.abs(wrap(angle(nearestVisible,me)-nearestVisible.angle))>.58)){
      const aim=angle(me,nearestVisible), turn=stepTurn(me.angle,aim);
      const fire=me.cooldown===0 && Math.abs(wrap(aim-me.angle))<=TURN+.00001;
      return result(0,turn/TURN,fire);
    }
    const shots=me.cooldown<=5?shotOptions(me,predictions,g,(!visible.length||close<4.8)&&state.tick%2===0):[];
    const moving=range>.10, combat=Boolean(visible.length||danger);
    const bias=Math.sin((state.tick+cell*3)/37)>0?1:-1;
    const candidates=[];
    const add=(a,m)=>{
      if(candidates.some(p=>p.throttle===m&&Math.abs(wrap(a-p.a))<.016))return;
      candidates.push({a,throttle:m});
    };
    add(heading,moving?throttle:0);add(heading,0);
    if(combat||commit){
      add(dir,1);add(dir+Math.PI,-1);
      for(const offset of [0,-.45,.45,-.9,.9,-1.4,1.4]){
        add(me.angle+offset,1);add(me.angle+offset,-1);
      }
    }
    for(const {heading:a} of shots){add(a,0);add(a,-1);add(a,1);}
    const plans=candidates.map(c=>plan(me,c.a,c.throttle,objectivePoint,heading,predictions,g,danger,combat,shots,bias,desiredRange));
    plans.sort((a,b)=>b.score-a.score);
    let best=plans[0],score=best.score,fire=false;
    if(me.cooldown===0&&predictions.length&&(shots.length||close<4)){
      const seen=new Set();
      for(const p of plans){
        if(p.score<plans[0].score-5.0||p.loss>plans[0].loss)continue;
        const k=`${p.turn.toFixed(4)}:${p.move.toFixed(3)}`;
        if(seen.has(k))continue;
        if(seen.size>=12)break;seen.add(k);
        const value=opportunity(p,predictions,g);
        if(value<.18)continue;
        const acc=p.score+5.7*value;
        if(acc>score){best=p;score=acc;fire=true;}
      }
    }
    return result(best.move,best.turn,fire);
  };
}
