/** A maze as an inked plan on parchment, drawn from its cells. */
import { COLS, ROWS, type Maze } from '../engine/grid';

/** The same speckle every time, from a position. */
const hash = (x: number, y: number, k = 0) => {
  const s = Math.sin(x * 127.1 + y * 311.7 + k * 74.7) * 43758.5453;
  return s - Math.floor(s);
};

/** A soft round stain. */
function blot(g: CanvasRenderingContext2D, x: number, y: number, r: number, colour: string) {
  const fade = g.createRadialGradient(x, y, 0, x, y, r);
  fade.addColorStop(0, colour);
  fade.addColorStop(1, 'transparent');
  g.fillStyle = fade;
  g.fillRect(x - r, y - r, r * 2, r * 2);
}

const sheets = new Map<string, HTMLCanvasElement>();

/** Aged parchment: mottling, fibres, a few stains and darkened edges. */
export function parchment(w: number, h: number): HTMLCanvasElement {
  const key = `${w}x${h}`;
  const made = sheets.get(key);
  if (made) return made;
  const sheet = document.createElement('canvas');
  [sheet.width, sheet.height] = [w, h];
  const g = sheet.getContext('2d')!;
  g.fillStyle = '#ecd9ab';
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 90; i++) {
    const light = hash(i, 1) < 0.45;
    blot(g, hash(i, 2) * w, hash(i, 3) * h, (0.04 + hash(i, 4) * 0.16) * w, light ? 'rgba(255,244,208,0.30)' : 'rgba(150,104,48,0.13)');
  }
  for (let i = 0; i < w * h * 0.012; i++) {
    g.fillStyle = hash(i, 5) < 0.5 ? 'rgba(110,76,36,0.22)' : 'rgba(255,246,214,0.35)';
    g.fillRect(hash(i, 6) * w, hash(i, 7) * h, 1 + hash(i, 8) * 1.4, 1);
  }
  const edge = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.55);
  edge.addColorStop(0, 'transparent');
  edge.addColorStop(1, 'rgba(112,66,22,0.45)');
  g.fillStyle = edge;
  g.fillRect(0, 0, w, h);
  sheets.set(key, sheet);
  return sheet;
}

/** The part of the board worth showing: the floor and a margin, in the sheet's shape. */
function frame(maze: Maze, aspect: number) {
  let x0 = COLS, y0 = ROWS, x1 = 0, y1 = 0;
  maze.cells.forEach((free, i) => {
    if (!free) return;
    x0 = Math.min(x0, i % COLS);
    x1 = Math.max(x1, (i % COLS) + 1);
    y0 = Math.min(y0, Math.floor(i / COLS));
    y1 = Math.max(y1, Math.floor(i / COLS) + 1);
  });
  // Never so close that a small maze looks like a large one.
  const w = Math.max(x1 - x0 + 3, (y1 - y0 + 3) * aspect, 24);
  return { x: (x0 + x1 - w) / 2, y: (y0 + y1 - w / aspect) / 2, w };
}

/**
 * Draws the maze to fill the canvas. Solid rock is a dark wash and open floor is
 * clean parchment, so it reads from the back of a room.
 */
