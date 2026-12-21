import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { baseline, createFreeForAll, normalize, RATE, step, TICK_LIMIT } from './arena.mjs';
import { replayHTML, SEED } from './match.mjs';

export const TANK_RADIUS = 0.24;
export const TANK_SPEED = 0.098;
export const TURN_RATE = 0.18;
export const SHOT_SPEED = 0.26;
export const SHOT_RADIUS = 0.036;
export const SHOT_LIFE = 135;
export const SHOT_MAX_BOUNCES = 4;
export const HIT_RADIUS = TANK_RADIUS + SHOT_RADIUS;
const TAU = 2 * Math.PI;

export function normAngle(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export function collides(arena, x, y, pad = TANK_RADIUS) {
  return (
    x < pad ||
    x > arena.width - pad ||
    y < pad ||
    y > arena.height - pad ||
    arena.walls.some((w) => x > w.x - pad && x < w.x + w.w + pad && y > w.y - pad && y < w.y + w.h + pad)
  );
}

// Segment vs axis-aligned box test using slab intersection.
function segmentHitsRect(x1, y1, x2, y2, rx, ry, rw, rh, pad = 0) {
  const minX = rx - pad, maxX = rx + rw + pad;
  const minY = ry - pad, maxY = ry + rh + pad;
  const dx = x2 - x1, dy = y2 - y1;
  let t0 = 0, t1 = 1;
  if (Math.abs(dx) < 1e-12) {
    if (x1 <= minX || x1 >= maxX) return false;
  } else {
    let a = (minX - x1) / dx, b = (maxX - x1) / dx;
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    if (t0 > t1) return false;
  }
  if (Math.abs(dy) < 1e-12) {
    if (y1 <= minY || y1 >= maxY) return false;
  } else {
    let a = (minY - y1) / dy, b = (maxY - y1) / dy;
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    if (t0 > t1) return false;
  }
  return true;
}

export function hasLineOfSight(arena, x1, y1, x2, y2, pad = SHOT_RADIUS) {
  if (x1 <= pad || x1 >= arena.width - pad || y1 <= pad || y1 >= arena.height - pad) return false;
  if (x2 <= pad || x2 >= arena.width - pad || y2 <= pad || y2 >= arena.height - pad) return false;
  for (const w of arena.walls) {
    if (segmentHitsRect(x1, y1, x2, y2, w.x, w.y, w.w, w.h, pad)) return false;
  }
  return true;
}

function classifyShot(arena, shooterIndex, maxRange = 22) {
  const shooter = arena.tanks[shooterIndex];
  const enemies = arena.tanks.filter((t, i) => i !== shooterIndex && t.hp > 0);
  if (!enemies.length) return 'blind';

  for (const enemy of enemies) {
    const dx = enemy.x - shooter.x, dy = enemy.y - shooter.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= maxRange && hasLineOfSight(arena, shooter.x, shooter.y, enemy.x, enemy.y, SHOT_RADIUS)) {
      const aimDiff = Math.abs(normAngle(Math.atan2(dy, dx) - shooter.angle));
      const hitCone = Math.atan2(HIT_RADIUS + 0.35, Math.max(0.5, dist));
      if (aimDiff <= Math.max(0.18, hitCone)) return 'direct';
    }
  }

  // Trace projectile trajectory with bounces to detect deliberate bank shots.
  let sx = shooter.x, sy = shooter.y;
  let vx = Math.cos(shooter.angle) * SHOT_SPEED;
  let vy = Math.sin(shooter.angle) * SHOT_SPEED;
  let bounces = 0;
  for (let tick = 1; tick <= SHOT_LIFE; tick++) {
    for (let sub = 0; sub < 4; sub++) {
      let bounced = false;
      if (collides(arena, sx + vx / 4, sy, SHOT_RADIUS)) { vx *= -1; bounced = true; }
      else sx += vx / 4;
      if (collides(arena, sx, sy + vy / 4, SHOT_RADIUS)) { vy *= -1; bounced = true; }
      else sy += vy / 4;
      if (bounced && ++bounces > SHOT_MAX_BOUNCES) return 'wall';
      if (bounces && Math.hypot(shooter.x - sx, shooter.y - sy) < HIT_RADIUS) return 'wall';
      for (const enemy of enemies) {
        if (Math.hypot(enemy.x - sx, enemy.y - sy) < HIT_RADIUS + 0.65) {
          return bounces > 0 ? 'ricochet' : 'direct';
        }
      }
    }
  }
  return 'wall';
}

