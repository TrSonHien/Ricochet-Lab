import {geometry,angle,dist,clamp,wrap,sq,TURN,SPEED,HIT} from './hermes-v3/geometry.mjs';
import {mazeGraph,chooseObjective,CLEAR} from './hermes-v3/navigation.mjs';
import {HORIZON,incoming,opportunity,predict,shotOptions} from './hermes-v3/combat.mjs';

const STOP=Object.freeze({move:0,turn:0,fire:false});
const turnToward=(a,b)=>clamp(wrap(b-a),-TURN,TURN);
const bearing=(a,b)=>Math.abs(wrap(a-b));

function travel(me,target,nav,g,goal,recover){
  if(!nav)return target;
  const cell=nav.cell(me), center=nav.nodes[cell];
  const route=nav.route(cell,goal,recover);
  let p=center;
  for(const i of route.slice(0,recover?1:4)){
    const q=nav.nodes[i];
    if(dist(me,q)>6.9||!g.clear(me,q,CLEAR))break;
    p=q;
  }
  if(p===center&&route.length&&g.clear(me,nav.nodes[route[0]],.242))p=nav.nodes[route[0]];
  if(cell===goal && g.clear(me,target,.25))return target;
  return p;
}

function cover(p,a,foes,g,hold){
  let best=-3, threat=0, count=0;
  for(const e of foes){
    const d=dist(p,e);
    if(d>10)continue;
    const line=g.clear(p,e,.043);
    const facing=bearing(e.angle,angle(e,p));
    const ours=bearing(a,angle(p,e));
    const ready=clamp((13-e.cooldown)/12,.18,1);
    if(line){
      count++;
      threat+=Math.max(0,1-facing/1.45)*Math.max(0,1-d/6.5)*ready;
    }
    const ideal=hold?5.2:e.cooldown>4?1.3:2.25;
    best=Math.max(best,(line?.8:0)-Math.abs(d-ideal)*.24-Math.max(0,1.08-d)*1.85+(line ? .3*Math.max(0,1-ours/1.9):0));
  }
  return (hold ? Math.min(1,best)*.17+(count===0?1.15:0) : best)-threat*(hold?2.2:1.3)-Math.max(0,count-1)*.57;
}

function rollout(me,heading,move,waypoint,foes,g,risk,aims,hold,active,gravity){
  const p={x:me.x,y:me.y}, path=[];
  let a=me.angle, first, hit=0, margin=0, stalls=0;
  for(let t=0;t<HORIZON;t++){
    a+=turnToward(a,heading);
    const x=p.x,y=p.y;
    g.move(p,a,move);
    if(foes.some(e=>{const q=e.tracks[0][t];return sq(q.x-p.x,q.y-p.y)<.48**2;})){p.x=x;p.y=y;}
    if(move&&sq(p.x-x,p.y-y)<.008**2)stalls++;
    path.push({x:p.x,y:p.y});
    if(!t)first=a;
    if(risk){
      let d2=Infinity;
      const r=risk[t];
      for(let j=0;j<r.length;j+=2)d2=Math.min(d2,sq(p.x-r[j],p.y-r[j+1]));
      if(d2<HIT**2)hit=Math.max(hit,19+(HORIZON-t)*1.4);
      if(d2<.64**2)margin+=(.64-Math.sqrt(d2))*(2.5-t/HORIZON);
    }
  }
  const progress=dist(me,waypoint)-dist(p,waypoint);
  let score=gravity*(progress+.27*(dist(me,waypoint)-dist(path[4],waypoint)))-stalls*.13;
  if(active){
    let align=0;
    for(const o of aims)align=Math.max(align,Math.max(0,o.priority)/(1+2.15*bearing(o.heading,a)));
    score+=cover(p,a,foes,g,hold)+.33*cover(path[5],a,foes,g,hold)+align*.49+.28*Math.min(1,dist(me,p));
  }else{
    score-= .32*Math.min(bearing(a,heading),Math.PI/2);
  }
  score-=hit+margin;
  return {heading:first,turn:clamp((first-me.angle)/TURN,-1,1),move,path,score,hit};
}

