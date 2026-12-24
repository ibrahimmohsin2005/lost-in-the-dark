/** Plain messages for when there is no 3D, with a summary that stays readable. */
const PAPERS = [
  ['ARiADNE', 'ICRA 2023', 'https://ieeexplore.ieee.org/document/10160565/'],
  ['Large-Scale Robot Exploration', 'RA-L 2024', 'https://ieeexplore.ieee.org/document/10476684/'],
  ['HDPlanner', 'RA-L 2025', 'https://ieeexplore.ieee.org/document/10767278/'],
] as const;

export function createNotice(message: string): HTMLElement {
  const notice = document.createElement('main');
  notice.className = 'notice';
  notice.innerHTML = `
    <h1></h1>
    <section id="findings">
      <h2>Lost in the Dark</h2>
      <p>AI robots race to explore an unknown maze. The audience changes the maze while they are inside it,
      and we watch which of them cope.</p>
      <p>The robots follow three IEEE papers:</p>
      <ul>${PAPERS.map(([name, venue, url]) => `<li><a href="${url}">${name} (${venue})</a></li>`).join('')}</ul>
    </section>`;
  notice.querySelector('h1')!.textContent = message;
  return notice;
}
