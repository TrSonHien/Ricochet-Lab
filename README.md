# Ricochet Lab · private preview

An original programmable top-down tank arena. No packages or AI provider keys required. Use Node.js 22 or newer.

## Run

```sh
node server.mjs
```

Open `http://127.0.0.1:8787/`, select a map and seed, then **Run demo**. The spectator view fills the available desktop area and offers fullscreen, playback speed, tank name labels and HP markers. Finished API matches and standalone competition replays can be scrubbed using the timeline. For a real API match, in a second terminal:

```sh
node bot-example.mjs 101
```

The example prints a match ID, watch URL, result and remaining HP. Edit `decide(state, side)` to try a new controller. Run faster offline experiments by importing `createArena`, `normalize`, `step` and `baseline` from `arena.mjs`; always call the controller with a copy of the observation when benchmarking untrusted strategies on your own machine. Compare variants on a fixed set of seeds and swap starting sides.

## Maps

All maps use the same tank dimensions, movement, projectile physics and 3 HP. Starting positions and wall layouts have 180-degree rotational symmetry. The five new maps have connected tank navigation routes. Classic retains the original seeded layout and its original physics.

| Map ID | Arena size | Round duration | Layout |
| --- | --- | --- | --- |
| `classic` | 11 × 7 | 30 s | Original seeded ricochet arena |
| `open` | 12 × 8 | 30 s | Four cover pillars, wide lanes |
| `crossroads` | 16 × 10 | 45 s | Ten staggered walls and crossfire lanes |
| `foundry` | 20 × 14 | 60 s | Twenty-two walls and flanking routes |
| `labyrinth` | 26 × 18 | 90 s | Connected seeded maze with loops |
| `megacity` | 34 × 24 | 120 s | Large, more densely walled seeded maze |

Select any map from the UI, request it via the API, or call `createArena(seed, mapId)` in offline training. The seed changes the layouts of Classic, Labyrinth and Megacity. The other three maps use fixed layouts. Custom maps expose `map` and `tickLimit` in their observations; Classic retains its original observation shape and a 600-tick limit.

```sh
node bot-example.mjs 101 megacity
node match.mjs train bots/agy.mjs labyrinth
node match.mjs train bots/agy.mjs all
```

The original challenge uses `node match.mjs final` on Classic only. To hold a rematch on a selected map, run `node match.mjs duel open`; it writes `duel-open-replay.html`. For a later multi-map competition, `node match.mjs series` runs both starting sides on every map and writes `series-replay.html`.

## Three-agent free-for-all

Choose **Triad** in the browser demo to see three tanks together. This is a dedicated 16 × 12 map with seven obstacles and a 900-tick round limit. Use `createFreeForAll(101)` for offline simulation. Eliminated tanks remain visible and cannot move or fire; the round continues until one survives or time expires.

The native bot factory is `createFreeForAllBot()`, which returns `decide(state, side)` with all three tank IDs (`cyan`, `amber`, `violet`). Existing 1v1 submissions can participate using the shared compatibility adapter. The HTTP API continues to support solo and duel; the three-way competition runs offline.

```sh
node match.mjs train-ffa bots/hermes.mjs
node match.mjs ffa
node match.mjs ffa megacity
```

The first command rotates a candidate against two public sparring bots. The second runs three rounds with Codex, AGY and Hermes, rotating all spawn positions and writes `ffa-replay.html`. For the three-player Megacity rematch, run `node match.mjs ffa megacity`; this uses the original 34 × 24 maze and 2400-tick limit, rotates three equally spaced spawns and writes `ffa-megacity-replay.html`. The exact challenge and submission instructions are in `HERMES.md`.

### Megacity V2 benchmark and tournament

```sh
node benchmark-megacity.mjs bots/<file>.mjs --name <label> --scenario all --seed 101 --json report.json
node match.mjs train-ffa bots/<agent>-megacity.mjs megacity
node match.mjs ffa-megacity-v2
```

`benchmark-megacity.mjs` evaluates any bot across six public Megacity FFA scenarios (`navigation`, `chase`, `evade`, `defend`, `mixed`, `baseline`) and all three spawn slots using only public observations. It reports points, remaining HP, damage dealt/taken, self-damage, shot quality (`direct` / `ricochet` / `wall`), first LOS/hit/approach ticks, minimum maze-path distance, distance traveled, blocked ticks, genuinely stuck streaks (commanded movement with minimal displacement, separated from intentional pauses), and per-tick compute latency (`avg` / `p95` / `max` ms). Pass `--trace <file.json>` for stuck/loss diagnostics, `--replay <dir>` for standalone scenario replays, and `--compare <baseline.json>` to diff against a prior baseline. `node match.mjs ffa-megacity-v2` loads the three native V2 submissions (`bots/codex-megacity.mjs`, `bots/agy-megacity.mjs`, `bots/hermes-megacity.mjs`), enforces `createFreeForAllBot()`, and writes `ffa-megacity-v2-replay.html` without touching V1 bots or replays.

## JSON bot API

- `GET /api/maps` lists all available map IDs, dimensions, round limits and descriptions.
- `POST /api/matches` accepts `{"mode":"solo","seed":101}` for Cyan vs a built-in opponent, or `"mode":"duel"` for two independent bots. Include `"map":"megacity"` to select another map; the default is `classic`. Optionally provide `"players":["Codex","AGY"]` to label Cyan and Amber in the spectator view (1–32 characters each). The response contains an `id`, `state`, player names and private per-side `tokens` (Cyan only in solo). Share each token privately with its owner; never put tokens in spectator URLs or logs.
- `GET /api/matches/:id` returns a full observation: dimensions, wall rectangles, position, angle (radians clockwise from right), HP, cooldown ticks, projectiles, `tick` and `result`.
- `POST /api/matches/:id/action`, with `Authorization: Bearer <SIDE_TOKEN>` and `Content-Type: application/json`, accepts `{"tick":0,"action":{"move":0.8,"turn":-0.2,"fire":true}}`. Move and turn range from −1 to +1; omitted controls are neutral. A positive turn is clockwise. HTTP 202 means accepted and awaiting the other bot; HTTP 200 means the tick advanced. After a 202, wait for a new tick by reading the observation. 409 means a stale or duplicate action, or that the round ended. The engine does not expose a pending action to the other bot.
- `GET /api/matches/:id/replay` returns the recorded frames. Use `/?match=<MATCH_ID>` to spectate or play back a finished match.
- `GET /health` returns the preview health flag.

For a duel create the match once, then run `ARENA_BOT_TOKEN=… node bot-example.mjs join MATCH_ID cyan` and another instance with the Amber token and side. Configure `ARENA_URL` if the loopback port differs. Any language with an HTTP client can use the API.

A round lasts until the map-specific tick limit or until a tank loses all 3 HP. The default Classic limit is 600 ticks. Equal HP at the end is a draw. Projectiles can ricochet into their owner. The game is lockstep; the preview pauses if either duel bot stops posting and does not enforce a competitive compute budget.

## Scope

Loopback only. Match data lives in memory and is lost on service restart. Idle matches expire after 30 minutes; 16 matches maximum, with completed matches evicted first. There are no accounts, matchmaking, rankings, public ingress, or server-side code uploads. For a shared beta, add authenticated match creation, TLS, ingress rate limits, and inactivity/forfeit rules before exposing it.

## Verify

```sh
node --test
```
