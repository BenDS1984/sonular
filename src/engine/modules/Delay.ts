import { MOD_METER_OFFSET, type DspModule } from '../core/types';

/** A clock input counts as high above this level and as low again below the lower one. */
const HIGH = 0.6;
const LOW = 0.4;

/** Delay times as a multiple of the clock's pulse length, indexed by "divL" / "divR" (used only while a clock is patched in). */
export const DELAY_MULTIPLES: readonly { label: string; factor: number }[] = [
  { label: 'x1/4', factor: 0.25 },
  { label: 'x1/2', factor: 0.5 },
  { label: 'x1', factor: 1 },
  { label: 'x2', factor: 2 },
  { label: 'x4', factor: 4 },
  { label: 'x8', factor: 8 },
  { label: 'x16', factor: 16 },
  { label: 'x32', factor: 32 },
  { label: 'x64', factor: 64 },
];
/** The multiple each side starts on: x2 (dotted, see the start modes) on the left and x4 on the right. */
export const DELAY_START_DIVISION = [DELAY_MULTIPLES.findIndex((m) => m.label === 'x2'), DELAY_MULTIPLES.findIndex((m) => m.label === 'x4')];
/** How a note is played, indexed by "modeL" / "modeR": as written, as a triplet (⅔) or dotted (1½) of the multiple. */
export const DELAY_MODES: readonly { label: string; factor: number }[] = [
  { label: 'Straight', factor: 1 },
  { label: 'Triplet', factor: 2 / 3 },
  { label: 'Dotted', factor: 3 / 2 },
];
/** Free delay times run from 1 ms to this many ms. */
export const DELAY_FREE_MAX_MS = 5000;
/** The longest delay the lines hold, in seconds (longer times are cut off at what fits). */
const BUFFER_SECONDS = 20;

/** Where the filters stand open: a low-pass at or above this or a high-pass at or below the other is bypassed. */
export const DELAY_LP_OPEN_HZ = 19500;
export const DELAY_HP_OPEN_HZ = 25;

/** The delay time glides when it changes (time constant ~60 ms, at most an octave of bend), like a tape delay: no clicks. */
const TIME_GLIDE_SECONDS = 0.06;
/** The delay time never moves faster than this many samples per sample (±0.5 = at most an octave of bend). */
const MAX_SLEW = 0.5;
/** Feedback, filters, tape, mix and crossfeed glide over ~20 ms. */
const PARAM_GLIDE_SECONDS = 0.02;
/** Below this, written samples count as silence (−120 dB). */
const QUIET = 1e-6;

/** Tape wobble at full "tape": a slow wow of this many seconds and a quick flutter. */
const WOW_SECONDS = 0.002;
const FLUTTER_SECONDS = 0.00015;
/** Wow and flutter rates in Hz, per line (the lines drift against each other). */
const WOW_HZ = [0.55, 0.71];
const FLUTTER_HZ = [5.3, 6.1];
/** The wobble fades out for delay times below this, where it would swamp the delay itself. */
const WOBBLE_FULL_SECONDS = 0.08;

/** The shortest delay in samples: the cubic read looks one sample ahead of the delay, and that slot isn't written yet. */
const MIN_DELAY = 2;

/**
 * A 4-point cubic (Hermite) read of a delay line at the fractional delay (n + f) samples, where `at` = write
 * position − n. It keeps the highs that a straight two-point read would roll off at every pass through the loop.
 */
function hermite(buf: Float32Array, at: number, mask: number, f: number): number {
  const ym1 = buf[(at + 1) & mask]!;
  const y0 = buf[at & mask]!;
  const y1 = buf[(at - 1) & mask]!;
  const y2 = buf[(at - 2) & mask]!;
  const c1 = 0.5 * (y1 - ym1);
  const c2 = ym1 - 2.5 * y0 + 2 * y1 - 0.5 * y2;
  const c3 = 0.5 * (y2 - ym1) + 1.5 * (y0 - y1);
  return ((c3 * f + c2) * f + c1) * f + y0;
}

