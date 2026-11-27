/**
 * Tests for the Wavetable Oscillator: pitch, level, the table files, aliasing, position, unison,
 * stereo spread, clicks when knobs jump, and edge cases. Everything renders offline; nothing is played.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { estimateFrequency, powerSpectrum, rms } from '../../dsp/testUtils';
import { BLOCK_SIZE } from '../core/types';
import {
  FRAME_SIZE,
  buildWavetable,
  decodeWavetableFile,
  levelCutoff,
  mipLevelFor,
  parseTableFileName,
  wavetableBank,
} from '../core/wavetable';
import { WavetableOsc } from './WavetableOsc';

const SR = 48000;
const DIR = fileURLToPath(new URL('../../wavetables/', import.meta.url));

function loadFiles(): void {
  wavetableBank.clear();
  for (const file of readdirSync(DIR)) {
    const info = parseTableFileName(file);
    if (!info) continue;
    wavetableBank.set(buildWavetable(info.id, info.name, decodeWavetableFile(new Uint8Array(readFileSync(DIR + file)))));
  }
}

beforeAll(loadFiles);

function make(params: Record<string, number> = {}): WavetableOsc {
  const osc = new WavetableOsc(SR);
  for (const [k, v] of Object.entries(params)) osc.setParam(k, v);
  osc.reset();
  return osc;
}

interface Inputs {
  pitch?: (i: number) => number;
  tune?: (i: number) => number;
  position?: (i: number) => number;
}

/** Render `samples` samples; `during` may change settings between blocks. */
function render(
  osc: WavetableOsc,
  samples: number,
  inputs: Inputs = {},
  during?: (block: number) => void,
): { L: Float32Array; R: Float32Array } {
  const L = new Float32Array(samples);
  const R = new Float32Array(samples);
  const bufs = [new Float32Array(BLOCK_SIZE), new Float32Array(BLOCK_SIZE), new Float32Array(BLOCK_SIZE)];
  const fns = [inputs.pitch, inputs.tune, inputs.position];
  const outs = [new Float32Array(BLOCK_SIZE), new Float32Array(BLOCK_SIZE)];
  for (let pos = 0, b = 0; pos < samples; pos += BLOCK_SIZE, b++) {
    during?.(b);
    const n = Math.min(BLOCK_SIZE, samples - pos);
    for (let c = 0; c < 3; c++) {
      const f = fns[c];
      for (let i = 0; i < n; i++) bufs[c]![i] = f ? f(pos + i) : 0;
    }
    osc.process(bufs, [!inputs.pitch, !inputs.tune, !inputs.position], outs, n);
    L.set(outs[0]!.subarray(0, n), pos);
    R.set(outs[1]!.subarray(0, n), pos);
  }
  return { L, R };
}

const db = (x: number) => 20 * Math.log10(Math.max(x, 1e-12));
const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

/** Largest third difference in 2 ms windows from `from`: grows sharply with any step or spike. */
function roughness(x: Float32Array, from: number, to = x.length): number {
  let worst = 0;
  for (let i = from + 3; i < to; i++) {
    const d = x[i]! - 3 * x[i - 1]! + 3 * x[i - 2]! - x[i - 3]!;
    worst = Math.max(worst, Math.abs(d));
  }
  return worst;
}

