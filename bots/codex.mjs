const TAU = Math.PI * 2;
const TURN = .18, SPEED = .098, RADIUS = .24, SHOT_RADIUS = .036;
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const angleDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const bearing = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);

function blocked(arena, x, y, pad) {
  return x < pad || x > arena.width - pad || y < pad || y > arena.height - pad ||
    arena.walls.some(w => x > w.x - pad && x < w.x + w.w + pad && y > w.y - pad && y < w.y + w.h + pad);
}
function moveTank(arena, tank, move, turn) {
  const angle = tank.angle + TURN * turn;
  let { x, y } = tank;
  const dx = Math.cos(angle) * move * SPEED, dy = Math.sin(angle) * move * SPEED;
  if (!blocked(arena, x + dx, y, RADIUS)) x += dx;
  if (!blocked(arena, x, y + dy, RADIUS)) y += dy;
  return { x, y, angle };
}
function traceShot(arena, shot, ticks, visit) {
  let { x, y, vx, vy, bounces, life } = shot;
  for (let tick = 1; tick <= ticks && --life > 0; tick++) {
    for (let sub = 0; sub < 4; sub++) {
      let bounced = false;
      if (blocked(arena, x + vx / 4, y, SHOT_RADIUS)) { vx *= -1; bounced = true; }
      else x += vx / 4;
      if (blocked(arena, x, y + vy / 4, SHOT_RADIUS)) { vy *= -1; bounced = true; }
      else y += vy / 4;
      if (bounced && ++bounces > 4) return;
      if (visit(x, y, tick, bounces)) return;
    }
  }
}
function predictEnemy(arena, enemy, previous) {
  const vx = previous ? enemy.x - previous.x : 0, vy = previous ? enemy.y - previous.y : 0;
  const positions = [];
  let x = enemy.x, y = enemy.y;
  for (let t = 0; t < 100; t++) {
    if (t && t < 26) {
      if (!blocked(arena, x + vx, y, RADIUS)) x += vx;
      if (!blocked(arena, x, y + vy, RADIUS)) y += vy;
    }
    positions.push({ x, y });
  }
  return positions;
}
function firingGaps(arena) {
  const center = arena.width / 2;
  const walls = arena.walls.filter(w => w.x <= center && w.x + w.w >= center)
    .sort((a, b) => a.y - b.y);
  const gaps = [];
  let last = 0;
  for (const wall of walls) {
    if (wall.y - last > SHOT_RADIUS * 2 + .01) gaps.push([last + SHOT_RADIUS, wall.y - SHOT_RADIUS]);
    last = Math.max(last, wall.y + wall.h);
  }
  if (arena.height - last > SHOT_RADIUS * 2 + .01) gaps.push([last + SHOT_RADIUS, arena.height - SHOT_RADIUS]);
  return gaps;
}
function shotScore(arena, me, enemy, predictions, angle) {
  const delay = Math.ceil(Math.abs(angleDiff(angle, me.angle)) / TURN);
  let chance = 0, selfRisk = 0, crossed = false;
  traceShot(arena, { x: me.x, y: me.y, vx: Math.cos(angle) * .26, vy: Math.sin(angle) * .26, bounces: 0, life: 135 }, 85,
    (x, y, tick, bounces) => {
      const target = predictions[Math.min(predictions.length - 1, tick + delay)];
      const d = Math.hypot(x - target.x, y - target.y);
      const stationary = Math.hypot(x - enemy.x, y - enemy.y);
      const probability = (.75 * Math.exp(-d * d / .22) + .25 * Math.exp(-stationary * stationary / .20)) / (1 + tick * .021);
      chance = Math.max(chance, probability);
      if ((x - arena.width / 2) * (me.x - arena.width / 2) < 0) crossed = true;
      if (bounces && Math.hypot(x - me.x, y - me.y) < .31) {
        selfRisk = Math.max(selfRisk, tick <= 12 ? 1 : .15);
        if (tick <= 6) return true;
      }
      return chance > .72 && tick < 16;
    });
  return chance + (crossed ? .005 : 0) - selfRisk * .65 - delay * .004;
}
function findShot(arena, me, enemy, predictions, gaps) {
  const angles = [me.angle, bearing(me, enemy), bearing(me, predictions[Math.min(50, Math.round(distance(me, enemy) / .26))])];
  for (let i = 0; i < 48; i++) angles.push(i * TAU / 48);
  const center = arena.width / 2;
  for (const [low, high] of gaps) {
    for (let i = 0; i <= 4; i++) {
      const y = low + (high - low) * i / 4;
      for (const imageY of [y, -y, 2 * arena.height - y]) angles.push(bearing(me, { x: center, y: imageY }));
    }
  }
  let best = { angle: me.angle, score: -Infinity };
  for (const angle of angles) {
    const score = shotScore(arena, me, enemy, predictions, angle);
    if (score > best.score) best = { angle, score };
  }
  const coarse = best.angle;
  for (let i = -4; i <= 4; i++) {
    const angle = coarse + i * .012;
    const score = shotScore(arena, me, enemy, predictions, angle);
    if (score > best.score) best = { angle, score };
  }
  return best;
}

