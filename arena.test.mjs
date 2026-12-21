import assert from 'node:assert/strict';
import test from 'node:test';
import { createArena, createFreeForAll, step, normalize, baseline, TICK_LIMIT, MAPS } from './arena.mjs';

const idle = normalize({});
test('seeded match and observations are reproducible', () => {
  const play = (seed) => {
    const arena = createArena(seed);
    for (let i = 0; i < 20; i++) step(arena, [baseline(arena, 0), baseline(arena, 1)]);
    return arena;
  };
  assert.deepEqual(play(101), play(101));
  assert.notDeepEqual(play(101).walls, play(102).walls);
});
test('tank movement cannot cross the boundary', () => {
  const arena = createArena(101);
  arena.tanks[0].angle = Math.PI;
  for (let i = 0; i < 20; i++) step(arena, [normalize({move:1}), idle]);
  assert.ok(arena.tanks[0].x >= 0.23 && arena.tanks[0].x < 0.4);
});
test('a projectile reflects off the frame and can hit its owner', () => {
  const arena = createArena(101);
  arena.tanks[0].x = 0.65;
  arena.tanks[0].angle = Math.PI;
  step(arena, [normalize({fire:true}), idle]);
  for (let i = 0; i < 8; i++) step(arena, [idle, idle]);
  assert.equal(arena.tanks[0].hp, 2);
});
test('three hits finish the round and a finished match cannot advance', () => {
  const arena = createArena(101);
  arena.walls = [];
  arena.tanks[1].y = arena.tanks[0].y;
  for (let i = 0; i < 100 && arena.result === null; i++) step(arena, [normalize({fire:true}), idle]);
  assert.equal(arena.result, 'cyan');
  const tick = arena.tick;
  step(arena, [idle, idle]);
  assert.equal(arena.tick, tick);
});
test('an idle round ends in a draw', () => {
  const arena = createArena(101);
  for (let i = 0; i < TICK_LIMIT; i++) step(arena, [idle, idle]);
  assert.equal(arena.result, 'draw');
});
test('invalid actions are rejected and omitted controls default to neutral', () => {
  assert.deepEqual(normalize({}), {move:0,turn:0,fire:false});
  for (const action of [null, [], {x:1}, {move:Infinity}, {turn:2}, {fire:'yes'}]) {
    assert.throws(() => normalize(action), TypeError);
  }
});

test('additional maps are deterministic, rotationally symmetric, and navigable', () => {
  const same = (a,b) => Math.abs(a-b) < 1e-8;
  for (const map of MAPS.slice(1)) {
    for (const seed of [0,101,4294967295]) {
      const arena = createArena(seed, map.id);
      assert.deepEqual(arena, createArena(seed, map.id));
      assert.equal(arena.width,map.width);
      assert.equal(arena.height,map.height);
      for (const wall of arena.walls) {
        assert.ok(arena.walls.some(other => same(other.x,arena.width-wall.x-wall.w) &&
          same(other.y,arena.height-wall.y-wall.h) && same(other.w,wall.w) && same(other.h,wall.h)));
      }
      // Flood-fill the floor at tank clearance to verify a route between spawns.
      const resolution = .15, radius = .24;
      const cols = Math.ceil(arena.width/resolution), rows = Math.ceil(arena.height/resolution);
      const free = Array.from({length:cols*rows}, (_, i) => {
        const x = (i%cols+.5)*resolution, y = (Math.floor(i/cols)+.5)*resolution;
        return x >= radius && y >= radius && x <= arena.width-radius && y <= arena.height-radius &&
          !arena.walls.some(w => x > w.x-radius && x < w.x+w.w+radius && y > w.y-radius && y < w.y+w.h+radius);
      });
      const cell = tank => Math.floor(tank.y/resolution)*cols + Math.floor(tank.x/resolution);
      const start = cell(arena.tanks[0]), end = cell(arena.tanks[1]);
      assert.ok(free[start] && free[end]);
      const queue = [start], visited = new Set(queue);
      for (let i=0; i<queue.length; i++) {
        const row = Math.floor(queue[i]/cols), col = queue[i]%cols;
        for (const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
          const x = col+dx, y = row+dy, next = y*cols+x;
          if (x >= 0 && x < cols && y >= 0 && y < rows && free[next] && !visited.has(next)) {
            visited.add(next); queue.push(next);
          }
        }
      }
      assert.ok(visited.has(end), `${map.id} seed ${seed} must connect both spawns`);
    }
  }
  for (const id of ['labyrinth','megacity']) assert.notDeepEqual(createArena(101,id).walls,createArena(102,id).walls);
});

