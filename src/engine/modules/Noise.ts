import type { DspModule } from '../core/types';

/** The three colours, in the order of the parameters "white", "pink" and "brown". */
export const NOISE_COLORS = ['White', 'Pink', 'Brown'] as const;

/** Each colour at full level comes out at this loudness (RMS), so the three knobs are equally strong. */
export const NOISE_RMS = 0.2;

/** A level glides over this long when its knob moves, so turning it never clicks. */
const GLIDE_SECONDS = 0.03;

/** Below this a level counts as off: that colour is not calculated at all. */
const OFF = 1e-5;

/** The brown noise stops rising below this frequency (a leaky integrator): it keeps its level in check. */
const BROWN_CORNER_HZ = 10;

/** RMS of a uniform random number in -1..1. */
const UNIFORM_RMS = Math.sqrt(1 / 3);

/** RMS of Paul Kellet's pink filter when fed uniform noise in -1..1 (measured). */
const PINK_UNIT_RMS = 1.7586;

/** A fresh random seed: any non-zero 32-bit number. */
function newSeed(): number {
  return (Math.floor(Math.random() * 0xfffffffe) + 1) | 0;
}

/**
 * Noise source: white (flat), pink (3 dB per octave down) and brown (6 dB per octave down), each with
 * its own level knob, so they can be mixed.
 *
 * Inputs: none. Output 0: the noise. At full level every colour has the same loudness (RMS 0.2).
 *
 * The knobs set the mix, not three separate volumes: the loudness is that of the highest knob, however
 * the colours are mixed (the three are independent random signals, so their power adds; each is scaled
 * down by the same factor to keep the total where the highest knob puts it). One colour alone is as loud
 * as its knob; opening a second one changes the sound, not the volume. A colour whose knob is off costs
 * nothing. Each module draws its own seeds at every Play, so two Noise modules never play the same noise.
 *
 * Parameters: "white", "pink" and "brown", each 0..1.
 *
 * White comes from a xorshift random number generator, pink from the filter by Paul Kellet (a bank
 * of six one-pole filters, within 0.05 dB of 3 dB per octave from 10 Hz up to the top of the range),
 * and brown from a leaky integrator.
 */
export class Noise implements DspModule {
  readonly numInputs = 0;
  readonly numOutputs = 1;
  /** A generator: it never stops. */
  readonly tailSeconds = Infinity;

  private rngW = newSeed();
  private rngP = newSeed();
  private rngB = newSeed();

  /** The knobs, the level each colour should have (see updateTargets) and the levels in use, which glide towards them. */
  private knob = [1, 0, 0];
  private target = [1, 0, 0];
  private now = [1, 0, 0];
  private readonly glide: number;

  // Pink: the six filter states and the delayed white sample.
  private b0 = 0;
  private b1 = 0;
  private b2 = 0;
  private b3 = 0;
  private b4 = 0;
  private b5 = 0;
  private b6 = 0;
  // Brown.
  private brown = 0;
  private readonly brownPole: number;
  private readonly brownGain: number;
  private readonly pinkGain = NOISE_RMS / PINK_UNIT_RMS;
  private readonly whiteGain = NOISE_RMS / UNIFORM_RMS;

  constructor(sampleRate: number) {
    this.glide = Math.exp(-1 / (GLIDE_SECONDS * sampleRate));
    this.brownPole = Math.exp((-2 * Math.PI * BROWN_CORNER_HZ) / sampleRate);
    // The RMS of a leaky integrator fed with noise of RMS s is s / sqrt(1 - pole^2).
    this.brownGain = (NOISE_RMS * Math.sqrt(1 - this.brownPole * this.brownPole)) / UNIFORM_RMS;
  }

  setParam(name: string, value: number): void {
    const i = name === 'white' ? 0 : name === 'pink' ? 1 : name === 'brown' ? 2 : -1;
    if (i < 0) return;
    this.knob[i] = Math.min(1, Math.max(0, value));
    this.updateTargets();
  }

