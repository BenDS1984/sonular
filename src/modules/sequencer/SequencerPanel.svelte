<script lang="ts">
  import Toggle from '../../ui/components/Toggle.svelte';
  import { engineState, meterValue } from '../../engine/engine.svelte';
  import { patch } from '../../patch/patch.svelte';
  import Segmented from '../../ui/components/Segmented.svelte';
  import ParamKnob from '../ParamKnob.svelte';
  import ParamSlider from '../ParamSlider.svelte';
  import type { ModulePanelProps } from '../types';
  import { bankClipboard, bankColor } from './bankClipboard.svelte';
  import { bankLetter, copyBankValues, readBank, SEQUENCER_BANKS, SEQUENCER_STEPS, lenParam, stepParam } from './banks';

  let { module, def }: ModulePanelProps = $props();

  type Tab = 'notes' | 'mod' | 'chance';
  // Which lane is shown (only a view setting, not saved in the patch).
  let tab = $state<Tab>('notes');
  const TABS: { value: Tab; label: string; title: string }[] = [
    { value: 'notes', label: 'Notes', title: 'Pitch and on/off per step' },
    { value: 'mod', label: 'Mod', title: 'Modulation value per step, sent to the mod output (e.g. a velocity)' },
    { value: 'chance', label: 'Chance', title: 'Chance that each step plays' },
  ];

  const STEPS = Array.from({ length: SEQUENCER_STEPS }, (_, i) => i + 1);
  const BANKS = Array.from({ length: SEQUENCER_BANKS }, (_, i) => i);

  // The pattern shown and played.
  const bank = $derived(Math.round(module.params['bank'] ?? 0));
  // Meter "step" is 1..8 for the step playing, 0 before the first clock pulse.
  // How many steps of this pattern play (1..8).
  const len = $derived(Math.min(SEQUENCER_STEPS, Math.max(1, Math.round(module.params[lenParam(bank)] ?? SEQUENCER_STEPS))));
  // With a cable on the pattern input the pattern that plays can differ from the one being edited.
  const patterned = $derived(patch.cables.some((c) => c.to.module === module.id && c.to.port === 'pattern'));
  const playing = $derived(engineState.playing && patterned ? Math.round(meterValue(module.id, 'pattern')) : -1);
  const current = $derived(Math.round(meterValue(module.id, 'step')));

  // How many patterns the pattern input spans (1..8), counted from the chosen one.
  const range = $derived(Math.min(SEQUENCER_BANKS, Math.max(1, Math.round(module.params['range'] ?? SEQUENCER_BANKS))));
  function setRange(n: number) {
    module.params['range'] = Math.min(SEQUENCER_BANKS, Math.max(1, n));
  }

  function setLen(n: number) {
    module.params[lenParam(bank)] = Math.min(SEQUENCER_STEPS, Math.max(1, n));
  }

  function copy() {
    bankClipboard.steps = readBank(module.params, bank);
    bankClipboard.from = bank;
  }

  function paste() {
    if (bankClipboard.steps) copyBankValues(module.params, bankClipboard.steps, bank);
  }
</script>

