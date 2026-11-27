import type { ModuleDefinition } from '../types';
import WavetablePanel from './WavetablePanel.svelte';

export const wavetable: ModuleDefinition = {
  type: 'wavetable',
  version: 1,
  title: 'Wavetable',
  category: 'Sources',
  description:
    'Glides through a table of waves: Position moves from the first wave to the last, and the position input lets an LFO or an Envelope do it for you. Unison stacks up to seven voices; Detune spreads their pitch and Spread places them left to right. The screen shows the table in 2D (the wave you hear) or 3D (all waves in a row). The pitch input sets the note, tune bends it.',
  summary: 'Glides through a table of waves, with unison and stereo spread.',
  signal: 'audio',
  width: 264,
  inputs: [
    { id: 'pitch', label: 'pitch', signal: 'pitch' },
    { id: 'tune', label: 'tune', signal: 'cv' },
    { id: 'position', label: 'position', signal: 'cv' },
  ],
  outputs: [
    { id: 'outL', label: 'L', signal: 'audio' },
    { id: 'outR', label: 'R', signal: 'audio' },
  ],
  params: [
    // The value is the table's id (the number in its file name), so adding tables never moves old ones.
    { id: 'table', label: 'Table', min: 1, max: 999, default: 1, step: 1, format: 'integer' },
    { id: 'position', label: 'Position', min: 0, max: 1, default: 0, format: 'percent' },
    { id: 'tune', label: 'Tune', min: -24, max: 24, default: 0, step: 1, bipolar: true, format: 'semitones' },
    { id: 'fine', label: 'Fine', min: -100, max: 100, default: 0, bipolar: true, format: 'cents' },
    { id: 'unison', label: 'Unison', min: 1, max: 7, default: 1, step: 1, format: 'integer' },
    { id: 'detune', label: 'Detune', min: 0, max: 100, default: 20, format: 'cents-plain' },
    { id: 'spread', label: 'Spread', min: 0, max: 1, default: 0.5, format: 'percent' },
    { id: 'level', label: 'Level', min: 0, max: 1, default: 0.7, format: 'gain-db' },
    { id: 'view', label: 'View', min: 0, max: 1, default: 0, step: 1, format: 'choice', choices: ['2D', '3D'] },
  ],
  panel: WavetablePanel,
  engine: 'native:wavetable',
};
