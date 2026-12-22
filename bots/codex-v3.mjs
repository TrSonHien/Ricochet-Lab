const TAU = Math.PI * 2;
const TURN = .18, SPEED = .098, R = .24, BULLET_R = .036, HIT = R + BULLET_R;
const clamp = (v, min = -1, max = 1) => Math.max(min, Math.min(max, v));
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const bearing = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);

// Spatial buckets keep exact collision queries cheap, even in a dense maze.
function geometry(state) {
  const {width, height, walls} = state, cols = Math.ceil(width), rows = Math.ceil(height);
  const buckets = Array.from({length: cols * rows}, () => []);
  for (const w of walls) {
    const x0 = Math.max(0, Math.floor(w.x - .4)), x1 = Math.min(cols - 1, Math.floor(w.x + w.w + .4));
    const y0 = Math.max(0, Math.floor(w.y - .4)), y1 = Math.min(rows - 1, Math.floor(w.y + w.h + .4));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) buckets[y * cols + x].push(w);
  }
  function blocked(x, y, pad) {
    if (x < pad || x > width - pad || y < pad || y > height - pad) return true;
    const candidates = buckets[Math.floor(y) * cols + Math.floor(x)];
    for (const w of candidates) if (x > w.x - pad && x < w.x + w.w + pad && y > w.y - pad && y < w.y + w.h + pad) return true;
    return false;
  }
  function clear(a, b, pad = R) {
    if (blocked(a.x, a.y, pad) || blocked(b.x, b.y, pad)) return false;
    const dx = b.x - a.x, dy = b.y - a.y;
    const minX = Math.min(a.x, b.x), maxX = Math.max(a.x, b.x);
    const minY = Math.min(a.y, b.y), maxY = Math.max(a.y, b.y);
    for (const w of walls) {
      const l = w.x - pad, r = w.x + w.w + pad, t = w.y - pad, u = w.y + w.h + pad;
      if (maxX <= l || minX >= r || maxY <= t || minY >= u) continue;
      let lo = 0, hi = 1;
      if (Math.abs(dx) < 1e-10) { if (a.x <= l || a.x >= r) continue; }
      else { const p = (l - a.x) / dx, q = (r - a.x) / dx; lo = Math.max(lo, Math.min(p, q)); hi = Math.min(hi, Math.max(p, q)); }
      if (Math.abs(dy) < 1e-10) { if (a.y <= t || a.y >= u) continue; }
      else { const p = (t - a.y) / dy, q = (u - a.y) / dy; lo = Math.max(lo, Math.min(p, q)); hi = Math.min(hi, Math.max(p, q)); }
      if (lo < hi) return false;
    }
    return true;
  }
  function move(tank, command, turn) {
    const angle = tank.angle + turn * TURN;
    let {x, y} = tank;
    const dx = Math.cos(angle) * SPEED * command, dy = Math.sin(angle) * SPEED * command;
    if (!blocked(x + dx, y, R)) x += dx;
    if (!blocked(x, y + dy, R)) y += dy;
    return {x, y, angle};
  }
  function trace(shot, horizon, visit) {
    let {x, y, vx, vy, bounces, life} = shot;
    for (let t = 1; t <= horizon && --life > 0; t++) {
      for (let sub = 0; sub < 4; sub++) {
        let bounced = false;
        if (blocked(x + vx / 4, y, BULLET_R)) { vx *= -1; bounced = true; }
        else x += vx / 4;
        if (blocked(x, y + vy / 4, BULLET_R)) { vy *= -1; bounced = true; }
        else y += vy / 4;
        if (bounced && ++bounces > 4) return;
        if (visit(x, y, t, bounces)) return;
      }
    }
  }
  return {width, height, walls, blocked, clear, move, trace};
}

