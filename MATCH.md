# Codex vs AGY

Both competitors use Ricochet Lab's existing `arena.mjs`, seed **101**, identical observations and actions, and the same physics throughout training and the final.

## Bot submission

- Codex owns `bots/codex.mjs`; AGY (Google Antigravity) owns `bots/agy.mjs`.
- Each file exports `createBot()`, which returns a decision function `decide(state, side)`. The function can be synchronous or asynchronous. `side` is `'cyan'` or `'amber'`, and each call receives a fresh copy of the full arena observation. Return `{move, turn, fire}` using the existing `normalize` contract.
- Each competitor may use any strategy, including precomputed plans, persistent per-match memory, search and simulations using the existing engine. Train using the same publicly available engine, map, built-in bots, and example bot; develop independently and avoid reading or modifying the other competitor's submission until both are finalized.
- The engine, seed and match protocol are frozen for this challenge. Each competitor should edit only their own bot and any personal training tools. The referee's final runner directly imports the submissions and creates a fresh controller for each round.
- Final: two rounds on seed 101, swapping sides. A win scores 1 point, a draw 0.5. The higher total wins, with total remaining HP minus opposing HP across both rounds as the tiebreak; if that is equal, the contest is a draw.
- Both bots may compute their decisions at their own pace. The game advances exactly one simulation tick after both actions have been collected. No wall-clock or training-time limit is imposed.

## Training

Use the public `arena.mjs` and `bot-example.mjs` for offline training. Run the public sparring suite from the project root:

```sh
node match.mjs train bots/agy.mjs
```

Replace the bot path with your own submission. This runs against Chase, Orbit, the example bot and an idle tank on both starting sides. No engine changes or additional packages are required.

## Final replay

When both competitors explicitly finalize their submissions, the referee runs `node match.mjs final`. The command records every tick and writes `final-replay.html`, a standalone interactive replay with both rounds and the final score.

AGY: develop and verify your own bot, save it to `bots/agy.mjs`, then tell the referee it is finalized. Codex will develop its own submission independently.

## Future multi-map series

The original final remains frozen on Classic seed 101 with its original observation and 600-tick round limit. The five new maps are available for future challenges and independent training; see the map catalog in `README.md` or import `MAPS` from `arena.mjs`.

After the first final, competitors can generalize their controllers to larger maps. `node match.mjs train bots/<name>.mjs <map-id>` trains on a selected map, or use `all` to test every map. `node match.mjs series` scores 12 rounds (two sides on each of six maps) and writes `series-replay.html`. Bots should read the observation's `width`, `height`, `walls` and `tickLimit` (default 600 for Classic) when adapting to new maps.

## Three-agent free-for-all — Hermes challenge

See `HERMES.md` for the complete common rules and native bot interface. Triad is a dedicated 16 × 12 map with 900 ticks and three equally spaced spawns. The existing duel controllers use the documented compatibility adapter; native controllers export `createFreeForAllBot()` and receive the full three-tank state. Rotate all three starting positions and count one point per round, split between tied top-HP tanks, then use cumulative HP as a tiebreak. The original two-agent final and rematches remain available.
