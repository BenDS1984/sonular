/**
 * Undo/redo for the whole project: one history across all patches.
 *
 * Every change to modules, cables, parameters, the tempo, the project or a patch's name, colour,
 * the list of patches, the timeline (blocks, automation, loop, song end) or the audio tracks (not their height) becomes an undo step, but changes that belong
 * together are merged: while a mouse button is held (dragging a module or turning a knob) nothing
 * is recorded until release, and other bursts (scroll wheel, arrow keys) are merged when they
 * come within a short pause of each other. Panning and zooming a view and switching between
 * patches are not undoable.
 */
import { untrack } from 'svelte';
import { canvasState, clearCanvasState, patch, project, setLimiter } from './patch.svelte';
import { UndoStack } from './UndoStack';
import { emptyTimeline } from './timeline';
import type { AudioTrack, Patch, Timeline } from './types';

const MERGE_MS = 350;

type PatchContent = Omit<Patch, 'view'>;

interface Content {
  name: string;
  tempo: number;
  limiter?: boolean;
  masterLevel: number;
  timeline?: Timeline;
  audioTracks?: AudioTrack[];
  patches: PatchContent[];
}

/** An audio track without its height on the timeline: like the views, that is not part of the history. */
const withoutHeight = (t: AudioTrack): AudioTrack => {
  const { height, ...rest } = t;
  void height;
  return rest;
};

/** The latest height of every audio track by id (also of removed ones, so Undo brings back a track as tall as it was). */
const heights = new Map<string, number | undefined>();

const snapshot = (): string => {
  for (const t of project.audioTracks) heights.set(t.id, t.height);
  return JSON.stringify({
    name: project.name,
    tempo: project.tempo,
    limiter: project.limiter,
    masterLevel: project.masterLevel,
    timeline: project.timeline,
    audioTracks: project.audioTracks.map(withoutHeight),
    patches: project.patches.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      modules: p.modules,
      cables: p.cables,
      groups: p.groups,
      clips: p.clips,
      lanes: p.lanes,
      free: p.free,
    })),
  });
};

export const historyState = $state({ canUndo: false, canRedo: false });

let stack: UndoStack | null = null;
let pending: string | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
/**
 * A mouse button is down (dragging a module, turning a knob). Reactive, so what looks through the whole
 * project on every change (the snapshot below, the autosave) can wait for the release.
 */
export const pointer = $state({ down: false });

function updateFlags() {
  historyState.canUndo = !!stack?.canUndo || pending !== null;
  historyState.canRedo = !!stack?.canRedo && pending === null;
}

function flush() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (pending !== null && stack) stack.push(pending);
  pending = null;
  updateFlags();
}

function schedule() {
  if (timer) clearTimeout(timer);
  timer = pointer.down ? null : setTimeout(flush, MERGE_MS);
  updateFlags();
}

function restore(state: string) {
  const content = JSON.parse(state) as Content;
  project.name = content.name;
  project.tempo = content.tempo;
  setLimiter(content.limiter !== false);
  project.masterLevel = content.masterLevel ?? 1;
  project.timeline = content.timeline ?? emptyTimeline();
  // Heights are not in the history: every track keeps the height it last had.
  project.audioTracks = (content.audioTracks ?? []).map((t) => {
    const height = heights.get(t.id);
    return height === undefined ? t : { ...t, height };
  });
  // Views are not part of the history: patches that still exist keep where they were scrolled to.
  const views = new Map(project.patches.map((p) => [p.id, p.view]));
  project.patches = content.patches.map((p) => ({ ...p, view: views.get(p.id) ?? { x: 0, y: 0, zoom: 1 } }));
  if (!project.patches.some((p) => p.id === project.activePatch)) {
    clearCanvasState();
    project.activePatch = project.patches[0]!.id;
  }
  const sel = canvasState.selection;
  if (sel?.kind === 'module' && !patch.modules.some((m) => m.id === sel.id)) canvasState.selection = null;
  if (sel?.kind === 'cable' && !patch.cables.some((c) => c.id === sel.id)) canvasState.selection = null;
  if (sel?.kind === 'modules') {
    const left = sel.ids.filter((id) => patch.modules.some((m) => m.id === id));
    if (left.length !== sel.ids.length) canvasState.selection = left.length === 0 ? null : left.length === 1 ? { kind: 'module', id: left[0]! } : { kind: 'modules', ids: left };
  }
  updateFlags();
}

export function undo() {
  flush();
  const state = stack?.undo();
  if (state != null) restore(state);
}

export function redo() {
  flush();
  const state = stack?.redo();
  if (state != null) restore(state);
}

/** Forget all history (e.g. after opening a file is not wanted as an undo step). */
export function resetHistory() {
  heights.clear();
  if (timer) clearTimeout(timer);
  timer = null;
  pending = null;
  stack?.reset(untrack(snapshot));
  updateFlags();
}

export function startHistory(): () => void {
  stack = new UndoStack(untrack(snapshot));

  const onDown = () => (pointer.down = true);
  const onUp = () => {
    pointer.down = false;
    if (pending !== null) schedule();
  };
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onUp, true);

  const stopEffects = $effect.root(() => {
    $effect(() => {
      // While the pointer is down (dragging) nothing is read: looking through the whole project on every
      // movement made dragging slow. The release makes this run once, with the final state.
      if (pointer.down) return;
      const state = snapshot(); // deep dependency on everything except the views
      untrack(() => {
        // Equal to the recorded state: nothing new (e.g. right after an undo restored it).
        if (state === stack?.currentSnapshot) {
          if (timer) clearTimeout(timer);
          timer = null;
          pending = null;
          updateFlags();
          return;
        }
        pending = state;
        schedule();
      });
    });
  });

  return () => {
    stopEffects();
    window.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onUp, true);
  };
}
