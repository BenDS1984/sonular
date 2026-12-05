import { describe, expect, it } from 'vitest';
import { euclidPattern } from '../../modules/euclid/pattern';
import { MOD_METER_OFFSET } from '../core/types';
import { Transport } from '../core/Transport';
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
  it('chance 0 silences, and the pitch is the track note', () => {
    const e = new Euclid();
    e.setParam('events1', 16);
    e.setParam('events2', 16);
    e.setParam('chance2', 0);
    e.setParam('events3', 16);
    e.setParam('note3', 12);
    const clock = new Float32Array(PERIOD * 4).map((_, i) => (i % PERIOD < 10 ? 1 : 0));
    const outs = Array.from({ length: 8 }, () => new Float32Array(clock.length));
    e.process([clock], [false], outs, clock.length);
    expect(Math.max(...outs[1]!)).toBe(1); // track 1 plays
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

describe('Euclid start/stop and blocks', () => {
  it('stopped, it stays silent and rewinds; started, it begins at step 1', () => {
    const e = new Euclid();
    e.setParam('events1', 16);
    expect(run(e, 4)[0]).toEqual([1, 1, 1, 1]);
    e.setParam('run', 0);
    expect(run(e, 4)[0]).toEqual([0, 0, 0, 0]);
    e.setParam('steps1', 4);
    e.setParam('events1', 1);
    e.setParam('run', 1);
    expect(run(e, 4)[0]).toEqual([1, 0, 0, 0]);
  });
  it('plays only inside its blocks and restarts at step 1 in each', () => {
    const SR = 48000;
    const t = new Transport(SR);
    t.rewind(0);
    const e = new Euclid(4, t);
    e.setParam('steps1', 4);
    e.setParam('events1', 1);
    // 1 beat = 24000 samples at 120 BPM; a pulse every quarter beat. Blocks: beats 1..2 and 3..4.
    e.setClips([
      { start: 1, end: 2, bank: 0 },
      { start: 3, end: 4, bank: 0 },
    ]);
    const frames = 4 * 24000;
    const clock = new Float32Array(frames);
    for (let i = 0; i < frames; i++) clock[i] = i % 6000 < 600 ? 1 : 0;
    const outs = Array.from({ length: 8 }, () => new Float32Array(frames));
    e.process([clock], [false], outs, frames);
    const gate = outs[1]!;
    const hitsAt: number[] = [];
    for (let i = 1; i < frames; i++) if (gate[i] === 1 && gate[i - 1] === 0) hitsAt.push(i / 24000);
    // 4 steps over 4 pulses: one hit at the start of each block (beats 1 and 3), none outside.
    expect(hitsAt.length).toBe(2);
    expect(hitsAt[0]).toBeCloseTo(1, 2);
    expect(hitsAt[1]).toBeCloseTo(3, 2);
  });
});

describe('Euclid modulation inputs', () => {
  /** Run `pulses` pulses with constant modulation levels on the events, rotation and chance inputs. */
  function runMod(e: Euclid, pulses: number, mod: { events?: number; rotation?: number; chance?: number }): number[] {
    const total = pulses * PERIOD;
    const clock = new Float32Array(total).map((_, i) => (i % PERIOD < 10 ? 1 : 0));
    const level = (v: number | undefined) => new Float32Array(total).fill(v ?? 0);
    const outs = Array.from({ length: 8 }, () => new Float32Array(total));
    e.onConnectionsChanged([true, mod.events !== undefined, mod.rotation !== undefined, mod.chance !== undefined]);
    e.process([clock, level(mod.events), level(mod.rotation), level(mod.chance)], [false, false, false, false], outs, total);
    return Array.from({ length: pulses }, (_, p) => outs[1]![p * PERIOD + 5]!);
  }

  it('events: the knob plus the input, limited, and the meter reports what plays', () => {
    const e = new Euclid(1);
    e.setParam('steps1', 8);
    e.setParam('events1', 2);
    // +0.125 of the whole range (32) is 4 more events: 6 of 8.
    expect(runMod(e, 8, { events: 0.125 }).reduce((a, b) => a + b, 0)).toBe(6);
    const m = new Float32Array(4);
    e.readMeters(m, 0);
    expect(m[1]).toBe(6 + MOD_METER_OFFSET);
    // Far beyond the range: limited, so every step hits.
    expect(runMod(e, 8, { events: 1 }).reduce((a, b) => a + b, 0)).toBe(8);
    // Unpatched again: back to the knob (2 of 8) and no meter value.
    e.onConnectionsChanged([true, false, false, false]);
    e.readMeters(m, 0);
    expect(m[1]).toBe(0);
    e.reset();
    expect(run(e, 8)[0]).toEqual([1, 0, 0, 0, 1, 0, 0, 0]);
  });

  it('rotation moves the pattern by whole steps', () => {
    const e = new Euclid(1);
    e.setParam('steps1', 4);
    e.setParam('events1', 1);
    // One step of rotation is 1/31 of the range.
    expect(runMod(e, 4, { rotation: 1 / 31 })).toEqual([0, 1, 0, 0]);
  });

  it('chance: at 0 in total nothing plays, and a negative input lowers it', () => {
    const e = new Euclid(1);
    e.setParam('events1', 16);
    expect(runMod(e, 8, { chance: -1 }).every((v) => v === 0)).toBe(true);
    e.reset();
    expect(runMod(e, 8, { chance: 0.5 }).every((v) => v === 1)).toBe(true);
  });
});
