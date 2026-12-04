<script lang="ts">
  import Toggle from '../../ui/components/Toggle.svelte';
  import { engineState, meterValue } from '../../engine/engine.svelte';
  import { patch, activePatch } from '../../patch/patch.svelte';
  import Segmented from '../../ui/components/Segmented.svelte';
  import { showOnTimeline } from '../../ui/focus.svelte';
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
  // Who decides what plays: the timeline (when this sequencer has blocks and the patch is not
  // Free), or the pattern chosen here.
  const owner = $derived(activePatch());
  const hasBlocks = $derived(!owner.free && owner.clips.some((c) => c.module === module.id));
  // The pattern that plays now (-1: none, or only the one being edited).
  const playing = $derived(engineState.playing && (patterned || hasBlocks) ? Math.round(meterValue(module.id, 'pattern')) : -1);
  const status = $derived.by(() => {
    if (owner.free) return { kind: 'free', text: `Free: plays pattern ${bankLetter(playing >= 0 ? playing : bank)}` };
    if (!hasBlocks) return { kind: 'silent', text: 'Timeline: silent (no blocks). Put the patch in Free to play on its own' };
    if (!engineState.playing) return { kind: 'follows', text: 'Timeline: plays its blocks' };
    if (playing >= 0) return { kind: 'timeline', text: `Timeline: plays pattern ${bankLetter(playing)}` };
    return { kind: 'silent', text: 'Timeline: silent here (no block)' };
  });
  const current = $derived(Math.round(meterValue(module.id, 'step')));

  const running = $derived((module.params['run'] ?? 1) >= 0.5);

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
      title={hasBlocks ? `Edit pattern ${bankLetter(b)}${b === playing ? ' (playing now)' : ''}` : patterned ? `Edit pattern ${bankLetter(b)}; the pattern input shifts which one plays` : `Play and edit pattern ${bankLetter(b)}`}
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
  <Toggle
    pressed={!running}
    label={running ? 'Stop' : 'Start'}
    title={running ? 'Stop the sequencer; the next start begins at step 1' : 'Start the sequencer'}
    tone="start"
    onchange={(p) => (module.params['run'] = p ? 0 : 1)}
  />
  <span class="spacer"></span>
  <span class="caption">Length</span>
  <button type="button" class="btn small" disabled={len <= 1} title="Shorter pattern" aria-label="Shorter pattern" onclick={() => setLen(len - 1)}>−</button>
  <span class="len-value" aria-live="polite">{len}</span>
  <button type="button" class="btn small" disabled={len >= SEQUENCER_STEPS} title="Longer pattern" aria-label="Longer pattern" onclick={() => setLen(len + 1)}>+</button>
</div>

<div class="tabs">
  <Segmented bind:value={tab} options={TABS} label="Lane" signal="pitch" fill />
</div>

<button
  type="button"
  class="status {status.kind}"
  style:--bank-color={bankColor(playing >= 0 && (status.kind === 'timeline' || status.kind === 'free') ? playing : bank)}
  title="Show this sequencer on the timeline"
  onclick={() => showOnTimeline(owner.id, module.id)}
>
  <span class="status-dot" aria-hidden="true"></span>
  <span class="status-text">{status.text}</span>
  <span class="status-link">Timeline ↗</span>
</button>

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
  .status {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    height: 20px;
    margin-bottom: var(--space-2);
    padding: 0 6px;
    border: 0;
    border-radius: var(--radius-sm);
    background: rgb(255 255 255 / 0.04);
    color: var(--text-muted);
    font-size: var(--text-xs);
    text-align: left;
    cursor: pointer;
  }
  .status:hover {
    background: rgb(255 255 255 / 0.09);
    color: var(--text-default);
  }
  .status-dot {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--text-muted);
  }
  .status.timeline,
  .status.own,
  .status.follows {
    color: var(--text-default);
  }
  .status.timeline .status-dot {
    background: var(--bank-color);
  }
  .status.own .status-dot {
    background: var(--bank-color);
  }
  .status.free .status-dot {
    background: var(--border-focus);
  }
  .status-text {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .status-link {
    flex: none;
    opacity: 0.7;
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
  .length :global(.toggle) {
    width: 64px;
  }
  /* The − value + group spans exactly Copy and Paste above: from Copy's left edge to Paste's right edge. */
  .btn.small {
    flex: none;
    min-width: 0;
    width: 33px;
    padding: 0;
  }
  .len-value {
    width: 30px;
    text-align: center;
    color: var(--text-strong);
    font-size: var(--text-sm);
    font-weight: var(--weight-bold);
  }
  .spacer {
    flex: 1;
  }
  /* Steps after the pattern's end never play. */
  .step.beyond {
    opacity: 0.35;
  }
  /* The tabs are as tall as the buttons above and use the same 4px gap, with no inset frame, so their edges line up. */
  .tabs {
    margin-bottom: var(--space-2);
  }
  .tabs :global(.segmented) {
    gap: 4px;
    padding: 0;
    background: none;
  }
  .tabs :global(.segmented button) {
    height: 22px;
    border-color: var(--border-strong);
    background: var(--surface-control);
  }
  .tabs :global(.segmented button.selected) {
    background: var(--seg-accent-bg);
    border-color: var(--seg-accent);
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
