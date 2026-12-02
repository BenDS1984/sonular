import { describe, expect, it } from 'vitest';
import { BLOCK_SIZE, type EnginePatch, type SampleData } from '../core/types';
import { Engine } from '../core/Engine';
import { NATIVE_MODULES } from './native';
import { Sampler } from './Sampler';

const SR = 48000;

/** A ramp 0, 1, 2 ... (scaled to stay under 1), so the playing position can be read from the output. */
function ramp(length: number, rate = SR, stereo = false): SampleData {
  const left = Float32Array.from({ length }, (_, i) => i / length);
  return { left, right: stereo ? Float32Array.from(left, (v) => -v) : null, sampleRate: rate };
}

type Mods = Partial<Record<'tune' | 'level' | 'decay', (i: number) => number>>;

function run(s: Sampler, seconds: number, gate: (i: number) => number, onBlock?: (b: number) => void, mods: Mods = {}) {
  const total = Math.round(seconds * SR);
  const outL = new Float32Array(total);
  const outR = new Float32Array(total);
  const inp = Array.from({ length: 4 }, () => new Float32Array(BLOCK_SIZE));
  const silent = [false, !mods.tune, !mods.level, !mods.decay];
  const outs = [new Float32Array(BLOCK_SIZE), new Float32Array(BLOCK_SIZE)];
  for (let start = 0, b = 0; start < total; start += BLOCK_SIZE, b++) {
    onBlock?.(b);
    const n = Math.min(BLOCK_SIZE, total - start);
    for (let i = 0; i < n; i++) {
      inp[0]![i] = gate(start + i);
      if (mods.tune) inp[1]![i] = mods.tune(start + i);
      if (mods.level) inp[2]![i] = mods.level(start + i);
      if (mods.decay) inp[3]![i] = mods.decay(start + i);
    }
    s.process(inp, silent, outs, n);
    outL.set(outs[0]!.subarray(0, n), start);
    outR.set(outs[1]!.subarray(0, n), start);
  }
  return { L: outL, R: outR };
}

function sampler(data: SampleData | null, params: Record<string, number> = {}) {
  const s = new Sampler(SR);
  s.setSample(data);
  for (const [k, v] of Object.entries({ level: 1, ...params })) s.setParam(k, v);
  s.reset();
  return s;
}

/** A gate that goes high at sample `at` and stays high for 100 samples. */
const pulseAt = (at: number) => (i: number) => (i >= at && i < at + 100 ? 1 : 0);

