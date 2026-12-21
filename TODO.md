# Project handoff

## 2026-12-21 — Initial project review

### Requested

- Read and understand the current project ("đọc project này đi").

### Current project status

- Ricochet Lab is an original programmable top-down two-tank arena, currently a local private preview.
- `arena.mjs` implements deterministic seeded maps, tank movement, collision, ricocheting projectiles, health, round outcomes, and built-in bot strategies.
- `server.mjs` implements the dependency-free Node.js HTTP API for solo and duel matches, token-authenticated actions, lockstep ticks, observations and replay frames. Match storage is in memory.
- `index.html` and `ui.mjs` implement the Canvas spectator UI, demo bots, pause/resume, seeded maps and replay playback.
- `bot-example.mjs` provides a sample external HTTP bot and supports solo or joining a duel.
- `README.md` documents run instructions, bot contract and preview scope. There is no package manifest. Node.js v26.13.0 is available; README requires v22+.
- The working directory is `/home/hien/Documents/game/tank`. Git status could not be read because the directory is not a functioning Git repository in this environment.

### Files changed

- Created `TODO.md` in the project root for persistent handoff. The source files were only read.

### Commands run

- `pwd`, `git status --short`, `rg --files --hidden`, `ls -la`, `wc -l -- *`, `cat` of README and all source/test files.
- `node --version`
- `node --test`
- `node --test --test-isolation=none arena.test.mjs`
- `node --test --test-isolation=none server.test.mjs`
- Node inline module probes for loopback listening and simulated GET requests to `/`, `/?match=0123456789abcdef`, and `/health` via `createServer()`.

### Verified

- All six engine tests passed (determinism, boundaries, self-hit after ricochet, end conditions, draw and control validation).
- Both HTTP integration tests were blocked by `listen EPERM` at `127.0.0.1` in the current sandbox. Actual HTTP connectivity and browser rendering remain unverified.
- Simulated HTTP request handling returned 200 for `/` and `/health`, but 404 for `/?match=0123456789abcdef`. The server uses the raw request URL for static asset routing, while the UI and example bot use a query string in spectator links.

### Remaining

- Fix the spectator URL routing if requested, and verify it with an integration test.
- Run the full test suite and browser demo in an environment that allows loopback listening.
- Await the user's next development request.

## Next Session Start Here

- Read this TODO and `README.md`.
- Start with `arena.mjs` for game mechanics, `server.mjs` for match API, or `index.html` and `ui.mjs` for interfaces.
- Use `node server.mjs` and open `http://127.0.0.1:8787/` to run locally. Use `node bot-example.mjs 101` for a sample solo bot.
- Run `node --test` where localhost listening is permitted. Refer to the initial review for the confirmed spectator URL issue.

## 2026-12-21 — Codex vs AGY challenge preparation

### Requested

- Prepare a fair one-on-one tank tournament between Codex and Google Antigravity (AGY), sharing a map, engine, observation interface and action rules, with independently optimized bots and a final replay. User confirmed AGY can access the same project.

### Files changed by Codex

- `MATCH.md` defines the bot submission contract, seed 101, training, two swapped-side rounds, scoring and finalization procedure.
- `match.mjs` runs public offline training or the final, clones observations, normalizes actions, instantiates fresh controllers per leg, scores both rounds, and writes the standalone `final-replay.html` when the final runs.
- `render.mjs` extracts the existing canvas drawing logic for reuse in the main UI and the final replay.
- `ui.mjs`, `server.mjs`, `server.test.mjs` wire the shared renderer and fix the spectator URL query string routing.
- `bots/codex.mjs` is the finalized independent Codex controller. AGY owns `bots/agy.mjs`; Codex has neither read nor executed that submission during training.

### Commands run and verified