// A* with collision-checked edges, plus line-of-sight shortcuts. Use the
// same tank footprint as the actual simulation, with extra wall clearance.
function makeNavigation(env) {
  const s = .33, cols = Math.ceil(env.width / s), rows = Math.ceil(env.height / s);
  const nodes = Array.from({length: cols * rows}, (_, i) => ({x: (i % cols + .5) * s, y: (Math.floor(i / cols) + .5) * s}));
  const pass = nodes.map(p => !env.blocked(p.x, p.y, R + .035));
  const edges = nodes.map(() => []);
  const cost = nodes.map((p, i) => pass[i] && env.blocked(p.x, p.y, .36) ? 1.18 : 1);
  const offsets = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
  for (let i = 0; i < nodes.length; i++) {
    if (!pass[i]) continue;
    const x = i % cols, y = Math.floor(i / cols);
    for (const [dx,dy] of offsets) {
      const nx = x + dx, ny = y + dy, j = ny * cols + nx;
      if (nx < 0 || nx >= cols || ny < 0 || ny >= rows || !pass[j]) continue;
      if (env.clear(nodes[i], nodes[j], R + .018)) edges[i].push([j, s * Math.hypot(dx,dy) * cost[j]]);
    }
  }
  function nearest(p) {
    const c = Math.floor(p.x / s), r = Math.floor(p.y / s);
    let closest = -1, best = Infinity;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const x = c + dx, y = r + dy, i = y * cols + x;
      if (x < 0 || x >= cols || y < 0 || y >= rows || !pass[i]) continue;
      const d = distance(p, nodes[i]);
      if (d < best && env.clear(p, nodes[i], R)) { best = d; closest = i; }
    }
    return closest;
  }
  function path(a, b) {
    if (env.clear(a, b, R + .015)) return {length: distance(a,b), points:[b]};
    const start = nearest(a), goal = nearest(b);
    if (start < 0 || goal < 0) return {length: Infinity, points: []};
    const g = new Float64Array(nodes.length).fill(Infinity), parent = new Int32Array(nodes.length).fill(-1);
    const heap = [];
    function push(id, score) {
      const item = {id, score}; let i = heap.length; heap.push(item);
      while (i) { const p = (i - 1) >> 1; if (heap[p].score <= score) break; heap[i] = heap[p]; i = p; }
      heap[i] = item;
    }
    function pop() {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        let i = 0;
        while (i * 2 + 1 < heap.length) {
          let c = i * 2 + 1;
          if (c + 1 < heap.length && heap[c + 1].score < heap[c].score) c++;
          if (heap[c].score >= last.score) break;
          heap[i] = heap[c]; i = c;
        }
        heap[i] = last;
      }
      return top;
    }
    const closed = new Uint8Array(nodes.length);
    g[start] = 0; push(start, distance(nodes[start], nodes[goal]));
    while (heap.length) {
      const {id} = pop(); if (closed[id]) continue;
      if (id === goal) break;
      closed[id] = 1;
      for (const [j, w] of edges[id]) {
        const d = g[id] + w;
        if (closed[j] || d >= g[j]) continue;
        g[j] = d; parent[j] = id; push(j, d + distance(nodes[j],nodes[goal]));
      }
    }
    if (!Number.isFinite(g[goal])) return {length: Infinity, points:[]};
    const points = [];
    for (let i = goal; i !== -1; i = parent[i]) points.push(nodes[i]);
    points.reverse(); points.push(b);
    return {length:g[goal] + distance(a,nodes[start]) + distance(b,nodes[goal]),points};
  }
  function waypoint(me, points) {
    while (points.length > 1 && (distance(me, points[0]) < .10 ||
      (distance(me, points[0]) < .42 && env.clear(me,points[1],R+.008)))) points.shift();
    let selected = null;
    for (let i = 0; i < Math.min(points.length, 18); i++) {
      if (!env.clear(me, points[i], R + .002)) {
        if (selected) break;
        continue;
      }
      selected = points[i];
    }
    if (selected) {
      const index = points.indexOf(selected);
      if (index > 0) points.splice(0,index);
      return selected;
    }
    return points.find(p => env.clear(me,p,R)) ?? null;
  }
  return {path, waypoint};
}

function predict(env, tank, previous) {
  const vx = previous ? clamp(tank.x - previous.x, -SPEED, SPEED) : 0;
  const vy = previous ? clamp(tank.y - previous.y, -SPEED, SPEED) : 0;
  let x = tank.x, y = tank.y;
  const positions = [{x,y}];
  for (let t = 1; t <= 105; t++) {
    const decay = Math.max(0, 1 - Math.max(0, t - 12) / 24);
    if (!env.blocked(x + vx * decay, y, R)) x += vx * decay;
    if (!env.blocked(x, y + vy * decay, R)) y += vy * decay;
    positions.push({x,y});
  }
  return {tank, positions};
}