// Public coarse navigation grid shared by the benchmark metrics and sparring bots.
export function createNavGrid(arena, cellSize = 0.5) {
  const cols = Math.ceil(arena.width / cellSize);
  const rows = Math.ceil(arena.height / cellSize);
  const walkable = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = (c + 0.5) * cellSize;
      const y = (r + 0.5) * cellSize;
      walkable[r * cols + c] = collides(arena, x, y, TANK_RADIUS + 0.04) ? 0 : 1;
    }
  }
  const toCell = (x, y) => {
    const c = Math.max(0, Math.min(cols - 1, Math.floor(x / cellSize)));
    const r = Math.max(0, Math.min(rows - 1, Math.floor(y / cellSize)));
    if (walkable[r * cols + c]) return r * cols + c;
    let best = -1, bestD = Infinity;
    for (let dr = -3; dr <= 3; dr++) for (let dc = -3; dc <= 3; dc++) {
      const nr = r + dr, nc = c + dc;
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
      if (!walkable[nr * cols + nc]) continue;
      const d = Math.hypot((nc + 0.5) * cellSize - x, (nr + 0.5) * cellSize - y);
      if (d < bestD) { bestD = d; best = nr * cols + nc; }
    }
    return best;
  };
  const cellCenter = (idx) => ({
    x: ((idx % cols) + 0.5) * cellSize,
    y: (Math.floor(idx / cols) + 0.5) * cellSize
  });
  return { cols, rows, cellSize, walkable, toCell, cellCenter };
}

function findPath(grid, startX, startY, goalX, goalY) {
  const start = grid.toCell(startX, startY);
  const goal = grid.toCell(goalX, goalY);
  if (start < 0 || goal < 0) return [];
  if (start === goal) return [{ x: goalX, y: goalY }];

  const { cols, rows, walkable } = grid;
  const n = cols * rows;
  const gScore = new Float32Array(n).fill(Infinity);
  const parent = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const goalR = Math.floor(goal / cols), goalC = goal % cols;

  // Binary min-heap for fast A*.
  const heap = [];
  const push = (idx, f) => {
    heap.push([f, idx]);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      while (true) {
        let l = 2 * i + 1, r = l + 1, s = i;
        if (l < heap.length && heap[l][0] < heap[s][0]) s = l;
        if (r < heap.length && heap[r][0] < heap[s][0]) s = r;
        if (s === i) break;
        [heap[i], heap[s]] = [heap[s], heap[i]];
        i = s;
      }
    }
    return top;
  };

  gScore[start] = 0;
  push(start, Math.hypot(goalC - (start % cols), goalR - Math.floor(start / cols)));
  const dirs = [
    [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
    [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]
  ];

  while (heap.length) {
    const [, cur] = pop();
    if (closed[cur]) continue;
    if (cur === goal) break;
    closed[cur] = 1;
    const r = Math.floor(cur / cols), c = cur % cols;
    for (const [dc, dr, cost] of dirs) {
      const nc = c + dc, nr = r + dr;
      if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
      const next = nr * cols + nc;
      if (!walkable[next] || closed[next]) continue;
      if (dc !== 0 && dr !== 0) {
        if (!walkable[r * cols + nc] || !walkable[nr * cols + c]) continue;
      }
      const ng = gScore[cur] + cost;
      if (ng < gScore[next]) {
        gScore[next] = ng;
        parent[next] = cur;
        push(next, ng + Math.hypot(goalC - nc, goalR - nr));
      }
    }
  }
  if (parent[goal] === -1) return [];
  const path = [];
  for (let cur = goal; cur !== -1; cur = parent[cur]) path.push(grid.cellCenter(cur));
  path.reverse();
  path[path.length - 1] = { x: goalX, y: goalY };
  return path;
}

export function shortestPathDistance(grid, x1, y1, x2, y2) {
  const path = findPath(grid, x1, y1, x2, y2);
  if (!path.length) return Infinity;
  let dist = Math.hypot(path[0].x - x1, path[0].y - y1);
  for (let i = 1; i < path.length; i++) {
    dist += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
  }
  return dist;
}

function incomingThreat(arena, me, horizon = 18) {
  let worst = null;
  for (const s of arena.shots) {
    let sx = s.x, sy = s.y, vx = s.vx, vy = s.vy, bounces = s.bounces;
    const maxT = Math.min(horizon, s.life);
    for (let t = 1; t <= maxT; t++) {
      for (let sub = 0; sub < 4; sub++) {
        let bounced = false;
        if (collides(arena, sx + vx / 4, sy, SHOT_RADIUS)) { vx *= -1; bounced = true; }
        else sx += vx / 4;
        if (collides(arena, sx, sy + vy / 4, SHOT_RADIUS)) { vy *= -1; bounced = true; }
        else sy += vy / 4;
        if (bounced && ++bounces > SHOT_MAX_BOUNCES) { t = maxT + 1; break; }
        if (bounces || s.owner !== arena.tanks.indexOf(me)) {
          const d = Math.hypot(me.x - sx, me.y - sy);
          if (d < 0.85) {
            if (!worst || t < worst.t) worst = { t, sx, sy, vx, vy, d };
          }
        }
      }
    }
  }
  return worst;
}

function steerAlong(arena, me, target, allowBack = true) {
  const desired = Math.atan2(target.y - me.y, target.x - me.x);
  let diff = normAngle(desired - me.angle);
  let move = 1;
  if (allowBack && Math.abs(diff) > 2.2) {
    diff = normAngle(desired + Math.PI - me.angle);
    move = -0.9;
  } else if (Math.abs(diff) > 1.25) {
    move = 0.25;
  } else {
    move = Math.max(0.45, Math.cos(diff));
  }
  return {
    move: Math.max(-1, Math.min(1, move)),
    turn: Math.max(-1, Math.min(1, diff / TURN_RATE))
  };
}