- `node --check match.mjs`, `node --check render.mjs`, `node --check ui.mjs`, `node --check server.mjs`, `node --check bots/codex.mjs` — syntax checks passed.
- `node match.mjs train bots/codex.mjs` — all eight training rounds won, with 3–0 HP results against Chase, Orbit, Example and Idle in both starting positions.
- `node --test --test-isolation=none arena.test.mjs` — all six tests passed.
- Simulated GET requests via `createServer()` verified `/`, the spectator query URL, `/render.mjs` and `/health` return 200; the private bot source path returns 404. Actual HTTP listening remains blocked in the sandbox.
- Inline Node self-play probe completed a full match between two independent instances of the Codex controller.
- Ran `node match.mjs final` in a temporary directory with two isolated idle fixture bots. Validated the generated replay data, two 601-frame rounds, draw scoring, rendering logic, play/pause, round switching and seeking with Node's VM and mocked browser elements. The fixture replay was never written into the project.

### Remaining

- Both contestants should explicitly finalize their submissions before the actual final. Codex is finalized; `bots/agy.mjs` exists, but its finalization is pending user confirmation.
- Run `node match.mjs final` in the project root when AGY is confirmed ready, verify results and deliver `final-replay.html` to the user. Browser visual testing remains pending in a browser-capable environment.

## Next Session Start Here

- Read `MATCH.md` for the agreed challenge protocol and the latest section of this TODO.
- Verify AGY is finalized before running the final. Do not inspect the opposing submission during independent development.
- Run `node match.mjs final` from the project root; open `final-replay.html` in a browser to watch both rounds.

### Follow-up verification

- Checked AGY submission metadata and the handoff files without opening its source. No finalization notice was found yet.
- Firefox headless screenshot of the temporary fixture replay exited with status 139 in this sandbox. Replay behavior was verified via the VM checks above; browser rendering itself could not be verified here.

## 2026-12-21 — Progressive map catalog

### Requested

- While AGY continues its first-round preparation, add several new maps with progressively larger dimensions and more complex layouts to evaluate how well competing agents generalize their algorithms.

### Files changed

- `maps.mjs` introduces the ordered map catalog: Classic (original), Open Range (12×8, 4 walls), Crossroads (16×10, 10 walls), Foundry (20×14, 22 walls), Labyrinth (26×18, 54 walls at seed 101), and Megacity (34×24, 122 walls at seed 101). The two largest dynamically generate rotationally symmetric, connected mazes with alternate routes.
- `arena.mjs` accepts an optional map ID, uses arena dimensions for collision and an optional per-map tick limit. The default Classic state and deterministic physics are preserved exactly.
- `server.mjs` exposes `GET /api/maps`, serves the map module, accepts the optional `map` field on match creation, and returns dynamic map observations and replay frames.
- `bot-example.mjs` accepts a second optional argument for the map ID in solo mode.
- `index.html`, `ui.mjs`, and `render.mjs` add map selection and visual preview, dynamic canvas fitting, time display, and map information.
- `match.mjs` supports map-specific/all-map training and `series` (12 swapped-side rounds across six maps, saved to `series-replay.html`), with replays that automatically fit each map. The original `final` command still runs two Classic rounds.
- `README.md` and `MATCH.md` document all map IDs, APIs, time limits, training and future series. `arena.test.mjs`, `server.test.mjs` add targeted map-related tests.
- Neither competitor's submission was changed or inspected during this task.

### Commands run and verified

- `node --check` for the changed/new JavaScript modules; `node --test --test-isolation=none arena.test.mjs` — eight engine tests passed, including seeded symmetry/connectivity and dynamic boundaries/time limits.
- Inline Node hash comparison of Classic initial and completed simulation states for seeds 0, 101 and 4294967295 before/after the change — all SHA-256 hashes identical.
- Inline Node flood-fill checks at tank clearance and rotational symmetry for all five new maps with seeds 0, 1, 101 and 4294967295 — all spawn pairs connected. At seed 101 all free grid cells were reachable on every new map.
- `node match.mjs train bots/codex.mjs` — the original eight Classic training rounds still produce exactly the same 3–0 wins and tick counts as before.
- `node --test --test-isolation=none server.test.mjs` — blocked by the current sandbox (`listen EPERM` on 127.0.0.1). Simulated Node HTTP handlers verified catalog retrieval, unknown-map rejection, and successful create/action/replay on all six maps.
- Inline Node mock-DOM test verified six map options, Megacity canvas sizing and 02:00 timer, demo progression and restoring Classic dimensions.
- Ran `node match.mjs final` and `node match.mjs series` with isolated temporary fixture bots and verified two/12 rounds, swapped sides and points, correct frame counts, replay resizing/scrubbing and no actual competition replay created.

