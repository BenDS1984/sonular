/**
 * New / open / save for projects. Saving downloads a .sonular file; opening reads one chosen by
 * the user (file picker or drag and drop). Both are undoable like any other edit.
 */
import { DEFAULT_TEMPO } from '../engine/core/Transport';
import { CATEGORY_ORDER, getDefinition } from '../modules/registry';
import { dialogs } from '../ui/dialogs.svelte';
import { showToast } from '../ui/toast.svelte';
import { FILE_EXTENSION, ProjectFileError, fileNameFor, parseProjectFile, serializeProject } from './fileFormat';
import * as ops from './operations';
import { prefs } from '../ui/prefs.svelte';
import { embedSamples, importEmbeddedSamples } from '../samples/library.svelte';
import { usedSamples } from './audioTracks';
import { canvasState, DEFAULT_PROJECT_NAME, fitAll, patch, project, raiseGroups, replaceProject } from './patch.svelte';
import type { Project } from './types';

/**
 * Save, asking for a name first while the project is still untitled. The browser doesn't tell us
 * which file name the user picks in its own save dialog, so the name is chosen here instead.
 */
export function requestSave() {
  if (project.name.trim() === '' || project.name === DEFAULT_PROJECT_NAME) dialogs.save = true;
  else void saveProjectFile();
}

/** Give the project a name and save it (used by the "Save project" dialog). */
export function saveAs(name: string) {
  project.name = name.trim() || DEFAULT_PROJECT_NAME;
  void saveProjectFile();
}

export async function saveProjectFile() {
  // The audio of the samples the project uses goes into the file too.
  const hashes = [
    ...new Set([
      ...project.patches.flatMap((p) => p.modules.flatMap((m) => (m.sample ? [m.sample] : []))),
      ...usedSamples(project),
    ]),
  ];
  const { samples, skipped } = hashes.length ? await embedSamples(hashes) : { samples: [], skipped: [] };
  const blob = new Blob([serializeProject(project, new Date(), samples)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileNameFor(project.name);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  showToast(`Saved “${a.download}” to your downloads`);
  if (skipped.length) showToast(`Not saved in the file (missing or too big): ${skipped.join(', ')}`, 'warning');
}

export async function openProjectFile(file: File) {
  try {
    const fallbackName = file.name.replace(/\.[^.]+$/, '') || DEFAULT_PROJECT_NAME;
    const { project: loaded, warnings, samples } = parseProjectFile(await file.text(), getDefinition, fallbackName);
    // The samples the file came with go into the library first, so the modules find them at once.
    await importEmbeddedSamples(samples);
    applyProject(loaded);
    showToast(`Opened “${loaded.name}”`);
    for (const w of warnings) showToast(w, 'warning');
  } catch (err) {
    const message = err instanceof ProjectFileError ? err.message : 'This file could not be opened.';
    showToast(message, 'error');
  }
}

function applyProject(loaded: Project) {
  replaceProject(loaded);
  raiseGroups();
}

/**
 * The starter patch ("Welcome!", from src/presets). Built into the app, so it also works offline.
 * It is read when it is asked for (it carries a sample, which makes it large), the sample goes into
 * the library like with any opened file, and the view zooms to fit once the modules have been drawn.
 */
export async function loadStarterPatch() {
  try {
    const { default: text } = await import('../presets/welcome.sonular?raw');
    const { project: starter, samples } = parseProjectFile(text, getDefinition, 'Welcome!');
    await importEmbeddedSamples(samples);
    if (project.patches.length === 1) {
      applyProject(starter);
    } else {
      // Other patches exist: fill only the patch on screen, keeping its name and colour.
      const from = starter.patches[0]!;
      patch.modules = from.modules;
      patch.cables = from.cables;
      patch.groups = from.groups;
      raiseGroups();
    }
    requestAnimationFrame(() => requestAnimationFrame(fitAll));
  } catch {
    showToast('The Welcome! patch could not be loaded.', 'error');
  }
}

/** Let the user pick a .sonular file. */
export function chooseProjectFile() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = `${FILE_EXTENSION},application/json`;
  input.onchange = () => {
    const file = input.files?.[0];
    if (file) void openProjectFile(file);
  };
  input.click();
}

export function newProject() {
  canvasState.selection = null;
  replaceProject(ops.emptyProject(DEFAULT_PROJECT_NAME, DEFAULT_TEMPO));
  foldAllFamilies();
}

/** Close every module family in the browser panel, so a new project starts with a short list. */
export function foldAllFamilies() {
  prefs.browserFolded = [...CATEGORY_ORDER];
}
