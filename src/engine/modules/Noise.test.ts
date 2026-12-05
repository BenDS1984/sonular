import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { powerSpectrum } from '../../dsp/testUtils';
import { BLOCK_SIZE } from '../core/types';
import { Noise, NOISE_COLORS, NOISE_RMS } from './Noise';

const SR = 48000;

/**
 * The noise draws its seeds from Math.random, so the statistics below (peak, mean, loudness) would differ a
 * little on every run and now and then cross a limit by chance. A fixed sequence makes every run the same.
 */
const SEED = Number(process.env['NOISE_TEST_SEED'] ?? 12345);
beforeEach(() => {
  let a = SEED >>> 0;
  vi.spyOn(Math, 'random').mockImplementation(() => {
    // mulberry32
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  });
});
afterEach(() => vi.restoreAllMocks());

/** Run a noise source for `seconds`; `levels` are its white, pink and brown knobs. */
function run(levels: [number, number, number], seconds: number, onBlock?: (block: number, n: Noise) => void): Float32Array {
  const n = new Noise(SR);
  NOISE_COLORS.forEach((name, i) => n.setParam(name.toLowerCase(), levels[i]!));
  n.reset();
  const total = Math.round(seconds * SR);
  const out = new Float32Array(total);
  const block = [new Float32Array(BLOCK_SIZE)];
  for (let start = 0, b = 0; start < total; start += BLOCK_SIZE, b++) {
    onBlock?.(b, n);
    const len = Math.min(BLOCK_SIZE, total - start);
    n.process([], [], block, len);
    out.set(block[0]!.subarray(0, len), start);
  }
  return out;
}

/** One colour alone at full level (0 white, 1 pink, 2 brown). */
const alone = (color: number, seconds: number) => run([color === 0 ? 1 : 0, color === 1 ? 1 : 0, color === 2 ? 1 : 0], seconds);

const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

/** Average power spectrum over many windows, then the slope in dB per octave between two frequencies (least squares in log-log). */
function slopeDbPerOctave(x: Float32Array, loHz: number, hiHz: number): number {
  const N = 4096;
  const acc = new Float64Array(N / 2);
  let windows = 0;
  for (let s = 0; s + N <= x.length; s += N) {
    const p = powerSpectrum(x.subarray(s, s + N));
    for (let i = 0; i < acc.length; i++) acc[i]! += p[i]!;
    windows++;
  }
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 1; i < acc.length; i++) {
    const f = (i * SR) / N;
    if (f < loHz || f > hiHz) continue;
    xs.push(Math.log2(f));
    ys.push(10 * Math.log10(acc[i]! / windows));
  }
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i]! - mx) * (ys[i]! - my);
    den += (xs[i]! - mx) ** 2;
  }
  return num / den;
}

describe('Noise', () => {
  it('white is flat, pink falls 3 dB per octave, brown 6 dB per octave', () => {
    expect(slopeDbPerOctave(alone(0, 8), 100, 15000)).toBeCloseTo(0, 0);
    expect(slopeDbPerOctave(alone(1, 8), 100, 15000)).toBeCloseTo(-3, 0);
    expect(slopeDbPerOctave(alone(2, 8), 100, 15000)).toBeCloseTo(-6, 0);
  });

  it('every colour at full level has the same loudness, and stays inside the range the limiter handles', () => {
    for (let c = 0; c < NOISE_COLORS.length; c++) {
      const x = alone(c, 20);
      expect(Math.abs(rms(x.subarray(48000)) - NOISE_RMS)).toBeLessThan(0.02);
      expect(peak(x)).toBeLessThan(1.2); // pink and brown peak at about 4.5 x their RMS, now and then just over 1
      expect(x.every(Number.isFinite)).toBe(true);
    }
  });

  it('has no DC offset (brown wanders slowly, as it should, but stays near zero)', () => {
    for (let c = 0; c < NOISE_COLORS.length; c++) {
      const x = alone(c, 10).subarray(48000);
      const mean = x.reduce((s, v) => s + v, 0) / x.length;
      // White has none to speak of. Pink and brown carry a lot of energy at very low frequencies, so over 9 s their mean wanders a little.
            expect(Math.abs(mean)).toBeLessThan([0.01, 0.04, 0.08][c]!);
    }
  });

  it('the knobs set a mix: the loudness is that of the highest knob, however the colours are mixed', () => {
    // One colour alone is as loud as its knob.
    expect(Math.abs(rms(run([0.5, 0, 0], 4)) - NOISE_RMS / 2)).toBeLessThan(0.01);
    expect(Math.abs(rms(run([0, 0, 1], 12).subarray(SR)) - NOISE_RMS)).toBeLessThan(0.02);
    // Opening more colours does not make it louder.
    for (const levels of [[1, 1, 0], [1, 1, 1], [1, 0.3, 0.6], [0.5, 0.5, 0.5]] as const) {
      const top = Math.max(...levels);
      expect(Math.abs(rms(run([...levels], 12).subarray(SR)) - NOISE_RMS * top)).toBeLessThan(0.03);
    }
    // A mix of white and brown has a slope between the two.
    const slope = slopeDbPerOctave(run([1, 0, 1], 8), 100, 15000);
    expect(slope).toBeLessThan(-0.2);
    expect(slope).toBeGreaterThan(-5);
  });

  it('is silent with all three levels off, and turning a colour on or off fades without a jump', () => {
    const n = new Noise(SR);
    for (const c of ['white', 'pink', 'brown']) n.setParam(c, 0);
    n.reset();
    const o = [new Float32Array(BLOCK_SIZE)];
    n.process([], [], o, BLOCK_SIZE);
    expect(o[0]!.every((v) => v === 0)).toBe(true);
    // Turn pink on: the level rises over ~30 ms, so no early sample is anywhere near full level.
    n.setParam('pink', 1);
    n.process([], [], o, BLOCK_SIZE);
    let early = 0;
    for (let i = 0; i < 16; i++) early = Math.max(early, Math.abs(o[0]![i]!));
    expect(early).toBeLessThan(0.05);
    // Turn it off again: it ends in exact silence once the level has glided down.
    n.setParam('pink', 0);
    for (let b = 0; b < 400; b++) n.process([], [], o, BLOCK_SIZE);
    expect(o[0]!.every((v) => v === 0)).toBe(true);
  });

  it('every module plays its own noise, and a reset draws a new one', () => {
    const a = alone(0, 0.1);
    const b = alone(0, 0.1);
    expect(a.some((v, i) => v !== b[i])).toBe(true);
    const n = new Noise(SR);
    const o = [new Float32Array(64)];
    n.process([], [], o, 64);
    const first = Float32Array.from(o[0]!);
    n.reset();
    n.process([], [], o, 64);
    expect(first.some((v, i) => v !== o[0]![i])).toBe(true);
  });

  it('ignores unknown parameters and out-of-range levels', () => {
    const n = new Noise(SR);
    n.setParam('nonsense', 3);
    n.setParam('white', 99);
    n.setParam('pink', -4);
    const o = [new Float32Array(128)];
    n.process([], [], o, 128);
    expect(o[0]!.every(Number.isFinite)).toBe(true);
    expect(peak(o[0]!)).toBeLessThan(1.2);
  });
});