function pickSafeEscape(arena, me, threat) {
  const perp = Math.atan2(threat.vy, threat.vx) + Math.PI / 2;
  let best = null;
  for (const ang of [perp, perp + Math.PI, perp + 0.6, perp - 0.6, perp + Math.PI + 0.6, perp + Math.PI - 0.6]) {
    const tx = me.x + Math.cos(ang) * 0.65;
    const ty = me.y + Math.sin(ang) * 0.65;
    if (collides(arena, tx, ty, TANK_RADIUS + 0.04)) continue;
    const score = Math.abs(Math.sin(ang - Math.atan2(threat.vy, threat.vx))) * 2 +
      Math.hypot(tx - threat.sx, ty - threat.sy);
    if (!best || score > best.score) best = { x: tx, y: ty, score };
  }
  return best;
}

// Public sparring bots (use only arena observation and shared public geometry).
export function createPublicBot(role) {
  if (role === 'passive') {
    return () => () => ({ move: 0, turn: 0, fire: false });
  }
  if (role === 'chase') {
    return () => (state, side) => baseline(state, state.tanks.findIndex((t) => t.id === side), 'chase');
  }
  if (role === 'orbit') {
    return () => (state, side) => baseline(state, state.tanks.findIndex((t) => t.id === side), 'orbit');
  }
  return () => {
    let grid = null, cachedPath = [], lastGoalKey = '', lastPos = null, stuck = 0, escapeAngle = null, escapeTicks = 0;
    let patrolIndex = 0;
    return (state, side) => {
      if (!grid) grid = createNavGrid(state, 0.5);
      const myIdx = state.tanks.findIndex((t) => t.id === side);
      const me = state.tanks[myIdx];
      const enemies = state.tanks.filter((t, i) => i !== myIdx && t.hp > 0);
      if (!me.hp || !enemies.length) return {};

      if (lastPos && Math.hypot(me.x - lastPos.x, me.y - lastPos.y) < 0.01) stuck++;
      else stuck = Math.max(0, stuck - 1);
      lastPos = { x: me.x, y: me.y };

      // Check threat dodge first.
      const threat = incomingThreat(state, me, 20);
      let fire = false;

      // Pick nearest enemy by Euclidean or path for target selection.
      const ranked = enemies
        .map((e) => ({ enemy: e, dist: Math.hypot(e.x - me.x, e.y - me.y), los: hasLineOfSight(state, me.x, me.y, e.x, e.y, SHOT_RADIUS) }))
        .sort((a, b) => (a.los !== b.los ? (a.los ? -1 : 1) : a.dist - b.dist));
      const target = ranked[0];

      if (threat && (role === 'evader' || role === 'defender' || threat.t <= 10)) {
        const esc = pickSafeEscape(state, me, threat);
        if (esc) {
          const s = steerAlong(state, me, esc);
          const aim = Math.atan2(target.enemy.y - me.y, target.enemy.x - me.x);
          if (target.los && Math.abs(normAngle(aim - me.angle)) < 0.22 && me.cooldown === 0) fire = true;
          return { ...s, fire };
        }
      }

      if (stuck >= 14 && escapeTicks === 0) {
        escapeTicks = 10;
        escapeAngle = me.angle + Math.PI * 0.75;
        cachedPath = [];
      }
      if (escapeTicks > 0) {
        escapeTicks--;
        const diff = normAngle(escapeAngle - me.angle);
        return { move: Math.abs(diff) < 1.2 ? -0.75 : 0.35, turn: Math.max(-1, Math.min(1, diff / TURN_RATE)), fire: false };
      }

      const aim = Math.atan2(target.enemy.y - me.y, target.enemy.x - me.x);
      const aimDiff = normAngle(aim - me.angle);

      if (role === 'defender') {
        // Hold near center or starting lane intersection and punish LOS entries.
        const anchors = [
          { x: state.width * 0.5, y: state.height * 0.5 },
          { x: state.width * 0.27, y: state.height * 0.32 },
          { x: state.width * 0.73, y: state.height * 0.68 }
        ];
        const anchor = anchors[myIdx % anchors.length];
        const dAnchor = Math.hypot(anchor.x - me.x, anchor.y - me.y);
        if (target.los && target.dist < 14) {
          const turn = Math.max(-1, Math.min(1, aimDiff / TURN_RATE));
          fire = me.cooldown === 0 && Math.abs(aimDiff) < 0.16;
          return { move: target.dist < 3.5 ? -0.4 : 0, turn, fire };
        }
        if (dAnchor > 1.2) {
          const key = `def:${anchor.x.toFixed(1)},${anchor.y.toFixed(1)}`;
          if (!cachedPath.length || lastGoalKey !== key || state.tick % 20 === 0) {
            cachedPath = findPath(grid, me.x, me.y, anchor.x, anchor.y);
            lastGoalKey = key;
          }
          while (cachedPath.length > 1 && Math.hypot(cachedPath[0].x - me.x, cachedPath[0].y - me.y) < 0.55) cachedPath.shift();
          const wp = cachedPath[0] ?? anchor;
          return { ...steerAlong(state, me, wp), fire: false };
        }
        return { move: 0, turn: Math.sin(state.tick / 25) * 0.5, fire: false };
      }

      if (role === 'evader') {
        // Patrol corners far from the closest enemy and shoot only with clean LOS.
        const corners = [
          { x: 3.5, y: 3.5 },
          { x: state.width - 3.5, y: 3.5 },
          { x: state.width - 3.5, y: state.height - 3.5 },
          { x: 3.5, y: state.height - 3.5 }
        ];
        const goal = corners
          .slice()
          .sort((a, b) => Math.hypot(b.x - target.enemy.x, b.y - target.enemy.y) - Math.hypot(a.x - target.enemy.x, a.y - target.enemy.y))[patrolIndex % 2];
        if (Math.hypot(goal.x - me.x, goal.y - me.y) < 2.5) patrolIndex++;
        const key = `eva:${goal.x.toFixed(0)},${goal.y.toFixed(0)}`;
        if (!cachedPath.length || lastGoalKey !== key || state.tick % 25 === 0) {
          cachedPath = findPath(grid, me.x, me.y, goal.x, goal.y);
          lastGoalKey = key;
        }
        while (cachedPath.length > 1 && Math.hypot(cachedPath[0].x - me.x, cachedPath[0].y - me.y) < 0.6) cachedPath.shift();
        if (target.los && target.dist < 11 && Math.abs(aimDiff) < 0.25 && me.cooldown === 0) {
          return { move: 0.3, turn: Math.max(-1, Math.min(1, aimDiff / TURN_RATE)), fire: true };
        }
        const wp = cachedPath[0] ?? goal;
        return { ...steerAlong(state, me, wp), fire: false };
      }

      // Default: pathchaser — hunts aggressively through corridors.
      if (target.los && target.dist < 9) {
        const turn = Math.max(-1, Math.min(1, aimDiff / TURN_RATE));
        const move = target.dist > 3.2 ? (Math.abs(aimDiff) < 0.9 ? 0.85 : 0.2) : target.dist < 1.8 ? -0.4 : 0.2;
        fire = me.cooldown === 0 && Math.abs(aimDiff) < 0.18;
        return { move, turn, fire };
      }
      const key = `${target.enemy.id}:${Math.floor(target.enemy.x)},${Math.floor(target.enemy.y)}`;
      if (!cachedPath.length || lastGoalKey !== key || state.tick % 16 === 0) {
        cachedPath = findPath(grid, me.x, me.y, target.enemy.x, target.enemy.y);
        lastGoalKey = key;
      }
      while (cachedPath.length > 1 && Math.hypot(cachedPath[0].x - me.x, cachedPath[0].y - me.y) < 0.6) cachedPath.shift();
      const wp = cachedPath[0] ?? target.enemy;
      return { ...steerAlong(state, me, wp), fire: false };
    };
  };
}

