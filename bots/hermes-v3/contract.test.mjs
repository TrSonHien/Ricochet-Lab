import test from 'node:test';
import assert from 'node:assert/strict';
import {createArena,createFreeForAll,step,normalize} from '../../arena.mjs';
import {createFreeForAllBot} from '../hermes-v3.mjs';

test('V3 accepts native duel/FFA observations, does not mutate them, and resets on tick 0',()=>{
  const bot=createFreeForAllBot();
  for(const make of [()=>createFreeForAll(101,'megacity'),()=>createArena(101,'open'),()=>createFreeForAll(407,'megacity')]){
    const a=make(), b=structuredClone(a), side=a.tanks[0].id;
    const start=normalize(bot(a,side));
    assert.deepEqual(a,b);
    assert.deepEqual(start,normalize(createFreeForAllBot()(b,side)));
    for(let i=0;i<28;i++)step(a,[normalize(bot(a,side)),...a.tanks.slice(1).map(()=>normalize({}))]);
  }
});

test('cooldown 1 is eligible for a point-blank punish on this tick',()=>{
  const a=createArena(101,'open'); Object.assign(a.tanks[0],{x:2,y:3,angle:0,cooldown:1});
  Object.assign(a.tanks[1],{x:2.94,y:3,angle:0,cooldown:9});
  const input=normalize(createFreeForAllBot()(a,'cyan'));
  assert.equal(input.fire,true);
});

test('evades an imminent direct projectile in an open lane',()=>{
  const a=createArena(101,'open'); Object.assign(a.tanks[0],{x:2,y:3,angle:Math.PI/2});
  Object.assign(a.tanks[1],{x:9,y:4,angle:0});
  a.shots.push({x:1.27,y:3,vx:.26,vy:0,life:75,owner:1,bounces:0});
  const decide=createFreeForAllBot();
  for(let i=0;i<7;i++)step(a,[normalize(decide(a,'cyan')),normalize({})]);
  assert.equal(a.tanks[0].hp,3);
});