// A compact grid supports pathfinding through the narrow passages beside the center walls.
function buildNavigation(arena) {
  const spacing = .15, cols = Math.ceil(arena.width / spacing), rows = Math.ceil(arena.height / spacing);
  const nodes = Array.from({ length: cols * rows }, (_, i) => ({ x: (i % cols + .5) * spacing, y: (Math.floor(i / cols) + .5) * spacing }));
  const passable = nodes.map(node => !blocked(arena, node.x, node.y, RADIUS + .012));
  function nearest(point) {
    let best = -1, d = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      if (!passable[i]) continue;
      const squared = (nodes[i].x - point.x) ** 2 + (nodes[i].y - point.y) ** 2;
      if (squared < d) { best = i; d = squared; }
    }
    return best;
  }
  function directions(target) {
    const root = nearest(target), next = new Int32Array(nodes.length).fill(-1);
    if (root < 0) return next;
    next[root] = root;
    const queue = [root];
    for (let index = 0; index < queue.length; index++) {
      const i = queue[index], row = Math.floor(i / cols), col = i % cols;
      for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]) {
        const x = col + dx, y = row + dy, j = y * cols + x;
        if (x < 0 || x >= cols || y < 0 || y >= rows || !passable[j] || next[j] !== -1) continue;
        if (dx && dy && (!passable[row * cols + x] || !passable[y * cols + col])) continue;
        next[j] = i;
        queue.push(j);
      }
    }
    return next;
  }
  function waypoint(me, target, next) {
    let i = nearest(me);
    if (i < 0 || next[i] < 0) return target;
    for (let k = 0; k < 4 && next[i] !== i; k++) {
      const nextNode = nodes[next[i]];
      let clear = true;
      for (let fraction = .2; fraction <= 1; fraction += .2) {
        if (blocked(arena, me.x + (nextNode.x - me.x) * fraction, me.y + (nextNode.y - me.y) * fraction, RADIUS + .005)) { clear = false; break; }
      }
      if (!clear) break;
      i = next[i];
    }
    return distance(me, target) < .4 ? target : nodes[i];
  }
  return { directions, waypoint };
}
function dangerPaths(arena, index) {
  const paths = Array.from({ length: 19 }, () => []);
  for (const shot of arena.shots) {
    traceShot(arena, shot, 18, (x, y, tick, bounces) => {
      if (shot.owner !== index || bounces) paths[tick].push({ x, y });
    });
  }
  return paths;
}
function chooseMovement(arena, me, goal, shot, index) {
  const paths = dangerPaths(arena, index);
  const attack = shot.score > .13 && me.cooldown <= 9;
  const moveBearing = bearing(me, goal);
  const travelAngle = Math.abs(angleDiff(moveBearing, me.angle)) < Math.PI / 2 ? moveBearing : moveBearing + Math.PI;
  const desired = attack ? shot.angle : travelAngle;
  let beam = [{ tank: me, cost: 0, action: null }];
  const heading = (target, t) => clamp(angleDiff(target, t.angle) / TURN, -1, 1);
  for (let start = 0; start < 18; start += 3) {
    const choices = [];
    for (const node of beam) {
      const t = node.tank;
      const turnOptions = [...new Set([-1, 0, 1, heading(desired, t), heading(travelAngle, t)])];
      for (const turn of turnOptions) for (const move of [-1, 0, 1]) {
        let next = t, cost = node.cost;
        for (let sub = 1; sub <= 3; sub++) {
          const activeTurn = start === 0 && sub === 1 ? turn : turn === heading(desired, t) ? heading(desired, next) : turn;
          const old = next;
          next = moveTank(arena, next, move, activeTurn);
          let closest = Infinity;
          for (const p of paths[start + sub]) closest = Math.min(closest, (next.x - p.x) ** 2 + (next.y - p.y) ** 2);
          if (closest < .276 ** 2) cost += 100;
          else if (closest < .55 ** 2) cost += (.55 - Math.sqrt(closest)) * 6;
          if (move && distance(old, next) < .015) cost += .035;
          const progress = distance(old, goal) - distance(next, goal);
          cost -= progress * (attack ? .30 : 2.9);
          if (attack) cost += .06 * Math.abs(angleDiff(shot.angle, next.angle));
          else cost += .008 * Math.abs(angleDiff(travelAngle, next.angle));
        }
        choices.push({ tank: next, cost, action: node.action ?? { move, turn } });
      }
    }
    choices.sort((a, b) => a.cost - b.cost);
    // Keep equivalent trajectories from crowding out alternatives.
    const seen = new Set();
    beam = [];
    for (const choice of choices) {
      const key = `${Math.round(choice.tank.x * 12)},${Math.round(choice.tank.y * 12)},${Math.round(Math.sin(choice.tank.angle) * 8)},${Math.round(Math.cos(choice.tank.angle) * 8)}`;
      if (seen.has(key)) continue;
      seen.add(key); beam.push(choice);
      if (beam.length >= 12) break;
    }
  }
  return beam[0].action;
}

