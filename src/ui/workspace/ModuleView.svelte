<!--
  One module instance on the canvas: positions the panel, handles dragging by the header,
  and reports where its jacks are so cables can attach to them.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import ModulePanel from '../components/ModulePanel.svelte';
  import Port from '../components/Port.svelte';
  import { getDefinition } from '../../modules/registry';
  import { dropHint, frameRect, groupOf } from '../../patch/groups';
  import { addToGroup, canvasState, isHidden, moduleLayer, patch, raiseModule, removeFromGroup, removeModule, selectedModuleIds, selectModule } from '../../patch/patch.svelte';
  import { snap } from '../../patch/geometry';
  import { canRemove, isPortConnected } from '../../patch/operations';
  import type { ModuleInstance } from '../../patch/types';
  import { defaultTitle, moduleLabel, moduleTooltip, renameModule } from '../../patch/moduleNames';
  import { interaction, isValidTarget } from './interaction.svelte';
  import { startAutoPan } from './autoPan';
  import { moduleMenu } from './menuState.svelte';
  import { flash } from '../focus.svelte';
  import { observeSize } from '../sharedResize';

  interface Props {
    module: ModuleInstance;
  }

  let { module }: Props = $props();

  const def = $derived(getDefinition(module.type));
  const selected = $derived(
    (canvasState.selection?.kind === 'module' && canvasState.selection.id === module.id) ||
      (canvasState.selection?.kind === 'modules' && canvasState.selection.ids.includes(module.id)),
  );

  let root: HTMLDivElement | undefined = $state();

  // Measure jack centres relative to the module, in canvas pixels (undoing the zoom).
  function measure() {
    if (!root) return;
    const zoom = patch.view.zoom;
    const base = root.getBoundingClientRect();
    for (const jack of root.querySelectorAll<HTMLElement>('[data-port]')) {
      const r = jack.getBoundingClientRect();
      canvasState.portOffsets[`${module.id}:${jack.dataset.port}`] = {
        x: (r.left + r.width / 2 - base.left) / zoom,
        y: (r.top + r.height / 2 - base.top) / zoom,
      };
    }
    canvasState.moduleSizes[module.id] = { w: base.width / zoom, h: base.height / zoom };
  }

  $effect(() => {
    if (!root) return;
    return observeSize(root, measure);
  });

  // Opening another patch can keep a module's element as it was (same id, same size): then no size change is
  // reported, but the measurements were cleared. A new module object means: measure again.
  $effect(() => {
    void module;
    if (root) untrack(measure);
  });

  function onheaderpointerdown(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    // Dragging a module of a selected group moves the whole group; otherwise just this module.
    const sel = canvasState.selection;
    const inGroup = sel?.kind === 'modules' && sel.ids.includes(module.id);
    if (inGroup) raiseModule(module.id);
    else selectModule(module.id);
    const header = e.currentTarget as HTMLElement;
    header.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = module.x;
    const origY = module.y;
    const others = (inGroup ? sel.ids : [])
      .filter((id) => id !== module.id)
      .flatMap((id) => {
        const m = patch.modules.find((x) => x.id === id);
        return m ? [{ m, x: m.x, y: m.y }] : [];
      });
    let moved = false;
    // A single module can be dragged into a group or out of it (not while a whole group is moved).
    const single = !inGroup;
    const ownGroup = groupOf(patch, module.id);
    const startFrame = ownGroup ? frameRect(patch, ownGroup, canvasState.moduleSizes) : null;
    // Where the canvas was: when it scrolls along at an edge, the module keeps up with it.
    const viewX = patch.view.x;
    const viewY = patch.view.y;
    let last = { clientX: e.clientX, clientY: e.clientY };
    const place = () => {
      const zoom = patch.view.zoom;
      module.x = snap(origX + (last.clientX - startX - (patch.view.x - viewX)) / zoom);
      module.y = snap(origY + (last.clientY - startY - (patch.view.y - viewY)) / zoom);
      if (module.x !== origX || module.y !== origY) moved = true;
      for (const o of others) {
        o.m.x = o.x + module.x - origX;
        o.m.y = o.y + module.y - origY;
      }
      if (single) canvasState.groupHint = dropHint(patch, canvasState.moduleSizes, module.id, startFrame);
    };
    const pan = startAutoPan(() => header.closest<HTMLElement>('.workspace'), place);
    const move = (ev: PointerEvent) => {
      last = { clientX: ev.clientX, clientY: ev.clientY };
      place();
      pan.update(ev);
    };
    const up = () => {
      pan.stop();
      const hint = canvasState.groupHint;
      canvasState.groupHint = null;
      if (single && hint?.kind === 'in') addToGroup(hint.groupId, module.id);
      else if (single && hint?.kind === 'out') removeFromGroup(module.id);
      if (inGroup && !moved) selectModule(module.id); // a plain click inside a group selects just this one
      header.removeEventListener('pointermove', move);
      header.removeEventListener('pointerup', up);
      header.removeEventListener('pointercancel', up);
    };
    header.addEventListener('pointermove', move);
    header.addEventListener('pointerup', up);
    header.addEventListener('pointercancel', up);
  }

  const connected = (port: string, kind: 'in' | 'out') => isPortConnected(patch, { module: module.id, port }, kind);
  const target = (port: string, kind: 'in' | 'out') => isValidTarget({ module: module.id, port }, kind);
  /** Right-click on the header: select the module (unless it is in the selected group) and open the menu. */
  function oncontextmenu(e: MouseEvent) {
    e.preventDefault();
    if (!selected || canvasState.selection?.kind !== 'modules') selectModule(module.id);
    // Nothing to offer for the Output alone: it is never copied.
    const copyable = selectedModuleIds().some((id) => patch.modules.find((m) => m.id === id)?.type !== 'output');
    moduleMenu.open = copyable ? { x: e.clientX, y: e.clientY } : null;
  }

  const active = (port: string) =>
    interaction.cable?.target?.module === module.id && interaction.cable.target.port === port;
