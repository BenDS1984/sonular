<script lang="ts">
  import { engineState, meterValue } from '../../engine/engine.svelte';
  import { loadWavetables, wavetableList } from '../../engine/wavetables.svelte';
  import ParamKnob from '../ParamKnob.svelte';
  import ParamSlider from '../ParamSlider.svelte';
  import type { ModulePanelProps } from '../types';
  import { drawTable } from './drawTable';

  let { module, def }: ModulePanelProps = $props();

  void loadWavetables();

  const tables = $derived(wavetableList());
  const id = $derived(Math.round(module.params.table ?? 1));
  /** The table that plays: the chosen one, or the first when that id does not exist (as the engine does). */
  const index = $derived(Math.max(0, tables.findIndex((t) => t.id === id)));
  const table = $derived(tables[index]);
  const view3d = $derived(Math.round(module.params.view ?? 0) === 1);
  const multi = $derived(Math.round(module.params.unison ?? 1) > 1);

  /** Where the sound plays: the engine's value while running (it includes the input), else the knob. */
  const position = $derived(engineState.playing ? meterValue(module.id, 'position') : (module.params.position ?? 0));

  function step(d: number) {
    if (tables.length) module.params.table = tables[(index + d + tables.length) % tables.length]!.id;
  }

  let canvas: HTMLCanvasElement | undefined = $state();
  let width = $state(0);
  let height = $state(0);

  $effect(() => {
    if (!canvas || width < 10 || height < 10) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(canvas);
    drawTable(ctx, table, position, view3d, width, height, {
      line: css.getPropertyValue('--signal-audio').trim() || '#f5ad42',
      soft: css.getPropertyValue('--signal-audio-soft').trim() || '#ffd08a',
      grid: css.getPropertyValue('--border-subtle').trim() || '#474d57',
      bg: css.getPropertyValue('--surface-inset').trim() || '#0c0d10',
    });
  });
</script>

<div class="wt">
  <!-- The table screen and its strip (previous, name, next, 2D/3D) are one piece, as in the Oscillator. -->
  <div class="screenbox lcd">
    <div class="screen" bind:clientWidth={width} bind:clientHeight={height}>
      <canvas bind:this={canvas} style:width={`${width}px`} style:height={`${height}px`} aria-label="Wavetable screen"></canvas>
    </div>
    <div class="strip">
      <button type="button" class="step" aria-label="Previous table" title="Previous table" onclick={() => step(-1)}>◀</button>
      <span class="name" title="Table">{table?.name ?? 'Loading…'}</span>
      <button type="button" class="step" aria-label="Next table" title="Next table" onclick={() => step(1)}>▶</button>
      <span class="sep" aria-hidden="true"></span>
      <div class="view" role="radiogroup" aria-label="View">
        {#each ['2D', '3D'] as label, i (label)}
          <button
            type="button"
            role="radio"
            aria-checked={(i === 1) === view3d}
            class:selected={(i === 1) === view3d}
            title={i === 0 ? 'The wave you hear' : 'All waves of the table in a row'}
            onclick={() => (module.params.view = i)}
          >
            {label}
          </button>
        {/each}
      </div>
    </div>
  </div>
  <div class="controls">
    <div class="knobs">
      <ParamKnob {module} {def} param="position" />
      <ParamKnob {module} {def} param="tune" />
      <ParamKnob {module} {def} param="fine" />
      <ParamKnob {module} {def} param="unison" />
      <ParamKnob {module} {def} param="detune" disabled={!multi} />
      <ParamKnob {module} {def} param="spread" disabled={!multi} />
    </div>
    <ParamSlider {module} {def} param="level" height={118} />
  </div>
</div>

<style>
  .wt {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .screenbox {
    background: var(--surface-inset);
    border-radius: var(--radius-lg);
    overflow: hidden;
  }
  .screen {
    height: 124px;
  }
  canvas {
    display: block;
  }
  .strip {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    border-top: 2px solid var(--border-subtle);
  }
  .strip button {
    height: 18px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 8px;
    background: transparent;
    color: var(--text-muted);
    font-size: var(--text-xs);
    cursor: pointer;
  }
  .strip button:hover {
    color: var(--text-default);
  }
  .step {
    width: 26px;
  }
  .name {
    flex: 1;
    min-width: 0;
    text-align: center;
    font-size: var(--text-xs);
    color: var(--signal-audio-soft);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sep {
    align-self: stretch;
    width: 2px;
    margin: 0 2px;
    background: var(--border-subtle);
  }
  .view {
    display: flex;
    gap: 2px;
  }
  .view button {
    width: 34px;
  }
  .view button.selected {
    background: var(--signal-audio-bg);
    border-color: var(--signal-audio);
    color: var(--signal-audio-soft);
  }
  .controls {
    /* Three knob columns and the Level slider. */
    display: grid;
    grid-template-columns: 3fr 1fr;
    align-items: start;
    justify-items: center;
  }
  .knobs {
    display: grid;
    width: 100%;
    justify-items: center;
    grid-template-columns: repeat(3, 1fr);
    row-gap: 5px;
  }
</style>
