import type { ModuleDefinition } from '../types';
import ReverbPanel from './ReverbPanel.svelte';

export const reverb: ModuleDefinition = {
  type: 'reverb',
  version: 1,
  title: 'Reverb',
  category: 'Effects',
  description: 'Smooth stereo room and hall reverb (zita-rev1 design with input diffusion). Patch only L for a mono source.',
  summary: 'Smooth stereo room and hall reverb.',
  signal: 'audio',
  width: 204,
  inputs: [
    { id: 'inL', label: 'L', signal: 'audio' },
    { id: 'inR', label: 'R', signal: 'audio' },
  ],
  outputs: [
    { id: 'outL', label: 'L', signal: 'audio' },
    { id: 'outR', label: 'R', signal: 'audio' },
  ],
  params: [
    { id: 'size', label: 'Size', min: 0.3, max: 12, default: 2.5, scale: 'log', format: 'seconds' },
    { id: 'predelay', label: 'Pre-delay', min: 0, max: 150, default: 10, format: 'ms' },
    { id: 'damping', label: 'Damping', min: 0, max: 1, default: 0.5, format: 'percent' },
    { id: 'mix', label: 'Mix', min: 0, max: 1, default: 0.3, format: 'percent' },
    // Filters on the reverb only; the defaults are neutral, so older patches sound the same.
    { id: 'lowcut', label: 'Low cut', min: 20, max: 1000, default: 20, scale: 'log', format: 'hz' },
    { id: 'highcut', label: 'High cut', min: 1000, max: 20000, default: 20000, scale: 'log', format: 'hz' },
  ],
  panel: ReverbPanel,
  engine: 'faust:reverb',
};
