# Notes for the report

Material kept for the report, slides and video. Take final numbers from `site/public/data/results.json`, not from here.

## 1. Results: 300 test mazes

**Status: snapshot of 2026-12-25 14:29, code at af77d0d on branch `train`. REVIEWED 2026-12-25: every count, interval, distance and difference was recomputed independently and matches, and 20 of 20 re-raced samples were identical. `ours` is not in it; adding it changes n and the mean distances a little.**

Each cell: share of the 300 mazes finished (95% Wilson interval); mean distance in pixels on the n mazes that every explorer finished in that row. "both" = drops and smashes mixed. Same mazes, start, rules and PLANNED changes for every explorer. Changes are timed by decision number and stop when a race ends, so explorers do not meet the same number of them (see below). Explorers were not told about changes; the live site does announce a smashed wall if it was already discovered.

### Main count ("mapped")
Finished = at most 250 pixels unseen of the largest region connected to the start (ground sealed off from it is not required), not counting the empty spot where a wall was smashed out of the explorer's sight.

| Walls | ARiADNE | Large-Scale | HDPlanner | HDPlanner, own 100 px sensor |
|---|---|---|---|---|
| unchanged | 99.7% (98.1-99.9); 1221 px, n=292 | 99.3% (97.6-99.8); 1177 px, n=292 | 98.7% (96.6-99.5); 1348 px, n=292 | 99.0% (97.1-99.7); 1196 px, n=292 |
| drop | 97.7% (95.3-98.9); 1219 px, n=250 | 87.0% (82.7-90.3); 1186 px, n=250 | 97.0% (94.4-98.4); 1351 px, n=250 | 97.0% (94.4-98.4); 1187 px, n=250 |
| smash | 99.7% (98.1-99.9); 1231 px, n=293 | 99.3% (97.6-99.8); 1184 px, n=293 | 99.0% (97.1-99.7); 1361 px, n=293 | 99.3% (97.6-99.8); 1204 px, n=293 |
| both | 99.3% (97.6-99.8); 1227 px, n=277 | 94.7% (91.5-96.7); 1190 px, n=277 | 98.0% (95.7-99.1); 1358 px, n=277 | 98.7% (96.6-99.5); 1197 px, n=277 |

### Strict count
The same, but the unseen spot of a smashed wall counts against the explorer.

| Walls | ARiADNE | Large-Scale | HDPlanner | HDPlanner, own 100 px sensor |
|---|---|---|---|---|
| unchanged | 99.7% (98.1-99.9); 1221 px, n=292 | 99.3% (97.6-99.8); 1177 px, n=292 | 98.7% (96.6-99.5); 1348 px, n=292 | 99.0% (97.1-99.7); 1196 px, n=292 |
| drop | 97.7% (95.3-98.9); 1219 px, n=250 | 87.0% (82.7-90.3); 1186 px, n=250 | 97.0% (94.4-98.4); 1351 px, n=250 | 97.0% (94.4-98.4); 1187 px, n=250 |
| smash | 67.7% (62.2-72.7); 1189 px, n=141 | 60.0% (54.4-65.4); 1136 px, n=141 | 65.7% (60.1-70.8); 1307 px, n=141 | 70.0% (64.6-74.9); 1146 px, n=141 |
| both | 81.7% (76.9-85.6); 1202 px, n=198 | 76.7% (71.6-81.1); 1152 px, n=198 | 81.0% (76.2-85.0); 1323 px, n=198 | 82.3% (77.6-86.2); 1156 px, n=198 |

### What it says
- Large-Scale has the shortest routes at the shared 80 px sensor range, but finishes clearly fewer mazes when walls are dropped (87.0% against 97.0-97.7%). This is the headline.
- Why: Large-Scale ignores a spot from which it would see fewer than 5 new frontier points (a fixed setting; ARiADNE uses 3; HDPlanner uses 2, counted on a half-size map, so not directly comparable). Dropped walls leave small unseen corners, and it stops early. This explains 29 of its 39 unfinished drop mazes; in the other 10 it got stuck.
- Under the main count, smashed walls do not stop anyone finishing. Partly that is what the main count is built to do; average routes are still 5-13 px longer than on unchanged mazes (not quite the same set of mazes).
- Unchanged mazes: differences in the share finished are within noise.
- HDPlanner was trained with a 100 px sensor, so the shared 80 px range handicaps it. At 100 px its distance is level with Large-Scale's.