export const SCENARIOS = Object.freeze({
  navigation: { description: 'Low-threat traversal across Megacity toward two passive opponents', opponents: ['passive', 'passive'] },
  chase: { description: 'Two pathfinding chasers pursuing across Megacity corridors', opponents: ['pathchaser', 'pathchaser'] },
  evade: { description: 'Two evasive roaming opponents across Megacity', opponents: ['evader', 'evader'] },
  defend: { description: 'Two defensive corridor holders with selective LOS fire', opponents: ['defender', 'defender'] },
  mixed: { description: 'One pathfinding chaser and one defensive holder', opponents: ['pathchaser', 'defender'] },
  baseline: { description: 'Public Chase + Orbit baselines (same as match.mjs train-ffa)', opponents: ['chase', 'orbit'] }
});

function attributeDamage(beforeShots, afterArena, hpDeltas) {
  const events = [];
  const tempHp = afterArena.tanks.map((t, i) => t.hp + (hpDeltas[i] || 0));
  for (const s of beforeShots) {
    let { x, y, vx, vy, bounces, life, owner } = s;
    if (--life <= 0) continue;
    for (let sub = 0; sub < 4; sub++) {
      let bounced = false;
      if (collides(afterArena, x + vx / 4, y, SHOT_RADIUS)) { vx *= -1; bounced = true; }
      else x += vx / 4;
      if (collides(afterArena, x, y + vy / 4, SHOT_RADIUS)) { vy *= -1; bounced = true; }
      else y += vy / 4;
      if (bounced && ++bounces > SHOT_MAX_BOUNCES) break;
      const hitIdx = afterArena.tanks.findIndex(
        (t, i) => tempHp[i] > 0 && (bounces || i !== owner) && Math.hypot(t.x - x, t.y - y) < HIT_RADIUS
      );
      if (hitIdx !== -1) {
        tempHp[hitIdx]--;
        events.push({ owner, victim: hitIdx, self: owner === hitIdx, bounces });
        break;
      }
    }
  }
  return events;
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

export async function runBenchmarkRound({ candidate, candidateSlot, opponents, scenarioName, seed = SEED, record = false }) {
  const arena = createFreeForAll(seed, 'megacity');
  const grid = createNavGrid(arena, 0.5);

  const oppRoles = [...opponents];
  const players = [];
  let oppCursor = 0;
    const roleCounts = new Map();
    for (let i = 0; i < 3; i++) {
      if (i === candidateSlot) {
        players.push({ name: candidate.name, factory: candidate.createFreeForAllBot });
      } else {
        const role = oppRoles[oppCursor++];
        const n = (roleCounts.get(role) ?? 0) + 1;
        roleCounts.set(role, n);
        const label = oppRoles.filter((r) => r === role).length > 1 ? `${role}-${n}` : role;
        players.push({ name: label, factory: createPublicBot(role) });
      }
    }
  const bots = await Promise.all(players.map((p) => p.factory()));
  const frames = [];
  if (record) {
    const { walls, ...frame } = arena;
    frames.push(structuredClone(frame));
  }

  const startEnemyPathDist = Math.min(
    ...arena.tanks
      .filter((_, i) => i !== candidateSlot)
      .map((e) => shortestPathDistance(grid, arena.tanks[candidateSlot].x, arena.tanks[candidateSlot].y, e.x, e.y))
  );

  const computeTimes = [];
  let distance = 0;
  let shotsTotal = 0, shotsDirect = 0, shotsRicochet = 0, shotsWall = 0;
  let damageDealt = 0, damageTaken = 0, selfDamage = 0;
  let firstLosTick = null, firstShotTick = null, firstHitTick = null, approachTick = null;
  let minPathDist = startEnemyPathDist;
  let blockedTicks = 0, idleTicks = 0, stuckTicks = 0, stuckEvents = 0, maxStuckStreak = 0, currentStuckStreak = 0;
  let activeTicks = 0;
  const stuckWindows = [];
  let stuckStartTick = null;

  const samplePathEvery = 15;
  while (!arena.result) {
    const prevTanks = arena.tanks.map((t) => ({ ...t }));
    const prevShots = arena.shots.map((s) => ({ ...s }));
    const preHp = arena.tanks.map((t) => t.hp);
    const preTick = arena.tick;

    // Check LOS for candidate before actions.
    const mePre = prevTanks[candidateSlot];
    const aliveEnemies = arena.tanks.filter((t, i) => i !== candidateSlot && t.hp > 0);
    if (mePre.hp > 0 && aliveEnemies.length) {
      activeTicks++;
      if (firstLosTick === null && aliveEnemies.some((e) => hasLineOfSight(arena, mePre.x, mePre.y, e.x, e.y, SHOT_RADIUS))) {
        firstLosTick = preTick;
      }
      if (preTick % samplePathEvery === 0) {
        const d = Math.min(...aliveEnemies.map((e) => shortestPathDistance(grid, mePre.x, mePre.y, e.x, e.y)));
        if (d < minPathDist) minPathDist = d;
        if (approachTick === null && d <= 3.0) approachTick = preTick;
      }
    }

    const actions = [];
    for (let i = 0; i < 3; i++) {
      if (!arena.tanks[i].hp) {
        actions.push(normalize({}));
        continue;
      }
      const obs = structuredClone(arena);
      const t0 = i === candidateSlot ? performance.now() : 0;
      const raw = await bots[i](obs, arena.tanks[i].id);
      if (i === candidateSlot) computeTimes.push(performance.now() - t0);
      actions.push(normalize(raw));
    }

    const candAction = actions[candidateSlot];
    const candFired = mePre.hp > 0 && candAction.fire && mePre.cooldown === 0;
    const shotClass = candFired ? classifyShot(arena, candidateSlot) : null;

    step(arena, actions);
    if (record) {
      const { walls, ...frame } = arena;
      frames.push(structuredClone(frame));
    }

    const mePost = arena.tanks[candidateSlot];
    if (mePre.hp > 0) {
      const moved = Math.hypot(mePost.x - mePre.x, mePost.y - mePre.y);
      distance += moved;

      const intendedMove = Math.abs(candAction.move);
      if (intendedMove < 0.15) {
        idleTicks++;
        if (currentStuckStreak >= 8) {
          stuckWindows.push({ start: stuckStartTick, end: preTick, duration: currentStuckStreak, x: Number(mePre.x.toFixed(2)), y: Number(mePre.y.toFixed(2)) });
        }
        currentStuckStreak = 0;
        stuckStartTick = null;
      } else {
        const expectedMove = intendedMove * TANK_SPEED;
        if (moved < Math.min(0.008, expectedMove * 0.35)) {
          blockedTicks++;
          if (currentStuckStreak === 0) stuckStartTick = preTick;
          currentStuckStreak++;
          if (currentStuckStreak === 8) {
            stuckEvents++;
            stuckTicks += 8;
          } else if (currentStuckStreak > 8) {
            stuckTicks++;
          }
          if (currentStuckStreak > maxStuckStreak) maxStuckStreak = currentStuckStreak;
        } else {
          if (currentStuckStreak >= 8) {
            stuckWindows.push({ start: stuckStartTick, end: preTick, duration: currentStuckStreak, x: Number(mePre.x.toFixed(2)), y: Number(mePre.y.toFixed(2)) });
          }
          currentStuckStreak = 0;
          stuckStartTick = null;
        }
      }

      if (candFired) {
        shotsTotal++;
        if (firstShotTick === null) firstShotTick = preTick;
        if (shotClass === 'direct') shotsDirect++;
        else if (shotClass === 'ricochet') shotsRicochet++;
        else shotsWall++;
      }
    }

    const hpDeltas = arena.tanks.map((t, i) => preHp[i] - t.hp);
    if (hpDeltas.some((d) => d > 0)) {
      const hits = attributeDamage(prevShots, arena, hpDeltas);
      for (const h of hits) {
        if (h.owner === candidateSlot && !h.self) {
          damageDealt++;
          if (firstHitTick === null) firstHitTick = arena.tick;
        }
        if (h.victim === candidateSlot) {
          damageTaken++;
          if (h.self) selfDamage++;
        }
      }
      // Fallback if attribution missed an edge case.
      const unattributedTaken = hpDeltas[candidateSlot] - hits.filter((h) => h.victim === candidateSlot).length;
      if (unattributedTaken > 0) damageTaken += unattributedTaken;
    }

    // Track enemy path proximity after elimination too.
    if (mePost.hp > 0 && aliveEnemies.length && arena.tanks.filter((t, i) => i !== candidateSlot && t.hp > 0).length === 0) {
      minPathDist = 0;
      if (approachTick === null) approachTick = arena.tick;
    }
  }

  if (currentStuckStreak >= 8) {
    stuckWindows.push({ start: stuckStartTick, end: arena.tick, duration: currentStuckStreak, x: Number(arena.tanks[candidateSlot].x.toFixed(2)), y: Number(arena.tanks[candidateSlot].y.toFixed(2)) });
  }

  const maxHp = Math.max(...arena.tanks.map((t) => t.hp));
  const candHp = arena.tanks[candidateSlot].hp;
  const leaders = arena.tanks.filter((t) => t.hp === maxHp).length;
  const points = candHp === maxHp ? 1 / leaders : 0;
  const outcome = candHp === maxHp ? (leaders === 1 ? 'win' : 'tie') : 'loss';

  const avgMs = computeTimes.length ? computeTimes.reduce((a, b) => a + b, 0) / computeTimes.length : 0;
  const p95Ms = percentile(computeTimes, 95);
  const maxMs = computeTimes.length ? Math.max(...computeTimes) : 0;

  return {
    scenario: scenarioName,
    seed,
    slot: candidateSlot,
    slotId: arena.tanks[candidateSlot].id,
    players: players.map((p) => p.name),
    outcome,
    points: Number(points.toFixed(4)),
    ticks: arena.tick,
    hp: arena.tanks.map((t) => t.hp),
    candidateHp: candHp,
    damageDealt,
    damageTaken,
    selfDamage,
    shotsTotal,
    shotsDirect,
    shotsRicochet,
    shotsWall,
    firstLosTick,
    firstShotTick,
    firstHitTick,
    approachTick,
    startEnemyPathDist: Number(startEnemyPathDist.toFixed(2)),
    minPathDist: Number(minPathDist.toFixed(2)),
    distance: Number(distance.toFixed(2)),
    activeTicks,
    idleTicks,
    blockedTicks,
    stuckTicks,
    stuckEvents,
    maxStuckStreak,
    stuckWindows: stuckWindows.slice(0, 10),
    computeAvgMs: Number(avgMs.toFixed(3)),
    computeP95Ms: Number(p95Ms.toFixed(3)),
    computeMaxMs: Number(maxMs.toFixed(3)),
    ...(record
      ? {
          replayRound: {
            map: 'megacity',
            mapName: 'Megacity',
            width: arena.width,
            height: arena.height,
            tickLimit: arena.tickLimit ?? TICK_LIMIT,
            players: players.map((p) => p.name),
            winner: arena.result === 'draw' ? 'draw' : players[arena.tanks.findIndex((t) => t.id === arena.result)].name,
            hp: arena.tanks.map((t) => t.hp),
            ticks: arena.tick,
            walls: arena.walls,
            frames
          }
        }
      : {})
  };
}

function summarizeResults(results) {
  const n = results.length || 1;
  const sum = (fn) => results.reduce((acc, r) => acc + fn(r), 0);
  const avgOrNull = (fn) => {
    const vals = results.map(fn).filter((v) => v !== null && Number.isFinite(v));
    return vals.length ? Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1)) : null;
  };
  return {
    rounds: results.length,
    points: Number(sum((r) => r.points).toFixed(3)),
    maxPoints: results.length,
    wins: results.filter((r) => r.outcome === 'win').length,
    ties: results.filter((r) => r.outcome === 'tie').length,
    losses: results.filter((r) => r.outcome === 'loss').length,
    avgHp: Number((sum((r) => r.candidateHp) / n).toFixed(2)),
    damageDealt: sum((r) => r.damageDealt),
    damageTaken: sum((r) => r.damageTaken),
    selfDamage: sum((r) => r.selfDamage),
    shotsTotal: sum((r) => r.shotsTotal),
    shotsDirect: sum((r) => r.shotsDirect),
    shotsRicochet: sum((r) => r.shotsRicochet),
    shotsWall: sum((r) => r.shotsWall),
    avgDistance: Number((sum((r) => r.distance) / n).toFixed(2)),
    avgFirstLosTick: avgOrNull((r) => r.firstLosTick),
    avgFirstShotTick: avgOrNull((r) => r.firstShotTick),
    avgFirstHitTick: avgOrNull((r) => r.firstHitTick),
    avgApproachTick: avgOrNull((r) => r.approachTick),
    avgMinPathDist: Number((sum((r) => r.minPathDist) / n).toFixed(2)),
    stuckEvents: sum((r) => r.stuckEvents),
    stuckTicks: sum((r) => r.stuckTicks),
    maxStuckStreak: Math.max(0, ...results.map((r) => r.maxStuckStreak)),
    blockedTicks: sum((r) => r.blockedTicks),
    computeAvgMs: Number((sum((r) => r.computeAvgMs) / n).toFixed(3)),
    computeP95Ms: Number(Math.max(0, ...results.map((r) => r.computeP95Ms)).toFixed(3)),
    computeMaxMs: Number(Math.max(0, ...results.map((r) => r.computeMaxMs)).toFixed(3))
  };
}

