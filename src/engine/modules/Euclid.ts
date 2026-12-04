import type { DspModule } from '../core/types';
import { EUCLID_MAX_STEPS, EUCLID_TRACKS, euclidPattern, parseEuclidParam } from '../../modules/euclid/pattern';

/** A clock input counts as high above this level and as low again below the lower one. */
const HIGH = 0.6;
const LOW = 0.4;

/**
 * Euclid: four Euclidean rhythms, advanced together by one clock.
 *
 * Input 0: clock. Every rising edge moves each track one step on (the first edge plays step 1).
 * Outputs, per track t = 1..4: output 2(t−1) is the pitch (the track's note, constant, 1 per octave,
 * 0 = C4) and output 2(t−1)+1 is the gate: it follows the clock pulse on steps that hit, unless the
 * track is muted or its chance did not come up.
 *
 * Parameters per track: "steps<t>" (1..32), "events<t>" (0..steps), "rotation<t>" (0..31),
 * "note<t>" (semitones around C4), "chance<t>" (0..1), "mute<t>" (0/1).
 * Meters: "step1".."step4", the step each track is on, 1-based (0 before the first clock edge).
 */
export class Euclid implements DspModule {
  readonly numInputs = 1;
  /** How many tracks run (4 for the Euclid, 1 for the Euclid Mini); they use the first tracks' parameters. */
  private readonly tracks: number;
  readonly numOutputs: number;
  /** Holds its pitch indefinitely, so it never sleeps. */
  readonly tailSeconds = Infinity;
  /** Keeps running even with nothing patched out, so its rings show where the tracks are. */
  readonly isObserver = true;
  readonly meterNames: string[];

  private readonly steps = new Uint8Array(EUCLID_TRACKS).fill(16);
  private readonly events = new Uint8Array(EUCLID_TRACKS);
  private readonly rotation = new Uint8Array(EUCLID_TRACKS);
  private readonly pitch = new Float32Array(EUCLID_TRACKS);
  private readonly chance = new Float32Array(EUCLID_TRACKS).fill(1);
  private readonly mute = new Uint8Array(EUCLID_TRACKS);
  /** The hits of each track: track t, step s at t * 32 + s. */
  private readonly hits = new Uint8Array(EUCLID_TRACKS * EUCLID_MAX_STEPS);
  /** Current step per track, −1 before the first clock edge. */
  private readonly step = new Int16Array(EUCLID_TRACKS).fill(-1);
  /** Whether the current step passed its chance draw. */
  private readonly plays = new Uint8Array(EUCLID_TRACKS).fill(1);
  private clockHigh = false;
  private rng = ((Math.random() * 0xffffffff) >>> 0) || 1;
  private readonly scratch = new Uint8Array(EUCLID_MAX_STEPS);

  constructor(tracks: number = EUCLID_TRACKS) {
    this.tracks = tracks;
    this.numOutputs = tracks * 2;
    this.meterNames = Array.from({ length: tracks }, (_, t) => `step${t + 1}`);
    for (let t = 0; t < EUCLID_TRACKS; t++) this.rebuild(t);
  }

  setParam(name: string, value: number): void {
    const p = parseEuclidParam(name);
    if (!p) return;
    const t = p.track;
    switch (p.kind) {
      case 'steps':
        this.steps[t] = Math.min(EUCLID_MAX_STEPS, Math.max(1, Math.round(value)));
        this.rebuild(t);
        break;
      case 'events':
        this.events[t] = Math.min(EUCLID_MAX_STEPS, Math.max(0, Math.round(value)));
        this.rebuild(t);
        break;
      case 'rotation':
        this.rotation[t] = Math.min(EUCLID_MAX_STEPS - 1, Math.max(0, Math.round(value)));
        this.rebuild(t);
        break;
      case 'note':
        this.pitch[t] = Math.round(value) / 12;
        break;
      case 'chance':
        this.chance[t] = Math.min(1, Math.max(0, value));
        break;
      case 'mute':
        this.mute[t] = value >= 0.5 ? 1 : 0;
        break;
    }
  }

  /** Work out a track's hits again (only when one of its pattern knobs moves). */
  private rebuild(t: number): void {
    euclidPattern(this.steps[t]!, this.events[t]!, this.rotation[t]!, this.scratch);
    this.hits.set(this.scratch, t * EUCLID_MAX_STEPS);
    // A track shortened while playing may leave its step beyond the end: wrap it at once.
    if (this.step[t]! >= this.steps[t]!) this.step[t] = 0;
  }

  process(inputs: readonly Float32Array[], _silent: readonly boolean[], outputs: readonly Float32Array[], frames: number): void {
    const clock = inputs[0]!;
    const tracks = this.tracks;
    let high = this.clockHigh;
    const step = this.step;
    const plays = this.plays;
    for (let i = 0; i < frames; i++) {
      const c = clock[i]!;
      if (!high && c > HIGH) {
        high = true;
        for (let t = 0; t < tracks; t++) {
          const s = (step[t]! + 1) % this.steps[t]!;
          step[t] = s;
          // Chance: 100 % always plays and 0 % never does, without drawing a number.
          const ch = this.chance[t]!;
          plays[t] = ch >= 1 || (ch > 0 && this.random() < ch) ? 1 : 0;
        }
      } else if (high && c < LOW) {
        high = false;
      }
      for (let t = 0; t < tracks; t++) {
        const s = step[t]!;
        outputs[t * 2]![i] = this.pitch[t]!;
        outputs[t * 2 + 1]![i] = high && s >= 0 && plays[t]! && !this.mute[t]! && this.hits[t * EUCLID_MAX_STEPS + s]! ? 1 : 0;
      }
    }
    this.clockHigh = high;
  }

  /** A random number in 0..1 (xorshift32). */
  private random(): number {
    let x = this.rng;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rng = x >>> 0;
    return this.rng / 4294967296;
  }

  readMeters(out: Float32Array, offset: number): void {
    for (let t = 0; t < this.tracks; t++) out[offset + t] = this.step[t]! + 1;
  }

  reset(): void {
    this.step.fill(-1);
    this.plays.fill(1);
    this.clockHigh = false;
  }
}
