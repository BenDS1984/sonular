<script lang="ts">
  import Toggle from '../../ui/components/Toggle.svelte';
  import { meterValue } from '../../engine/engine.svelte';
  import ParamKnob from '../ParamKnob.svelte';
  import type { ModulePanelProps } from '../types';
  import { EUCLID_MAX_STEPS, EUCLID_TRACKS, euclidParam, euclidPattern } from './pattern';

  let { module, def }: ModulePanelProps = $props();

  const TRACKS = Array.from({ length: EUCLID_TRACKS }, (_, i) => i + 1);
  /** One colour per track, shared by its ring and its row. */
  const HUES = [6, 38, 140, 200];
  const color = (t: number, l = 58) => `hsl(${HUES[t - 1]} 75% ${l}%)`;

  const SIZE = 276;
  const C = SIZE / 2;
  // The rings, outermost first (track 1). Each ring is 20 px closer to the centre.
  const radius = (t: number) => C - 10 - (t - 1) * 26;

  const num = (id: string, fallback: number) => Math.round(module.params[id] ?? fallback);

  /** Everything the display draws, per track: its dots and where the hand points. */
  const rings = $derived(
    TRACKS.map((t) => {
      const steps = Math.max(1, num(euclidParam('steps', t), 16));
      const buf = new Uint8Array(EUCLID_MAX_STEPS);
      euclidPattern(steps, num(euclidParam('events', t), 0), num(euclidParam('rotation', t), 0), buf);
      const r = radius(t);
      const at = (i: number, rr = r) => {
        const a = (i / steps) * Math.PI * 2 - Math.PI / 2;
        return { x: C + Math.cos(a) * rr, y: C + Math.sin(a) * rr };
      };
      const dots = Array.from({ length: steps }, (_, i) => ({ ...at(i), hit: buf[i] === 1 }));
      const current = Math.round(meterValue(module.id, `step${t}`)) - 1;
      return { t, r, dots, hand: current >= 0 ? at(current) : null, muted: (module.params[euclidParam('mute', t)] ?? 0) >= 0.5 };
    }),
  );
</script>

<div class="euclid">
  <div class="ring screen lcd" style:width={`${SIZE}px`} style:height={`${SIZE}px`}>
  <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-label="Euclidean rings">
    <line class="grid" x1={C} y1="0" x2={C} y2={SIZE} />
    <line class="grid" x1="0" y1={C} x2={SIZE} y2={C} />
    {#each rings as ring (ring.t)}
      <g style:--c={color(ring.t)} class:muted={ring.muted}>
        <circle class="track" cx={C} cy={C} r={ring.r} />
        {#if ring.hand}
          <line class="hand" x1={C} y1={C} x2={ring.hand.x} y2={ring.hand.y} />
        {/if}
        {#each ring.dots as d, i (i)}
          <circle class={d.hit ? 'hit' : 'rest'} cx={d.x} cy={d.y} r={d.hit ? 4.2 : 1.8} />
        {/each}
        {#if ring.hand}
          <circle class="now" cx={ring.hand.x} cy={ring.hand.y} r="6" />
        {/if}
      </g>
    {/each}
  </svg>
  </div>

  <div class="rows">
    {#each TRACKS as t (t)}
      <div class="row" style:--c={color(t)}>
        <span class="dot" aria-hidden="true"></span>
        <ParamKnob {module} {def} param={euclidParam('steps', t)} size="sm" signal="gate" />
        <ParamKnob {module} {def} param={euclidParam('events', t)} size="sm" signal="gate" />
        <ParamKnob {module} {def} param={euclidParam('rotation', t)} size="sm" signal="gate" />
        <ParamKnob {module} {def} param={euclidParam('note', t)} size="sm" signal="pitch" />
        <ParamKnob {module} {def} param={euclidParam('chance', t)} size="sm" signal="cv" />
        <Toggle
          pressed={(module.params[euclidParam('mute', t)] ?? 0) >= 0.5}
          label="Mute"
          title={`Mute track ${t}`}
          tone="danger"
          onchange={(p) => (module.params[euclidParam('mute', t)] = p ? 1 : 0)}
        />
      </div>
    {/each}
  </div>
</div>

<style>
  .euclid {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }
  .screen {
    flex: none;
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
    stroke-width: 1;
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
  g.muted {
    opacity: 0.3;
  }
  .rows {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    height: 276px;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    padding-bottom: 2px;
    border-bottom: 1px solid var(--border-strong);
  }
  .row:last-child {
    border-bottom: 0;
  }
  .dot {
    flex: none;
    width: 10px;
    height: 10px;
    border-radius: 2px;
    background: var(--c);
  }
  .row :global(.toggle) {
    width: 40px;
  }
</style>
