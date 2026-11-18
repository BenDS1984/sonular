/**
 * New / open / save for projects. Saving downloads a .sonular file; opening reads one chosen by
 * the user (file picker or drag and drop). Both are undoable like any other edit.
 */
import { DEFAULT_TEMPO } from '../engine/core/Transport';
import { CATEGORY_ORDER, getDefinition } from '../modules/registry';
import { dialogs } from '../ui/dialogs.svelte';
import { showToast } from '../ui/toast.svelte';
import { FILE_EXTENSION, ProjectFileError, fileNameFor, parseProjectFile, serializeProject } from './fileFormat';
import { snap } from './geometry';
import * as ops from './operations';
import { prefs } from '../ui/prefs.svelte';
import { embedSamples, importEmbeddedSamples } from '../samples/library.svelte';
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
  const hashes = [...new Set(project.patches.flatMap((p) => p.modules.flatMap((m) => (m.sample ? [m.sample] : []))))];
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
  ensureOutput();
}

/** A patch always has its Output; one opened without (an old file) gets one. */
export function ensureOutput() {
  if (!patch.modules.some((m) => m.type === 'output')) addDefaultOutput();
}

/**
 * The starter patch ("Welcome!", from src/presets). Built into the app, so it also works offline.
 * It is read when it is asked for (it carries a sample, which makes it large), the sample goes into
 * the library like with any opened file, and the view zooms to fit once the modules have been drawn.
 */
export async function loadStarterPatch() {
  try {
    const { default: text } = await import('../presets/welcome.sonular?raw');
    const { project: loaded, samples } = parseProjectFile(text, getDefinition, 'Welcome!');
    await importEmbeddedSamples(samples);
    applyProject(loaded);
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
  addDefaultOutput();
  foldAllFamilies();
}

/** Close every module family in the browser panel, so a new project starts with a short list. */
export function foldAllFamilies() {
  prefs.browserFolded = [...CATEGORY_ORDER];
}

/** Room kept between the Output and the right edge of the canvas, in canvas pixels. */
const OUTPUT_MARGIN = 56;
/** About how tall the Output panel is (measured), to put it in the vertical middle. */
const OUTPUT_HEIGHT = 340;

/**
 * Put an Output module at the right of the canvas, in the vertical middle, for a patch that starts
 * empty: nearly every patch ends in one. The canvas is measured when it is on screen; at start-up,
 * before it is drawn, its size is worked out from the window and the browser panel.
 */
export function addDefaultOutput() {
  const def = getDefinition('output');
  if (!def) return;
  const w = canvasState.viewport.w || Math.max(600, window.innerWidth - (prefs.browserOpen ? prefs.browserWidth : 0));
  const h = canvasState.viewport.h || Math.max(400, window.innerHeight - 56);
  const view = patch.view;
  // The canvas point at the right edge of the screen, with the view as it is.
  const right = (w - view.x) / view.zoom;
  const middle = (h / 2 - view.y) / view.zoom;
  ops.addModule(patch, def, snap(right - def.width - OUTPUT_MARGIN), snap(Math.max(24, middle - OUTPUT_HEIGHT / 2)));
}
