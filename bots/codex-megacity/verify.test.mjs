import assert from 'node:assert/strict';
import test from 'node:test';
import {createFreeForAll,normalize,step} from '../../arena.mjs';
import {runBenchmarkRound} from '../../benchmark-megacity.mjs';
import {createFreeForAllBot} from '../codex-megacity.mjs';

const candidate={name:'Codex V2',createFreeForAllBot};
const idle=normalize({});

test('native controller handles every spawn and does not mutate the observation',()=>{
  for(const original of createFreeForAll(101,'megacity').tanks){
    const state=createFreeForAll(101,'megacity'),before=structuredClone(state);
    const decide=createFreeForAllBot();
    assert.doesNotThrow(()=>normalize(decide(state,original.id)));
    assert.deepEqual(state,before);
  }
});

// Every passive target is reachable, including the seed-42 corner that
// previously trapped the controller in a repeated back-and-forth maneuver.
for(const seed of [101,42]){
  test(`Megacity seed ${seed}: traverse the maze and defeat both passive targets from every spawn`,async()=>{
    for(let slot=0;slot<3;slot++){
      const result=await runBenchmarkRound({candidate,candidateSlot:slot,opponents:['passive','passive'],scenarioName:'navigation',seed});
      assert.equal(result.outcome,'win',`seed ${seed}, slot ${slot}`);
      assert.equal(result.candidateHp,3);
      assert.equal(result.damageDealt,6);
      assert.equal(result.stuckEvents,0);
    }
  });
}

test('the controller reacts to a projectile aimed directly at it',()=>{
  const arena=createFreeForAll(101,'megacity');arena.walls=[];
  Object.assign(arena.tanks[0],{x:9,y:6,angle:Math.PI/2});
  Object.assign(arena.tanks[1],{x:5,y:6,angle:0,cooldown:14});
  Object.assign(arena.tanks[2],{x:15,y:10,angle:0});
  arena.shots.push({x:6.5,y:6,vx:.26,vy:0,owner:1,bounces:0,life:135});
  const decide=createFreeForAllBot();
  for(let i=0;i<18&&!arena.result;i++)step(arena,[normalize(decide(structuredClone(arena),'cyan')),idle,idle]);
  assert.equal(arena.tanks[0].hp,3);
});