export function createFreeForAllBot(){
  let g,nav,last,objective,refresh,previous,stall,commit,cellA,cellB,cycle,visitedTick;
  return (s,side)=>{
    const self=s.tanks.findIndex(t=>t.id===side), me=s.tanks[self];
    if(!me?.hp)return STOP;
    const enemies=s.tanks.filter(t=>t.id!==side&&t.hp>0);
    if(!enemies.length)return STOP;
    if(!g||s.tick===0||s.tick<=visitedTick){
      g=geometry(s);nav=s.map==='megacity'?mazeGraph(g):s.map==='labyrinth'?mazeGraph(g,11,7):null;
      last=new Map();objective=previous=commit=null;refresh=-1;stall=cycle=0;cellA=cellB=-1;
    }
    visitedTick=s.tick;
    const prior=last;last=new Map(enemies.map(t=>[t.id,t]));
    if(previous)stall=Math.abs(previous.move)>.15&&dist(me,previous)<.012?stall+1:Math.max(0,stall-1);
    const cell=nav?.cell(me);
    let cross=previous?.cross??s.tick;
    if(cell!==cellA){cycle=cell===cellB&&s.tick-cross<38?cycle+1:0;cellB=cellA;cellA=cell;cross=s.tick;}
    const hp=Math.max(...enemies.map(e=>e.hp));
    const hold=me.hp>hp&&(enemies.length>1||s.tick>(s.tickLimit??600)*.54);
    enemies.sort((a,b)=>dist(me,a)-dist(me,b));
    const visible=enemies.filter(e=>dist(me,e)<10&&g.clear(me,e,.043));
    const danger=incoming(s,me,self,g);
    const close=visible[0];
    if(nav&&(!objective||s.tick>=refresh||!last.has(objective.enemy))){
      objective=chooseObjective(me,enemies,nav,g,objective,s.tickLimit??2400,s.tick);
      refresh=s.tick+14;
    }
    const target=close??last.get(objective?.enemy)??enemies[0];
    const goal=nav?(cell===objective.node&&!g.clear(me,target,.07)?nav.cell(target):objective.node):null;
    if(nav&&(stall>=5||cycle>=3)){
      commit={p:travel(me,target,nav,g,goal,{me,bad:nav.next[cell][goal]}),until:s.tick+32};
      stall=cycle=0;refresh=-1;
    }
    if(commit&&(dist(me,commit.p)<.24||s.tick>=commit.until))commit=null;
    const route=commit?.p??travel(me,target,nav,g,goal);
    let waypoint=route;
    const d=dist(me,target), bearingTo=angle(me,target);
    const active=Boolean(close||danger);
    let gravity=1.9;
    if(close){
      const desired=hold?5.0:target.cooldown>4?1.35:2.1;
      const step=clamp(d-desired,-1.4,1.4);
      const q={x:me.x+step*Math.cos(bearingTo),y:me.y+step*Math.sin(bearingTo)};
      if(g.clear(me,q,.248))waypoint=q;
      else if(g.clear(me,target,.247)&&step>0)waypoint=target;
      gravity=hold?.61:1.05;
    }else if(danger){gravity=1.14;}
    let direct=angle(me,waypoint);
    if(!nav&&!close&&s.walls.length&&!g.clear(me,target,.248)&&stall>=3){
      const sign=Math.sin(s.tick/54)>0?1:-1;
      direct+=sign*1.3;
      waypoint={x:me.x+Math.cos(direct)*1.2,y:me.y+Math.sin(direct)*1.2};
    }
    const rev=bearing(direct,me.angle)>Math.PI*.55;
    const travelHead=direct+(rev?Math.PI:0), throttle=rev?-1:1;
    const send=(move,turn,fire)=>{previous={x:me.x,y:me.y,move,cross};return {move,turn,fire};};
    if(!active&&nav&&!commit&&d>4.6){
      const turn=turnToward(me.angle,travelHead), a=me.angle+turn;
      const move=bearing(a,travelHead)<.35?throttle*Math.min(1,dist(me,waypoint)/SPEED):0;
      return send(move,turn/TURN,false);
    }
    const foes=predict(enemies.filter(e=>dist(me,e)<11),prior,g);
    const aims=me.cooldown<=7?shotOptions(me,foes,g,!close||d<5.8):[];
    const candidates=[];
    const add=(a,m)=>{if(!candidates.some(p=>p.m===m&&bearing(a,p.a)<.024))candidates.push({a,m});};
    add(travelHead,dist(me,waypoint)<.09?0:throttle);add(travelHead,0);
    for(let i=0;i<16;i++){
      const a=me.angle+i*Math.PI/8;
      add(a,i<5||i>11?1:-1);
      if(i<4||i>12)add(a,-1);
    }
    add(me.angle,0);
    for(const o of aims){add(o.heading,1);add(o.heading,-1);add(o.heading,0);}
    const plans=candidates.map(c=>rollout(me,c.a,c.m,waypoint,foes,g,danger,aims,hold,active,gravity)).sort((a,b)=>b.score-a.score);
    let best=plans[0], bestScore=best.score, fire=false;
    if(me.cooldown<=1&&foes.length&&(aims.length||d<4.2)){
      const seen=new Set();
      for(const p of plans){
        if(p.hit>plans[0].hit||p.score<plans[0].score-4.4)continue;
        const key=`${p.turn.toFixed(4)}:${p.move}`;
        if(seen.has(key))continue;
        if(seen.size>=18)break;
        seen.add(key);
        const value=opportunity(p,foes,g);
        if(value<.21)continue;
        const score=p.score+(hold?3.1:5.4)*value;
        if(score>bestScore){bestScore=score;best=p;fire=true;}
      }
    }
    return send(best.move,best.turn,fire);
  };
}
