<script lang="ts">
  import { patch } from '../../patch/patch.svelte';
  import type { ModulePanelProps } from '../types';
  import { SEQUENCER_BANKS } from './banks';

  let { module }: ModulePanelProps = $props();

  const patterned = $derived(patch.cables.some((c) => c.to.module === module.id && c.to.port === 'pattern'));
  // How many patterns the pattern input spans (1..8), counted from the chosen one.
  const range = $derived(Math.min(SEQUENCER_BANKS, Math.max(1, Math.round(module.params['range'] ?? SEQUENCER_BANKS))));
  function setRange(n: number) {
    module.params['range'] = Math.min(SEQUENCER_BANKS, Math.max(1, n));
  }
</script>

<div class="range">
  <span class="caption auto" class:dim={!patterned} title="How many patterns the pattern input spans, counted from the chosen one">Pattern mod range</span>
  <button type="button" class="btn small" disabled={range <= 1} title="Pattern mod range: fewer patterns" aria-label="Pattern mod range: fewer patterns" onclick={() => setRange(range - 1)}>−</button>
  <span class="len-value" class:dim={!patterned} aria-live="polite">{range}</span>
  <button type="button" class="btn small" disabled={range >= SEQUENCER_BANKS} title="Pattern mod range: more patterns" aria-label="Pattern mod range: more patterns" onclick={() => setRange(range + 1)}>+</button>
</div>

<style>
  .range {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .caption {
    color: var(--text-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-bold);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    white-space: nowrap;
    margin-right: 4px;
  }
  .btn {
    flex: none;
    width: 30px;
    height: 22px;
    padding: 0;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--surface-control);
    color: var(--text-default);
    font-size: var(--text-xs);
    cursor: pointer;
  }
  .btn:hover:not(:disabled) {
    background: var(--surface-control-hover);
  }
  .btn:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .len-value {
    width: 30px;
    text-align: center;
    color: var(--text-strong);
    font-size: var(--text-sm);
    font-weight: var(--weight-bold);
  }
  .dim {
    opacity: 0.45;
  }
</style>
