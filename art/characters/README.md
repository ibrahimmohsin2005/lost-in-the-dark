Rebuild: `BLENDER=/path/to/blender sh art/characters/build.sh knight` (Blender 5.2 LTS).
Review renders: `node art/characters/render/shots.mjs <outdir> <prefix> close turn game walk`
(needs `npm ci` in site/ and Playwright; set PLAYWRIGHT to its package folder).
