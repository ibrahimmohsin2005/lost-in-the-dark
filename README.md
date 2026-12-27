# Lost in the Dark

AI explorers race through a dark maze. Each one lights up only what it has seen, and the one that maps the whole maze with the least walking wins. While they race, you can drop walls in front of them or smash walls down.

**Play it: https://ibrahimmohsin2005.github.io/lost-in-the-dark/** (any recent browser with WebGL, nothing to install)

![A race in progress](screenshots/04-race.png)

A class project by Ibrahim Mohsin and Talha Zubair. It compares three IEEE papers on the same problem, exploring an unknown place with as little walking as possible, and adds a test the papers don't have: walls that change during the run.

## The explorers

| Explorer | Figure | Paper | Model on Hugging Face |
|---|---|---|---|
| ARiADNE | Knight | [ICRA 2023](https://ieeexplore.ieee.org/document/10160565/) | [lost-in-the-dark-ariadne](https://huggingface.co/Ibrahim2005Mohsin/lost-in-the-dark-ariadne) |
| Large-Scale | Ranger | [RA-L 2024](https://ieeexplore.ieee.org/document/10476684/) | [lost-in-the-dark-large-scale](https://huggingface.co/Ibrahim2005Mohsin/lost-in-the-dark-large-scale) |
| HDPlanner | Wizard | [RA-L 2025](https://ieeexplore.ieee.org/document/10767278/) | [lost-in-the-dark-hdplanner](https://huggingface.co/Ibrahim2005Mohsin/lost-in-the-dark-hdplanner) |
| Ours | Rogue | Large-Scale, trained further by us on changing mazes | [lost-in-the-dark-ours](https://huggingface.co/Ibrahim2005Mohsin/lost-in-the-dark-ours) |

The first three use the authors' released weights, converted to ONNX. All four networks run live in your browser. Nothing in a race is recorded beforehand, and no server is involved.

## What we found

Share of 300 mazes finished, all under the same rules. "Finished" is our main count, which forgives a hole smashed where the explorer never looked.

| Walls | ARiADNE | Large-Scale | HDPlanner |
|---|---|---|---|
| Unchanged | 99.7% | 99.3% | 98.7% |
| Dropped | 97.7% | **87.0%** | 97.0% |
| Smashed | 99.7% | 99.3% | 99.0% |
| Both | 99.3% | 94.7% | 98.0% |

- In mazes that stay the same, Large-Scale walks the shortest routes.
- When walls drop, Large-Scale finishes about 10 points fewer mazes than the others. A likely reason is a fixed setting that makes it ignore small unseen corners.
- **Our own training did not measurably help.** On 200 other mazes with changing walls, ours finished 198. The original finished 195, and the original with that one setting lowered and no training finished 197. Ours was not run on the 300 test mazes, so it is not in the table.

The website's "Test results" page has the full results, including the stricter count and the limits of the comparison.

### Why don't they run to a path I just cleared?

Their goal is to map unseen ground, not to reach an exit. If both sides of a new opening are already mapped, it shows them nothing new, so they often don't use it. If it opens onto unseen ground, it can draw them in once they have seen it or been told about it, and if there is enough unseen edge there for the model to count.

## Run the website

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/ibrahimmohsin2005/lost-in-the-dark.git
cd lost-in-the-dark/site
npm install
npm run dev
```

Open the address it prints. The models are already in the repository, in `site/public/models/`.

To build the finished site and serve it:

```bash
npm run build
npx vite preview
```

The result is plain files in `site/dist/`, which any static host can serve. Every push to `main` tests the site and publishes it to GitHub Pages.

### Controls during a race

| Key | Does |
|---|---|
| `W` / `S` | Pick "Drop a wall" / "Smash a wall", then click the maze. The darkness lifts for you while a tool is selected; the explorers learn nothing from it |
| `Esc` | Put the tool away |
| `1` to `4` | See only what one explorer knows, and the moves it is weighing up |
| `D` / `F` | Automatic camera / free camera |
| `Space` / `R` | Pause / restart |

## Run the experiments

You need Python 3.11 or newer and git. From the repository root:

```bash
cd lab
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"
bash scripts/fetch_vendor.sh   # the authors' code, weights and mazes
```

| Command (in `lab/`) | Does |
|---|---|
| `python -m eval.run` | Races the published explorers on the 300 mazes and rewrites the website's results file |
| `python -m darklab.export` | Converts the authors' weights to ONNX |
| `python -m eval.choose DIR` | Compares saved versions of our explorer on the 200 held-back mazes |

Our training ran on a free Google Colab GPU. The steps are in [lab/train/README.md](lab/train/README.md).

## Tests

```bash
cd site && npm test          # includes replaying Python races move for move
cd site && npm run e2e       # in a real browser, set up for a Mac; first run: npx playwright install chromium
cd lab && python -m pytest   # the Python simulator and evaluation
```

## What is where

| Folder | Holds |
|---|---|
| `site/` | The website: TypeScript, Three.js, and ONNX Runtime Web in a background worker |
| `lab/darklab/` | The Python simulator that the website's version is checked against |
| `lab/eval/` | The experiments and their raw results |
| `lab/train/` | Training our own explorer |
| `docs/` | Design notes and the notes behind the report |
| `screenshots/` | Pictures of the site |

## Credits

The models, the maze sets and the parts of the simulator based on the authors' code come from the [MARMot Lab](https://github.com/marmotlab) at the National University of Singapore, under the MIT licence. The licences are beside the models in `site/public/models/`. Textures and props are from [Poly Haven](https://polyhaven.com) (CC0). The fonts are Cinzel and Alegreya (SIL Open Font License). The characters are our own. The code was written with the help of an AI coding assistant, Claude Code.
