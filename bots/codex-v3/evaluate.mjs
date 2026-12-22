import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createArena, createFreeForAll, normalize, step } from '../../arena.mjs';
import { adaptDuelBot } from '../../match.mjs';

const HIT = .276;
const PAD = .036;
function blocked(state, x, y) {
  return x < PAD || x > state.width - PAD || y < PAD || y > state.height - PAD ||
    state.walls.some(w => x > w.x - PAD && x < w.x + w.w + PAD &&
      y > w.y - PAD && y < w.y + w.h + PAD);
}

// Reconstruct the engine's projectile phase for attribution without touching
// the authoritative state. A failed reconstruction is a test failure.
function hits(before, after, actions) {
  const shots = before.shots.map(s => ({...s}));
  const hp = before.tanks.map(t => t.hp);
  const events = [];
  after.tanks.forEach((t, i) => {
    if (hp[i] > 0 && before.tanks[i].cooldown <= 1 && actions[i].fire) {
      shots.push({
        x: t.x, y: t.y, vx: Math.cos(t.angle) * .26, vy: Math.sin(t.angle) * .26,
        owner: i, bounces: 0, life: 135
      });
    }
  });
  for (const s of shots) {
    if (--s.life <= 0) continue;
    for (let sub = 0; sub < 4; sub++) {
      let bounced = false;
      if (blocked(after, s.x + s.vx / 4, s.y)) {
        s.vx *= -1;
        bounced = true;
      } else s.x += s.vx / 4;
      if (blocked(after, s.x, s.y + s.vy / 4)) {
        s.vy *= -1;
        bounced = true;
      } else s.y += s.vy / 4;
      if (bounced && ++s.bounces > 4) break;
      const victim = after.tanks.findIndex((t, i) =>
        (hp.length === 2 || hp[i] > 0) && (s.bounces || i !== s.owner) &&
        Math.hypot(t.x - s.x, t.y - s.y) < HIT);
      if (victim < 0) continue;
      if (hp[victim] > 0) {
        hp[victim]--;
        events.push({owner: s.owner, victim, bounces: s.bounces});
      }
      break;
    }
  }
  if (hp.some((h, i) => h !== after.tanks[i].hp)) {
    throw new Error(`Damage reconstruction differs at tick ${after.tick}`);
  }
  return events;
}

async function load(path) {
  return import(pathToFileURL(resolve(path)).href);
}

function factory(module, count) {
  if (count === 2) return module.createBot ?? module.createFreeForAllBot;
  return module.createFreeForAllBot ?? adaptDuelBot(module.createBot);
}

function arenaFor({map, seed, count}) {
  if (count === 3) return createFreeForAll(seed, map);
  return createArena(seed, map);
}

export async function trial(candidate, opponent, config, record = false) {
  const {map, seed, count, slot} = config;
  const arena = arenaFor(config);
  const bots = await Promise.all(arena.tanks.map((_, i) =>
    factory(i === slot ? candidate : opponent, count)()));
  let dealt = 0, taken = 0, self = 0, shots = 0, distance = 0;
  let blockedTicks = 0, streak = 0, longest = 0;
  const events = [];
  const frames = record ? [structuredClone(arena)] : null;
  while (!arena.result) {
    const before = structuredClone(arena);
    const actions = await Promise.all(bots.map(async (bot, i) =>
      normalize(arena.tanks[i].hp ? await bot(structuredClone(arena), arena.tanks[i].id) : {})));
    step(arena, actions);
    const a = before.tanks[slot], b = arena.tanks[slot];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    distance += d;
    if (a.hp && Math.abs(actions[slot].move) > .4 && d < .01) {
      blockedTicks++;
      streak++;
      longest = Math.max(longest, streak);
    } else streak = 0;
    if (a.hp && a.cooldown <= 1 && actions[slot].fire) shots++;
    if (arena.tanks.some((t, i) => t.hp !== before.tanks[i].hp)) {
      for (const hit of hits(before, arena, actions)) {
        if (hit.owner === slot && hit.victim !== slot) dealt++;
        if (hit.victim === slot) {
          taken++;
          if (hit.owner === slot) self++;
        }
        events.push({
          tick: arena.tick, ...hit,
          positions: arena.tanks.map(t => ({id: t.id, x: t.x, y: t.y, hp: t.hp, angle: t.angle}))
        });
      }
    }
    if (record) frames.push(structuredClone(arena));
  }
  const hp = arena.tanks.map(t => t.hp);
  const max = Math.max(...hp);
  const leaders = hp.filter(h => h === max).length;
  const points = hp[slot] === max ? 1 / leaders : 0;
  const outcome = points === 1 ? 'win' : points > 0 ? 'tie' : 'loss';
  return {
    ...config, result: arena.result, points, outcome, hp, dealt, taken, self,
    shots, distance, blockedTicks, longest, ticks: arena.tick, events,
    ...(record ? {frames} : {})
  };
}

