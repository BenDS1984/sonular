import { describe, expect, it } from 'vitest';
import { euclidPattern } from '../../modules/euclid/pattern';
import { Euclid } from './Euclid';

/** 100 samples per clock period: a 10-sample pulse. */
const PERIOD = 100;

function pattern(steps: number, events: number, rotation = 0): string {
  const out = new Uint8Array(32);
  euclidPattern(steps, events, rotation, out);
  return Array.from(out.slice(0, steps), (v) => (v ? 'x' : '.')).join('');
}

/** Run `pulses` clock pulses and return, per track, the gate value at the middle of each pulse. */
function run(e: Euclid, pulses: number): number[][] {
  const total = pulses * PERIOD;
  const clock = new Float32Array(total);
  for (let i = 0; i < total; i++) clock[i] = i % PERIOD < 10 ? 1 : 0;
  const outs = Array.from({ length: 8 }, () => new Float32Array(total));
  e.process([clock], [false], outs, total);
  return [0, 1, 2, 3].map((t) => Array.from({ length: pulses }, (_, p) => outs[t * 2 + 1]![p * PERIOD + 5]!));
}

describe('euclidPattern', () => {
  it('spreads hits evenly', () => {
    expect(pattern(8, 3)).toBe('x..x..x.');
    expect(pattern(8, 4)).toBe('x.x.x.x.');
    expect(pattern(5, 2)).toBe('x..x.');
    expect(pattern(16, 0)).toBe('.'.repeat(16));
    expect(pattern(4, 4)).toBe('xxxx');
  });
  it('rotates later and wraps', () => {
    expect(pattern(8, 3, 1)).toBe('.x..x..x');
    expect(pattern(8, 3, 8)).toBe('x..x..x.');
    expect(pattern(8, 3, 10)).toBe(pattern(8, 3, 2));
  });
  it('has exactly `events` hits', () => {
    for (let n = 1; n <= 32; n++) for (let k = 0; k <= n; k++) expect(pattern(n, k, 3).split('x').length - 1).toBe(k);
  });
});

describe('Euclid module', () => {
  it('plays step 1 on the first clock pulse and loops each track by its own length', () => {
    const e = new Euclid();
    e.setParam('steps1', 8);
    e.setParam('events1', 3);
    e.setParam('steps2', 4);
    e.setParam('events2', 1);
    const g = run(e, 16);
    expect(g[0]!.join('')).toBe('1001001010010010');
    expect(g[1]!.join('')).toBe('1000100010001000');
  });
  it('mutes, chance 0 silences, and the pitch is the track note', () => {
    const e = new Euclid();
    e.setParam('events1', 16);
    e.setParam('mute1', 1);
    e.setParam('events2', 16);
    e.setParam('chance2', 0);
    e.setParam('events3', 16);
    e.setParam('note3', 12);
    const clock = new Float32Array(PERIOD * 4).map((_, i) => (i % PERIOD < 10 ? 1 : 0));
    const outs = Array.from({ length: 8 }, () => new Float32Array(clock.length));
    e.process([clock], [false], outs, clock.length);
    expect(Math.max(...outs[1]!)).toBe(0); // muted
    expect(Math.max(...outs[3]!)).toBe(0); // chance 0
    expect(Math.max(...outs[5]!)).toBe(1); // track 3 plays
    expect(outs[4]!.every((v) => v === 1)).toBe(true); // note3 = C5 = +1 octave
    expect(outs[0]!.every((v) => v === 0)).toBe(true); // note1 = C4
  });
  it('reports the step meters, rewinds on reset and never gives NaN', () => {
    const e = new Euclid();
    run(e, 3);
    const m = new Float32Array(4);
    e.readMeters(m, 0);
    expect(m[0]).toBe(3);
    e.reset();
    e.readMeters(m, 0);
    expect(m[0]).toBe(0);
    const outs = Array.from({ length: 8 }, () => new Float32Array(64));
    e.process([new Float32Array(64)], [true], outs, 64);
    expect(outs.every((o) => o.every((v) => Number.isFinite(v)))).toBe(true);
  });
});
