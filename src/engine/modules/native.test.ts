/**
 * Tests for the TypeScript modules (Clock, Sequencer, Envelope) and for the transport, plus a
 * whole patch Clock -> Sequencer -> Oscillator -> VCA (opened by an Envelope) -> Output. Everything renders
 * offline; nothing is played.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Engine } from '../core/Engine';
import { Transport } from '../core/Transport';
import { BLOCK_SIZE, type DspModule, type EnginePatch } from '../core/types';
import { FaustDsp, type FaustMeta } from '../faust/FaustDsp';
import { FaustSink } from '../faust/FaustSink';
import { estimateFrequency } from '../../dsp/testUtils';
import { Clock, clockRatio } from './Clock';
import { Envelope } from './Envelope';
import { Vca } from './Vca';
import { Sequencer } from './Sequencer';
import { NATIVE_MODULES } from './native';

const SR = 48000;

/**
 * Run a module for `seconds`, block by block, with the transport advancing as in the engine.
 * `input(c, i)` gives input c at sample i. Returns every output as one long buffer.
 */
function run(
  module: DspModule,
  seconds: number,
  input: (c: number, i: number) => number = () => 0,
  transport?: Transport,
  onBlock?: (block: number) => void,
): Float32Array[] {
  const total = Math.round(seconds * SR);
  const outs = Array.from({ length: module.numOutputs }, () => new Float32Array(total));
  const ins = Array.from({ length: module.numInputs }, () => new Float32Array(BLOCK_SIZE));
  const silent = ins.map(() => false);
  const blockOuts = outs.map(() => new Float32Array(BLOCK_SIZE));
  for (let start = 0, b = 0; start < total; start += BLOCK_SIZE, b++) {
    onBlock?.(b);
    const n = Math.min(BLOCK_SIZE, total - start);
    for (let c = 0; c < ins.length; c++) for (let i = 0; i < n; i++) ins[c]![i] = input(c, start + i);
    transport?.beginBlock();
    module.process(ins, silent, blockOuts, n);
    transport?.endBlock(n);
    for (let o = 0; o < outs.length; o++) outs[o]!.set(blockOuts[o]!.subarray(0, n), start);
  }
  return outs;
}

/** Sample indexes where a gate goes from low to high. */
function risingEdges(x: Float32Array): number[] {
  const edges: number[] = [];
  let prev = 0;
  for (let i = 0; i < x.length; i++) {
    if (x[i]! >= 0.5 && prev < 0.5) edges.push(i);
    prev = x[i]!;
  }
  return edges;
}

/** A gate that is high for the first `width` samples of every `period`. */
const pulses = (period: number, width = period / 2) => (i: number) => (i % period < width ? 1 : 0);

describe('Clock', () => {
  it('pulses each output at its ratio of the tempo, all starting on beat 0', () => {
    const t = new Transport(SR);
    t.setTempo(120); // one beat = 0.5 s = 24000 samples
    const clock = new Clock(t);
    const ratios = ['1/16', '1/8T', '1/4', '4 bars'].map(clockRatio);
    ratios.forEach((r, o) => clock.setParam(`ratio${o + 1}`, r));
    const outs = run(clock, 33, undefined, t);
    const expected = [6000, 8000, 24000, 384000];
    outs.forEach((out, o) => {
      const edges = risingEdges(out);
      expect(edges[0]).toBe(0);
      // Exact spacing: no drift, even over many periods.
      edges.forEach((e, k) => expect(Math.abs(e - k * expected[o]!)).toBeLessThanOrEqual(1));
      // High for half of each period.
      const high = out.subarray(0, expected[o]!).reduce((a, v) => a + v, 0);
      expect(Math.abs(high - expected[o]! / 2)).toBeLessThanOrEqual(1);
    });
  });

  it('follows a tempo change at once', () => {
    const t = new Transport(SR);
    const clock = new Clock(t);
    clock.setParam('ratio1', clockRatio('1/4'));
    // 120 BPM for the first second (2 beats), then 60 BPM.
    const firstSecond = SR / BLOCK_SIZE;
    const [out] = run(clock, 4, undefined, t, (b) => b === firstSecond && t.setTempo(60));
    const edges = risingEdges(out!);
    expect(edges.slice(0, 2)).toEqual([0, 24000]);
    // Beat 2 lands right at 1 s; from there each beat lasts 1 s.
    expect(edges[2]).toBe(48000);
    expect(Math.abs(edges[3]! - 96000)).toBeLessThanOrEqual(1);
  });
});