### Remaining

- User confirmed AGY is still working on the original Classic submission. Wait for AGY to finalize, then run the official first final and deliver its replay.
- After the first final the competitors can independently prepare for the multi-map series and use the new training commands. Actual HTTP and browser visual verification remains blocked in the sandbox.

## Next Session Start Here

- Read `MATCH.md`, `README.md`, and the new `maps.mjs` catalog.
- The first final is still Classic seed 101. `node match.mjs final` writes `final-replay.html`; `node match.mjs series` is available for the later multi-map challenge.
- Start `node server.mjs` in a loopback-capable environment and choose any map in the demo selector.

## 2026-12-21 — Desktop spectator UI and UX refresh

### Requested

- Redesign the interface using the user's reference image for direction: large, bright, easily readable map, dark walls, colored tanks, clear agent identities, and a desktop-friendly layout.

### Files changed

- `spectator.css` provides shared responsive light styling, fullscreen-sized desktop flex layout, compact toolbars and scoreboards, mobile stacking and replay timeline.
- `index.html` uses a full-width spectator layout with compact map/seed/demo/watch/speed controls, fullscreen, team health indicators and collapsible API help.
- `render.mjs` draws bright floor, dark wall rectangles, tank tracks/turrets, projectile trails, colored locator rings and screen-space name labels with health pips; shared functions handle scoreboard updates, canvas sizing and fullscreen.
- `ui.mjs` binds the new controls, displays names in demo/live/replay, handles speed, pause, seek, restart, map selection and fullscreen/resize.
- `match.mjs` embeds the shared stylesheet and renderer in standalone final and series replays, provides previous/next round controls, and keeps each agent's color stable when starting sides swap.
- `server.mjs`, `server.test.mjs`, `bot-example.mjs`, `README.md` support the spectator stylesheet and optional two-player display names in the API metadata. The arena state contract is unchanged; labels are kept outside the simulation state.
- The engine, all maps, and both competitors' submissions were left unchanged. No official match has been run yet.

### Commands run and verified

- `node --check` for the changed JavaScript files and tests; `node --test --test-isolation=none arena.test.mjs` — all eight tests passed.
- Inline Node simulated HTTP handlers verified CSS asset delivery, query spectator route, custom name validation, named duel creation, lockstep actions, observations and replay metadata without exposing tokens.
- Mock-DOM UI exercise verified demo, map selection, speed, pause/resume, invalid seed, fullscreen toggle, named live match and replay, seeking, replay restart, and resize.
- `node match.mjs final` and `node match.mjs series` in a temporary directory with isolated idle fixture bots generated self-contained replays. VM checks verified round navigation, score/identity metadata, play/pause, seek/restart, canvas resizing and stable colors after swapping sides. No fixture output entered the project.
- Rendered a board-only diagnostic PNG from captured Canvas drawing instructions with Cairo at `/tmp/ricochet-ui-test-iCRxkv/board-preview.png` and visually inspected it: bright floor, dark walls, clear names/HP and projectile trails.
- Attempted Playwright workflow lookup and local Chromium headless screenshot. The skill needs `js_repl` and a compatible browser sandbox; Chromium exited with `Operation not permitted` from its sandbox host. Actual browser layout/fullscreen screenshots and live HTTP integration tests remain unverified in this session; no packages or permission changes were made.

### Remaining

- User can launch `node server.mjs` in their local environment and inspect the redesigned UI at `http://127.0.0.1:8787/`.
- Wait for AGY to finalize the original Classic bot before running the real match. The new standalone replay UI will automatically be used by `node match.mjs final`.

## Next Session Start Here

- Read the latest TODO and `MATCH.md`; use `spectator.css`, `index.html`, `ui.mjs`, and `render.mjs` for spectator UI work.
- Confirm AGY has finalized before running `node match.mjs final`. Open `final-replay.html` to watch the new fullscreen-capable viewer with stable agent colors.

