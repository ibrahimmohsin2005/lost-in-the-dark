# Lost in the Dark Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A static 3D website where people draw, pick or edit a maze, four AI robots race to explore it live in the browser, and the audience changes the maze mid-race.

**Architecture:** `lab/` (Python) holds one clean reference engine, the training code and the evaluation, and exports ONNX models plus parity fixtures. `site/` (TypeScript) ports that engine, runs it with the models in a Web Worker, and draws the race with Three.js on the main thread. `space/` wraps the Python engine as a Hugging Face API; the site never calls it.

**Tech Stack:** Three.js 0.188, TypeScript 7.1, Vite 8.4, Vitest 5.1, Playwright 1.66, onnxruntime-web 1.31 (WebGL renderer, single-threaded WASM); Python 3.11, PyTorch, NumPy, SciPy, onnxruntime, Ray (training only), Gradio (Space only).

**Spec:** `docs/superpowers/specs/2026-12-24-lost-in-the-dark-design.md` (copy of https://claude.ai/artifact/BRn32yMj2riT4BN5YLU3Ne)

## Global Constraints

- Free only: no service that needs a payment card.
- Runs in a class PC browser with integrated graphics: static files, no installs, no custom server headers, no webcam or microphone.
- Every move during a race is a live model decision. Replays are labelled **Replay**.
- 60 fps target at 1080p, never below 30. Effects drop in this order: reflections, dust, glow, resolution.
- The site makes no third-party requests at runtime. Fonts, WASM and models are served from the site itself. No single file over 100 MB.
- Maze: 40 x 30 cells, 16 px per cell, 640 x 480 px. Sensor range 80 px. Move limit 128.
- Colours: ARiADNE cyan `#35D6FF`, Large-Scale amber `#FFB02E`, HDPlanner violet `#A974FF`, ours lime `#A6F24B`. Red `#FF3B3B` only ever means stuck or trapped. Background `#05070D`.
- **Changed 2026-12-24 by the user:** the maze is a realistic medieval stone dungeon, and the racers are four serious medieval explorers, not robots: knight (`ariadne`), ranger (`large`), wizard (`hdplanner`), hooded rogue (`ours`). Each has its own shape, a name tag and a flame in its colour. Wall torches light as areas are discovered. This replaces every robot-model and dark-stone-model detail in Tasks 2, 3 and 9.
- Robot ids everywhere: `ariadne`, `large`, `hdplanner`, `ours`. Display names: ARiADNE, Large-Scale, HDPlanner, Ours.
- Pinned bug: zero wall crossings over at least 1,000 changed races is a release gate. Refused moves are counted and shown.
- No tokens in the repo. Paper PDFs are git-ignored, because the repo will be public.
- Credit the authors and keep their MIT licence text beside anything derived from their code or weights.
- Vendor versions: ARiADNE `8d726ad`, large-scale-DRL-exploration `8aabb0d`, HDPlanner_Exp_and_Nav `e9bfac2` (branch `exploration`).

## Review Focus

1. A shared link holds a damaged or hand-edited maze code: show "This maze link is broken" and open the gallery, never a blank page. (Task 10)
2. A block lands on the corridor a robot is halfway along: the robot backs up to its last point and re-plans, never passes through. (Task 8)
3. The browser tab is hidden during a race and shown again: the race pauses and resumes, with no jump or burst of moves. (Task 9)
4. One model fails to download: the race runs with the other three and says which is missing. If all fail, a clear error with a Retry button. (Task 9)
5. WebGL is missing or the graphics context is lost: a plain message with the findings still readable, and recovery if the context returns. (Task 3)

## File Map

```
lab/
  vendor/                 fetched by script, git-ignored
  scripts/fetch_vendor.sh
  darklab/grid.py         maze encoding, cell/pixel conversion, edits
  darklab/world.py        sensor, frontiers, referee, race loop
  darklab/graph_uniform.py  ARiADNE, Large-Scale and Ours planning graph
  darklab/graph_beacon.py   HDPlanner planning graph
  darklab/robots.py       ONNX policies behind one interface
  darklab/export.py       PyTorch weights -> ONNX
  darklab/fixtures.py     parity traces for the site
  darklab/gallery.py      picks the 120 mazes
  train/                  shifting-maze training
  eval/                   300-maze evaluation -> results.json
  tests/
site/
  public/models/ public/ort/ public/data/{gallery,results}.json
  src/engine/{grid,world,graphUniform,graphBeacon,policy,race}.ts
  src/worker/{protocol,raceWorker}.ts
  src/scene/{stage,walls,fog,lights,robots,effects,camera,trails,quality}.ts
  src/ui/{app,loading,gallery,editor,sabotage,scoreboard,findings}.ts
  src/styles.css  src/main.ts
  tests/ (Vitest)  e2e/ (Playwright)
space/app.py  space/README.md
```

---

### Task 1: Maze format and the 120-maze gallery

**Files:** Create `.gitignore`, `lab/pyproject.toml`, `lab/scripts/fetch_vendor.sh`, `lab/darklab/{grid,gallery}.py`, `lab/tests/test_{grid,gallery}.py`, `site/` (Vite scaffold), `site/src/engine/grid.ts`, `site/tests/grid.test.ts`, `site/public/data/gallery.json`

**Interfaces:**
- Produces (Python): `Maze(cells: np.ndarray[30,40] bool free, start: tuple[int,int] col,row)`, `encode(maze) -> str`, `decode(code) -> Maze` (raises `MazeError`), `to_pixels(maze) -> np.uint8[480,640]` (1 wall, 255 free), `start_px(maze) -> (col*16+15, row*16+7)`, `from_png(path) -> Maze`
- Produces (TS): `interface Maze { cells: Uint8Array /*1200, 1 = free*/; start: { c: number; r: number } }`, `encode`, `decode` (throws `MazeError`), `toPixels(m): Uint8Array`, `startPx(m)`, `type Level = 'Easy'|'Medium'|'Hard'`, `interface GalleryMaze { id: number; level: Level; code: string }`
- Code format: `1.` + base64url of 152 bytes: 150 bytes of cells (row-major, most significant bit first), then start column, then start row.

- [ ] **Step 1:** `git init`, branch `main`. `.gitignore` covers `lab/vendor/`, `node_modules/`, `dist/`, `.venv/`, `*.pth`, and the four paper folders (`Lost in the Dark/`, `Smash and Rebuild/`, `Text to 3D Motion/`, `Explode a Song/`).
- [ ] **Step 2:** Write `fetch_vendor.sh`: clone the three repos into `lab/vendor/{ariadne,large,hdplanner}` at the exact commits above. Run it. Expected: `lab/vendor/ariadne/DungeonMaps/easy` has 100 files.
- [ ] **Step 3:** Write failing tests in both languages:
  - `decode(encode(m))` equals `m` for 20 vendor mazes
  - the same maze gives the same code in Python and TS (shared fixture `site/tests/fixtures/codes.json`, written by Python)
  - `decode` rejects: empty string, wrong prefix, wrong length, start on a wall
  - `from_png` on every easy, medium and complex file gives a maze whose pixels match the PNG's free area
- [ ] **Step 4:** Run `pytest lab/tests/test_grid.py` and `npm test -- grid`. Expected: FAIL. Implement, rerun, expected: PASS.
- [ ] **Step 5:** Write failing `test_gallery.py`: exactly 120 mazes; 40 per level; ids 1-120, ordered Easy, Medium, Hard; all codes unique; every free cell reachable from the start; every free cell sits in a 2 x 2 free block; none is in the 300 evaluation mazes.
- [ ] **Step 6:** Implement `gallery.py`: labels come from the vendor folders `easy`, `medium`, `complex` (shown as Hard). Drop duplicates, sort each set by free-cell count, and take 40 evenly spaced. It also writes `lab/eval/eval_ids.json`: 300 `test` mazes chosen with seed 2026, excluding the gallery and the first 30 names in reverse-sorted order (already used in early tests).
- [ ] **Step 7:** Run all tests. Expected: PASS. Commit `feat: maze format and 120-maze gallery`.

---

### Task 2: The stage: table, walls and the rise

**Files:** Create `site/src/scene/{stage,walls,quality}.ts`, `site/src/{main.ts,styles.css}`, `site/tests/walls.test.ts`, `site/e2e/look.spec.ts`

**Interfaces:**
- Consumes: `Maze`, gallery JSON
- Produces: `createStage(canvas): Stage` with `{ scene, camera, renderer, onFrame(cb: (dt: number) => void), dispose() }`; `createWalls(maze): Walls` with `{ object, rise(): Promise<void>, setCell(c, r, wall: boolean, mode: 'drop'|'smash'|'instant') }`; `wallCells(maze): {c,r}[]`; `createQuality(renderer): { tier: 0|1|2|3|4, sample(dt), onChange(cb) }`
- World scale: 1 unit = 1 cell, maze centred on the origin, y up, wall height 1.2.

- [ ] **Step 1:** Write failing tests. `wallCells` returns only walls within 2 cells of a free cell, so solid rock far away costs nothing. For gallery maze 81, every free cell's 8 neighbours are either free or in the list. `quality` moves down one tier after 2 s averaging under 45 fps, and back up only after 10 s above 58 fps.
- [ ] **Step 2:** Implement with a single `InstancedMesh` for walls: a matte stone material, a thin bright top edge drawn in the shader, and slight per-instance height and tone variation. The table is a dark plane with a faint reflection (tier 0 only).
- [ ] **Step 3:** Implement `rise()`: chalk outlines glow first, then each wall grows with delay = distance from centre x 45 ms, over 600 ms with a slight overshoot. The lights fade out at the end. Total under 5 s.
- [ ] **Step 4:** `look.spec.ts` opens `/?look=1&maze=81`, waits for the rise, saves a 1920 x 1080 screenshot, and asserts no console errors and under 60 draw calls.
- [ ] **Step 5:** Run tests, look at the screenshot, tune, commit `feat: stage, walls and rise`.

---

### Task 3: Darkness: fog, robot light and robots, then the look review

**Files:** Create `site/src/scene/{fog,lights,robots}.ts`, `site/src/look.ts` (temporary), `site/tests/lights.test.ts`, `.github/workflows/pages.yml`

**Interfaces:**
- Produces: `createFog(): Fog` with `setKnown(robot: 0..3, known: Uint8Array /*160x120*/)`, `setView(mask: [n,n,n,n])`, `burnAway()`; `computeLit(pixels, robots: {x,y}[]): Uint8Array` (160 x 120 RGBA, one channel per robot); `createRobots(ids): RobotView[]` with `setPose(x, y, heading)`, `setState('ok'|'stuck'|'trapped'|'done')`, `sweep()`

- [ ] **Step 1:** Write failing tests for `computeLit`: a cell behind a wall is 0; an open cell 40 px away is above 0; anything beyond 80 px is 0; four robots take under 4 ms in Node.
- [ ] **Step 2:** Implement lighting without shadow maps. Walls and floor read two 160 x 120 RGBA textures: `known` (what each robot has discovered, eased over 400 ms) and `lit` (what each robot's light reaches now, by ray casting). Known but unlit areas show at 12% brightness. Unknown areas show drifting two-octave noise fog.
- [ ] **Step 3:** Build four robot meshes in code, under 1,500 triangles each: ARiADNE a low six-wheeled rover, Large-Scale a tracked crawler with a tall mast, HDPlanner a twin-dish scanner, Ours an angular wedge. Matte graphite bodies, one accent strip and a headlight in the robot's colour.
- [ ] **Step 4:** Implement the sweep: an expanding ring, bright dots where it meets a wall, then the wall hardens in over 300 ms. Add half-resolution glow.
- [ ] **Step 5:** Handle missing WebGL and `webglcontextlost`/`webglcontextrestored`. Test: with WebGL disabled in Playwright, the page shows "This browser can't show 3D" and the findings section.
- [ ] **Step 6:** `look.ts` moves one robot along a fixed path, with **LOOK TEST, NOT A LIVE RACE** on screen, plus an fps readout and the graphics card name.
- [ ] **Step 7:** Commit `feat: fog, robot light and robots`.
- [ ] **Step 8: STOP for the user.** Show screenshots and a local preview. Ask before creating the public GitHub repo and turning on Pages. The user opens the link on the class PC and reports the fps and how it looks. Don't start Task 9 or later until they approve the look. Tasks 4-8 can go ahead meanwhile.

---

### Task 4: Python reference engine for ARiADNE and Large-Scale

**Files:** Create `lab/darklab/{world,graph_uniform,robots,export}.py`, `lab/tests/test_{world,graph_uniform,export,agreement}.py`

**Interfaces:**
- Produces:
  - `World(maze)` with `.pixels`, `.edit(kind: 'drop'|'smash', c, r) -> bool`, `.segment_clear(a, b) -> bool`
  - `Belief()` with `.grid` (0 unknown, 1 wall, 255 free), `.sense(world, pos) -> bool` (True if a known pixel changed), `.frontiers() -> ndarray[n,2]`
  - `Graph(nodes: [n,2], adj: bool[n,n], utility: [n], visited: [n], current: int, neighbours: list[int])`
  - `build_uniform(belief, pos, visited, min_utility) -> Graph`
  - `Policy.scores(graph) -> ndarray[len(neighbours)]` (log-probabilities), `Policy.choose(graph) -> int` (node index)
  - `run_race(robot_id, maze, edits=[], limit=128) -> Trace` with `{path, distance, area, steps, refused, end: 'explored'|'stopped'|'stuck'|'trapped'|'limit'}`

**Decisions:**
- The graph is rebuilt from the current belief on every decision. No edge or utility is ever carried over. This is part 1 of the wall-bug fix.
- Nodes: the robot's position plus the 30 x 30 uniform points (`np.linspace(0,639,30)`, `np.linspace(0,479,30)`, rounded) that lie on known free pixels. Order: robot first, then by x, then y.
- Neighbours: the 20 nearest nodes by (squared distance, node index), kept if the straight line crosses only known free pixels **and is at most 78 px long**. The one crossing seen in testing was an 89 px move, longer than the 80 px sensor range, so the wall was out of sight.
- The robot itself always takes slot 0, which the network masks. All padding masks come from counts, never from "index equals 0" as in the authors' code.
- Utility = visible frontier pixels within 70 px. It becomes 0 if at or below 2 (`ariadne`) or below 5 (`large`, `ours`), or if the node was visited.
- Inputs follow the authors: coordinates / 640, utility / 50, visited flag, giving 4 features per node.
- End rules: `explored` when at most 250 reachable free pixels are unseen; `stopped` when every utility is 0; `trapped` when there are no neighbours; `stuck` when the last 20 moves visit 2 or fewer spots; `limit` at 128. The evaluation records `stuck` but lets the race run to the limit, to match the early results.

- [ ] **Step 1:** Write failing `test_world.py`: a wall hides what is behind it; range stops at 80 px; `sense` returns True only when a known pixel changed; `segment_clear` is False across a wall one cell thick; a dropped block is 2 x 2 cells and a smash clears 2 x 2 cells; edits never touch the outer border.
- [ ] **Step 2:** Implement, run, expected: PASS.
- [ ] **Step 3:** Write failing `test_graph_uniform.py`: node 0 is the robot; no edge exceeds 78 px; no edge crosses a known wall or unknown pixel; after a drop and a `sense`, no edge crosses the new block; building twice gives identical arrays.
- [ ] **Step 4:** Implement `build_uniform`, then `export.py` for `ariadne.onnx` and `large.onnx` (opset 17, variable node count). Test: ONNX and PyTorch scores differ by less than 1e-4 at 40, 150 and 400 nodes.
- [ ] **Step 5:** Write `test_agreement.py`, which guards against our clean rewrite changing the science. On the 30 early-test mazes unchanged, all races end `explored`, and mean distance is within 3% of the authors' code: ARiADNE 1,176 and Large-Scale 1,102.
- [ ] **Step 6:** If agreement fails, compare step by step with the vendor code and copy its utility update rule. Never loosen the 3%. The no-carry-over rule for edges stays.
- [ ] **Step 7:** Commit `feat: reference engine for ARiADNE and Large-Scale`.

---

### Task 5: Python reference engine for HDPlanner

**Files:** Create `lab/darklab/graph_beacon.py`, `lab/tests/test_graph_beacon.py`; modify `robots.py`, `export.py`, `test_agreement.py`

**Interfaces:**
- Produces: `build_beacon(belief, pos, origin, visited, sensor_px=80) -> BeaconGraph` (a `Graph` plus `beacons: list[int]`), handled by the same `Policy` and `run_race`

**Decisions:**
- Works on a half-size map (320 x 240, 0.4 m per pixel, wall if any source pixel is a wall). Nodes are every 4.0 m, aligned to the robot's start, on known free pixels. Order: by x, then y.
- Neighbours: the 5 x 5 block of nodes around the robot, kept if the line is clear. The robot takes slot 0. Longest edge is 56 px, inside sensor range.
- Utility range is 0.8 x sensor range. A utility of 1 or less becomes 0.
- Beacons: nodes with utility above 0. At 20 or more, thin them greedily in node order: keep a node, then drop every node within 20 m that it can see. At most 25 beacons.
- 5 features: (x, y relative to the robot) / 60, utility, visited, is-beacon. Pick the highest-scoring move.

- [ ] **Step 1:** Write failing tests: edges stay inside the 5 x 5 block; no edge crosses a known wall; beacons all have utility above 0; with 20 or more candidates, no two kept beacons within 20 m see each other.
- [ ] **Step 2:** Implement and export `hdplanner.onnx`, with the same 1e-4 ONNX check.
- [ ] **Step 3:** Extend `test_agreement.py`: 30 of 30 `explored`, mean distance within 3% of 1,308. Add an option for its own 100 px range, used only in the evaluation.
- [ ] **Step 4:** Run, expected: PASS. Commit `feat: reference engine for HDPlanner`.

---

### Task 6: Browser engine for ARiADNE and Large-Scale

**Files:** Create `lab/darklab/fixtures.py`, `site/src/engine/{world,graphUniform,policy}.ts`, `site/tests/{world,parity}.test.ts`, `site/scripts/copy-assets.mjs`

**Interfaces:**
- Produces (TS): the same names in camelCase: `World`, `Belief`, `Graph`, `buildUniform(belief, pos, visited, minUtility)`, `interface Policy { scores(g: Graph): Promise<Float32Array>; choose(g: Graph): Promise<number> }`, `loadPolicy(id: RobotId, bytes: ArrayBuffer): Promise<Policy>`

- [ ] **Step 1:** `fixtures.py` writes `site/tests/fixtures/parity-{id}.json`: 50 mazes (25 unchanged, 25 with edits at decisions 4, 8, 12 and 16) with the full path, the graph size at each step and the end reason. Use `train` mazes, never evaluation ones.
- [ ] **Step 2:** Write failing `parity.test.ts`: every move, graph size and end reason matches, for all 50 mazes. Split it into 5 files so Vitest runs them in parallel.
- [ ] **Step 3:** Implement. Use typed arrays, reuse buffers between decisions, and set `ort.env.wasm.numThreads = 1`. `copy-assets.mjs` copies the WASM file and models into `public/`.
- [ ] **Step 4:** Run `npm test -- parity`. Expected: 50 of 50 match for both robots. On a mismatch, find the first step that differs and fix the port. Never accept "close".
- [ ] **Step 5:** Add a timing test: one full decision (sense, graph and model) at 250 nodes takes under 150 ms in Node. Commit `feat: browser engine for ARiADNE and Large-Scale`.

---

### Task 7: Browser engine for HDPlanner

**Files:** Create `site/src/engine/graphBeacon.ts`; modify `policy.ts`, `fixtures.py`, `parity.test.ts`

**Interfaces:** Produces `buildBeacon(belief, pos, origin, visited, sensorPx = 80): BeaconGraph`

- [ ] **Step 1:** Generate `parity-hdplanner.json` and extend the parity test to it. Run, expected: FAIL.
- [ ] **Step 2:** Implement. Expected: 50 of 50 match. Commit `feat: browser engine for HDPlanner`.

---

### Task 8: The race and the referee (pinned wall bug)

**Files:** Create `site/src/engine/race.ts`, `site/tests/{race,crossings}.test.ts`, `lab/tests/test_crossings.py`

**Interfaces:**
- Produces: `class Race { constructor(maze, policies: Partial<Record<RobotId, Policy>>, opts?: { speed?: number }); tick(dtMs): Promise<RaceEvent[]>; edit(kind, c, r): EditResult; snapshot(): RaceState }`
- `type EditResult = { ok: true } | { ok: false; why: 'robot' | 'border' | 'cooldown' | 'nothing' }`
- `type RaceEvent = { t: number; robot?: RobotId; type: 'decide'|'arrive'|'sense'|'refused'|'bounce'|'stuck'|'trapped'|'freed'|'done'|'edit' }` plus its data. `decide` carries every candidate move with its score.
- `RobotState = { id, x, y, heading, distance, area, moves, refused, status, known: Uint8Array }`

**Decisions:** Speed is 20 px per second at 1x, with 0.5x, 1x, 2x and 4x. Robots don't block each other. Ranking: `explored` first by shortest distance, then everyone else by area explored. A stuck or trapped robot stays in the race and can recover if the maze changes.

- [ ] **Step 1:** Write failing `race.test.ts`:
  - a policy stub that always picks a move through a wall is refused every time; the robot stays put and `refused` counts up
  - a block landing on the segment ahead of a moving robot gives `bounce`, the robot returns to its last point, and that distance counts
  - a block within 14 px of a robot is rejected with `robot`; a second edit within 2 s is rejected with `cooldown`
  - a sealed robot becomes `trapped`, then `freed` after a smash
  - 20 moves between 2 spots gives `stuck` once, not 20 times
  - the same maze and edits give the same events every time
- [ ] **Step 2:** Implement. The referee checks `segmentClear` against the real maze before every move, and again for every robot in motion after every edit.
- [ ] **Step 3:** Write `crossings.test.ts`: an independent checker samples each robot's position every 2 px and fails if any sample is on a wall. Run 1,000 changed races in total across the robots (random mazes, 4-8 random edits at random times, seeded). Split into 8 parallel shards. Print crossings and refused moves per robot.
- [ ] **Step 4:** Run `npm run test:crossings`. Expected: `crossings: 0`. Also replay the known bad case: `test` maze number 27 in reverse-sorted name order, with walls and holes.
- [ ] **Step 5:** Add the same check to the Python engine (300 races), then run it in CI on any change under `engine/` or `darklab/`.
- [ ] **Step 6:** Commit `fix: referee and zero wall crossings`.

---

### Task 9: Live race on screen

**Files:** Create `site/src/worker/{protocol,raceWorker}.ts`, `site/src/ui/{app,loading}.ts`, `site/tests/protocol.test.ts`, `site/e2e/race.spec.ts`; delete `site/src/look.ts`

**Interfaces:**
- To worker: `load | start{code} | edit{kind,c,r} | speed{x} | pause | resume | reset`
- From worker: `progress{id,loaded,total} | ready{id} | failed{id,message} | state{RaceState} | events{RaceEvent[]} | editResult`
- `app` states: `loading → menu → drawing → rising → betting → racing → reveal`

- [ ] **Step 1:** Write failing e2e tests: a race on gallery maze 1 at 4x reaches the reveal; with `hdplanner.onnx` blocked, three robots race and "HDPlanner couldn't load" shows; with all models blocked, an error and a Retry button show; hiding the tab for 5 s moves the race clock by less than 200 ms.
- [ ] **Step 2:** Implement the worker, posting state at 20 Hz while the scene interpolates to 60. `known` maps are sent only when they change, as transferables.
- [ ] **Step 3:** Loading screen: each robot sits unlit on a plinth and powers up as its model arrives, with real download progress.
- [ ] **Step 4:** Connect events to the scene: `sense` triggers the sweep, `decide` turns the robot, `stuck` and `trapped` change its light. Run tests, commit `feat: live race in the browser`.

---

### Task 10: Gallery, drawing board and editing

**Files:** Create `site/src/ui/{gallery,editor}.ts`, `site/tests/editor.test.ts`, `site/e2e/mazes.spec.ts`

**Interfaces:**
- Produces: `class MazeDraft { static blank(); static from(code: string, sourceId?: number); carve(c, r); fill(c, r); setStart(c, r): boolean; undo(); redo(); validate(): Issue[]; toMaze(): Maze; readonly isCustom: boolean }`
- `type Issue = { kind: 'no-start' | 'too-small' | 'unreachable'; cells?: {c,r}[] }`

**Decisions:**
- Carve and fill both use a 2 x 2 brush, dragged with interpolation so fast strokes leave no gaps. After a fill, any free cell no longer in a 2 x 2 free block is filled too. The outer border can't be carved.
- Validation: a start point, and at least 60 reachable free cells. Unreachable cells glow and get a one-click "Fill these in". They don't block the start.
- Editing a gallery maze always works on a copy. The first change turns the level badge into **Custom, based on Easy #12**, and Reset restores the original.
- Saved mazes live in `localStorage` (at most 50). Sharing uses `#m=<code>`.

- [ ] **Step 1:** Write failing unit tests: carving never leaves a 1-wide corridor; undo and redo restore exact codes; editing never changes the gallery entry; the badge turns Custom on the first change and back after Reset; the border stays solid; a full `localStorage` gives a message, not a crash.
- [ ] **Step 2:** Write failing e2e tests: the gallery shows 120 mazes, and 40 under each level filter; open Hard #81, carve, start a race; copy the link, open it, and get the same maze; `#m=garbage` shows "This maze link is broken" and the gallery.
- [ ] **Step 3:** Implement the gallery as a grid of thumbnails drawn from the codes, with All, Easy, Medium and Hard filters, a Random button and an **Edit** button on every maze.
- [ ] **Step 4:** Implement the editor as a glowing board in the 3D scene, so it can tilt straight into the rise. Tools: Carve, Fill, Move start, Undo, Redo, Clear, Reset. Large buttons, plus keys C, F and S.
- [ ] **Step 5:** Hand-draw 10 mazes, save them as `site/tests/fixtures/drawn.json`, and race all robots on each. At least 9 of 10 must end `explored` for each robot. If not, report it to the user before going on. Commit `feat: gallery and maze editor`.

---

### Task 11: Sabotage

**Files:** Create `site/src/ui/sabotage.ts`, `site/src/scene/effects.ts`, `site/e2e/sabotage.spec.ts`

**Interfaces:** Consumes `Race.edit` through the worker, and `Walls.setCell`. Produces `effects.drop(c, r)`, `effects.smash(c, r)`, `effects.stuckTrail(robot, heat: 0..1)`

- [ ] **Step 1:** Write failing e2e tests: dropping a block shows the wall and a robot later reacts; a drop beside a robot is refused and the marker is grey; the cooldown ring shows for 2 s.
- [ ] **Step 2:** Drop: 450 ms fall, camera shake (off with `prefers-reduced-motion`), up to 200 dust sprites, and a brief flash on impact so the audience sees it even in the dark. Smash: the wall breaks into up to 24 instanced chunks that fade.
- [ ] **Step 3:** When a robot senses a change, it flashes and its planned route redraws. When stuck, its light flickers red and its looping trail gets brighter with each pass.
- [ ] **Step 4:** Run tests, commit `feat: sabotage tools and effects`.

---

### Task 12: Cameras, robot view, reveal and scoreboard

**Files:** Create `site/src/scene/{camera,trails}.ts`, `site/src/ui/scoreboard.ts`, `site/tests/{camera,scoreboard}.test.ts`, `site/e2e/reveal.spec.ts`

**Interfaces:** Produces `createCamera(stage)` with `mode: 'director'|'free'|'robot'`, `focus(event)`, `reveal(): Promise<void>`; `rank(state: RaceState): RobotId[]`; `recorder` storing race events for replay

- [ ] **Step 1:** Write failing tests: `rank` puts an explored robot above a shorter one that stopped early; the director never cuts more than once every 4 s; robot view shows only that robot's `known` map; a replay always shows the **Replay** label.
- [ ] **Step 2:** Director: slow orbit, follows the busiest robot, cuts to drops and new stuck robots. Free: OrbitControls, limited so the camera can't go under the table. Robot: that robot's fog, with candidate moves as lines whose brightness is the model's real probability, and a percentage on hover.
- [ ] **Step 3:** Reveal: the camera rises over 3 s, the fog burns away, four trails draw at the same speed, and the scoreboard slides in with distance, area, stuck and refused moves.
- [ ] **Step 4:** Scoreboard text is at least 28 px at 1080p. Keys: 1-4 robot view, D director, F free, Space pause, R restart. Commit `feat: cameras, reveal and scoreboard`.

---

### Task 13: Train our own robot

**Files:** Create `lab/train/{shift_env,learner,run,validate}.py`, `lab/train/README.md`, `lab/tests/test_shift_env.py`

**Interfaces:** Consumes `lab/vendor/large` (network, critic, checkpoint) and `darklab.world`. Produces `lab/train/out/best.pth`, then `site/public/models/ours.onnx`

**Decisions:**
- Start from the full `large` checkpoint: policy, both critics and the optimisers. Same reward, same algorithm. The only change is the maze.
- Planning graphs come from `darklab`, so training matches what the site runs. The critic's full-map graph is rebuilt after every edit.
- Half the episodes are unchanged. Half get 3-6 edits (drop or smash, equal chance) at random decisions from 3 to 40.
- Hold back 200 training mazes (seed 2026) for choosing the best version. Never touch the evaluation mazes.
- Device order: CUDA, then MPS, then CPU. Save every 20 minutes and resume cleanly.

- [ ] **Step 1:** Write failing tests: about half of 200 seeded episodes have edits; edits never land on the robot; the critic graph has no edge through a new block; held-back and evaluation mazes never appear in training; save then resume continues from the same episode.
- [ ] **Step 2:** Implement. Check that validating the untouched checkpoint matches `large` in the reference engine.
- [ ] **Step 3: One-hour trial run,** in the background. Log episodes per hour and the stuck rate and distance on held-back mazes, before and after.
- [ ] **Step 4: STOP for the user.** Report the measured speed, an estimate for the full run based on it, and whether to use the laptop or a free cloud GPU.
- [ ] **Step 5:** Full run. Validate every 2,000 episodes. Best = lowest stuck rate among versions whose unchanged distance is within 5% of the original.
- [ ] **Step 6:** Export `ours.onnx`, add it to the parity and crossings tests, commit `feat: robot trained on changing mazes`. If nothing beats the original, still ship the best version as Ours and record the honest result.

---

### Task 14: Final evaluation and the findings page

**Files:** Create `lab/eval/{run,summarise}.py`, `lab/tests/test_summarise.py`, `lab/eval/results/`, `site/public/data/results.json`, `site/src/ui/findings.ts`, `site/e2e/findings.spec.ts`

**Interfaces:** `results.json` = `{ meta: { mazes: 300, date, commit }, robots: { [id]: { sizeMB, params, decisionMs, conditions: { unchanged|drop|smash|both: { explored, stuck, trapped, area, refused, distance, n } } } }, claims: [...] }`

- [ ] **Step 1:** Write failing `test_summarise.py` on made-up traces: distances are compared only on mazes every compared robot explored; stuck rates come with 95% confidence intervals; a robot that stops early never gains from it.
- [ ] **Step 2:** Run all four robots on the 300 mazes in the 4 conditions with identical edits for every robot, sharded across 8 processes. Add HDPlanner at its own 100 px range as a separate row. Run it once, after the best version is chosen.
- [ ] **Step 3:** Fill `claims` with the numbers each paper reports, with page references, and why ours differ (map scale, sensor, test mazes).
- [ ] **Step 4:** Findings page: a plain-language headline, one chart of distance, one of stuck rate, the full table, model sizes, decision times measured on this PC, and a short summary of each paper with its IEEE link. State that all three come from one research group. Every number is read from `results.json`; the e2e test changes the file and checks that the page follows.
- [ ] **Step 5:** Commit `feat: evaluation results and findings page`.

---

### Task 15: Hugging Face models and API

**Files:** Create `space/{app.py,requirements.txt,README.md}`, `space/tests/test_app.py`, `lab/publish/model_cards/*.md`

**Interfaces:** API `/race`: input `maze_code: str`, `robots: list[str]`, `edits: list[{step,kind,c,r}]`; output `{ [id]: { path, distance, area, end, refused } }`

- [ ] **Step 1: Check first.** With the user's account, confirm that a free account can host a Gradio page with an API without a payment card. Hugging Face's own pages disagree on this.
- [ ] **Step 2: STOP for the user.** Report the answer, and get a yes before publishing anything. If it isn't free, skip steps 3 and 4, and ask the user to check with the instructor how to meet the API requirement.
- [ ] **Step 3:** Write failing tests: a valid maze gives a path for each robot; a broken code or unknown robot gives a clear error; more than 20 edits is refused. Implement `app.py` on `darklab`, with a picture of the paths.
- [ ] **Step 4:** Publish the page and call its API from outside with `gradio_client`. Expected: a result for every robot.
- [ ] **Step 5:** Publish four models with cards: source paper, authors, MIT licence, what we changed, and our results. The user logs in themselves with `hf auth login`; the token never goes in the repo or the chat.
- [ ] **Step 6:** Commit `feat: Hugging Face models and API`.

---

### Task 16: Release and rehearsal

**Files:** Create `README.md`, `CREDITS.md`, `site/e2e/demo.spec.ts`; modify `.github/workflows/pages.yml`

- [ ] **Step 1:** `demo.spec.ts` runs the full five-minute script: pick a maze, edit it, rise, race, three edits, reveal, findings. It passes in Chromium and Firefox at 1920 x 1080 and 1366 x 768.
- [ ] **Step 2:** Tests in CI block the deploy: unit, parity, crossings and e2e. A secret scan must be clean.
- [ ] **Step 3:** README: what it is, live link, how to run the site, lab and Space, and how to reproduce the results. `CREDITS.md`: papers, code, weights, mazes and libraries with licences.
- [ ] **Step 4:** Build the backup: a `dist/` zip that also runs from a USB stick with a small local server, plus instructions.
- [ ] **Step 5: STOP for the user.** Rehearse on the class PC. Record fps, load time and decision times there, and add the decision times to the findings. Fix what comes up, then tag `v1.0`.

---

## After this plan

The report (6-10 pages), demo video (2-3 minutes) and slides (10 minutes) get their own plan once Task 14 has real results.

## What can run side by side

Tasks 2-3 (look) and 4-8 (engine) are independent after Task 1. Task 13 can start after Task 4 and run in the background. Everything meets at Task 9.
