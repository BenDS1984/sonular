/**
 * Wavetables: a table is a row of single-cycle waves ("frames") that a Wavetable Oscillator glides
 * through. Plain TypeScript without browser APIs, so the worklet, the main thread (the panel's
 * screen) and the Node tests all use the same code.
 *
 * Every frame is stored several times, each copy with fewer harmonics ("levels"), so a high note
 * can read a copy without harmonics above the Nyquist frequency (no aliasing). Level l keeps
 * harmonics up to `cutoff(l)` (512 down, three copies per octave, then every whole number from 24 to 1), and is long enough (32 or 16 samples per cycle of its
 * highest harmonic) for cubic interpolation to be accurate.
 */

/** Samples per frame in the source files (the usual wavetable size). */
export const FRAME_SIZE = 2048;
/** Band-limited copies per octave of cutoff while the cutoff is large: a note never loses more than 2^(1/3) of its bandwidth. */
const LEVELS_PER_OCTAVE = 3;
/** Below this many harmonics every whole number has its own copy, so a note keeps every harmonic that fits under Nyquist. */
const EXACT_BELOW = 24;

/** Highest harmonic kept at each mip level, from the fullest copy (512 harmonics) down to 1. */
const CUTOFFS: readonly number[] = (() => {
  const list: number[] = [];
  for (let l = 0; ; l++) {
    const c = Math.floor(512 * Math.pow(2, -l / LEVELS_PER_OCTAVE));
    if (c <= EXACT_BELOW) break;
    list.push(c);
  }
  for (let c = EXACT_BELOW; c >= 1; c--) list.push(c);
  return list;
})();

/** Number of band-limited copies of every frame. */
export const MIP_LEVELS = CUTOFFS.length;

/** Highest harmonic kept at a mip level. */
export function levelCutoff(level: number): number {
  return CUTOFFS[Math.min(MIP_LEVELS - 1, Math.max(0, level))]!;
}

/**
 * Length of one frame at a mip level: a power of two of at least 32 samples per cycle of the top
 * harmonic (16 for the fuller levels, where the top harmonics are quiet),
 * so that cubic interpolation stays more than 70 dB below the signal; capped at 4096.
 */
export function levelLength(level: number): number {
  let len = 16;
  const c = levelCutoff(level);
  const perCycle = c <= 16 ? 32 : 16;
  while (len < perCycle * c) len *= 2;
  return Math.min(4096, len);
}

export interface WavetableLevel {
  /** Samples per frame (a power of two). */
  length: number;
  /** All frames one after another: frame f starts at f * length. */
  data: Float32Array;
}

export interface Wavetable {
  /** Fixed number from the file name (`01-basic.wav` is id 1): what patches store. Never reused. */
  id: number;
  /** Name shown to the user. */
  name: string;
  frames: number;
  /** The mip levels, level 0 the fullest. */
  levels: WavetableLevel[];
}

// --- reading wav files -----------------------------------------------------------------------

/** The samples of a mono wav file (8/16/24/32-bit PCM or 32-bit float); extra channels are ignored. */
export function decodeWavetableFile(bytes: Uint8Array): Float32Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(bytes[o]!, bytes[o + 1]!, bytes[o + 2]!, bytes[o + 3]!);
  if (bytes.byteLength < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a wav file');
  let format = 0;
  let channels = 1;
  let bits = 16;
  let dataAt = -1;
  let dataLen = 0;
  for (let o = 12; o + 8 <= bytes.byteLength; ) {
    const size = view.getUint32(o + 4, true);
    if (tag(o) === 'fmt ') {
      format = view.getUint16(o + 8, true);
      channels = view.getUint16(o + 10, true);
      bits = view.getUint16(o + 22, true);
      if (format === 0xfffe) format = view.getUint16(o + 32, true);
    } else if (tag(o) === 'data') {
      dataAt = o + 8;
      dataLen = Math.min(size, bytes.byteLength - dataAt);
      break;
    }
    o += 8 + size + (size & 1);
  }
  if (dataAt < 0) throw new Error('Wav file without audio');
  const bytesPer = bits / 8;
  const n = Math.floor(dataLen / (bytesPer * channels));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = dataAt + i * bytesPer * channels;
    if (format === 3 && bits === 32) out[i] = view.getFloat32(o, true);
    else if (bits === 16) out[i] = view.getInt16(o, true) / 32768;
    else if (bits === 24) out[i] = ((view.getUint8(o) | (view.getUint8(o + 1) << 8) | (view.getInt8(o + 2) << 16)) | 0) / 8388608;
    else if (bits === 32) out[i] = view.getInt32(o, true) / 2147483648;
    else if (bits === 8) out[i] = (view.getUint8(o) - 128) / 128;
    else throw new Error(`Unsupported wav format (${bits}-bit)`);
  }
  return out;
}