describe('Sequencer', () => {
  const NOTES = [0, 2, 4, 5, 7, 9, 11, 12];

  function sequencer(off: number[] = []) {
    const seq = new Sequencer();
    NOTES.forEach((st, s) => seq.setParam(`pitch${s + 1}`, st));
    // Steps start switched off: switch all on except `off`.
    NOTES.forEach((_st, s) => seq.setParam(`on${s + 1}`, off.includes(s + 1) ? 0 : 1));
    return seq;
  }

  it('keeps the gate low until steps are switched on', () => {
    const seq = new Sequencer();
    const [, gate] = run(seq, 0.1, () => 1);
    expect(Math.max(...gate!)).toBe(0);
  });

  it('plays the pattern chosen with "bank", and pattern A still has the old parameter names', () => {
    const seq = sequencer(); // pattern A: C D E F G A B C
    seq.setParam('b3pitch1', 12);
    seq.setParam('b3on1', 1);
    seq.setParam('bank', 2);
    const period = 4800;
    const [pitch, gate] = run(seq, (period * 2) / SR, (_c, i) => pulses(period)(i));
    expect(pitch![0]).toBeCloseTo(1, 6); // pattern C, step 1: an octave up
    expect(risingEdges(gate!)).toEqual([0]); // its other steps are off
    // Switching back keeps the step going: the next step (3) is read from pattern A.
    seq.setParam('bank', 0);
    const [again] = run(seq, period / SR, (_c, i) => pulses(period)(i));
    expect(again![0]).toBeCloseTo(NOTES[2]! / 12, 6);
  });

  it('starts over after the pattern length, per pattern', () => {
    const seq = sequencer();
    seq.setParam('len', 3);
    const period = 4800;
    const [pitch] = run(seq, (period * 4) / SR, (_c, i) => pulses(period)(i));
    // Steps 1, 2, 3, then back to 1.
    expect(pitch![period * 3 + 10]).toBeCloseTo(NOTES[0]! / 12, 6);
    expect(pitch![period * 2 + 10]).toBeCloseTo(NOTES[2]! / 12, 6);
    // Another pattern keeps its full length of 8.
    seq.setParam('b2len', 8);
    seq.setParam('bank', 1);
    expect(() => seq.setParam('b9len', 1)).not.toThrow();
  });

  it('switches pattern with the pattern input: 0..1 spread over A..H, read on each clock pulse', () => {
    const seq = sequencer(); // pattern A: C D E F G A B C
    // Pattern C (index 2): one note, an octave up, on step 1.
    seq.setParam('b3pitch1', 12);
    seq.setParam('b3on1', 1);
    seq.onConnectionsChanged([true, true]);
    const period = 4800;
    // The cv sits on "C" (2/8 .. 3/8) for the first two pulses, then drops to "A".
    const cvAt = (i: number) => (i < period * 2 ? 0.3 : 0);
    const [pitch] = run(seq, (period * 4) / SR, (c, i) => (c === 0 ? pulses(period)(i) : cvAt(i)));
    expect(pitch![10]).toBeCloseTo(1, 6); // pulse 1: pattern C step 1
    expect(pitch![period + 10]).toBeCloseTo(1, 6); // pulse 2: pattern C step 2 is off, so the pitch stays on the last note
    expect(pitch![period * 2 + 10]).toBeCloseTo(NOTES[2]! / 12, 6); // pulse 3: back to A, its step 3
  });

  it('spreads the pattern input over the chosen range, counted from the knob', () => {
    const seq = sequencer();
    for (const b of [2, 3, 4]) {
      seq.setParam(`b${b}pitch1`, b); // B..D: distinct first notes (1, 2, 3 semitones... as 2, 3, 4)
      seq.setParam(`b${b}on1`, 1);
    }
    seq.setParam('bank', 1); // B
    seq.setParam('range', 3); // B, C, D
    seq.onConnectionsChanged([true, true]);
    const period = 4800;
    const at = (cv: number) => {
      const s2 = sequencer();
      for (const b of [2, 3, 4]) s2.setParam(`b${b}pitch1`, b);
      s2.setParam('bank', 1);
      s2.setParam('range', 3);
      s2.onConnectionsChanged([true, true]);
      const [pitch] = run(s2, 0.05, (c, i) => (c === 0 ? pulses(period)(i) : cv));
      return Math.round(pitch![10]! * 12);
    };
    expect(at(0)).toBe(2); // B
    expect(at(0.4)).toBe(3); // C
    expect(at(0.99)).toBe(4); // D, the end of the range
    expect(at(1)).toBe(4); // and not past it
  });

  it('adds the pattern input to the knob and wraps from H back to A', () => {
    const seq = sequencer();
    seq.setParam('b1pitch1', 0);
    seq.setParam('b2pitch1', 5);
    seq.setParam('bank', 7); // H
    seq.onConnectionsChanged([true, true]);
    // cv 0.2 = shift 1: H + 1 wraps to A.
    const [pitch] = run(seq, 0.05, (c) => (c === 0 ? 1 : 0.2));
    expect(pitch![10]).toBeCloseTo(NOTES[0]! / 12, 6);
    // Unpatching drops the shift again: the knob alone plays (pattern H, step 1 holds its default 0).
    seq.onConnectionsChanged([true, false]);
    const meters = new Float32Array(2);
    seq.readMeters(meters, 0);
    expect(meters[1]).toBe(7);
  });

  it('ignores a pattern that does not exist', () => {
    const seq = sequencer();
    seq.setParam('bank', 99);
    const [pitch] = run(seq, 0.1, (_c, i) => pulses(4800)(i));
    expect(pitch![0]).toBeCloseTo(0, 6); // pattern A
  });

  it('moves one step per clock pulse and wraps after eight', () => {
    const period = 4800;
    const [pitch, gate] = run(sequencer(), (period * 10) / SR, (_c, i) => pulses(period)(i));
    for (let k = 0; k < 10; k++) {
      // Pitch changes exactly on the clock edge and holds until the next one.
      expect(pitch![k * period]).toBeCloseTo(NOTES[k % 8]! / 12, 6);
      expect(pitch![k * period + period - 1]).toBeCloseTo(NOTES[k % 8]! / 12, 6);
    }
    expect(risingEdges(gate!)).toHaveLength(10);
  });

  it('keeps the gate low on steps that are off, and the pitch on the last note', () => {
    const period = 4800;
    const [pitch, gate] = run(sequencer([2, 5]), (period * 8) / SR, (_c, i) => pulses(period)(i));
    const gates = Array.from({ length: 8 }, (_, k) => gate![k * period + 10]);
    expect(gates).toEqual([1, 0, 1, 1, 0, 1, 1, 1]);
    expect(pitch![period + 10]).toBeCloseTo(0, 6); // step 2 is off: still step 1's note
  });

  it('starts again at step 1 after a reset', () => {
    const seq = sequencer();
    run(seq, 0.5, (_c, i) => pulses(4800)(i));
    seq.reset();
    const [pitch] = run(seq, 0.05, (_c, i) => pulses(4800)(i));
    expect(pitch![10]).toBe(0);
  });
});

