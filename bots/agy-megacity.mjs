// AGY V2 — Native 3-tank Free-for-All controller for Megacity.
// Uses only public per-tick observations passed to decide(state, side).
// Zero external imports; self-contained maze navigation, ballistics, dodging, and anti-stuck.

const R = 0.24;
const TURN = 0.18;
const MOVE_SPEED = 0.098;
const SHOT_SPEED = 0.26;
const SHOT_PAD = 0.036;
const HIT_R = R + SHOT_PAD; // 0.276
const SHOT_LIFE = 135;
const MAX_BOUNCES = 4;
const TAU = 2 * Math.PI;
const FIRE_COOLDOWN = 14;

const clamp = (v, lo = -1, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
const wrapAngle = (a) => {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
};
const normAngle = (a) => {
  a %= TAU;
  return a < 0 ? a + TAU : a;
};
const distSq = (ax, ay, bx, by) => {
  const dx = ax - bx, dy = ay - by;
  return dx * dx + dy * dy;
};

function buildMapCache(state) {
  const w = state.width;
  const h = state.height;
  const walls = state.walls;
  const nw = walls.length;
  const wx0 = new Float64Array(nw);
  const wy0 = new Float64Array(nw);
  const wx1 = new Float64Array(nw);
  const wy1 = new Float64Array(nw);
  for (let i = 0; i < nw; i++) {
    wx0[i] = walls[i].x;
    wy0[i] = walls[i].y;
    wx1[i] = walls[i].x + walls[i].w;
    wy1[i] = walls[i].y + walls[i].h;
  }

  const collides = (x, y, pad = R) => {
    if (x < pad || x > w - pad || y < pad || y > h - pad) return true;
    for (let i = 0; i < nw; i++) {
      if (x > wx0[i] - pad && x < wx1[i] + pad && y > wy0[i] - pad && y < wy1[i] + pad) return true;
    }
    return false;
  };

  const wallClearance = (x, y) => {
    let d = Math.min(x - R, w - R - x, y - R, h - R - y);
    for (let i = 0; i < nw; i++) {
      const dx = Math.max(wx0[i] - R - x, 0, x - (wx1[i] + R));
      const dy = Math.max(wy0[i] - R - y, 0, y - (wy1[i] + R));
      const dist = dx === 0 && dy === 0
        ? -Math.min(x - (wx0[i] - R), (wx1[i] + R) - x, y - (wy0[i] - R), (wy1[i] + R) - y)
        : Math.hypot(dx, dy);
      if (dist < d) d = dist;
    }
    return d;
  };

  // Fast slab intersection for segment vs padded wall AABB.
  const segmentClear = (x1, y1, x2, y2, pad = SHOT_PAD) => {
    if (x1 <= pad || x1 >= w - pad || y1 <= pad || y1 >= h - pad) return false;
    if (x2 <= pad || x2 >= w - pad || y2 <= pad || y2 >= h - pad) return false;
    const dx = x2 - x1, dy = y2 - y1;
    const invX = Math.abs(dx) < 1e-12 ? 0 : 1 / dx;
    const invY = Math.abs(dy) < 1e-12 ? 0 : 1 / dy;
    for (let i = 0; i < nw; i++) {
      const minX = wx0[i] - pad, maxX = wx1[i] + pad;
      const minY = wy0[i] - pad, maxY = wy1[i] + pad;
      let t0 = 0, t1 = 1;
      if (invX === 0) {
        if (x1 <= minX || x1 >= maxX) continue;
      } else {
        let a = (minX - x1) * invX, b = (maxX - x1) * invX;
        if (a > b) { const tmp = a; a = b; b = tmp; }
        if (a > t0) t0 = a;
        if (b < t1) t1 = b;
        if (t0 > t1) continue;
      }
      if (invY === 0) {
        if (y1 <= minY || y1 >= maxY) continue;
      } else {
        let a = (minY - y1) * invY, b = (maxY - y1) * invY;
        if (a > b) { const tmp = a; a = b; b = tmp; }
        if (a > t0) t0 = a;
        if (b < t1) t1 = b;
        if (t0 > t1) continue;
      }
      return false;
    }
    return true;
  };

  // Sweep a tank along a straight line checking exact clearance.
  const canWalkStraight = (x1, y1, x2, y2, pad = R + 0.03) => segmentClear(x1, y1, x2, y2, pad);

  // Navigation grid scaled to stay small & fast on Megacity (34x24 -> 68x48 = 3264 cells).
  const cellSize = w * h > 500 ? 0.5 : 0.35;
  const cols = Math.ceil(w / cellSize);
  const rows = Math.ceil(h / cellSize);
  const n = cols * rows;
  const walkPad = R + 0.04;
  const walkable = new Uint8Array(n);
  const clearance = new Float32Array(n);
  const penalty = new Float32Array(n);

  for (let r = 0; r < rows; r++) {
    const cy = (r + 0.5) * cellSize;
    for (let c = 0; c < cols; c++) {
      const cx = (c + 0.5) * cellSize;
      const idx = r * cols + c;
      if (!collides(cx, cy, walkPad)) {
        walkable[idx] = 1;
        const clr = Math.max(0, wallClearance(cx, cy));
        clearance[idx] = clr;
        // Mildly prefer corridor centers to reduce corner scraping & preserve dodge space.
        penalty[idx] = clr < 0.25 ? (0.25 - clr) * 2.2 : 0;
      }
    }
  }

  // Fallback for very tight maps where cellSize misses a narrow opening.
  const passableNeighbors = (idx) => {
    const r = Math.floor(idx / cols), c = idx % cols;
    const out = [];
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dc, dr] of dirs) {
      const nc = c + dc, nr = r + dr;
      if (nc >= 0 && nc < cols && nr >= 0 && nr < rows) {
        const ni = nr * cols + nc;
        if (walkable[ni]) out.push(ni);
      }
    }
    return out;
  };

  const toCell = (x, y) => {
    const c = Math.max(0, Math.min(cols - 1, Math.floor(x / cellSize)));
    const r = Math.max(0, Math.min(rows - 1, Math.floor(y / cellSize)));
    const idx = r * cols + c;
    if (walkable[idx]) return idx;
    let best = -1, bestD = Infinity;
    for (let dr = -3; dr <= 3; dr++) {
      const nr = r + dr;
      if (nr < 0 || nr >= rows) continue;
      for (let dc = -3; dc <= 3; dc++) {
        const nc = c + dc;
        if (nc < 0 || nc >= cols) continue;
        const ni = nr * cols + nc;
        if (!walkable[ni]) continue;
        const d = distSq((nc + 0.5) * cellSize, (nr + 0.5) * cellSize, x, y);
        if (d < bestD) { bestD = d; best = ni; }
      }
    }
    return best;
  };

  const cellX = (idx) => ((idx % cols) + 0.5) * cellSize;
  const cellY = (idx) => (Math.floor(idx / cols) + 0.5) * cellSize;

  // Build list of reflective wall/boundary segments for analytic 1-bounce bank shots.
  const bouncePlanes = [
    { axis: 'y', pos: SHOT_PAD, min: 0, max: w },
    { axis: 'y', pos: h - SHOT_PAD, min: 0, max: w },
    { axis: 'x', pos: SHOT_PAD, min: 0, max: h },
    { axis: 'x', pos: w - SHOT_PAD, min: 0, max: h }
  ];
  for (let i = 0; i < nw; i++) {
    bouncePlanes.push(
      { axis: 'y', pos: wy0[i] - SHOT_PAD, min: wx0[i] - SHOT_PAD, max: wx1[i] + SHOT_PAD },
      { axis: 'y', pos: wy1[i] + SHOT_PAD, min: wx0[i] - SHOT_PAD, max: wx1[i] + SHOT_PAD },
      { axis: 'x', pos: wx0[i] - SHOT_PAD, min: wy0[i] - SHOT_PAD, max: wy1[i] + SHOT_PAD },
      { axis: 'x', pos: wx1[i] + SHOT_PAD, min: wy0[i] - SHOT_PAD, max: wy1[i] + SHOT_PAD }
    );
  }

  // Reusable Dijkstra/BFS buffers per map cache (zero GC pressure per tick).
  const distBuf = new Float32Array(n);
  const nextBuf = new Int32Array(n);
  const visitedBuf = new Uint8Array(n);
  const heapIdx = new Int32Array(n * 4);
  const heapKey = new Float32Array(n * 4);

  // Computes weighted Dijkstra distance field outward from a single cell (or array of cells).
  const computeField = (goalIdx, blacklist = null, outDist = null) => {
    const dist = outDist ?? new Float32Array(n);
    dist.fill(1e9);
    if (goalIdx < 0) return dist;
    let hLen = 0;
    const push = (idx, f) => {
      if (hLen >= heapIdx.length) return;
      let i = hLen++;
      heapIdx[i] = idx;
      heapKey[i] = f;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapKey[p] <= heapKey[i]) break;
        const ti = heapIdx[p], tk = heapKey[p];
        heapIdx[p] = heapIdx[i]; heapKey[p] = heapKey[i];
        heapIdx[i] = ti; heapKey[i] = tk;
        i = p;
      }
    };
    const pop = () => {
      const idx = heapIdx[0];
      const key = heapKey[0];
      const last = --hLen;
      if (last > 0) {
        heapIdx[0] = heapIdx[last];
        heapKey[0] = heapKey[last];
        let i = 0;
        while (true) {
          const l = (i << 1) + 1, r = l + 1;
          let s = i;
          if (l < hLen && heapKey[l] < heapKey[s]) s = l;
          if (r < hLen && heapKey[r] < heapKey[s]) s = r;
          if (s === i) break;
          const ti = heapIdx[s], tk = heapKey[s];
          heapIdx[s] = heapIdx[i]; heapKey[s] = heapKey[i];
          heapIdx[i] = ti; heapKey[i] = tk;
          i = s;
        }
      }
      return [idx, key];
    };

    dist[goalIdx] = 0;
    push(goalIdx, 0);
    const SQRT2 = Math.SQRT2;
    while (hLen > 0) {
      const [cur, d] = pop();
      if (d > dist[cur]) continue;
      const r = Math.floor(cur / cols), c = cur % cols;
      // 4 cardinal neighbors
      if (c > 0) {
        const ni = cur - 1;
        if (walkable[ni]) {
          const nd = d + cellSize + penalty[ni] + (blacklist ? blacklist[ni] : 0);
          if (nd < dist[ni]) { dist[ni] = nd; push(ni, nd); }
        }
      }
      if (c + 1 < cols) {
        const ni = cur + 1;
        if (walkable[ni]) {
          const nd = d + cellSize + penalty[ni] + (blacklist ? blacklist[ni] : 0);
          if (nd < dist[ni]) { dist[ni] = nd; push(ni, nd); }
        }
      }
      if (r > 0) {
        const ni = cur - cols;
        if (walkable[ni]) {
          const nd = d + cellSize + penalty[ni] + (blacklist ? blacklist[ni] : 0);
          if (nd < dist[ni]) { dist[ni] = nd; push(ni, nd); }
        }
      }
      if (r + 1 < rows) {
        const ni = cur + cols;
        if (walkable[ni]) {
          const nd = d + cellSize + penalty[ni] + (blacklist ? blacklist[ni] : 0);
          if (nd < dist[ni]) { dist[ni] = nd; push(ni, nd); }
        }
      }
      // 4 diagonal neighbors (strict corner-cut guard: both adjacent cardinal cells must be walkable)
      const diagCost = cellSize * SQRT2;
      if (c > 0 && r > 0 && walkable[cur - 1] && walkable[cur - cols]) {
        const ni = cur - cols - 1;
        if (walkable[ni]) {
          const nd = d + diagCost + penalty[ni] + (blacklist ? blacklist[ni] : 0);
          if (nd < dist[ni]) { dist[ni] = nd; push(ni, nd); }
        }
      }
      if (c + 1 < cols && r > 0 && walkable[cur + 1] && walkable[cur - cols]) {
        const ni = cur - cols + 1;
        if (walkable[ni]) {
          const nd = d + diagCost + penalty[ni] + (blacklist ? blacklist[ni] : 0);
          if (nd < dist[ni]) { dist[ni] = nd; push(ni, nd); }
        }
      }
      if (c > 0 && r + 1 < rows && walkable[cur - 1] && walkable[cur + cols]) {
        const ni = cur + cols - 1;
        if (walkable[ni]) {
          const nd = d + diagCost + penalty[ni] + (blacklist ? blacklist[ni] : 0);
          if (nd < dist[ni]) { dist[ni] = nd; push(ni, nd); }
        }
      }
      if (c + 1 < cols && r + 1 < rows && walkable[cur + 1] && walkable[cur + cols]) {
        const ni = cur + cols + 1;
        if (walkable[ni]) {
          const nd = d + diagCost + penalty[ni] + (blacklist ? blacklist[ni] : 0);
          if (nd < dist[ni]) { dist[ni] = nd; push(ni, nd); }
        }
      }
    }
    return dist;
  };

  // Extract a string-pulled path from startX,startY down a computed distance field.
  const extractWaypoint = (startX, startY, field, goalX, goalY) => {
    const start = toCell(startX, startY);
    if (start < 0 || field[start] >= 1e8) return null;
    const pts = [];
    let cur = start;
    for (let step = 0; step < 160; step++) {
      if (field[cur] <= cellSize * 0.6) break;
      const r = Math.floor(cur / cols), c = cur % cols;
      let best = cur, bestVal = field[cur];
      for (let dr = -1; dr <= 1; dr++) {
        const nr = r + dr;
        if (nr < 0 || nr >= rows) continue;
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue;
          const nc = c + dc;
          if (nc < 0 || nc >= cols) continue;
          if (dr !== 0 && dc !== 0 && (!walkable[r * cols + nc] || !walkable[nr * cols + c])) continue;
          const ni = nr * cols + nc;
          if (!walkable[ni]) continue;
          if (field[ni] < bestVal) { bestVal = field[ni]; best = ni; }
        }
      }
      if (best === cur) break;
      cur = best;
      pts.push({ x: cellX(cur), y: cellY(cur) });
    }
    if (goalX !== undefined && goalY !== undefined && canWalkStraight(startX, startY, goalX, goalY, R + 0.04)) {
      return { x: goalX, y: goalY };
    }
    // String-pull: pick the furthest visible waypoint along the extracted path.
    const lookLimit = Math.min(pts.length, 16);
    let chosen = pts[0] ?? (goalX !== undefined ? { x: goalX, y: goalY } : null);
    for (let i = lookLimit - 1; i >= 0; i--) {
      if (canWalkStraight(startX, startY, pts[i].x, pts[i].y, R + 0.05)) {
        chosen = pts[i];
        break;
      }
    }
    return chosen;
  };

  // Precompute simple stepTank matching exact axis-separated collision in arena.mjs.
  const stepTank = (x, y, angle, move, turn) => {
    const na = normAngle(angle + turn * TURN);
    const dx = Math.cos(na) * move * MOVE_SPEED;
    const dy = Math.sin(na) * move * MOVE_SPEED;
    let nx = x, ny = y;
    if (!collides(nx + dx, ny, R)) nx += dx;
    if (!collides(nx, ny + dy, R)) ny += dy;
    return [nx, ny, na];
  };

  // Exact projectile forward simulation (4 substeps/tick).
  const simShot = (x0, y0, vx0, vy0, owner, bounces0, life0, maxTicks) => {
    const xs = new Float32Array(maxTicks * 4);
    const ys = new Float32Array(maxTicks * 4);
    const bs = new Uint8Array(maxTicks * 4);
    let x = x0, y = y0, vx = vx0, vy = vy0, b = bounces0, life = life0;
    let ticks = 0;
    for (let t = 0; t < maxTicks; t++) {
      if (--life <= 0) break;
      const base = t * 4;
      let dead = false;
      for (let sub = 0; sub < 4; sub++) {
        let bounced = false;
        if (collides(x + vx * 0.25, y, SHOT_PAD)) { vx = -vx; bounced = true; }
        else x += vx * 0.25;
        if (collides(x, y + vy * 0.25, SHOT_PAD)) { vy = -vy; bounced = true; }
        else y += vy * 0.25;
        if (bounced && ++b > MAX_BOUNCES) {
          for (let k = sub; k < 4; k++) bs[base + k] = 99;
          dead = true;
          break;
        }
        xs[base + sub] = x;
        ys[base + sub] = y;
        bs[base + sub] = b;
      }
      ticks = t + 1;
      if (dead) break;
    }
    return { xs, ys, bs, ticks, owner };
  };

  return {
    w, h, nw, wx0, wy0, wx1, wy1,
    collides, wallClearance, segmentClear, canWalkStraight,
    cellSize, cols, rows, n, walkable, clearance, penalty, passableNeighbors,
    toCell, cellX, cellY, bouncePlanes,
    distBuf, nextBuf, visitedBuf,
    computeField, extractWaypoint, stepTank, simShot
  };
}

