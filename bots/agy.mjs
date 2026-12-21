import { W, H } from '../arena.mjs';

const R = 0.24;
const TURN = 0.18;
const MOVE_SPEED = 0.098;
const SHOT_SPEED = 0.26;
const SHOT_PAD = 0.036;
const HIT_R = R + SHOT_PAD; // 0.276
const MAX_BOUNCES = 4;
const SHOT_LIFE = 135;
const TAU = 2 * Math.PI;

const DP_CELL = 0.12;
const DP_HORIZON = 52;
const OPP_CELL = 0.22;
const OPP_HORIZON = 66;
const SHOT_SIM_HORIZON = 134;

const clamp = (x, lo = -1, hi = 1) => (x < lo ? lo : x > hi ? hi : x);
const wrapAngle = (a) => {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
};
const normAngle = (a) => {
  a %= TAU;
  return a < 0 ? a + TAU : a;
};

function computeBfsField(dpW, dpH, dpPass, targetGx, targetGy) {
  const dpN = dpW * dpH;
  const dist = new Float32Array(dpN);
  dist.fill(1e6);
  const start = targetGy * dpW + targetGx;
  if (targetGx < 0 || targetGx >= dpW || targetGy < 0 || targetGy >= dpH) return dist;
  // Find nearest passable cell if target is slightly inside a wall
  let root = start;
  if (!dpPass[root]) {
    let bestD = 1e9;
    for (let gy = 0; gy < dpH; gy++) {
      for (let gx = 0; gx < dpW; gx++) {
        const i = gy * dpW + gx;
        if (!dpPass[i]) continue;
        const d = (gx - targetGx) ** 2 + (gy - targetGy) ** 2;
        if (d < bestD) { bestD = d; root = i; }
      }
    }
  }
  const q = new Int32Array(dpN);
  let head = 0, tail = 0;
  dist[root] = 0;
  q[tail++] = root;
  while (head < tail) {
    const i = q[head++];
    const gx = i % dpW;
    const gy = (i - gx) / dpW;
    const nd = dist[i] + DP_CELL;
    if (gx > 0 && dpPass[i - 1] && dist[i - 1] > nd) { dist[i - 1] = nd; q[tail++] = i - 1; }
    if (gx < dpW - 1 && dpPass[i + 1] && dist[i + 1] > nd) { dist[i + 1] = nd; q[tail++] = i + 1; }
    if (gy > 0 && dpPass[i - dpW] && dist[i - dpW] > nd) { dist[i - dpW] = nd; q[tail++] = i - dpW; }
    if (gy < dpH - 1 && dpPass[i + dpW] && dist[i + dpW] > nd) { dist[i + dpW] = nd; q[tail++] = i + dpW; }
  }
  return dist;
}

