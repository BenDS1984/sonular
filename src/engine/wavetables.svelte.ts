/**
 * The wavetables of the Wavetable Oscillator, read from the wav files in src/wavetables/.
 * Adding a table = putting a file `NN-name.wav` in that folder (see its README): it is picked up
 * here automatically, shown in the module's list and sent to the audio engine.
 */
import { buildWavetable, decodeWavetableFile, parseTableFileName, wavetableBank, type Wavetable } from './core/wavetable';

const urls = import.meta.glob<string>('../wavetables/*.wav', { query: '?url', import: 'default', eager: true });

/** Reactive: `tableState.version` goes up whenever the tables have (re)loaded, so screens redraw. */
export const tableState = $state({ version: 0, ready: false });

let loading: Promise<Wavetable[]> | null = null;

/** Load (once) and build all tables. Safe to call from anywhere, as often as you like. */
export function loadWavetables(): Promise<Wavetable[]> {
  loading ??= (async () => {
    const built: Wavetable[] = [];
    await Promise.all(
      Object.entries(urls).map(async ([path, url]) => {
        const info = parseTableFileName(path);
        if (!info) {
          console.warn(`Wavetable file ignored (name must look like 01-name.wav): ${path}`);
          return;
        }
        try {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`${res.status}`);
          const bytes = new Uint8Array(await res.arrayBuffer());
          // Building a table takes a few tens of milliseconds: give the page a chance to draw in between.
          await new Promise((resolve) => setTimeout(resolve, 0));
          built.push(buildWavetable(info.id, info.name, decodeWavetableFile(bytes)));
        } catch (err) {
          console.warn(`Could not load wavetable ${path}:`, err);
        }
      }),
    );
    built.sort((a, b) => a.id - b.id);
    for (const t of built) wavetableBank.set(t);
    tableState.ready = true;
    tableState.version++;
    return built;
  })();
  return loading;
}

/** All loaded tables in id order (empty until they have loaded). Reactive. */
export function wavetableList(): Wavetable[] {
  void tableState.version;
  return wavetableBank.list();
}
