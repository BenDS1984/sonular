<script lang="ts">
  import ParamKnob from '../ParamKnob.svelte';
  import type { ModulePanelProps } from '../types';

  let { module, def }: ModulePanelProps = $props();
</script>

<div class="knobs">
  <ParamKnob {module} {def} param="size" compact />
  <ParamKnob {module} {def} param="predelay" compact />
  <ParamKnob {module} {def} param="damping" compact />
  <ParamKnob {module} {def} param="mix" compact />
</div>

<div class="eq-title">EQ</div>
<div class="knobs">
  <ParamKnob {module} {def} param="lowcut" compact />
  <ParamKnob {module} {def} param="highcut" compact />
</div>

<style>
  .eq-title {
    margin: var(--space-2) 0;
    padding-top: var(--space-2);
    border-top: 1px solid var(--line, rgba(255, 255, 255, 0.12));
    text-align: center;
    font-size: 10px;
    letter-spacing: 0.08em;
    opacity: 0.6;
  }
  .knobs {
    display: grid;
    /* Two rows of two knobs, naming under the knob. */
    grid-template-columns: repeat(2, 1fr);
    justify-items: center;
    row-gap: var(--space-2);
  }
</style>
