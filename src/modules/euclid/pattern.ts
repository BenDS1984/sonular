/**
 * Euclidean rhythms: spread `events` hits as evenly as possible over `steps` steps.
 * The Euclid module's tracks and its ring display both use this, so what is drawn is what plays.
 */
export const EUCLID_TRACKS = 4;
export const EUCLID_MAX_STEPS = 32;

/** Parameter id of one track's value (track 1-based): "steps1", "events2", "rotation3", "note4", "chance1", "mute2". */
export type EuclidParam = 'steps' | 'events' | 'rotation' | 'note' | 'chance' | 'mute';
export function euclidParam(kind: EuclidParam, track: number): string {
  return `${kind}${track}`;
}

/** Which track and kind a parameter id belongs to (track 0-based), or null for other ids. */
export function parseEuclidParam(id: string): { kind: EuclidParam; track: number } | null {
  const m = /^(steps|events|rotation|note|chance|mute)(\d+)$/.exec(id);
  if (!m) return null;
  const track = Number(m[2]) - 1;
  return track >= 0 && track < EUCLID_TRACKS ? { kind: m[1] as EuclidParam, track } : null;
}

/**
 * Fill `out[0..steps)` with 1 on the steps that hit. The hits come first at step 1 (3 in 8 gives
 * x..x..x.), and `rotation` moves the whole pattern that many steps later.
 */
export function euclidPattern(steps: number, events: number, rotation: number, out: Uint8Array): void {
  const n = Math.min(EUCLID_MAX_STEPS, Math.max(1, Math.round(steps)));
  const e = Math.min(n, Math.max(0, Math.round(events)));
  const r = ((Math.round(rotation) % n) + n) % n;
  for (let i = 0; i < n; i++) {
    const k = (i - r + n) % n;
    out[i] = (k * e) % n < e ? 1 : 0;
  }
}