export function createBot() {
  let navigation, gaps, previousEnemy, target, directions, aim, lastAim = -Infinity, lastGoal = -Infinity;
  return function decide(arena, side) {
    const index = side === 'cyan' ? 0 : 1;
    const me = arena.tanks[index], enemy = arena.tanks[1 - index];
    if (!navigation) { navigation = buildNavigation(arena); gaps = firingGaps(arena); }
    const predictions = predictEnemy(arena, enemy, previousEnemy);
    previousEnemy = enemy;
    if (!target || arena.tick - lastGoal >= 36) {
      const center = arena.width / 2, sign = index === 0 ? -1 : 1;
      const sites = gaps.map(([low, high]) => ({x: center + sign * .46, y: clamp((low + high) / 2, .27, arena.height - .27)}));
      // Interior firing lanes avoid trapping the tank against the outer border.
      const interiorSites = sites.filter(site => site.y > .5 && site.y < arena.height - .5);
      const options = interiorSites.length ? interiorSites : sites;
      target = options.reduce((best, site) => {
        const score = .65 * distance(me, site) + Math.abs(enemy.y - site.y);
        return !best || score < best.score ? { site, score } : best;
      }, null)?.site ?? enemy;
      directions = navigation.directions(target);
      lastGoal = arena.tick;
    }
    if (!aim || arena.tick - lastAim >= 3 || me.cooldown <= 1) {
      aim = findShot(arena, me, enemy, predictions, gaps);
      lastAim = arena.tick;
    }
    const waypoint = navigation.waypoint(me, target, directions);
    const action = chooseMovement(arena, me, waypoint, aim, index);
    const next = moveTank(arena, me, action.move, action.turn);
    const actual = shotScore(arena, next, enemy, predictions, next.angle);
    action.fire = me.cooldown <= 1 && actual > .075 && (actual >= aim.score * .74 || actual > .38);
    return action;
  };
}
