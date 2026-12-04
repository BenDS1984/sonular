/**
 * Modules written in TypeScript instead of Faust: the ones that need the transport or are pure
 * control logic (clocks, sequencers, envelopes, scopes, recorders). Engine kinds are "native:<name>".
 */
import type { ModuleFactory } from '../core/types';
import { Clock } from './Clock';
import { CvMix } from './CvMix';
import { Delay } from './Delay';
import { Envelope } from './Envelope';
import { Euclid } from './Euclid';
import { Lfo } from './Lfo';
import { Noise } from './Noise';
import { Recorder } from './Recorder';
import { Sampler } from './Sampler';
import { Scope } from './Scope';
import { Sequencer } from './Sequencer';
import { Spectrum } from './Spectrum';
import { Vca } from './Vca';
import { WavetableOsc } from './WavetableOsc';

export const NATIVE_MODULES: Readonly<Record<string, ModuleFactory>> = {
  'native:clock': (_sr, transport) => new Clock(transport),
  'native:sequencer': (sr, transport) => new Sequencer(sr, transport),
  'native:cvmix': (sr) => new CvMix(sr),
  'native:delay': (sr) => new Delay(sr),
  'native:envelope': (sr) => new Envelope(sr),
  'native:euclid': () => new Euclid(),
  'native:euclidmini': () => new Euclid(1),
  'native:lfo': (sr) => new Lfo(sr),
  'native:noise': (sr) => new Noise(sr),
  'native:sampler': (sr) => new Sampler(sr),
  'native:scope': (sr) => new Scope(sr),
  'native:spectrum': (sr) => new Spectrum(sr),
  'native:vca': (sr) => new Vca(sr),
  'native:recorder': () => new Recorder(),
  'native:wavetable': (sr) => new WavetableOsc(sr),
};
