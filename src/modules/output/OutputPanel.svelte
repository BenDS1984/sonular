<script lang="ts">
  import Meter from '../../ui/components/Meter.svelte';
  import ParamKnob from '../ParamKnob.svelte';
  import { meterValue } from '../../engine/engine.svelte';
  import type { ModulePanelProps } from '../types';

  let { module, def }: ModulePanelProps = $props();

  // The scale between the two meters, on the same −60 … +6 dB range as the bars.
  const METER_HEIGHT = 160;
  const MIN_DB = -60;
  const MAX_DB = 6;
  const MARKS = [0, -12, -24, -36, -48];
  const markY = (db: number) => ((db - MIN_DB) / (MAX_DB - MIN_DB)) * METER_HEIGHT;
</script>

<div class="output">
  <div class="meters">
    <Meter level={meterValue(module.id, 'meterL')} height={METER_HEIGHT} width={10} label="Output left" />
    <div class="dbscale" style:height={`${METER_HEIGHT}px`} aria-hidden="true">
      {#each MARKS as db (db)}
        <span class="mark" style:bottom={`${markY(db)}px`}>{db === 0 ? '0' : String(db).replace('-', '−')}</span>
      {/each}
    </div>
    <Meter level={meterValue(module.id, 'meterR')} height={METER_HEIGHT} width={10} label="Output right" />
  </div>
  <ParamKnob {module} {def} param="volume" size="lg" />
</div>

<style>
  .output {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-3);
  }
  .meters {
    display: flex;
    align-items: flex-start;
    gap: 4px;
    /* Nothing above: the module centres its controls between header and jacks itself. */
    padding: 0 0 var(--space-2);
  }
  /* The clip LED (5 px) and its gap (3 px) sit above each bar: the scale starts level with the bar. */
  .dbscale {
    position: relative;
    width: 24px;
    margin-top: 8px;
  }
  .mark {
    position: absolute;
    left: 0;
    right: 0;
    text-align: center;
    transform: translateY(50%);
    color: var(--text-muted);
    font-family: var(--font-mono);
    font-size: 9px;
    line-height: 1;
  }
</style>
