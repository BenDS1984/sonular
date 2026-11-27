import type { ModuleDefinition, ParamSpec } from '../types';
import MixerPanel from './MixerPanel.svelte';

const CHANNELS = [1, 2, 3, 4];

/** +6 dB of headroom above unity. */
const MAX_GAIN = 2;

export const mixer: ModuleDefinition = {
  type: 'mixer',
  version: 1,
  title: 'Mixer',
  category: 'Mixing',
  description:
    'Four stereo channels with level, pan, mute and solo, summed to a stereo output. Patch a mono source into the left input of a channel and place it with Pan; patch both inputs of a channel (L and R) for a stereo source, and the knob becomes Balance.',
  summary: 'Four stereo channels with pan, mute and solo.',
  signal: 'audio',
  width: 464,
  // The right inputs come last: the engine's channel order must keep the four old ones first.
  inputs: [
    ...CHANNELS.map((ch) => ({ id: `in${ch}`, label: `in ${ch}`, signal: 'audio' as const })),
    ...CHANNELS.map((ch) => ({ id: `in${ch}R`, label: 'R', signal: 'audio' as const })),
  ],
  // Shown as pairs, one under each channel.
  inputGroups: CHANNELS.map((ch) => [`in${ch}`, `in${ch}R`]),
  // The Main strip above is this wide: the outputs sit under it.
  outputsWidth: 97,
  outputs: [
    { id: 'outL', label: 'L', signal: 'audio' },
    { id: 'outR', label: 'R', signal: 'audio' },
  ],
  params: [
    ...CHANNELS.flatMap((ch): ParamSpec[] => [
      { id: `gain${ch}`, label: `Level ${ch}`, min: 0, max: MAX_GAIN, default: 1, format: 'gain-db' },
      { id: `pan${ch}`, label: 'Pan', min: -1, max: 1, default: 0, bipolar: true, format: 'pan' },
      { id: `mute${ch}`, label: `Mute ${ch}`, min: 0, max: 1, default: 0, step: 1, format: 'toggle' },
      { id: `solo${ch}`, label: `Solo ${ch}`, min: 0, max: 1, default: 0, step: 1, format: 'toggle' },
    ]),
    { id: 'main', label: 'Main', min: 0, max: MAX_GAIN, default: 1, format: 'gain-db' },
  ],
  panel: MixerPanel,
  engine: 'faust:mixer',
};