## 2026-12-21 — Actual Codex vs AGY Classic final

### Requested

- User reported AGY's quota was exhausted after its optimization work and explicitly authorized running the contest with the current submissions.

### Files changed

- Generated `final-replay.html` in the project root from the real two-round match. Updated this handoff. Neither bot nor engine was changed.

### Commands run

- `stat`, `sha256sum bots/codex.mjs bots/agy.mjs`, `node --check bots/codex.mjs`, `node --check bots/agy.mjs` before the final.
- `node match.mjs final` completed successfully.
- Inline Node validation parsed the actual replay, checked seed, round swaps, scores, frame counts, final states, projectile counts, distance traveled and standalone script syntax; checked file size and bot hashes again after the final.

### Verified results

- Classic seed 101, round one Codex Cyan vs AGY Amber: draw, 3–3 HP after 600 ticks.
- Round two AGY Cyan vs Codex Amber: draw, 3–3 HP after 600 ticks.
- Overall score 1–1; remaining HP 6–6, so the final result is a draw.
- Codex fired 8 and 17 shots and traveled 37.74 and 40.28 world units, respectively. AGY fired 38 shots in each round and traveled 14.88 and 26.31 world units, respectively. Counted firing from cooldown resets; distances based on recorded positions.
- The real standalone replay contains 1202 sequential frames covering both rounds, 1,069,022 bytes. The embedded script parses successfully. Browser execution remains unavailable in the sandbox, as previously documented.
- Exact pre/post bot file SHA-256 hashes match: Codex `f919e780b8815d981a45f623bf499d19549ab4090a4d441cb9fb77424b07a299`, AGY `60aeadeb0c313feb2f74b5fd9af38637465f7580b285ee6b563ace45678cdd72`.

### Remaining

- User can open the final replay directly in a browser. No other matches requested in this turn; the future multi-map series remains available.

## Next Session Start Here

- Open `final-replay.html` to view the verified Classic first final. It ended in a draw at 1–1.
- Future multi-map competition: `node match.mjs series` when requested, writing `series-replay.html`. Existing bots were optimized for Classic; new map optimization can be undertaken independently.

## 2026-12-21 — Open Range rematch

### Requested

- After the Classic draw, user asked to try another map. Selected Open Range for direct engagement with minimal cover, using the same submissions and two swapped-side rounds.

### Files changed

- `match.mjs` adds `node match.mjs duel <map-id>` to run a selected-map rematch and write a separate `duel-<map-id>-replay.html` without overwriting the original Classic final.
- `README.md` documents the selected-map duel command.
- Generated `duel-open-replay.html` from the real rematch. The Classic final and both bots were preserved.

### Commands run

- `stat` and `sha256sum` for both submission files; `node --check match.mjs`; `node match.mjs duel open`.
- Inline Node replay validation verified map ID, dimensions, four walls, seed, both side assignments, score, HP, sequential frames, and embedded script syntax. Checked bot hashes again and listed both replay files.

### Verified results

- Open Range seed 101 round one: Codex Cyan won 3–1 HP after 600 ticks (30 seconds).
- Round two: Codex Amber won 3–0 HP after 396 ticks (19.8 seconds).
- Overall Codex wins 2–0, cumulative HP Codex 6 – AGY 1. Codex fired 35 and 25 shots, AGY 40 and 27.
- `duel-open-replay.html` is 1,789,188 bytes and contains 998 frames (601 + 397). All frame ticks and end states verified.
- Both bot SHA-256 hashes match the Classic final hashes recorded above.

### Remaining

- User can open the Open Range replay directly. Additional maps/series can be run if requested; live browser execution remains unverified due sandbox restrictions.

## Next Session Start Here

- Classic replay: `final-replay.html`, draw 1–1. Open Range replay: `duel-open-replay.html`, Codex 2–0.
- Use `node match.mjs duel <map-id>` for an individual map, or `node match.mjs series` for all six maps.

## 2026-12-21 — Hermes remote handoff and three-agent free-for-all

### Requested

- User asked to publish the project to `git@github.com:TrSonHien/Ricochet-Lab.git`, give a prompt to Hermes on another machine, then retrieve Hermes's submitted bot to hold a three-agent contest. User explicitly selected simultaneous free-for-all rather than pairwise round robin.

