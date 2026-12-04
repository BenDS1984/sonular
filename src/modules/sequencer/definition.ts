import type { ModuleDefinition, ParamSpec } from '../types';
import { SEQUENCER_BANKS, SEQUENCER_STEPS, lenParam, stepParam } from './banks';
import SequencerPanel from './SequencerPanel.svelte';
import SequencerRange from './SequencerRange.svelte';

const STEPS = Array.from({ length: SEQUENCER_STEPS }, (_, i) => i + 1);
const BANKS = Array.from({ length: SEQUENCER_BANKS }, (_, i) => i);

export const sequencer: ModuleDefinition = {
  type: 'sequencer',
  version: 1,
  title: 'Sequencer',
  category: 'Sequencing',
  description: 'Up to eight steps with a note, an on/off switch, a modulation value and a chance each, moved on by a clock, in eight patterns (A–H) that each have their own length. The mod output can shape a level (velocity) per step. A modulation signal on the pattern input switches between the patterns.',
  summary: 'Eight steps with note, mod and chance, in eight patterns.',
  signal: 'pitch',
  width: 464,
  inputs: [
    { id: 'clock', label: 'clock', signal: 'gate' },
    { id: 'pattern', label: 'pattern', signal: 'cv' },
  ],
  outputs: [
    { id: 'pitch', label: 'pitch', signal: 'pitch' },
    { id: 'gate', label: 'gate', signal: 'gate' },
    { id: 'mod', label: 'mod', signal: 'cv' },
  ],
  params: [
    ...BANKS.flatMap((b) => [
      ...STEPS.map(
        (n): ParamSpec => ({
          id: stepParam(b, 'pitch', n),
          label: String(n),
          min: -24,
          max: 24,
          default: 0,
          step: 1,
          bipolar: true,
          format: 'note',
        }),
      ),
      // A new sequencer starts silent: the user switches on the steps they want.
      ...STEPS.map(
        (n): ParamSpec => ({
          id: stepParam(b, 'on', n),
          label: `Step ${n}`,
          min: 0,
          max: 1,
          default: 0,
          step: 1,
          format: 'toggle',
        }),
      ),
      // The mod lane: a value per step on the mod output (100 % leaves a patched level unchanged).
      ...STEPS.map(
        (n): ParamSpec => ({
          id: stepParam(b, 'mod', n),
          label: `Mod ${n}`,
          min: 0,
          max: 1,
          default: 1,
          format: 'percent',
        }),
      ),
      // The chance that each step plays; at 100 % it always does.
      ...STEPS.map(
        (n): ParamSpec => ({
          id: stepParam(b, 'chance', n),
          label: `Chance ${n}`,
          min: 0,
          max: 1,
          default: 1,
          format: 'percent',
        }),
      ),
      // How many steps of this pattern play before it starts over.
      { id: lenParam(b), label: 'Length', min: 1, max: SEQUENCER_STEPS, default: SEQUENCER_STEPS, step: 1 } as ParamSpec,
    ]),
    // How many patterns the pattern input spans, counted from the chosen one.
    { id: 'range', label: 'Pattern mod range', min: 1, max: SEQUENCER_BANKS, default: SEQUENCER_BANKS, step: 1 },
    // Start/stop: stopped, the sequencer ignores the clock and rewinds.
    { id: 'run', label: 'Run', min: 0, max: 1, default: 1, step: 1, format: 'toggle' },
    // The pattern that plays (and is shown on the panel); the timeline's blocks choose it instead.
    { id: 'bank', label: 'Pattern', min: 0, max: SEQUENCER_BANKS - 1, default: 0, step: 1, automatable: false },
  ],
  banks: SEQUENCER_BANKS,
  gates: [{ meter: 'gate', label: 'Gate' }],
  panel: SequencerPanel,
  portsAside: SequencerRange,
  engine: 'native:sequencer',
};