</script>

{#if def}
  <div
    class="module-view"
    class:hidden={isHidden(module.id)}
    class:flash={flash.module === module.id}
    bind:this={root}
    style:left={`${module.x}px`}
    style:top={`${module.y}px`}
    style:z-index={moduleLayer(module.id)}
    onpointerdown={() => {
      if (!selected || canvasState.selection?.kind !== 'modules') selectModule(module.id);
    }}
    role="group"
    aria-label={`${def.title} ${module.id}`}
  >
    <ModulePanel
      title={moduleLabel(def, module)}
      rename={module.type === 'output' ? undefined : {
        value: moduleLabel(def, module),
        placeholder: defaultTitle(def, module),
        tooltip: moduleTooltip(def, module),
        // The field starts with the name shown (like a group's); the unchanged default stays "no own name".
        onrename: (name) => renameModule(module, name === defaultTitle(def, module) ? '' : name),
      }}
      signal={def.signal}
      family={def.category}
      width={def.width}
      {selected}
      {onheaderpointerdown}
      onheadercontextmenu={oncontextmenu}
      minimized={!!module.minimized}
      onminimize={() => {
        module.minimized = !module.minimized;
        // Minimizing or expanding a module also selects it, and brings it to the front.
        selectModule(module.id);
      }}
      onremove={canRemove(patch, module.id) ? () => removeModule(module.id) : undefined}
    >
      <def.panel {module} {def} />
      {#snippet ports()}
        <div class="inputs" class:aligned={!!def.inputGroups} class:grid={!!def.inputsPerRow} style:--per-row={def.inputsPerRow}>
          {#each def.inputGroups ?? [def.inputs.map((p) => p.id)] as ids (ids.join())}
            <div class="group">
              {#each ids as id (id)}
                {@const p = def.inputs.find((i) => i.id === id)!}
                <Port
                  kind="in"
                  signal={p.signal}
                  label={p.label}
                  moduleId={module.id}
                  portId={p.id}
                  connected={connected(p.id, 'in')}
                  target={target(p.id, 'in')}
                  active={active(p.id)}
                />
              {/each}
            </div>
          {/each}
        </div>
        {#if def.portsAside}
          <div class="aside"><def.portsAside {module} {def} /></div>
        {/if}
        <div class="outs" class:aligned={!!def.outputsWidth} class:beside={!!def.inputsPerRow} style:width={def.outputsWidth ? `${def.outputsWidth}px` : undefined}>
        <div class="group" class:plate={def.outputs.length > 0}>
          {#each def.outputs as p (p.id)}
            <Port
              kind="out"
              signal={p.signal}
              label={p.label}
              moduleId={module.id}
              portId={p.id}
              connected={connected(p.id, 'out')}
              target={target(p.id, 'out')}
              active={active(p.id)}
            />
          {/each}
        </div>
        </div>
      {/snippet}
    </ModulePanel>
  </div>
{/if}

<style>
  .module-view {
    position: absolute;
    border-radius: var(--radius-md);
  }
  /* Lights up briefly after a jump from the timeline. */
  .module-view.flash {
    animation: flash 1.4s ease-out;
  }
  @keyframes flash {
    0%,
    40% {
      box-shadow: 0 0 0 3px var(--border-focus), 0 0 24px 4px var(--border-focus);
    }
    100% {
      box-shadow: 0 0 0 3px transparent, 0 0 24px 4px transparent;
    }
  }
  /* In a collapsed group: not seen, but still measured, so the cables know where the jacks are. */
  .module-view.hidden {
    visibility: hidden;
    pointer-events: none;
  }
  .inputs {
    display: flex;
    gap: var(--space-2);
  }
  /* With groups, each group takes an equal share and centres its jacks, like the columns of a panel above. */
  .inputs.aligned {
    flex: 1;
    gap: var(--space-2);
  }
  .inputs.aligned .group {
    flex: 1;
    justify-content: center;
  }
  /* Inputs in rows: each row's jacks keep the usual spacing, the outputs sit beside them, centred. */
  .inputs.grid {
    display: grid;
    grid-template-columns: repeat(var(--per-row), auto);
    gap: var(--space-2);
  }
  .inputs.grid .group {
    display: contents;
  }
  .aside {
    flex: 1;
    min-width: 0;
    align-self: center;
  }
  .outs.beside {
    align-self: center;
  }
  .outs.aligned {
    display: flex;
    justify-content: center;
    flex: none;
  }
  .group {
    display: flex;
    gap: var(--space-2);
  }
  /* Outputs sit on a darker plate, so inputs and outputs are told apart at a glance. */
  .plate {
    margin: -4px -6px -6px;
    padding: 4px 6px 6px;
    background: var(--surface-plate);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-recess);
  }
</style>
