<script lang="ts">
  import Toggle from '../../ui/components/Toggle.svelte';
  import { meterValue } from '../../engine/engine.svelte';
  import { MOD_METER_OFFSET } from '../../engine/core/types';
  import ParamKnob from '../ParamKnob.svelte';
  import type { ModulePanelProps } from '../types';
  import { EUCLID_MAX_STEPS, euclidPattern } from './pattern';

  let { module, def }: ModulePanelProps = $props();

  const SIZE = 120;
  const C = SIZE / 2;
  const R = C - 8;
  const num = (id: string, fallback: number) => Math.round(module.params[id] ?? fallback);
  const running = $derived((module.params['run'] ?? 1) >= 0.5);

  const ring = $derived.by(() => {
    const steps = Math.max(1, num('steps1', 16));
    const buf = new Uint8Array(EUCLID_MAX_STEPS);
    // With a modulation cable patched in, the ring shows the pattern that plays, not the knob.
    const heard = (name: string, knob: number) => {
      const m = meterValue(module.id, `mod.${name}1`);
      return m > 0 ? Math.round(m - MOD_METER_OFFSET) : knob;
    };
    euclidPattern(steps, heard('events', num('events1', 0)), heard('rotation', num('rotation1', 0)), buf);
    const at = (i: number) => {
      const a = (i / steps) * Math.PI * 2 - Math.PI / 2;
      return { x: C + Math.cos(a) * R, y: C + Math.sin(a) * R };
    };
    const current = Math.round(meterValue(module.id, 'step1')) - 1;
    return { dots: Array.from({ length: steps }, (_, i) => ({ ...at(i), hit: buf[i] === 1 })), hand: current >= 0 ? at(current) : null };
  });
</script>

<div class="mini">
  <div class="ring screen lcd">
  <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-label="Euclidean ring">
    <line class="grid" x1={C} y1="0" x2={C} y2={SIZE} />
    <line class="grid" x1="0" y1={C} x2={SIZE} y2={C} />
    <circle class="track" cx={C} cy={C} r={R} />
    {#if ring.hand}<line class="hand" x1={C} y1={C} x2={ring.hand.x} y2={ring.hand.y} />{/if}
    {#each ring.dots as d, i (i)}
      <circle class={d.hit ? 'hit' : 'rest'} cx={d.x} cy={d.y} r={d.hit ? 4 : 1.6} />
    {/each}
    {#if ring.hand}<circle class="now" cx={ring.hand.x} cy={ring.hand.y} r="5.5" />{/if}
  </svg>
  </div>
  <div class="knobs">
    <ParamKnob {module} {def} param="steps1" size="md" compact signal="gate" />
    <ParamKnob {module} {def} param="events1" size="md" compact signal="gate" />
    <ParamKnob {module} {def} param="rotation1" size="md" compact signal="gate" />
    <ParamKnob {module} {def} param="note1" size="md" compact signal="pitch" />
    <ParamKnob {module} {def} param="chance1" size="md" compact signal="cv" />
    <Toggle
      pressed={!running}
      label={running ? 'Stop' : 'Start'}
      title={running ? 'Stop; the next start begins at step 1' : 'Start'}
      tone="start"
      onchange={(p) => (module.params['run'] = p ? 0 : 1)}
    />
  </div>
</div>

<style>
  .mini {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-2);
  }
  .screen {
    --c: hsl(6 75% 58%);
    width: 120px;
    height: 120px;
    position: relative;
    background: var(--surface-inset);
    border-radius: var(--radius-md);
    overflow: hidden;
  }
  svg {
    display: block;
    width: 100%;
    height: 100%;
  }
  .grid {
    stroke: var(--border-subtle);
    stroke-dasharray: 2 3;
    opacity: 0.6;
  }
  .track {
    fill: none;
    stroke: var(--c);
    stroke-opacity: 0.3;
  }
  .hit {
    fill: var(--c);
    filter: drop-shadow(0 0 3px var(--c));
  }
  .rest {
    fill: var(--c);
    fill-opacity: 0.35;
  }
  .hand {
    stroke: var(--c);
    stroke-opacity: 0.55;
    stroke-width: 1.5;
  }
  .now {
    fill: none;
    stroke: #fff;
    stroke-width: 2;
  }
  /* The start/stop switch sits in the free place, level with the knobs' dials. */
  .knobs :global(.toggle) {
    width: 44px;
    margin-top: 10px;
    align-self: start;
  }
  .knobs {
    align-self: stretch;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    justify-items: center;
    row-gap: 6px;
  }
</style>
