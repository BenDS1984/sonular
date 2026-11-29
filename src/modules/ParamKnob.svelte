<!-- A knob bound to one parameter of a module instance; range, scale and display come from its spec. -->
<script lang="ts">
  import Knob from '../ui/components/Knob.svelte';
  import { meterValue } from '../engine/engine.svelte';
  import { MOD_METER_OFFSET } from '../engine/core/types';
  import type { SignalType } from '../ui/signals';
  import type { ModuleInstance } from '../patch/types';
  import { paramFormatter } from './paramFormat';
  import type { ModuleDefinition } from './types';

  interface Props {
    module: ModuleInstance;
    def: ModuleDefinition;
    param: string;
    size?: 'sm' | 'md' | 'lg';
    /** Override the label from the spec (e.g. "Ch 1"). */
    label?: string;
    signal?: SignalType;
    disabled?: boolean;
    /** The name sits under the knob and turns into the value while it is turned. */
    compact?: boolean;
    /** The value as heard, for a module that works it out itself; otherwise a "mod.<param>" meter is used. */
    live?: number;
  }

  let { module, def, param, size = 'md', label, signal, disabled = false, compact = false, live: liveOverride }: Props = $props();

  const spec = $derived(def.params.find((p) => p.id === param));
  const format = $derived(spec ? paramFormatter(spec) : undefined);
  // A module that reports "mod.<param>" (the value as heard plus an offset; 0 = not modulated) gets a live arc.
  const heard = $derived(meterValue(module.id, `mod.${param}`));
  const live = $derived(liveOverride ?? (heard > 0 ? heard - MOD_METER_OFFSET : undefined));
</script>

{#if spec}
  <Knob
    bind:value={module.params[param]!}
    min={spec.min}
    max={spec.max}
    defaultValue={spec.default}
    step={spec.step ?? 0}
    scale={spec.scale ?? 'linear'}
    bipolar={spec.bipolar ?? false}
    {size}
    {disabled}
    {compact}
    {live}
    label={label ?? spec.label}
    {format}
    signal={signal ?? def.signal}
  />
{/if}