describe('Wavetable files', () => {
  it('are found, named and numbered from their file names', () => {
    expect(parseTableFileName('01-basic.wav')).toEqual({ id: 1, name: 'Basic' });
    expect(parseTableFileName('/x/12-pulse-width.wav')).toEqual({ id: 12, name: 'Pulse width' });
    expect(parseTableFileName('readme.md')).toBeNull();
    const ids = wavetableBank.list().map((t) => t.id);
    expect(ids.length).toBeGreaterThanOrEqual(8);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('hold whole frames without DC offset', () => {
    for (const t of wavetableBank.list()) {
      expect(t.frames, t.name).toBeGreaterThanOrEqual(2);
      const { length, data } = t.levels[0]!;
      for (let f = 0; f < t.frames; f++) {
        let mean = 0;
        let pk = 0;
        for (let i = 0; i < length; i++) {
          mean += data[f * length + i]!;
          pk = Math.max(pk, Math.abs(data[f * length + i]!));
        }
        expect(Math.abs(mean / length), `${t.name} frame ${f} DC`).toBeLessThan(1e-4);
        expect(pk, `${t.name} frame ${f} level`).toBeGreaterThan(0.5);
        expect(pk, `${t.name} frame ${f} level`).toBeLessThan(1.4);
      }
    }
  });

  it('are rejected when too short for one frame', () => {
    expect(() => buildWavetable(99, 'x', new Float32Array(FRAME_SIZE - 1))).toThrow();
  });

  it('pick a band-limited copy that stays below Nyquist', () => {
    for (const f of [20, 100, 440, 1000, 3000, 8000, 12000]) {
      const l = mipLevelFor(f / SR);
      expect(levelCutoff(l) * f, `${f} Hz`).toBeLessThanOrEqual(SR / 2 + 1);
      // ... and not duller than necessary: the harmonics reach at least 19 kHz (and every one that
      // fits below Nyquist is kept when there are fewer than 24 of them), and the next brighter copy
      // would already be too bright.
      if (l > 0) expect(levelCutoff(l) * f, `${f} Hz`).toBeGreaterThan(SR / 2 / 1.27 - f);
      if (SR / 2 / f < 24) expect(levelCutoff(l), `${f} Hz`).toBe(Math.floor(SR / 2 / f));
      if (l > 0) expect(levelCutoff(l - 1) * f, `${f} Hz`).toBeGreaterThanOrEqual(SR / 2 - 1);
    }
  });
});

describe('Wavetable Oscillator sound', () => {
  it('plays the pitch it is given', () => {
    for (const pitch of [-2, -1, 0, 1, 2]) {
      const { L } = render(make({ table: 1, position: 0 }), SR, { pitch: () => pitch });
      expect(estimateFrequency(L.subarray(4800)), `${pitch} octaves`).toBeCloseTo(261.6256 * 2 ** pitch, 0);
    }
  });

  it('is tuned by Tune and Fine, and by the tune input', () => {
    const f = (params: Record<string, number>, inputs: Inputs = {}) => estimateFrequency(render(make({ table: 1, position: 0, ...params }), SR, inputs).L.subarray(4800));
    expect(f({ tune: 12 })).toBeCloseTo(523.25, 0);
    expect(f({ fine: 100 })).toBeCloseTo(261.6256 * 2 ** (1 / 12), 0);
    expect(f({}, { tune: () => 0.5 })).toBeCloseTo(261.6256 * 2 ** 1, 0);
  });

  it('has the loudness of the Level knob (a sine at 70% peaks at 0.7)', () => {
    const { L, R } = render(make({ table: 1, position: 0, level: 0.7, spread: 0 }), SR / 2);
    expect(peak(L.subarray(4800))).toBeCloseTo(0.7, 1);
    expect(peak(R.subarray(4800))).toBeCloseTo(0.7, 1);
  });

  it('is silent at Level 0', () => {
    const { L } = render(make({ level: 0 }), 4800);
    expect(peak(L.subarray(480))).toBeLessThan(1e-6);
  });

  it('moves through the table with Position: sine at the start, square at the end of Basic', () => {
    const at = (position: number) => render(make({ table: 1, position, level: 1 }), SR / 2).L.subarray(4800);
    // A sine has an RMS of 0.707; a square of 1.
    expect(rms(at(0))).toBeCloseTo(0.707, 1);
    expect(rms(at(1))).toBeGreaterThan(0.8);
    // Halfway the wave is neither.
    expect(rms(at(0.5))).toBeGreaterThan(rms(at(0)) + 0.02);
    expect(rms(at(0.5))).toBeLessThan(rms(at(1)));
  });

  it('adds the position input to the knob and keeps it inside the table', () => {
    const knob = render(make({ table: 1, position: 0.5, level: 1 }), SR / 2).L.subarray(4800);
    const cv = render(make({ table: 1, position: 0, level: 1 }), SR / 2, { position: () => 0.5 }).L.subarray(4800);
    expect(rms(cv)).toBeCloseTo(rms(knob), 2);
    const over = render(make({ table: 1, position: 0.8, level: 1 }), SR / 2, { position: () => 5 }).L.subarray(4800);
    const end = render(make({ table: 1, position: 1, level: 1 }), SR / 2).L.subarray(4800);
    expect(rms(over)).toBeCloseTo(rms(end), 2);
  });

  it('reports where it plays now (knob plus input)', () => {
    const osc = make({ table: 1, position: 0.25 });
    render(osc, 4800, { position: () => 0.25 });
    const m = new Float32Array(1);
    osc.readMeters(m, 0);
    expect(m[0]).toBeCloseTo(0.5, 2);
  });
});

describe('Wavetable Oscillator aliasing', () => {
  /** Energy not on a harmonic of the note, relative to the energy on them (dB). */
  function aliasDb(table: number, position: number, bin: number): number {
    const n = 65536;
    // A note exactly on an FFT bin, so every harmonic falls on a bin of its own.
    const hz = (bin * SR) / n;
    const pitch = Math.log2(hz / 261.6255653);
    const x = render(make({ table, position, level: 1 }), n + 4800, { pitch: () => pitch }).L.subarray(4800, 4800 + n);
    const p = powerSpectrum(x);
    let harm = 0;
    let other = 0;
    for (let k = 1; k < p.length - 8; k++) {
      const nearest = Math.round(k / bin) * bin;
      // Blackman-Harris leaks about 4 bins either side of a line.
      if (Math.abs(k - nearest) <= 4 && nearest > 0) harm += p[k]!;
      else other += p[k]!;
    }
    return 10 * Math.log10(other / harm);
  }

  for (const [name, table, position] of [['saw', 1, 2 / 3], ['square', 1, 1], ['metal', 6, 1], ['digital', 5, 1]] as const) {
    for (const bin of [1999, 4001, 7001]) {
      it(`stays clean for ${name} at ${Math.round((bin * SR) / 65536)} Hz`, () => {
        expect(aliasDb(table, position, bin)).toBeLessThan(-70);
      });
    }
  }
});

describe('Wavetable Oscillator unison and stereo', () => {
  it('is mono with one voice, whatever Spread says', () => {
    const { L, R } = render(make({ unison: 1, spread: 1 }), 9600);
    expect(Array.from(L)).toEqual(Array.from(R));
  });

  it('is mono at Spread 0 even with several voices', () => {
    const { L, R } = render(make({ unison: 5, detune: 30, spread: 0 }), 9600);
    for (let i = 0; i < L.length; i++) expect(Math.abs(L[i]! - R[i]!)).toBeLessThan(1e-5);
  });

  it('spreads the voices over left and right', () => {
    const { L, R } = render(make({ table: 3, position: 1, unison: 7, detune: 30, spread: 1 }), SR);
    let diff = 0;
    for (let i = 4800; i < L.length; i++) diff += Math.abs(L[i]! - R[i]!);
    expect(diff / (L.length - 4800)).toBeGreaterThan(0.01);
    // The picture is balanced: both sides equally loud.
    expect(db(rms(L.subarray(4800)) / rms(R.subarray(4800)))).toBeCloseTo(0, 0);
  });

  it('keeps about the same loudness for any number of voices', () => {
    const level = (unison: number) => {
      const { L, R } = render(make({ table: 1, position: 0.5, unison, detune: 25, spread: 0.7, level: 1 }), SR);
      return Math.sqrt((rms(L.subarray(9600)) ** 2 + rms(R.subarray(9600)) ** 2) / 2);
    };
    const one = level(1);
    for (const n of [2, 4, 7]) expect(Math.abs(db(level(n) / one)), `${n} voices`).toBeLessThan(3);
  });

  it('detunes the voices: the spectrum around the note widens', () => {
    const width = (detune: number) => {
      const n = 65536;
      const { L } = render(make({ table: 1, position: 0, unison: 5, detune, spread: 0, level: 1 }), n + 4800);
      const p = powerSpectrum(L.subarray(4800, 4800 + n));
      let peakBin = 0;
      for (let k = 1; k < p.length; k++) if (p[k]! > p[peakBin]!) peakBin = k;
      let spread = 0;
      let total = 0;
      for (let k = Math.max(1, peakBin - 200); k < peakBin + 200; k++) {
        total += p[k]!;
        spread += p[k]! * Math.abs(k - peakBin);
      }
      return spread / total;
    };
    expect(width(40)).toBeGreaterThan(width(2) * 3);
  });
});

describe('Wavetable Oscillator without clicks', () => {
  /** Jump a knob while playing: the roughest moment afterwards may not exceed the roughest steady state. */
  function clickFree(param: string, from: number, to: number, base: Record<string, number> = {}): void {
    const params = { table: 1, position: 0.4, unison: 3, detune: 20, spread: 0.5, level: 0.7, [param]: from, ...base };
    const osc = make(params);
    const jumpBlock = Math.round((SR * 0.5) / BLOCK_SIZE);
    const { L } = render(osc, SR, {}, (b) => {
      if (b === jumpBlock) osc.setParam(param, to);
    });
    const at = jumpBlock * BLOCK_SIZE;
    const settled = (v: number) => roughness(render(make({ ...params, [param]: v }), SR / 2).L, 9600);
    const allowed = Math.max(settled(from), settled(to)) * 1.5;
    expect(roughness(L, at, at + SR / 4), param).toBeLessThan(allowed);
  }

  for (const [param, from, to] of [
    ['position', 0, 1],
    ['position', 1, 0],
    ['level', 0.7, 0],
    ['level', 0, 0.7],
    ['unison', 1, 7],
    ['unison', 7, 1],
    ['detune', 0, 100],
    ['spread', 0, 1],
    ['table', 1, 6],
    ['table', 6, 4],
  ] as const) {
    it(`${param} ${from} → ${to}`, () => clickFree(param, from, to));
  }
});

describe('Wavetable Oscillator while the pitch moves', () => {
  // The band-limited copy of the table changes as the pitch crosses certain frequencies. Switching
  // copies at once jumped the wave (a click at every crossing, heard as noise across the whole
  // spectrum); the old copy now fades out over a few milliseconds instead.
  it('fades a harmonic out smoothly when the sweep passes the copy that drops it', () => {
    // A table of a fundamental plus its 30th harmonic: the 30th has to go once it nears Nyquist.
    const samples = new Float32Array(2 * FRAME_SIZE);
    for (let f = 0; f < 2; f++) {
      for (let n = 0; n < FRAME_SIZE; n++) {
        const x = (2 * Math.PI * n) / FRAME_SIZE;
        samples[f * FRAME_SIZE + n] = Math.sin(x) + Math.sin(30 * x);
      }
    }
    wavetableBank.set(buildWavetable(98, 'test', samples));
    try {
      const osc = make({ table: 98, position: 0, level: 1 });
      const n = SR;
      const pitch = (i: number) => 0.5 + 1.7 * (i / n); // 523 Hz up to about 1.7 kHz
      const { L } = render(osc, n, { pitch });
      // Rebuild the phase the oscillator ran through, to subtract the fundamental.
      let phase = 0;
      const resid = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        phase += (261.6255653 / SR) * 2 ** pitch(i);
        resid[i] = L[i]! - Math.sin(2 * Math.PI * phase);
      }
      // Amplitude of what is left (the 30th harmonic) in windows of 1 ms.
      const w = SR / 1000;
      const env: number[] = [];
      for (let p = 0; p + w <= n; p += w) env.push(Math.SQRT2 * rms(resid.subarray(p, p + w)));
      expect(Math.max(...env.slice(0, 20))).toBeGreaterThan(0.8); // there at the start ...
      expect(Math.max(...env.slice(-100))).toBeLessThan(0.1); // ... gone at the end
      let steepest = 0;
      for (let k = 1; k < env.length; k++) steepest = Math.max(steepest, Math.abs(env[k]! - env[k - 1]!));
      expect(steepest).toBeLessThan(0.15); // no jump from one millisecond to the next
    } finally {
      wavetableBank.delete(98);
    }
  });
});

describe('Wavetable Oscillator edge cases', () => {
  it('stays finite with extreme settings and wild inputs', () => {
    const osc = make({ table: 6, position: 1, unison: 7, detune: 100, spread: 1, tune: 24, fine: 100, level: 1 });
    const { L, R } = render(osc, SR, { pitch: (i) => 6 * Math.sin(i * 0.01), tune: (i) => 3 * Math.sin(i * 0.003), position: (i) => 4 * Math.sin(i * 0.002) });
    for (let i = 0; i < L.length; i++) {
      expect(Number.isFinite(L[i]!) && Number.isFinite(R[i]!)).toBe(true);
    }
    expect(peak(L)).toBeLessThan(4);
  });

  it('falls back to the first table for an id that does not exist', () => {
    const missing = render(make({ table: 987, position: 0.3 }), 9600).L;
    const first = render(make({ table: wavetableBank.list()[0]!.id, position: 0.3 }), 9600).L;
    expect(Array.from(missing)).toEqual(Array.from(first));
  });

  it('is silent while no table has loaded, and plays once one arrives', () => {
    const tables = wavetableBank.list();
    wavetableBank.clear();
    try {
      const osc = make({ table: 1, position: 0 });
      expect(peak(render(osc, 4800).L)).toBe(0);
      for (const t of tables) wavetableBank.set(t);
      expect(peak(render(osc, 9600).L)).toBeGreaterThan(0.5);
    } finally {
      for (const t of tables) wavetableBank.set(t);
    }
  });

  it('starts every Play the same (reset)', () => {
    const osc = make({ table: 1, position: 0.4, unison: 4, detune: 25, spread: 0.5 });
    const a = render(osc, 9600).L;
    osc.reset();
    const b = render(osc, 9600).L;
    expect(Array.from(b)).toEqual(Array.from(a));
  });

  it('plays its first note at full level (no fade-in from silence)', () => {
    const { L } = render(make({ table: 1, position: 0, level: 1 }), 480);
    expect(peak(L.subarray(0, 240))).toBeGreaterThan(0.3);
  });
});
