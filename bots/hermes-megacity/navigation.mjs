import {angle,clamp,dist,wrap} from './geometry.mjs';
export const CLEAR=.29;
// Megacity's public 15 x 11 maze. Derive every edge from the wall observation;
// the graph works on new seeds as well as the contest layout.
export function mazeGraph(g) {
  const cols=15, rows=11, cw=g.w/cols,ch=g.h/rows,n=cols*rows;
  const nodes=Array.from({length:n},(_,i)=>({x:(i%cols+.5)*cw,y:(Math.floor(i/cols)+.5)*ch,id:i}));
  const edges=nodes.map(({id})=>{
    const c=id%cols,r=Math.floor(id/cols), options=[];
    if(c)options.push(id-1); if(c+1<cols)options.push(id+1);
    if(r)options.push(id-cols); if(r+1<rows)options.push(id+cols);
    return options.filter(j=>g.clear(nodes[id],nodes[j],CLEAR));
  });
  const cell=p=>clamp(Math.floor(p.y/ch),0,rows-1)*cols+clamp(Math.floor(p.x/cw),0,cols-1);
  const queue=new Int16Array(n);
  const tables=Array.from({length:n},(_,src)=>{
    const cost=new Float32Array(n).fill(Infinity), next=new Int16Array(n).fill(-1);
    let f=0,b=0; queue[b++]=src;cost[src]=0;next[src]=src;
    while(f<b){ const i=queue[f++];for(const j of edges[i])if(next[j]<0){next[j]=i===src?j:next[i];cost[j]=cost[i]+1;queue[b++]=j;} }
    return {cost,next};
  });
  const distance=tables.map(v=>v.cost), next=tables.map(v=>v.next);
  function route(src,goal,reroute=null){
    const path=[];
    if(reroute){
      // On a repeated wall press or two-cell cycle, choose a different legal
      // first edge and keep the recovery waypoint until cleared.
      let best=-1,score=Infinity;
      for(const j of edges[src]) {
        const p=nodes[j], heading=Math.abs(wrap(angle(reroute.me,p)-reroute.me.angle));
        const canLeave=g.clear(reroute.me,p,.245);
        const x=distance[j][goal]+(j===reroute.bad ? 4.4:0)+Math.min(heading,Math.PI-heading)*.4+(canLeave?0:1.8);
        if(x<score){score=x;best=j;}
      }
      if(best>=0){src=best;path.push(best);}
    }
    for(let i=0;src!==goal&&i<n;i++){
      const j=next[src][goal]; if(j<0||j===src) break;
      path.push(j);src=j;
    }
    return path;
  }
  return {nodes,edges,cell,distance,next,route};
}
export function chooseObjective(me,enemies,nav,g,old,tickLimit,tick) {
  const start=nav.cell(me),enemiesHp=Math.max(...enemies.map(e=>e.hp));
  let best;
  for(const e of enemies) {
    const ec=nav.cell(e), path=nav.distance[start][ec];
    const contenders=[ec];
    for (const n of nav.nodes) {
      if(n.id===ec || dist(n,e)>5.6 || nav.distance[ec][n.id]>4) continue;
      if(g.clear(n,e,.07)) contenders.push(n.id);
    }
    for(const id of contenders){
      const p=nav.nodes[id],d=dist(p,e),los=g.clear(p,e,.07);
      // Travel time first; penalize stepping directly into point-blank range
      // when a nearby cell can open a clear firing lane instead.
      let cost=nav.distance[start][id]*2.18+Math.min(18,path)*.22;
      cost+=los?Math.abs(d-2.7)*.43+(d<1.1?2.3:0):3.8;
      if(e.hp===1)cost-=.8;
      if(e.hp===enemiesHp)cost-=me.hp<enemiesHp?1:.3;
      if(old?.enemy===e.id)cost-=1.3;
      if(old?.node===id)cost-=.8;
      if(enemies.length>1 && enemies.some(other=>other!==e && dist(p,other)<5 && g.clear(p,other,.06))) cost+=1.1;
      if (tickLimit-tick<300 && me.hp<=enemiesHp) cost-=los?.6:0;
      if(!best||cost<best.cost)best={enemy:e.id,node:id,cost};
    }
  }
  return best;
}
