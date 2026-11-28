import type { ModuleDefinition } from '../types';
import NoisePanel from './NoisePanel.svelte';

export const noise: ModuleDefinition = {
  type: 'noise',
  version: 1,
  title: 'Noise',
  category: 'Sources',
  description:
    'A noise source with white (flat, a sharp hiss), pink (3 dB per octave down, softer and even) and brown (6 dB per octave down, dark and rumbling) noise, mixed with three knobs. One colour alone is as loud as its knob; opening a second colour changes the sound, not the volume, which stays that of the highest knob. At full level the three colours are equally loud. Every Noise module draws its own noise at every Play.',
  summary: 'A mix of white, pink and brown noise.',
  signal: 'audio',
  width: 204,
  inputs: [],
  outputs: [{ id: 'out', label: 'out', signal: 'audio' }],
  params: [
    { id: 'white', label: 'White', min: 0, max: 1, default: 1, format: 'percent' },
    { id: 'pink', label: 'Pink', min: 0, max: 1, default: 0, format: 'percent' },
    { id: 'brown', label: 'Brown', min: 0, max: 1, default: 0, format: 'percent' },
  ],
  panel: NoisePanel,
  engine: 'native:noise',
};