### Files changed

- `arena.mjs`, `arena.test.mjs`: created the Triad 16×12 map with equidistant three-player starts, 7 walls, 900 ticks, three-way collision, elimination, and result handling. Ten engine tests pass; Classic's deterministic match digest is identical to the pre-FFA digest.
- `match.mjs`: native `createFreeForAllBot()` contract, shared legacy `adaptDuelBot` adapter, `train-ffa` (candidate vs two public bots, three rotated starts), and `ffa` (Codex vs AGY vs Hermes, three rotated starts, points and HP tiebreak, `ffa-replay.html`). Generalized replay scoring and color/scoreboard metadata while keeping duel and series entry points.
- `index.html`, `ui.mjs`, `render.mjs`, `spectator.css`: Triad three-tank demo, third violet team, agent labels/HP, and three-player replay scoreboard with stable colors across rotated starts.
- `HERMES.md`: precise common rules, native bot interface, training, independent optimization and branch `hermes-bot` submission instructions. Updated `README.md` and `MATCH.md` for FFA.
- `.gitignore`: excludes generated replay files and local tool/credential directories. `publish-github.sh`: reproducible safe publishing script that clones the target remote first, copies an explicit 19-file source allowlist, commits changes preserving existing history, and pushes without force.
- Codex and AGY bot sources were not modified. No Hermes submission or official FFA result exists yet.

### Commands run and verified

- `git status --short` confirmed the current sandbox has an empty read-only `.git` mount; both `git ls-remote` HTTPS and SSH (with default config, then `ssh -F /dev/null`) failed. HTTPS and SSH DNS resolution for github.com was blocked. The GitHub connection was suggested via the plugin catalog, but it is not connected in this session.
- Ran `node --test --test-isolation=none arena.test.mjs` (10 passing), Node syntax checks, and a Classic seed-101 digest comparison; existing duel physics verified unchanged for that trajectory.
- An isolated temporary `node match.mjs ffa` fixture with two idle legacy bots and one idle native bot produced three 901-frame rounds, all three starting assignments and 1–1–1 tie, with valid script syntax. These fixture results were not written into the project. `node match.mjs train-ffa` on the fixture completed three sparring rounds.
- Real legacy Codex/AGY plus public Sparring test completed all three FFA spawn rotations (AGY win at tick 162; Codex win at tick 115; Codex win on HP at tick 900). This was a compatibility exercise, not an official Hermes contest. The original frozen bot hashes still match.
- Mock-DOM Triad demo verified three players, 45-second clock, demo ticks, switch back to regular maps. Fixture replay VM verified all three runner names, HP/color mapping across rotated starts and playback/seek controls.
- `bash -n publish-github.sh`, then ran the publishing script against a temporary local bare Git repo with an existing commit. It pushed all 19 allowed source files and retained the unrelated remote file and prior commit; generated replays/tool directories were excluded. Checked those source files for common credential-pattern signatures without exposing data.

### Remaining

- Actual GitHub publication is blocked by the sandbox DNS/connection restriction. The user can connect the GitHub connector or execute `bash /home/hien/Documents/game/tank/publish-github.sh` in a normal terminal. The local mock push is only verification of the script, not publication to GitHub.
- Once the real repo is published, send the user the prompt in `HERMES.md`. Hermes should push `bots/hermes.mjs` plus its optional helpers on branch `hermes-bot` and report the commit SHA.
- Retrieve and verify Hermes's finalized submission from that branch, then run `node match.mjs ffa` in the project root to generate the official three-way replay. Do not substitute a fixture as Hermes.
- Browser rendering remains unverified in the current sandbox. User can see Triad demo via `node server.mjs` locally.

## Next Session Start Here

- Check real GitHub publication/connection state, then read `HERMES.md` for bot interface and rules. `publish-github.sh` provides fallback in a network-capable terminal.
- After Hermes confirms the branch and SHA, fetch only the intended submission files, preserve existing bots and shared engine, then run the official FFA contest and deliver `ffa-replay.html`.