export function createFreeForAllBot() {
  let cache = null;
  let lastSeed = null;
  let lastMap = null;
  let lastWallsLen = -1;

  // Per-enemy tracking
  const enemyTrack = new Map(); // id -> { x, y, vx, vy, angle, angVel, tick }
  const fieldCache = new Map(); // id -> { cell, field, tick }
  let activeTargetId = null;

  // Anti-stuck state
  const posHistory = [];
  let contactStall = 0;
  let escapeTicks = 0;
  let escapeAngle = 0;
  let escapeMove = 1;
  let replanCount = 0;
  let lastCmdMove = 0;
  let lastPos = null;
  let tempBlacklist = null;
  let blacklistExpireTick = -1;
  let dodgeHoldTicks = 0;
  let intentHoldTicks = 0;

  // Own-shot safety helper: returns true if firing `angle` risks self-hit soon.
  function evaluateCandidateShot(state, myIdx, me, angle, enemies, primaryId) {
    let x = me.x, y = me.y;
    let vx = Math.cos(angle) * SHOT_SPEED;
    let vy = Math.sin(angle) * SHOT_SPEED;
    let b = 0;
    const maxTicks = 82;
    const selfDangerNearR2 = (HIT_R + 0.18) * (HIT_R + 0.18);
    const selfDangerFarR2 = (HIT_R + 0.12) * (HIT_R + 0.12);
    const enemyHitR = HIT_R + 0.04;
    const enemyHitR2 = enemyHitR * enemyHitR;
    const closeEnemyHitR2 = (HIT_R - 0.01) * (HIT_R - 0.01);

    // Precompute predicted enemy positions at each tick (capped by wall collisions).
    const preds = enemies.map((e) => {
      const tr = enemyTrack.get(e.id);
      const evx = tr ? tr.vx : 0;
      const evy = tr ? tr.vy : 0;
      return { id: e.id, x: e.x, y: e.y, vx: evx, vy: evy, hp: e.hp, isPrimary: e.id === primaryId };
    });

    for (let t = 1; t <= maxTicks; t++) {
      // Advance predicted enemies conservatively.
      for (let ei = 0; ei < preds.length; ei++) {
        const p = preds[ei];
        // Dampen velocity slightly at longer lead times (enemies turn/dodge).
        const damp = t <= 16 ? 0.92 : t <= 34 ? 0.65 : 0.3;
        const nx = p.x + p.vx * damp;
        const ny = p.y + p.vy * damp;
        if (!cache.collides(nx, p.y, R)) p.x = nx;
        if (!cache.collides(p.x, ny, R)) p.y = ny;
      }

      for (let sub = 0; sub < 4; sub++) {
        let bounced = false;
        if (cache.collides(x + vx * 0.25, y, SHOT_PAD)) { vx = -vx; bounced = true; }
        else x += vx * 0.25;
        if (cache.collides(x, y + vy * 0.25, SHOT_PAD)) { vy = -vy; bounced = true; }
        else y += vy * 0.25;
        if (bounced && ++b > MAX_BOUNCES) return null;

        // Avoid self-hits after bounce (check wider window to account for movement).
        if (b > 0) {
          const sd2 = t <= 42 ? selfDangerNearR2 : t <= 72 ? selfDangerFarR2 : 0;
          if (sd2 > 0 && distSq(x, y, me.x, me.y) < sd2) {
            return null;
          }
        }
        // Check enemy hits.
        for (let ei = 0; ei < preds.length; ei++) {
          const p = preds[ei];
          const d2 = distSq(x, y, p.x, p.y);
          // Require tighter accuracy for longer shots & bank shots.
          const threshold = b === 0 ? (t <= 22 ? enemyHitR2 : closeEnemyHitR2) : (t <= 48 ? closeEnemyHitR2 : 0);
          if (threshold > 0 && d2 <= threshold) {
            // Confirm no earlier self-hit risk along the remaining bounce.
            const base = p.hp === 1 ? 155 : 100;
            const bounceBonus = b === 0 ? 35 : b === 1 ? 10 : -15;
            const primaryBonus = p.isPrimary ? 18 : 0;
            const timeScore = Math.max(0, 90 - t * 1.6);
            const centerBonus = (1 - Math.sqrt(d2) / Math.sqrt(threshold)) * 28;
            return {
              angle,
              ticks: t,
              bounces: b,
              targetId: p.id,
              score: base + bounceBonus + primaryBonus + timeScore + centerBonus
            };
          }
        }
      }
    }
    return null;
  }

  // Exact check for whether firing our CURRENT barrel angle right now is safe & hits an enemy.
  function checkShotSafetyAndHit(me, angle, enemies, primaryId) {
    return evaluateCandidateShot(null, 0, me, angle, enemies, primaryId);
  }

  // Finds best direct or bank shot angle among candidate directions.
  function findBestShot(state, myIdx, me, enemies, primaryId) {
    const candidates = new Set();

    // 1. Direct + velocity-lead shots for every surviving enemy.
    for (const e of enemies) {
      const tr = enemyTrack.get(e.id);
      const evx = tr ? tr.vx : 0;
      const evy = tr ? tr.vy : 0;
      let px = e.x, py = e.y;
      for (let iter = 0; iter < 3; iter++) {
        const d = Math.hypot(px - me.x, py - me.y);
        const ft = Math.min(55, d / SHOT_SPEED);
        const tx = e.x + evx * ft * 0.85;
        const ty = e.y + evy * ft * 0.85;
        if (!cache.collides(tx, ty, R)) { px = tx; py = ty; }
        else { px = e.x; py = e.y; break; }
      }
      const dDirect = Math.hypot(e.x - me.x, e.y - me.y);
      if (dDirect < 19 && cache.segmentClear(me.x, me.y, e.x, e.y, SHOT_PAD)) {
        const aDirect = Math.atan2(e.y - me.y, e.x - me.x);
        const aLead = Math.atan2(py - me.y, px - me.x);
        candidates.add(normAngle(aLead));
        candidates.add(normAngle(aDirect));
        // Add tight bracket for moving targets
        if (Math.hypot(evx, evy) > 0.025) {
          candidates.add(normAngle((aLead + aDirect) * 0.5));
        }
      }

      // 2. Analytic 1-bounce bank shots off nearby walls when enemy is within 12.5 units.
      if (dDirect < 12.5) {
        const planes = cache.bouncePlanes;
        for (let pi = 0; pi < planes.length; pi++) {
          const pl = planes[pi];
          let mx, my;
          if (pl.axis === 'y') {
            if (Math.abs(pl.pos - me.y) > 7.5 || Math.abs(pl.pos - e.y) > 7.5) continue;
            mx = px;
            my = 2 * pl.pos - py;
          } else {
            if (Math.abs(pl.pos - me.x) > 7.5 || Math.abs(pl.pos - e.x) > 7.5) continue;
            mx = 2 * pl.pos - px;
            my = py;
          }
          const bx = pl.axis === 'y'
            ? me.x + (mx - me.x) * ((pl.pos - me.y) / (my - me.y || 1e-9))
            : pl.pos;
          const by = pl.axis === 'x'
            ? me.y + (my - me.y) * ((pl.pos - me.x) / (mx - me.x || 1e-9))
            : pl.pos;
          const coord = pl.axis === 'y' ? bx : by;
          if (coord < pl.min || coord > pl.max) continue;
          const leg1 = Math.hypot(bx - me.x, by - me.y);
          const leg2 = Math.hypot(px - bx, py - by);
          if (leg1 < 0.25 || leg1 + leg2 > 16) continue;
          if (cache.segmentClear(me.x, me.y, bx, by, SHOT_PAD) && cache.segmentClear(bx, by, px, py, SHOT_PAD)) {
            candidates.add(normAngle(Math.atan2(by - me.y, bx - me.x)));
          }
        }
      }
    }

    // 3. Also evaluate current barrel angle (in case we can fire immediately while turning/dodging!).
    candidates.add(normAngle(me.angle));

    let best = null;
    for (const ang of candidates) {
      const hit = evaluateCandidateShot(state, myIdx, me, ang, enemies, primaryId);
      if (!hit) continue;
      // Favor shots closer to current barrel angle (faster to fire!).
      const turnTicks = Math.abs(wrapAngle(ang - me.angle)) / TURN;
      hit.turnTicks = turnTicks;
      hit.totalScore = hit.score - turnTicks * 4.5;
      if (!best || hit.totalScore > best.totalScore) best = hit;
    }

    // 4. Opportunistic angular scan if no analytic shot found and an enemy is close (< 7.5 units) & ready to fire.
    if (!best && me.cooldown === 0) {
      const near = enemies.some((e) => Math.hypot(e.x - me.x, e.y - me.y) < 7.5);
      if (near) {
        const steps = 36;
        for (let k = 0; k < steps; k++) {
          const ang = (k / steps) * TAU;
          const hit = evaluateCandidateShot(state, myIdx, me, ang, enemies, primaryId);
          if (!hit || hit.bounces > 2) continue;
          const turnTicks = Math.abs(wrapAngle(ang - me.angle)) / TURN;
          hit.turnTicks = turnTicks;
          hit.totalScore = hit.score - turnTicks * 5.0;
          if (!best || hit.totalScore > best.totalScore) best = hit;
        }
      }
    }

    return best;
  }

  // Computes exact threat trajectories for all dangerous live shots within reachable range.
  function collectThreats(state, myIdx, me, horizon = 32) {
    const threats = [];
    const maxRelevantDist = horizon * SHOT_SPEED + horizon * MOVE_SPEED + 1.2;
    const maxR2 = maxRelevantDist * maxRelevantDist;
    for (let i = 0; i < state.shots.length; i++) {
      const s = state.shots[i];
      if (s.bounces === 0 && s.owner === myIdx && Math.hypot(s.x - me.x, s.y - me.y) < 1.2) {
        // Still simulate own shot if it might bounce back!
      }
      if (distSq(s.x, s.y, me.x, me.y) > maxR2) continue;
      const sim = cache.simShot(s.x, s.y, s.vx, s.vy, s.owner, s.bounces, s.life, Math.min(horizon, s.life));
      // Check if this shot ever gets near our reachable disc.
      let near = false;
      for (let t = 0; t < sim.ticks; t++) {
        const reach = (t + 1) * MOVE_SPEED + HIT_R + 0.55;
        const reach2 = reach * reach;
        const base = t * 4;
        for (let sub = 0; sub < 4; sub++) {
          if (sim.bs[base + sub] === 99) break;
          if (sim.owner === myIdx && sim.bs[base + sub] === 0) continue;
          if (distSq(sim.xs[base + sub], sim.ys[base + sub], me.x, me.y) <= reach2) {
            near = true;
            break;
          }
        }
        if (near) break;
      }
      if (near) threats.push(sim);
    }
    return threats;
  }

  // Evaluates whether a threat hits us along a stationary/straight horizon.
  function threatInfoAt(threats, myIdx, x, y, tIdx) {
    let minD2 = 999;
    let hit = false;
    const hr2 = (HIT_R + 0.025) * (HIT_R + 0.025);
    for (let i = 0; i < threats.length; i++) {
      const sim = threats[i];
      if (tIdx >= sim.ticks) continue;
      const isOwn = sim.owner === myIdx;
      const base = tIdx * 4;
      for (let sub = 0; sub < 4; sub++) {
        const b = sim.bs[base + sub];
        if (b === 99) break;
        if (isOwn && b === 0) continue;
        const d2 = distSq(sim.xs[base + sub], sim.ys[base + sub], x, y);
        if (d2 < minD2) minD2 = d2;
        if (d2 < hr2) hit = true;
      }
    }
    return { hit, minD: Math.sqrt(minD2) };
  }

  function findUrgentThreat(threats, myIdx, me) {
    let worst = null;
    const dangerR = HIT_R + 0.32;
    const dangerR2 = dangerR * dangerR;
    for (let i = 0; i < threats.length; i++) {
      const sim = threats[i];
      const isOwn = sim.owner === myIdx;
      for (let t = 0; t < sim.ticks; t++) {
        const base = t * 4;
        for (let sub = 0; sub < 4; sub++) {
          const b = sim.bs[base + sub];
          if (b === 99) break;
          if (isOwn && b === 0) continue;
          const d2 = distSq(sim.xs[base + sub], sim.ys[base + sub], me.x, me.y);
          if (d2 < dangerR2) {
            if (!worst || t < worst.t || (t === worst.t && d2 < worst.d2)) {
              worst = { t: t + 1, d2, sx: sim.xs[base + sub], sy: sim.ys[base + sub] };
            }
          }
        }
      }
    }
    return worst;
  }

  // Forward-simulates candidate (move, turn) pairs to dodge live shots while respecting walls & other tanks.
  function pickDodgeAction(state, myIdx, me, threats, enemies, goalWp, shotChoice) {
    const horizon = Math.min(28, Math.max(14, ...threats.map((s) => s.ticks)));
    const aliveEnemies = enemies;
    const moves = [1, 0.5, 0, -0.5, -1];
    const turns = [-1, -0.5, 0, 0.5, 1];
    const goalAng = goalWp ? Math.atan2(goalWp.y - me.y, goalWp.x - me.x) : me.angle;

    // Collect imminent enemy aim lines (soft threat penalty).
    const aimLines = [];
    for (const e of aliveEnemies) {
      if (e.cooldown <= 3 && cache.segmentClear(e.x, e.y, me.x, me.y, SHOT_PAD)) {
        const d = Math.hypot(me.x - e.x, me.y - e.y);
        if (d < 13) {
          aimLines.push({ x: e.x, y: e.y, dx: Math.cos(e.angle), dy: Math.sin(e.angle), w: (4 - e.cooldown) * 0.6 });
        }
      }
    }

    let best = null;
    for (let mi = 0; mi < moves.length; mi++) {
      const m0 = moves[mi];
      for (let ti = 0; ti < turns.length; ti++) {
        const tr0 = turns[ti];
        let x = me.x, y = me.y, ang = me.angle;
        let hitTick = 999;
        let minClear = 99;
        let blocked = false;
        let aimPen = 0;

        for (let t = 0; t < horizon; t++) {
          const mv = t < 10 ? m0 : m0 === 0 ? 0 : m0;
          const tn = t < 5 ? tr0 : 0;
          const [nx, ny, na] = cache.stepTank(x, y, ang, mv, tn);
          if (t === 0 && Math.abs(mv) > 0.4 && Math.hypot(nx - x, ny - y) < 0.02) blocked = true;
          // Avoid stepping directly into a live enemy tank (rollback risk!).
          let tankBump = false;
          for (let ei = 0; ei < aliveEnemies.length; ei++) {
            const e = aliveEnemies[ei];
            if (distSq(nx, ny, e.x, e.y) < (2 * R + 0.04) * (2 * R + 0.04)) {
              tankBump = true;
              break;
            }
          }
          if (!tankBump) { x = nx; y = ny; }
          ang = na;

          const info = threatInfoAt(threats, myIdx, x, y, t);
          if (info.hit && hitTick === 999) { hitTick = t + 1; break; }
          if (info.minD < minClear) minClear = info.minD;

          if (t < 10 && aimLines.length) {
            for (let ai = 0; ai < aimLines.length; ai++) {
              const al = aimLines[ai];
              const vx = x - al.x, vy = y - al.y;
              const proj = vx * al.dx + vy * al.dy;
              if (proj > 0 && proj < 13) {
                const perp = Math.abs(vx * al.dy - vy * al.dx);
                if (perp < 0.65) aimPen += (0.65 - perp) * al.w;
              }
            }
          }
        }

        const hitTickScore = hitTick === 999 ? 10000 : hitTick * 260;
        const clearScore = Math.min(minClear - HIT_R, 1.4) * 340;
        const gx = Math.max(0, Math.min(cache.cols - 1, Math.floor(x / cache.cellSize)));
        const gy = Math.max(0, Math.min(cache.rows - 1, Math.floor(y / cache.cellSize)));
        const wallClr = Math.min(cache.clearance[gy * cache.cols + gx], 0.7) * 65;
        const progScore = goalWp ? (Math.hypot(goalWp.x - me.x, goalWp.y - me.y) - Math.hypot(goalWp.x - x, goalWp.y - y)) * 50 : 0;
        const alignGoal = Math.cos(wrapAngle(ang - goalAng)) * 8;
        const shotBonus = shotChoice && Math.abs(wrapAngle(shotChoice.angle - ang)) < 0.16 ? 28 : 0;
        const blockPen = blocked ? -90 : 0;
        const score = hitTickScore + clearScore + wallClr + progScore + alignGoal + shotBonus + blockPen - aimPen * 26;

        if (!best || score > best.score) {
          best = { move: m0, turn: tr0, score, hitTick };
        }
      }
    }

    // Even if dodging, pull the trigger if our current barrel happens to score a safe verified hit!
    let fire = false;
    if (me.cooldown === 0) {
      const barrelHit = checkShotSafetyAndHit(me, me.angle, enemies, shotChoice?.targetId ?? null);
      if (barrelHit) fire = true;
    }
    return { move: best.move, turn: best.turn, fire };
  }

  function steerToward(me, target, allowReverse = true) {
    const desired = Math.atan2(target.y - me.y, target.x - me.x);
    let diff = wrapAngle(desired - me.angle);
    let move = 1;
    if (allowReverse && Math.abs(diff) > 2.15) {
      diff = wrapAngle(desired + Math.PI - me.angle);
      move = -1;
    } else if (Math.abs(diff) > 1.35) {
      move = 0.22;
    } else if (Math.abs(diff) > 0.75) {
      move = 0.65;
    } else {
      move = Math.max(0.72, Math.cos(diff));
    }
    return {
      move: clamp(move),
      turn: clamp(diff / TURN)
    };
  }

  function getEnemyField(enemy, tick, far = false) {
    const cell = cache.toCell(enemy.x, enemy.y);
    const cached = fieldCache.get(enemy.id);
    const maxAge = far ? 28 : 16;
    if (cached && cached.cell === cell && tick - cached.tick < maxAge) {
      return cached.field;
    }
    const field = cache.computeField(cell, null);
    fieldCache.set(enemy.id, { cell, field, tick });
    return field;
  }

  function pickTarget(state, me, enemies) {
    const myCell = cache.toCell(me.x, me.y);
    const ranked = [];
    for (const e of enemies) {
      const euclid = Math.hypot(e.x - me.x, e.y - me.y);
      const field = getEnemyField(e, state.tick, euclid > 10);
      const pathDist = myCell >= 0 ? field[myCell] : euclid;
      const los = euclid < 18 && cache.segmentClear(me.x, me.y, e.x, e.y, SHOT_PAD);
      const other = enemies.find((o) => o.id !== e.id);
      const thirdPartyBonus = other && Math.hypot(e.x - other.x, e.y - other.y) < 6.5 ? 2.2 : 0;
      const hpBonus = (3 - e.hp) * 2.4;
      const losBonus = los ? 6.0 : 0;
      const stickyBonus = e.id === activeTargetId ? 2.0 : 0;
      const score = -pathDist + hpBonus + losBonus + thirdPartyBonus + stickyBonus;
      ranked.push({ enemy: e, field, pathDist, euclid, los, score });
    }
    ranked.sort((a, b) => b.score - a.score);
    activeTargetId = ranked[0].enemy.id;
    return ranked[0];
  }

  function pickEscapeDirection(me) {
    let bestAng = me.angle + Math.PI * 0.75;
    let bestScore = -1e9;
    const myCell = cache.toCell(me.x, me.y);
    for (let k = 0; k < 16; k++) {
      const ang = (k / 16) * TAU;
      let openDist = 0;
      for (let d = 0.35; d <= 2.4; d += 0.35) {
        const tx = me.x + Math.cos(ang) * d;
        const ty = me.y + Math.sin(ang) * d;
        if (cache.collides(tx, ty, R + 0.03)) break;
        openDist = d;
      }
      const turnPen = Math.abs(wrapAngle(ang - me.angle)) * 0.12;
      const score = openDist - turnPen + (myCell >= 0 ? Math.random() * 0 : 0);
      if (score > bestScore) { bestScore = score; bestAng = ang; }
    }
    return bestAng;
  }

  return (state, side) => {
    // Rebuild map cache only when map/seed/walls change.
    const wallsLen = state.walls.length;
    if (!cache || state.seed !== lastSeed || state.map !== lastMap || wallsLen !== lastWallsLen) {
      cache = buildMapCache(state);
      lastSeed = state.seed;
      lastMap = state.map;
      lastWallsLen = wallsLen;
      enemyTrack.clear();
      fieldCache.clear();
      posHistory.length = 0;
      activeTargetId = null;
      contactStall = 0;
      escapeTicks = 0;
      lastPos = null;
      lastCmdMove = 0;
      tempBlacklist = null;
      blacklistExpireTick = -1;
      replanCount = 0;
    }

    const myIdx = state.tanks.findIndex((t) => t.id === side);
    const me = state.tanks[myIdx];
    const enemies = state.tanks.filter((t, i) => i !== myIdx && t.hp > 0);
    if (!me || !me.hp || !enemies.length) return { move: 0, turn: 0, fire: false };

    // Update velocity/heading estimates for surviving enemies.
    for (const e of enemies) {
      const prev = enemyTrack.get(e.id);
      if (prev && state.tick > prev.tick && state.tick - prev.tick <= 4) {
        const dt = state.tick - prev.tick;
        const rawVx = clamp((e.x - prev.x) / dt, -MOVE_SPEED, MOVE_SPEED);
        const rawVy = clamp((e.y - prev.y) / dt, -MOVE_SPEED, MOVE_SPEED);
        const vx = prev.vx * 0.45 + rawVx * 0.55;
        const vy = prev.vy * 0.45 + rawVy * 0.55;
        const angVel = wrapAngle(e.angle - prev.angle) / dt;
        enemyTrack.set(e.id, { x: e.x, y: e.y, vx, vy, angle: e.angle, angVel, tick: state.tick });
      } else {
        enemyTrack.set(e.id, { x: e.x, y: e.y, vx: 0, vy: 0, angle: e.angle, angVel: 0, tick: state.tick });
      }
    }

    // Track own position history for anti-stuck detection.
    if (lastPos) {
      const moved = Math.hypot(me.x - lastPos.x, me.y - lastPos.y);
      if (Math.abs(lastCmdMove) > 0.25 && moved < 0.012) {
        contactStall++;
      } else if (moved > 0.03) {
        contactStall = 0;
      } else {
        contactStall = Math.max(0, contactStall - 0.5);
      }
    }
    lastPos = { x: me.x, y: me.y };
    posHistory.push({ x: me.x, y: me.y, tick: state.tick });
    if (posHistory.length > 44) posHistory.shift();

    if (tempBlacklist && state.tick >= blacklistExpireTick) {
      tempBlacklist = null;
    }

    // 1. Target selection by maze path distance + combat state.
    const primary = pickTarget(state, me, enemies);
    const target = primary.enemy;

    // 2. Combat shot solver (verified direct & 1-bounce bank shots, zero self-hits).
    const shotChoice = findBestShot(state, myIdx, me, enemies, target.id);

    // 3. Determine navigation waypoint toward target (using cached weighted Dijkstra field).
    let navField = primary.field;
    if (tempBlacklist) {
      const tc = cache.toCell(target.x, target.y);
      navField = cache.computeField(tc, tempBlacklist);
    }
    let goalWp = cache.extractWaypoint(me.x, me.y, navField, target.x, target.y);
    if (!goalWp) {
      // Fallback: pick farthest reachable open neighbor
      goalWp = { x: target.x, y: target.y };
    }

    // 4. Check incoming projectile threats first (survival priority!).
    const threats = collectThreats(state, myIdx, me, 36);
    const urgent = threats.length ? findUrgentThreat(threats, myIdx, me) : null;
    if (urgent) {
      dodgeHoldTicks++;
      const dodge = pickDodgeAction(state, myIdx, me, threats, enemies, goalWp, shotChoice);
      lastCmdMove = dodge.move;
      return dodge;
    }
    dodgeHoldTicks = 0;

    // 5. Anti-stuck recovery (strictly distinguished from intentional aiming/dodging).
    const recentLoop = posHistory.length >= 42 &&
      !primary.los &&
      !shotChoice &&
      Math.hypot(me.x - posHistory[0].x, me.y - posHistory[0].y) < 0.75;

    if ((contactStall >= 5 || recentLoop) && escapeTicks === 0) {
      replanCount++;
      escapeTicks = contactStall >= 5 ? 9 : 12;
      escapeAngle = pickEscapeDirection(me);
      escapeMove = Math.abs(wrapAngle(escapeAngle - me.angle)) > 2.0 ? -1 : 1;
      // Add short penalty around current stuck cell so next path tries an alternate corridor!
      if (!tempBlacklist) tempBlacklist = new Float32Array(cache.n);
      const myCell = cache.toCell(me.x, me.y);
      if (myCell >= 0) {
        const mr = Math.floor(myCell / cache.cols), mc = myCell % cache.cols;
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
          const nr = mr + dr, nc = mc + dc;
          if (nr >= 0 && nr < cache.rows && nc >= 0 && nc < cache.cols) {
            tempBlacklist[nr * cache.cols + nc] += 8.0;
          }
        }
        blacklistExpireTick = state.tick + 70;
      }
      contactStall = 0;
      posHistory.length = 0;
    }

    if (escapeTicks > 0) {
      escapeTicks--;
      const diff = wrapAngle((escapeMove < 0 ? escapeAngle + Math.PI : escapeAngle) - me.angle);
      const action = {
        move: Math.abs(diff) > 1.2 ? 0.2 * escapeMove : escapeMove,
        turn: clamp(diff / TURN),
        fire: false
      };
      if (me.cooldown === 0) {
        const safeNow = checkShotSafetyAndHit(me, me.angle, enemies, target.id);
        if (safeNow) action.fire = true;
      }
      lastCmdMove = action.move;
      return action;
    }

    // 6. Combat engagement when we have a verified shot opportunity!
    if (shotChoice) {
      const aimDiff = wrapAngle(shotChoice.angle - me.angle);
      const shootEnemy = enemies.find((e) => e.id === shotChoice.targetId) ?? target;
      const dShoot = Math.hypot(shootEnemy.x - me.x, shootEnemy.y - me.y);
      const directOpen = cache.segmentClear(me.x, me.y, shootEnemy.x, shootEnemy.y, SHOT_PAD);
      const ticksLeft = (state.tickLimit ?? 2400) - state.tick;
      const protectLead = enemies.length === 1 && me.hp > shootEnemy.hp && ticksLeft < 400;
      const enemyAiming = directOpen && dShoot < 12 &&
        Math.abs(wrapAngle(Math.atan2(me.y - shootEnemy.y, me.x - shootEnemy.x) - shootEnemy.angle)) < 0.48;

      // Fire immediately if our current barrel angle is already a verified safe hit!
      if (me.cooldown === 0) {
        const barrelHit = checkShotSafetyAndHit(me, me.angle, enemies, shootEnemy.id);
        if (barrelHit && Math.abs(aimDiff) < 0.25) {
          lastCmdMove = 0;
          return { move: 0, turn: clamp(aimDiff / TURN), fire: true };
        }
        if (Math.abs(aimDiff) < 0.095) {
          lastCmdMove = 0;
          return { move: 0, turn: clamp(aimDiff / TURN), fire: true };
        }
        // ALWAYS turn toward a verified shot when ready to fire (fixes reverse-butt-bump stall!).
        // Never allow backing up into an enemy; move laterally or back away only while turning toward them.
        if (directOpen || shotChoice.bounces <= 1 || shotChoice.turnTicks <= 12) {
          let move = 0;
          if (directOpen && dShoot < 1.6) {
            // Pull back ONLY if facing the enemy; otherwise pivot in place to bring barrel around!
            move = Math.abs(aimDiff) < 0.9 ? -0.85 : 0;
          } else if (enemyAiming && shootEnemy.cooldown <= 5) {
            // Strafe while aligning if the enemy is close to firing.
            move = Math.abs(aimDiff) < 1.1 ? (Math.sin(state.tick / 7) > 0 ? 0.55 : -0.55) : 0;
          } else if (dShoot > 7.0 && Math.abs(aimDiff) < 0.45 && !protectLead) {
            move = 0.7;
          }
          intentHoldTicks++;
          lastCmdMove = move;
          return { move, turn: clamp(aimDiff / TURN), fire: false };
        }
      } else {
        // On cooldown during an active duel: actively strafe or seek corner cover instead of soaking fire!
        intentHoldTicks = 0;
        if (directOpen && (enemyAiming || dShoot < 3.6 || protectLead)) {
          const toEnemy = Math.atan2(shootEnemy.y - me.y, shootEnemy.x - me.x);
          const strafeSign = ((state.tick >> 4) & 1) ? 1 : -1;
          const sidestepAng = toEnemy + (dShoot < 2.6 ? 2.4 * strafeSign : 1.55 * strafeSign);
          let bestDir = null;
          for (const candidateAng of [sidestepAng, toEnemy - (dShoot < 2.6 ? 2.4 * strafeSign : 1.55 * strafeSign), toEnemy + Math.PI]) {
            const tx = me.x + Math.cos(candidateAng) * 0.95;
            const ty = me.y + Math.sin(candidateAng) * 0.95;
            if (!cache.collides(tx, ty, R + 0.04)) {
              const brokeLos = !cache.segmentClear(tx, ty, shootEnemy.x, shootEnemy.y, SHOT_PAD);
              const score = (brokeLos && me.cooldown > 5 ? 3 : 0) + Math.hypot(tx - shootEnemy.x, ty - shootEnemy.y) * 0.25;
              if (!bestDir || score > bestDir.score) bestDir = { x: tx, y: ty, score };
            }
          }
          if (bestDir) {
            const st = steerToward(me, bestDir, false);
            lastCmdMove = st.move;
            // Pre-aim toward the enemy during the final cooldown ticks if we're moving slowly.
            const turn = me.cooldown <= 4 ? clamp(aimDiff / TURN) : st.turn;
            return { move: me.cooldown <= 3 ? st.move * 0.6 : st.move, turn, fire: false };
          }
        }
        // Keep barrel pre-aligned on final cooldown ticks when waiting on a bank/corridor shot!
        if (me.cooldown <= 3 && !directOpen && shotChoice.bounces <= 1) {
          lastCmdMove = 0;
          return { move: 0, turn: clamp(aimDiff / TURN), fire: false };
        }
      }
    }

    // 7. Standard high-speed maze pursuit toward goalWp.
    // Disable reversing whenever enemy is close or in LOS so our barrel leads into contact!
    intentHoldTicks = 0;
    const allowRev = !primary.los && primary.euclid > 5.5;
    const st = steerToward(me, goalWp, allowRev);

    // Tank-to-tank bump guard: always turn to face or sidestep away instead of pushing bumpers.
    for (const e of enemies) {
      const d = Math.hypot(e.x - me.x, e.y - me.y);
      if (d < 1.05) {
        const angToE = Math.atan2(e.y - me.y, e.x - me.x);
        const diffE = wrapAngle(angToE - me.angle);
        if (Math.abs(diffE) > 0.35 && me.cooldown === 0 && cache.segmentClear(me.x, me.y, e.x, e.y, SHOT_PAD)) {
          // Spin barrel straight onto the close enemy immediately!
          lastCmdMove = 0;
          return { move: 0, turn: clamp(diffE / TURN), fire: false };
        }
        const pushAng = Math.atan2(me.y - e.y, me.x - e.x) + Math.PI * 0.3;
        const tx = me.x + Math.cos(pushAng) * 0.7;
        const ty = me.y + Math.sin(pushAng) * 0.7;
        if (!cache.collides(tx, ty, R + 0.02)) {
          const alt = steerToward(me, { x: tx, y: ty }, false);
          lastCmdMove = alt.move;
          return { ...alt, fire: false };
        }
      }
    }

    // Opportunistic safe fire while cruising (only if current barrel literally scores a verified hit!).
    let fire = false;
    if (me.cooldown === 0) {
      const barrelHit = checkShotSafetyAndHit(me, me.angle, enemies, target.id);
      if (barrelHit) fire = true;
    }

    lastCmdMove = st.move;
    return { move: st.move, turn: st.turn, fire };
  };
}