function aimScore(env, me, angle, enemies, delay = 0, horizon = 72) {
  let best = 0, firstHit = Infinity, selfHit = Infinity, chosen = null;
  const shot = {x:me.x,y:me.y,vx:Math.cos(angle)*.26,vy:Math.sin(angle)*.26,bounces:0,life:135};
  env.trace(shot, horizon, (x,y,t,bounces) => {
    if (bounces && Math.hypot(x-me.x,y-me.y) < HIT + .015) selfHit = Math.min(selfHit,t);
    if (selfHit <= 3 && firstHit === Infinity) return true;
    const ix = t + delay;
    for (const {tank,positions} of enemies) {
      const target = positions[Math.min(ix, positions.length-1)];
      const d2 = (x-target.x)**2 + (y-target.y)**2, s2 = (x-tank.x)**2 + (y-tank.y)**2;
      // Reward direct predicted contact at short flight times. A stationary
      // hypothesis also accommodates enemy turns and wall stops.
      const probability = (.72*Math.exp(-d2/.115) + .28*Math.exp(-s2/.135)) / (1 + t*.035);
      const score = probability * (tank.hp === 1 ? 1.12 : 1);
      if (score > best) { best = score; chosen = tank.id; }
      if (d2 < HIT*HIT || s2 < HIT*HIT) firstHit = Math.min(firstHit,t);
    }
    return best > .82 && t < 9;
  });
  const risk = selfHit < firstHit ? (selfHit < 12 ? .95 : selfHit < 26 ? .43 : .12) : 0;
  return {angle, score:best - risk - delay*.004, target:chosen};
}

function findShot(env, me, enemies) {
  const near = enemies.filter(({tank}) => distance(me,tank) < 12);
  if (!near.length) return {angle:me.angle,score:0};
  const angles = [me.angle];
  for (const {tank,positions} of near) {
    const travel = Math.round(distance(me,tank)/.26);
    for (const p of [tank,positions[Math.min(105,travel)],positions[Math.min(105,travel+5)]]) {
      const a = bearing(me,p); angles.push(a,a-.045,a+.045);
    }
    // Analytic one-bounce candidates from nearby reflecting surfaces.
    const nearbyWalls = env.walls.filter(w => distance(me,{x:clamp(me.x,w.x,w.x+w.w),y:clamp(me.y,w.y,w.y+w.h)}) < 5);
    for (const w of nearbyWalls) {
      const faces = [
        {vertical:true,at:w.x-BULLET_R,lo:w.y,hi:w.y+w.h},
        {vertical:true,at:w.x+w.w+BULLET_R,lo:w.y,hi:w.y+w.h},
        {vertical:false,at:w.y-BULLET_R,lo:w.x,hi:w.x+w.w},
        {vertical:false,at:w.y+w.h+BULLET_R,lo:w.x,hi:w.x+w.w}
      ];
      for (const face of faces) {
        const pos = positions[Math.min(105,travel+5)];
        const a = face.vertical?me.x:me.y, b=face.vertical?pos.x:pos.y;
        if ((a-face.at)*(b-face.at)<=0) continue;
        const image=face.vertical?{x:2*face.at-pos.x,y:pos.y}:{x:pos.x,y:2*face.at-pos.y};
        const f=(face.at-a)/((face.vertical?image.x:image.y)-a);
        if (f<=0||f>=1) continue;
        const cross=face.vertical?me.y+(image.y-me.y)*f:me.x+(image.x-me.x)*f;
        if (cross < face.lo-BULLET_R || cross > face.hi+BULLET_R) continue;
        const bounce=face.vertical?{x:face.at+(a>face.at?.01:-.01),y:cross}:{x:cross,y:face.at+(a>face.at?.01:-.01)};
        if (env.clear(me,bounce,BULLET_R)&&env.clear(bounce,pos,BULLET_R)) {
          const angle=bearing(me,image); angles.push(angle,angle-.035,angle+.035);
        }
      }
    }
  }
  let best = {angle:me.angle,score:0};
  for (const angle of angles) {
    const value=aimScore(env,me,angle,near,Math.ceil(Math.abs(wrap(angle-me.angle))/TURN));
    if (value.score>best.score) best=value;
  }
  if (best.score>.1) {
    const angle=best.angle;
    for (const offset of [-.022,-.011,.011,.022]) {
      const value=aimScore(env,me,angle+offset,near,Math.ceil(Math.abs(wrap(angle+offset-me.angle))/TURN));
      if (value.score>best.score) best=value;
    }
  }
  return best;
}

