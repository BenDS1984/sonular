/** Drawing of a wavetable on the module's screen, in 2D (the wave you hear) or 3D (all waves in a row). */
import type { Wavetable } from '../../engine/core/wavetable';

export interface TableColors {
  line: string;
  soft: string;
  grid: string;
  bg: string;
}

/** The wave at place x (0..1 of the cycle) in frame `f` (fractional: the two neighbours are mixed). */
function waveAt(table: Wavetable, f: number, x: number): number {
  const { length, data } = table.levels[0]!;
  const f0 = Math.min(table.frames - 1, Math.floor(f));
  const f1 = Math.min(table.frames - 1, f0 + 1);
  const t = f - f0;
  const p = x * length;
  const i = Math.floor(p);
  const u = p - i;
  const at = (fr: number) => {
    const b = fr * length;
    return data[b + (i % length)]! * (1 - u) + data[b + ((i + 1) % length)]! * u;
  };
  return t === 0 ? at(f0) : at(f0) * (1 - t) + at(f1) * t;
}

function trace(ctx: CanvasRenderingContext2D, fn: (x: number) => number, ox: number, oy: number, w: number, amp: number, n: number): void {
  ctx.beginPath();
  for (let j = 0; j <= n; j++) {
    const x = ox + (j / n) * w;
    const y = oy - fn(j / n) * amp;
    if (j) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
  }
}

/** A thin bar along the bottom with a marker: where in the table the sound is (follows an LFO on the position input). */
function drawScrub(ctx: CanvasRenderingContext2D, position: number, W: number, H: number, c: TableColors): void {
  const x0 = 8;
  const x1 = W - 8;
  const y = H - 7;
  ctx.lineCap = 'round';
  ctx.lineWidth = 3;
  ctx.strokeStyle = c.grid;
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x1, y);
  ctx.stroke();
  const x = x0 + (x1 - x0) * Math.max(0, Math.min(1, position));
  ctx.strokeStyle = c.line;
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x, y);
  ctx.stroke();
  ctx.fillStyle = c.soft;
  ctx.beginPath();
  ctx.arc(x, y, 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineCap = 'butt';
}

/** `position` is 0..1 along the table; width and height are in CSS pixels (the context is already scaled). */
export function drawTable(
  ctx: CanvasRenderingContext2D,
  table: Wavetable | undefined,
  position: number,
  view3d: boolean,
  W: number,
  H: number,
  c: TableColors,
  /** Height kept free at the top for the controls that sit on the screen. */
  inset = 0,
): void {
  ctx.clearRect(0, 0, W, H);
  if (!table) return;
  ctx.save();
  ctx.translate(0, inset);
  H -= inset;
  const f = Math.max(0, Math.min(1, position)) * (table.frames - 1);
  ctx.lineJoin = 'round';

  if (!view3d) {
    ctx.lineWidth = 1;
    ctx.strokeStyle = c.grid;
    ctx.beginPath();
    for (let i = 1; i < 4; i++) {
      ctx.moveTo(0, (H * i) / 4);
      ctx.lineTo(W, (H * i) / 4);
    }
    for (let i = 1; i < 8; i++) {
      ctx.moveTo((W * i) / 8, 0);
      ctx.lineTo((W * i) / 8, H);
    }
    ctx.stroke();
    const amp = H * 0.34;
    // The neighbouring waves, faintly: where the sound is heading.
    for (const d of [-2, -1, 1, 2]) {
      const q = Math.round(f) + d;
      if (q < 0 || q >= table.frames) continue;
      trace(ctx, (x) => waveAt(table, q, x), 0, H / 2 - 4, W, amp, 200);
      ctx.globalAlpha = 0.22 / Math.abs(d);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = c.line;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    trace(ctx, (x) => waveAt(table, f, x), 0, H / 2 - 4, W, amp, Math.min(400, Math.round(W)));
    ctx.lineWidth = 2;
    ctx.strokeStyle = c.line;
    ctx.stroke();
    drawScrub(ctx, position, W, H, c);
    ctx.restore();
    return;
  }

  // 3D: the waves one behind the other, each a little higher and further to the right. They are
  // drawn from the back to the front, the wave you hear in its own place in that order, so every
  // wave hides what lies behind it and nothing in front of it.
  const amp = H * 0.13;
  const w = W * 0.72;
  const dx = (W - w - 16) / Math.max(1, table.frames - 1);
  const dy = (H - 2 * amp - 24) / Math.max(1, table.frames - 1);
  const one = (fn: (x: number) => number, q: number, color: string, lw: number, alpha: number) => {
    const ox = 8 + q * dx;
    const oy = H - amp - 17 - q * dy;
    trace(ctx, fn, ox, oy, w, amp, 120);
    ctx.save();
    ctx.lineTo(ox + w, oy + amp + dy);
    ctx.lineTo(ox, oy + amp + dy);
    ctx.closePath();
    ctx.fillStyle = c.bg;
    ctx.fill();
    ctx.restore();
    trace(ctx, fn, ox, oy, w, amp, 120);
    ctx.globalAlpha = alpha;
    ctx.lineWidth = lw;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.globalAlpha = 1;
  };
  const faint = (q: number) => 0.3 + 0.5 * (1 - q / table.frames);
  let q = table.frames - 1;
  for (; q > f; q--) one((x) => waveAt(table, q, x), q, c.line, 1, faint(q));
  one((x) => waveAt(table, f, x), f, c.soft, 2, 1);
  for (; q >= 0; q--) one((x) => waveAt(table, q, x), q, c.line, 1, faint(q));
  drawScrub(ctx, position, W, H, c);
  ctx.restore();
}
