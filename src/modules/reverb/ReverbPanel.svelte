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

<style>
  .knobs {
    display: grid;
    /* Two rows of two knobs, naming under the knob. */
    grid-template-columns: repeat(2, 1fr);
    justify-items: center;
    row-gap: var(--space-2);
  }
</style>