### Must be said beside the numbers
- **Explorers did not meet equally many changes.** Large-Scale takes shorter steps, so more decisions, so it met more changes (drop: 4.1 due per race against ARiADNE's 3.4). Re-raced on all 300 mazes with only the changes ARiADNE met, it finishes 263 with drops (261 as published, ARiADNE 293: -10.0 points, 95% interval -13.7 to -6.7) and 285 with both (284, ARiADNE 298: -4.3, -7.0 to -2.0), so the headline stands. Under the STRICT count its smash result rises from 180 to 207 (ARiADNE 203) and both from 230 to 244 (245), so those strict gaps say nothing about the explorers. Do not rank by them. The same check was not made for HDPlanner.
- The main count was added AFTER the first results were seen, because nearly all strict misses after smashes were only the smashed wall's own unseen spot. Both counts are published.
- Many differences were tested without correcting for it, so borderline ones may be chance.
- Paper page numbers in the claims come from the arXiv PDFs, not the IEEE pages.
- All three papers come from one research group.

Details: `task-14-report.md` in `.superpowers/sdd/2026-12-24-lost-in-the-dark/` (not in git).

## 2. Why explorers often don't use a path we clear into ground they already know
Asked for by the user, for the report and every other document.

Their goal is to map unseen ground, not to reach an exit, so they head for the edge between seen and unseen ground. If both sides of a new opening are already mapped, it shows nothing new and there is no reason to go. It may still serve as a shortcut. If it opens onto unseen ground, it creates a new edge and can attract them, once they have seen the opening or been told of it, and if the edge is big enough for the model to count.

Measured twice, on live-site races, not on the 300 test mazes. The two runs defined a case somewhat differently, and neither kept its raw records:

| | Walked through the opening, not told of it | Told of it |
|---|---|---|
| First run | 7 of 111 | 6 of 111 |
| Second run | 34 of 135 | 25 of 135 |

What both support: most of the time they do not walk through it, and telling them does not make them go more often. How often they do is NOT settled (about 1 in 16 or 1 in 4), so quote no single figure and do not write "never" or "ignore". Measure it properly before making it a headline.

## 3. We trained our own explorer, and why it did or didn't help
Asked for by the user. **Result (2026-12-26): the training did not measurably help.** 1,000 runs, 7,808 updates, about 2 hours on a free Colab T4. On the 200 held-back mazes, main count:

| Version | Changed finished | Unchanged finished | Route unchanged | Route changed |
|---|---|---|---|---|
| Large-Scale as released (minimum 5) | 195 | 199 | - | - |
| Large-Scale, minimum 4, no training | 197 | 198 | within 1% | within 1% |
| ours, 500 runs (minimum 4) | 197 | 199 | +0.4% | -0.5% |
| ours, 1,000 runs (minimum 4), chosen by the rule | 198 | 198 | +1.0% | +0.6% |

Likely reasons: a short run (the authors trained about 3 days), a starting model with little left to learn, and a weakness that sits mostly in the fixed minimum, which training cannot change. Not raced on the 300 test mazes.

- What: Large-Scale trained further on mazes whose walls change; 1,000 practice runs on free Colab.
- Before (200 practice mazes held back, strict count): 199 finished unchanged, 153 changed.
- Mistake found before the real run: giving up early was scored almost like finishing. Fixed.
- The rule for picking the best version was set before any result.
- A setting, not training: Large-Scale's minimum of 5 frontier points lowered to 4. On the 200 held-back mazes the published weights then finish 192 with drops (185 before) and 197 with drops and smashes (195 before), 198 unchanged (199 before), with routes within 1%. `ours` uses 4. The final test also races plain Large-Scale with 4, to separate the setting from the training.
- "Held back" means held back from OUR training. The authors may have trained the published model on those mazes; the 300 test mazes are not among them.
