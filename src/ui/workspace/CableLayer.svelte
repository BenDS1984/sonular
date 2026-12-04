<!--
  All cables, drawn above the modules in canvas coordinates.

  Each cable also has a wide invisible hit path for hovering and selecting, but that lives in a
  second layer *below* the modules: wherever a cable crosses a module, the module's knobs,
  buttons and jacks work as if the cable were not there. Cables are picked up where they run
  over empty canvas. Pressing on a cable end that sits on a jack starts a jack drag.

  Cables can be hidden (they stay connected; a cable being dragged is still shown) or drawn more
  transparent; the cable pointed at or selected is always fully shown (prefs).
-->
<script lang="ts">
  import { canvasState, moduleLayer, patch } from '../../patch/patch.svelte';
  import { cablePath } from '../../patch/geometry';
  import { cableEnds, groupOf } from '../../patch/groups';
  import { getDefinition } from '../../modules/registry';
  import type { Cable } from '../../patch/types';
  import type { SignalType } from '../signals';
  import { interaction, portPosition } from './interaction.svelte';
  import { prefs } from '../prefs.svelte';

  interface Props {
    /** Called when a press on a cable actually lands on a jack underneath it. */
    onjackpointerdown: (jack: HTMLElement, e: PointerEvent) => void;
  }

  let { onjackpointerdown }: Props = $props();

  let hovered = $state<string | null>(null);

  function signalOf(c: Cable): SignalType {
    const m = patch.modules.find((x) => x.id === c.from.module);
    const def = m && getDefinition(m.type);
    return def?.outputs.find((p) => p.id === c.from.port)?.signal ?? 'audio';
  }

  // The cables of the selected module are drawn last, so they lie on top of all the other cables.
  const frontIds = $derived.by(() => {
    const sel = canvasState.selection;
    return sel?.kind === 'module' ? [sel.id] : sel?.kind === 'modules' ? sel.ids : [];
  });
  const inFront = (c: Cable) => frontIds.includes(c.from.module) || frontIds.includes(c.to.module);

  const drawn = $derived.by(() => {
    // Looked up once for all cables: the rectangle, the layer and the hidden state of each module.
    const mods = patch.modules;
    const rects = new Map<string, Rect>();
    const layers = new Map<string, number>();
    const hidden = new Set<string>();
    for (const m of mods) {
      rects.set(m.id, rectOf(m));
      layers.set(m.id, moduleLayer(m.id));
      if (groupOf(patch, m.id)?.collapsed) hidden.add(m.id);
    }
    const ctx: Covering = { mods, rects, layers, hidden };
    return [...patch.cables.filter((c) => !inFront(c)), ...patch.cables.filter(inFront)].flatMap((c) => {
      // In a collapsed group the modules are hidden: cables inside it are not drawn and cables
      // that come in or go out attach to the group's bar.
      const ends = cableEnds(patch, canvasState.moduleSizes, c, portPosition);
      if (!ends) return [];
      // The box the cable stays inside (its curve sags below the ends by at most 140): the mask only needs to cover that.
      const box: Rect = {
        x: Math.min(ends.a.x, ends.b.x) - 8,
        y: Math.min(ends.a.y, ends.b.y) - 8,
        w: Math.abs(ends.b.x - ends.a.x) + 16,
        h: Math.abs(ends.b.y - ends.a.y) + 140 + 16,
      };
      return [{ cable: c, d: cablePath(ends.a, ends.b), signal: signalOf(c), covers: coversOf(c, box, ctx), box }];
    });
  });

  type Rect = { x: number; y: number; w: number; h: number };
  type Covering = {
    mods: readonly { id: string }[];
    rects: Map<string, Rect>;
    layers: Map<string, number>;
    hidden: Set<string>;
  };
  const rectOf = (m: { id: string; type: string; x: number; y: number }): Rect => {
    const s = canvasState.moduleSizes[m.id] ?? { w: getDefinition(m.type)?.width ?? 200, h: 240 };
    return { x: m.x, y: m.y, w: s.w, h: s.h };
  };
  const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

  /**
   * The cable belongs to the modules at its ends. A module that lies in front of one of them and covers it
   * (e.g. the selected module, which is raised) hides the cable where it passes over it: the cable runs on
   * underneath, and shows again where it leaves the module's edge.
   */
  function coversOf(c: Cable, box: Rect, ctx: Covering): Rect[] {
    const ends = [c.from.module, c.to.module];
    const out: Rect[] = [];
    for (const n of ctx.mods) {
      if (ends.includes(n.id) || ctx.hidden.has(n.id)) continue;
      const rn = ctx.rects.get(n.id)!;
      if (!overlaps(rn, box)) continue; // not over this cable at all
      const layer = ctx.layers.get(n.id)!;
      for (const id of ends) {
        const re = ctx.rects.get(id);
        if (re && layer > ctx.layers.get(id)! && overlaps(rn, re)) {
          out.push(rn);
          break;
        }
      }
    }
    return out;
  }

  const dragPath = $derived.by(() => {
    const drag = interaction.cable;
    if (!drag) return null;
    const fixed = portPosition(drag.fixed);
    if (!fixed) return null;
    const loose = drag.target ? (portPosition(drag.target) ?? drag.pointer) : drag.pointer;
    return drag.fixedKind === 'out' ? cablePath(fixed, loose) : cablePath(loose, fixed);
  });

  function onpointerdown(e: PointerEvent, cable: Cable) {
    if (e.button !== 0) return;
    // Cable ends overlap their jacks; if a jack is under the pointer, treat it as a jack press.
    const jack = document
      .elementsFromPoint(e.clientX, e.clientY)
      .find((el): el is HTMLElement => el instanceof HTMLElement && el.dataset.port !== undefined);
    e.stopPropagation();
    if (jack) {
      onjackpointerdown(jack, e);
      return;
    }
    canvasState.selection = { kind: 'cable', id: cable.id };
  }
