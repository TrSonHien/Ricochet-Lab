import { buildMap } from './maps.mjs';
export { MAPS } from './maps.mjs';

export const RATE = 20, TICK_LIMIT = 600, W = 11, H = 7;
export const TRIAD_MAP = Object.freeze({id:'triad',name:'Triad',width:16,height:12,tickLimit:900,description:'Three equally spaced starting positions and open flanking routes.'});
const R = 0.24, TURN = 0.18, TAU = 2 * Math.PI;
export function normalize(action) {
  if (!action || typeof action !== 'object' || Array.isArray(action) ||
      Object.keys(action).some(key => !['move','turn','fire'].includes(key))) throw new TypeError('Invalid controls');
  const {move = 0, turn = 0, fire = false} = action;
  if (![move, turn].every(v => Number.isFinite(v) && Math.abs(v) <= 1) || typeof fire !== 'boolean') {
    throw new TypeError('move and turn must be numbers from -1 to 1; fire must be boolean');
  }
  return {move, turn, fire};
}
export function createArena(seed, map = 'classic') {
  if (map !== 'classic') {
    const {spawnX, spawnY, ...layout} = buildMap(map, seed);
    return {seed, ...layout, tick:0, result:null, shots:[], tanks:[
      {id:'cyan', x:spawnX, y:spawnY, angle:0, hp:3, cooldown:0},
      {id:'amber', x:layout.width-spawnX, y:layout.height-spawnY, angle:Math.PI, hp:3, cooldown:0}
    ]};
  }
  let state = seed >>> 0;
  const random = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296;
  const walls = [];
  for (const [cx, cy] of [[2.7,1.8],[4.6,2.3],[2.8,4.9],[5.5,1.1],[5.5,2.8]]) {
    const h = .22 + random() * 1.4, w = random() < .6 ? .22 : 1.2;
    walls.push({x:cx-w/2,y:cy-h/2,w,h}, {x:W-cx-w/2,y:H-cy-h/2,w,h});
  }
  const y = 2.98;
  return {seed, width:W, height:H, tick:0, result:null, walls, shots:[], tanks:[
    {id:'cyan', x:1, y, angle:0, hp:3, cooldown:0},
    {id:'amber', x:W-1, y:H-y, angle:Math.PI, hp:3, cooldown:0}
  ]};
}
// Three equally spaced starts. Each competitor rotates through all three slots.
export function createFreeForAll(seed, map = TRIAD_MAP.id) {
  if (map === 'megacity') {
    const {spawnX,spawnY,...layout}=buildMap(map,seed);
    const cx=layout.width/2, cellWidth=layout.width/15, cellHeight=layout.height/11;
    // Use the regular maze floor cells. The two bottom starts are cell
    // centers; the top start completes the equilateral triangle inside its cell.
    const offset=4*cellWidth, bottom=8.5*cellHeight, top=bottom-Math.sqrt(3)*offset;
    const positions=[{x:cx,y:top},{x:cx+offset,y:bottom},{x:cx-offset,y:bottom}];
    const cy=(top+2*bottom)/3;
    const tanks=['cyan','amber','violet'].map((id,i)=>({id,...positions[i],
      angle:(Math.atan2(cy-positions[i].y,cx-positions[i].x)+TAU)%TAU,hp:3,cooldown:0}));
    return {seed,...layout,tick:0,result:null,shots:[],tanks};
  }
  if (map !== TRIAD_MAP.id) throw new RangeError(`Unsupported free-for-all map: ${map}`);
  const {width,height,tickLimit} = TRIAD_MAP;
  const cx=width/2, cy=height/2;
  const walls=[{x:cx-.6,y:cy-.6,w:1.2,h:1.2}];
  const tanks=['cyan','amber','violet'].map((id,i) => {
    const angle=-Math.PI/2+i*TAU/3;
    for (const offset of [-Math.PI/6,Math.PI/6]) {
      const x=cx+3.1*Math.cos(angle+offset), y=cy+3.1*Math.sin(angle+offset);
      walls.push({x:x-.36,y:y-.36,w:.72,h:.72});
    }
    return {id,x:cx+4.4*Math.cos(angle),y:cy+4.4*Math.sin(angle),angle:(angle+Math.PI+TAU)%TAU,hp:3,cooldown:0};
  });
  return {seed,map:TRIAD_MAP.id,width,height,tickLimit,tick:0,result:null,walls,shots:[],tanks};
}
function collides(arena, x, y, pad) {
  return x < pad || x > arena.width-pad || y < pad || y > arena.height-pad || arena.walls.some(w =>
    x > w.x-pad && x < w.x+w.w+pad && y > w.y-pad && y < w.y+w.h+pad);
}
export function step(arena, actions) {
  if (arena.result !== null) return;
  const freeForAll = arena.tanks.length > 2;
  const before = arena.tanks.map(({x,y}) => ({x,y}));
  arena.tick++;
  arena.tanks.forEach((tank, i) => {
    if (freeForAll && !tank.hp) return;
    const {move,turn} = actions[i];
    tank.angle = (tank.angle + turn*TURN + TAU) % TAU;
    tank.cooldown = Math.max(0, tank.cooldown-1);
    const dx = Math.cos(tank.angle)*move*.098, dy = Math.sin(tank.angle)*move*.098;
    if (!collides(arena, tank.x+dx, tank.y, R)) tank.x += dx;
    if (!collides(arena, tank.x, tank.y+dy, R)) tank.y += dy;
  });
  // Roll back colliding tanks together; recheck in case a rollback blocks
  // a third tank. Eliminated tanks do not obstruct surviving tanks.
  const reverted = new Set();
  let changed;
  do {
    changed = false;
    for (let i=0;i<arena.tanks.length;i++) for (let j=i+1;j<arena.tanks.length;j++) {
      const a=arena.tanks[i], b=arena.tanks[j];
      if (freeForAll && (!a.hp || !b.hp)) continue;
      if (Math.hypot(a.x-b.x,a.y-b.y) >= 2*R) continue;
      for (const index of [i,j]) {
        if (reverted.has(index)) continue;
        Object.assign(arena.tanks[index],before[index]);
        reverted.add(index); changed=true;
      }
    }
  } while (changed && freeForAll);

  arena.tanks.forEach((tank, i) => {
    if ((freeForAll && !tank.hp) || !actions[i].fire || tank.cooldown) return;
    const dx = Math.cos(tank.angle), dy = Math.sin(tank.angle);
    // Start at the center. The owner is immune to its own projectile until a bounce.
    arena.shots.push({x:tank.x,y:tank.y,vx:dx*.26,vy:dy*.26,owner:i,bounces:0,life:135});
    tank.cooldown = 14;
  });
  arena.shots = arena.shots.filter(s => {
    if (--s.life <= 0) return false;
    for (let sub = 0; sub < 4; sub++) {
      let bounced = false;
      if (collides(arena,s.x+s.vx/4,s.y,.036)) { s.vx *= -1; bounced = true; }
      else s.x += s.vx/4;
      if (collides(arena,s.x,s.y+s.vy/4,.036)) { s.vy *= -1; bounced = true; }
      else s.y += s.vy/4;
      if (bounced && ++s.bounces > 4) return false;
      const i = arena.tanks.findIndex((t,i) => (!freeForAll || t.hp) && (s.bounces || i !== s.owner) && Math.hypot(t.x-s.x,t.y-s.y) < R+.036);
      if (i !== -1) { arena.tanks[i].hp = Math.max(0,arena.tanks[i].hp-1); return false; }
    }
    return true;
  });
  if (arena.tanks.filter(t => t.hp > 0).length <= 1 || arena.tick === (arena.tickLimit ?? TICK_LIMIT)) {
    const maxHP = Math.max(...arena.tanks.map(t => t.hp));
    const leaders = arena.tanks.filter(t => t.hp === maxHP);
    arena.result = leaders.length === 1 ? leaders[0].id : 'draw';
  }
}
export function baseline(arena, i, style = 'chase') {
  const a = arena.tanks[i];
  if (!a.hp) return normalize({});
  const b = arena.tanks.length === 2 ? arena.tanks[1-i] : arena.tanks.filter(t=>t.id!==a.id && t.hp)
    .sort((x,y)=>Math.hypot(a.x-x.x,a.y-x.y)-Math.hypot(a.x-y.x,a.y-y.y))[0];
  if (!b) return normalize({});
  const aim = Math.atan2(b.y-a.y,b.x-a.x);
  const orbit = style === 'orbit', close = Math.hypot(b.x-a.x,b.y-a.y) < 2.6;
  const drift = (orbit ? .42 : .17) * Math.sin(arena.tick/17 + (orbit ? 1.2 : 0));
  const target = aim + drift + (close && orbit ? .4 : 0);
  const diff = Math.atan2(Math.sin(target-a.angle),Math.cos(target-a.angle));
  return {turn:Math.max(-1,Math.min(1,diff/TURN)), move:Math.abs(diff)>1.2 ? 0 : close && orbit ? -.68 : .82,
    fire:Math.abs(Math.atan2(Math.sin(aim-a.angle),Math.cos(aim-a.angle))) < (orbit ? .32 : .19)};
}