/** A soft clip: ~x for small x, leveling off towards ±1 (a cheap stand-in for tanh). */
function softClip(x: number): number {
  if (x > 3) return 1;
  if (x < -3) return -1;
  return (x * (27 + x * x)) / (27 + 9 * x * x);
}

/**
 * Dual Delay: a left and a right delay line with their own musical times, one shared feedback, a
 * high-pass and a low-pass in the loop, tape character and a dry/wet mix. Like Ableton's Echo.
 *
 * Inputs:  0 L, 1 R (unpatched R follows L), 2 mix and 3 feedback modulation (±1 = the whole knob
 * range, added to the knob and limited). Outputs: 0 L, 1 R.
 *
 * Crossfeed ("crossfeed", 0..1): 0 = each line delays its own side and feeds back into itself. At 1 the input is
 * summed to mono into the left line and each line feeds the other, so the echoes bounce (ping-pong). In between,
 * that share of the feedback (and of the input) crosses over.
 *
 * Input 4: clock (optional). With a Clock patched in, each line lasts a multiple of the clock's pulse length
 * (measured between its last two pulses, so a tempo change is followed from the next pulse, and when the
 * clock stops the delay keeps the last tempo): "divL"/"divR" pick x1/4 … x64 and "modeL"/"modeR" make it
 * straight, a triplet or dotted. With nothing patched in, "timeL"/"timeR" set it in ms.
 *
 * Parameters: "feedback" 0..0.95 (both lines), "hp" and "lp" in Hz (the filters in the loop; fully
 * open they are bypassed), "tape" 0..1 (soft saturation in the loop plus a slow wobble of the delay
 * times), "mix" 0..1 (equal-power dry/wet), "crossfeed" 0..1 (how much of the feedback crosses to the other line).
 *
 * Costs nothing while idle: with no input and nothing left in the lines it skips the work.
 */
export class Delay implements DspModule {
  readonly numInputs = 5;
  readonly numOutputs = 2;
  /** Echoes can ring for a long time; the module puts itself to sleep when they have died out. */
  readonly tailSeconds = Infinity;

  private readonly sampleRate: number;
  private readonly size: number;
  private readonly mask: number;
  private readonly timeCoef: number;
  private readonly paramCoef: number;
  private readonly bufL: Float32Array;
  private readonly bufR: Float32Array;
  private write = 0;

  // Targets, set by the parameters.
  private clockConnected = false;
  private clockHigh = false;
  /** Whether a pulse has been seen since the clock was patched in (the first one only starts the count). */
  private clockSeen = false;
  private sinceEdge = 0;
  /** Samples between the clock's pulses, smoothed (0 until there have been two). */
  private period = 0;
  private timeMs = [375, 500];
  private division = [...DELAY_START_DIVISION];
  private mode = [2, 0];
  private feedback = 0.4;
  private hp = DELAY_HP_OPEN_HZ;
  private lp = 20000;
  private tape = 0.3;
  private mix = 0.35;
  private cross = 0;

  // Smoothed values in use.
  private timeNow = [0, 0];
  private feedbackNow = 0.4;
  /** The Mix knob, smoothed: the modulation input is added to this one, then dry and wet follow it directly. */
  private mixNow = 0.35;
  private klNow = 1;
  private khNow = 0;
  private tapeNow = 0.3;
  private dryNow = Math.cos(0.35 * Math.PI * 0.5);
  private wetNow = Math.sin(0.35 * Math.PI * 0.5);
  private crossNow = 0;
  private started = false;
  /**
   * Feedback and mix as last heard (knob plus modulation) plus MOD_METER_OFFSET; 0 = not patched. The
   * "mod.<param>" naming makes every knob of the panel draw a live modulation arc by itself.
   */
  readonly meterNames = ['mod.feedback', 'mod.mix'] as const;
  private meterFb = 0;
  private meterMix = 0;

  // Filter states in the loop, per line: the low-pass, and the low-pass inside the high-pass.
  private lpL = 0;
  private lpR = 0;
  private hpL = 0;
  private hpR = 0;

