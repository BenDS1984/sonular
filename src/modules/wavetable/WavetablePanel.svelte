<script lang="ts">
  import { engineState, meterValue } from '../../engine/engine.svelte';
  import { loadWavetables, wavetableList } from '../../engine/wavetables.svelte';
  import ParamKnob from '../ParamKnob.svelte';
  import type { ModulePanelProps } from '../types';
  import { drawTable } from './drawTable';

  let { module, def }: ModulePanelProps = $props();

  /** Room at the top of the screen for the table name and the 2D/3D switch. */
  const INSET = 24;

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

  let open = $state(false);
  let list: HTMLDivElement | undefined = $state();

  function choose(tableId: number) {
    module.params.table = tableId;
    open = false;
  }

  // Close the list on a click anywhere else, or on Escape.
  $effect(() => {
    if (!open) return;
    list?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!list?.contains(t) && !(t as HTMLElement).closest?.('.name')) open = false;
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') open = false;
    };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', esc);
    };
  });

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
    }, INSET);
  });
</script>

<div class="wt">
  <!-- One screen: the table, its name with previous/next, and the 2D/3D switch sit on it. -->
  <div class="screenbox lcd">
    <div class="screen" bind:clientWidth={width} bind:clientHeight={height}>
      <canvas bind:this={canvas} style:width={`${width}px`} style:height={`${height}px`} aria-label="Wavetable screen"></canvas>
      <div class="bar">
        <div class="pick">
          <button type="button" class="step" aria-label="Previous table" title="Previous table" onclick={() => step(-1)}>◀</button>
          <button type="button" class="name" title="Choose a table" aria-haspopup="listbox" aria-expanded={open} onclick={() => (open = !open)}>
            {table?.name ?? 'Loading…'}
          </button>
          <button type="button" class="step" aria-label="Next table" title="Next table" onclick={() => step(1)}>▶</button>
        </div>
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
      {#if open}
        <div class="list" role="listbox" aria-label="Tables" bind:this={list} onwheel={(e) => e.stopPropagation()}>
          {#each tables as t (t.id)}
            <button type="button" role="option" aria-selected={t.id === table?.id} class:selected={t.id === table?.id} onclick={() => choose(t.id)}>
              {t.name}
            </button>
          {/each}
        </div>
      {/if}
    </div>
  </div>
  <div class="knobs">
    <ParamKnob {module} {def} param="position" compact />
    <ParamKnob {module} {def} param="tune" compact />
    <ParamKnob {module} {def} param="fine" compact />
    <ParamKnob {module} {def} param="unison" compact />
    <ParamKnob {module} {def} param="detune" compact disabled={!multi} />
    <ParamKnob {module} {def} param="spread" compact disabled={!multi} />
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
  }
  .screen {
    position: relative;
    height: 112px;
  }
  canvas {
    display: block;
    border-radius: var(--radius-lg);
  }
  /* The controls on the screen: a thin bar along the top, above the glass. */
  .bar {
    position: absolute;
    z-index: 1;
    inset: 3px 3px auto 3px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 4px;
  }
  .pick,
  .view {
    display: flex;
    align-items: center;
    gap: 1px;
    height: 18px;
    padding: 1px;
    border-radius: 9px;
    background: rgb(12 13 16 / 0.72);
    box-shadow: inset 0 0 0 1px var(--border-subtle);
  }
  .pick {
    min-width: 0;
  }
  .bar button {
    height: 16px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 8px;
    background: transparent;
    color: var(--text-muted);
    font-size: var(--text-xs);
    cursor: pointer;
  }
  .bar button:hover {
    color: var(--text-default);
  }
  .step {
    width: 18px;
  }
  .bar button.name {
    width: auto;
    min-width: 0;
    max-width: 64px;
    padding: 0 2px;
    text-align: center;
    font-size: var(--text-xs);
    color: var(--signal-audio-soft);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .list {
    position: absolute;
    z-index: 2;
    top: 25px;
    left: 3px;
    width: 96px;
    max-height: 108px; /* the bottom reaches about half way down the module */
    overflow-y: auto;
    padding: 2px;
    border-radius: var(--radius-md);
    background: var(--surface-inset);
    box-shadow: inset 0 0 0 1px var(--border-subtle), 0 2px 8px rgb(0 0 0 / 0.5);
  }
  .list button {
    display: block;
    width: 100%;
    height: 18px;
    padding: 0 6px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--text-muted);
    font-size: var(--text-xs);
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }
  .list button:hover {
    color: var(--text-default);
    background: var(--signal-audio-bg);
  }
  .list button.selected {
    color: var(--signal-audio-soft);
  }
  .view button {
    width: 26px;
  }
  .view button.selected {
    background: var(--signal-audio-bg);
    border-color: var(--signal-audio);
    color: var(--signal-audio-soft);
  }
  .knobs {
    display: grid;
    justify-items: center;
    grid-template-columns: repeat(3, 1fr);
    row-gap: var(--space-2);
  }
</style>