test('larger maps use their own physical boundaries and round length', () => {
  const arena = createArena(101,'megacity');
  arena.walls = [];
  arena.tanks[0].x = arena.width - .5;
  arena.tanks[0].y = arena.height - .5;
  for (let i=0; i<10; i++) step(arena,[normalize({move:1}),idle]);
  assert.ok(arena.tanks[0].x > arena.width-.4 && arena.tanks[0].x <= arena.width-.24);
  while (arena.tick < TICK_LIMIT) step(arena,[idle,idle]);
  assert.equal(arena.result,null);
  while (arena.tick < arena.tickLimit) step(arena,[idle,idle]);
  assert.equal(arena.result,'draw');
});

test('free-for-all has three equidistant starts and surviving tanks continue after an elimination', () => {
  const arena=createFreeForAll(101);
  assert.equal(arena.tanks.length,3);
  const [a,b,c]=arena.tanks;
  const distances=[[a,b],[a,c],[b,c]].map(([first,second])=>Math.hypot(first.x-second.x,first.y-second.y));
  assert.ok(distances.every(d=>Math.abs(d-distances[0])<1e-8));
  arena.walls=[];
  Object.assign(a,{x:2,y:2,angle:0,hp:1});
  Object.assign(b,{x:3,y:2,angle:Math.PI,hp:1});
  Object.assign(c,{x:12,y:9,angle:0});
  step(arena,[normalize({fire:true}),idle,idle]);
  for(let i=0;i<10 && b.hp;i++) step(arena,[idle,idle,idle]);
  assert.equal(b.hp,0);
  assert.equal(arena.result,null);
  const position={x:b.x,y:b.y};
  step(arena,[idle,normalize({move:1,fire:true}),idle]);
  assert.deepEqual({x:b.x,y:b.y},position);
  assert.ok(!arena.shots.some(s=>s.owner===1));
  arena.shots=[];
  Object.assign(a,{x:4,y:5,angle:0,hp:1});
  Object.assign(c,{x:3,y:5,angle:0,cooldown:0});
  step(arena,[idle,idle,normalize({fire:true})]);
  for(let i=0;i<8 && !arena.result;i++) step(arena,[idle,idle,idle]);
  assert.equal(arena.result,'violet');
});

test('free-for-all resolves three-way collisions and time-limit leaders', () => {
  const arena=createFreeForAll(101);
  arena.walls=[];
  for(let i=0;i<3;i++) Object.assign(arena.tanks[i],{x:3+i*.55,y:3,angle:i===2?Math.PI:0});
  step(arena,[normalize({move:1}),idle,normalize({move:1})]);
  for(let i=0;i<3;i++) for(let j=i+1;j<3;j++) {
    const a=arena.tanks[i],b=arena.tanks[j];assert.ok(Math.hypot(a.x-b.x,a.y-b.y)>=.48);
  }
  arena.tick=arena.tickLimit-1;
  arena.tanks[2].hp=1;
  step(arena,[idle,idle,idle]);
  assert.equal(arena.result,'draw');
});

test('Megacity free-for-all keeps the original maze and has three clear equidistant starts', () => {
  for (const seed of [0,101,4294967295]) {
    const arena=createFreeForAll(seed,'megacity'), duel=createArena(seed,'megacity');
    assert.deepEqual(arena.walls,duel.walls);
    assert.equal(arena.tickLimit,duel.tickLimit);
    const [a,b,c]=arena.tanks;
    const distances=[[a,b],[a,c],[b,c]].map(([first,second])=>Math.hypot(first.x-second.x,first.y-second.y));
    assert.ok(distances.every(d=>Math.abs(d-distances[0])<1e-8));
    for (const tank of arena.tanks) {
      assert.ok(tank.x>=.24&&tank.x<=arena.width-.24&&tank.y>=.24&&tank.y<=arena.height-.24);
      assert.ok(!arena.walls.some(w=>tank.x>w.x-.24&&tank.x<w.x+w.w+.24&&tank.y>w.y-.24&&tank.y<w.y+w.h+.24));
    }
  }
});
