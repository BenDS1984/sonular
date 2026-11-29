import { BLOCK_SIZE, MOD_METER_OFFSET, type DspModule } from '../core/types';
import { mipLevelFor, wavetableBank, type Wavetable } from '../core/wavetable';

const C4 = 261.6255653;
const MAX_UNISON = 7;
/** Settings glide towards their new value over about this long, so turning a knob never clicks. */
const GLIDE_SECONDS = 0.02;
/** Switching table: the sound ducks out and back in over about this long (each way). */
const DUCK_SECONDS = 0.006;
/** The base frequency stays below a quarter of the sample rate, as in the Oscillator. */
const MAX_DT = 0.25;
/** Changing to another band-limited copy of the table fades over about this long. */
const LEVEL_FADE_SECONDS = 0.008;

/**
 * Wavetable oscillator: glides through a table of single-cycle waves (Position), with up to 7
 * unison voices spread in pitch (Detune) and across the stereo field (Spread).
 *
 * Inputs:  0 pitch (octaves from C4), 1 tune (±1 = ±24 semitones), 2 position (added to the knob).
 * Outputs: 0 left, 1 right.
 * Parameters: table (the table's id), position 0..1, tune (semitones), fine (cents), unison 1..7,
 *             detune (cents between the middle and the outer voices), spread 0..1, level 0..1,
 *             view (2D or 3D screen: only used by the panel).
 * Meters: "position" (where in the table it plays now, 0..1: the knob plus the input).
 *
 * Every note reads a band-limited copy of the table (see core/wavetable.ts), so it does not alias.
 * Faster notes read shorter copies; cubic interpolation reads each frame, and the two frames
 * around the position are mixed.
 */
export class WavetableOsc implements DspModule {
  readonly numInputs = 3;
  readonly numOutputs = 2;
  readonly tailSeconds = Infinity;
  /** "position" is the wave being read (for the screen); "mod.*" are the knobs as heard plus MOD_METER_OFFSET (0 = input not patched). */
  readonly meterNames = ['position', 'mod.position', 'mod.tune'] as const;

  private readonly sr: number;
  private readonly glide: number;
  private readonly duckStep: number;

  // Settings as set (targets) and as they are now (gliding).
  private tableId = 1;
  private posT = 0;
  private tuneT = 0;
  private fineT = 0;
  private uniT = 1;
  private detT = 20;
  private sprT = 0;
  private levT = 0.7;
  private pos = 0;
  private semis = 0;
  private uni = 1;
  private det = 20;
  private spr = 0;
  private lev = 0.7;
  private snap = true;

  /** The table playing now, and the one the sound is ducking towards. */
  private table: Wavetable | undefined;
  private tableCur = -1;
  private duck = 1;

  // Per voice.
  private readonly phase = new Float64Array(MAX_UNISON);
  private readonly vGain = new Float64Array(MAX_UNISON);
  private readonly vRatio = new Float64Array(MAX_UNISON);
  private readonly vPanL = new Float64Array(MAX_UNISON);
  private readonly vPanR = new Float64Array(MAX_UNISON);

  /**
   * The band-limited copy being read, and the one a change of note just left: switching copies
   * instantly would jump the wave (a click), so the old copy fades out over a few milliseconds.
   */
  private levelCur = -1;
  private fadeFrom = 0;
  private fadeW = 0;
  private readonly fadeStep: number;

  private lastExp = NaN;
  private lastMul = 1;
  private meterPos = 0;
  private meterModPos = 0;
  /** The Tune knob plus the tune input, in semitones (the input's ±1 is ±2 octaves). */
  private meterModTune = 0;

  constructor(sampleRate: number) {
    this.sr = sampleRate;
    this.glide = Math.exp(-(BLOCK_SIZE / sampleRate) / GLIDE_SECONDS);
    this.duckStep = 1 / (DUCK_SECONDS * sampleRate);
    this.fadeStep = 1 / (LEVEL_FADE_SECONDS * sampleRate);
    this.resetPhases();
  }

  setParam(name: string, value: number): void {
    switch (name) {
      case 'table':
        this.tableId = Math.round(value);
        break;
      case 'position':
        this.posT = Math.min(1, Math.max(0, value));
        break;
      case 'tune':
        this.tuneT = value;
        break;
      case 'fine':
        this.fineT = value;
        break;
      case 'unison':
        this.uniT = Math.min(MAX_UNISON, Math.max(1, Math.round(value)));
        break;
      case 'detune':
        this.detT = Math.max(0, value);
        break;
      case 'spread':
        this.sprT = Math.min(1, Math.max(0, value));
        break;
      case 'level':
        this.levT = Math.min(1, Math.max(0, value));
        break;
    }
  }

  private resetPhases(): void {
    // Different, fixed start phases: the voices do not add up into one click at the start.
    for (let v = 0; v < MAX_UNISON; v++) this.phase[v] = (v * 0.6180339887) % 1;
  }

