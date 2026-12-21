import assert from 'node:assert/strict';
import test from 'node:test';
import { createFreeForAll, normalize, step } from '../../arena.mjs';
import { createFreeForAllBot } from '../agy-megacity.mjs';

test('exports native createFreeForAllBot and never mutates observations', () => {
  assert.equal(typeof createFreeForAllBot, 'function');
  for (const side of ['cyan', 'amber', 'violet']) {
    const arena = createFreeForAll(101, 'megacity');
    const snapshot = structuredClone(arena);
    const bot = createFreeForAllBot();
    const action = normalize(bot(arena, side));
    assert.deepEqual(arena, snapshot);
    assert.equal(typeof action.fire, 'boolean');
  }
});

test('does not fire blindly into a wall directly ahead with no ricochet line', () => {
  const arena = createFreeForAll(101, 'megacity');
  arena.walls = [{ x: 4, y: 0, w: 0.3, h: arena.height }];
  arena.tanks[0] = { id: 'cyan', x: 3.1, y: 12, angle: 0, hp: 3, cooldown: 0 };
  arena.tanks[1] = { id: 'amber', x: 20, y: 12, angle: Math.PI, hp: 3, cooldown: 0 };
  arena.tanks[2] = { id: 'violet', x: 25, y: 18, angle: Math.PI, hp: 3, cooldown: 0 };
  const bot = createFreeForAllBot();
  const action = normalize(bot(structuredClone(arena), 'cyan'));
  assert.equal(action.fire, false);
});

test('dodges an incoming projectile aimed straight at center mass', () => {
  const arena = createFreeForAll(101, 'megacity');
  arena.walls = [];
  arena.tanks[0] = { id: 'cyan', x: 10, y: 10, angle: Math.PI / 2, hp: 3, cooldown: 10 };
  arena.tanks[1] = { id: 'amber', x: 22, y: 10, angle: Math.PI, hp: 3, cooldown: 10 };
  arena.tanks[2] = { id: 'violet', x: 30, y: 20, angle: Math.PI, hp: 3, cooldown: 10 };
  arena.shots = [{ x: 12.6, y: 10, vx: -0.26, vy: 0, owner: 1, bounces: 0, life: 135 }];
  const bot = createFreeForAllBot();
  for (let i = 0; i < 18 && !arena.result; i++) {
    const act = normalize(bot(structuredClone(arena), 'cyan'));
    step(arena, [act, normalize({}), normalize({})]);
  }
  assert.equal(arena.tanks[0].hp, 3, 'should sidestep incoming straight shot');
});

test('actively reaches and eliminates passive opponents on Megacity across all 3 slots', () => {
  for (const slot of [0, 1, 2]) {
    const arena = createFreeForAll(101, 'megacity');
    const bot = createFreeForAllBot();
    while (!arena.result) {
      const actions = arena.tanks.map((t, i) =>
        i === slot && t.hp > 0 ? normalize(bot(structuredClone(arena), t.id)) : normalize({})
      );
      step(arena, actions);
    }
    assert.equal(arena.result, arena.tanks[slot].id, `slot ${slot} should win vs passive`);
    assert.equal(arena.tanks[slot].hp, 3, `slot ${slot} should stay at full HP`);
    assert.ok(arena.tick < 1000, `slot ${slot} should finish quickly (got ${arena.tick})`);
  }
});

test('escapes when placed right next to a wall facing into it', () => {
  const arena = createFreeForAll(101, 'megacity');
  arena.walls = [{ x: 10, y: 8, w: 0.3, h: 6 }];
  arena.tanks[0] = { id: 'cyan', x: 9.74, y: 11, angle: 0, hp: 3, cooldown: 10 };
  arena.tanks[1] = { id: 'amber', x: 14, y: 11, angle: Math.PI, hp: 3, cooldown: 10 };
  arena.tanks[2] = { id: 'violet', x: 25, y: 20, angle: Math.PI, hp: 3, cooldown: 10 };
  const bot = createFreeForAllBot();
  const start = { x: arena.tanks[0].x, y: arena.tanks[0].y };
  for (let i = 0; i < 40; i++) {
    const act = normalize(bot(structuredClone(arena), 'cyan'));
    step(arena, [act, normalize({}), normalize({})]);
  }
  const moved = Math.hypot(arena.tanks[0].x - start.x, arena.tanks[0].y - start.y);
  assert.ok(moved > 1.2, `expected to navigate around wall, moved only ${moved.toFixed(2)}`);
});

test('handles Triad and all multi-seed Megacity maps cleanly', () => {
  for (const [map, seed] of [['triad', 101], ['megacity', 0], ['megacity', 101], ['megacity', 4294967295]]) {
    const arena = createFreeForAll(seed, map);
    const bot = createFreeForAllBot();
    for (let i = 0; i < 60 && !arena.result; i++) {
      const act = normalize(bot(structuredClone(arena), 'cyan'));
      step(arena, [act, normalize({}), normalize({})]);
    }
    assert.ok(arena.tanks[0].hp > 0);
  }
});
