# Training `ours`

Fine-tunes the released Large-Scale policy (Cao et al., RA-L 2024,
marmotlab/large-scale-DRL-exploration at `8aabb0d`, MIT licence) on mazes whose
walls change mid-run. Run from `lab/`, with `lab/vendor` fetched.

    python -m train.validate --tag before          # the released weights
    python -m train.run --minutes 60 --validate-every 0
    python -m train.run --episodes 10000 --resume  # validates every 2000
    python -m train.validate --tag after --checkpoint train/out/checkpoint.pth

Everything goes to `train/out/` (not in git): `checkpoint.pth` (every 8 minutes
and on stop), `best.pth`, `train.jsonl`, `validation-*.json` and the policy of
every version checked (`policy-ep*.onnx`). Ctrl-C saves and ends within seconds. A resume keeps the networks, optimisers, alpha and counters; the replay
buffer refills first.

## On Colab

    python -m train.make_zip    # writes train/out/ours-training-2.zip (68 MB)

Upload the zip to a Google Drive folder `lost-in-the-dark/`, open `colab.ipynb`
in Colab and Run all. The zip holds `darklab`, `train`, the authors' `model.py`,
licence and checkpoint, and the 5,601 maze pictures with the split already made
(`split.json`), so it needs nothing from this repository.

## Taken from the authors unchanged

| What | Where in their code |
|---|---|
| Networks (`model.py` is imported from `lab/vendor`) | `model.py:206-301` |
| SAC losses, 8 updates per finished episode, gradient clips | `driver.py:172-257` |
| Target networks copied after 64 updates | `driver.py:289-296` |
| Entropy target `0.05 log 20`, gamma 1 | `driver.py:68`, `parameter.py:13` |
| Replay 2500, minimum 1000, batch 64, learning rates | `parameter.py:1-3,12`, `driver.py:62-65` |
| Start: policy, both critics, all four optimisers, log alpha | `driver.py:74-92` |
| Moves sampled from the policy | `worker.py:162-175` |
| Reward `-travel/64 + frontiers gone/50`, +20 at the end | `env.py:117-118`, `149-162` |
| Critic graph of the whole maze and its features | `ground_truth_graph.py`, `worker.py:92-160` |

The released checkpoint's learning-rate scheduler states are ignored, as the
released `driver.py` has no scheduler.

## What differs

- **The maze.** Half the episodes get 3-6 drops or smashes at decisions 3-40.
- **The environment** is `darklab` (the site's engine) instead of their `env.py`:
  the planning graph is rebuilt from the belief at every decision. An episode
  ends as a live race does: explored (at most 250 reachable pixels unseen, which
  earns the +20), 128 decisions, or stopped/trapped with no edit still to come.
  The 128-step end bootstraps, as theirs does; the others are final, as their
  "no utility left" is. Stopped and trapped earn no +20.
- The next state of a transition is the next decision, after any edit. The
  reward's frontier count is taken before the edit, so the policy is not paid for
  what the audience does.
- The critic's graph is rebuilt after every edit. Its mask hides slot 0 and the
  unused slots; theirs hides every slot whose node index is 0.
- Batches are padded to the largest graph in them (a multiple of 32), not to 360.
  Padding is masked, so this changes speed only.
- **Warm-up:** the first 256 updates train the critics only.
- Plain `multiprocessing` instead of Ray: one collector per processor (2 to 8)
  and one learner. One episode more than there are collectors is in flight.
- For speed, with the same results (`tests/test_shift_env.py` compares one
  update with the authors' on CPU): the attention mask is one boolean tensor
  (`attention.py`), and each critic is run once per update, not twice.

## Measures

`darklab/metrics.py` holds the one definition of stuck and of hitting the move
limit, for validation and the final evaluation. Validation exports the policy to
ONNX and races it with `darklab.robots.run_race` on 200 training mazes held back
with seed 2026 (none in the gallery or the evaluation set), unchanged and with a
fixed set of edits. The best version has the most changed mazes fully explored,
then the shortest changed routes, among those whose unchanged routes are within
5% of the original's.