describe('Sampler', () => {
  it('is silent until a gate comes, then plays the sample from the start', () => {
    const { L } = run(sampler(ramp(1000)), 0.05, pulseAt(480));
    expect(Math.max(...L.subarray(0, 480).map(Math.abs))).toBe(0);
    expect(L[480]).toBeCloseTo(0, 6);
    expect(L[480 + 500]).toBeCloseTo(0.5, 3);
  });

  it('plays to the end, also when the gate is already low, and then stops', () => {
    const { L } = run(sampler(ramp(1000)), 0.05, pulseAt(0));
    expect(L[900]).toBeGreaterThan(0.85);
    expect(Math.max(...L.subarray(1100).map(Math.abs))).toBe(0);
  });

  it('tune changes the speed: +12 semitones plays twice as fast, −12 half as fast', () => {
    const up = run(sampler(ramp(4000), { tune: 12 }), 0.05, pulseAt(0));
    expect(up.L[500]).toBeCloseTo(0.25, 3); // at 2x speed sample 1000 of 4000
    const down = run(sampler(ramp(4000), { tune: -12 }), 0.05, pulseAt(0));
    expect(down.L[1000]).toBeCloseTo(0.125, 3); // at 0.5x speed sample 500 of 4000
  });

  it('allows for the sample rate of the file: a 24 kHz sample plays at the right pitch', () => {
    const { L } = run(sampler(ramp(2000, 24000)), 0.05, pulseAt(0));
    expect(L[1000]).toBeCloseTo(0.25, 3); // 1000 output samples = 500 sample samples of 2000
  });

  it('starts where "start" says', () => {
    const { L } = run(sampler(ramp(1000), { start: 0.5 }), 0.05, pulseAt(0));
    expect(L[0]).toBeCloseTo(0.5, 2);
  });

  it('a new gate restarts the sample, and the old playback fades out without a jump', () => {
    const gate = (i: number) => (i % 2000 < 100 ? 1 : 0);
    const { L } = run(sampler(ramp(48000)), 0.2, gate);
    // After the retrigger at 2000 the sample is back at the start (a small value again).
    expect(L[2000 + 400]).toBeLessThan(0.02);
    // No jump anywhere: the biggest step is far smaller than the ramp's size.
    let worst = 0;
    for (let i = 1; i < L.length; i++) worst = Math.max(worst, Math.abs(L[i]! - L[i - 1]!));
    expect(worst).toBeLessThan(0.05);
  });

  it('plays a stereo sample on both channels, a mono one on both the same', () => {
    const stereo = run(sampler(ramp(1000, SR, true)), 0.05, pulseAt(0));
    expect(stereo.L[500]).toBeCloseTo(0.5, 3);
    expect(stereo.R[500]).toBeCloseTo(-0.5, 3);
    const mono = run(sampler(ramp(1000)), 0.05, pulseAt(0));
    for (let i = 0; i < 1000; i++) expect(mono.R[i]).toBe(mono.L[i]);
  });

  it('applies level, and stays silent without a sample', () => {
    const half = run(sampler(ramp(1000), { level: 0.5 }), 0.05, pulseAt(0));
    expect(half.L[500]).toBeCloseTo(0.25, 2);
    const none = run(sampler(null), 0.05, pulseAt(0));
    expect(Math.max(...none.L.map(Math.abs))).toBe(0);
  });

  it('reports where it is while playing', () => {
    const s = sampler(ramp(48000));
    run(s, 0.25, pulseAt(0)); // 12000 of 48000 samples
    const m = new Float32Array(2);
    s.readMeters(m, 0);
    expect(m[0]).toBeCloseTo(0.25, 2);
    expect(m[1]).toBe(1);
    run(s, 1.5, () => 0);
    s.readMeters(m, 0);
    expect(m[1]).toBe(0);
  });

  it('gets its sample from the engine, by the hash set on the node', () => {
    const engine = new Engine(SR, { ...NATIVE_MODULES });
    const hash = 'a'.repeat(64);
    const patch: EnginePatch = {
      nodes: [
        { id: 'gate', kind: 'native:clock', params: {} },
        { id: 's', kind: 'native:sampler', params: { level: 1 }, sample: hash },
      ],
      connections: [{ from: { node: 'gate', port: 0 }, to: { node: 's', port: 0 } }],
    };
    engine.setPatch(patch);
    engine.addSample(hash, ramp(1000));
    engine.restart();
    // The Sampler observes (isObserver), so it renders even with nothing on its outputs.
    engine.render(new Float32Array(SR), new Float32Array(SR), SR / 4);
    const meters = new Float32Array(engine.meterValueCount);
    engine.readMeters(meters);
    const names = engine.meterLayout.flatMap((e) => e.names.map((n) => `${e.node}:${n}`));
    expect(names).toContain('s:position');
  });
});

/** Two seconds of a constant 0.5. */
const flat2 = (): SampleData => ({ left: new Float32Array(SR * 2).fill(0.5), right: null, sampleRate: SR });