  process(inputs: readonly Float32Array[], silent: readonly boolean[], outputs: readonly Float32Array[], frames: number): void {
    const outL = outputs[0]!;
    const outR = outputs[1]!;
    const pitchIn = inputs[0]!;
    const tuneIn = inputs[1]!;
    const posIn = inputs[2]!;
    const pitchSilent = silent[0]!;
    const tuneSilent = silent[1]!;
    const posSilent = silent[2]!;

    // The table to play: the chosen one, or the first available when that one does not exist.
    const wanted = wavetableBank.get(this.tableId) ?? wavetableBank.list()[0];
    // The first table is taken at once; a later change waits until the sound has ducked to silence.
    let tableChanged = false;
    if (wanted && (this.tableCur === -1 || (this.duck === 0 && wanted.id !== this.tableCur))) {
      this.table = wanted;
      this.tableCur = wanted.id;
      tableChanged = true;
    }
    if (!this.table) {
      outL.fill(0, 0, frames);
      outR.fill(0, 0, frames);
      return;
    }

    // Settings glide once per block.
    const g = this.glide;
    if (this.snap) {
      this.pos = this.posT;
      this.semis = this.tuneT + this.fineT / 100;
      this.uni = this.uniT;
      this.det = this.detT;
      this.spr = this.sprT;
      this.lev = this.levT;
      for (let v = 0; v < MAX_UNISON; v++) this.vGain[v] = v < this.uniT ? 1 : 0;
      this.snap = false;
    }
    // Level 0 and settled: nothing to render (the phases stand still; the next note starts where this one stopped).
    if (this.levT === 0 && this.lev < 1e-5) {
      this.lev = 0;
      outL.fill(0, 0, frames);
      outR.fill(0, 0, frames);
      return;
    }
    const posPrev = this.pos;
    const levPrev = this.lev;
    this.pos = this.posT + (this.pos - this.posT) * g;
    this.semis = this.tuneT + this.fineT / 100 + (this.semis - (this.tuneT + this.fineT / 100)) * g;
    this.uni = this.uniT + (this.uni - this.uniT) * g;
    this.det = this.detT + (this.det - this.detT) * g;
    this.spr = this.sprT + (this.spr - this.sprT) * g;
    this.lev = this.levT + (this.lev - this.levT) * g;
    const posStep = (this.pos - posPrev) / frames;
    const levStep = (this.lev - levPrev) / frames;

    // Voices: who plays, how loud, how far detuned and where in the stereo picture.
    const target = this.uniT;
    const norm = 1 / Math.sqrt(Math.max(1, this.uni));
    let active = 0;
    for (let v = 0; v < MAX_UNISON; v++) {
      const want = v < target ? 1 : 0;
      this.vGain[v] = want + (this.vGain[v]! - want) * g;
      if (this.vGain[v]! < 1e-4 && !want) this.vGain[v] = 0;
      else active = v + 1;
      const o = target > 1 ? (v - (target - 1) / 2) / ((target - 1) / 2) : 0;
      this.vRatio[v] = this.det === 0 ? 1 : Math.pow(2, (this.det * o) / 1200);
      // Balance, not a pan law: a voice in the middle is at full level on both sides, so one voice
      // sounds as loud as the Oscillator does; towards a side the other side fades out.
      const pan = Math.max(-1, Math.min(1, this.spr * o));
      this.vPanL[v] = pan > 0 ? 1 - pan : 1;
      this.vPanR[v] = pan < 0 ? 1 + pan : 1;
    }

    const table = this.table;
    const nFrames = table.frames;
    const lastFrame = nFrames - 1;
    const mul = Math.pow(2, this.semis / 12) * C4 / this.sr;

    // Base phase step per sample: constant for the block unless pitch or tune are patched.
    const patched = !pitchSilent || !tuneSilent;
    const dt0 = Math.min(MAX_DT, mul);
    if (!patched) this.lastExp = NaN;

    outL.fill(0, 0, frames);
    outR.fill(0, 0, frames);

    // Band-limited copy to read: chosen once per block from the fastest note in it.
    let dtMax = dt0;
    if (patched) {
      const e0 = (pitchSilent ? 0 : pitchIn[0]!) + (tuneSilent ? 0 : 2 * clip1(tuneIn[0]!));
      const e1 = (pitchSilent ? 0 : pitchIn[frames - 1]!) + (tuneSilent ? 0 : 2 * clip1(tuneIn[frames - 1]!));
      dtMax = Math.min(MAX_DT, mul * Math.pow(2, Math.max(e0, e1)));
    }
    const maxRatio = this.maxRatio(active);
    const levelIdx = mipLevelFor(Math.min(0.49, dtMax * maxRatio));
    if (this.levelCur < 0 || tableChanged) {
      this.levelCur = levelIdx;
      this.fadeW = 0;
    } else if (levelIdx !== this.levelCur) {
      this.fadeFrom = this.levelCur;
      this.levelCur = levelIdx;
      this.fadeW = 1;
    }
    const lv = table.levels[this.levelCur]!;
    const fadeW0 = this.fadeW;
    const fadeOn = fadeW0 > 0;
    const old = table.levels[this.fadeFrom]!;
    const oldLen = old.length;
    const oldMask = oldLen - 1;
    const fadeStep = this.fadeStep;
    const len = lv.length;
    const mask = len - 1;
    const data = lv.data;

    let posNow = posPrev;
    let levNow = levPrev;
    let duck = this.duck;
    const duckStep = this.duckStep;
    const switching = wanted !== undefined && wanted.id !== this.tableCur;
    const dts = this.dtBuffer;

    // Phase step per sample for the base note.
    for (let i = 0; i < frames; i++) {
      if (!patched) dts[i] = dt0;
      else {
        const e = (pitchSilent ? 0 : pitchIn[i]!) + (tuneSilent ? 0 : 2 * clip1(tuneIn[i]!));
        if (e !== this.lastExp) {
          this.lastExp = e;
          this.lastMul = Math.min(MAX_DT, mul * Math.pow(2, e));
        }
        dts[i] = this.lastMul;
      }
    }

    // Position per sample: the knob (gliding) plus the input, kept inside the table.
    for (let i = 0; i < frames; i++) {
      posNow += posStep;
      const p = posNow + (posSilent ? 0 : posIn[i]!);
      this.fp[i] = (p < 0 ? 0 : p > 1 ? 1 : p) * lastFrame;
    }
    this.meterPos = this.fp[frames - 1]! / Math.max(1, lastFrame);
    this.meterModPos = posSilent ? 0 : this.meterPos + MOD_METER_OFFSET;
    this.meterModTune = tuneSilent ? 0 : this.tuneT + 24 * clip1(tuneIn[frames - 1]!) + MOD_METER_OFFSET;

    for (let v = 0; v < active; v++) {
      const vg = this.vGain[v]!;
      if (vg === 0) continue;
      const ratio = this.vRatio[v]!;
      const gl = this.vPanL[v]! * vg * norm;
      const gr = this.vPanR[v]! * vg * norm;
      let ph = this.phase[v]!;
      for (let i = 0; i < frames; i++) {
        ph += dts[i]! * ratio;
        ph -= Math.floor(ph);
        const f = this.fp[i]!;
        const f0 = f | 0;
        const fr = f - f0;
        const a = readCubic(data, f0 * len, mask, ph * len);
        let s = a;
        if (fr > 0 && f0 < lastFrame) s = a + (readCubic(data, (f0 + 1) * len, mask, ph * len) - a) * fr;
        if (fadeOn) {
          const w = fadeW0 - (i + 1) * fadeStep;
          if (w > 0) {
            const ao = readCubic(old.data, f0 * oldLen, oldMask, ph * oldLen);
            let so = ao;
            if (fr > 0 && f0 < lastFrame) so = ao + (readCubic(old.data, (f0 + 1) * oldLen, oldMask, ph * oldLen) - ao) * fr;
            s += (so - s) * w;
          }
        }
        outL[i] = outL[i]! + s * gl;
        outR[i] = outR[i]! + s * gr;
      }
      this.phase[v] = ph;
    }

    // Level, and the short duck while the table changes.
    for (let i = 0; i < frames; i++) {
      levNow += levStep;
      if (switching) duck = duck > duckStep ? duck - duckStep : 0;
      else if (duck < 1) duck = Math.min(1, duck + duckStep);
      const d = duck * duck * (3 - 2 * duck);
      const k = levNow * d;
      outL[i] = outL[i]! * k;
      outR[i] = outR[i]! * k;
    }
    this.duck = duck;
    this.fadeW = fadeOn ? Math.max(0, fadeW0 - frames * fadeStep) : 0;
  }

