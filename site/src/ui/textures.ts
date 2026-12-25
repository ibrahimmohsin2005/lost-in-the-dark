/** The dungeon's stone for the style sheets, from the site's own assets at any sub-path. */
export function textures() {
  for (const name of ['floor', 'rubble', 'dressed'])
    document.documentElement.style.setProperty(`--${name}`, `url("${new URL(`./assets/textures/${name}_diff.webp`, document.baseURI).href}")`);
}
