/** Plain messages for when there is no 3D, with the findings still readable below. */
import { createFindings } from './ui/findings';

export function createNotice(message: string): HTMLElement & { dispose(): void } {
  const notice = document.createElement('main');
  notice.className = 'notice';
  const heading = document.createElement('h1');
  heading.textContent = message;
  const page = createFindings();
  const findings = page.element;
  findings.id = 'findings';
  notice.append(heading, findings);
  return Object.assign(notice, {
    dispose() {
      page.dispose();
      notice.remove();
    },
  });
}