  private readonly dtBuffer = new Float64Array(BLOCK_SIZE);
  private readonly fp = new Float64Array(BLOCK_SIZE);

  private maxRatio(active: number): number {
    let m = 1;
    for (let v = 0; v < active; v++) if (this.vRatio[v]! > m) m = this.vRatio[v]!;
    return m;
  }

  readMeters(out: Float32Array, offset: number): void {
    out[offset] = this.meterPos;
    out[offset + 1] = this.meterModPos;
    out[offset + 2] = this.meterModTune;
  }

  reset(): void {
    this.resetPhases();
    this.snap = true;
    this.duck = 1;
    this.lastExp = NaN;
    this.vGain.fill(0);
    this.tableCur = -1;
    this.table = undefined;
    this.levelCur = -1;
    this.fadeW = 0;
  }
}

function clip1(x: number): number {
  return x < -1 ? -1 : x > 1 ? 1 : x;
}

/** Catmull-Rom interpolation at `pos` (in samples) of the cyclic frame that starts at `base`. */
function readCubic(data: Float32Array, base: number, mask: number, pos: number): number {
  const i = pos | 0;
  const t = pos - i;
  const y0 = data[base + ((i - 1) & mask)]!;
  const y1 = data[base + (i & mask)]!;
  const y2 = data[base + ((i + 1) & mask)]!;
  const y3 = data[base + ((i + 2) & mask)]!;
  return y1 + 0.5 * t * (y2 - y0 + t * (2 * y0 - 5 * y1 + 4 * y2 - y3 + t * (3 * (y1 - y2) + y3 - y0)));
}