function incoming(env,state,me,index,enemies,horizon=27) {
  const paths=Array.from({length:horizon+1},()=>[]);
  function add(shot, weight) {
    env.trace(shot,horizon,(x,y,t,bounces)=>{
      if ((shot.owner!==index||bounces) && Math.hypot(x-me.x,y-me.y) < SPEED*t + .9) paths[t].push({x,y,weight});
    });
  }
  for (const shot of state.shots) add(shot,1);
  // Anticipate the next possible opponent trigger while closing in.
  for (const {tank} of enemies) {
    if (tank.cooldown>1 || distance(me,tank)>7) continue;
    const toward=bearing(tank,me), angle=tank.angle+clamp(wrap(toward-tank.angle),-TURN,TURN);
    if (Math.abs(wrap(toward-angle))>.30) continue;
    add({x:tank.x,y:tank.y,vx:Math.cos(angle)*.26,vy:Math.sin(angle)*.26,owner:-1,bounces:0,life:135},.33);
  }
  return paths;
}

function chooseAction(env,state,me,index,goal,aim,enemies,precise) {
  const danger=incoming(env,state,me,index,enemies);
  const dangerClose=danger.some(t=>t.length), ready=me.cooldown<=3&&aim.score>.17;
  const travel=bearing(me,goal);
  const travelAngle=Math.abs(wrap(travel-me.angle))<=Math.PI/2?travel:travel+Math.PI;
  const preferred=ready?aim.angle:travelAngle;
  // Preserve the broader three-tick search while navigating or handling
  // multiple threats. In a dense maze against an actively moving opponent,
  // one-tick steering reacts to changing firing lanes and tight turns.
  const confined = precise && env.walls.length / (env.width * env.height) > .085;
  const horizon = dangerClose ? 24 : 9;
  const width = confined ? (dangerClose ? 24 : 7) : (dangerClose ? 10 : 4);
  const block = confined ? 1 : 3;
  const hitMargin = HIT + (confined ? .012 : 0);
  const fireNow = precise && me.cooldown <= 1;
  const shotUtility = new Map();
  let beam=[{p:me,cost:0,action:null}];
  for (let start=0;start<horizon;start+=block) {
    const choices=[];
    for (const node of beam) {
      const p=node.p;
      const nav=bearing(p,goal), navAngle=Math.abs(wrap(nav-p.angle))<=Math.PI/2?nav:nav+Math.PI;
      const steering=[{turn:-1},{turn:0},{turn:1},{heading:preferred},{heading:navAngle}];
      const moves=distance(p,goal)<.5?[-1,-.45,0,.45,1]:[-1,0,1];
      for (const steer of steering) for (const move of moves) {
        let next=p,cost=node.cost,firstTurn=0;
        for (let k=1;k<=block;k++) {
          const turn=steer.heading===undefined?steer.turn:clamp(wrap(steer.heading-next.angle)/TURN);
          if (k===1) firstTurn=turn;
          const old=next;
          next=env.move(next,move,turn);
          // The engine moves and rotates the tank before spawning a shot.
          // Credit immediate firing opportunities from that resulting pose.
          if (start === 0 && k === 1 && fireNow) {
            const key = `${move},${turn.toFixed(7)}`;
            if (!shotUtility.has(key)) {
              shotUtility.set(key, aimScore(env, next, next.angle, enemies, 0, 68).score);
            }
            const score = shotUtility.get(key);
            if (score > .17) cost -= 7.5 * score;
          }
          let risk=0;
          for (const shot of danger[start+k]) {
            const d2=(next.x-shot.x)**2+(next.y-shot.y)**2;
            if (d2 < hitMargin ** 2) risk=Math.max(risk,500*shot.weight);
            else if (d2<.48**2) risk=Math.max(risk,shot.weight*(.48-Math.sqrt(d2))*9);
          }
          cost+=risk;
          for (const {tank,positions} of enemies) {
            const e=positions[Math.min(positions.length-1,start+k)];
            const gap=distance(next,e);
            if (gap<2*R+.04) cost+=4+(2*R+.04-gap)*22;
            else if (gap<.67) cost+=(.67-gap)*1.8;
          }
          const d=distance(old,goal)-distance(next,goal);
          cost-=d*(ready?2.5:5.4);
          cost+=distance(next,goal)*(ready?.18:.6);
          if (move && distance(old,next)<.02) cost+=.3;
          if (ready) cost+=Math.abs(wrap(aim.angle-next.angle))*(start+k<=5?.64:.12);
          else cost+=.025*Math.abs(wrap(navAngle-next.angle));
        }
        choices.push({p:next,cost,action:node.action??{move,turn:firstTurn}});
      }
    }
    choices.sort((a,b)=>a.cost-b.cost);
    beam=[];const seen=new Set();
    for (const choice of choices) {
      const p=choice.p,key=`${Math.round(p.x*15)},${Math.round(p.y*15)},${Math.round(Math.sin(p.angle)*9)},${Math.round(Math.cos(p.angle)*9)}`;
      if (seen.has(key)) continue;
      seen.add(key);beam.push(choice);
      if (beam.length>=width) break;
    }
  }
  return beam[0].action;
}