function fmt(val, fallback = '—') {
  return val === null || val === undefined ? fallback : String(val);
}

function printReport(report) {
  console.log(`\n=== Megacity Benchmark: ${report.name} (${report.path}) · Seed ${report.seed} ===`);
  for (const r of report.rounds) {
    console.log(
      `  [${r.scenario.padEnd(10)} slot ${r.slot} ${r.slotId.padEnd(6)}] ` +
      `${r.outcome.toUpperCase().padEnd(4)} pts=${r.points.toFixed(2)} hp=${r.candidateHp} (${r.hp.join('-')}) ` +
      `t=${String(r.ticks).padStart(4)} dmg=+${r.damageDealt}/-${r.damageTaken}${r.selfDamage ? `(self:${r.selfDamage})` : ''} ` +
      `shots=${r.shotsTotal}(d:${r.shotsDirect},r:${r.shotsRicochet},w:${r.shotsWall}) ` +
      `los=${fmt(r.firstLosTick)} hit=${fmt(r.firstHitTick)} app=${fmt(r.approachTick)} minP=${r.minPathDist} ` +
      `dist=${r.distance} stuck=${r.stuckEvents}/${r.stuckTicks}t(max:${r.maxStuckStreak}) blk=${r.blockedTicks} ` +
      `ms=${r.computeAvgMs}/${r.computeP95Ms}/${r.computeMaxMs}`
    );
  }
  const s = report.summary;
  console.log(
    `Summary: pts=${s.points}/${s.maxPoints} (W${s.wins}/T${s.ties}/L${s.losses}) avgHP=${s.avgHp} ` +
    `dmg=+${s.damageDealt}/-${s.damageTaken}(self:${s.selfDamage}) ` +
    `shots=${s.shotsTotal}(d:${s.shotsDirect},r:${s.shotsRicochet},w:${s.shotsWall}) ` +
    `avgDist=${s.avgDistance} avgLOS=${fmt(s.avgFirstLosTick)} avgHit=${fmt(s.avgFirstHitTick)} avgApp=${fmt(s.avgApproachTick)} avgMinP=${s.avgMinPathDist} ` +
    `stuck=${s.stuckEvents}/${s.stuckTicks}t(max:${s.maxStuckStreak}) blk=${s.blockedTicks} ` +
    `ms(avg/p95/max)=${s.computeAvgMs}/${s.computeP95Ms}/${s.computeMaxMs}`
  );
}

