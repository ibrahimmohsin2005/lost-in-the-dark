# Notes for the report

Material kept for the report, slides and video. Take final numbers from `site/public/data/results.json`, not from here.

## 1. Results: 300 test mazes

**Status: snapshot of 2026-12-25 14:29, code at f5a91a8 on branch `train`. NOT REVIEWED YET. `ours` is not in it; adding it changes n and the mean distances a little.**

Each cell: share of the 300 mazes finished (95% Wilson interval); mean distance in pixels on the n mazes that every explorer finished in that row. "both" = drops and smashes mixed. Same mazes, start, changes and rules for every explorer. Explorers were not told about changes.

### Main count ("mapped")
Finished = at most 250 pixels unseen, not counting the empty spot where a wall was smashed out of the explorer's sight.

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
- Why: Large-Scale ignores a spot from which it would see fewer than 5 new frontier points (a fixed setting; ARiADNE uses 3, HDPlanner 2). Dropped walls leave small unseen corners, and it stops early.
- Smashed walls hardly matter to anyone under the main count.
- Unchanged mazes: differences in the share finished are within noise.
- HDPlanner was trained with a 100 px sensor, so the shared 80 px range handicaps it. At 100 px its distance is level with Large-Scale's.

### Must be said beside the numbers
- The main count was added AFTER the first results were seen, because nearly all strict misses after smashes were only the smashed wall's own unseen spot. Both counts are published.
- Many differences were tested without correcting for it, so borderline ones may be chance.
- Paper page numbers in the claims come from the arXiv PDFs, not the IEEE pages.
- All three papers come from one research group.

Details: `task-14-report.md` in `.superpowers/sdd/2026-12-24-lost-in-the-dark/` (not in git).

## 2. Why explorers ignore a path we clear into ground they already know
Asked for by the user, for the report and every other document.

Their goal is to map unseen ground, not to reach an exit, so they head for the edge between seen and unseen ground. If both sides of a new opening are already mapped, it shows nothing new and there is no reason to go. It may still serve as a shortcut. If it opens onto unseen ground, it creates a new edge and can attract them.

Measured: 49 changed races, 111 explorer runs, openings between known areas. They walked through the opening in 7 of 111 without being told of it and 6 of 111 when told.

## 3. We trained our own explorer, and why it did or didn't help
Asked for by the user. To be filled in when the Colab result is back.

- What: Large-Scale trained further on mazes whose walls change; 1,000 practice runs on free Colab.
- Before (200 practice mazes held back, strict count): 199 finished unchanged, 153 changed.
- Mistake found before the real run: giving up early was scored almost like finishing. Fixed.
- The rule for picking the best version was set before any result.