export function createFreeForAllBot() {
  let env, navigation, previous, previousAction, jam=0, route=[], routeTick=-Infinity, targetId, targetAt, aim={score:0,angle:0}, aimTick=-Infinity;
  const history = new Map(), movementRate = new Map();
  return function decide(state,side) {
    if (!env) {env=geometry(state);navigation=makeNavigation(env);}
    const index=state.tanks.findIndex(t=>t.id===side), me=state.tanks[index];
    const foes=state.tanks.filter(t=>t.id!==side&&t.hp>0);
    if (!me.hp||!foes.length) return {};
    const enemies = foes.map(t => {
      const old = history.get(t.id);
      const speed = old ? distance(t, old) : 0;
      // Smooth measured movement so a brief stop does not immediately
      // switch the combat planner. No opponent identity is used.
      const mobility = (movementRate.get(t.id) ?? 0) * .94 + speed * .06;
      movementRate.set(t.id, mobility);
      return {...predict(env, t, old), mobility};
    });
    for (const t of foes) history.set(t.id,t);
    if (previous&&Math.abs(previousAction?.move??0)>.4&&distance(previous,me)<.02) jam++;
    else jam=Math.max(0,jam-2);
    previous=me;
    let target=foes.find(t=>t.id===targetId);
    if (!target||!route.length||state.tick-routeTick>=13||distance(target,targetAt??target)>.75||jam>=5) {
      let best=null;
      for (const enemy of foes) {
        const path=navigation.path(me,enemy);
        const bias=(enemy.id===targetId?-1.7:0)+(enemy.hp===1?-1.4:0);
        const score=path.length+bias;
        if (!best||score<best.score) best={enemy,path,score};
      }
      target=best.enemy; targetId=target.id; targetAt=target;
      route=best.path.points; routeTick=state.tick;
    }
    // Once a firing lane opens, close to a useful combat distance without
    // driving blindly into the opposing tank's collision radius.
    const targetDist=distance(me,target);
    let goal=navigation.waypoint(me,route);
    if (env.clear(me,target,R+.012)) {
      const angle=bearing(me,target);
      const gap=targetDist>2.0?1.25:targetDist<.9?1.15:targetDist*.70;
      const point={x:target.x-Math.cos(angle)*gap,y:target.y-Math.sin(angle)*gap};
      if (env.clear(me,point,R)) goal=point;
    }
    if (!goal || jam>=9) {
      // Find a reachable escape direction if rounding, a tank bump, or a
      // tight corner temporarily invalidates the global waypoint.
      let best={score:-Infinity,point:me};
      for (let i=0;i<24;i++) {
        const a=i*TAU/24,point={x:me.x+Math.cos(a)*.67,y:me.y+Math.sin(a)*.67};
        if (!env.clear(me,point,R)) continue;
        const score=-distance(point,goal??route[0]??target)-(env.blocked(point.x,point.y,.35)?.5:0);
        if (score>best.score) best={score,point};
      }
      goal=best.point;
      if (jam>=9) {routeTick=-Infinity;jam=0;}
    }
    if (state.tick-aimTick>=3||me.cooldown<=1) {aim=findShot(env,me,enemies);aimTick=state.tick;}
    // The exact-pose attack search is reserved for a mobile opponent at
    // combat range, including the last surviving opponent in FFA.
    const precise = enemies.length === 1 && distance(me, enemies[0].tank) < 6 &&
      enemies[0].mobility > .065;
    const action=chooseAction(env,state,me,index,goal,aim,enemies,precise);
    const next=env.move(me,action.move,action.turn);
    action.fire=false;
    if (me.cooldown<=1) {
      const actual=aimScore(env,next,next.angle,enemies,0,78);
      // Take viable immediate shots during an active close-range duel.
      // At longer range or with multiple foes, retain the relative threshold.
      action.fire = actual.score > .17 &&
        (precise || actual.score >= aim.score * .68 || actual.score > .41);
    }
    previousAction=action;
    return action;
  };
}

// Both runner entry points use a fresh, native controller.
export {createFreeForAllBot as createBot};