describe('Envelope', () => {
  function envelope(params: Record<string, number>) {
    const env = new Envelope(SR);
    for (const [k, v] of Object.entries(params)) env.setParam(k, v);
    return env;
  }
  const gateFor = (seconds: number) => (c: number, i: number) => (c === 0 ? (i < seconds * SR ? 1 : 0) : 0.5);

  it('rises in the attack time, settles at the sustain level and releases in the release time', () => {
    const env = envelope({ attack: 0.01, decay: 0.1, sustain: 0.5, release: 0.2 });
    const [level] = run(env, 1, gateFor(0.5));
    const peakAt = level!.findIndex((v) => v >= 1);
    expect(Math.abs(peakAt - 0.01 * SR)).toBeLessThan(3);
    expect(level![Math.round(0.4 * SR)]).toBeCloseTo(0.5, 3);
    // Release: −60 dB (0.5 → 0.0005) after 0.2 s.
    expect(level![Math.round(0.7 * SR)]).toBeCloseTo(0.0005, 4);
  });

  it('retriggers from the current level, without jumps', () => {
    const env = envelope({ attack: 0.005, decay: 0.05, sustain: 0.3, release: 0.5 });
    // Gate on 0.2 s, off 0.05 s (half-way through the release), on again.
    const [level] = run(env, 0.5, (c, i) => (c === 1 ? 0 : i < 0.2 * SR || i >= 0.25 * SR ? 1 : 0));
    let maxStep = 0;
    for (let i = 1; i < level!.length; i++) maxStep = Math.max(maxStep, Math.abs(level![i]! - level![i - 1]!));
    // The steepest move is the 5 ms attack: about 1/240 per sample, never a jump.
    expect(maxStep).toBeLessThan(0.01);
    expect(level![Math.round(0.25 * SR)]).toBeGreaterThan(0.1);
  });

  it('glides when the sustain knob jumps', () => {
    const env = envelope({ attack: 0.001, decay: 0.001, sustain: 1, release: 0.1 });
    const [level] = run(env, 0.2, (c) => (c === 0 ? 1 : 0), undefined, (b) => b === 400 && env.setParam('sustain', 0));
    let maxStep = 0;
    for (let i = SR / 10; i < level!.length; i++) maxStep = Math.max(maxStep, Math.abs(level![i]! - level![i - 1]!));
    expect(maxStep).toBeLessThan(0.002);
  });

  it('falls silent after the release, so the engine can let it sleep', () => {
    const [level] = run(envelope({ release: 0.05 }), 1, gateFor(0.1));
    expect(level![level!.length - 1]).toBe(0);
  });
});