export function drawPlan(canvas: HTMLCanvasElement, maze: Maze) {
  const { width, height } = canvas;
  const g = canvas.getContext('2d')!;
  g.drawImage(parchment(width, height), 0, 0);
  const view = frame(maze, width / height);
  const u = width / view.w;
  const v = u;
  const ox = -view.x * u;
  const oy = -view.y * v;
  const free = (c: number, r: number) => c >= 0 && r >= 0 && c < COLS && r < ROWS && maze.cells[r * COLS + c] === 1;

  // The rock: a thin wash of ink, pooling dark around the floor's edge.
  const floor = new Path2D();
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (free(c, r)) floor.rect(ox + c * u, oy + r * v, u + 0.7, v + 0.7);
  g.fillStyle = 'rgba(96,62,32,0.62)';
  g.fillRect(0, 0, width, height);
  for (let i = 0; i < 120; i++) {
    const r = (0.02 + hash(i, 14) * 0.07) * width;
    blot(g, hash(i, 12) * width, hash(i, 13) * height, r, hash(i, 11) < 0.5 ? 'rgba(58,34,16,0.16)' : 'rgba(205,166,108,0.14)');
  }
  g.save();
  g.shadowColor = 'rgba(30,16,6,0.95)';
  g.shadowBlur = u * 2.2;
  g.fillStyle = '#efdcae';
  g.fill(floor);
  g.fill(floor);
  g.restore();
  // Clean parchment for the floor itself.
  g.save();
  g.clip(floor);
  g.drawImage(parchment(width, height), 0, 0);
  g.fillStyle = 'rgba(255,240,200,0.30)';
  g.fillRect(0, 0, width, height);
  g.restore();

  // Hatching where rock meets floor, as a map maker would shade it.
  g.strokeStyle = 'rgba(38,22,10,0.75)';
  g.lineWidth = Math.max(1, u * 0.11);
  g.beginPath();
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      if (free(c, r)) continue;
      let near = false;
      for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) near ||= free(c + x, r + y);
      if (!near) continue;
      const x = ox + c * u;
      const y = oy + r * v;
      const lean = hash(c, r) < 0.5;
      for (let k = 1; k <= 3; k++) {
        const t = k / 3.6;
        g.moveTo(x + (lean ? t * u : 0), y + (lean ? 0 : t * v));
        g.lineTo(x + (lean ? 0 : t * u), y + t * v);
      }
    }
  g.stroke();

  // Flagstone joints, faint.
  g.strokeStyle = 'rgba(120,88,48,0.28)';
  g.lineWidth = 1;
  g.beginPath();
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      if (!free(c, r)) continue;
      if (free(c + 1, r)) {
        g.moveTo(ox + (c + 1) * u, oy + r * v + v * 0.2);
        g.lineTo(ox + (c + 1) * u, oy + r * v + v * 0.8);
      }
      if (free(c, r + 1)) {
        g.moveTo(ox + c * u + u * 0.2, oy + (r + 1) * v);
        g.lineTo(ox + c * u + u * 0.8, oy + (r + 1) * v);
      }
    }
  g.stroke();

  // The walls themselves: a heavy pen line with a slight tremble.
  const corner = (c: number, r: number): [number, number] => [ox + c * u + (hash(c, r, 1) - 0.5) * u * 0.22, oy + r * v + (hash(c, r, 2) - 0.5) * v * 0.22];
  g.strokeStyle = '#1d0f06';
  g.lineWidth = Math.max(1.6, u * 0.27);
  g.lineCap = 'round';
  g.beginPath();
  const stroke = (a: [number, number], b: [number, number]) => {
    g.moveTo(...a);
    g.lineTo(...b);
  };
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      if (!free(c, r)) continue;
      if (!free(c, r - 1)) stroke(corner(c, r), corner(c + 1, r));
      if (!free(c, r + 1)) stroke(corner(c, r + 1), corner(c + 1, r + 1));
      if (!free(c - 1, r)) stroke(corner(c, r), corner(c, r + 1));
      if (!free(c + 1, r)) stroke(corner(c + 1, r), corner(c + 1, r + 1));
    }
  g.stroke();

  // Where the explorers set out.
  const x = ox + (maze.start.c + 0.95) * u;
  const y = oy + (maze.start.r + 0.45) * v;
  star(g, x, y, Math.max(u * 1.1, width * 0.032));
}

/** The map maker's mark for the start: a compass star on a disc. */
export function star(g: CanvasRenderingContext2D, x: number, y: number, size: number) {
  g.beginPath();
  g.arc(x, y, size, 0, Math.PI * 2);
  g.fillStyle = '#163a5c';
  g.fill();
  g.lineWidth = size * 0.16;
  g.strokeStyle = '#f6e7bd';
  g.stroke();
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 - Math.PI / 2;
    const reach = i % 2 ? size * 0.24 : size * 0.82;
    g.lineTo(x + Math.cos(a) * reach, y + Math.sin(a) * reach);
  }
  g.closePath();
  g.fillStyle = '#ffd66b';
  g.fill();
}