describe('Sampler attack and decay', () => {
  /** Two seconds of a constant 0.5, so the output is the envelope itself (times 0.5). */
  const flat = (): SampleData => ({ left: new Float32Array(SR * 2).fill(0.5), right: null, sampleRate: SR });

  it('with Attack at its minimum and Decay off, nothing changes', () => {
    const { L } = run(sampler(flat(), { attack: 0.001, decay: 0.005 }), 0.5, pulseAt(0));
    expect(L[0]).toBeCloseTo(0.5, 6);
    expect(L[SR * 0.4]).toBeCloseTo(0.5, 6);
  });

  it('Attack fades the sound in over its time', () => {
    const { L } = run(sampler(flat(), { attack: 0.1, decay: 0.005 }), 0.3, pulseAt(0));
    expect(L[0]).toBeCloseTo(0, 6);
    expect(L[Math.round(0.05 * SR)]).toBeCloseTo(0.25, 2);
    expect(L[Math.round(0.15 * SR)]).toBeCloseTo(0.5, 6);
  });

  it('Decay fades the sound out and stops it, even though the sample is longer', () => {
    const { L } = run(sampler(flat(), { attack: 0.001, decay: 0.2 }), 1, pulseAt(0));
    expect(L[Math.round(0.1 * SR)]).toBeCloseTo(0.5 * 0.25, 2); // halfway: (1 − 0.5)² of full
    expect(Math.max(...L.subarray(Math.round(0.21 * SR)).map(Math.abs))).toBe(0);
    for (let i = 1; i < L.length; i++) expect(Math.abs(L[i]! - L[i - 1]!)).toBeLessThan(0.002);
  });

  it('a new gate starts Attack again without a click', () => {
    const { L } = run(sampler(flat(), { attack: 0.05, decay: 0.005 }), 0.5, (i) => (i === 0 || i === Math.round(0.2 * SR) ? 1 : 0));
    let biggest = 0;
    for (let i = 1; i < L.length; i++) biggest = Math.max(biggest, Math.abs(L[i]! - L[i - 1]!));
    expect(biggest).toBeLessThan(0.02);
  });

  it('turning Attack or Decay while it plays never jumps the level', () => {
    const biggestStep = (L: Float32Array) => {
      let b = 0;
      for (let i = 1; i < L.length; i++) b = Math.max(b, Math.abs(L[i]! - L[i - 1]!));
      return b;
    };
    // Block size is 128, so a knob change lands on a block edge at about 0.1 s.
    const turn = (s: Sampler, params: Record<string, number[]>) => (b: number) => {
      const at = Math.round((0.1 * SR) / BLOCK_SIZE);
      for (const [k, v] of Object.entries(params)) s.setParam(k, b < at ? v[0]! : v[1]!);
    };
    const gate = (i: number) => (i === 0 ? 1 : 0);
    // Decay switched on in the middle of a sound, then to a much shorter time.
    const a = sampler(flat(), { attack: 0.001, decay: 0.005 });
    expect(biggestStep(run(a, 0.6, gate, turn(a, { decay: [0.005, 0.3] })).L)).toBeLessThan(0.01);
    const b = sampler(flat(), { attack: 0.001, decay: 1 });
    expect(biggestStep(run(b, 0.6, gate, turn(b, { decay: [1, 0.05] })).L)).toBeLessThan(0.01);
    // Attack changed while it is still rising.
    const c = sampler(flat(), { attack: 0.5, decay: 0.005 });
    expect(biggestStep(run(c, 0.6, gate, turn(c, { attack: [0.5, 0.05] })).L)).toBeLessThan(0.01);
    // Decay turned off again while it falls.
    const d = sampler(flat(), { attack: 0.001, decay: 0.5 });
    expect(biggestStep(run(d, 0.6, gate, turn(d, { decay: [0.5, 0.005] })).L)).toBeLessThan(0.01);
  });

  it('the modulation inputs move tune, level and decay, and do nothing when unpatched', () => {
    // Tune +0.5 = +12 semitones: twice as fast.
    const tuned = run(sampler(ramp(4000)), 0.05, pulseAt(0), undefined, { tune: () => 0.5 });
    expect(tuned.L[500]).toBeCloseTo(0.25, 2);
    // Level: knob 0.5 and a signal of -0.25 gives 0.25 of the sample.
    const quiet = run(sampler(flat2(), { level: 0.5 }), 0.2, pulseAt(0), undefined, { level: () => -0.25 });
    expect(quiet.L[SR * 0.18]).toBeCloseTo(0.5 * 0.25, 3);
    // Decay: ±1 sweeps the whole knob (0.005…2 s, log). A signal of ln2/ln400 doubles the time:
    // knob 0.2 s becomes 0.4 s, so half way (0.2 s) the level is 0.5 · 0.25.
    const slow = run(sampler(flat2(), { decay: 0.2 }), 1, pulseAt(0), undefined, { decay: () => Math.log(2) / Math.log(400) });
    expect(slow.L[Math.round(0.2 * SR)]).toBeCloseTo(0.5 * 0.25, 2);
    expect(Math.max(...slow.L.subarray(Math.round(0.42 * SR)).map(Math.abs))).toBe(0);
    // +1 never goes past the knob's end: 2 s.
    const top = run(sampler(flat2(), { decay: 0.2 }), 2.2, pulseAt(0), undefined, { decay: () => 1 });
    expect(top.L[Math.round(1 * SR)]).toBeCloseTo(0.5 * 0.25, 2);
    expect(Math.max(...top.L.subarray(Math.round(2.02 * SR)).map(Math.abs))).toBe(0);
    // Nothing patched: same as without.
    const plain = run(sampler(flat2(), { decay: 0.2 }), 1, pulseAt(0));
    expect(plain.L[Math.round(0.1 * SR)]).toBeCloseTo(0.5 * 0.25, 2);
  });

  it('with Velocity on, the level input scales the knob instead of adding to it', () => {
    // Knob 0.7, signal 0.4: Add would clip at 1, Multiply gives 0.7 · 0.4.
    const add = run(sampler(flat2(), { level: 0.7 }), 0.2, pulseAt(0), undefined, { level: () => 0.4 });
    expect(add.L[SR * 0.18]).toBeCloseTo(0.5 * 1, 3);
    const mult = run(sampler(flat2(), { level: 0.7, levelmode: 1 }), 0.2, pulseAt(0), undefined, { level: () => 0.4 });
    expect(mult.L[SR * 0.18]).toBeCloseTo(0.5 * 0.7 * 0.4, 3);
    // A signal of 1 leaves the knob as it is, 0 silences, and negative or too large values are limited.
    const full = run(sampler(flat2(), { level: 0.7, levelmode: 1 }), 0.2, pulseAt(0), undefined, { level: () => 1 });
    expect(full.L[SR * 0.18]).toBeCloseTo(0.5 * 0.7, 3);
    const none = run(sampler(flat2(), { level: 0.7, levelmode: 1 }), 0.2, pulseAt(0), undefined, { level: () => -0.5 });
    expect(Math.abs(none.L[SR * 0.18]!)).toBeLessThan(1e-3);
    const over = run(sampler(flat2(), { level: 0.7, levelmode: 1 }), 0.2, pulseAt(0), undefined, { level: () => 3 });
    expect(over.L[SR * 0.18]).toBeCloseTo(0.5 * 0.7, 3);
    // Nothing patched: the knob alone, in either mode.
    const plain = run(sampler(flat2(), { level: 0.7, levelmode: 1 }), 0.2, pulseAt(0));
    expect(plain.L[SR * 0.18]).toBeCloseTo(0.5 * 0.7, 3);
  });

  it('with Velocity on, the level is taken when the note starts: later changes do not touch the playing sample', () => {
    // Signal 0.8 at the gate, then 0 (a following step at 0 %): the sample still plays out at 0.8.
    const s = sampler(flat2(), { level: 1, levelmode: 1 });
    const { L } = run(s, 1.5, pulseAt(0), undefined, { level: (i) => (i < 1000 ? 0.8 : 0) });
    expect(L[SR * 0.5]).toBeCloseTo(0.5 * 0.8, 3);
    expect(L[SR * 1.5 - 10]).toBeCloseTo(0.5 * 0.8, 3);
  });

  it('a new note starts at its own level at once (a velocity does not glide in from the last note)', () => {
    // Knob 0 and a level signal of 1: the very first note is at full level from its first samples.
    const first = run(sampler(flat2(), { level: 0 }), 0.05, pulseAt(0), undefined, { level: () => 1 });
    expect(first.L[3]).toBeCloseTo(0.5, 3);
    // Two notes: the signal is 0.2 for the first and 1 for the second; the second starts at 1, not gliding up.
    const gate = (i: number) => (i >= 0 && i < 100) || (i >= 4800 && i < 4900) ? 1 : 0;
    const two = run(sampler(flat2(), { level: 0, decay: 0.005 }), 0.2, gate, undefined, { level: (i) => (i < 4800 ? 0.2 : 1) });
    expect(two.L[3]).toBeCloseTo(0.1, 3);
    expect(two.L[5100]).toBeCloseTo(0.5, 3); // once the old voice has faded out
  });

  it('a note that is retriggered with another level keeps the old voice at its old level while it fades out', () => {
    // Long sample, level 0.2 then 1: around the retrigger the output never jumps by more than the new voice's own start.
    const gate = (i: number) => (i >= 0 && i < 100) || (i >= 4800 && i < 4900) ? 1 : 0;
    const { L } = run(sampler(flat2(), { level: 0 }), 0.2, gate, undefined, { level: (i) => (i < 4800 ? 0.2 : 1) });
    // Old voice (0.5 · 0.2 = 0.1) fades out over 3 ms while the new one (0.5) begins: the sum stays between them.
    for (let i = 4795; i < 4820; i++) expect(L[i]!).toBeGreaterThan(0.09);
    expect(Math.max(...L.subarray(4795, 4900))).toBeLessThan(0.62);
  });

  it('a moving tune signal never clicks and never gives NaN', () => {
    const s = sampler(flat2(), { decay: 0.005 });
    const { L } = run(s, 0.5, pulseAt(0), undefined, {
      tune: (i) => Math.sin(i / 2000),
      level: (i) => 0.3 * Math.sin(i / 3000),
      decay: (i) => Math.sin(i / 5000),
    });
    expect(L.every(Number.isFinite)).toBe(true);
    for (let i = 1; i < L.length; i++) expect(Math.abs(L[i]! - L[i - 1]!)).toBeLessThan(0.01);
  });
});