describe('Vca', () => {
  const vca = (level: number, cvPatched: boolean) => {
    const v = new Vca(SR);
    v.setParam('level', level);
    v.onConnectionsChanged([true, cvPatched]);
    v.reset();
    return v;
  };
  const read = (v: Vca) => {
    const m = new Float32Array(3);
    v.readMeters(m, 0);
    return { gain: m[0]!, inPeak: m[1]!, outPeak: m[2]! };
  };

  it('multiplies the audio by level and cv', () => {
    const v = vca(0.5, true);
    const [out] = run(v, 0.2, (c) => (c === 0 ? 0.5 : 0.4));
    expect(out![SR * 0.15]).toBeCloseTo(0.1, 4); // 0.5 × 0.5 × 0.4
    expect(read(v).gain).toBeCloseTo(0.2, 4);
  });

  it('is a plain amount knob when nothing is on cv, also for bipolar signals', () => {
    const [out] = run(vca(0.5, false), 0.2, (c, i) => (c === 0 ? (i % 2 ? -0.8 : 0.8) : 0));
    expect(out![SR * 0.15]).toBeCloseTo(0.4, 4);
    expect(out![SR * 0.15 + 1]).toBeCloseTo(-0.4, 4);
  });

  it('is closed by a patched cv that is 0, and never amplifies', () => {
    const [closed] = run(vca(1, true), 0.1, (c) => (c === 0 ? 0.5 : 0));
    expect(Math.max(...closed!.map(Math.abs))).toBe(0);
    const [capped] = run(vca(5, true), 0.2, (c) => (c === 0 ? 0.25 : 3));
    expect(capped![SR * 0.15]).toBeCloseTo(0.25, 4); // level and cv are both capped at 1
  });

  it('reports the input and output peaks, and falls silent without input', () => {
    const v = vca(1, false);
    run(v, 0.1, (c) => (c === 0 ? 0.5 : 0));
    const r = read(v);
    expect(r.inPeak).toBeCloseTo(0.5, 2);
    expect(r.outPeak).toBeCloseTo(0.5, 2);
    run(v, 2, () => 0);
    expect(read(v).outPeak).toBe(0);
  });
});