const suites = {
  quick: [['megacity', 101, 2], ['megacity', 101, 3], ['open', 101, 2], ['triad', 101, 3]],
  legacy: [['megacity', 42, 2], ['megacity', 17, 2], ['triad', 17, 3]],
  full: [
    ...[101, 42, 102, 202, 303].flatMap(seed => [['megacity', seed, 2], ['megacity', seed, 3]]),
    ['open', 101, 2], ['open', 42, 2], ['classic', 101, 2],
    ['crossroads', 101, 2], ['foundry', 101, 2], ['triad', 101, 3]
  ],
  validation: [
    ...[17, 77, 404, 777].flatMap(seed => [['megacity', seed, 2], ['megacity', seed, 3]]),
    ['open', 777, 2], ['classic', 42, 2], ['crossroads', 102, 2], ['foundry', 202, 2],
    ['triad', 17, 3]
  ]
};

export function summarizeTrials(rounds) {
  const sum = key => rounds.reduce((n, r) => n + r[key], 0);
  return {
    rounds: rounds.length, points: sum('points'),
    wins: rounds.filter(r => r.outcome === 'win').length,
    ties: rounds.filter(r => r.outcome === 'tie').length,
    losses: rounds.filter(r => r.outcome === 'loss').length,
    dealt: sum('dealt'), taken: sum('taken'), self: sum('self'), shots: sum('shots'),
    blockedTicks: sum('blockedTicks'), longest: Math.max(...rounds.map(r => r.longest)),
    avgHp: rounds.reduce((n, r) => n + r.hp[r.slot], 0) / rounds.length,
    avgTicks: sum('ticks') / rounds.length
  };
}

async function main() {
  const args = process.argv.slice(2);
  let candidate = 'bots/codex-v3.mjs';
  let opponent = 'bots/codex-megacity.mjs';
  let suite = 'quick';
  let out;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--candidate') candidate = args[++i];
    else if (arg === '--opponent') opponent = args[++i];
    else if (arg === '--suite') suite = args[++i];
    else if (arg === '--json') out = args[++i];
    else throw Error(`Unknown argument ${arg}`);
  }
  if (!suites[suite]) throw Error(`Unknown suite ${suite}`);
  const a = await load(candidate), b = await load(opponent);
  const rounds = [];
  for (const [map, seed, count] of suites[suite]) {
    for (let slot = 0; slot < count; slot++) {
      const r = await trial(a, b, {map, seed, count, slot});
      rounds.push(r);
      console.log(`${map} ${seed} ${count}p slot${slot} ${r.outcome} HP ${r.hp.join('-')} t${r.ticks} dmg +${r.dealt}/-${r.taken} self ${r.self}`);
    }
  }
  const summary = summarizeTrials(rounds);
  console.log(JSON.stringify(summary));
  if (out) await writeFile(out, JSON.stringify({candidate, opponent, suite, summary, rounds}, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
