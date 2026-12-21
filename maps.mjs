// Public map catalog. Classic uses the original generator in arena.mjs.
export const MAPS = Object.freeze([
  { id: 'classic', name: 'Classic', width: 11, height: 7, tickLimit: 600, description: 'Original seeded ricochet arena.' },
  { id: 'open', name: 'Open Range', width: 12, height: 8, tickLimit: 600, description: 'Wide firing lanes and four cover pillars.' },
  { id: 'crossroads', name: 'Crossroads', width: 16, height: 10, tickLimit: 900, description: 'Crossfire lanes with staggered short walls.' },
  { id: 'foundry', name: 'Foundry', width: 20, height: 14, tickLimit: 1200, description: 'Dense cover, long walls and multiple flanking routes.' },
  { id: 'labyrinth', name: 'Labyrinth', width: 26, height: 18, tickLimit: 1800, description: 'Seeded maze with interconnected corridors and loops.' },
  { id: 'megacity', name: 'Megacity', width: 34, height: 24, tickLimit: 2400, description: 'Large seeded urban maze with many branching routes.' }
].map(Object.freeze));

function symmetricWalls(width, height, rectangles) {
  return rectangles.flatMap(([x, y, w, h]) => [
    { x, y, w, h }, { x: width - x - w, y: height - y - h, w, h }
  ]);
}

const fixedLayouts = {
  open: [
    [4.05, 1.6, .55, 1.35], [4.05, 5.05, .55, 1.35]
  ],
  crossroads: [
    [3.2, 1.6, .28, 2.4], [3.2, 6, .28, 2.4],
    [5.3, 3.1, 2.2, .28], [5.3, 6.62, 2.2, .28],
    [7.85, .9, .3, 2.3]
  ],
  foundry: [
    [2.8, 1.5, .3, 3.1], [2.8, 8.6, .3, 3.9],
    [5, 2.1, 2.8, .3], [5, 4.2, .3, 3.7], [5, 10.1, 3.4, .3],
    [7.1, 5.25, 2.2, .3], [7.1, 8.45, .3, 2.0],
    [9.85, 1.1, .3, 3.1], [9.85, 5.6, .3, 1.85],
    [1.5, 6.6, 1.6, .3], [8.2, 12, 1.4, .3]
  ]
};

function mazeWalls(width, height, columns, rows, seed, loopChance) {
  const cellWidth = width / columns, cellHeight = height / rows;
  const count = columns * rows, thickness = .26;
  let randomState = seed >>> 0;
  const random = () => (randomState = (Math.imul(1664525, randomState) + 1013904223) >>> 0) / 4294967296;
  const edges = [];
  const seen = new Set();
  // Pair every internal edge with its 180-degree rotation. Both players get
  // equivalent corridors, including in the randomly generated layouts.
  function addEdge(a, b, wall) {
    const key = `${a}:${b}`;
    if (seen.has(key)) return;
    const opposite = [count - 1 - b, count - 1 - a];
    const pairKey = opposite.join(':');
    seen.add(key); seen.add(pairKey);
    const group = [{ a, b, wall }];
    if (key !== pairKey) group.push({ a: opposite[0], b: opposite[1], wall: {
      x: width - wall.x - wall.w, y: height - wall.y - wall.h, w: wall.w, h: wall.h
    }});
    edges.push({ group, order: random(), open: false });
  }
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    const cell = row * columns + column;
    if (column + 1 < columns) {
      const y = Math.max(0, row * cellHeight - thickness / 2);
      const bottom = Math.min(height, (row + 1) * cellHeight + thickness / 2);
      addEdge(cell, cell + 1, { x: (column + 1) * cellWidth - thickness / 2, y, w: thickness, h: bottom - y });
    }
    if (row + 1 < rows) {
      const x = Math.max(0, column * cellWidth - thickness / 2);
      const right = Math.min(width, (column + 1) * cellWidth + thickness / 2);
      addEdge(cell, cell + columns, { x, y: (row + 1) * cellHeight - thickness / 2, w: right - x, h: thickness });
    }
  }
  // Kruskal's algorithm with paired openings guarantees a path between any
  // two cells, then additional openings create alternate routes and loops.
  const parent = Array.from({ length: count }, (_, i) => i);
  function root(i) {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  }
  for (const edge of edges.sort((a, b) => a.order - b.order)) {
    if (edge.group.some(({a, b}) => root(a) !== root(b))) {
      edge.open = true;
      for (const {a, b} of edge.group) parent[root(a)] = root(b);
    }
  }
  return edges.flatMap(({group, open}) => open || random() < loopChance ? [] : group.map(edge => edge.wall));
}

export function buildMap(id, seed) {
  const map = MAPS.find(candidate => candidate.id === id);
  if (!map || id === 'classic') throw new RangeError(`Unknown custom map: ${id}`);
  const {width, height, tickLimit} = map;
  let walls, spawnX = 1.1;
  if (id === 'labyrinth') {
    walls = mazeWalls(width, height, 11, 7, seed, .22);
    spawnX = width / 22;
  } else if (id === 'megacity') {
    walls = mazeWalls(width, height, 15, 11, seed, .14);
    spawnX = width / 30;
  } else {
    walls = symmetricWalls(width, height, fixedLayouts[id]);
  }
  return { map: id, width, height, tickLimit, walls, spawnX, spawnY: height / 2 };
}