function buildArenaCache(state, side) {
  const w = state.width ?? W;
  const h = state.height ?? H;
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

  const collides = (x, y, pad) => {
    if (x < pad || x > w - pad || y < pad || y > h - pad) return true;
    for (let i = 0; i < nw; i++) {
      if (x > wx0[i] - pad && x < wx1[i] + pad && y > wy0[i] - pad && y < wy1[i] + pad) return true;
    }
    return false;
  };

  const midX = w * 0.5;
  let isSplit = true;
  for (let y = 0; y <= h; y += 0.01) {
    if (!collides(midX, y, R)) { isSplit = false; break; }
  }

  const slits = [];
  if (isSplit) {
    let start = -1;
    for (let i = 0; i <= Math.round(h * 1000); i++) {
      const y = i / 1000;
      const open = !collides(midX, y, SHOT_PAD);
      if (open && start < 0) start = y;
      else if (!open && start >= 0) {
        const y1 = (i - 1) / 1000;
        slits.push({ idx: slits.length, y0: start, y1, cy: (start + y1) * 0.5, h: y1 - start });
        start = -1;
      }
    }
    if (start >= 0) {
      slits.push({ idx: slits.length, y0: start, y1: h, cy: (start + h) * 0.5, h: h - start });
    }
  }

  const meInit = state.tanks.find((t) => t.id === side);
  const isLeft = isSplit ? meInit.x < midX : side === 'cyan';
  const myXMin = isSplit ? (isLeft ? 0 : midX) : 0;
  const myXMax = isSplit ? (isLeft ? midX : w) : w;
  const oppXMin = isSplit ? (isLeft ? midX : 0) : 0;
  const oppXMax = isSplit ? (isLeft ? w : midX) : w;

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

  const classifySlit = (y) => {
    if (!isSplit || slits.length === 0) return -1;
    let best = 0, bestD = 1e9;
    for (let i = 0; i < slits.length; i++) {
      const d = Math.abs(y - slits[i].cy);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  };

  // DP grid on our half
  const dpW = Math.ceil((myXMax - myXMin) / DP_CELL);
  const dpH = Math.ceil(h / DP_CELL);
  const dpN = dpW * dpH;
  const dpPass = new Uint8Array(dpN);
  const dpClear = new Float32Array(dpN);
  const dpMob = new Float32Array(dpN);
  const dpSlitExp = new Float32Array(dpN);

  for (let gy = 0; gy < dpH; gy++) {
    const cy = (gy + 0.5) * DP_CELL;
    for (let gx = 0; gx < dpW; gx++) {
      const cx = myXMin + (gx + 0.5) * DP_CELL;
      const idx = gy * dpW + gx;
      if (!collides(cx, cy, R)) {
        dpPass[idx] = 1;
        dpClear[idx] = Math.max(0, wallClearance(cx, cy));
      }
    }
  }

  for (let gy = 0; gy < dpH; gy++) {
    for (let gx = 0; gx < dpW; gx++) {
      const idx = gy * dpW + gx;
      if (!dpPass[idx]) continue;
      let cnt = 0;
      for (let dy = -3; dy <= 3; dy++) {
        const ny = gy + dy;
        if (ny < 0 || ny >= dpH) continue;
        for (let dx = -3; dx <= 3; dx++) {
          const nx = gx + dx;
          if (nx < 0 || nx >= dpW || dx * dx + dy * dy > 10) continue;
          if (dpPass[ny * dpW + nx]) cnt++;
        }
      }
      dpMob[idx] = cnt / 29;
    }
  }

  // Dynamically discover the TRUE God-Spots on this map (maximum coverage + fast<=30 ticks + multi-angle ToT diversity!)
  const godSpots = [];
  if (isSplit) {
    const rayClear = (x0, y0, x1, y1) => {
      const dx = x1 - x0, dy = y1 - y0;
      const dist = Math.hypot(dx, dy);
      const steps = Math.max(1, Math.ceil(dist / 0.09));
      for (let k = 1; k < steps; k++) {
        const t = k / steps;
        if (collides(x0 + dx * t, y0 + dy * t, SHOT_PAD)) return false;
      }
      return true;
    };

    const edgeX = isLeft ? midX - 0.12 : midX + 0.12;
    for (let gy = 0; gy < dpH; gy += 2) {
      const cy = (gy + 0.5) * DP_CELL;
      for (let gx = 0; gx < dpW; gx += 2) {
        const cx = myXMin + (gx + 0.5) * DP_CELL;
        const idx = gy * dpW + gx;
        if (!dpPass[idx]) continue;
        let exp = 0;
        for (let si = 0; si < slits.length; si++) {
          const s = slits[si];
          if (rayClear(cx, cy, edgeX, s.cy)) exp += 1 / (0.6 + Math.hypot(midX - cx, s.cy - cy));
        }
        for (let dy = 0; dy < 2 && gy + dy < dpH; dy++) {
          for (let dx = 0; dx < 2 && gx + dx < dpW; dx++) {
            const ni = (gy + dy) * dpW + (gx + dx);
            if (dpPass[ni]) dpSlitExp[ni] = exp;
          }
        }
      }
    }

    // Build sample target grid on opponent's half
    const targets = [];
    for (let tx = oppXMin + 0.7; tx <= oppXMax - 0.4; tx += 1.2) {
      for (let ty = 0.7; ty <= h - 0.6; ty += 1.2) {
        if (!collides(tx, ty, R)) targets.push([tx, ty]);
      }
    }
    const nT = targets.length;
    const hitMinT = new Float32Array(nT);
    const binSets = Array.from({ length: nT }, () => new Set());
    const scoredSpots = [];

    for (let x0 = myXMin + 0.6; x0 <= myXMax - 0.35; x0 += 0.5) {
      for (let y0 = 0.42; y0 <= h - 0.42; y0 += 0.5) {
        if (collides(x0, y0, R)) continue;
        hitMinT.fill(999);
        for (let i = 0; i < nT; i++) binSets[i].clear();
        const N_ANG = 144;
        for (let k = 0; k < N_ANG; k++) {
          const ang = (k / N_ANG) * TAU;
          let x = x0, y = y0, vx = Math.cos(ang) * SHOT_SPEED, vy = Math.sin(ang) * SHOT_SPEED, b = 0;
          for (let t = 1; t <= 95; t++) {
            let dead = false;
            for (let s = 0; s < 4; s++) {
              let bn = false;
              if (collides(x + vx * 0.25, y, SHOT_PAD)) { vx = -vx; bn = true; } else x += vx * 0.25;
              if (collides(x, y + vy * 0.25, SHOT_PAD)) { vy = -vy; bn = true; } else y += vy * 0.25;
              if (bn && ++b > MAX_BOUNCES) { dead = true; break; }
              if (b >= 1 && t <= 10 && Math.hypot(x - x0, y - y0) < HIT_R + 0.02) { dead = true; break; }
              if (isLeft ? x > midX + 0.11 : x < midX - 0.11) {
                const aBin = Math.floor(((Math.atan2(vy, vx) + Math.PI) / TAU) * 6);
                const tBin = Math.floor(t / 12);
                for (let ti = 0; ti < nT; ti++) {
                  const dx = x - targets[ti][0], dy = y - targets[ti][1];
                  if (dx * dx + dy * dy < HIT_R * HIT_R) {
                    if (t < hitMinT[ti]) hitMinT[ti] = t;
                    binSets[ti].add(aBin * 20 + tBin);
                  }
                }
              }
            }
            if (dead) break;
          }
        }
        let cov = 0, fast30 = 0, multi = 0, totBins = 0, sumFast = 0;
        for (let ti = 0; ti < nT; ti++) {
          if (hitMinT[ti] < 999) {
            cov++;
            sumFast += 1 / (0.2 + hitMinT[ti] * 0.03);
            if (hitMinT[ti] <= 30) fast30++;
            if (binSets[ti].size >= 2) multi++;
            totBins += binSets[ti].size;
          }
        }
        // Mild preference for spots with room to dodge (don't literally jam into y=0.25 corner!)
        const clr = Math.min(wallClearance(x0, y0), 0.7);
        const sc = cov * 3 + fast30 * 6.5 + multi * 5 + totBins * 1.4 + sumFast * 8 + clr * 18;
        scoredSpots.push({ x: x0, y: y0, sc });
      }
    }
    scoredSpots.sort((a, b) => b.sc - a.sc);
    // Pick top 2 well-separated God-Spots (typically TOP flank and BOTTOM flank!)
    for (const s of scoredSpots) {
      if (godSpots.length === 0) godSpots.push(s);
      else if (godSpots.length === 1 && Math.abs(s.y - godSpots[0].y) > 3.2) {
        godSpots.push(s);
        break;
      }
    }
    if (godSpots.length === 0) godSpots.push({ x: isLeft ? midX - 1.2 : midX + 1.2, y: 0.7, sc: 0 });
    if (godSpots.length === 1) godSpots.push({ x: godSpots[0].x, y: h - godSpots[0].y, sc: 0 });

    // Precompute exact wall-navigating BFS distance field to each God-Spot!
    for (const gs of godSpots) {
      const gx = Math.max(0, Math.min(dpW - 1, Math.floor((gs.x - myXMin) / DP_CELL)));
      const gy = Math.max(0, Math.min(dpH - 1, Math.floor(gs.y / DP_CELL)));
      gs.bfs = computeBfsField(dpW, dpH, dpPass, gx, gy);
    }
  }

  // Opponent reachability grid
  const oppW = Math.ceil((oppXMax - oppXMin) / OPP_CELL);
  const oppH = Math.ceil(h / OPP_CELL);
  const oppN = oppW * oppH;
  const oppPass = new Uint8Array(oppN);
  for (let gy = 0; gy < oppH; gy++) {
    const cy = (gy + 0.5) * OPP_CELL;
    for (let gx = 0; gx < oppW; gx++) {
      const cx = oppXMin + (gx + 0.5) * OPP_CELL;
      if (!collides(cx, cy, R)) oppPass[gy * oppW + gx] = 1;
    }
  }

  const dpHit = new Uint8Array((DP_HORIZON + 1) * dpN);
  const dpPhantom = new Float32Array((DP_HORIZON + 1) * dpN);
  const dpSurv = new Uint8Array((DP_HORIZON + 1) * dpN);

  const oppAlive = new Uint8Array((OPP_HORIZON + 1) * oppN);
  const oppCount = new Int32Array(OPP_HORIZON + 1);
  const oppCX = new Float64Array(OPP_HORIZON + 1);
  const oppCY = new Float64Array(OPP_HORIZON + 1);

  return {
    w, h, nw, wx0, wy0, wx1, wy1, midX, isSplit, isLeft, slits, classifySlit,
    collides, wallClearance,
    myXMin, myXMax, oppXMin, oppXMax,
    dpW, dpH, dpN, dpPass, dpClear, dpMob, dpSlitExp,
    dpHit, dpPhantom, dpSurv,
    oppW, oppH, oppN, oppPass, oppAlive, oppCount, oppCX, oppCY,
    godSpots,
  };
}

class ShotTimeline {
  constructor(maxShots = 48, maxTicks = 135) {
    this.maxShots = maxShots;
    this.maxTicks = maxTicks;
    this.count = 0;
    const stride = maxTicks * 4;
    this.stride = stride;
    this.sx = new Float64Array(maxShots * stride);
    this.sy = new Float64Array(maxShots * stride);
    this.svx = new Float32Array(maxShots * maxTicks);
    this.svy = new Float32Array(maxShots * maxTicks);
    this.sb = new Uint8Array(maxShots * stride);
    this.owner = new Int8Array(maxShots);
    this.len = new Int16Array(maxShots);
    this.minX = new Float64Array(maxShots * maxTicks);
    this.maxX = new Float64Array(maxShots * maxTicks);
    this.minY = new Float64Array(maxShots * maxTicks);
    this.maxY = new Float64Array(maxShots * maxTicks);
    this.weight = new Float32Array(maxShots);
    this.isPhantom = new Uint8Array(maxShots);
  }

  reset() {
    this.count = 0;
  }

  addShot(cache, x0, y0, vx0, vy0, owner, bounces0, life0, maxTicks, phantom = false, weight = 1.0) {
    if (this.count >= this.maxShots) return -1;
    const idx = this.count++;
    const baseTick = idx * this.maxTicks;
    const baseSub = idx * this.stride;
    this.owner[idx] = owner;
    this.isPhantom[idx] = phantom ? 1 : 0;
    this.weight[idx] = weight;

    let x = x0, y = y0, vx = vx0, vy = vy0, b = bounces0, life = life0;
    let validTicks = 0;
    const { collides } = cache;
    const limit = Math.min(maxTicks, this.maxTicks);

    for (let t = 0; t < limit; t++) {
      if (--life <= 0) break;
      let tMinX = 1e9, tMaxX = -1e9, tMinY = 1e9, tMaxY = -1e9;
      let died = false;
      const tb = baseSub + t * 4;
      for (let sub = 0; sub < 4; sub++) {
        let bounced = false;
        if (collides(x + vx * 0.25, y, SHOT_PAD)) { vx = -vx; bounced = true; } else x += vx * 0.25;
        if (collides(x, y + vy * 0.25, SHOT_PAD)) { vy = -vy; bounced = true; } else y += vy * 0.25;
        if (bounced && ++b > MAX_BOUNCES) {
          for (let k = sub; k < 4; k++) {
            this.sx[tb + k] = -100;
            this.sy[tb + k] = -100;
            this.sb[tb + k] = 99;
          }
          died = true;
          break;
        }
        this.sx[tb + sub] = x;
        this.sy[tb + sub] = y;
        this.sb[tb + sub] = b;
        if (x < tMinX) tMinX = x;
        if (x > tMaxX) tMaxX = x;
        if (y < tMinY) tMinY = y;
        if (y > tMaxY) tMaxY = y;
      }
      this.svx[baseTick + t] = vx;
      this.svy[baseTick + t] = vy;
      if (tMinX <= tMaxX) {
        this.minX[baseTick + t] = tMinX - HIT_R;
        this.maxX[baseTick + t] = tMaxX + HIT_R;
        this.minY[baseTick + t] = tMinY - HIT_R;
        this.maxY[baseTick + t] = tMaxY + HIT_R;
        validTicks = t + 1;
      }
      if (died) break;
    }
    this.len[idx] = validTicks;
    return idx;
  }

  hitsTankAt(tankIdx, tx, ty, t, padExtra = 0, ignorePhantom = true) {
    const ti = t - 1;
    if (ti < 0) return false;
    const hr = HIT_R + padExtra;
    const hr2 = hr * hr;
    for (let i = 0; i < this.count; i++) {
      if (ignorePhantom && this.isPhantom[i]) continue;
      if (ti >= this.len[i]) continue;
      const bt = i * this.maxTicks + ti;
      if (tx < this.minX[bt] - padExtra || tx > this.maxX[bt] + padExtra ||
          ty < this.minY[bt] - padExtra || ty > this.maxY[bt] + padExtra) continue;
      const isOwn = this.owner[i] === tankIdx;
      const tb = i * this.stride + ti * 4;
      for (let sub = 0; sub < 4; sub++) {
        const b = this.sb[tb + sub];
        if (b === 99) break;
        if (isOwn && b === 0) continue;
        const dx = this.sx[tb + sub] - tx;
        const dy = this.sy[tb + sub] - ty;
        if (dx * dx + dy * dy < hr2) return true;
      }
    }
    return false;
  }

  minLethalDist2(tankIdx, tx, ty, t, ignorePhantom = true) {
    const ti = t - 1;
    if (ti < 0) return 99;
    let best = 99;
    for (let i = 0; i < this.count; i++) {
      if (ignorePhantom && this.isPhantom[i]) continue;
      if (ti >= this.len[i]) continue;
      const isOwn = this.owner[i] === tankIdx;
      const tb = i * this.stride + ti * 4;
      for (let sub = 0; sub < 4; sub++) {
        const b = this.sb[tb + sub];
        if (b === 99) break;
        if (isOwn && b === 0) continue;
        const dx = this.sx[tb + sub] - tx;
        const dy = this.sy[tb + sub] - ty;
        const d2 = dx * dx + dy * dy;
        if (d2 < best) best = d2;
      }
    }
    return best;
  }

  phantomCost(tankIdx, tx, ty, t) {
    const ti = t - 1;
    if (ti < 0) return 0;
    let cost = 0;
    const hr2 = (HIT_R + 0.14) * (HIT_R + 0.14);
    for (let i = 0; i < this.count; i++) {
      if (!this.isPhantom[i]) continue;
      if (ti >= this.len[i]) continue;
      const bt = i * this.maxTicks + ti;
      if (tx < this.minX[bt] - 0.14 || tx > this.maxX[bt] + 0.14 ||
          ty < this.minY[bt] - 0.14 || ty > this.maxY[bt] + 0.14) continue;
      const tb = i * this.stride + ti * 4;
      for (let sub = 0; sub < 4; sub++) {
        const b = this.sb[tb + sub];
        if (b === 99) break;
        if (this.owner[i] === tankIdx && b === 0) continue;
        const dx = this.sx[tb + sub] - tx;
        const dy = this.sy[tb + sub] - ty;
        const d2 = dx * dx + dy * dy;
        if (d2 < hr2) {
          cost += this.weight[i] * (1 - d2 / hr2 + 0.2);
          break;
        }
      }
    }
    return cost;
  }
}

export function createBot() {
  let cache = null;
  let lastSeed = null;
  let lastTick = -1;
  const realTL = new ShotTimeline(48, Math.max(DP_HORIZON, OPP_HORIZON) + 8);
  const candTL = new ShotTimeline(2, SHOT_SIM_HORIZON);
  const testSelfTL = new ShotTimeline(48, DP_HORIZON + 8);

  const oppHist = [];
  let oppVelX = 0, oppVelY = 0;
  let stuckTicks = 0;
  let prevMeX = -1, prevMeY = -1;
  let recentSlits = [];
  let activeSpotIdx = 0;
  let shotsAtSpot = 0;
  let spotSwitchTick = 0;
  let holdStreak = 0;
  let dpActive = false;
  let dpMaxT = 0;

  // Time-on-Target (ToT) active own-shot convergence list
  let ownPincerEvents = [];
  let totTargetTick = -1; // target relative arrival tick matching our in-flight long-arc shot(s)!

  function resetMatch(state, side) {
    cache = buildArenaCache(state, side);
    lastSeed = state.seed;
    oppHist.length = 0;
    oppVelX = 0;
    oppVelY = 0;
    stuckTicks = 0;
    prevMeX = -1;
    prevMeY = -1;
    recentSlits = [];
    activeSpotIdx = 0;
    shotsAtSpot = 0;
    spotSwitchTick = 0;
    holdStreak = 0;
    totTargetTick = -1;
  }

  function stepTank(x, y, angle, move, turn) {
    const na = normAngle(angle + turn * TURN);
    const dx = Math.cos(na) * move * MOVE_SPEED;
    const dy = Math.sin(na) * move * MOVE_SPEED;
    let nx = x, ny = y;
    if (!cache.collides(nx + dx, ny, R)) nx += dx;
    if (!cache.collides(nx, ny + dy, R)) ny += dy;
    return [nx, ny, na];
  }

  function populateRealTimeline(state, myIdx, oppIdx, opp) {
    realTL.reset();
    for (const s of state.shots) {
      realTL.addShot(cache, s.x, s.y, s.vx, s.vy, s.owner, s.bounces, s.life, realTL.maxTicks, false, 1.0);
    }
    if (opp.cooldown <= 4) {
      const fireDelay = Math.max(1, opp.cooldown);
      const urgency = 1.0 / (0.9 + fireDelay * 0.7);
      for (const da of [0, -0.14, 0.14]) {
        const ang = opp.angle + da;
        const w = urgency * (Math.abs(da) < 0.01 ? 1.25 : 0.65);
        const startLife = SHOT_LIFE - fireDelay;
        const px = opp.x + Math.cos(opp.angle) * 0.02 * fireDelay;
        const py = opp.y + Math.sin(opp.angle) * 0.02 * fireDelay;
        realTL.addShot(cache, px, py, Math.cos(ang) * SHOT_SPEED, Math.sin(ang) * SHOT_SPEED, oppIdx, 0, startLife, 28, true, w);
      }
      if (cache.isSplit) {
        const facingUs = cache.isLeft ? Math.cos(opp.angle) < -0.2 : Math.cos(opp.angle) > 0.2;
        if (facingUs) {
          for (const s of cache.slits) {
            const ang = Math.atan2(s.cy - opp.y, cache.midX - opp.x);
            const diff = Math.abs(wrapAngle(ang - opp.angle));
            if (diff <= TURN * (fireDelay + 1.0) + 0.08) {
              realTL.addShot(
                cache, opp.x, opp.y,
                Math.cos(ang) * SHOT_SPEED, Math.sin(ang) * SHOT_SPEED,
                oppIdx, 0, SHOT_LIFE - fireDelay, 28, true,
                urgency * 1.05 / (1 + diff * 2.5)
              );
            }
          }
        }
      }
    }
  }

  function computeSafetyDP(myIdx) {
    const { dpW, dpH, dpN, dpPass, dpHit, dpPhantom, dpSurv, myXMin, myXMax } = cache;
    let maxRealT = 0, hasPh = false;
    const hr = HIT_R + 0.022, hr2 = hr * hr;
    const pr = HIT_R + 0.12, pr2 = pr * pr;
    const radCells = Math.ceil(hr / DP_CELL);
    const pradCells = Math.ceil(pr / DP_CELL);

    for (let si = 0; si < realTL.count; si++) {
      const len = Math.min(realTL.len[si], DP_HORIZON);
      if (realTL.isPhantom[si]) { hasPh = true; continue; }
      const isOwn = realTL.owner[si] === myIdx;
      const baseTick = si * realTL.maxTicks;
      const baseSub = si * realTL.stride;
      for (let t = 1; t <= len; t++) {
        if (realTL.maxX[baseTick + t - 1] < myXMin - 0.1 || realTL.minX[baseTick + t - 1] > myXMax + 0.1) continue;
        if (isOwn) {
          const tb = baseSub + (t - 1) * 4;
          if (realTL.sb[tb] === 0 && realTL.sb[tb + 3] === 0) continue;
        }
        if (t > maxRealT) maxRealT = t;
      }
    }

    if (maxRealT === 0 && !hasPh) { dpActive = false; dpMaxT = 0; return; }

    dpActive = maxRealT > 0;
    dpMaxT = Math.min(DP_HORIZON, Math.max(maxRealT + 1, hasPh ? 12 : 0));
    const H_ = dpMaxT;
    dpHit.fill(0, 0, (H_ + 1) * dpN);
    dpPhantom.fill(0, 0, (H_ + 1) * dpN);

    for (let si = 0; si < realTL.count; si++) {
      const isPh = realTL.isPhantom[si];
      const isOwn = realTL.owner[si] === myIdx;
      const len = Math.min(realTL.len[si], H_);
      const baseSub = si * realTL.stride;
      const wt = realTL.weight[si];
      for (let t = 1; t <= len; t++) {
        const tb = baseSub + (t - 1) * 4;
        const off = t * dpN;
        for (let sub = 0; sub < 4; sub++) {
          const b = realTL.sb[tb + sub];
          if (b === 99) break;
          if (isOwn && b === 0) continue;
          const sx = realTL.sx[tb + sub], sy = realTL.sy[tb + sub];
          const rCheck = isPh ? pr : hr;
          if (sx + rCheck < myXMin || sx - rCheck > myXMax) continue;
          const rc = isPh ? pradCells : radCells;
          const r2 = isPh ? pr2 : hr2;
          const gx0 = Math.max(0, Math.floor((sx - myXMin) / DP_CELL) - rc);
          const gx1 = Math.min(dpW - 1, Math.floor((sx - myXMin) / DP_CELL) + rc);
          const gy0 = Math.max(0, Math.floor(sy / DP_CELL) - rc);
          const gy1 = Math.min(dpH - 1, Math.floor(sy / DP_CELL) + rc);
          for (let gy = gy0; gy <= gy1; gy++) {
            const cy = (gy + 0.5) * DP_CELL;
            const dy2 = (cy - sy) * (cy - sy);
            const row = off + gy * dpW;
            for (let gx = gx0; gx <= gx1; gx++) {
              const cx = myXMin + (gx + 0.5) * DP_CELL;
              const dx = cx - sx;
              if (dx * dx + dy2 <= r2) {
                if (isPh) { if (dpPhantom[row + gx] < wt) dpPhantom[row + gx] = wt; }
                else dpHit[row + gx] = 1;
              }
            }
          }
        }
      }
    }

    if (!dpActive) return;

    const termOff = H_ * dpN;
    for (let i = 0; i < dpN; i++) dpSurv[termOff + i] = dpPass[i] ? 255 : 0;

    for (let t = H_ - 1; t >= 1; t--) {
      const cur = t * dpN, nxt = (t + 1) * dpN;
      for (let gy = 0; gy < dpH; gy++) {
        const row = gy * dpW;
        for (let gx = 0; gx < dpW; gx++) {
          const i = row + gx;
          if (!dpPass[i] || dpHit[cur + i]) { dpSurv[cur + i] = 0; continue; }
          let best = dpSurv[nxt + i];
          let aliveN = best > 0 ? 1 : 0;
          if (gx > 0) { const v = dpSurv[nxt + i - 1]; if (v > best) best = v; if (v > 0) aliveN++; }
          if (gx < dpW - 1) { const v = dpSurv[nxt + i + 1]; if (v > best) best = v; if (v > 0) aliveN++; }
          if (gy > 0) { const v = dpSurv[nxt + i - dpW]; if (v > best) best = v; if (v > 0) aliveN++; }
          if (gy < dpH - 1) { const v = dpSurv[nxt + i + dpW]; if (v > best) best = v; if (v > 0) aliveN++; }
          if (best === 0) dpSurv[cur + i] = 0;
          else {
            const pen = aliveN >= 3 ? 0 : aliveN === 2 ? -4 : -14;
            const val = best + pen;
            dpSurv[cur + i] = val < 1 ? 1 : val > 255 ? 255 : val;
          }
        }
      }
    }
  }

  function querySurv(x, y, t) {
    if (!dpActive || t > dpMaxT) return 255;
    const { dpW, dpH, dpN, dpSurv, myXMin } = cache;
    const tc = Math.max(1, t);
    const gx = Math.floor((x - myXMin) / DP_CELL);
    const gy = Math.floor(y / DP_CELL);
    if (gx < 0 || gx >= dpW || gy < 0 || gy >= dpH) return 0;
    return dpSurv[tc * dpN + gy * dpW + gx];
  }

  function queryPhantom(x, y, t) {
    if (t > dpMaxT) return 0;
    const { dpW, dpH, dpN, dpPhantom, myXMin } = cache;
    const tc = Math.max(1, t);
    const gx = Math.floor((x - myXMin) / DP_CELL);
    const gy = Math.floor(y / DP_CELL);
    if (gx < 0 || gx >= dpW || gy < 0 || gy >= dpH) return 0;
    return dpPhantom[tc * dpN + gy * dpW + gx];
  }

  // Smooth bilinearly interpolated BFS distance so every 0.098-unit move produces a clean gradient!
  function queryBfsDist(x, y, spotIdx) {
    if (!cache.isSplit || !cache.godSpots[spotIdx]) return 0;
    const { dpW, dpH, myXMin } = cache;
    const bfs = cache.godSpots[spotIdx].bfs;
    const fx = (x - myXMin) / DP_CELL - 0.5;
    const fy = y / DP_CELL - 0.5;
    const x0 = Math.max(0, Math.min(dpW - 2, Math.floor(fx)));
    const y0 = Math.max(0, Math.min(dpH - 2, Math.floor(fy)));
    const tx = clamp(fx - x0, 0, 1);
    const ty = clamp(fy - y0, 0, 1);
    const v00 = bfs[y0 * dpW + x0];
    const v10 = bfs[y0 * dpW + x0 + 1];
    const v01 = bfs[(y0 + 1) * dpW + x0];
    const v11 = bfs[(y0 + 1) * dpW + x0 + 1];
    // Ignore wall sentinel cells (1e6) cleanly
    let sum = 0, wsum = 0;
    const w00 = (1 - tx) * (1 - ty);
    const w10 = tx * (1 - ty);
    const w01 = (1 - tx) * ty;
    const w11 = tx * ty;
    if (v00 < 1e5) { sum += v00 * w00; wsum += w00; }
    if (v10 < 1e5) { sum += v10 * w10; wsum += w10; }
    if (v01 < 1e5) { sum += v01 * w01; wsum += w01; }
    if (v11 < 1e5) { sum += v11 * w11; wsum += w11; }
    return wsum > 0 ? sum / wsum : 50;
  }

  function queryCellMeta(x, y) {
    const { dpW, dpH, myXMin, dpClear, dpMob, dpSlitExp } = cache;
    const gx = Math.max(0, Math.min(dpW - 1, Math.floor((x - myXMin) / DP_CELL)));
    const gy = Math.max(0, Math.min(dpH - 1, Math.floor(y / DP_CELL)));
    const i = gy * dpW + gx;
    return { clear: dpClear[i], mob: dpMob[i], slitExp: dpSlitExp[i] };
  }

  function computeOppReach(opp, myIdx, oppIdx) {
    const { oppW, oppH, oppN, oppPass, oppAlive, oppCount, oppCX, oppCY, oppXMin, oppXMax } = cache;
    oppAlive.fill(0);
    const ox = Math.max(0, Math.min(oppW - 1, Math.floor((opp.x - oppXMin) / OPP_CELL)));
    const oy = Math.max(0, Math.min(oppH - 1, Math.floor(opp.y / OPP_CELL)));
    oppAlive[oy * oppW + ox] = 1;
    oppCount[0] = 1;
    oppCX[0] = opp.x;
    oppCY[0] = opp.y;

    for (let t = 1; t <= OPP_HORIZON; t++) {
      const prev = (t - 1) * oppN, cur = t * oppN;
      const expand = (t % 2 === 0);
      let cnt = 0, sx = 0, sy = 0;
      for (let gy = 0; gy < oppH; gy++) {
        const cy = (gy + 0.5) * OPP_CELL;
        const row = gy * oppW;
        for (let gx = 0; gx < oppW; gx++) {
          const i = row + gx;
          if (!oppPass[i]) continue;
          let reach = oppAlive[prev + i];
          if (!reach && expand) {
            if (gx > 0 && oppAlive[prev + i - 1]) reach = 1;
            else if (gx < oppW - 1 && oppAlive[prev + i + 1]) reach = 1;
            else if (gy > 0 && oppAlive[prev + i - oppW]) reach = 1;
            else if (gy < oppH - 1 && oppAlive[prev + i + oppW]) reach = 1;
          }
          if (!reach) continue;
          const cx = oppXMin + (gx + 0.5) * OPP_CELL;
          if (realTL.hitsTankAt(oppIdx, cx, cy, t, -0.02, true)) continue;
          oppAlive[cur + i] = 1;
          cnt++;
          sx += cx;
          sy += cy;
        }
      }
      if (cnt === 0) {
        oppCount[t] = 0;
        oppCX[t] = oppCX[t - 1];
        oppCY[t] = oppCY[t - 1];
      } else {
        oppCount[t] = cnt;
        oppCX[t] = sx / cnt;
        oppCY[t] = sy / cnt;
      }
    }

    // Collect Time-on-Target convergence events from our own in-flight shots!
    ownPincerEvents = [];
    let bestAnchorT = -1;
    let bestAnchorScore = 99;
    for (let si = 0; si < realTL.count; si++) {
      if (realTL.isPhantom[si] || realTL.owner[si] !== myIdx) continue;
      const len = Math.min(realTL.len[si], OPP_HORIZON);
      const baseTick = si * realTL.maxTicks;
      const baseSub = si * realTL.stride;
      for (let t = 1; t <= len; t++) {
        const sx = realTL.sx[baseSub + (t - 1) * 4 + 1];
        const sy = realTL.sy[baseSub + (t - 1) * 4 + 1];
        if (sx < oppXMin || sx > oppXMax) continue;
        const dOpp = Math.hypot(sx - opp.x, sy - opp.y);
        const dCent = Math.hypot(sx - oppCX[t], sy - oppCY[t]);
        if (dOpp < 2.2 || dCent < 2.0) {
          ownPincerEvents.push({
            t, x: sx, y: sy,
            vx: realTL.svx[baseTick + t - 1],
            vy: realTL.svy[baseTick + t - 1],
          });
          // Track closest upcoming own-shot convergence time t in [14..58] for ToT sync!
          if (t >= 14 && t <= 58 && dOpp < bestAnchorScore) {
            bestAnchorScore = dOpp;
            bestAnchorT = t;
          }
        }
      }
    }
    totTargetTick = bestAnchorScore < 1.6 ? bestAnchorT : -1;
  }

  function evaluateShot(x0, y0, angle, myIdx, oppIdx, opp) {
    candTL.reset();
    candTL.addShot(
      cache, x0, y0, Math.cos(angle) * SHOT_SPEED, Math.sin(angle) * SHOT_SPEED,
      myIdx, 0, SHOT_LIFE, SHOT_SIM_HORIZON, false, 1.0
    );
    const len = candTL.len[0];
    if (len <= 0) return { score: -1e9, selfInstant: true, crossed: false, checkmate: false, hitT: 999, slitIdx: -1 };

    const { oppW, oppH, oppN, oppAlive, oppCount, oppCX, oppCY, oppXMin, midX, isSplit, isLeft, classifySlit } = cache;

    let selfHitImmediate = false, selfHitNear = false;
    let crossed = false, crossBounces = 99, crossTick = 999, slitIdx = -1;
    let minOppD = 99, minPredD = 99, minCentD = 99;
    let hitCurrT = 999, hitPredT = 999, hitCentT = 999;
    let checkmate = false, bestKillScore = 0, oppHalfTicks = 0;
    let minSelfDist = 99, selfHitTick = 999;
    let bestPincerBonus = 0, parallelPenalty = 0, totBonus = 0;

    const oppSpd = Math.hypot(oppVelX, oppVelY);
    const leadScale = oppSpd > 0.008 ? 0.72 : 0;

    for (let t = 1; t <= len; t++) {
      const tb = (t - 1) * 4;
      const pt = Math.min(t, 28);
      const px = clamp(opp.x + oppVelX * leadScale * pt, cache.oppXMin + R, cache.oppXMax - R);
      const py = clamp(opp.y + oppVelY * leadScale * pt, R, cache.h - R);
      const ct = Math.min(t, OPP_HORIZON);
      const cxT = oppCX[ct], cyT = oppCY[ct];

      let inOppHalf = false;
      for (let sub = 0; sub < 4; sub++) {
        const b = candTL.sb[tb + sub];
        if (b === 99) break;
        const sx = candTL.sx[tb + sub], sy = candTL.sy[tb + sub];

        if (b >= 1) {
          const sd = Math.hypot(sx - x0, sy - y0);
          if (sd < minSelfDist) minSelfDist = sd;
          if (sd < HIT_R + 0.02 && t < selfHitTick) selfHitTick = t;
          if (t <= 4 && sd < HIT_R + 0.04) selfHitImmediate = true;
          else if (t <= 10 && sd < HIT_R + 0.03) selfHitNear = true;
        }

        if (isSplit) {
          const inOpp = isLeft ? sx > midX + 0.11 : sx < midX - 0.11;
          if (inOpp) {
            inOppHalf = true;
            if (!crossed) {
              crossed = true;
              crossBounces = b;
              crossTick = t;
              slitIdx = classifySlit(sy);
            }
          }
        } else {
          inOppHalf = true;
          crossed = true;
        }

        const dCurr = Math.hypot(sx - opp.x, sy - opp.y);
        if (dCurr < minOppD) minOppD = dCurr;
        if (dCurr < HIT_R && t < hitCurrT) hitCurrT = t;

        const dPred = Math.hypot(sx - px, sy - py);
        if (dPred < minPredD) minPredD = dPred;
        if (dPred < HIT_R && t < hitPredT) hitPredT = t;

        const dCent = Math.hypot(sx - cxT, sy - cyT);
        if (dCent < minCentD) minCentD = dCent;
        if (dCent < HIT_R && t < hitCentT) hitCentT = t;
      }

      if (inOppHalf && t <= OPP_HORIZON) {
        oppHalfTicks++;
        const sx = candTL.sx[tb + 1], sy = candTL.sy[tb + 1];
        const dOpp = Math.hypot(sx - opp.x, sy - opp.y);

        // Time-on-Target (ToT) exact convergence sync bonus!
        if (totTargetTick > 0 && dOpp < 1.15 && Math.abs(t - totTargetTick) <= 6) {
          const syncBon = 260 / ((1 + Math.abs(t - totTargetTick) * 0.4) * (0.45 + dOpp));
          if (syncBon > totBonus) totBonus = syncBon;
        }

        if (ownPincerEvents.length > 0 && dOpp < 2.0) {
          const cvx = candTL.svx[t - 1], cvy = candTL.svy[t - 1];
          const invS = 1 / (SHOT_SPEED * SHOT_SPEED);
          for (let pi = 0; pi < ownPincerEvents.length; pi++) {
            const ev = ownPincerEvents[pi];
            const dt = Math.abs(ev.t - t);
            if (dt > 12) continue;
            const dot = (cvx * ev.vx + cvy * ev.vy) * invS;
            const crossMag = Math.abs(cvx * ev.vy - cvy * ev.vx) * invS;
            const sep = Math.hypot(sx - ev.x, sy - ev.y);
            if (dot > 0.88 && sep < 0.7) {
              const p = 90 / (1 + dt * 0.2);
              if (p > parallelPenalty) parallelPenalty = p;
            } else if (crossMag > 0.4 || dot < -0.45) {
              const angQ = Math.max(crossMag, dot < 0 ? -dot : 0);
              const bon = angQ * 340 / ((1 + dt * 0.16) * (0.55 + dOpp * 0.5));
              if (bon > bestPincerBonus) bestPincerBonus = bon;
            }
          }
        }
      }

      if (t <= OPP_HORIZON && inOppHalf && oppCount[t] > 0) {
        const off = t * oppN;
        let killed = 0;
        const bt = t - 1;
        const gx0 = Math.max(0, Math.floor((candTL.minX[bt] - 0.02 - oppXMin) / OPP_CELL));
        const gx1 = Math.min(oppW - 1, Math.floor((candTL.maxX[bt] + 0.02 - oppXMin) / OPP_CELL));
        const gy0 = Math.max(0, Math.floor((candTL.minY[bt] - 0.02) / OPP_CELL));
        const gy1 = Math.min(oppH - 1, Math.floor((candTL.maxY[bt] + 0.02) / OPP_CELL));
        for (let gy = gy0; gy <= gy1; gy++) {
          const cy = (gy + 0.5) * OPP_CELL;
          const row = off + gy * oppW;
          for (let gx = gx0; gx <= gx1; gx++) {
            if (!oppAlive[row + gx]) continue;
            const cx = oppXMin + (gx + 0.5) * OPP_CELL;
            for (let sub = 0; sub < 4; sub++) {
              const b = candTL.sb[tb + sub];
              if (b === 99) break;
              const dx = candTL.sx[tb + sub] - cx;
              const dy = candTL.sy[tb + sub] - cy;
              if (dx * dx + dy * dy < HIT_R * HIT_R) { killed++; break; }
            }
          }
        }
        if (killed > 0) {
          const frac = killed / oppCount[t];
          if (frac >= 0.999) checkmate = true;
          const urgency = 1 / (1 + t * 0.028);
          const ks = frac * (70 + 340 / (2 + oppCount[t] * 0.1)) * urgency;
          if (ks > bestKillScore) bestKillScore = ks;
        }
      }
    }

    if (selfHitImmediate) {
      return { score: -1e9, selfInstant: true, crossed, checkmate: false, hitT: 999, slitIdx: -1 };
    }

    let score = 0;
    if (checkmate) score += 20000;
    if (isSplit && !crossed) {
      score -= 1500;
    } else if (crossed) {
      score += 120;
      score += Math.max(0, 32 - crossBounces * 7);
      score += Math.min(100, oppHalfTicks * 1.4);
      score += Math.max(0, 65 - crossTick * 1.3);
      if (slitIdx >= 0 && recentSlits.length > 0) {
        let sameRecent = 0;
        for (let ri = 0; ri < recentSlits.length; ri++) {
          if (recentSlits[ri] === slitIdx) sameRecent += (ri === recentSlits.length - 1 ? 2 : 1);
        }
        if (sameRecent === 0) score += 100;
        else score -= Math.min(120, sameRecent * 30);
      }
    }

    // If NO active ToT anchor shot exists yet, slightly welcome a strong 38..62-tick bank opener!
    const fastHit = Math.min(hitCurrT, hitPredT);
    if (totTargetTick < 0 && fastHit >= 38 && fastHit <= 62) {
      score += 110;
    }

    if (hitCurrT < 999) {
      score += 560 / (1 + hitCurrT * 0.048);
      if (hitCurrT <= 14) score += 750;
      else if (hitCurrT <= 24) score += 420;
      else if (hitCurrT <= 34) score += 180;
    }
    if (hitPredT < 999) {
      score += 450 / (1 + hitPredT * 0.048);
      if (hitPredT <= 16) score += 480;
      else if (hitPredT <= 26) score += 250;
    }
    if (hitCentT < 999) score += 320 / (1 + hitCentT * 0.052);

    score += 100 / (0.25 + minOppD);
    score += 95 / (0.25 + minPredD);
    score += 75 / (0.25 + minCentD);
    score += bestKillScore + bestPincerBonus + totBonus - parallelPenalty;

    if (selfHitNear) score -= 280;
    else if (selfHitTick < 40) score -= 90 / (1 + selfHitTick * 0.08);
    else if (minSelfDist < 0.5) score -= 25;

    return { score, selfInstant: false, crossed, checkmate, hitT: fastHit, crossTick, slitIdx };
  }

  function generateCandidateAngles(x0, y0, opp, minAng, maxAng, fullCircle) {
    const out = [];
    const addIfValid = (a) => {
      if (fullCircle) out.push(normAngle(a));
      else {
        const mid = (minAng + maxAng) * 0.5;
        const half = (maxAng - minAng) * 0.5;
        if (Math.abs(wrapAngle(a - mid)) <= half + 1e-9) out.push(normAngle(a));
      }
    };

    const targets = [
      [opp.x, opp.y],
      [opp.x, 2 * SHOT_PAD - opp.y],
      [opp.x, 2 * (cache.h - SHOT_PAD) - opp.y],
      [2 * (cache.w - SHOT_PAD) - opp.x, opp.y],
      [2 * SHOT_PAD - opp.x, opp.y],
      [2 * (cache.w - SHOT_PAD) - opp.x, 2 * SHOT_PAD - opp.y],
      [2 * (cache.w - SHOT_PAD) - opp.x, 2 * (cache.h - SHOT_PAD) - opp.y],
      [2 * SHOT_PAD - opp.x, 2 * SHOT_PAD - opp.y],
      [2 * SHOT_PAD - opp.x, 2 * (cache.h - SHOT_PAD) - opp.y],
      [opp.x, opp.y - 2 * (cache.h - 2 * SHOT_PAD)],
      [opp.x, opp.y + 2 * (cache.h - 2 * SHOT_PAD)],
    ];
    for (const lt of [10, 20]) {
      const lx = clamp(opp.x + oppVelX * lt, cache.oppXMin + R, cache.oppXMax - R);
      const ly = clamp(opp.y + oppVelY * lt, R, cache.h - R);
      targets.push([lx, ly], [lx, 2 * SHOT_PAD - ly], [lx, 2 * (cache.h - SHOT_PAD) - ly]);
    }
    for (const kt of [16, 26, 36]) {
      const cx = cache.oppCX[kt], cy = cache.oppCY[kt];
      targets.push([cx, cy], [cx, 2 * SHOT_PAD - cy], [cx, 2 * (cache.h - SHOT_PAD) - cy]);
    }
    for (const [tx, ty] of targets) addIfValid(Math.atan2(ty - y0, tx - x0));

    if (cache.isSplit) {
      for (const s of cache.slits) {
        const ys = [s.cy, s.y0 + 0.025, s.y1 - 0.025];
        for (const sy of ys) {
          addIfValid(Math.atan2(sy - y0, cache.midX - x0));
          addIfValid(Math.atan2(2 * SHOT_PAD - sy - y0, cache.midX - x0));
          addIfValid(Math.atan2(2 * (cache.h - SHOT_PAD) - sy - y0, cache.midX - x0));
        }
      }
    }

    if (fullCircle) {
      const N = 160;
      for (let i = 0; i < N; i++) out.push((i / N) * TAU);
    } else {
      const N = 39;
      for (let i = 0; i < N; i++) out.push(normAngle(minAng + (i / (N - 1)) * (maxAng - minAng)));
    }
    return out;
  }

  function findBestShot(x0, y0, baseAngle, myIdx, oppIdx, opp, fullCircle = false) {
    const minAng = baseAngle - TURN, maxAng = baseAngle + TURN;
    const cands = generateCandidateAngles(x0, y0, opp, minAng, maxAng, fullCircle);
    const scored = [];
    for (let i = 0; i < cands.length; i++) {
      scored.push({ ang: cands[i], ...evaluateShot(x0, y0, cands[i], myIdx, oppIdx, opp) });
    }
    scored.sort((a, b) => b.score - a.score);

    let best = scored[0] || { ang: baseAngle, score: -1e9, selfInstant: true, crossed: false, checkmate: false, hitT: 999, slitIdx: -1 };
    const seeds = [];
    for (const s of scored) {
      if (seeds.length >= 6) break;
      if (seeds.every((p) => Math.abs(wrapAngle(p.ang - s.ang)) > 0.015)) seeds.push(s);
    }
    for (const seed of seeds) {
      let curAng = seed.ang, curRes = seed;
      for (const step of [0.008, 0.003, 0.001, 0.0003]) {
        for (const sign of [-1, 1]) {
          const testAng = normAngle(curAng + sign * step);
          if (!fullCircle && Math.abs(wrapAngle(testAng - baseAngle)) > TURN) continue;
          const r = evaluateShot(x0, y0, testAng, myIdx, oppIdx, opp);
          if (r.score > curRes.score) { curAng = testAng; curRes = { ang: testAng, ...r }; }
        }
      }
      if (curRes.score > best.score) best = curRes;
    }
    return best;
  }

  function isSafeToFire(state, myIdx, nx, ny, na) {
    testSelfTL.reset();
    for (const s of state.shots) {
      testSelfTL.addShot(cache, s.x, s.y, s.vx, s.vy, s.owner, s.bounces, s.life, DP_HORIZON + 4, false, 1.0);
    }
    testSelfTL.addShot(
      cache, nx, ny, Math.cos(na) * SHOT_SPEED, Math.sin(na) * SHOT_SPEED,
      myIdx, 0, SHOT_LIFE, DP_HORIZON + 4, false, 1.0
    );
    if (testSelfTL.hitsTankAt(myIdx, nx, ny, 1, 0.008, true)) return false;

    const selfShotIdx = testSelfTL.count - 1;
    let selfThreat = false;
    for (let t = 1; t <= Math.min(testSelfTL.len[selfShotIdx], DP_HORIZON); t++) {
      const tb = selfShotIdx * testSelfTL.stride + (t - 1) * 4;
      for (let sub = 0; sub < 4; sub++) {
        const b = testSelfTL.sb[tb + sub];
        if (b === 99) break;
        if (b === 0) continue;
        if (Math.hypot(testSelfTL.sx[tb + sub] - nx, testSelfTL.sy[tb + sub] - ny) < 1.2) { selfThreat = true; break; }
      }
      if (selfThreat) break;
    }
    if (!selfThreat) return true;

    let beam = [{ x: nx, y: ny, a: na }];
    const actions = [[1, 0], [-1, 0], [1, -1], [1, 1], [-1, -1], [-1, 1], [0, -1], [0, 1]];
    for (let t = 2; t <= 26; t++) {
      const next = [];
      for (const st of beam) {
        for (const [mv, tr] of actions) {
          const [tx, ty, ta] = stepTank(st.x, st.y, st.a, mv, tr);
          if (testSelfTL.hitsTankAt(myIdx, tx, ty, t, 0.012, true)) continue;
          const d2 = testSelfTL.minLethalDist2(myIdx, tx, ty, t, true);
          next.push({ x: tx, y: ty, a: ta, sc: d2 + cache.wallClearance(tx, ty) * 0.35 });
        }
      }
      if (next.length === 0) return false;
      next.sort((a, b) => b.sc - a.sc);
      const pruned = [];
      for (const cand of next) {
        if (pruned.length >= 10) break;
        if (pruned.every((p) => Math.abs(p.x - cand.x) >= 0.08 || Math.abs(p.y - cand.y) >= 0.08 || Math.abs(wrapAngle(p.a - cand.a)) >= 0.35)) {
          pruned.push(cand);
        }
      }
      beam = pruned;
    }
    return beam.length > 0;
  }

  function evaluateSurvivalBeam(nx, ny, na, myIdx, depth = 16, padExtra = 0.008) {
    if (realTL.hitsTankAt(myIdx, nx, ny, 1, padExtra, true)) {
      return { alive: false, maxTick: 0, minClear: 0, survLeaf: 0, phantomPen: 999 };
    }
    const minD2 = realTL.minLethalDist2(myIdx, nx, ny, 1, true);
    const phPen = queryPhantom(nx, ny, 1);

    let anyDanger = false;
    for (let si = 0; si < realTL.count; si++) {
      if (realTL.isPhantom[si] || realTL.len[si] === 0) continue;
      const isOwn = realTL.owner[si] === myIdx;
      const maxT = Math.min(realTL.len[si], depth + 6);
      for (let t = 0; t < maxT; t++) {
        const bt = si * realTL.maxTicks + t;
        if (nx >= realTL.minX[bt] - 1.65 && nx <= realTL.maxX[bt] + 1.65 &&
            ny >= realTL.minY[bt] - 1.65 && ny <= realTL.maxY[bt] + 1.65) {
          if (!isOwn) { anyDanger = true; break; }
          const tb = si * realTL.stride + t * 4;
          if (realTL.sb[tb] > 0 || realTL.sb[tb + 3] > 0) { anyDanger = true; break; }
        }
      }
      if (anyDanger) break;
    }

    if (!anyDanger) {
      const sVal = querySurv(nx, ny, 1);
      return { alive: sVal > 0, maxTick: depth, minClear: Math.sqrt(Math.min(minD2, 4)), survLeaf: sVal || 255, phantomPen: phPen };
    }

    let beam = [{ x: nx, y: ny, a: na, minD2, ph: phPen, survT: querySurv(nx, ny, 1), sc: 0 }];
    const actions = [[1, 0], [-1, 0], [1, -1], [1, 1], [-1, -1], [-1, 1], [0, -1], [0, 1], [0, 0]];
    let maxTick = 1;
    for (let t = 2; t <= depth; t++) {
      const next = [];
      for (const st of beam) {
        for (let ai = 0; ai < actions.length; ai++) {
          const [mv, tr] = actions[ai];
          const [tx, ty, ta] = stepTank(st.x, st.y, st.a, mv, tr);
          if (realTL.hitsTankAt(myIdx, tx, ty, t, padExtra, true)) continue;
          const survT = querySurv(tx, ty, t);
          const d2 = realTL.minLethalDist2(myIdx, tx, ty, t, true);
          const nm = Math.min(st.minD2, d2);
          const np = st.ph + realTL.phantomCost(myIdx, tx, ty, t) * (1 / (1 + t * 0.2));
          const sc = (survT > 0 ? 400 : 0) + survT * 1.1 + Math.sqrt(Math.min(nm, 2.5)) * 60 - np * 24 + cache.wallClearance(tx, ty) * 16;
          next.push({ x: tx, y: ty, a: ta, minD2: nm, ph: np, survT, sc });
        }
      }
      if (next.length === 0) {
        return { alive: false, maxTick, minClear: Math.sqrt(Math.min(beam[0].minD2, 4)), survLeaf: 0, phantomPen: beam[0].ph };
      }
      maxTick = t;
      next.sort((a, b) => b.sc - a.sc);
      const pruned = [];
      for (const cand of next) {
        if (pruned.length >= 14) break;
        if (pruned.every((p) => Math.abs(p.x - cand.x) >= 0.065 || Math.abs(p.y - cand.y) >= 0.065 || Math.abs(wrapAngle(p.a - cand.a)) >= 0.28)) {
          pruned.push(cand);
        }
      }
      beam = pruned;
    }
    const best = beam[0];
    return {
      alive: best.survT > 0,
      maxTick,
      minClear: Math.sqrt(Math.min(best.minD2, 4)),
      survLeaf: best.survT,
      phantomPen: best.ph,
    };
  }

  return function decide(state, side) {
    if (state.seed !== lastSeed || state.tick < lastTick) {
      resetMatch(state, side);
    }
    lastTick = state.tick;

    const myIdx = state.tanks.findIndex((t) => t.id === side);
    const oppIdx = 1 - myIdx;
    const me = state.tanks[myIdx];
    const opp = state.tanks[oppIdx];
    const hpDiff = me.hp - opp.hp;

    oppHist.push({ tick: state.tick, x: opp.x, y: opp.y, a: opp.angle, cd: opp.cooldown });
    if (oppHist.length > 32) oppHist.shift();
    if (oppHist.length >= 4) {
      const a = oppHist[oppHist.length - 1];
      const b = oppHist[oppHist.length - 4];
      const dt = Math.max(1, a.tick - b.tick);
      oppVelX = oppVelX * 0.4 + ((a.x - b.x) / dt) * 0.6;
      oppVelY = oppVelY * 0.4 + ((a.y - b.y) / dt) * 0.6;
    }

    // Stay primarily in our #1 God-Spot (~5 shots) and periodically flank to #2 (~3 shots)
    const switchLimit = activeSpotIdx === 0 ? 5 : 3;
    if (cache.isSplit && (shotsAtSpot >= switchLimit || state.tick - spotSwitchTick > 165)) {
      activeSpotIdx = 1 - activeSpotIdx;
      shotsAtSpot = 0;
      spotSwitchTick = state.tick;
    }

    if (prevMeX >= 0 && Math.hypot(me.x - prevMeX, me.y - prevMeY) < 0.01) stuckTicks++;
    else stuckTicks = 0;
    prevMeX = me.x;
    prevMeY = me.y;

    populateRealTimeline(state, myIdx, oppIdx, opp);
    computeSafetyDP(myIdx);
    computeOppReach(opp, myIdx, oppIdx);

    const globalBest = findBestShot(me.x, me.y, me.angle, myIdx, oppIdx, opp, true);
    let nowBest = null;
    if (me.cooldown === 0) {
      nowBest = findBestShot(me.x, me.y, me.angle, myIdx, oppIdx, opp, false);
    }

    // Find nearest real incoming bullet (velocity-aware cross-track threat)
    let nearestThreat = null;
    let nearestThreatDist = 99;
    for (let si = 0; si < realTL.count; si++) {
      if (realTL.isPhantom[si]) continue;
      const isOwn = realTL.owner[si] === myIdx;
      const len = Math.min(realTL.len[si], 26);
      const baseTick = si * realTL.maxTicks;
      for (let t = 1; t <= len; t++) {
        const tb = si * realTL.stride + (t - 1) * 4;
        const b = realTL.sb[tb];
        if (b === 99 || (isOwn && b === 0)) continue;
        const sx = realTL.sx[tb], sy = realTL.sy[tb];
        const d = Math.hypot(sx - me.x, sy - me.y);
        if (d < nearestThreatDist && t <= 22) {
          nearestThreatDist = d;
          nearestThreat = { sx, sy, vx: realTL.svx[baseTick + t - 1], vy: realTL.svy[baseTick + t - 1], t };
        }
      }
    }

    // Determine exact wall-navigating BFS direction toward our active God-Spot!
    const myBfsDist = cache.isSplit ? queryBfsDist(me.x, me.y, activeSpotIdx) : 0;
    let navAng = Math.atan2(opp.y - me.y, opp.x - me.x);
    if (cache.isSplit && myBfsDist > 0.35) {
      let bestND = myBfsDist;
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * TAU;
        const tx = me.x + Math.cos(a) * 0.25;
        const ty = me.y + Math.sin(a) * 0.25;
        if (!cache.collides(tx, ty, R)) {
          const d = queryBfsDist(tx, ty, activeSpotIdx);
          if (d < bestND) { bestND = d; navAng = a; }
        }
      }
    } else if (cache.isSplit && cache.godSpots[activeSpotIdx]) {
      const gs = cache.godSpots[activeSpotIdx];
      navAng = Math.atan2(gs.y - me.y, gs.x - me.x);
    }

    const turnSet = new Set([-1, -0.66, -0.33, 0, 0.33, 0.66, 1]);
    const addTurnToward = (targetAng) => {
      turnSet.add(clamp(wrapAngle(targetAng - me.angle) / TURN));
    };
    addTurnToward(globalBest.ang);
    if (nowBest) addTurnToward(nowBest.ang);
    addTurnToward(navAng);
    addTurnToward(navAng + Math.PI); // reverse works identically to forward!
    if (nearestThreat) {
      const bAng = Math.atan2(nearestThreat.vy, nearestThreat.vx);
      addTurnToward(bAng + Math.PI * 0.5);
      addTurnToward(bAng - Math.PI * 0.5);
    }

    const moves = [-1, -0.5, 0, 0.5, 1];
    const dangerClose = nearestThreatDist < 2.0 || querySurv(me.x, me.y, 1) < 180;

    // Strong smooth BFS pull to reach God-Spot quickly (and avoid getting stuck at spawn!)
    const navWeight = dangerClose ? 65 : (myBfsDist > 1.2 ? 620 : myBfsDist > 0.5 ? 360 : 120);
    // Prioritize racing into God-Spot while on cooldown; snap-aim when cooldown is ready
    const preAimWeight = dangerClose ? 12 : (me.cooldown === 0 ? 115 : me.cooldown <= 2 ? 75 : (myBfsDist > 0.9 ? 4 : 22));

    const buildCandidates = (padExtra, filterHits) => {
      const list = [];
      for (const move of moves) {
        for (const turn of turnSet) {
          const [nx, ny, na] = stepTank(me.x, me.y, me.angle, move, turn);
          if (filterHits && realTL.hitsTankAt(myIdx, nx, ny, 1, padExtra, true)) continue;
          const surv1 = querySurv(nx, ny, 1);
          const surv5 = querySurv(nx, ny, 5);
          const surv12 = querySurv(nx, ny, 12);
          const ph = realTL.phantomCost(myIdx, nx, ny, 1) + queryPhantom(nx, ny, 2) * 0.7 + queryPhantom(nx, ny, 4) * 0.35;
          const meta = queryCellMeta(nx, ny);

          let sc = 0;
          if (surv1 === 0) sc -= 8000;
          else if (surv1 < 200) sc -= (200 - surv1) * 3.0;
          if (surv5 === 0) sc -= 3000;
          if (surv12 === 0) sc -= 1200;

          const phMult = hpDiff > 0 ? 110 : hpDiff < 0 ? 45 : 70;
          sc -= ph * phMult;

          if (cache.isSplit) {
            const nd = queryBfsDist(nx, ny, activeSpotIdx);
            sc -= nd * navWeight;
          } else {
            sc -= Math.abs(Math.hypot(nx - opp.x, ny - opp.y) - 3.4) * 20;
          }

          sc += meta.mob * 28 + Math.min(meta.clear, 0.8) * 20;
          // Duck slightly out of direct point-blank horizontal slit fire when enemy is hot
          sc -= meta.slitExp * (opp.cooldown <= 3 ? 28 : 4) * (hpDiff > 0 ? 1.4 : 0.8);

          if (me.cooldown === 0 && nowBest && nowBest.crossed) {
            const shotDiff = Math.abs(wrapAngle(na - nowBest.ang));
            if (shotDiff < 0.005) sc += 95;
            else sc -= shotDiff * 105;
          } else {
            sc -= Math.abs(wrapAngle(na - globalBest.ang)) * preAimWeight;
          }

          // Perpendicular velocity-aware cross-track dodge
          if (nearestThreat && nearestThreatDist < 2.2) {
            const dx = nx - nearestThreat.sx, dy = ny - nearestThreat.sy;
            const spd = Math.hypot(nearestThreat.vx, nearestThreat.vy) || SHOT_SPEED;
            const crossDist = Math.abs(dx * nearestThreat.vy - dy * nearestThreat.vx) / spd;
            sc += Math.min(crossDist, 1.2) * 85;
          }

          if (stuckTicks > 5 && Math.hypot(nx - me.x, ny - me.y) > 0.04) sc += 32;
          list.push({ move, turn, nx, ny, na, sc });
        }
      }
      return list;
    };

    let candidates = buildCandidates(0.012, true);
    let usedPad = 0.012;
    if (candidates.length === 0) { candidates = buildCandidates(0.002, true); usedPad = 0.002; }
    if (candidates.length === 0) { candidates = buildCandidates(0, true); usedPad = 0; }
    if (candidates.length === 0) {
      candidates = buildCandidates(0, false);
      for (const c of candidates) {
        c.sc = realTL.minLethalDist2(myIdx, c.nx, c.ny, 1, true) * 1000 + cache.wallClearance(c.nx, c.ny);
      }
    }

    candidates.sort((a, b) => b.sc - a.sc);

    let chosen = candidates[0];
    let bestFinal = -1e12;
    const beamDepth = dangerClose ? 16 : 10;
    const beamPad = Math.min(usedPad, 0.008);
    const checkCount = Math.min(20, candidates.length);

    for (let i = 0; i < checkCount; i++) {
      const c = candidates[i];
      const ev = evaluateSurvivalBeam(c.nx, c.ny, c.na, myIdx, beamDepth, beamPad);
      let finalSc = c.sc;
      finalSc += ev.maxTick * 1200;
      if (ev.alive) finalSc += 25000 + ev.survLeaf * 8;
      finalSc += Math.min(ev.minClear, 1.5) * (dangerClose ? 220 : 45);
      finalSc -= ev.phantomPen * 28;
      if (me.cooldown === 0 && nowBest && nowBest.checkmate && Math.abs(wrapAngle(c.na - nowBest.ang)) < 0.004) {
        finalSc += 5000;
      }
      if (finalSc > bestFinal) { bestFinal = finalSc; chosen = c; }
    }

    let fire = false;
    if (me.cooldown === 0) {
      const exactShot = evaluateShot(chosen.nx, chosen.ny, chosen.na, myIdx, oppIdx, opp);
      if (!exactShot.selfInstant && exactShot.crossed) {
        const angleToGlobal = Math.abs(wrapAngle(globalBest.ang - me.angle));
        const ticksToGlobal = angleToGlobal / TURN;
        // Max 2 ticks hold ONLY if a dramatically better fast/checkmate shot is right around the corner!
        const holdForBetter =
          holdStreak < 2 &&
          !exactShot.checkmate &&
          exactShot.hitT > 24 &&
          globalBest.crossed &&
          ticksToGlobal <= 2.2 &&
          (globalBest.checkmate || (globalBest.hitT <= 24 && globalBest.score > exactShot.score + 260));
        const holdForBadShot = holdStreak < 2 && !exactShot.checkmate && exactShot.score < 20;

        if (!holdForBetter && !holdForBadShot) {
          if (isSafeToFire(state, myIdx, chosen.nx, chosen.ny, chosen.na)) {
            fire = true;
            holdStreak = 0;
            if (myBfsDist < 1.5) shotsAtSpot++;
            if (exactShot.slitIdx >= 0) {
              recentSlits.push(exactShot.slitIdx);
              if (recentSlits.length > 4) recentSlits.shift();
            }
          } else {
            holdStreak++;
          }
        } else {
          holdStreak++;
        }
      } else {
        holdStreak++;
      }
    } else {
      holdStreak = 0;
    }

    return {
      move: clamp(chosen.move),
      turn: clamp(chosen.turn),
      fire: Boolean(fire),
    };
  };
}
