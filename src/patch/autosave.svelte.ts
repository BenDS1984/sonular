/**
 * Keeps a copy of the open project in browser storage and restores it on start-up, so closing or
 * reloading Sonular never loses work.
 */
import { getDefinition } from '../modules/registry';
import { browserStore, type KeyValueStore } from '../platform/storage';
import { parseProjectFile, serializeProject } from './fileFormat';
import { pointer } from './history.svelte';
import { raiseGroups, replaceProject, project } from './patch.svelte';

const KEY = 'sonular.autosave';
const SAVE_DELAY_MS = 400;

/** Restore the autosaved project, if any. Returns true when something was restored. */
export function restoreAutosave(store: KeyValueStore = browserStore): boolean {
  const text = store.get(KEY);
  if (!text) return false;
  try {
    replaceProject(parseProjectFile(text, getDefinition).project);
    raiseGroups();
    return true;
  } catch {
    // A broken copy must never block start-up.
    return false;
  }
}

/** Save shortly after every change (including panning and zooming). */
export function startAutosave(store: KeyValueStore = browserStore): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const save = () => {
    timer = null;
    store.set(KEY, serializeProject(project));
  };
  // Write a pending change immediately when the page is hidden or closed.
  const flushNow = () => {
    if (!timer) return;
    clearTimeout(timer);
    save();
  };
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') flushNow();
  };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', flushNow);

  const stop = $effect.root(() => {
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(save, SAVE_DELAY_MS);
    };
    $effect(() => {
      // Dragging does not save on every movement: the release runs this once more.
      if (pointer.down) return;
      // Deep dependency on everything in the project except the canvas views: panning and zooming
      // change a view on every step and must not walk through the whole patch each time.
      JSON.stringify(project, function (key, value) {
        return key === 'view' && 'modules' in this ? undefined : value;
      });
      schedule();
    });
    $effect(() => {
      if (pointer.down) return;
      for (const p of project.patches) void [p.view.x, p.view.y, p.view.zoom]; // the views alone: cheap
      schedule();
    });
  });

  return () => {
    stop();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', flushNow);
  };
}