  /** The level of each colour: its knob, scaled so that the total loudness is that of the highest knob. */
  private updateTargets(): void {
    const [w, p, b] = this.knob as [number, number, number];
    const power = w * w + p * p + b * b;
    const scale = power > 1e-12 ? Math.max(w, p, b) / Math.sqrt(power) : 0;
    this.target[0] = w * scale;
    this.target[1] = p * scale;
    this.target[2] = b * scale;
  }

  process(_inputs: readonly Float32Array[], _silent: readonly boolean[], outputs: readonly Float32Array[], frames: number): void {
    const out = outputs[0]!;
    const g = this.glide;
    let lw = this.now[0]!;
    let lp = this.now[1]!;
    let lb = this.now[2]!;
    const tw = this.target[0]!;
    const tp = this.target[1]!;
    const tb = this.target[2]!;
    // A colour is calculated while its level is above zero or still gliding down to it.
    const onW = tw > OFF || lw > OFF;
    const onP = tp > OFF || lp > OFF;
    const onB = tb > OFF || lb > OFF;
    if (!onW && !onP && !onB) {
      out.fill(0, 0, frames);
      this.now[0] = this.now[1] = this.now[2] = 0;
      this.b0 = this.b1 = this.b2 = this.b3 = this.b4 = this.b5 = this.b6 = 0;
      this.brown = 0;
      return;
    }
    // A colour that is off starts from nothing when it is turned on again.
    if (!onP) this.b0 = this.b1 = this.b2 = this.b3 = this.b4 = this.b5 = this.b6 = 0;
    if (!onB) this.brown = 0;

    let xw = this.rngW;
    let xp = this.rngP;
    let xb = this.rngB;
    let b0 = this.b0;
    let b1 = this.b1;
    let b2 = this.b2;
    let b3 = this.b3;
    let b4 = this.b4;
    let b5 = this.b5;
    let b6 = this.b6;
    let brown = this.brown;
    const pole = this.brownPole;
    const bg = this.brownGain;
    const pg = this.pinkGain;
    const wg = this.whiteGain;
    for (let i = 0; i < frames; i++) {
      lw = tw + (lw - tw) * g;
      lp = tp + (lp - tp) * g;
      lb = tb + (lb - tb) * g;
      let y = 0;
      if (onW) {
        xw ^= xw << 13;
        xw ^= xw >>> 17;
        xw ^= xw << 5;
        y += xw * (1 / 2147483648) * wg * lw;
      }
      if (onP) {
        xp ^= xp << 13;
        xp ^= xp >>> 17;
        xp ^= xp << 5;
        const w = xp * (1 / 2147483648);
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856;
        b4 = 0.55 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.016898;
        y += (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * pg * lp;
        b6 = w * 0.115926;
      }
      if (onB) {
        xb ^= xb << 13;
        xb ^= xb >>> 17;
        xb ^= xb << 5;
        brown = pole * brown + xb * (1 / 2147483648);
        y += brown * bg * lb;
      }
      out[i] = y;
    }
    this.rngW = xw;
    this.rngP = xp;
    this.rngB = xb;
    this.b0 = b0;
    this.b1 = b1;
    this.b2 = b2;
    this.b3 = b3;
    this.b4 = b4;
    this.b5 = b5;
    this.b6 = b6;
    this.brown = brown;
    this.now[0] = lw;
    this.now[1] = lp;
    this.now[2] = lb;
  }

  reset(): void {
    this.rngW = newSeed();
    this.rngP = newSeed();
    this.rngB = newSeed();
    this.b0 = this.b1 = this.b2 = this.b3 = this.b4 = this.b5 = this.b6 = 0;
    this.brown = 0;
    this.now[0] = this.target[0]!;
    this.now[1] = this.target[1]!;
    this.now[2] = this.target[2]!;
  }
}
