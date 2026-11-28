<script lang="ts">
  import ParamKnob from '../ParamKnob.svelte';
  import type { ModulePanelProps } from '../types';

  let { module, def }: ModulePanelProps = $props();
</script>

<div class="knobs">
  <ParamKnob {module} {def} param="white" compact />
  <ParamKnob {module} {def} param="pink" compact />
  <ParamKnob {module} {def} param="brown" compact />
</div>

<style>
  .knobs {
    display: grid;
    justify-items: center;
    grid-template-columns: repeat(3, 1fr);
  }
</style>