<div class="banks" role="radiogroup" aria-label="Pattern">
  <span class="caption">Pattern</span>
  {#each BANKS as b (b)}
    <button
      type="button"
      role="radio"
      class="bank"
      class:selected={b === bank}
      class:playing={b === playing}
      aria-checked={b === bank}
      style:--bank-color={bankColor(b)}
      style:--bank-bg={bankColor(b, 30, 0.45)}
      style:--bank-dim={bankColor(b, 26, 0.3)}
      title={patterned ? `Edit pattern ${bankLetter(b)}; the pattern input shifts which one plays` : `Play and edit pattern ${bankLetter(b)}`}
      onclick={() => (module.params['bank'] = b)}
    >
      {bankLetter(b)}
    </button>
  {/each}
  <button type="button" class="btn" title={`Copy pattern ${bankLetter(bank)}`} onclick={copy}>Copy</button>
  <button
    type="button"
    class="btn"
    disabled={!bankClipboard.steps}
    title={bankClipboard.steps ? `Paste the copied pattern ${bankLetter(bankClipboard.from)} into pattern ${bankLetter(bank)}` : 'Copy a pattern first'}
    onclick={paste}
  >
    Paste
  </button>
</div>

<div class="length">
  <span class="caption">Length</span>
  <button type="button" class="btn small" disabled={len <= 1} title="Shorter pattern" aria-label="Shorter pattern" onclick={() => setLen(len - 1)}>−</button>
  <span class="len-value" aria-live="polite">{len}</span>
  <button type="button" class="btn small" disabled={len >= SEQUENCER_STEPS} title="Longer pattern" aria-label="Longer pattern" onclick={() => setLen(len + 1)}>+</button>
  <span class="spacer"></span>
  <span class="caption auto" class:dim={!patterned} title="How many patterns the pattern input spans, counted from the chosen one">Pattern mod range</span>
  <button type="button" class="btn small" disabled={range <= 1} title="Pattern mod range: fewer patterns" aria-label="Pattern mod range: fewer patterns" onclick={() => setRange(range - 1)}>−</button>
  <span class="len-value" class:dim={!patterned} aria-live="polite">{range}</span>
  <button type="button" class="btn small" disabled={range >= SEQUENCER_BANKS} title="Pattern mod range: more patterns" aria-label="Pattern mod range: more patterns" onclick={() => setRange(range + 1)}>+</button>
</div>

<div class="tabs">
  <Segmented bind:value={tab} options={TABS} label="Lane" signal="pitch" fill />
</div>

<div class="steps">
  {#each STEPS as n (n)}
    {@const onId = stepParam(bank, 'on', n)}
    {@const on = (module.params[onId] ?? 0) >= 0.5}
    <div class="step" class:off={!on} class:beyond={n > len} class:current={current === n}>
      <!-- The lane on top follows the tab; the gate switch below is always there, so every tab shows which steps play. -->
      <div class="lane" class:off={!on && tab !== 'notes'}>
        {#if tab === 'notes'}
          <ParamKnob {module} {def} param={stepParam(bank, 'pitch', n)} size="lg" />
        {:else if tab === 'mod'}
          <ParamSlider {module} {def} param={stepParam(bank, 'mod', n)} label={String(n)} signal="cv" height={68} />
        {:else}
          <ParamSlider {module} {def} param={stepParam(bank, 'chance', n)} label={String(n)} signal="gate" height={68} />
        {/if}
      </div>
      <Toggle
        pressed={on}
        label={on ? 'On' : 'Off'}
        title={current === n ? `Step ${n} on/off (playing now)` : `Step ${n} on/off`}
        tone="gate"
        onchange={(p) => (module.params[onId] = p ? 1 : 0)}
      />
    </div>
  {/each}
</div>

<style>
  .banks {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-bottom: 4px;
  }
  .caption {
    flex: none;
    width: 58px;
    color: var(--text-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-bold);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  /* Each pattern keeps its own colour. */
  .bank {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 22px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: var(--bank-dim);
    color: var(--bank-color);
    font-size: var(--text-xs);
    font-weight: var(--weight-bold);
    cursor: pointer;
  }
  .bank:hover {
    background: var(--bank-bg);
  }
  /* The pattern being edited: outlined. */
  .bank.selected {
    border-color: var(--bank-color);
    background: var(--bank-bg);
    color: var(--text-strong);
  }
  /* The pattern that plays now, when the pattern input moves it away from the one being edited. */
  .bank.playing::after {
    content: '';
    position: absolute;
    bottom: 2px;
    width: 10px;
    height: 3px;
    border-radius: 2px;
    background: var(--bank-color);
  }
  .btn {
    flex: 1;
    min-width: 46px;
    height: 22px;
    padding: 0 6px;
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
  .length {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-bottom: 4px;
  }
  .btn.small {
    flex: none;
    min-width: 0;
    width: 30px;
    padding: 0;
  }
  .len-value {
    width: 30px;
    text-align: center;
    color: var(--text-strong);
    font-size: var(--text-sm);
    font-weight: var(--weight-bold);
  }
  /* A caption that is wider than the standard label column. */
  .caption.auto {
    width: auto;
    white-space: nowrap;
    margin-right: 4px;
  }
  .spacer {
    flex: 1;
  }
  .dim {
    opacity: 0.45;
  }
  /* Steps after the pattern's end never play. */
  .step.beyond {
    opacity: 0.35;
  }
  .tabs {
    margin-bottom: var(--space-2);
  }
  .steps {
    display: flex;
    justify-content: space-between;
  }
  .step {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    width: 52px;
  }
  .step :global(.toggle) {
    width: 34px;
  }
  /* The lane (knob or slider) takes the same room on every tab; the gate switch sits below it. */
  .lane {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 103px;
  }
  /* The step that plays now: a ring around its gate switch. */
  .step.current :global(.toggle) {
    outline: 2px solid var(--signal-pitch);
    outline-offset: 1px;
  }
  .lane.off {
    opacity: 0.45;
  }
  .step.off :global(.knob) {
    opacity: 0.45;
  }
</style>
