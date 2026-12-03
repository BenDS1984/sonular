import { DELAY_MULTIPLES, DELAY_START_DIVISION, DELAY_FREE_MAX_MS, DELAY_MODES } from '../../engine/modules/Delay';
import type { ModuleDefinition, ParamSpec } from '../types';
import DelayPanel from './DelayPanel.svelte';

const SIDES = ['L', 'R'] as const;
/** Start on x2 dotted on the left and x4 on the right (3 and 4 pulses; 375 ms and 500 ms at 120 BPM with a 1/16 clock). */
const START_DIVISION = DELAY_START_DIVISION;
const START_MODE = [2, 0];
const FREE_TIMES = [375, 500];

export const delay: ModuleDefinition = {
  type: 'delay',
  version: 1,
  title: 'Dual Delay',
  category: 'Effects',
  description:
    'A left and a right delay line, each free in milliseconds, or a multiple of the pulse of a Clock patched into clock (straight, triplet or dotted), so the echoes follow the tempo. One shared feedback with a high-pass and a low-pass in the loop, a wobble (wow and flutter of the delay times, like a worn tape), and a dry/wet mix. A crossfeed knob sends the feedback across to the other side: from stereo echoes to full ping-pong. The mix and fdbk inputs move those two knobs from a modulation signal (an LFO, an Envelope). The screen draws the echoes.',
  summary: 'Stereo delay that follows a Clock, with feedback and wobble.',
  signal: 'audio',
  width: 300,
  inputs: [
    { id: 'inL', label: 'L', signal: 'audio' },
    { id: 'inR', label: 'R', signal: 'audio' },
    { id: 'mix', label: 'mix', signal: 'cv' },
    { id: 'feedback', label: 'fdbk', signal: 'cv' },
    { id: 'clock', label: 'clock', signal: 'gate' },
  ],
  outputs: [
    { id: 'outL', label: 'L', signal: 'audio' },
    { id: 'outR', label: 'R', signal: 'audio' },
  ],
  params: [
    ...SIDES.flatMap((side, i): ParamSpec[] => [
      { id: `time${side}`, label: `Time ${side}`, min: 1, max: DELAY_FREE_MAX_MS, default: FREE_TIMES[i]!, scale: 'log', format: 'ms' },
      {
        id: `div${side}`,
        label: `Time ${side}`,
        min: 0,
        max: DELAY_MULTIPLES.length - 1,
        default: START_DIVISION[i]!,
        step: 1,
        format: 'choice',
        choices: DELAY_MULTIPLES.map((d) => d.label),
      },
      {
        id: `mode${side}`,
        label: `Note ${side}`,
        min: 0,
        max: DELAY_MODES.length - 1,
        default: START_MODE[i]!,
        step: 1,
        format: 'choice',
        choices: DELAY_MODES.map((m) => m.label),
      },
    ]),
    { id: 'feedback', label: 'Feedback', min: 0, max: 0.95, default: 0.4, format: 'percent' },
    { id: 'hp', label: 'HP', min: 20, max: 2000, default: 20, scale: 'log', format: 'hz' },
    { id: 'lp', label: 'LP', min: 500, max: 20000, default: 20000, scale: 'log', format: 'hz' },
    { id: 'wobble', label: 'Wobble', min: 0, max: 1, default: 0, format: 'percent' },
    { id: 'mix', label: 'Mix', min: 0, max: 1, default: 0.35, format: 'percent' },
    { id: 'crossfeed', label: 'Cross', min: 0, max: 1, default: 0, format: 'percent' },
  ],
  panel: DelayPanel,
  engine: 'native:delay',
};