</script>

<svg class="cables hits" aria-hidden="true">
  {#each prefs.cablesVisible ? drawn : [] as { cable, d } (cable.id)}
    <path
      class="hit"
      {d}
      role="presentation"
      onpointerenter={() => (hovered = cable.id)}
      onpointerleave={() => (hovered = null)}
      onpointerdown={(e) => onpointerdown(e, cable)}
    />
  {/each}
</svg>

<svg class="cables" aria-hidden="true">
  {#each prefs.cablesVisible ? drawn : [] as { cable, d, signal, covers, box } (cable.id)}
    {#if covers.length}
      <mask id={`cable-mask-${cable.id}`} maskUnits="userSpaceOnUse" x={box.x} y={box.y} width={box.w} height={box.h}>
        <rect x={box.x} y={box.y} width={box.w} height={box.h} fill="white" />
        {#each covers as r, i (i)}
          <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="black" />
        {/each}
      </mask>
    {/if}
    {@const selected = canvasState.selection?.kind === 'cable' && canvasState.selection.id === cable.id}
    {@const full = selected || hovered === cable.id}
    <g
      class="cable"
      class:hover={hovered === cable.id}
      class:selected
      style:--cable-color={`var(--signal-${signal})`}
      opacity={full ? 1 : prefs.cableOpacity}
      mask={covers.length ? `url(#cable-mask-${cable.id})` : undefined}
    >
      <path class="shadow" {d} />
      <path class="line" {d} />
    </g>
  {/each}
  {#if dragPath && interaction.cable}
    <g class="cable dragging" style:--cable-color={`var(--signal-${interaction.cable.signal})`}>
      <path class="shadow" d={dragPath} />
      <path class="line" d={dragPath} />
    </g>
  {/if}
</svg>

<style>
  .cables {
    position: absolute;
    left: 0;
    top: 0;
    width: 1px;
    height: 1px;
    overflow: visible;
    pointer-events: none;
    z-index: 100000;
  }
  /* Below every module (they stack from z-index 0), above the empty canvas. */
  .cables.hits {
    z-index: -1;
  }
  path {
    fill: none;
    stroke-linecap: round;
  }
  .shadow {
    stroke: var(--shadow-cable);
    stroke-width: 7;
    transform: translateY(2px);
  }
  .line {
    stroke: var(--cable-color);
    stroke-width: 4;
    opacity: 0.88;
    transition: opacity var(--duration-fast) var(--ease-out);
  }
  .hit {
    stroke: transparent;
    stroke-width: 16;
    pointer-events: stroke;
    cursor: pointer;
  }
  .cable.hover .line,
  .cable.dragging .line {
    opacity: 1;
  }
  .cable.selected .line {
    opacity: 1;
    stroke-width: 5.5;
  }
  .cable.selected .shadow {
    stroke: color-mix(in srgb, var(--cable-color) 35%, transparent);
    stroke-width: 11;
    transform: none;
  }
</style>
