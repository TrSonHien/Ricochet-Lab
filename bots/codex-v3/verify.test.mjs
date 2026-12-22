import assert from 'node:assert/strict';
import test from 'node:test';
import {createArena, createFreeForAll, normalize, step} from '../../arena.mjs';
import {runBenchmarkRound} from '../../benchmark-megacity.mjs';
import {createFreeForAllBot} from '../codex-v3.mjs';

const candidate = {name: 'Codex V3', createFreeForAllBot};
const idle = normalize({});

test('native controller handles both formats and every spawn without mutating observations', () => {
  for (const makeArena of [createArena, createFreeForAll]) {
    for (const original of makeArena(101, 'megacity').tanks) {
      const state = makeArena(101, 'megacity');
      const before = structuredClone(state);
      const decide = createFreeForAllBot();
      const action = decide(state, original.id);
      assert.deepEqual(normalize(action), action);
      assert.deepEqual(state, before);
    }
  }
});

for (const seed of [101, 42]) {
  test(`Megacity seed ${seed}: defeat both passive targets from every spawn`, async () => {
    for (let slot = 0; slot < 3; slot++) {
      const result = await runBenchmarkRound({
        candidate, candidateSlot: slot,
        opponents: ['passive', 'passive'], scenarioName: 'navigation', seed
      });
      assert.equal(result.outcome, 'win', `seed ${seed}, slot ${slot}`);
      assert.equal(result.candidateHp, 3);
      assert.equal(result.damageDealt, 6);
      assert.equal(result.stuckEvents, 0);
    }
  });
}

test('avoids a direct incoming projectile in both formats', () => {
  for (const makeArena of [createArena, createFreeForAll]) {
    const arena = makeArena(101, 'megacity');
    arena.walls = [];
    Object.assign(arena.tanks[0], {x: 9, y: 6, angle: Math.PI / 2});
    Object.assign(arena.tanks[1], {x: 5, y: 6, angle: 0, cooldown: 14});
    if (arena.tanks[2]) Object.assign(arena.tanks[2], {x: 15, y: 10, angle: 0});
    arena.shots.push({x: 6.5, y: 6, vx: .26, vy: 0, owner: 1, bounces: 0, life: 135});
    const decide = createFreeForAllBot();
    for (let i = 0; i < 18 && !arena.result; i++) {
      const actions = arena.tanks.map((tank, index) =>
        index === 0 ? normalize(decide(structuredClone(arena), tank.id)) : idle);
      step(arena, actions);
    }
    assert.equal(arena.tanks[0].hp, 3);
  }
});

test('takes a clear short-range firing opportunity after moving', () => {
  const arena = createArena(101, 'open');
  arena.walls = [];
  Object.assign(arena.tanks[0], {x: 5, y: 4, angle: -.12});
  Object.assign(arena.tanks[1], {x: 6.5, y: 4, angle: Math.PI, cooldown: 14});
  const decide = createFreeForAllBot();
  const first = normalize(decide(structuredClone(arena), arena.tanks[0].id));
  assert.equal(first.fire, true);
  step(arena, [first, idle]);
  for (let i = 0; i < 9 && !arena.result; i++) step(arena, [idle, idle]);
  assert.ok(arena.tanks[1].hp < 3);
});
