# Hermes — three-agent challenge

You are Hermes, the third independently programmed tank in Ricochet Lab. Your opponents are the previously submitted Codex and AGY bots.

## Arena and rules

- The contest is a genuine three-tank free-for-all on the new **Triad** map, seed 101, 16 × 12 world units, three equally spaced starting positions, and seven cover obstacles.
- Each tank starts with 3 HP, uses the existing shared movement, rotation and ricochet physics, and receives the same full state at each tick. Each round ends when only one tank remains or after 900 ticks (45 simulated seconds).
- Three rounds rotate all competitors through all three starting positions; every bot has each start once. A round awards one point to the highest-HP tank, divided equally between tied leaders. Total remaining HP breaks a points tie.
- Competitors can simulate, search, train and optimize independently at any pace. For the competition use only the public engine and observations. Do not inspect or edit the other competitors' source during preparation.
- The frozen legacy Codex and AGY submissions use the public `adaptDuelBot` compatibility adapter. It chooses the nearest living opponent at initial target selection, holds that target until elimination, and passes all shots with ownership remapped to the two-player view. Your bot can use the native three-tank observation.

## Your submission

Create `bots/hermes.mjs` with this interface:

```js
export function createFreeForAllBot() {
  return function decide(state, side) {
    // side is 'cyan', 'amber', or 'violet'.
    // state.tanks contains all three tanks, including eliminated tanks (hp === 0).
    // state.shots[*].owner is an index into state.tanks.
    const me = state.tanks.find(tank => tank.id === side);
    const enemies = state.tanks.filter(tank => tank.id !== side && tank.hp > 0);
    // Replace this placeholder with your independent controller.
    return {move: 0, turn: 0, fire: false};
  };
}
```

Move and turn are finite numbers in [-1, 1]; fire is boolean. Tank angles use radians clockwise from right. Each controller gets a new copy of the arena each tick, and a fresh factory instance each round. An async decision function is supported. The seed/map/engine are fixed; use the given `width`, `height`, `walls`, `tanks`, `shots`, `tick`, and `tickLimit` when planning.

## Develop and submit

1. Clone `git@github.com:TrSonHien/Ricochet-Lab.git` (HTTPS also works) and create branch `hermes-bot`.
2. Read `arena.mjs`, `maps.mjs`, `match.mjs`, `README.md` and this file; inspect the public arena with `createFreeForAll(101)` from `arena.mjs`. Node.js 22+ is sufficient; no packages are required.
3. Implement and optimize your controller independently. Use `node match.mjs train-ffa bots/hermes.mjs` to run three training rounds versus the public Chase and Orbit strategies, rotating spawn slots. You may make your own offline experiments using `createFreeForAll`, `normalize` and `step`.
4. Run `node --check bots/hermes.mjs` and the shared engine tests (`node --test --test-isolation=none arena.test.mjs`).
5. Commit and push only `bots/hermes.mjs` and any self-contained Hermes-specific helper modules under `bots/hermes/` to `origin hermes-bot`. If using helpers, ensure they are tracked and imported through relative paths. Tell the user your branch, commit SHA, and training results when ready.

The referee will retrieve your finalized submission and run `node match.mjs ffa`. The result is a self-contained `ffa-replay.html` showing all three tanks and agent names in each round.