/** `01-basic.wav` → { id: 1, name: 'Basic' }; `12-pulse-width.wav` → { id: 12, name: 'Pulse width' }. Null when it does not fit. */
export function parseTableFileName(file: string): { id: number; name: string } | null {
  const base = file.slice(file.lastIndexOf('/') + 1).replace(/\.wav$/i, '');
  const m = /^(\d{1,3})-(.+)$/.exec(base);
  if (!m) return null;
  const words = m[2]!.replace(/[-_]+/g, ' ').trim();
  return { id: Number(m[1]), name: words.charAt(0).toUpperCase() + words.slice(1) };
}

// --- building a table ------------------------------------------------------------------------

/** In-place radix-2 FFT of a power-of-two length; `inverse` gives the unscaled inverse. */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b]! * cr - im[b]! * ci;
        const ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

/**
 * Build a table from the raw samples of a file: consecutive frames of FRAME_SIZE samples. A trailing
 * part shorter than a frame is ignored. The DC offset of every frame is removed.
 */
export function buildWavetable(id: number, name: string, samples: Float32Array): Wavetable {
  const frames = Math.floor(samples.length / FRAME_SIZE);
  if (frames < 1) throw new Error(`Wavetable "${name}" has no complete frame`);
  const levels: WavetableLevel[] = [];
  for (let l = 0; l < MIP_LEVELS; l++) {
    const length = levelLength(l);
    levels.push({ length, data: new Float32Array(frames * length) });
  }
  const re = new Float64Array(FRAME_SIZE);
  const im = new Float64Array(FRAME_SIZE);
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < FRAME_SIZE; i++) {
      re[i] = samples[f * FRAME_SIZE + i]!;
      im[i] = 0;
    }
    fft(re, im);
    for (let l = 0; l < MIP_LEVELS; l++) {
      const { length, data } = levels[l]!;
      const cutoff = levelCutoff(l);
      const yr = new Float64Array(length);
      const yi = new Float64Array(length);
      // Harmonics 1..cutoff, with a soft edge over the top tenth so the cut does not ring.
      const edge = Math.max(1, Math.floor(cutoff * 0.9));
      const scale = length / FRAME_SIZE;
      for (let k = 1; k <= cutoff && k < FRAME_SIZE / 2; k++) {
        const w = k <= edge ? 1 : Math.pow(Math.cos((Math.PI / 2) * ((k - edge) / (cutoff - edge + 1))), 2);
        yr[k] = re[k]! * w * scale;
        yi[k] = im[k]! * w * scale;
        yr[length - k] = yr[k]!;
        yi[length - k] = -yi[k]!;
      }
      fft(yr, yi, true);
      for (let i = 0; i < length; i++) data[f * length + i] = yr[i]! / length;
    }
  }
  return { id, name, frames, levels };
}

/** The mip level a note of `dt` (phase step per sample, frequency / sample rate) must read. */
export function mipLevelFor(dt: number): number {
  // The level's top harmonic must stay at or below Nyquist: cutoff(l) <= 0.5 / dt.
  const h = 0.5 / dt;
  for (let l = 0; l < MIP_LEVELS; l++) if (CUTOFFS[l]! <= h) return l;
  return MIP_LEVELS - 1;
}

// --- the bank --------------------------------------------------------------------------------

/**
 * The tables available in this realm (worklet, main thread or a test). The main thread fills it
 * from the wav files and sends the same tables to the worklet, whose bank the oscillators read.
 */
const tables = new Map<number, Wavetable>();

export const wavetableBank = {
  set(table: Wavetable): void {
    tables.set(table.id, table);
  },
  get(id: number): Wavetable | undefined {
    return tables.get(id);
  },
  /** All tables in id order, which is the order of the list in the panel. */
  list(): Wavetable[] {
    return [...tables.values()].sort((a, b) => a.id - b.id);
  },
  delete(id: number): void {
    tables.delete(id);
  },
  clear(): void {
    tables.clear();
  },
};
