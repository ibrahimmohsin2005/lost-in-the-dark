Rebuild: `BLENDER=/path/to/blender sh art/characters/build.sh knight|ranger|wizard|rogue` (Blender 5.2 LTS).
Review renders: `node art/characters/render/shots.mjs <outdir> <prefix> close turn game walk`
(needs `npm ci` in site/ and Playwright; set PLAYWRIGHT to its package folder).
`node art/characters/render/shots.mjs <outdir> task3d all` renders all four side by side.

Each explorer is one module (knight.py, ranger.py, wizard.py, rogue.py). Shared pieces are in
lib/: `motion.py` (idle, walk, stuck posed by hand targets), `skirt.py` (robes and coat tails on
bone chains, kept outside the legs), `parts.py` (clothing), `fabric.py` (materials). The knight
keeps its own clips in `anim.py`.
