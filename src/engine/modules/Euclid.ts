import type { DspModule, EngineClip } from '../core/types';
import type { Transport } from '../core/Transport';
import { EUCLID_MAX_STEPS, EUCLID_TRACKS, euclidPattern, parseEuclidParam } from '../../modules/euclid/pattern';

/** A clock input counts as high above this level and as low again below the lower one. */
const HIGH = 0.6;
const LOW = 0.4;
/** Same tiny offset as the Clock, so a block and a pulse due on the same sample line up. */
const EPS = 1e-9;

/**
 * Euclid: four Euclidean rhythms, advanced together by one clock.
 *
 * Input 0: clock. Every rising edge moves each track one step on (the first edge plays step 1).
 * Outputs, per track t = 1..4: output 2(t−1) is the pitch (the track's note, constant, 1 per octave,
 * 0 = C4) and output 2(t−1)+1 is the gate: it follows the clock pulse on steps that hit, unless
 * its chance did not come up.
 *
 * Parameters per track: "steps<t>" (1..32), "events<t>" (0..steps), "rotation<t>" (0..31),
 * "note<t>" (semitones around C4), "chance<t>" (0..1).
 * "run" (0/1, default 1) is the start/stop switch: stopped, clock pulses are ignored, the gates stay low and
 * the tracks rewind, so the next start plays step 1.
 * Timeline blocks (`setClips`): when the module has blocks it plays only inside them, starting at step 1
 * each time a block begins (also when the loop jumps back into one). Outside blocks the gates stay low.
 * Without blocks (a Free patch) it just runs.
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
  /** The hits of each track: track t, step s at t * 32 + s. */
  private readonly hits = new Uint8Array(EUCLID_TRACKS * EUCLID_MAX_STEPS);
  /** Current step per track, −1 before the first clock edge. */
  private readonly step = new Int16Array(EUCLID_TRACKS).fill(-1);
  /** Whether the current step passed its chance draw. */
  private readonly plays = new Uint8Array(EUCLID_TRACKS).fill(1);
  private clockHigh = false;
  private rng = ((Math.random() * 0xffffffff) >>> 0) || 1;
  private running = true;
  private readonly transport: Transport | null;
  /** Timeline blocks, sorted by start. Empty: no timeline, just run. */
  private blocks: { start: number; end: number }[] = [];
  /** Index of the block being played, −1 outside blocks. */
  private current = -1;
  private lastBeat = -Infinity;
  /** Outside blocks: where the next block starts (−Infinity: look on the next sample). */
  private next = -Infinity;
  private readonly scratch = new Uint8Array(EUCLID_MAX_STEPS);

  constructor(tracks: number = EUCLID_TRACKS, transport?: Transport) {
    this.tracks = tracks;
    this.transport = transport ?? null;
    this.numOutputs = tracks * 2;
    this.meterNames = Array.from({ length: tracks }, (_, t) => `step${t + 1}`);
    for (let t = 0; t < EUCLID_TRACKS; t++) this.rebuild(t);
  }

  setParam(name: string, value: number): void {
    if (name === 'run') {
      const r = value >= 0.5;
      // Stopping rewinds: the next start plays step 1 on the first clock pulse.
      if (!r) this.step.fill(-1);
      this.running = r;
      return;
    }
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
    }
  }

  /** Replace the timeline blocks (called from the message handler, not the audio loop). */
  setClips(clips: readonly EngineClip[]): void {
    const blocks = clips
      .filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end) && c.end > c.start)
      .map((c) => ({ start: c.start, end: c.end }))
      .sort((a, b) => a.start - b.start);
    // Keep playing the same block when it is still there (an edit while playing).
    const old = this.blocks[this.current];
    this.blocks = blocks;
    this.current = old ? blocks.findIndex((b) => b.start === old.start && b.end === old.end) : -1;
    this.next = -Infinity;
  }

  private blockAt(beat: number): number {
    for (let k = 0; k < this.blocks.length; k++) {
      const b = this.blocks[k]!;
      if (beat < b.start) return -1;
      if (beat < b.end) return k;
    }
    return -1;
  }

  private nextStart(beat: number): number {
    for (let k = 0; k < this.blocks.length; k++) if (this.blocks[k]!.start > beat) return this.blocks[k]!.start;
    return Infinity;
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
    const running = this.running;
    const transport = this.transport;
    const useBlocks = this.blocks.length > 0 && transport !== null;
    const startBeat = transport ? transport.beat + EPS : 0;
    const perSample = transport ? transport.beatsPerSample : 0;
    const wrapAt = transport ? transport.wrapAt : Infinity;
    const loopLength = transport ? transport.loopLength : 0;
    let current = this.current;
    let lastBeat = this.lastBeat;
    let next = this.next;
    const step = this.step;
    const plays = this.plays;
    for (let i = 0; i < frames; i++) {
      let inBlock = true;
      if (useBlocks) {
        let beat = startBeat + i * perSample;
        if (beat >= wrapAt) beat -= loopLength;
        // Entered another block, left one, or jumped back (loop, playhead): look again.
        if (beat < lastBeat || (current >= 0 ? beat >= this.blocks[current]!.end : beat >= next)) {
          const found = this.blockAt(beat);
          if (found !== current || beat < lastBeat) step.fill(-1); // a block (re)starts at step 1
          current = found;
          next = found >= 0 ? Infinity : this.nextStart(beat);
        }
        lastBeat = beat;
        inBlock = current >= 0;
      }
      const c = clock[i]!;
      if (!high && c > HIGH) {
        high = true;
        if (running && inBlock) for (let t = 0; t < tracks; t++) {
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
        outputs[t * 2 + 1]![i] = running && inBlock && high && s >= 0 && plays[t]! && this.hits[t * EUCLID_MAX_STEPS + s]! ? 1 : 0;
      }
    }
    this.clockHigh = high;
    this.current = current;
    this.lastBeat = lastBeat;
    this.next = next;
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
    // With blocks, outside them nothing plays: no step.
    const idle = this.blocks.length > 0 && this.transport !== null && this.current < 0;
    for (let t = 0; t < this.tracks; t++) out[offset + t] = idle ? 0 : this.step[t]! + 1;
  }

  reset(): void {
    this.step.fill(-1);
    this.plays.fill(1);
    this.clockHigh = false;
    this.current = -1;
    this.lastBeat = -Infinity;
    this.next = -Infinity;
  }
}
