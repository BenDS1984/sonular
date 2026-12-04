/**
 * All available module types. Adding a module = writing its definition and listing it here.
 */
import { channel } from './channel/definition';
import { clock } from './clock/definition';
import { delay } from './delay/definition';
import { envelope } from './envelope/definition';
import { euclid, euclidMini } from './euclid/definition';
import { filter } from './filter/definition';
import { lfo } from './lfo/definition';
import { mixer } from './mixer/definition';
import { noise } from './noise/definition';
import { oscillator } from './oscillator/definition';
import { recorder } from './recorder/definition';
import { reverb } from './reverb/definition';
import { sampler } from './sampler/definition';
import { scope } from './scope/definition';
import { spectrum } from './spectrum/definition';
import { sequencer } from './sequencer/definition';
import { cvmix } from './cvmix/definition';
import { vca } from './vca/definition';
import { wavetable } from './wavetable/definition';
import type { ModuleDefinition } from './types';

export const MODULES: readonly ModuleDefinition[] = [oscillator, wavetable, noise, sampler, clock, sequencer, euclid, euclidMini, envelope, vca, lfo, filter, mixer, delay, reverb, channel, recorder, scope, spectrum, cvmix];

const byType = new Map(MODULES.map((d) => [d.type, d]));

export function getDefinition(type: string): ModuleDefinition | undefined {
  return byType.get(type);
}

/** Display order of categories in the module browser. */
export const CATEGORY_ORDER: ModuleDefinition['category'][] = [
  'Sources',
  'Sequencing',
  'Shaping',
  'Modulation',
  'Effects',
  'Mixing',
  'Output',
  'Utilities',
];
