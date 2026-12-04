import type { ModuleDefinition, ParamSpec, PortSpec } from '../types';
import { EUCLID_MAX_STEPS, EUCLID_TRACKS, euclidParam } from './pattern';
import EuclidPanel from './EuclidPanel.svelte';
import EuclidMiniPanel from './EuclidMiniPanel.svelte';

const TRACKS = Array.from({ length: EUCLID_TRACKS }, (_, i) => i + 1);
/** Starting rhythms, so a new module already sounds like something: [steps, events]. */
const START: readonly (readonly [number, number])[] = [[16, 4], [8, 3], [12, 5], [16, 1]];

export const euclid: ModuleDefinition = {
  type: 'euclid',
  version: 1,
  title: 'Euclid',
  category: 'Sequencing',
  description: 'Four Euclidean rhythms on one clock. Each track spreads a number of hits (events) as evenly as possible over a number of steps, can be rotated, and has its own note, chance and mute. Every track has a gate and a pitch output; tracks with different lengths drift against each other into polyrhythms.',
  summary: 'Four Euclidean rhythms with gate and pitch each.',
  signal: 'gate',
  width: 632,
  inputs: [{ id: 'clock', label: 'clock', signal: 'gate' }],
  outputs: TRACKS.flatMap((t): PortSpec[] => [
    { id: `pitch${t}`, label: `pitch ${t}`, signal: 'pitch' },
    { id: `gate${t}`, label: `gate ${t}`, signal: 'gate' },
  ]),
  params: TRACKS.flatMap((t): ParamSpec[] => [
    { id: euclidParam('steps', t), label: 'Steps', min: 1, max: EUCLID_MAX_STEPS, default: START[t - 1]![0], step: 1, format: 'integer' },
    { id: euclidParam('events', t), label: 'Events', min: 0, max: EUCLID_MAX_STEPS, default: START[t - 1]![1], step: 1, format: 'integer' },
    { id: euclidParam('rotation', t), label: 'Rotation', min: 0, max: EUCLID_MAX_STEPS - 1, default: 0, step: 1, format: 'integer' },
    { id: euclidParam('note', t), label: 'Note', min: -24, max: 24, default: 0, step: 1, bipolar: true, format: 'note' },
    { id: euclidParam('chance', t), label: 'Chance', min: 0, max: 1, default: 1, format: 'percent' },
    { id: euclidParam('mute', t), label: 'Mute', min: 0, max: 1, default: 0, step: 1, format: 'toggle' },
  ]),
  panel: EuclidPanel,
  engine: 'native:euclid',
};

/** One track of the Euclid on a small panel (same parameter ids as track 1). */
export const euclidMini: ModuleDefinition = {
  type: 'euclidmini',
  version: 1,
  title: 'Euclid Mini',
  category: 'Sequencing',
  description: 'One Euclidean rhythm on a clock: a number of hits (events) spread as evenly as possible over a number of steps, with rotation, a note, a chance and a mute. Gate and pitch outputs.',
  summary: 'One small Euclidean rhythm with gate and pitch.',
  signal: 'gate',
  width: 204,
  inputs: [{ id: 'clock', label: 'clock', signal: 'gate' }],
  outputs: [
    { id: 'pitch1', label: 'pitch', signal: 'pitch' },
    { id: 'gate1', label: 'gate', signal: 'gate' },
  ],
  params: euclid.params.filter((p) => p.id.endsWith('1')),
  panel: EuclidMiniPanel,
  engine: 'native:euclidmini',
};
