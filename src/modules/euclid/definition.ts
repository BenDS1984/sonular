import type { ModuleDefinition } from '../types';
import { EUCLID_MAX_STEPS } from './pattern';
import EuclidPanel from './EuclidPanel.svelte';

export const euclid: ModuleDefinition = {
  type: 'euclid',
  version: 1,
  title: 'Euclid',
  category: 'Sequencing',
  description: 'A Euclidean rhythm on a clock: a number of hits (events) spread as evenly as possible over a number of steps, with rotation, a note and a chance. Gate and pitch outputs, a start/stop switch and blocks on the timeline.',
  summary: 'A Euclidean rhythm with gate and pitch.',
  signal: 'gate',
  width: 204,
  inputs: [{ id: 'clock', label: 'clock', signal: 'gate' }],
  outputs: [
    { id: 'pitch1', label: 'pitch', signal: 'pitch' },
    { id: 'gate1', label: 'gate', signal: 'gate' },
  ],
  params: [
    { id: 'steps1', label: 'Steps', min: 1, max: EUCLID_MAX_STEPS, default: 16, step: 1, format: 'integer' },
    { id: 'events1', label: 'Events', min: 0, max: EUCLID_MAX_STEPS, default: 4, step: 1, format: 'integer' },
    { id: 'rotation1', label: 'Rotation', min: 0, max: EUCLID_MAX_STEPS - 1, default: 0, step: 1, format: 'integer' },
    { id: 'note1', label: 'Note', min: -24, max: 24, default: 0, step: 1, bipolar: true, format: 'note' },
    { id: 'chance1', label: 'Chance', min: 0, max: 1, default: 1, format: 'percent' },
    // Start/stop: stopped, the module ignores the clock and rewinds.
    { id: 'run', label: 'Run', min: 0, max: 1, default: 1, step: 1, format: 'toggle' },
  ],
  // One block type: it just runs the module while it lasts (no patterns).
  banks: 1,
  panel: EuclidPanel,
  engine: 'native:euclid',
};
