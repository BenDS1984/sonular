/**
 * Generates the built-in wavetables into src/wavetables/ (24-bit mono wav, 2048 samples per
 * frame, 32 frames). Run with `node scripts/make-wavetables.mjs`.
 *
 * The wav files are the source of truth the app reads; this script only documents how they were
 * made and lets them be regenerated. Every table is made from maths, so there are no licences
 * to worry about. File names are `NN-name.wav`: NN is the table's permanent id (patches store it).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FRAME = 2048;
const FRAMES = 32;
const MAX_H = 400; // highest harmonic written: the oscillator band-limits further per note
const out = fileURLToPath(new URL('../src/wavetables/', import.meta.url));
mkdirSync(out, { recursive: true });

const SIN = new Float64Array(FRAME);
for (let i = 0; i < FRAME; i++) SIN[i] = Math.sin((2 * Math.PI * i) / FRAME);

/** A frame from harmonic amplitudes amp(k) and phases ph(k) (in turns), peak-normalised. */
function additive(amp, ph = () => 0) {
  const f = new Float64Array(FRAME);
  for (let k = 1; k <= MAX_H; k++) {
    const a = amp(k);
    if (a === 0) continue;
    const shift = ((Math.round(ph(k) * FRAME) % FRAME) + FRAME) % FRAME; // phase of this harmonic, in turns
    for (let n = 0; n < FRAME; n++) f[n] += a * SIN[(k * n + shift) % FRAME];
  }
  return f;
}

function normalise(f) {
  let peak = 0;
  let mean = 0;
  for (const v of f) mean += v;
  mean /= f.length;
  for (let i = 0; i < f.length; i++) f[i] -= mean;
  for (const v of f) peak = Math.max(peak, Math.abs(v));
  if (peak > 0) for (let i = 0; i < f.length; i++) f[i] /= peak;
  return f;
}

const lerp = (a, b, t) => a + (b - a) * t;

const tables = {
  // Sine, triangle, saw, square: each glides into the next.
  '01-basic': (p) => {
    const saw = (k) => 1 / k;
    const sq = (k) => (k % 2 ? 1 / k : 0);
    const tri = (k) => (k % 2 ? ((k % 4 === 1 ? 1 : -1) / (k * k)) : 0);
    const sets = [(k) => (k === 1 ? 1 : 0), tri, saw, sq];
    const s = p * 3;
    const i = Math.min(2, Math.floor(s));
    const t = s - i;
    return additive((k) => lerp(sets[i](k), sets[i + 1](k), t));
  },
  // A pulse that gets narrower: 50% down to 4%.
  '02-pulse': (p) => {
    const w = lerp(0.5, 0.04, p);
    return additive((k) => (2 / (Math.PI * k)) * Math.sin(Math.PI * k * w), (k) => 0.25 - (k * w) / 2);
  },
  // Organ drawbars opening one after the other.
  '03-organ': (p) => {
    const bars = [1, 2, 3, 4, 6, 8];
    return additive((k) => {
      const i = bars.indexOf(k);
      if (i < 0) return 0;
      return k === 1 ? 1 : Math.max(0, Math.min(1, p * (bars.length - 0.5) - (i - 1))) * 0.7;
    });
  },
  // Vowels a - e - i - o - u: a saw shaped by two formants.
  '04-vocal': (p) => {
    const vowels = [[700, 1200], [450, 1950], [300, 2300], [450, 800], [320, 700]];
    const s = p * 4;
    const i = Math.min(3, Math.floor(s));
    const t = s - i;
    const f1 = lerp(vowels[i][0], vowels[i + 1][0], t);
    const f2 = lerp(vowels[i][1], vowels[i + 1][1], t);
    const base = 110;
    const formant = (h, f, bw) => Math.exp(-0.5 * Math.pow((h * base - f) / bw, 2));
    return additive((k) => (1 / Math.pow(k, 0.6)) * (formant(k, f1, 130) + 0.6 * formant(k, f2, 220) + 0.02));
  },
  // A sine bent by phase modulation: from pure to harsh.
  '05-digital': (p) => {
    const f = new Float64Array(FRAME);
    const d = p * 7;
    for (let n = 0; n < FRAME; n++) {
      const x = (2 * Math.PI * n) / FRAME;
      f[n] = Math.sin(x + d * Math.sin(2 * x) * 0.5 + d * 0.3 * Math.sin(3 * x));
    }
    return f;
  },
  // Metallic: frequency modulation with a ratio of 5 to 1.
  '06-metal': (p) => {
    const f = new Float64Array(FRAME);
    const d = p * 6;
    for (let n = 0; n < FRAME; n++) {
      const x = (2 * Math.PI * n) / FRAME;
      f[n] = Math.sin(x + d * Math.sin(5 * x)) + 0.5 * Math.sin(3 * x + d * 0.5 * Math.sin(7 * x));
    }
    return f;
  },
  // A saw with a filter that opens (dark to bright).
  '07-sweep': (p) => {
    const cut = lerp(2, 200, p * p);
    return additive((k) => (1 / k) / (1 + Math.pow(k / cut, 4)));
  },
  // Soft, hollow tone that gets more and more odd harmonics (clarinet-like).
  '08-hollow': (p) => additive((k) => (k % 2 ? 1 / Math.pow(k, lerp(2.2, 0.9, p)) : (1 / Math.pow(k, 2.5)) * (1 - p) * 0.5)),
};

function wav24(samples) {
  const n = samples.length;
  const buf = Buffer.alloc(44 + n * 3);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 3, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(44100, 24);
  buf.writeUInt32LE(44100 * 3, 28);
  buf.writeUInt16LE(3, 32);
  buf.writeUInt16LE(24, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 3, 40);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-8388607, Math.min(8388607, Math.round(samples[i] * 8388607 * 0.98)));
    buf.writeIntLE(v, 44 + i * 3, 3);
  }
  return buf;
}

for (const [name, make] of Object.entries(tables)) {
  const all = new Float32Array(FRAMES * FRAME);
  for (let f = 0; f < FRAMES; f++) all.set(normalise(make(f / (FRAMES - 1))), f * FRAME);
  writeFileSync(`${out}${name}.wav`, wav24(all));
  console.log(`wrote ${name}.wav`);
}
