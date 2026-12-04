<script lang="ts">
  import WaveDisplay from '../../ui/components/WaveDisplay.svelte';
  import { WAVEFORM_OPTIONS } from '../../ui/waveform';
  import { meterValue } from '../../engine/engine.svelte';
  import { MOD_METER_OFFSET } from '../../engine/core/types';
  import ParamKnob from '../ParamKnob.svelte';
  import type { ModulePanelProps } from '../types';
  import { setControl, shownValue } from '../../ui/automation.svelte';

  let { module, def }: ModulePanelProps = $props();

  // The waveform follows its automation, like the knobs.
  const waveIndex = $derived(Math.max(0, Math.min(WAVEFORM_OPTIONS.length - 1, Math.round(shownValue(module, 'wave')))));
  const wave = $derived(WAVEFORM_OPTIONS[waveIndex]!.value);
  /** Only the square has a width. */
  const isSquare = $derived(wave === 'square');
  /** The width as heard: the knob, or while the width input moves it, the value the engine reports. */
  const heardWidth = $derived(meterValue(module.id, 'mod.pw'));
  const pulseWidth = $derived(heardWidth > 0 ? heardWidth - MOD_METER_OFFSET : (module.params.pw ?? 0.5));
</script>

<div class="osc">
  <!-- One screen: the wave, with the wave choice on it along the top. -->
  <div class="screenbox lcd">
    <div class="screen">
      <WaveDisplay {wave} {pulseWidth} amplitude={0.7 / 0.8} height={54} bare />
      <div class="bar">
        <div class="choice" role="radiogroup" aria-label="Waveform">
          {#each WAVEFORM_OPTIONS as opt (opt.value)}
            <button
              type="button"
              role="radio"
              aria-checked={opt.value === wave}
              class:selected={opt.value === wave}
              title={opt.title}
              onclick={() => setControl(module, 'wave', WAVEFORM_OPTIONS.findIndex((o) => o.value === opt.value))}
            >
              {opt.label}
            </button>
          {/each}
        </div>
      </div>
    </div>
  </div>
  <div class="knobs">
    <ParamKnob {module} {def} param="tune" compact />
    <ParamKnob {module} {def} param="fine" compact />
    <ParamKnob {module} {def} param="pw" compact disabled={!isSquare} />
    <ParamKnob {module} {def} param="fm" compact />
  </div>
</div>

<style>
  .osc {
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
    position: relative;
    height: 78px;
    /* Room at the top for the wave choice. */
    padding-top: 24px;
    box-sizing: border-box;
  }
  /* The wave choice: a thin bar along the top, above the glass. */
  .bar {
    position: absolute;
    z-index: 1;
    inset: 3px 3px auto 3px;
    display: flex;
    justify-content: center;
  }
  .choice {
    display: flex;
    gap: 1px;
    height: 18px;
    padding: 1px;
    border-radius: 9px;
    background: rgb(12 13 16 / 0.72);
    box-shadow: inset 0 0 0 1px var(--border-subtle);
  }
  .choice button {
    width: 32px;
    height: 16px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 8px;
    background: transparent;
    color: var(--text-muted);
    font-size: var(--text-xs);
    cursor: pointer;
  }
  .choice button:hover {
    color: var(--text-default);
  }
  .choice button.selected {
    background: var(--signal-audio-bg);
    border-color: var(--signal-audio);
    color: var(--signal-audio-soft);
  }
  .knobs {
    display: grid;
    justify-items: center;
    grid-template-columns: repeat(2, 1fr);
    row-gap: var(--space-2);
  }
</style>
