<!--
  Vertical peak meter on a dB scale (−60 dB … +6 dB), or on the fader's scale (`faderScale`) when it
  stands next to a fader, so the fader's numbers apply to the meter too.
  `level` is a linear peak amplitude (1.0 = 0 dBFS), fed by the caller every frame.
  Shows a peak-hold line and a latching clip LED. A click anywhere on the meter resets its LED; a
  Shift-click or double-click resets the LEDs of all meters in the same module.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { smoothed } from '../smoothed.svelte';
  import { dbToPos as faderDbToPos } from '../faderScale';

  interface Props {
    level: number;
    height?: number;
    width?: number;
    label?: string;
    faderScale?: boolean;
    /** Clip lamp state; bind it to share a reset between meters (e.g. left and right). */
    clipped?: boolean;
    /** Called when the clip lamp is clicked, after it is cleared. */
    onresetclip?: () => void;
  }

  let {
    level,
    height = 80,
    width = 6,
    label = '',
    faderScale = false,
    clipped = $bindable(false),
    onresetclip,
  }: Props = $props();

  const RESET_EVENT = 'sonular-clip-reset';
  let root: HTMLDivElement | undefined = $state();
  /** The module panel this meter sits in (the meters of one module are reset together). */
  const host = () => root?.closest('[role="group"]') ?? null;

  function resetAll() {
    const h = host();
    if (h) h.dispatchEvent(new CustomEvent(RESET_EVENT));
    else clipped = false;
  }

  function onclick(e: MouseEvent) {
    if (e.shiftKey) resetAll();
    else {
      clipped = false;
      onresetclip?.();
    }
  }

  $effect(() => {
    const h = host();
    if (!h) return;
    const reset = () => (clipped = false);
    h.addEventListener(RESET_EVENT, reset);
    return () => h.removeEventListener(RESET_EVENT, reset);
  });

  const MIN_DB = -60;
  const MAX_DB = 6;
  const HOLD_MS = 1000;
  const HOLD_DECAY = 0.94;

  function dbToPos(db: number): number {
    if (faderScale) return faderDbToPos(db);
    return Math.min(1, Math.max(0, (db - MIN_DB) / (MAX_DB - MIN_DB)));
  }
  function gainToPos(gain: number): number {
    return gain <= 1e-6 ? 0 : dbToPos(20 * Math.log10(gain));
  }

  let hold = $state(0);
  let holdAt = 0;
  let decayFrame = 0;

  // Peak hold must keep falling even when `level` stops changing (e.g. silence),
  // so the decay runs on its own animation frame until it reaches the level.
  function decay() {
    decayFrame = 0;
    if (performance.now() - holdAt > HOLD_MS) hold = Math.max(level, hold * HOLD_DECAY);
    if (hold <= 1e-6) hold = 0;
    if (hold > level) decayFrame = requestAnimationFrame(decay);
  }

  $effect(() => {
    const l = level;
    untrack(() => {
      if (l >= hold) {
        hold = l;
        holdAt = performance.now();
      } else if (!decayFrame) {
        decayFrame = requestAnimationFrame(decay);
      }
      if (l > 1) clipped = true;
    });
  });

  $effect(() => () => cancelAnimationFrame(decayFrame));

  // The bar falls back gradually (the peak hold above keeps the true peaks).
  const shown = smoothed(() => level, 0.1);
  const fill = $derived(gainToPos(shown.value));
  const holdPos = $derived(gainToPos(hold));
  // Colour zones: green below −12 dB, yellow up to 0 dB, red above.
  const warnStop = `${(dbToPos(-12) * 100).toFixed(1)}%`;
  const clipStop = `${(dbToPos(0) * 100).toFixed(1)}%`;
  const zeroDbFromBottom = `${(dbToPos(0) * 100).toFixed(1)}%`;
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (the clip LED button inside is the keyboard way) -->
<div class="meter" title={label} bind:this={root} {onclick} ondblclick={resetAll}>
  <button
    class="clip"
    class:on={clipped}
    type="button"
    title={clipped ? 'Clipped: click to reset (Shift-click or double-click resets all meters of this module)' : 'Clip indicator'}
    aria-label="Reset clip indicator"
  ></button>
  <div
    class="bar lcd small"
    style:height={`${height}px`}
    style:width={`${width}px`}
    style:--warn-stop={warnStop}
    style:--clip-stop={clipStop}
  >
    <div class="lit" style:clip-path={`inset(${((1 - fill) * 100).toFixed(2)}% 0 0 0)`}></div>
    <div class="zero" style:bottom={zeroDbFromBottom}></div>
    {#if holdPos > 0}
      <div class="hold" style:bottom={`calc(${(holdPos * 100).toFixed(2)}% - 1px)`}></div>
    {/if}
  </div>
</div>

<style>
  /* The whole meter is a button for its clip LED: padding makes the target generous, the negative margin keeps the layout. */
  .meter {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    padding: 6px 6px 4px;
    margin: -6px -6px -4px;
    cursor: pointer;
  }
  .clip {
    width: 10px;
    height: 5px;
    padding: 0;
    border: 0;
    border-radius: 2px;
    background: var(--border-default);
    cursor: pointer;
  }
  /* A larger invisible click area around the small lamp. */
  .clip {
    position: relative;
  }
  .clip::after {
    content: '';
    position: absolute;
    inset: -6px -5px -4px;
  }
  .clip.on {
    background: var(--meter-high);
  }
  .bar {
    position: relative;
    background: var(--surface-inset);
    border-radius: 3px;
    overflow: hidden;
  }
  .lit {
    position: absolute;
    inset: 0;
    background: linear-gradient(
      to top,
      var(--meter-low) 0%,
      var(--meter-low) var(--warn-stop),
      var(--meter-mid) var(--warn-stop),
      var(--meter-mid) var(--clip-stop),
      var(--meter-high) var(--clip-stop)
    );
  }
  .zero {
    position: absolute;
    left: 0;
    right: 0;
    height: 1px;
    background: rgb(255 255 255 / 0.18);
  }
  .hold {
    position: absolute;
    left: 0;
    right: 0;
    height: 2px;
    background: var(--text-strong);
    opacity: 0.8;
  }
</style>
