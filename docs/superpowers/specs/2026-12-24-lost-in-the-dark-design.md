# Lost in the Dark: design doc

Dec 24, 2026 · @Ibrahim

## What we’re building

A 3D website where the class draws a maze, four AI robots race to explore it in the dark, and the audience changes the maze while they run. It opens from a link in a class PC’s browser, with nothing to install.

**The question we answer:** which robot explores best, and which one copes when the world changes?

In early tests, the robot with the best routes in normal mazes got stuck the most once walls moved. That surprise is the heart of the demo and the report.

**It succeeds if**

- someone who has never seen it can draw a maze and start a race without help
- every move on screen is a live model decision, never a recording
- it runs smoothly on the actual class PC
- the class reacts when they trap a robot

**We are not building** accounts, multiplayer, phone support, real robot hardware or sound that the demo depends on.

## The five-minute demo

1. **Draw (45 seconds).** A volunteer carves rooms and corridors into a glowing board, or picks one of 120 ready-made mazes and edits it.
2. **Rise (5 seconds).** The board tilts back, the walls grow out of it, and the lights go out.
3. **Bet (20 seconds).** The four robots appear with their names and colours. The class picks a winner by show of hands.
4. **Race (90 seconds).** The robots explore, and each one lights up only what it has seen.
5. **Sabotage (90 seconds).** The audience drops blocks and smashes walls. Robots re-plan, get trapped or get stuck.
6. **Reveal (50 seconds).** The lights come up on the whole maze, every route is drawn at once, and the scoreboard shows who won.

A race can be paused, sped up or restarted at any point. A finished race can be replayed, clearly marked as a replay.

## Look and feel

The maze is a small, dark model sitting on a black table, and **the robots are the only light in it**. Everything you can see, a robot discovered.

### The five moments people should remember

- **The rise.** Glowing chalk lines lift into solid stone walls in a wave from the centre, then the room goes black.
- **The sweep.** Each robot sends out a ring of light. Where it hits a wall, bright dots appear first, then harden into wall.
- **The drop.** A block falls from above, lands with a shake and a burst of dust, and every robot that notices flashes and redraws its route.
- **The trap.** A stuck robot’s light flickers and turns red, and its looping path burns brighter with each pass.
- **The reveal.** The camera pulls up, the fog burns away, and four coloured light trails show every route at once.

### Style

| Element | Choice |
| --- | --- |
| Background | Near-black blue, no skybox, faint reflections on the table |
| Walls | Dark matte stone with a thin lit top edge, so the maze reads from the back row |
| Unknown areas | Slow, drifting fog that robots push back |
| Robots | Small, serious machines with clean, hard edges, like real survey robots. Each has a headlight, a shape of its own and one colour. No faces |
| Colours | ARiADNE cyan, Large-Scale amber, HDPlanner violet, ours lime. Red only ever means stuck |
| Text | Large and few words, readable on a projector |

Shapes and name tags back up the colours, so colour-blind viewers can follow too.

### Camera

- **Director view** is the default. It drifts slowly, follows the action and cuts to a block as it lands.
- **Free view** lets anyone rotate and zoom with the mouse.
- **Robot view** shows the maze as one robot knows it, with its possible next moves drawn as glowing lines. Brighter means the model prefers it.

Robot view matters most for the marks. It shows the model’s real scores live, so people can see it thinking.

### Keeping it smooth on a class PC

The target is 60 frames a second at 1080p, and never below 30. The look relies on cheap tricks: fog drawn as one moving texture, walls drawn in a single batch, and glow computed at half size. The site measures its own speed and drops effects in this order: reflections, dust, glow, then resolution.

## The four robots

Three robots use the authors’ own trained models. The fourth is ours, trained further on mazes that change.