  // The tape wobble: rotating phasors (cosine, sine) so no sin() is needed per sample.
  private readonly wowRe = [1, 0.6];
  private readonly wowIm = [0, 0.8];
  private readonly flutRe = [1, 0.8];
  private readonly flutIm = [0, 0.6];
  private readonly wowCos: number[];
  private readonly wowSin: number[];
  private readonly flutCos: number[];
  private readonly flutSin: number[];

  /** Samples in a row for which everything written into the lines was silent. */
  private quietRun = 0;
  private idle = true;
  private rightConnected = false;

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
    let size = 1024;
    while (size < BUFFER_SECONDS * sampleRate + 4) size *= 2;
    this.size = size;
    this.mask = size - 1;
    this.bufL = new Float32Array(size);
    this.bufR = new Float32Array(size);
    this.timeCoef = Math.exp(-1 / (TIME_GLIDE_SECONDS * sampleRate));
    this.paramCoef = Math.exp(-1 / (PARAM_GLIDE_SECONDS * sampleRate));
    this.wowCos = WOW_HZ.map((f) => Math.cos((2 * Math.PI * f) / sampleRate));
    this.wowSin = WOW_HZ.map((f) => Math.sin((2 * Math.PI * f) / sampleRate));
    this.flutCos = FLUTTER_HZ.map((f) => Math.cos((2 * Math.PI * f) / sampleRate));
    this.flutSin = FLUTTER_HZ.map((f) => Math.sin((2 * Math.PI * f) / sampleRate));
  }

  setParam(name: string, value: number): void {
    const side = name.endsWith('L') ? 0 : name.endsWith('R') ? 1 : -1;
    const base = side < 0 ? name : name.slice(0, -1);
    switch (base) {
      case 'time':
        if (side >= 0) this.timeMs[side] = Math.min(DELAY_FREE_MAX_MS, Math.max(1, value));
        break;
      case 'div':
        if (side >= 0) this.division[side] = Math.max(0, Math.min(DELAY_MULTIPLES.length - 1, Math.round(value)));
        break;
      case 'mode':
        if (side >= 0) this.mode[side] = Math.max(0, Math.min(DELAY_MODES.length - 1, Math.round(value)));
        break;
      case 'feedback':
        this.feedback = Math.min(0.95, Math.max(0, value));
        break;
      case 'hp':
        this.hp = Math.max(1, value);
        break;
      case 'lp':
        this.lp = Math.max(20, value);
        break;
      case 'tape':
        this.tape = Math.min(1, Math.max(0, value));
        break;
      case 'mix':
        this.mix = Math.min(1, Math.max(0, value));
        break;
      case 'crossfeed':
        this.cross = Math.min(1, Math.max(0, value));
        break;
    }
  }

  onConnectionsChanged(inputsConnected: readonly boolean[]): void {
    this.rightConnected = !!inputsConnected[1];
    const clocked = !!inputsConnected[4];
    if (clocked !== this.clockConnected) {
      // A clock patched in (or out) starts measuring afresh.
      this.clockHigh = false;
      this.clockSeen = false;
      this.sinceEdge = 0;
      this.period = 0;
    }
    this.clockConnected = clocked;
  }

  /** Measures the clock's pulse length (rising edge to rising edge). Runs also while the delay sleeps, so no pulse is missed. */
  private trackClock(clock: Float32Array, silent: boolean, frames: number): void {
    if (!this.clockConnected) return;
    if (silent) {
      this.clockHigh = false;
      if (this.clockSeen) this.sinceEdge = Math.min(this.sinceEdge + frames, 1e9);
      return;
    }
    let high = this.clockHigh;
    let since = this.sinceEdge;
    let period = this.period;
    for (let i = 0; i < frames; i++) {
      const c = clock[i]!;
      if (!high && c > HIGH) {
        high = true;
        if (this.clockSeen) {
          const measured = Math.max(1, since);
          // A tempo change is taken over at once; the one-sample jitter of a pulse that falls between two samples is averaged out.
          period = period === 0 || Math.abs(measured - period) > 0.1 * period ? measured : period + 0.2 * (measured - period);
        }
        this.clockSeen = true;
        since = 0;
      } else if (high && c < LOW) {
        high = false;
      }
      if (this.clockSeen) since++;
    }
    this.clockHigh = high;
    this.sinceEdge = Math.min(since, 1e9);
    this.period = period;
  }

  /** The delay time of one side in samples: a multiple of the clock's pulse length, or the knob's milliseconds. */
  private targetSamples(side: number): number {
    let t: number;
    if (this.clockConnected && this.period > 0) {
      t = DELAY_MULTIPLES[this.division[side]!]!.factor * DELAY_MODES[this.mode[side]!]!.factor * this.period;
    } else {
      t = (this.timeMs[side]! * this.sampleRate) / 1000;
    }
    return Math.min(this.size - 4, Math.max(MIN_DELAY, t));
  }

  process(inputs: readonly Float32Array[], silent: readonly boolean[], outputs: readonly Float32Array[], frames: number): void {
    const outL = outputs[0]!;
    const outR = outputs[1]!;
    const inLSilent = silent[0]!;
    const inRSilent = this.rightConnected ? silent[1]! : inLSilent;
    this.trackClock(inputs[4]!, silent[4]!, frames);

    if (inLSilent && inRSilent && this.idle) {
      outL.fill(0, 0, frames);
      outR.fill(0, 0, frames);
      return;
    }
    if (!(inLSilent && inRSilent)) {
      this.idle = false;
      this.quietRun = 0;
    }

    const tL = this.targetSamples(0);
    const tR = this.targetSamples(1);
    if (!this.started) {
      this.timeNow[0] = tL;
      this.timeNow[1] = tR;
      this.started = true;
    }

    const inL = inputs[0]!;
    const inR = this.rightConnected ? inputs[1]! : inL;
    // Modulation inputs: added to the Mix and Feedback knobs (±1 = the whole knob range), then limited.
    const mixMod = !silent[2]!;
    const fbMod = !silent[3]!;
    const mixIn = inputs[2]!;
    const fbIn = inputs[3]!;
    const mixT = this.mix;
    const mask = this.mask;
    const bL = this.bufL;
    const bR = this.bufR;
    const tc = this.timeCoef;
    const pc = this.paramCoef;
    const fbT = this.feedback;
    const crossT = this.cross;
    const tapeT = this.tape;
    // The filters' one-pole coefficients, from their cutoffs (bypassed when fully open).
    const klT = this.lp >= DELAY_LP_OPEN_HZ ? 1 : 1 - Math.exp((-2 * Math.PI * this.lp) / this.sampleRate);
    const khT = this.hp <= DELAY_HP_OPEN_HZ ? 0 : 1 - Math.exp((-2 * Math.PI * this.hp) / this.sampleRate);
    // Equal-power dry/wet: a 50/50 mix is as loud as either side.
    const dryT = Math.cos(this.mix * Math.PI * 0.5);
    const wetT = Math.sin(this.mix * Math.PI * 0.5);
    const wowDepth = WOW_SECONDS * this.sampleRate;
    const flutDepth = FLUTTER_SECONDS * this.sampleRate;
    const fullAt = WOBBLE_FULL_SECONDS * this.sampleRate;
    const wobL = Math.min(1, tL / fullAt);
    const wobR = Math.min(1, tR / fullAt);
    const wowC0 = this.wowCos[0]!;
    const wowS0 = this.wowSin[0]!;
    const wowC1 = this.wowCos[1]!;
    const wowS1 = this.wowSin[1]!;
    const fluC0 = this.flutCos[0]!;
    const fluS0 = this.flutSin[0]!;
    const fluC1 = this.flutCos[1]!;
    const fluS1 = this.flutSin[1]!;
    let wr0 = this.wowRe[0]!;
    let wi0 = this.wowIm[0]!;
    let wr1 = this.wowRe[1]!;
    let wi1 = this.wowIm[1]!;
    let fr0 = this.flutRe[0]!;
    let fi0 = this.flutIm[0]!;
    let fr1 = this.flutRe[1]!;
    let fi1 = this.flutIm[1]!;
    let w = this.write;
    let dL = this.timeNow[0]!;
    let dR = this.timeNow[1]!;
    let fb = this.feedbackNow;
    let mixK = this.mixNow;
    let kl = this.klNow;
    let kh = this.khNow;
    let tape = this.tapeNow;
    let dry = this.dryNow;
    let wet = this.wetNow;
    let png = this.crossNow;
    let lpL = this.lpL;
    let lpR = this.lpR;
    let hpL = this.hpL;
    let hpR = this.hpR;
    let blockMax = 0;
    let lastFb = 0;
    let lastMix = 0;

    for (let i = 0; i < frames; i++) {
      let sL = (tL - dL) * (1 - tc);
      let sR = (tR - dR) * (1 - tc);
      if (sL > MAX_SLEW) sL = MAX_SLEW;
      else if (sL < -MAX_SLEW) sL = -MAX_SLEW;
      if (sR > MAX_SLEW) sR = MAX_SLEW;
      else if (sR < -MAX_SLEW) sR = -MAX_SLEW;
      dL += sL;
      dR += sR;
      fb = fbT + (fb - fbT) * pc;
      kl = klT + (kl - klT) * pc;
      kh = khT + (kh - khT) * pc;
      tape = tapeT + (tape - tapeT) * pc;
      dry = dryT + (dry - dryT) * pc;
      wet = wetT + (wet - wetT) * pc;
      png = crossT + (png - crossT) * pc;
      mixK = mixT + (mixK - mixT) * pc;
      if (mixMod) {
        // Straight from the modulated value: an LFO of a few Hz must not be smoothed away.
        let m = mixK + mixIn[i]!;
        m = m < 0 ? 0 : m > 1 ? 1 : m;
        lastMix = m + MOD_METER_OFFSET;
        dry = Math.cos(m * Math.PI * 0.5);
        wet = Math.sin(m * Math.PI * 0.5);
      }
      let fbE = fb;
      if (fbMod) {
        fbE = fb + fbIn[i]!;
        fbE = fbE < 0 ? 0 : fbE > 0.95 ? 0.95 : fbE;
        lastFb = fbE + MOD_METER_OFFSET;
      }

      // The tape wobble: each line drifts on its own wow and flutter.
      const nwr0 = wr0 * wowC0 - wi0 * wowS0;
      wi0 = wr0 * wowS0 + wi0 * wowC0;
      wr0 = nwr0;
      const nwr1 = wr1 * wowC1 - wi1 * wowS1;
      wi1 = wr1 * wowS1 + wi1 * wowC1;
      wr1 = nwr1;
      const nfr0 = fr0 * fluC0 - fi0 * fluS0;
      fi0 = fr0 * fluS0 + fi0 * fluC0;
      fr0 = nfr0;
      const nfr1 = fr1 * fluC1 - fi1 * fluS1;
      fi1 = fr1 * fluS1 + fi1 * fluC1;
      fr1 = nfr1;
      let eL = dL + tape * wobL * (wowDepth * wi0 + flutDepth * fi0);
      let eR = dR + tape * wobR * (wowDepth * wi1 + flutDepth * fi1);
      if (eL < MIN_DELAY) eL = MIN_DELAY;
      if (eR < MIN_DELAY) eR = MIN_DELAY;

      const xl = inLSilent ? 0 : inL[i]!;
      const xr = inRSilent ? 0 : inR[i]!;
      const mono = 0.5 * (xl + xr);

      // Read both lines, interpolating between the four nearest samples (cubic: echoes keep their brightness at any tempo).
      const nL = Math.floor(eL);
      const fL = eL - nL;
      const yL = hermite(bL, w - nL, mask, fL);
      const nR = Math.floor(eR);
      const fR = eR - nR;
      const yR = hermite(bR, w - nR, mask, fR);

      // Into the lines (png = crossfeed): 0 = each side its own input and its own feedback. 1 = the mono input
      // into the left line only, and each line fed back into the other.
      let vL = xl + png * (mono - xl) + fbE * (yL + png * (yR - yL));
      let vR = xr * (1 - png) + fbE * (yR + png * (yL - yR));

      // The filters in the loop.
      lpL += kl * (vL - lpL);
      lpR += kl * (vR - lpR);
      hpL += kh * (lpL - hpL);
      hpR += kh * (lpR - hpR);
      vL = lpL - hpL;
      vR = lpR - hpR;

      // Tape: a soft clip in the loop, harder at higher settings (small signals stay about the same).
      if (tape > 0.001) {
        const drive = 1 + 2.5 * tape;
        const inv = 1 / drive;
        vL = softClip(vL * drive) * inv;
        vR = softClip(vR * drive) * inv;
      }

      bL[w] = vL;
      bR[w] = vR;
      w = (w + 1) & mask;

      const m0 = vL < 0 ? -vL : vL;
      const m1 = vR < 0 ? -vR : vR;
      const mx = m0 > m1 ? m0 : m1;
      if (mx > blockMax) blockMax = mx;

      outL[i] = dry * xl + wet * yL;
      outR[i] = dry * xr + wet * yR;
    }

    this.meterFb = lastFb;
    this.meterMix = lastMix;
    this.write = w;
    this.timeNow[0] = dL;
    this.timeNow[1] = dR;
    this.feedbackNow = fb;
    this.mixNow = mixK;
    this.klNow = kl;
    this.khNow = kh;
    this.tapeNow = tape;
    this.dryNow = dry;
    this.wetNow = wet;
    this.crossNow = png;
    this.lpL = lpL;
    this.lpR = lpR;
    this.hpL = hpL;
    this.hpR = hpR;
    // The phasors drift in length from rounding: bring them back to 1.
    const n0w = 1 / Math.hypot(wr0, wi0);
    const n1w = 1 / Math.hypot(wr1, wi1);
    const n0f = 1 / Math.hypot(fr0, fi0);
    const n1f = 1 / Math.hypot(fr1, fi1);
    this.wowRe[0] = wr0 * n0w;
    this.wowIm[0] = wi0 * n0w;
    this.wowRe[1] = wr1 * n1w;
    this.wowIm[1] = wi1 * n1w;
    this.flutRe[0] = fr0 * n0f;
    this.flutIm[0] = fi0 * n0f;
    this.flutRe[1] = fr1 * n1f;
    this.flutIm[1] = fi1 * n1f;

    // Everything written was silent for a whole trip through the lines: nothing is left.
    if (blockMax < QUIET) {
      this.quietRun += frames;
      if (this.quietRun >= this.size) {
        this.idle = true;
        this.clearLines();
      }
    } else {
      this.quietRun = 0;
    }
  }

  readMeters(out: Float32Array, offset: number): void {
    out[offset] = this.meterFb;
    out[offset + 1] = this.meterMix;
  }

  private clearLines(): void {
    this.bufL.fill(0);
    this.bufR.fill(0);
    this.lpL = 0;
    this.lpR = 0;
    this.hpL = 0;
    this.hpR = 0;
  }

  reset(): void {
    this.clearLines();
    this.write = 0;
    this.started = false;
    this.quietRun = 0;
    this.idle = true;
    this.feedbackNow = this.feedback;
    this.mixNow = this.mix;
    this.klNow = this.lp >= DELAY_LP_OPEN_HZ ? 1 : 1 - Math.exp((-2 * Math.PI * this.lp) / this.sampleRate);
    this.khNow = this.hp <= DELAY_HP_OPEN_HZ ? 0 : 1 - Math.exp((-2 * Math.PI * this.hp) / this.sampleRate);
    this.tapeNow = this.tape;
    this.dryNow = Math.cos(this.mix * Math.PI * 0.5);
    this.wetNow = Math.sin(this.mix * Math.PI * 0.5);
    this.crossNow = this.cross;
  }
}