describe('A sequencer with nothing on its outputs', () => {
  it('keeps running, so its panel shows the step it is on', () => {
    const engine = new Engine(SR, { ...NATIVE_MODULES });
    engine.setTempo(120);
    engine.setPatch({
      nodes: [
        { id: 'clock', kind: 'native:clock', params: { ratio1: clockRatio('1/4') } },
        { id: 'seq', kind: 'native:sequencer', params: {} },
      ],
      connections: [{ from: { node: 'clock', port: 0 }, to: { node: 'seq', port: 0 } }],
    });
    engine.restart();
    engine.render(new Float32Array(SR), new Float32Array(SR), SR); // one second: two beats
    const meters = new Float32Array(engine.meterValueCount);
    engine.readMeters(meters);
    const names = engine.meterLayout.flatMap((e) => e.names.map((n) => `${e.node}:${n}`));
    expect(meters[names.indexOf('seq:step')]).toBeGreaterThanOrEqual(2);
  });
});

describe('Clock, Sequencer and Envelope in a patch', () => {
  function program(name: string) {
    const path = (ext: string) => fileURLToPath(new URL(`../../dsp/generated/${name}.${ext}`, import.meta.url));
    return {
      module: new WebAssembly.Module(readFileSync(path('wasm'))),
      meta: JSON.parse(readFileSync(path('json'), 'utf8')) as FaustMeta,
    };
  }
  const osc = program('osc');
  const output = program('channel');

  function setup(tempo: number) {
    const engine = new Engine(SR, {
      ...NATIVE_MODULES,
      'faust:osc': (sr) => new FaustDsp(osc.module, osc.meta, sr),
      'faust:channel': (sr) => new FaustSink(new FaustDsp(output.module, output.meta, sr)),
    });
    engine.setTempo(tempo);
    const patch: EnginePatch = {
      nodes: [
        { id: 'clock', kind: 'native:clock', params: { ratio1: clockRatio('1/16') } }, // sixteenth notes
        { id: 'seq', kind: 'native:sequencer', params: { pitch1: 0, pitch2: 12, pitch3: -12, on1: 1, on2: 1, on3: 1, on4: 0, on5: 1, on6: 1, on7: 1, on8: 1 } },
        { id: 'osc', kind: 'faust:osc', params: { wave: 0, level: 0.5 } },
        { id: 'env', kind: 'native:envelope', params: { attack: 0.002, decay: 0.05, sustain: 1, release: 0.01 } },
        { id: 'vca', kind: 'native:vca', params: { level: 1 } },
        { id: 'out', kind: 'faust:channel', params: { level: 1 } },
      ],
      connections: [
        { from: { node: 'clock', port: 0 }, to: { node: 'seq', port: 0 } },
        { from: { node: 'seq', port: 0 }, to: { node: 'osc', port: 0 } },
        { from: { node: 'seq', port: 1 }, to: { node: 'env', port: 0 } },
        { from: { node: 'osc', port: 0 }, to: { node: 'vca', port: 0 } },
        { from: { node: 'env', port: 0 }, to: { node: 'vca', port: 1 } },
        { from: { node: 'vca', port: 0 }, to: { node: 'out', port: 0 } },
      ],
    };
    engine.setPatch(patch);
    engine.restart();
    return engine;
  }

  it('plays the steps as notes of the right pitch, in time', () => {
    const engine = setup(120); // sixteenths every 0.125 s, gate open for the first 62.5 ms
    const L = new Float32Array(SR);
    engine.render(L, new Float32Array(SR), SR);
    const sixteenth = SR / 8;
    const note = (k: number) => L.subarray(k * sixteenth + 600, k * sixteenth + 2400);
    expect(estimateFrequency(note(0))).toBeCloseTo(261.63, 0);
    expect(estimateFrequency(note(1))).toBeCloseTo(523.25, 0);
    expect(estimateFrequency(note(2))).toBeCloseTo(130.81, 0);
    // Step 4 is off: silence. Between notes (gate closed, 10 ms release) as well.
    expect(Math.max(...note(3).map(Math.abs))).toBe(0);
    expect(Math.max(...L.subarray(sixteenth - 2000, sixteenth).map(Math.abs))).toBeLessThan(1e-4);
  });

  it('starts from the first step again after a restart', () => {
    const engine = setup(120);
    engine.render(new Float32Array(SR), new Float32Array(SR), SR * 0.3);
    engine.restart();
    expect(engine.transport.beat).toBe(0);
    const L = new Float32Array(2400);
    engine.render(L, new Float32Array(2400), 2400);
    expect(estimateFrequency(L.subarray(600))).toBeCloseTo(261.63, 0);
  });
});