| Robot | Source | How it decides | Browser file |
| --- | --- | --- | --- |
| ARiADNE | [ICRA 2023](https://ieeexplore.ieee.org/document/10160565/) | Weighs the whole known map before each step | 6.0 MB |
| Large-Scale | [RA-L 2024](https://ieeexplore.ieee.org/document/10476684/) | Same network, but saw full maps in training, so it learned to guess what is hidden | 6.0 MB |
| HDPlanner | [RA-L 2025](https://ieeexplore.ieee.org/document/10767278/) | Picks a target area first, then the steps to reach it | 7.2 MB |
| Ours | Large-Scale, trained further by us | Same network, trained on mazes that change | About 6 MB |

The authors’ code and models are MIT licensed, so we can republish them with credit. All three papers come from one research group, which the report will state openly.

## How it’s built

The whole race runs in the browser: the maze, the robots and their models. The site is plain files on GitHub Pages, which is free.

*Diagram: Everything in a race happens inside the class PC browser (how the parts fit together)*

Before the demo · Train and test the robots, · then convert them to · browser files\
GitHub Pages · The website, the model files · and the saved test results\
Hugging Face · The published models, with · credit and licences. Not used · during a race\
Class PC browser\
loads once, then no server is needed\
What people see · Drawing board · Turns a drawing into a maze · 3D scene (Three.js) · Walls, fog, robots, cameras · Scoreboard and findings · Live scores and test results · Sabotage tools · Drop a block, smash a wall\
Referee · Holds the real maze, checks every move, · keeps the score and spots stuck robots\
Four robots · Each has its own sensor, its own map and · its own model. Runs in the background, · so the 3D scene never freezes\
maze, changes\
maps, scores\
what it can see\
next move

The first load is about 40 MB before compression: roughly 25 MB of models and 15 MB for the engine that runs them. A loading screen shows progress, and each robot powers up as its model arrives. If one fails to load, the race runs without it and says so.

The tools are Three.js, TypeScript and Vite for the site, ONNX Runtime Web to run the models, and PyTorch for training.

### Approaches considered

| Approach | Good | Bad | Decision |
| --- | --- | --- | --- |
| Models run in the browser | No server to crash, free, works on any PC with the link | The robots’ map code must be rewritten for the browser | **Chosen** |
| Site calls a hosted API | Less rewriting | A delay on every move, and a server that can fail mid-demo | Rejected |
| Play back recorded races | Easiest and smoothest | Results aren’t live, and the audience can’t change anything | Rejected |

### Visual directions considered

| Direction | Good | Bad | Decision |
| --- | --- | --- | --- |
| Dark tabletop model lit by the robots | Dramatic, and the darkness means something | Needs care to stay readable on a projector | **Recommended** |
| Realistic stone dungeon | Familiar game look | Heavy textures, slow on a class PC | Not advised |
| Glowing wireframe hologram | Very light to run | Looks like many other AI demos | Kept as the low-power fallback |

### Do all four robots share one maze?

Yes. They pass through each other and never share what they’ve seen. Each keeps its own map, and the main view combines all four.

## Mazes

There are two ways to start: draw a maze from scratch, or pick a ready-made one.

- **120 ready-made mazes:** 40 Easy, 40 Medium and 40 Hard. They come from the ARiADNE authors’ own labelled sets, so the levels aren’t our guess.
- **Browse and filter:** each maze shows a small picture, a number and its level.
- **Edit any of them:** carve new paths, fill parts in or move the start point. The original stays safe, and the edited copy is marked **Custom**, because the level no longer applies.
- **Share:** a custom maze can be saved in the browser or copied as a link.

Every maze is a grid of 40 by 30 cells, the same as the ones the robots learned on. The carving brush is two cells wide, which is the narrowest corridor in their training mazes.

## Changing the maze

The audience has two tools: **drop a block** and **smash a wall**. Robots are not told about a change. They only find out when their sensor sees it, which is what makes it interesting.

### Must fix: robots driving through walls

This is the pinned bug. Refreshing the map cut wall crossings to one in 270 changed runs, and that last one was most likely a planned move of 89 pixels, longer than the 80-pixel sensor range. Moves longer than the sensor range are now banned. The fix has three parts, and the project does not ship without all of them:

1. **Refresh the map.** When a robot sees that a wall has changed, it rebuilds its whole map of possible moves. Old routes are never reused.
2. **Add a referee.** The game checks every move against the real maze. A move through a wall is refused and logged, and the robot senses again.
3. **Prove it.** An automatic test runs at least 1,000 races with random changes. It must show zero wall crossings, and it runs again after every change to the maze code.

Refused moves are counted and reported, so the referee can’t quietly hide a weak robot.

### Rules

- A block can’t land on a robot or in the small space around it. The drop marker turns grey there.
- A robot sealed in on all sides shows **Trapped** and waits. Smashing a wall frees it.
- A robot bouncing between the same two spots for 20 moves shows **Stuck**. We don’t help it, because getting stuck is a real result.
- Changes are limited to one every two seconds, so the race stays readable.
- A drawn maze is checked before it starts. It needs a start point and enough open space, and any part the robots can’t reach is pointed out.

## Training our own robot

We continue training the Large-Scale model on mazes that change mid-run. It has the best routes in normal mazes but got stuck in 16 of 90 changed runs, so it has the most to gain.

1. **Trial run.** Train for about an hour to check that it learns and to measure the speed. Only then do we estimate the full training time.
2. **Full run.** Use the 5,663 training mazes. Half stay normal, and half get random blocks and holes. Train on the laptop, or on a free cloud GPU if that’s too slow.
3. **Pick the best version.** Choose it on a set of training mazes we hold back, never on the test mazes.
4. **Test once.** Run the final comparison against the other three.

**What counts as a win:** it gets stuck less often in changing mazes, and its routes in normal mazes are no more than 5% longer than the original’s.

If it doesn’t win, we report that and explain why. The other three robots carry the project either way.

## Fair testing

Every robot gets the same mazes, start point, sensor range and changes. All three original models were trained on the same 5,663 mazes, and none of the 5,218 test mazes is among them.

The final test uses 300 test mazes we haven’t touched yet, none of them in the ready-made set, each run four ways: unchanged, blocks added, walls removed, and both.

| Measure | What it tells us |
| --- | --- |
| Distance travelled | How good the route is (main score) |
| Area explored | Whether it finished the job |
| Stuck rate | How well it copes with change |
| Refused moves | How often it tried to drive through a wall |
| Decision time | How fast it thinks, measured on the class PC |
| Model size | What it costs to download |

Distances are only compared between robots that finished the same maze. Otherwise a robot that gives up early would look efficient.

### Early results

These come from 30 unchanged mazes and 90 changed runs per robot.

| Robot | Finished, unchanged | Average distance | Hit the 128-move limit, changed |
| --- | --- | --- | --- |
| Large-Scale | 30 of 30 | 1,102 | 16 of 90 |
| ARiADNE | 30 of 30 | 1,176 | 5 of 90 |
| HDPlanner | 30 of 30 | 1,308 | 7 of 90 |

Distance is in map pixels. HDPlanner was trained with a 25% longer sensor range than it gets here, so we also test it at its own range and report both.

The browser version must match the Python version move for move on 50 mazes before we trust anything it shows.

## Build order

1. **Look test.** Build the rise, the fog and one robot on a fixed maze, then open it on the class PC. The visuals get approved here, before anything else depends on them.
2. **One real robot.** Move the maze and one model into the browser, and match it to the Python version.
3. **All three robots.** Add drawing, blocks, smashing and the referee, then pass the zero-crossings test.
4. **Our robot.** Do the trial run, then the full training. This can run alongside step 3.
5. **Final test.** Run the 300 mazes and put the results on the site.
6. **Publish.** Put the models on Hugging Face and the site on GitHub Pages.
7. **Polish.** Tune the camera, sabotage effects and reveal, then rehearse on the class PC.
8. **Hand in.** Finish the report, demo video, slides and README.

## Risks

| Risk | What we do |
| --- | --- |
| Class PC is too slow | Test it in step 1, and lower the effects automatically |
| Robots struggle on hand-drawn mazes, which are untested | Test drawings in step 2, and tidy them to match the mazes they know |
| Our robot doesn’t improve | Report it honestly; the other three still stand |
| Internet fails on the day | Load the site beforehand, and carry a backup copy and the video |

## Decisions

- The look is the dark tabletop, with the robots as the only light.
- The robots look serious, not cute.
- The name is Lost in the Dark.
- There are at least 100 ready-made mazes, each with a difficulty level, and all of them can be edited.
- We add a Hugging Face page with a working API, as long as it stays free. Hugging Face’s pages disagree on whether free accounts can still host one, so we check on a real account before building it. If it isn’t free, we publish the models only and ask the instructor how they want the API part met.