function parseArgs(argv) {
  const opts = {
    botPath: null,
    name: null,
    scenario: 'all',
    seed: SEED,
    slots: [0, 1, 2],
    jsonOut: null,
    traceOut: null,
    replayDir: null,
    compare: null
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!opts.botPath && !arg.startsWith('--')) opts.botPath = arg;
    else if (arg === '--name') opts.name = argv[++i];
    else if (arg === '--scenario') opts.scenario = argv[++i];
    else if (arg === '--seed') opts.seed = Number(argv[++i]);
    else if (arg === '--slots') {
      const val = argv[++i];
      opts.slots = val === 'all' ? [0, 1, 2] : val.split(',').map((s) => Number(s.trim()));
    } else if (arg === '--json') opts.jsonOut = argv[++i];
    else if (arg === '--trace') opts.traceOut = argv[++i];
    else if (arg === '--replay') opts.replayDir = argv[++i];
    else if (arg === '--compare') opts.compare = argv[++i];
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

async function loadCandidate(botPath, label) {
  const file = resolve(botPath);
  await access(file);
  const mod = await import(pathToFileURL(file).href);
  if (typeof mod.createFreeForAllBot === 'function') {
    return { name: label, mode: 'native-ffa', createFreeForAllBot: mod.createFreeForAllBot };
  }
  if (typeof mod.createBot === 'function') {
    const { adaptDuelBot } = await import('./match.mjs');
    return { name: label, mode: 'adapted-duel', createFreeForAllBot: adaptDuelBot(mod.createBot) };
  }
  throw new Error(`${botPath} must export createFreeForAllBot() or createBot()`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.botPath) {
    console.log('Usage: node benchmark-megacity.mjs <bot.mjs> [--name label] [--scenario all|navigation|chase|evade|defend|mixed|baseline] [--seed 101] [--slots all|0,1,2] [--json out.json] [--trace out.json] [--replay dir] [--compare base.json]');
    process.exitCode = 1;
    return;
  }
  const scenarios = opts.scenario === 'all' ? Object.keys(SCENARIOS) : opts.scenario.split(',').map((s) => s.trim());
  for (const name of scenarios) {
    if (!SCENARIOS[name]) throw new Error(`Unknown scenario: ${name}`);
  }
  const candidate = await loadCandidate(opts.botPath, opts.name ?? opts.botPath);
  const results = [];
  const replayRounds = [];
  const traces = [];
  const startWall = performance.now();

  for (const scenarioName of scenarios) {
    const cfg = SCENARIOS[scenarioName];
    for (const slot of opts.slots) {
      const result = await runBenchmarkRound({
        candidate,
        candidateSlot: slot,
        opponents: cfg.opponents,
        scenarioName,
        seed: opts.seed,
        record: Boolean(opts.replayDir)
      });
      if (result.replayRound) {
        replayRounds.push({ scenario: result.scenario, round: result.replayRound });
        delete result.replayRound;
      }
      if (result.outcome === 'loss' || result.stuckEvents > 0 || result.damageDealt === 0) {
        traces.push({
          scenario: result.scenario,
          slot: result.slot,
          outcome: result.outcome,
          hp: result.hp,
          stuckWindows: result.stuckWindows,
          shotsWall: result.shotsWall,
          shotsTotal: result.shotsTotal,
          firstLosTick: result.firstLosTick,
          minPathDist: result.minPathDist
        });
      }
      results.push(result);
    }
  }

  const report = {
    name: candidate.name,
    path: opts.botPath,
    mode: candidate.mode,
    seed: opts.seed,
    elapsedMs: Number((performance.now() - startWall).toFixed(1)),
    scenarios,
    rounds: results,
    summary: summarizeResults(results)
  };
  printReport(report);

  if (opts.compare) {
    const base = JSON.parse(await readFile(opts.compare, 'utf8'));
    const a = base.summary, b = report.summary;
    console.log(`\nDelta vs ${base.name}: pts ${a.points} -> ${b.points} (${(b.points - a.points >= 0 ? '+' : '')}${(b.points - a.points).toFixed(3)}) | dmgDealt ${a.damageDealt} -> ${b.damageDealt} | avgHP ${a.avgHp} -> ${b.avgHp} | stuck ${a.stuckTicks}t -> ${b.stuckTicks}t | dist ${a.avgDistance} -> ${b.avgDistance} | avgLOS ${fmt(a.avgFirstLosTick)} -> ${fmt(b.avgFirstLosTick)}`);
  }

  if (opts.jsonOut) {
    await mkdir(dirname(resolve(opts.jsonOut)), { recursive: true });
    await writeFile(opts.jsonOut, JSON.stringify(report, null, 2));
    console.log(`JSON report saved to ${opts.jsonOut}`);
  }
  if (opts.traceOut) {
    await mkdir(dirname(resolve(opts.traceOut)), { recursive: true });
    await writeFile(opts.traceOut, JSON.stringify({ name: report.name, seed: report.seed, traces }, null, 2));
    console.log(`Trace report saved to ${opts.traceOut}`);
  }
  if (opts.replayDir && replayRounds.length) {
    await mkdir(opts.replayDir, { recursive: true });
    const css = await readFile(new URL('./spectator.css', import.meta.url), 'utf8');
    const byScenario = new Map();
    for (const item of replayRounds) {
      if (!byScenario.has(item.scenario)) byScenario.set(item.scenario, []);
      byScenario.get(item.scenario).push(item.round);
    }
    const slug = candidate.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    for (const [scenarioName, rounds] of byScenario) {
      const names = [...rounds[0].players];
      const data = {
        names,
        rounds,
        points: names.map((name) => {
          let total = 0;
          for (const r of rounds) {
            const maxHp = Math.max(...r.hp);
            const leaders = r.hp.filter((h) => h === maxHp).length;
            if (r.hp[r.players.indexOf(name)] === maxHp) total += 1 / leaders;
          }
          return Number(total.toFixed(3));
        }),
        health: names.map((name) => rounds.reduce((a, r) => a + r.hp[r.players.indexOf(name)], 0)),
        winner: candidate.name,
        seed: opts.seed,
        rate: RATE
      };
      const outFile = resolve(opts.replayDir, `${slug}-${scenarioName}-replay.html`);
      await writeFile(outFile, replayHTML(data, css));
      console.log(`Benchmark replay saved to ${outFile}`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