describe('Sequencer mod lane and chance', () => {
  const period = 4800;
  const clock = (_c: number, i: number) => pulses(period)(i);

  function allOn() {
    const seq = new Sequencer();
    for (let s = 1; s <= 8; s++) seq.setParam(`on${s}`, 1);
    return seq;
  }

  it('sends each step\'s mod value on the mod output and holds it between clock pulses', () => {
    const seq = allOn();
    const values = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8];
    values.forEach((v, s) => seq.setParam(`mod${s + 1}`, v));
    const [, , mod] = run(seq, (period * 8) / SR, clock);
    values.forEach((v, s) => {
      expect(mod![s * period + 200]).toBeCloseTo(v, 6); // after the 2 ms glide
      expect(mod![s * period + period - 10]).toBeCloseTo(v, 6); // held after the pulse ended
    });
  });

  it('has reached the mod value of its step when the gate rises, so a velocity read on the gate edge is right', () => {
    const seq = allOn();
    const values = [0.2, 1, 0.4, 0.9, 0.1, 0.6, 0.3, 0.8];
    values.forEach((v, s) => seq.setParam(`mod${s + 1}`, v));
    const [, gate, mod] = run(seq, (period * 16) / SR, clock);
    const edges = risingEdges(gate!);
    expect(edges.length).toBe(16);
    edges.forEach((e, n) => expect(mod![e]).toBeCloseTo(values[n % 8]!, 6));
    // Late by 2 ms at most.
    edges.forEach((e, n) => expect(e - n * period).toBeLessThanOrEqual(100));
  });

  it('keeps the gate up when a mod value is changed while its step plays', () => {
    const seq = allOn();
    seq.setParam('mod1', 0.5);
    const first = run(seq, 0.02, clock); // step 1 starts and its gate rises
    expect(first[1]![first[1]!.length - 1]).toBe(1);
    // Drag the slider while the gate is up: the gate must not drop.
    let dropped = false;
    for (let v = 0.5; v <= 0.9; v += 0.05) {
      seq.setParam('mod1', v);
      const [, gate] = run(seq, 0.0005, () => 1);
      if (gate!.includes(0)) dropped = true;
    }
    expect(dropped).toBe(false);
  });

  it('leaves the mod value at 100 % until it is set', () => {
    const [, , mod] = run(allOn(), 0.2, clock);
    expect(Math.min(...mod!)).toBe(1);
  });

  it('plays every step at 100 % chance and none at 0 %', () => {
    const seq = allOn();
    const [, always] = run(seq, (period * 8) / SR, clock);
    expect(risingEdges(always!).length).toBe(8);
    for (let s = 1; s <= 8; s++) seq.setParam(`chance${s}`, 0);
    const [, never] = run(seq, (period * 16) / SR, clock);
    expect(Math.max(...never!)).toBe(0);
  });

  it('plays about half of the steps at 50 % chance, and still moves the mod value on skipped steps', () => {
    const seq = allOn();
    for (let s = 1; s <= 8; s++) {
      seq.setParam(`chance${s}`, 0.5);
      seq.setParam(`mod${s}`, s % 2 ? 0.25 : 0.75);
    }
    const steps = 800;
    const [, gate, mod] = run(seq, (period * steps) / SR, clock);
    const played = risingEdges(gate!).length / steps;
    expect(played).toBeGreaterThan(0.43);
    expect(played).toBeLessThan(0.57);
    // The mod lane keeps alternating whether or not the step played.
    for (let n = 0; n < 16; n++) expect(mod![n * period + 200]).toBeCloseTo(n % 2 === 0 ? 0.25 : 0.75, 6);
  });

  it('keeps the chance of a step per pattern', () => {
    const seq = allOn();
    seq.setParam('b2on1', 1);
    seq.setParam('b2chance1', 0);
    seq.setParam('len', 1);
    seq.setParam('b2len', 1);
    seq.setParam('bank', 1);
    const [, gate] = run(seq, (period * 10) / SR, clock);
    expect(Math.max(...gate!)).toBe(0);
  });
});
