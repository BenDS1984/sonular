<!--
  The timeline: one track per patch (in tab order and colour), with a row for each of the patch's
  sequencers. Each block on a sequencer's row plays one of the sequencer's patterns (A–H; banks in
  the data) while the song is inside the block, starting at step 1; it shows the pattern's letter
  in the pattern's tint.
  - row: double-click an empty part to add a one-bar block (it plays the pattern chosen on the
    sequencer); drag on an empty part to select the blocks in a box, across rows and patches
    (Shift adds to the selection); a click on an empty part clears the selection
  - block: click to select it, Shift+click to add it to the selection or take it out; drag to move
    all selected blocks (blocked, they jump together to the nearest place where all fit); drag its
    edges to resize; double-click to open its pattern; right-click for a menu
  - keys: Ctrl+A selects all blocks, Escape clears; on the selection, A–H choose the pattern,
    Delete removes, Ctrl+D copies right after it, Ctrl+C copies and Ctrl+V pastes at the playhead
    (on the same sequencers, at the first place from there where all fit)
  - audio clips: drag the name strip at the top to move them; over the waveform a dashed line shows
    where a cut would go, and a click there places the playhead (and selects the clip); the small
    handles in the top corners of the waveform drag a fade in or out (double-click: none), the fade's
    line bends it up or down (Ctrl+click: straight again; the waveform follows the fade), and the
    strip just under the name drags the clip's own volume up or down, the waveform growing and
    shrinking with it (double-click: 0 dB). S cuts the
    selected ones at the playhead (also in the right-click menu, which can cut at the dashed line);
    a clip dropped or moved onto other clips replaces the part under it; R (or the right-click
    menu) plays the selected clips backwards, and with Loop on a clip repeats its sample and can be
    made as long as wanted
  - ruler: click or drag to place the playhead (Play starts there; while playing it jumps)
  - the strip above the numbers holds the loop: drag it to move, drag its edges to resize, drag
    on an empty part to draw a new one, double-click it to switch it on or off
  - the End flag marks the end of the song; drag it to change the length
  - the − and + buttons zoom around the playhead; Ctrl + mouse wheel zooms around the pointer; the wheel scrolls (Shift: sideways)
  Dragging snaps to the grid (bar, beat or sixteenth, depending on the zoom); hold Alt to place
  freely on sixteenths.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { engineState, meterValueIn, setPlayhead, shownPosition, transportState } from '../../engine/engine.svelte';
import { setControl, shownValue } from '../automation.svelte';
import TrackLevel from '../components/TrackLevel.svelte';
  import { getDefinition } from '../../modules/registry';
  import { project } from '../../patch/patch.svelte';
  import { prefs } from '../prefs.svelte';
  import { CHANNEL_TYPE } from '../../patch/operations';
  import {
    addClip,
    BEATS_PER_BAR,
    freeRange,
    nearestGroupShift,
    nextClipId,
    clampBank,
    hasBanks,
    hasTimelineRow,
    MAX_BEATS,
    MIN_CLIP_LENGTH,
    removeClip,
    removeLane,
    addAutomation,
    laneOf,
    LANE_HEIGHT,
    laneHeight,
    setLaneHeight,
    songEnd,
  } from '../../patch/timeline';
  import { overrideKey, overrides } from '../../engine/overrides.svelte';
  import {
    addAudioTrack,
    audioFreeRange,
    duplicateAudioClip,
    maxAudioLength,
    removeAudioClip,
    removeAudioTrack,
    renameAudioTrack,
    audioTrackHeight,
    AUDIO_TRACK_HEIGHT,
    carveAudio,
    placeAudioClip,
    splitAudioClip,
    audioFades,
    audioFadeBends,
    setAudioFade,
    setAudioFadeBend,
    setAudioReverse,
    setAudioLoop,
    loopedPosition,
    audioGain,
    setAudioGain,
    gainToLinePosition,
    linePositionToGain,
    formatGainDb,
    secondsToBeats,
    setAudioTrackHeight,
    trimAudioStart,
  } from '../../patch/audioTracks';
  import type { AudioClip, AudioTrack, AutomationLane, Clip, Patch } from '../../patch/types';
  import { library, loadLibrary } from '../../samples/library.svelte';
  import { SAMPLE_DRAG_TYPE } from '../../samples/sampleFiles';
  import { sampleDrag } from '../browser/browserPanel.svelte';
  import { showToast } from '../toast.svelte';
  import TrackOverview from './TrackOverview.svelte';
  import GateLed from './GateLed.svelte';
import { waveColumns, waveShape } from '../../samples/waveform';
import { fadeGain, fadePower } from '../../engine/core/fadeCurve';
import { loadWaveform, waveformOf } from '../../samples/waveforms.svelte';
  import AutomationLaneRow from './AutomationLaneRow.svelte';
  import { placeMenu } from '../placeMenu';
  import { endDragLook, startDragLook } from '../dragLook';
  import {
    clearClipSelection,
    clipKey,
    clipSelection,
    isClipSelected,
    selectClip,
    setClipSelection,
    toggleClip,
  } from './clipSelection.svelte';
  import { blockClipboard } from './blockClipboard';
  import { bankColor } from '../../modules/sequencer/bankClipboard.svelte';
  import { BANK_FOLLOW, bankLetter } from '../../modules/sequencer/banks';
  import { channelColor } from '../channelColors';
  import EditableName from '../components/EditableName.svelte';
  import { flash, showModule } from '../focus.svelte';
  import { defaultTitle, moduleLabel, moduleTooltip, renameModule } from '../../patch/moduleNames';
  import {
    clampPpb,
    formatLength,
    formatPosition,
    formatTime,
    timeStep,
    labelEvery,
    showsBeats,
    showsSixteenths,
    snap,
    snapUnit,
    zoomAround,
  } from './timelineGeometry';
  import { timelineView } from './timelineScreen.svelte';

  /**
   * Every track starts with one line: the header (name, level, mute, solo) at the left, with the
   * empty band of the track at the right. A patch's sequencers each get their own row below it; an
   * audio track is one taller line, because its lane shows the waveform.
   */
  const PATCH_H = 36;
  const SEQ_H = 40;
  const LOOP_H = 14;
  const EDGE_PX = 6;
  /** Height of the strip with the "+ Audio track" button. */
  const ADD_H = 36;

  // The library tells which samples exist (waveforms, missing samples).
  void loadLibrary();

  // ---------- Lane heights: drag a lane's bottom edge, double-click it for the standard height ----------
  let laneResize: { patch: Patch; lane: AutomationLane; y0: number; h0: number } | null = $state(null);

  function onresizedown(e: PointerEvent, patch: Patch, lane: AutomationLane) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    laneResize = { patch, lane, y0: e.clientY, h0: laneHeight(patch, lane.module, lane.param) };
    startDragLook('ns-resize');
  }

  function onresizemove(e: PointerEvent) {
    if (!laneResize) return;
    const { patch, lane, y0, h0 } = laneResize;
    setLaneHeight(patch, lane.module, lane.param, h0 + e.clientY - y0);
  }

  function onresizeend() {
    if (laneResize) endDragLook();
    laneResize = null;
  }

  // ---------- Audio track heights: drag the bottom edge of a track, double-click it for the standard height ----------
  let audioResize: { track: AudioTrack; y0: number; h0: number } | null = $state(null);

  function onaudioresizedown(e: PointerEvent, track: AudioTrack) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    audioResize = { track, y0: e.clientY, h0: audioTrackHeight(track) };
    startDragLook('ns-resize');
  }

  function onaudioresizemove(e: PointerEvent) {
    if (audioResize) setAudioTrackHeight(audioResize.track, audioResize.h0 + e.clientY - audioResize.y0);
  }

  function onaudioresizeend() {
    if (audioResize) endDragLook();
    audioResize = null;
  }

  // ---------- Tracks ----------
  const tracks = $derived(
    project.patches.map((patch) => {
      const seqs = patch.modules.filter((m) => hasTimelineRow(getDefinition(m.type)));
      const rows = seqs.map((module, i) => {
        const def = getDefinition(module.type);
        return { module, def, label: moduleLabel(def, module), numbered: defaultTitle(def, module), index: i };
      });
      // Automation lanes, in module order, then in the order of the module's controls.
      const lanes = patch.lanes
        .map((lane) => {
          const mi = patch.modules.findIndex((m) => m.id === lane.module);
          const module = patch.modules[mi];
          const def = module && getDefinition(module.type);
          const pi = def ? def.params.findIndex((s) => s.id === lane.param) : -1;
          if (!module || !def || pi < 0) return null;
          return { lane, module, spec: def.params[pi]!, label: moduleLabel(def, module), order: mi * 1000 + pi };
        })
        .filter((l) => l !== null)
        .sort((a, b) => a.order - b.order);
      return { patch, rows, lanes };
    }),
  );

  // Right-click menu on a lane's name.
  let laneMenu: { x: number; y: number; patch: Patch; lane: AutomationLane } | null = $state(null);

  // "+ Automation" menu of a track: every control of the patch that can be automated, by module.
  // Sequencers are left out (their 128 step controls would bury the rest; right-click a step
  // knob to automate it).
  let addMenu: { x: number; y: number; above: number; patch: Patch } | null = $state(null);

  function automatableControls(patch: Patch) {
    return patch.modules
      .map((module) => {
        const def = getDefinition(module.type);
        if (!def || hasBanks(def)) return null;
        const params = def.params.filter((s) => s.automatable !== false);
        return params.length ? { module, label: moduleLabel(def, module), params } : null;
      })
      .filter((g) => g !== null);
  }

  function addLane(patch: Patch, moduleId: string, param: string, value: number) {
    addAutomation(patch, moduleId, param, value);
    delete timelineView.folded[patch.id];
    addMenu = null;
  }

  // ---------- Size, scroll and zoom ----------
  let body: HTMLDivElement | undefined = $state();
  let viewW = $state(0);
  const ppb = $derived(timelineView.ppb);
  /** End of the song: the End marker, or the end of the last block or clip when that is later. */
  const end = $derived(songEnd(project));
  const loop = $derived(project.timeline.loop);

  /** Width of the scrollable song area in beats: past the end, and at least the window. */
  const contentBeats = $derived(
    Math.min(MAX_BEATS, Math.max(end + 8 * BEATS_PER_BAR, loop.end + 4 * BEATS_PER_BAR, Math.ceil(viewW / ppb))),
  );
  const contentW = $derived(contentBeats * ppb);

  function onscroll() {
    if (!body) return;
    timelineView.scrollLeft = body.scrollLeft;
    timelineView.scrollTop = body.scrollTop;
  }

  // Restore the scroll position when the view opens again.
  $effect(() => {
    if (!body) return;
    untrack(() => {
      body!.scrollLeft = timelineView.scrollLeft;
      body!.scrollTop = timelineView.scrollTop;
    });
  });

  function zoomTo(factor: number, x = viewW / 2) {
    const z = zoomAround(timelineView.ppb, timelineView.scrollLeft, x, factor);
    timelineView.ppb = z.ppb;
    // Scroll once the content has its new width.
    requestAnimationFrame(() => {
      if (!body) return;
      body.scrollLeft = z.scrollLeft;
      onscroll();
    });
  }

  /**
   * The zoom buttons zoom around the playhead: it keeps its place on screen, or, when it is out
   * of view, ends up in the middle.
   */
  function zoomAtPlayhead(factor: number) {
    const x = shownBeat * timelineView.ppb - timelineView.scrollLeft;
    if (x >= 0 && x <= viewW) {
      zoomTo(factor, x);
      return;
    }
    const z = zoomAround(timelineView.ppb, timelineView.scrollLeft, 0, factor);
    timelineView.ppb = z.ppb;
    requestAnimationFrame(() => {
      if (!body) return;
      body.scrollLeft = Math.max(0, shownBeat * z.ppb - viewW / 2);
      onscroll();
    });
  }

  /**
   * Ctrl + wheel zooms around the pointer; the ruler scrolls sideways with the plain wheel. The
   * tracks scroll sideways with Shift + wheel or a sideways touchpad swipe (done here, as the
   * tracks area hides its sideways scrollbar).
   */
  function onwheel(e: WheelEvent, area: 'body' | 'ruler') {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const rect = body?.getBoundingClientRect();
      zoomTo(Math.exp(-e.deltaY * 0.0015), rect ? e.clientX - rect.left : viewW / 2);
    } else if (!body) {
      return;
    } else if (area === 'ruler' || e.shiftKey) {
      e.preventDefault();
      body.scrollLeft += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    } else if (e.deltaX !== 0) {
      body.scrollLeft += e.deltaX;
    }
  }

  /** Show a zoom and scroll position, as chosen in the overview at the bottom. */
  function setView(next: number, scrollLeft: number) {
    timelineView.ppb = clampPpb(next);
    requestAnimationFrame(() => {
      if (!body) return;
      body.scrollLeft = Math.max(0, scrollLeft);
      onscroll();
    });
  }

  /** Zoom so the whole song fits the window. */
  function fitSong() {
    timelineView.ppb = clampPpb((viewW - 24) / Math.max(BEATS_PER_BAR, end));
    requestAnimationFrame(() => {
      if (!body) return;
      body.scrollLeft = 0;
      onscroll();
    });
  }

  // ---------- The grid ----------
  const visibleBars = $derived.by(() => {
    const barPx = ppb * BEATS_PER_BAR;
    const every = labelEvery(ppb);
    const first = Math.floor(timelineView.scrollLeft / barPx / every) * every;
    const last = Math.min(contentBeats / BEATS_PER_BAR, Math.ceil((timelineView.scrollLeft + viewW) / barPx));
    const bars: number[] = [];
    for (let b = first; b <= last; b += every) bars.push(b);
    return bars;
  });

  /** The time labels at the bottom of the ruler (in seconds, spaced by zoom), for the part in view. */
  const visibleTimes = $derived.by(() => {
    const pxPerSecond = (ppb * project.tempo) / 60;
    const step = timeStep(pxPerSecond);
    const first = Math.floor(timelineView.scrollLeft / pxPerSecond / step);
    const last = Math.ceil((timelineView.scrollLeft + viewW) / pxPerSecond / step);
    const labels: { x: number; text: string }[] = [];
    for (let i = first; i <= last; i++) {
      const seconds = i * step;
      if (seconds * pxPerSecond > contentW) break;
      labels.push({ x: seconds * pxPerSecond, text: formatTime(seconds, step) });
    }
    return labels;
  });

  // ---------- Playhead ----------
  /** Where the playhead is drawn: the start position when stopped, the live position when playing. */
  let shownBeat = $state(0);
  /**
   * The position read out to screen readers: whole beats while playing, so the text does not
   * change with every frame (that costs time the audio needs).
   */
  const ariaBeat = $derived(engineState.playing ? Math.floor(shownBeat) : shownBeat);
  /** Latest position from the engine and when it arrived, to move smoothly between messages. */
  const anchor = { beat: 0, time: 0 };

  $effect(() => {
    void engineState.statsTick;
    if (!engineState.live) return;
    anchor.beat = engineState.beat;
    anchor.time = performance.now();
  });

  $effect(() => {
    if (!engineState.playing) {
      shownBeat = transportState.start;
      return;
    }
    let raf = 0;
    const frame = () => {
      if (!engineState.live) {
        // The engine has not started yet: wait at the start instead of running ahead.
        shownBeat = transportState.start;
        raf = requestAnimationFrame(frame);
        return;
      }
      const elapsed = Math.min(0.25, (performance.now() - anchor.time) / 1000);
      let b = anchor.beat + (elapsed * project.tempo) / 60;
      const l = project.timeline.loop;
      if (l.on && anchor.beat < l.end && b >= l.end) b -= l.end - l.start;
      b = shownPosition(b); // with the loop off the marker stops at the end (the sound plays on)
      shownBeat = b;
      follow(b);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  });

  /** While playing, turn the page when the playhead runs out of view (not while dragging, and only when following is on). */
  function follow(beat: number) {
    if (!prefs.followPlayhead || !body || drag || blockDrag) return;
    const x = beat * timelineView.ppb;
    const left = body.scrollLeft;
    if (x > left + body.clientWidth - 24 || x < left) {
      body.scrollLeft = Math.max(0, x - 24);
      onscroll();
    }
  }

  // ---------- Dragging in the ruler ----------
  type Drag =
    | { kind: 'playhead' }
    | { kind: 'end' }
    | { kind: 'loop-start' | 'loop-end' }
    | { kind: 'loop-move'; grab: number; length: number }
    | { kind: 'loop-new'; anchor: number };
  let drag: Drag | null = $state(null);
  let ruler: HTMLDivElement | undefined = $state();

  /** Beat under the pointer. */
  function beatAt(e: PointerEvent): number {
    const left = ruler?.getBoundingClientRect().left ?? 0;
    return Math.max(0, (e.clientX - left + timelineView.scrollLeft) / timelineView.ppb);
  }

  const unitFor = (e: PointerEvent) => (e.altKey ? 0.25 : snapUnit(timelineView.ppb));
  const near = (e: PointerEvent, beat: number) =>
    Math.abs(e.clientX - ((ruler?.getBoundingClientRect().left ?? 0) + beat * timelineView.ppb - timelineView.scrollLeft)) <=
    EDGE_PX;

  /** What a press at this spot of the ruler would grab, for the cursor and the drag. */
  function hit(e: PointerEvent): Drag['kind'] {
    const top = ruler?.getBoundingClientRect().top ?? 0;
    const inLoopStrip = e.clientY - top < LOOP_H;
    if (inLoopStrip) {
      if (near(e, loop.start)) return 'loop-start';
      if (near(e, loop.end)) return 'loop-end';
      const b = beatAt(e);
      return b > loop.start && b < loop.end ? 'loop-move' : 'loop-new';
    }
    return near(e, end) ? 'end' : 'playhead';
  }

  let hover: Drag['kind'] | null = $state(null);

  function onrulerpointerdown(e: PointerEvent) {
    if (e.button !== 0 || !ruler) return;
    e.preventDefault();
    ruler.setPointerCapture(e.pointerId);
    const kind = hit(e);
    const b = beatAt(e);
    if (kind === 'loop-move') drag = { kind, grab: b - loop.start, length: loop.end - loop.start };
    else if (kind === 'loop-new') drag = { kind, anchor: snap(b, unitFor(e)) };
    else drag = { kind };
    startDragLook(kind === 'loop-start' || kind === 'loop-end' || kind === 'end' ? 'ew-resize' : kind === 'loop-move' ? 'grabbing' : 'pointer');
    if (kind === 'playhead') setPlayhead(snap(b, unitFor(e)));
  }

  function onrulerpointermove(e: PointerEvent) {
    if (!drag) {
      hover = hit(e);
      return;
    }
    const unit = unitFor(e);
    const b = beatAt(e);
    const l = project.timeline.loop;
    switch (drag.kind) {
      case 'playhead':
        setPlayhead(snap(b, unit));
        break;
      case 'end':
        project.timeline.end = Math.min(MAX_BEATS, Math.max(unit, snap(b, unit)));
        break;
      case 'loop-start':
        l.start = Math.max(0, Math.min(l.end - unit, snap(b, unit)));
        break;
      case 'loop-end':
        l.end = Math.min(MAX_BEATS, Math.max(l.start + unit, snap(b, unit)));
        break;
      case 'loop-move': {
        const start = Math.max(0, Math.min(MAX_BEATS - drag.length, snap(b - drag.grab, unit)));
        l.start = start;
        l.end = start + drag.length;
        break;
      }
      case 'loop-new': {
        const at = snap(b, unit);
        if (at === drag.anchor) break;
        l.start = Math.min(at, drag.anchor);
        l.end = Math.max(at, drag.anchor);
        l.on = true;
        break;
      }
    }
  }

  function onrulerpointerup() {
    drag = null;
    endDragLook();
  }

  function ondblclick(e: MouseEvent) {
    const top = ruler?.getBoundingClientRect().top ?? 0;
    if (e.clientY - top >= LOOP_H) return;
    const b = (e.clientX - (ruler?.getBoundingClientRect().left ?? 0) + timelineView.scrollLeft) / timelineView.ppb;
    if (b > loop.start && b < loop.end) project.timeline.loop.on = !loop.on;
  }

  // ---------- Blocks ----------
  /** A selected block being moved, where it started and the blocks it must not overlap. */
  interface MovingBlock {
    clip: { start: number; length: number };
    start0: number;
    others: { start: number; length: number }[];
    /** Audio clips: the track, so the clip can replace what it ends up on. */
    audio?: AudioTrack;
  }
  type BlockDrag =
    | { kind: 'box'; x0: number; y0: number; x1: number; y1: number; base: string[] }
    | { kind: 'move'; clip: { start: number; length: number }; grab: number; items: MovingBlock[] }
    | { kind: 'resize-start' | 'resize-end'; patch: Patch; clip: Clip; lo: number; hi: number }
    | { kind: 'audio-start' | 'audio-end'; clip: AudioClip; lo: number; hi: number; duration: number | undefined }
    | { kind: 'audio-fade'; clip: AudioClip; which: 'in' | 'out' }
    | { kind: 'audio-gain'; clip: AudioClip; y: number; pos: number; h: number }
    | { kind: 'audio-bend'; clip: AudioClip; which: 'in' | 'out'; y: number; bend: number; h: number };
  let blockDrag = $state<BlockDrag | null>(null);
  let content: HTMLDivElement | undefined = $state();
  /** A press that moves less than this (px) is a click, not a box. */
  const CLICK_SLOP = 3;

  const clipsOn = (patch: Patch, module: string) => patch.clips.filter((c) => c.module === module);

  /** Beat under the pointer in the track area. */
  function bodyBeat(e: MouseEvent): number {
    const left = body?.getBoundingClientRect().left ?? 0;
    return Math.max(0, (e.clientX - left + (body?.scrollLeft ?? 0)) / timelineView.ppb);
  }

  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const unitOf = (e: MouseEvent) => (e.altKey ? 0.25 : snapUnit(timelineView.ppb));

  /** Add a block on a row playing the bank chosen on the sequencer, and select it. */
  function createBlock(patch: Patch, moduleId: string, start: number, length: number) {
    const module = patch.modules.find((m) => m.id === moduleId);
    const def = module && getDefinition(module.type);
    if (!module || !def || length < MIN_CLIP_LENGTH) return;
    const clip = addClip(patch, def, moduleId, start, length, module.params['bank'] ?? 0);
    if (clip) selectClip(patch.id, clip.id);
  }

  /** Let a block play another bank of its sequencer. */
  function setBank(patch: Patch, clip: Clip, bank: number) {
    const module = patch.modules.find((m) => m.id === clip.module);
    clip.bank = clampBank(module && getDefinition(module.type), bank);
    menu = null;
  }

  /** Number of banks of a block's sequencer. */
  function banksOf(patch: Patch, clip: Clip): number {
    const module = patch.modules.find((m) => m.id === clip.module);
    return (module && getDefinition(module.type)?.banks) || 1;
  }

  /** Where the pointer is in the song area, in pixels from its top left corner. */
  function contentPoint(e: MouseEvent) {
    const r = content?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  }

  /** A press on an empty spot of a row starts a selection box (Shift adds to the selection). */
  function onrowpointerdown(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    menu = null;
    const { x, y } = contentPoint(e);
    blockDrag = { kind: 'box', x0: x, y0: y, x1: x, y1: y, base: e.shiftKey ? [...clipSelection.keys] : [] };
    if (!e.shiftKey) clearClipSelection();
    startBlockDrag();
  }

  const selectBox = $derived(
    blockDrag?.kind === 'box'
      ? {
          x: Math.min(blockDrag.x0, blockDrag.x1),
          y: Math.min(blockDrag.y0, blockDrag.y1),
          w: Math.abs(blockDrag.x1 - blockDrag.x0),
          h: Math.abs(blockDrag.y1 - blockDrag.y0),
        }
      : null,
  );

  /** The selected blocks and their patches (blocks that no longer exist are left out). */
  function selectedBlocks(): { patch: Patch; clip: Clip }[] {
    const out: { patch: Patch; clip: Clip }[] = [];
    for (const patch of project.patches) {
      for (const clip of patch.clips) if (isClipSelected(patch.id, clip.id)) out.push({ patch, clip });
    }
    return out;
  }

  /** The selected blocks ready to move together, with the blocks on their rows that stay put. */
  function movingBlocks(): MovingBlock[] {
    const blocks: MovingBlock[] = selectedBlocks().map(({ patch, clip }) => ({
      clip,
      start0: clip.start,
      others: patch.clips.filter((c) => c.module === clip.module && !isClipSelected(patch.id, c.id)),
    }));
    for (const { track, clip } of selectedAudio()) {
      // Audio clips are not stopped by the clips next to them: they replace what they land on.
      blocks.push({ clip, start0: clip.start, others: [], audio: track });
    }
    return blocks;
  }

  /** The selected audio clips and their tracks. */
  function selectedAudio(): { track: AudioTrack; clip: AudioClip }[] {
    const out: { track: AudioTrack; clip: AudioClip }[] = [];
    for (const track of project.audioTracks) {
      for (const clip of track.clips) if (isClipSelected(track.id, clip.id)) out.push({ track, clip });
    }
    return out;
  }

  // ---------- Audio tracks ----------
  /** The patch's Channel: its mute and solo are the ones of the mixer and the Channel module. */
  const channelOf = (patch: Patch) => patch.modules.find((m) => m.type === CHANNEL_TYPE);
  const isOn = (patch: Patch, param: 'mute' | 'solo') => (channelOf(patch)?.params[param] ?? 0) >= 0.5;
  function toggleChannel(patch: Patch, param: 'mute' | 'solo') {
    const ch = channelOf(patch);
    if (ch) ch.params[param] = isOn(patch, param) ? 0 : 1;
  }

  /** The Channel's starting level, which a double-click on a level slider goes back to. */
  const channelDefaultLevel = getDefinition(CHANNEL_TYPE)?.params.find((p) => p.id === 'level')?.default ?? 0.5;

  const sampleOf = (hash: string) => library.samples.find((s) => s.hash === hash);

  function newAudioTrack() {
    addAudioTrack(project);
    // Show it: the strip with the button is at the bottom.
    requestAnimationFrame(() => {
      if (body) body.scrollTop = body.scrollHeight;
    });
  }

  /** The place a sample dragged over an audio track would land, for the outline. */
  let dropOn: { track: string; start: number; length: number } | null = $state(null);

  const hasSample = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes(SAMPLE_DRAG_TYPE);

  function onaudiodragover(e: DragEvent, track: AudioTrack) {
    if (!hasSample(e)) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = 'copy';
    const sample = sampleDrag.hash ? sampleOf(sampleDrag.hash) : undefined;
    if (!sample) {
      dropOn = null;
      return;
    }
    const length = secondsToBeats(sample.duration, project.tempo);
    const at = snap(bodyBeat(e), unitOf(e));
    // Exactly where the pointer is: whatever is there gets replaced.
    dropOn = { track: track.id, start: Math.max(0, at), length };
  }

  function onaudiodragleave(e: DragEvent) {
    if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) dropOn = null;
  }

  function onaudiodrop(e: DragEvent, track: AudioTrack) {
    if (!hasSample(e)) return;
    e.preventDefault();
    dropOn = null;
    sampleDrag.hash = null;
    const sample = sampleOf(e.dataTransfer!.getData(SAMPLE_DRAG_TYPE));
    if (!sample) return;
    const clip = placeAudioClip(track, sample, snap(bodyBeat(e), unitOf(e)), project.tempo);
    if (clip) selectClip(track.id, clip.id);
    else showToast('This sample is too long to fit on the timeline here.', 'warning');
  }

  function onaudiopointerdown(e: PointerEvent, track: AudioTrack, clip: AudioClip) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    menu = null;
    audioMenu = null;
    if (e.shiftKey) {
      toggleClip(track.id, clip.id);
      return;
    }
    const part = (e.target as HTMLElement).dataset;
    if (part['fade'] === 'in' || part['fade'] === 'out') {
      selectClip(track.id, clip.id);
      blockDrag = { kind: 'audio-fade', clip, which: part['fade'] };
    } else if (part['bend'] === 'in' || part['bend'] === 'out') {
      // The fade's line: up and down bends it; Ctrl+click makes it straight again.
      const which = part['bend'];
      selectClip(track.id, clip.id);
      if (e.ctrlKey || e.metaKey) {
        setAudioFadeBend(clip, which, 0.5);
        return;
      }
      const block = (e.target as Element).closest<HTMLElement>('.block');
      const h = Math.max(20, (block?.clientHeight ?? 60) - CLIP_NAME_H);
      const bends = audioFadeBends(clip);
      blockDrag = { kind: 'audio-bend', clip, which, y: e.clientY, bend: which === 'in' ? bends.in : bends.out, h };
    } else if (part['gain'] !== undefined) {
      // The volume strip: up and down, the same feel whatever the track's height.
      selectClip(track.id, clip.id);
      blockDrag = { kind: 'audio-gain', clip, y: e.clientY, pos: gainToLinePosition(audioGain(clip)), h: GAIN_DRAG_PX };
      gainTip = { x: e.clientX, y: e.clientY };
    } else if (part['edge'] === 'start' || part['edge'] === 'end') {
      selectClip(track.id, clip.id);
      const { lo, hi } = audioFreeRange(track, clip.start, clip.id);
      blockDrag = { kind: part['edge'] === 'start' ? 'audio-start' : 'audio-end', clip, lo, hi, duration: sampleOf(clip.sample)?.duration };
    } else if (part['grab'] !== undefined) {
      // Only the name strip moves the clip, as in Ableton.
      if (!isClipSelected(track.id, clip.id)) selectClip(track.id, clip.id);
      blockDrag = { kind: 'move', clip, grab: bodyBeat(e) - clip.start, items: movingBlocks() };
    } else {
      // The waveform: put the playhead on the dashed line, so S cuts exactly there.
      selectClip(track.id, clip.id);
      setPlayhead(snap(bodyBeat(e), unitOf(e)));
      return;
    }
    splitHover = null;
    startBlockDrag();
  }

  /** Height of the name strip at the top of an audio clip, in pixels (as in the styles). */
  const CLIP_NAME_H = 15;

  /** The pointer over a clip's volume strip: arrows up and down with a speaker. */
  const GAIN_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' width='24' height='20' viewBox='0 0 24 20'>" +
      "<g fill='white' stroke='black' stroke-width='1' stroke-linejoin='round'>" +
      "<path d='M6 1.5 10 6.5H2Z'/><path d='M2 13.5h8L6 18.5Z'/>" +
      "<path d='M13 7.5h3l5-4v13l-5-4h-3Z'/></g></svg>",
  )}") 6 10, ns-resize`;
  /** Pixels of dragging for the whole clip volume range (silence to +12 dB; 0 dB about 3/5 up). */
  const GAIN_DRAG_PX = 200;
  /** Where the dB readout follows the pointer while a clip's volume is dragged. */
  let gainTip: { x: number; y: number } | null = $state(null);

  /** Where the dashed cut line is drawn on an audio clip: the clip's key and the beat. */
  let splitHover: { key: string; at: number } | null = $state(null);

  /** Over the waveform (not the name strip or the edges), the dashed line follows the pointer. */
  function onaudiopointermove(e: PointerEvent, track: AudioTrack, clip: AudioClip) {
    const part = (e.target as HTMLElement).dataset;
    if (blockDrag || part['grab'] !== undefined || part['edge'] !== undefined || part['fade'] !== undefined || part['gain'] !== undefined || part['bend'] !== undefined) {
      splitHover = null;
      return;
    }
    const at = snap(bodyBeat(e), unitOf(e));
    splitHover = at > clip.start && at < clip.start + clip.length ? { key: clipKey(track.id, clip.id), at } : null;
  }

  /** The beat of the dashed line on a clip, if it has one: the open menu's cut, else the pointer's. */
  function splitLineAt(track: AudioTrack, clip: AudioClip): number | null {
    if (audioMenu) return audioMenu.clip === clip ? audioMenu.at : null;
    return splitHover?.key === clipKey(track.id, clip.id) ? splitHover.at : null;
  }

  /** Cut an audio clip in two at a beat; the right part gets selected. */
  function splitAudio(track: AudioTrack, clip: AudioClip, at: number) {
    const second = splitAudioClip(track, clip.id, at, project.tempo);
    if (second) selectClip(track.id, second.id);
  }

  /** The S key: cut every selected audio clip that the playhead is in, at the playhead. */
  function splitSelectedAtPlayhead(): boolean {
    let any = false;
    for (const { track, clip } of selectedAudio()) {
      if (splitAudioClip(track, clip.id, shownBeat, project.tempo)) any = true;
    }
    return any;
  }

  /** Ctrl+D on audio clips: each copy goes right after its clip. Returns the copies' keys. */
  function duplicateAudioSelected(): string[] {
    const keys: string[] = [];
    for (const { track, clip } of selectedAudio()) {
      const copy = duplicateAudioClip(track, clip.id);
      if (copy) keys.push(clipKey(track.id, copy.id));
    }
    return keys;
  }

  // The "⋯" menu of a track: Free mode and automation (patch), or removing it (audio).
  let trackMenu: { x: number; y: number; above: number; patch?: Patch; track?: AudioTrack } | null = $state(null);

  /** What a block says: "Pattern A", or just the letter when the block is narrow. */
  function blockLabel(c: Clip, single = false): string {
    if (single) return 'Runs';
    const letter = bankLetter(c.bank);
    if (c.bank === BANK_FOLLOW) return c.length * ppb >= 90 ? 'Pattern input' : letter;
    return c.length * ppb >= 64 ? `Pattern ${letter}` : letter;
  }

  // Right-click menu on an audio clip.
  let audioMenu: { x: number; y: number; track: AudioTrack; clip: AudioClip; at: number } | null = $state(null);

  // Work out the detailed waveform of every sample in use (once the library knows it).
  $effect(() => {
    void library.samples.length;
    for (const t of project.audioTracks) for (const c of t.clips) loadWaveform(c.sample);
  });

  /** Width of a waveform column in pixels. */
  const WAVE_COLUMN_PX = 1.5;

  /**
   * The level of a clip's fades at a beat inside the clip (1 outside them), the same curve the
   * engine plays; null when the clip has no fades.
   */
  function fadeEnvelope(clip: AudioClip): ((beat: number) => number) | null {
    const { fadeIn, fadeOut } = audioFades(clip);
    if (!(fadeIn > 0) && !(fadeOut > 0)) return null;
    const bends = audioFadeBends(clip);
    const pIn = fadePower(bends.in);
    const pOut = fadePower(bends.out);
    return (beat) => {
      let g = 1;
      if (fadeIn > 0 && beat < fadeIn) g *= fadeGain(beat / fadeIn, pIn);
      if (fadeOut > 0 && clip.length - beat < fadeOut) g *= fadeGain((clip.length - beat) / fadeOut, pOut);
      return g;
    };
  }

  /**
   * A fade drawn in a box of 1 by 1 (y down): its line, and the shaded part above it. `which` says
   * whether the level rises (fade in) or falls (fade out) from left to right.
   */
  function fadeCurve(which: 'in' | 'out', bend: number): { line: string; shade: string } {
    const power = fadePower(bend);
    const pts: string[] = [];
    const STEPS = 32;
    for (let i = 0; i <= STEPS; i++) {
      const x = i / STEPS;
      const g = fadeGain(which === 'in' ? x : 1 - x, power);
      pts.push(`${x.toFixed(4)},${(1 - g).toFixed(4)}`);
    }
    const line = pts.join(' ');
    return { line, shade: `0,0 1,0 ${[...pts].reverse().join(' ')}` };
  }

  /**
   * The waveform of the part of the sample a clip plays, drawn only for the stretch of the clip that
   * is on screen (so a zoomed-in clip stays sharp however long it is): the shape, its viewBox and
   * where it sits in the clip. The library's coarse overview stands in until the detailed one is
   * ready; null when there is nothing to draw (the sample is not in the library).
   */
  function clipWave(clip: AudioClip): { points: string; viewBox: string; x: number; w: number } | null {
    const widthPx = clip.length * ppb;
    const left = clip.start * ppb;
    const x0 = Math.max(0, timelineView.scrollLeft - left - 40);
    const x1 = Math.min(widthPx, timelineView.scrollLeft + viewW - left + 40);
    if (!(x1 > x0)) return null;
    const wave = waveformOf(clip.sample);
    const info = sampleOf(clip.sample);
    const duration = wave ? wave.frames / wave.rate : info?.duration;
    if (!duration || !(duration > 0) || (!wave && !info?.peaks.length)) return null;
    const secondsPerPx = 60 / project.tempo / ppb;
    const columns = Math.max(1, Math.round((x1 - x0) / WAVE_COLUMN_PX));
    const colW = (x1 - x0) / columns;
    const min = new Float32Array(columns);
    const max = new Float32Array(columns);
    const envelope = fadeEnvelope(clip);
    for (let c = 0; c < columns; c++) {
      // Where this column is in the sample (going round a loop; read from the end when reversed).
      const a = loopedPosition(clip, clip.offset + (x0 + c * colW) * secondsPerPx);
      const b = a + colW * secondsPerPx;
      const from = clip.reverse ? duration - b : a;
      const to = clip.reverse ? duration - a : b;
      let lo = 0;
      let hi = 0;
      if (wave) {
        const one = waveColumns(wave, from, to, 1);
        lo = one.min[0]!;
        hi = one.max[0]!;
      } else if (info) {
        const n = info.peaks.length;
        const i0 = Math.max(0, Math.floor((from / duration) * n));
        const i1 = Math.min(n, Math.max(i0 + 1, Math.ceil((to / duration) * n)));
        for (let i = i0; i < i1; i++) hi = Math.max(hi, info.peaks[i]!);
        lo = -hi;
      }
      const g = envelope ? envelope((x0 + (c + 0.5) * colW) / ppb) : 1;
      min[c] = lo * g;
      max[c] = hi * g;
    }
    return { points: waveShape({ min, max }), viewBox: `0 -1 ${columns} 2`, x: x0, w: x1 - x0 };
  }

  /** Where a looping clip starts its sample part over again, in pixels from the clip's start (on screen only). */
  function loopMarks(clip: AudioClip): number[] {
    const l = clip.loop;
    if (!l || !(l.end > l.start)) return [];
    const beatsPerSecond = project.tempo / 60;
    const period = (l.end - l.start) * beatsPerSecond * ppb;
    if (period < 4) return []; // too close together to show
    const first = (l.end - Math.min(clip.offset, l.end)) * beatsPerSecond * ppb;
    const widthPx = clip.length * ppb;
    const left = clip.start * ppb;
    const from = Math.max(0, timelineView.scrollLeft - left);
    const to = Math.min(widthPx, timelineView.scrollLeft + viewW - left);
    const out: number[] = [];
    let x = first + Math.max(0, Math.ceil((from - first) / period)) * period;
    for (; x < to && out.length < 400; x += period) if (x > 0.5) out.push(x);
    return out;
  }

  /** Play the selected clips backwards, or all forwards again when they all are reversed. */
  function reverseSelected(): boolean {
    const items = selectedAudio();
    if (items.length === 0) return false;
    const on = items.some(({ clip }) => !clip.reverse);
    for (const { clip } of items) {
      const d = sampleOf(clip.sample)?.duration;
      if (d) setAudioReverse(clip, on, d, project.tempo);
    }
    return true;
  }

  /** Switch Loop on for the selected clips, or off when it is on for all of them. */
  function loopSelected(): void {
    const items = selectedAudio();
    const on = items.some(({ clip }) => !clip.loop);
    for (const { clip } of items) {
      const d = sampleOf(clip.sample)?.duration;
      if (d) setAudioLoop(clip, on, d, project.tempo);
    }
  }

  function onrowdblclick(e: MouseEvent, patch: Patch, moduleId: string) {
    const at = bodyBeat(e);
    const { lo, hi } = freeRange(patch, moduleId, at);
    const start = Math.max(lo, Math.floor(at / BEATS_PER_BAR) * BEATS_PER_BAR);
    createBlock(patch, moduleId, start, Math.min(hi, start + BEATS_PER_BAR) - start);
  }

  /** Open the block's sequencer with the block's pattern ready to edit. */
  function openBlock(e: MouseEvent, patch: Patch, clip: Clip) {
    e.stopPropagation();
    const module = patch.modules.find((m) => m.id === clip.module);
    if (!module) return;
    if (clip.bank !== BANK_FOLLOW) module.params['bank'] = clip.bank;
    showModule(patch.id, module.id);
  }

  // After a jump from a module, scroll the tracks so its row is in view.
  let heads: HTMLDivElement | undefined = $state();
  $effect(() => {
    if (!flash.row || !heads || !body) return;
    void flash.n;
    const el = heads.querySelector<HTMLElement>(`[data-row="${CSS.escape(flash.row)}"]`);
    if (!el) return;
    const top = el.offsetTop;
    const view = body.clientHeight;
    if (top < body.scrollTop || top + el.offsetHeight > body.scrollTop + view) {
      body.scrollTop = Math.max(0, top - view / 2);
    }
  });

  function onblockpointerdown(e: PointerEvent, patch: Patch, clip: Clip) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    menu = null;
    if (e.shiftKey) {
      toggleClip(patch.id, clip.id);
      return;
    }
    const edge = (e.target as HTMLElement).dataset['edge'];
    if (edge === 'start' || edge === 'end') {
      selectClip(patch.id, clip.id);
      const { lo, hi } = freeRange(patch, clip.module, clip.start, clip.id);
      blockDrag = { kind: edge === 'start' ? 'resize-start' : 'resize-end', patch, clip, lo, hi };
    } else {
      if (!isClipSelected(patch.id, clip.id)) selectClip(patch.id, clip.id);
      blockDrag = { kind: 'move', clip, grab: bodyBeat(e) - clip.start, items: movingBlocks() };
    }
    startBlockDrag();
  }

  function startBlockDrag() {
    const k = blockDrag?.kind;
    const resizing = k === 'resize-start' || k === 'resize-end' || k === 'audio-start' || k === 'audio-end' || k === 'audio-fade';
    startDragLook(resizing ? 'ew-resize' : k === 'audio-gain' ? GAIN_CURSOR : k === 'audio-bend' ? 'ns-resize' : k === 'move' ? 'grabbing' : 'default');
    window.addEventListener('pointermove', onblockdragmove);
    window.addEventListener('pointerup', onblockdragend);
    window.addEventListener('pointercancel', onblockdragend);
  }

  function onblockdragmove(e: PointerEvent) {
    const d = blockDrag;
    if (!d) return;
    const unit = unitOf(e);
    const at = bodyBeat(e);
    const min = Math.max(MIN_CLIP_LENGTH, unit);
    switch (d.kind) {
      case 'box': {
        const { x, y } = contentPoint(e);
        d.x1 = x;
        d.y1 = y;
        const r = content?.getBoundingClientRect();
        if (!r) break;
        const left = Math.min(d.x0, x) + r.left;
        const right = Math.max(d.x0, x) + r.left;
        const top = Math.min(d.y0, y) + r.top;
        const bottom = Math.max(d.y0, y) + r.top;
        const inside: string[] = [];
        for (const el of content!.querySelectorAll<HTMLElement>('.block[data-key]')) {
          const b = el.getBoundingClientRect();
          if (b.right > left && b.left < right && b.bottom > top && b.top < bottom) inside.push(el.dataset['key']!);
        }
        setClipSelection([...new Set([...d.base, ...inside])]);
        break;
      }
      case 'move': {
        // The grabbed block lands on the grid; the others move by the same amount. Blocked by
        // other blocks, the group jumps to the nearest place where all of them fit.
        const grabbed = d.items.find((it) => it.clip === d.clip);
        const start0 = grabbed?.start0 ?? d.clip.start;
        const want = snap(at - d.grab, unit) - start0;
        const shift = nearestGroupShift(
          d.items.map((it) => ({ start: it.start0, length: it.clip.length, others: it.others })),
          want,
        );
        if (!Number.isNaN(shift)) for (const it of d.items) it.clip.start = it.start0 + shift;
        break;
      }
      case 'resize-end': {
        const end = clamp(snap(at, unit), d.clip.start + min, d.hi);
        if (end > d.clip.start) d.clip.length = end - d.clip.start;
        break;
      }
      case 'audio-end': {
        // Not past the free space, nor past the end of the sample.
        const room = d.duration === undefined ? Infinity : maxAudioLength(d.clip, d.duration, project.tempo);
        const end = clamp(snap(at, unit), d.clip.start + min, Math.min(d.hi, d.clip.start + room));
        if (end > d.clip.start) d.clip.length = end - d.clip.start;
        break;
      }
      case 'audio-start':
        trimAudioStart(d.clip, snap(at, unit), project.tempo, d.lo);
        break;
      case 'audio-fade': {
        // Free, not on the grid; dragged back to the edge (a few pixels) it is gone.
        const beats = d.which === 'in' ? at - d.clip.start : d.clip.start + d.clip.length - at;
        setAudioFade(d.clip, d.which, beats * timelineView.ppb < 3 ? 0 : beats);
        break;
      }
      case 'audio-bend': {
        // Up: the fade bulges (stays loud longer); down: it sags. Shift: five times finer.
        d.bend += ((d.y - e.clientY) / d.h) * (e.shiftKey ? 0.2 : 1);
        d.bend = Math.min(0.9, Math.max(0.1, d.bend));
        d.y = e.clientY;
        setAudioFadeBend(d.clip, d.which, d.bend);
        break;
      }
      case 'audio-gain': {
        // Shift: five times finer. Close to 0 dB it stays there, so getting back to it is easy.
        d.pos = Math.min(1, Math.max(0, d.pos + ((d.y - e.clientY) / d.h) * (e.shiftKey ? 0.2 : 1)));
        d.y = e.clientY;
        gainTip = { x: e.clientX, y: e.clientY };
        const g = linePositionToGain(d.pos);
        setAudioGain(d.clip, Math.abs(20 * Math.log10(g)) < 0.3 ? 1 : g);
        break;
      }
      case 'resize-start': {
        const end = d.clip.start + d.clip.length;
        const start = clamp(snap(at, unit), d.lo, end - min);
        if (start < end) {
          d.clip.start = start;
          d.clip.length = end - start;
        }
        break;
      }
    }
  }

  function onblockdragend() {
    const d = blockDrag;
    blockDrag = null;
    gainTip = null;
    if (d) endDragLook();
    window.removeEventListener('pointermove', onblockdragmove);
    window.removeEventListener('pointerup', onblockdragend);
    window.removeEventListener('pointercancel', onblockdragend);
    if (d?.kind === 'move') {
      // Audio clips that were moved replace what they landed on.
      for (const it of d.items) {
        if (!it.audio) continue;
        const track = it.audio;
        const moved = d.items.filter((o) => o.audio === track).map((o) => (o.clip as AudioClip).id);
        carveAudio(track, it.clip.start, it.clip.start + it.clip.length, moved, project.tempo);
      }
    }
    if (d?.kind === 'box') {
      const click = Math.abs(d.x1 - d.x0) < CLICK_SLOP && Math.abs(d.y1 - d.y0) < CLICK_SLOP;
      if (click) setClipSelection([...d.base]);
    }
  }

  $effect(() => () => onblockdragend());

  /** Remove the selected blocks. */
  function deleteSelected() {
    for (const { patch, clip } of selectedBlocks()) removeClip(patch, clip.id);
    for (const { track, clip } of selectedAudio()) removeAudioClip(track, clip.id);
    clearClipSelection();
  }

  /** Add blocks for a group placed at `shift` from where `items` say, and select them. */
  function placeGroup(items: { patch: Patch; module: string; start: number; length: number; bank: number }[], shift: number) {
    const keys: string[] = [];
    for (const it of items) {
      const module = it.patch.modules.find((m) => m.id === it.module);
      const clip: Clip = {
        id: nextClipId(it.patch),
        module: it.module,
        start: it.start + shift,
        length: it.length,
        bank: clampBank(module && getDefinition(module.type), it.bank),
      };
      it.patch.clips.push(clip);
      keys.push(clipKey(it.patch.id, clip.id));
    }
    setClipSelection(keys);
  }

  const othersOn = (patch: Patch, module: string) => patch.clips.filter((c) => c.module === module);

  /** Ctrl+D: copy the selected blocks, as a group, to the first free place right after them. */
  function duplicateSelected() {
    const sel = selectedBlocks();
    if (sel.length === 0) return;
    const first = Math.min(...sel.map((s) => s.clip.start));
    const span = Math.max(...sel.map((s) => s.clip.start + s.clip.length)) - first;
    const items = sel.map(({ patch, clip }) => ({ patch, module: clip.module, start: clip.start, length: clip.length, bank: clip.bank }));
    const shift = nearestGroupShift(
      items.map((it) => ({ start: it.start, length: it.length, others: othersOn(it.patch, it.module) })),
      span,
      span,
    );
    if (!Number.isNaN(shift)) placeGroup(items, shift);
  }

  /** Ctrl+C: remember the selected blocks. */
  function copySelected() {
    const sel = selectedBlocks();
    if (sel.length === 0) return;
    const first = Math.min(...sel.map((s) => s.clip.start));
    blockClipboard.blocks = sel.map(({ patch, clip }) => ({
      patch: patch.id,
      module: clip.module,
      offset: clip.start - first,
      length: clip.length,
      bank: clip.bank,
    }));
  }

  /** Ctrl+V: paste copied blocks at the playhead, or at the first place after it where they fit. */
  function pasteBlocks() {
    const at = Math.max(0, snap(shownBeat, snapUnit(timelineView.ppb)));
    const items = blockClipboard.blocks.flatMap((b) => {
      const patch = project.patches.find((p) => p.id === b.patch);
      if (!patch || !patch.modules.some((m) => m.id === b.module)) return [];
      return [{ patch, module: b.module, start: at + b.offset, length: b.length, bank: b.bank }];
    });
    if (items.length === 0) return;
    const shift = nearestGroupShift(
      items.map((it) => ({ start: it.start, length: it.length, others: othersOn(it.patch, it.module) })),
      0,
      0,
    );
    if (!Number.isNaN(shift)) placeGroup(items, shift);
  }

  /** Keys A–H: let every selected block play that pattern (where its sequencer has it). */
  function setSelectedBank(bank: number): boolean {
    let any = false;
    for (const { patch, clip } of selectedBlocks()) {
      if (bank < banksOf(patch, clip)) {
        setBank(patch, clip, bank);
        any = true;
      }
    }
    return any;
  }

  /** From the block menu: the whole selection (the block was selected when the menu opened). */
  function deleteBlock() {
    deleteSelected();
    menu = null;
  }

  function copyBlock() {
    duplicateSelected();
    menu = null;
  }

  // Right-click menu on a block.
  let menu: { x: number; y: number; patch: Patch; clip: Clip } | null = $state(null);

  function onkeydown(e: KeyboardEvent) {
    const el = document.activeElement;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return;
    if (e.key === 'Escape') {
      menu = null;
      audioMenu = null;
      trackMenu = null;
      laneMenu = null;
      addMenu = null;
      clearClipSelection();
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === 'a') {
      e.preventDefault();
      setClipSelection([
        ...project.patches.flatMap((p) => p.clips.map((c) => clipKey(p.id, c.id))),
        ...project.audioTracks.flatMap((t) => t.clips.map((c) => clipKey(t.id, c.id))),
      ]);
      return;
    }
    if (mod && key === 'v') {
      if (blockClipboard.blocks.length > 0) {
        e.preventDefault();
        pasteBlocks();
      }
      return;
    }
    if (clipSelection.keys.length === 0) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      deleteSelected();
    } else if (mod && key === 'd') {
      e.preventDefault();
      const audioCopies = duplicateAudioSelected();
      const patchBlocks = selectedBlocks().length > 0;
      duplicateSelected();
      if (audioCopies.length > 0) setClipSelection([...(patchBlocks ? clipSelection.keys : []), ...audioCopies]);
    } else if (mod && key === 'c') {
      e.preventDefault();
      copySelected();
    } else if (!mod && !e.altKey && key === 's') {
      // S: cut the selected audio clips at the playhead.
      if (splitSelectedAtPlayhead()) e.preventDefault();
    } else if (!mod && !e.altKey && key === 'r') {
      // R: play the selected audio clips backwards (again: forwards).
      if (reverseSelected()) e.preventDefault();
    } else if (!mod && !e.altKey && /^[a-z]$/i.test(e.key)) {
      // A–H: the pattern the blocks play.
      if (setSelectedBank(key === 'm' ? BANK_FOLLOW : e.key.toUpperCase().charCodeAt(0) - 65)) e.preventDefault();
    }
  }

  const cursor = $derived.by(() => {
    const k = drag?.kind ?? hover;
    if (k === 'loop-start' || k === 'loop-end' || k === 'end') return 'ew-resize';
    if (k === 'loop-move') return drag ? 'grabbing' : 'grab';
    return 'pointer';
  });
</script>

<main class="timeline" aria-label="Timeline" style:--ppb={`${ppb}px`} style:--bar={`${ppb * BEATS_PER_BAR}px`}>
  {#snippet audioResizer(track: AudioTrack)}
    <div
      class="lane-resize"
      class:active={audioResize?.track === track}
      role="separator"
      aria-orientation="horizontal"
      aria-label="Track height"
      title="Drag to change the track's height; double-click for the standard height"
      onpointerdown={(e) => onaudioresizedown(e, track)}
      onpointermove={onaudioresizemove}
      onpointerup={onaudioresizeend}
      onpointercancel={onaudioresizeend}
      ondblclick={(e) => {
        e.stopPropagation();
        setAudioTrackHeight(track, AUDIO_TRACK_HEIGHT);
      }}
    ></div>
  {/snippet}

  {#snippet resizer(patch: Patch, lane: AutomationLane)}
    <div
      class="lane-resize"
      class:active={laneResize?.lane === lane}
      role="separator"
      aria-orientation="horizontal"
      aria-label="Lane height"
      title="Drag to change the lane's height; double-click for the standard height"
      onpointerdown={(e) => onresizedown(e, patch, lane)}
      onpointermove={onresizemove}
      onpointerup={onresizeend}
      onpointercancel={onresizeend}
      ondblclick={(e) => {
        e.stopPropagation();
        setLaneHeight(patch, lane.module, lane.param, LANE_HEIGHT);
      }}
    ></div>
  {/snippet}

  <!-- Top left: loop switch and zoom -->
  <div class="corner">
    <button
      class="tool loop-toggle"
      class:on={loop.on}
      type="button"
      aria-pressed={loop.on}
      title={`Loop ${formatPosition(loop.start)} – ${formatPosition(loop.end)} (${formatLength(loop.end - loop.start)})`}
      onclick={() => (project.timeline.loop.on = !loop.on)}
    >
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <path
          d="M4.5 5.5h6a2.5 2.5 0 0 1 0 5h-1M11.5 10.5h-6a2.5 2.5 0 0 1 0-5h1"
          stroke="currentColor"
          stroke-width="1.4"
          fill="none"
          stroke-linecap="round"
        />
        <path d="M9 3.5l2 2-2 2M7 12.5l-2-2 2-2" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      Loop
    </button>
    <span class="grow"></span>
    <button
      class="tool follow-toggle"
      class:on={prefs.followPlayhead}
      type="button"
      aria-pressed={prefs.followPlayhead}
      title={prefs.followPlayhead ? 'The view follows the playhead while playing. Click to keep the view still.' : 'The view stays where it is while playing. Click to follow the playhead.'}
      onclick={() => (prefs.followPlayhead = !prefs.followPlayhead)}
    >
      Follow
    </button>
    <button class="tool icon" type="button" title="Zoom out around the playhead (Ctrl + wheel: around the pointer)" aria-label="Zoom out" onclick={() => zoomAtPlayhead(1 / 1.5)}>
      <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3 8h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
    </button>
    <button class="tool icon" type="button" title="Zoom in around the playhead (Ctrl + wheel: around the pointer)" aria-label="Zoom in" onclick={() => zoomAtPlayhead(1.5)}>
      <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
    </button>
    <button class="tool icon" type="button" title="Show the whole song" aria-label="Show the whole song" onclick={fitSong}>
      <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
        <path d="M2 5V2h3M11 2h3v3M14 11v3h-3M5 14H2v-3" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" />
      </svg>
    </button>
  </div>

  <!-- Ruler: loop strip, bar numbers, playhead and end flag -->
  <div
    class="ruler"
    bind:this={ruler}
    role="slider"
    tabindex="-1"
    aria-label="Playhead position"
    aria-valuemin={0}
    aria-valuemax={end}
    aria-valuenow={ariaBeat}
    aria-valuetext={formatPosition(ariaBeat)}
    style:cursor
    onpointerdown={onrulerpointerdown}
    onpointermove={onrulerpointermove}
    onpointerup={onrulerpointerup}
    onpointercancel={onrulerpointerup}
    onpointerleave={() => (hover = null)}
    {ondblclick}
    onwheel={(e) => onwheel(e, 'ruler')}
  >
    <div class="ruler-inner" style:width={`${contentW}px`} style:transform={`translateX(${-timelineView.scrollLeft}px)`}>
      <div
        class="loop-range"
        class:on={loop.on}
        style:left={`${loop.start * ppb}px`}
        style:width={`${(loop.end - loop.start) * ppb}px`}
        title={loop.on ? 'Loop on — double-click to switch off' : 'Loop off — double-click to switch on'}
      ></div>
      {#each visibleBars as bar (bar)}
        <span class="bar-label" style:left={`${bar * BEATS_PER_BAR * ppb}px`}>{bar + 1}</span>
      {/each}
      {#each visibleTimes as tm (tm.x)}
        <span class="time-label" style:left={`${tm.x}px`}>{tm.text}</span>
      {/each}
      <div class="end-shade" style:left={`${end * ppb}px`}></div>
      <div
        class="end-flag"
        style:left={`${end * ppb}px`}
        title={`End of the song: ${formatLength(end)}. With the loop off, the play marker stops here (patches keep sounding). Drag to move; it moves along by itself when blocks or clips go past it.`}
      >
        End
      </div>
      <div class="playhead-mark" style:transform={`translateX(${shownBeat * ppb}px)`}></div>
    </div>
  </div>

  <!-- Track names, scrolled along with the tracks -->
  <div class="heads">
    <div class="heads-inner" bind:this={heads} style:transform={`translateY(${-timelineView.scrollTop}px)`}>
      {#each tracks as t (t.patch.id)}
        <div class="track-head" style:--track-color={channelColor(t.patch.color)}>
          <div class="track-line" style:height={`${PATCH_H}px`} title={t.patch.name}>
            {#if t.lanes.length > 0}
              <button
                type="button"
                class="fold"
                class:folded={timelineView.folded[t.patch.id]}
                aria-expanded={!timelineView.folded[t.patch.id]}
                aria-label={timelineView.folded[t.patch.id] ? 'Show automation' : 'Hide automation'}
                title={timelineView.folded[t.patch.id] ? `Show automation (${t.lanes.length})` : 'Hide automation'}
                onclick={() => (timelineView.folded[t.patch.id] = !timelineView.folded[t.patch.id])}>▾</button
              >
            {:else}
              <span class="dot" aria-hidden="true"></span>
            {/if}
            <span class="name">{t.patch.name}</span>
            {#if t.patch.free}
              <button
                type="button"
                class="free-toggle on"
                aria-pressed="true"
                title="Free: this patch ignores the timeline and its sequencers play the pattern chosen on the module. Click to follow the timeline again."
                onclick={() => delete t.patch.free}>Free</button
              >
            {/if}
            {#if channelOf(t.patch)}
              {@const ch = channelOf(t.patch)!}
              <div class="level-slot">
                <TrackLevel
                  value={shownValue(ch, 'level')}
                  onchange={(v) => setControl(ch, 'level', v)}
                  defaultValue={channelDefaultLevel}
                  meterL={meterValueIn(t.patch.id, ch.id, 'meterL')}
                  meterR={meterValueIn(t.patch.id, ch.id, 'meterR')}
                  label={`Level of ${t.patch.name}`}
                />
              </div>
            {/if}
            <button
              type="button"
              class="mini mute"
              class:on={isOn(t.patch, 'mute')}
              aria-pressed={isOn(t.patch, 'mute')}
              title={isOn(t.patch, 'mute') ? 'Muted' : 'Mute this patch'}
              onclick={() => toggleChannel(t.patch, 'mute')}>M</button
            >
            <button
              type="button"
              class="mini solo"
              class:on={isOn(t.patch, 'solo')}
              aria-pressed={isOn(t.patch, 'solo')}
              title={isOn(t.patch, 'solo') ? 'Soloed' : 'Solo this patch'}
              onclick={() => toggleChannel(t.patch, 'solo')}>S</button
            >
            <button
              type="button"
              class="mini more"
              aria-label={`More for ${t.patch.name}`}
              title="Free mode and automation"
              aria-haspopup="menu"
              onclick={(e) => {
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                trackMenu = { x: r.left, y: r.bottom + 4, above: r.top - 4, patch: t.patch };
              }}>⋯</button
            >
          </div>
          {#each t.rows as r (r.module.id)}
            <div
              class="row-name"
              class:flash={flash.row === `${t.patch.id}:${r.module.id}`}
              data-row={`${t.patch.id}:${r.module.id}`}
              style:height={`${SEQ_H}px`}
            >
              <EditableName
                text={r.label}
                value={r.module.name ?? ''}
                placeholder={r.numbered}
                label="Sequencer name"
                pencil={false}
                title={moduleTooltip(r.def, r.module)}
                onrename={(name) => renameModule(r.module, name)}
              />
              <button
                type="button"
                class="show-module"
                aria-label={`Show ${r.label} in its patch`}
                title="Show this sequencer in its patch"
                onclick={() => showModule(t.patch.id, r.module.id)}>↗</button
              >
              {#each r.def?.gates ?? [] as g (g.meter)}
                <GateLed patch={t.patch.id} module={r.module.id} meter={g.meter} label={g.label} />
              {/each}
            </div>
          {/each}
          {#if !timelineView.folded[t.patch.id]}
            {#each t.lanes as l (`${l.lane.module}:${l.lane.param}`)}
              {@const paused = !!overrides.keys[overrideKey(t.patch.id, l.lane.module, l.lane.param)]}
              <!-- svelte-ignore a11y_no_static_element_interactions (right-click menu; the × button is the accessible way) -->

              <div
                class="lane-name"
                class:paused
                class:flash={flash.row === `${t.patch.id}:${l.lane.module}`}
                data-row={`${t.patch.id}:${l.lane.module}`}
                style:height={`${laneHeight(t.patch, l.lane.module, l.lane.param)}px`}
                title={`Automation: ${l.label} · ${l.spec.label}. Right-click for options.`}
                oncontextmenu={(e) => {
                  e.preventDefault();
                  laneMenu = { x: e.clientX, y: e.clientY, patch: t.patch, lane: l.lane };
                }}
              >
                <span class="lane-module">{l.label}</span>
                <span class="lane-param">{l.spec.label}</span>
                {#if paused}
                  <span class="lane-paused" title="You turned this control: its automation pauses until the next Play">paused</span>
                {/if}
                <button
                  type="button"
                  class="lane-remove"
                  aria-label={`Remove automation of ${l.label} ${l.spec.label}`}
                  title="Remove automation"
                  onclick={() => removeLane(t.patch, l.lane.module, l.lane.param)}>×</button
                >
                {@render resizer(t.patch, l.lane)}
              </div>
            {/each}
          {/if}
        </div>
      {/each}
      {#each project.audioTracks as t (t.id)}
        <div class="track-head" style:--track-color={channelColor(t.color)}>
          <div class="track-line" style:height={`${audioTrackHeight(t)}px`} title={t.name}>
            <span class="dot" aria-hidden="true"></span>
            <span class="name-slot">
              <EditableName
                text={t.name}
                value={t.name}
                label="Audio track name"
                pencil={false}
                title="Audio track: drag samples from the browser onto it"
                onrename={(name) => renameAudioTrack(t, name)}
              />
            </span>
            <div class="level-slot">
              <TrackLevel
                value={t.level}
                onchange={(v) => (t.level = v)}
                meterL={engineState.playing ? meterValueIn('audio', t.id, 'meterL') : 0}
                meterR={engineState.playing ? meterValueIn('audio', t.id, 'meterR') : 0}
                label={`Level of ${t.name}`}
              />
            </div>
            <button
              type="button"
              class="mini mute"
              class:on={t.mute}
              aria-pressed={t.mute}
              title={t.mute ? 'Muted' : 'Mute this track'}
              onclick={() => (t.mute = !t.mute)}>M</button
            >
            <button
              type="button"
              class="mini solo"
              class:on={t.solo}
              aria-pressed={t.solo}
              title={t.solo ? 'Soloed' : 'Solo this track'}
              onclick={() => (t.solo = !t.solo)}>S</button
            >
            <button
              type="button"
              class="mini more"
              aria-label={`More for ${t.name}`}
              title="Remove this track"
              aria-haspopup="menu"
              onclick={(e) => {
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                trackMenu = { x: r.left, y: r.bottom + 4, above: r.top - 4, track: t };
              }}>⋯</button
            >
            {@render audioResizer(t)}
          </div>
        </div>
      {/each}
      <div class="add-audio" style:height={`${ADD_H}px`}>
        <button type="button" onclick={newAudioTrack} title="Add a track that plays samples from the browser">+ Audio track</button>
      </div>
    </div>
  </div>

  <!-- The tracks -->
  <div class="body" bind:this={body} bind:clientWidth={viewW} {onscroll} onwheel={(e) => onwheel(e, 'body')}>
    <div class="content" bind:this={content} class:beats={showsBeats(ppb)} class:sixteenths={showsSixteenths(ppb)} style:width={`${contentW}px`}>
      {#each tracks as t (t.patch.id)}
        <div class="track" class:free={t.patch.free} style:--track-color={channelColor(t.patch.color)}>
          <div class="track-top" style:height={`${PATCH_H}px`}></div>
          {#each t.rows as r (r.module.id)}
            <!-- svelte-ignore a11y_no_static_element_interactions (drawing blocks is a pointer gesture) -->
            <div
              class="row"
              style:height={`${SEQ_H}px`}
              aria-label={`${t.patch.name}: ${r.label}`}
              onpointerdown={onrowpointerdown}
              ondblclick={(e) => onrowdblclick(e, t.patch, r.module.id)}
            >
              {#if !t.patch.free && clipsOn(t.patch, r.module.id).length === 0}
                <span class="drop-hint">Double-click to add a block</span>
              {/if}
              {#each clipsOn(t.patch, r.module.id) as c (c.id)}
                {@const selected = isClipSelected(t.patch.id, c.id)}
                <div
                  class="block"
                  class:selected
                  class:moving={blockDrag?.kind === 'move' && blockDrag.items.some((it) => it.clip === c)}
                  data-key={clipKey(t.patch.id, c.id)}
                  style:left={`${c.start * ppb}px`}
                  style:width={`${c.length * ppb}px`}
                  style:--bank-color={bankColor(c.bank)}
                  role="button"
                  tabindex="-1"
                  aria-pressed={selected}
                  aria-label={`${banksOf(t.patch, c) === 1 ? 'Runs' : c.bank === BANK_FOLLOW ? 'Pattern input' : `Pattern ${bankLetter(c.bank)}`}, block ${formatPosition(c.start)}, ${formatLength(c.length)}`}
                  title={`${banksOf(t.patch, c) === 1 ? 'Runs while the block lasts' : c.bank === BANK_FOLLOW ? 'Runs while the block lasts; the pattern comes from the pattern input' : `Pattern ${bankLetter(c.bank)}`}: ${formatPosition(c.start)} – ${formatPosition(c.start + c.length)} (${formatLength(c.length)})`}
                  onpointerdown={(e) => onblockpointerdown(e, t.patch, c)}
                  ondblclick={(e) => openBlock(e, t.patch, c)}
                  oncontextmenu={(e) => {
                    e.preventDefault();
                    // Right-clicking a selected block keeps the selection, so the menu acts on all of them.
                    if (!isClipSelected(t.patch.id, c.id)) selectClip(t.patch.id, c.id);
                    menu = { x: e.clientX, y: e.clientY, patch: t.patch, clip: c };
                  }}
                >
                  <span class="bank-label">{blockLabel(c, banksOf(t.patch, c) === 1)}</span>
                  <span class="edge start" data-edge="start"></span>
                  <span class="edge end" data-edge="end"></span>
                </div>
              {/each}
            </div>
          {/each}
          {#if !timelineView.folded[t.patch.id]}
            {#each t.lanes as l (`${l.lane.module}:${l.lane.param}`)}
              <div
                class="lane-row"
                class:paused={!!overrides.keys[overrideKey(t.patch.id, l.lane.module, l.lane.param)]}
                style:height={`${laneHeight(t.patch, l.lane.module, l.lane.param)}px`}
              >
                <AutomationLaneRow
                  lane={l.lane}
                  spec={l.spec}
                  {ppb}
                  width={contentW}
                  height={laneHeight(t.patch, l.lane.module, l.lane.param) - 1}
                  color="var(--track-color)"
                />
                {@render resizer(t.patch, l.lane)}
              </div>
            {/each}
          {/if}
        </div>
      {/each}
      {#each project.audioTracks as t (t.id)}
        <div class="track" class:silent={t.mute} style:--track-color={channelColor(t.color)}>
          <!-- svelte-ignore a11y_no_static_element_interactions (drawing a selection and dropping samples are pointer gestures) -->
          <div
            class="row audio-row"
            class:drop={dropOn?.track === t.id}
            style:height={`${audioTrackHeight(t)}px`}
            aria-label={`${t.name}: audio track`}
            onpointerdown={onrowpointerdown}
            ondragover={(e) => onaudiodragover(e, t)}
            ondragleave={onaudiodragleave}
            ondrop={(e) => onaudiodrop(e, t)}
          >
            {#each t.clips as c (c.id)}
              {@const selected = isClipSelected(t.id, c.id)}
              {@const wave = clipWave(c)}
              {@const missing = library.loaded && !sampleOf(c.sample)}
              {@const cutAt = splitLineAt(t, c)}
              {@const fades = audioFades(c)}
              {@const bends = audioFadeBends(c)}
              {@const gain = audioGain(c)}
              {@const gainDrag = blockDrag?.kind === 'audio-gain' && blockDrag.clip === c}
              <div
                class="block audio"
                class:selected
                class:missing
                class:moving={blockDrag?.kind === 'move' && blockDrag.items.some((it) => it.clip === c)}
                data-key={clipKey(t.id, c.id)}
                style:left={`${c.start * ppb}px`}
                style:width={`${c.length * ppb}px`}
                role="button"
                tabindex="-1"
                aria-pressed={selected}
                aria-label={`${c.name}, ${formatPosition(c.start)}, ${formatLength(c.length)}`}
                title={missing
                  ? `${c.name}: this sample is not in the library on this computer, so it is silent. Add it again with the same name to hear it.`
                  : `${c.name}: ${formatPosition(c.start)} – ${formatPosition(c.start + c.length)} (${formatLength(c.length)})`}
                onpointerdown={(e) => onaudiopointerdown(e, t, c)}
                onpointermove={(e) => onaudiopointermove(e, t, c)}
                onpointerleave={() => (splitHover = null)}
                ondblclick={(e) => {
                  const part = (e.target as HTMLElement).dataset;
                  const which = part['fade'];
                  if (which === 'in' || which === 'out') setAudioFade(c, which, 0);
                  else if (part['gain'] !== undefined) setAudioGain(c, 1);
                }}
                oncontextmenu={(e) => {
                  e.preventDefault();
                  if (!isClipSelected(t.id, c.id)) selectClip(t.id, c.id);
                  audioMenu = { x: e.clientX, y: e.clientY, track: t, clip: c, at: snap(bodyBeat(e), unitOf(e)) };
                }}
              >
                {#if wave}
                  <svg
                    class="wave"
                    viewBox={wave.viewBox}
                    preserveAspectRatio="none"
                    style:left={`${wave.x - 1}px`}
                    style:width={`${wave.w}px`}
                    style:transform={gain !== 1 ? `scaleY(${gain})` : undefined}
                    aria-hidden="true"
                  >
                    <polygon points={wave.points} />
                  </svg>
                {/if}
                {#if cutAt !== null}
                  <span class="split-line" style:left={`${(cutAt - c.start) * ppb}px`}></span>
                {/if}
                {#if fades.fadeIn > 0}
                  {@const curve = fadeCurve('in', bends.in)}
                  <svg class="fade" style:left="0" style:width={`${fades.fadeIn * ppb}px`} viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
                    <polygon points={curve.shade} />
                    <polyline class="fade-line" points={curve.line} />
                    <polyline class="bend-hit" data-bend="in" points={curve.line}><title>Drag up or down to bend the fade (Shift: finer), Ctrl+click: straight</title></polyline>
                  </svg>
                {/if}
                {#if fades.fadeOut > 0}
                  {@const curve = fadeCurve('out', bends.out)}
                  <svg class="fade" style:right="0" style:width={`${fades.fadeOut * ppb}px`} viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
                    <polygon points={curve.shade} />
                    <polyline class="fade-line" points={curve.line} />
                    <polyline class="bend-hit" data-bend="out" points={curve.line}><title>Drag up or down to bend the fade (Shift: finer), Ctrl+click: straight</title></polyline>
                  </svg>
                {/if}
                <span
                  class="gain-strip"
                  class:active={gainDrag}
                  data-gain
                  style:top={`${CLIP_NAME_H}px`}
                  style:cursor={GAIN_CURSOR}
                  title={`Clip volume ${formatGainDb(gain)}: drag up or down (Shift: finer), double-click for 0 dB`}
                ></span>
                {#each loopMarks(c) as x (x)}
                  <span class="loop-mark" style:left={`${x}px`}></span>
                {/each}
                <span class="clip-name" data-grab
                  >{#if c.reverse}<span class="clip-flag" title="Plays backwards">◂</span>{/if}{#if c.loop}<span
                      class="clip-flag"
                      title="Loops">↻</span
                    >{/if}{missing ? `${c.name} (missing)` : c.name}</span
                >
                <span class="edge start" data-edge="start"></span>
                <span class="edge end" data-edge="end"></span>
                <span
                  class="fade-handle in"
                  class:set={fades.fadeIn > 0}
                  data-fade="in"
                  style:left={`${fades.fadeIn * ppb}px`}
                  title="Fade in: drag to change, double-click to remove"
                ></span>
                <span
                  class="fade-handle out"
                  class:set={fades.fadeOut > 0}
                  data-fade="out"
                  style:right={`${fades.fadeOut * ppb}px`}
                  title="Fade out: drag to change, double-click to remove"
                ></span>
              </div>
            {/each}
            {#if dropOn?.track === t.id}
              <div class="block audio ghost" style:left={`${dropOn.start * ppb}px`} style:width={`${dropOn.length * ppb}px`}></div>
            {/if}
            {#if t.clips.length === 0}
              <span class="drop-hint">Drop samples here</span>
            {/if}
            {@render audioResizer(t)}
          </div>
        </div>
      {/each}
      <div class="add-audio-space" style:height={`${ADD_H}px`}></div>
      {#if loop.on}
        <div class="loop-shade" style:left={`${loop.start * ppb}px`} style:width={`${(loop.end - loop.start) * ppb}px`}></div>
      {/if}
      <div class="end-shade" style:left={`${end * ppb}px`}></div>
      <div class="playhead" style:transform={`translateX(${shownBeat * ppb}px)`}></div>
      {#if selectBox}
        <div class="select-box" style:left={`${selectBox.x}px`} style:top={`${selectBox.y}px`} style:width={`${selectBox.w}px`} style:height={`${selectBox.h}px`}></div>
      {/if}
    </div>
  </div>

  <!-- The overview of the whole song: drag its window to move through the timeline -->
  <div class="overview-label">Overview</div>
  <TrackOverview {viewW} {shownBeat} onview={setView} onfit={fitSong} />
</main>

{#if gainTip && blockDrag?.kind === 'audio-gain'}
  <div class="gain-tip" style:left={`${gainTip.x + 16}px`} style:top={`${gainTip.y - 8}px`}>
    {formatGainDb(audioGain(blockDrag.clip))}
  </div>
{/if}

{#if menu}
  {@const m = menu}
  <div class="backdrop" role="presentation" onpointerdown={() => (menu = null)} oncontextmenu={(e) => e.preventDefault()}></div>
  <div class="menu" role="menu" use:placeMenu={{ x: m.x, y: m.y }}>
    {#if banksOf(m.patch, m.clip) > 1}
    <div class="menu-caption">Pattern <kbd>A–{bankLetter(banksOf(m.patch, m.clip) - 1)}, M</kbd></div>
    <div class="menu-banks" role="group" aria-label="Pattern">
      {#each Array.from({ length: banksOf(m.patch, m.clip) }, (_, i) => i) as b (b)}
        <button
          type="button"
          role="menuitemradio"
          aria-checked={m.clip.bank === b}
          class:current={m.clip.bank === b}
          style:--bank-color={bankColor(b)}
          title={`Play pattern ${bankLetter(b)}`}
          onclick={() => setBank(m.patch, m.clip, b)}
        >
          {bankLetter(b)}
        </button>
      {/each}
      <button
        type="button"
        role="menuitemradio"
        aria-checked={m.clip.bank === BANK_FOLLOW}
        class:current={m.clip.bank === BANK_FOLLOW}
        style:--bank-color={bankColor(BANK_FOLLOW)}
        title="Only start and stop the sequencer while this block lasts; the pattern comes from the pattern input (key M)"
        onclick={() => setBank(m.patch, m.clip, BANK_FOLLOW)}
      >
        M
      </button>
    </div>
    <div class="menu-sep" role="separator"></div>
    {/if}
    <button type="button" role="menuitem" onclick={copyBlock}>Duplicate <kbd>Ctrl+D</kbd></button>
    <button type="button" role="menuitem" class="danger" onclick={deleteBlock}>Delete <kbd>Del</kbd></button>
  </div>
{/if}

{#if trackMenu}
  {@const m = trackMenu}
  <div class="backdrop" role="presentation" onpointerdown={() => (trackMenu = null)} oncontextmenu={(e) => e.preventDefault()}></div>
  <div class="menu" role="menu" use:placeMenu={{ x: m.x, y: m.y, above: m.above }}>
    {#if m.patch}
      {@const patch = m.patch}
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={!!patch.free}
        title="A Free patch ignores the timeline: its sequencers play the pattern chosen on the module"
        onclick={() => {
          if (patch.free) delete patch.free;
          else patch.free = true;
          trackMenu = null;
        }}>{patch.free ? '✓ ' : ''}Free (ignore the timeline)</button
      >
      <button
        type="button"
        role="menuitem"
        onclick={() => {
          addMenu = { x: m.x, y: m.y, above: m.above, patch };
          trackMenu = null;
        }}>Add automation…</button
      >
    {:else if m.track}
      {@const track = m.track}
      <button
        type="button"
        role="menuitem"
        class="danger"
        onclick={() => {
          removeAudioTrack(project, track.id);
          trackMenu = null;
        }}>Remove track</button
      >
    {/if}
  </div>
{/if}

{#if audioMenu}
  {@const m = audioMenu}
  <div class="backdrop" role="presentation" onpointerdown={() => (audioMenu = null)} oncontextmenu={(e) => e.preventDefault()}></div>
  <div class="menu" role="menu" use:placeMenu={{ x: m.x, y: m.y }}>
    <button
      type="button"
      role="menuitem"
      title="Cut the clip in two where you right-clicked"
      onclick={() => {
        splitAudio(m.track, m.clip, m.at);
        audioMenu = null;
      }}>Split here</button
    >
    <button
      type="button"
      role="menuitem"
      title="Cut the clip in two at the playhead"
      onclick={() => {
        splitAudio(m.track, m.clip, shownBeat);
        audioMenu = null;
      }}>Split at playhead <kbd>S</kbd></button
    >
    <div class="menu-sep" role="separator"></div>
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={!!m.clip.reverse}
      title="Play the clip backwards"
      onclick={() => {
        reverseSelected();
        audioMenu = null;
      }}>{m.clip.reverse ? '✓ ' : ''}Reverse <kbd>R</kbd></button
    >
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={!!m.clip.loop}
      title="Repeat the sample from where the clip starts in it to its end; drag the clip's end as far as you like"
      onclick={() => {
        loopSelected();
        audioMenu = null;
      }}>{m.clip.loop ? '✓ ' : ''}Loop</button
    >
    <div class="menu-sep" role="separator"></div>
    <button
      type="button"
      role="menuitem"
      onclick={() => {
        const audioCopies = duplicateAudioSelected();
        const patchBlocks = selectedBlocks().length > 0;
        duplicateSelected();
        if (audioCopies.length > 0) setClipSelection([...(patchBlocks ? clipSelection.keys : []), ...audioCopies]);
        audioMenu = null;
      }}>Duplicate <kbd>Ctrl+D</kbd></button
    >
    <button
      type="button"
      role="menuitem"
      class="danger"
      onclick={() => {
        deleteSelected();
        audioMenu = null;
      }}>Delete <kbd>Del</kbd></button
    >
  </div>
{/if}

{#if addMenu}
  {@const m = addMenu}
  {@const groups = automatableControls(m.patch)}
  <div class="backdrop" role="presentation" onpointerdown={() => (addMenu = null)} oncontextmenu={(e) => e.preventDefault()}></div>
  <div class="menu add-menu" role="menu" style:--track-color={channelColor(m.patch.color)} use:placeMenu={{ x: m.x, y: m.y, above: m.above }}>
    <div class="menu-caption">Automate a control of {m.patch.name}</div>
    {#each groups as g (g.module.id)}
      <div class="menu-group">{g.label}</div>
      {#each g.params as s (s.id)}
        {@const has = !!laneOf(m.patch, g.module.id, s.id)}
        <button
          type="button"
          role="menuitemcheckbox"
          aria-checked={has}
          class:has
          title={has ? 'Already automated' : `Automate ${g.label} · ${s.label}`}
          onclick={() => (has ? (addMenu = null) : addLane(m.patch, g.module.id, s.id, g.module.params[s.id] ?? s.default))}
        >
          <span class="check" aria-hidden="true">{has ? '✓' : ''}</span>{s.label}
        </button>
      {/each}
    {:else}
      <div class="menu-empty">This patch has no controls to automate yet.</div>
    {/each}
  </div>
{/if}

{#if laneMenu}
  {@const m = laneMenu}
  <div class="backdrop" role="presentation" onpointerdown={() => (laneMenu = null)} oncontextmenu={(e) => e.preventDefault()}></div>
  <div class="menu" role="menu" use:placeMenu={{ x: m.x, y: m.y }}>
    <button
      type="button"
      role="menuitem"
      class="danger"
      onclick={() => {
        removeLane(m.patch, m.lane.module, m.lane.param);
        laneMenu = null;
      }}>Remove automation</button
    >
  </div>
{/if}

<svelte:window {onkeydown} />

<style>
  .timeline {
    --header-w: 280px;
    --ruler-h: 50px;
    --grid-bar: rgb(255 255 255 / 0.1);
    --grid-beat: rgb(255 255 255 / 0.04);
    --grid-sixteenth: rgb(255 255 255 / 0.025);
    --loop-color: var(--signal-cv);
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: grid;
    grid-template-columns: var(--header-w) 1fr;
    grid-template-rows: var(--ruler-h) 1fr auto;
    background: var(--bg-canvas);
    overflow: hidden;
    user-select: none;
  }

  /* ---------- Overview at the bottom ---------- */
  .overview-label {
    display: flex;
    align-items: center;
    padding: 0 12px;
    background: var(--surface-bar);
    border-top: 1px solid var(--border-default);
    border-right: 1px solid var(--border-subtle);
    color: var(--text-muted);
    font-size: var(--text-xs);
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  .timeline > :global(.overview) {
    border-top: 1px solid var(--border-default);
  }

  /* ---------- Corner toolbar ---------- */
  .corner {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0 8px;
    background: var(--surface-bar);
    border-right: 1px solid var(--border-subtle);
    border-bottom: 1px solid var(--border-subtle);
  }
  .grow {
    flex: 1;
  }
  .tool {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 24px;
    padding: 0 8px;
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    background: var(--surface-control);
    color: var(--text-default);
    font-size: var(--text-sm);
    cursor: pointer;
  }
  .tool:hover {
    background: var(--surface-control-hover);
  }
  .tool.icon {
    width: 24px;
    padding: 0;
    justify-content: center;
  }
  .follow-toggle.on {
    background: var(--surface-control-hover);
    border-color: var(--border-focus);
  }
  .loop-toggle.on {
    background: var(--loop-color);
    border-color: var(--loop-color);
    color: var(--text-on-accent);
  }

  /* ---------- Ruler ---------- */
  .ruler {
    position: relative;
    overflow: hidden;
    background: var(--surface-bar);
    border-bottom: 1px solid var(--border-subtle);
    touch-action: none;
  }
  .ruler-inner {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    background-image: repeating-linear-gradient(to right, var(--grid-bar) 0 1px, transparent 1px var(--bar));
    background-size: 100% 10px;
    background-position: 0 100%;
    background-repeat: repeat-x;
  }
  .loop-range {
    position: absolute;
    top: 2px;
    height: 10px;
    border-radius: 3px;
    background: color-mix(in srgb, var(--loop-color) 22%, transparent);
    border: 1px solid color-mix(in srgb, var(--loop-color) 45%, transparent);
  }
  .loop-range.on {
    background: color-mix(in srgb, var(--loop-color) 70%, transparent);
    border-color: var(--loop-color);
  }
  .bar-label {
    position: absolute;
    top: 15px;
    padding-left: 4px;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--text-secondary);
    pointer-events: none;
  }
  /* Time in seconds, under the bar numbers. */
  .time-label {
    position: absolute;
    top: 31px;
    height: 14px;
    padding-left: 4px;
    border-left: 1px solid var(--border-default);
    font-family: var(--font-mono);
    font-size: 10px;
    line-height: 14px;
    color: var(--text-muted);
    white-space: nowrap;
    pointer-events: none;
  }
  .end-flag {
    position: absolute;
    top: 15px;
    height: 16px;
    padding: 0 5px 0 4px;
    transform: translateX(-100%);
    border-right: 2px solid var(--text-strong);
    font-size: var(--text-xs);
    line-height: 16px;
    color: var(--text-strong);
    background: var(--surface-control);
    border-radius: 3px 0 0 3px;
    pointer-events: none;
  }
  /* The playheads move with a transform on their own layer, so moving them redraws nothing else. */
  .playhead-mark {
    position: absolute;
    bottom: 0;
    left: 0;
    will-change: transform;
    width: 0;
    height: 0;
    margin-left: -6px;
    border-left: 6px solid transparent;
    border-right: 6px solid transparent;
    border-top: 9px solid var(--signal-audio);
    pointer-events: none;
  }

  /* ---------- Track names ---------- */
  .heads {
    position: relative;
    overflow: hidden;
    background: var(--surface-bar);
    border-right: 1px solid var(--border-subtle);
  }
  .track-head {
    border-bottom: 1px solid var(--border-default);
    border-left: 3px solid var(--track-color);
  }
  /* One line per track: name, level, mute, solo and the "⋯" menu. */
  .track-line {
    position: relative;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 6px 0 8px;
    font-size: var(--text-sm);
    font-weight: var(--weight-bold);
    color: var(--text-strong);
    background: color-mix(in srgb, var(--track-color) 14%, transparent);
  }
  .level-slot {
    flex: 0 1 96px;
    display: flex;
    min-width: 64px;
  }
  .mini.more {
    border-color: transparent;
    background: transparent;
    font-size: var(--text-sm);
  }
  .free-toggle {
    flex: none;
    height: 18px;
    padding: 0 6px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--surface-control);
    color: var(--text-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-bold);
    cursor: pointer;
  }
  .free-toggle:hover {
    background: var(--surface-control-hover);
    color: var(--text-default);
  }
  .free-toggle.on {
    border-color: var(--track-color);
    background: color-mix(in srgb, var(--track-color) 45%, transparent);
    color: var(--text-strong);
  }
  /* A Free patch ignores its blocks: they stay, faded. */
  .track.free .block:not(.ghost) {
    opacity: 0.35;
  }
  .dot {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--track-color);
  }
  .name,
  .name-slot {
    flex: 1;
    /* The name keeps this much (the level slider gives way first). */
    min-width: 46px;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .row-name {
    display: flex;
    align-items: center;
    padding: 0 8px 0 22px;
    font-size: var(--text-sm);
    color: var(--text-secondary);
    border-top: 1px solid var(--border-subtle);
  }
  .show-module {
    flex: none;
    margin-left: auto;
    width: 20px;
    height: 18px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: inherit;
    font-size: var(--text-sm);
    opacity: 0.55;
    cursor: pointer;
  }
  .show-module:hover {
    opacity: 1;
    background: rgb(255 255 255 / 0.12);
  }
  /* Lights up briefly after a jump from the module. */
  .row-name.flash,
  .lane-name.flash {
    animation: row-flash 1.4s ease-out;
  }
  @keyframes row-flash {
    0%,
    40% {
      background: color-mix(in srgb, var(--border-focus) 35%, transparent);
      color: var(--text-strong);
    }
  }

  /* ---------- Tracks ---------- */
  /* No sideways scrollbar: the overview below does that job. Sideways wheel scrolling is done in
     onwheel, since overflow-x: hidden turns off the browser's own. */
  .body {
    position: relative;
    overflow-x: hidden;
    overflow-y: auto;
  }
  .content {
    position: relative;
    min-height: 100%;
    background-image: repeating-linear-gradient(to right, var(--grid-bar) 0 1px, transparent 1px var(--bar));
  }
  .content.beats {
    background-image:
      repeating-linear-gradient(to right, var(--grid-bar) 0 1px, transparent 1px var(--bar)),
      repeating-linear-gradient(to right, var(--grid-beat) 0 1px, transparent 1px var(--ppb));
  }
  .content.beats.sixteenths {
    background-image:
      repeating-linear-gradient(to right, var(--grid-bar) 0 1px, transparent 1px var(--bar)),
      repeating-linear-gradient(to right, var(--grid-beat) 0 1px, transparent 1px var(--ppb)),
      repeating-linear-gradient(to right, var(--grid-sixteenth) 0 1px, transparent 1px calc(var(--ppb) / 4));
  }
  .track {
    border-bottom: 1px solid var(--border-default);
  }
  .track-top {
    background: color-mix(in srgb, var(--track-color) 10%, transparent);
  }
  .row {
    position: relative;
    border-top: 1px solid var(--border-subtle);
    cursor: crosshair;
  }
  .lane-resize {
    position: absolute;
    left: 0;
    right: 0;
    bottom: -3px;
    height: 7px;
    z-index: 2;
    cursor: ns-resize;
  }
  .lane-resize:hover,
  .lane-resize.active {
    background: linear-gradient(transparent 2px, var(--track-color) 2px, var(--track-color) 4px, transparent 4px);
  }
  .lane-row {
    position: relative;
    border-top: 1px dashed var(--border-subtle);
    background: rgb(0 0 0 / 0.12);
  }
  /* A Free patch ignores its automation too: the lines stay, faded. */
  .track.free .lane-row :global(svg) {
    opacity: 0.35;
  }
  .lane-name {
    position: relative;
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    padding: 0 6px 0 22px;
    border-top: 1px dashed var(--border-subtle);
    background: rgb(0 0 0 / 0.12);
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .lane-module {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .lane-param {
    flex: none;
    color: var(--text-default);
    font-weight: var(--weight-bold);
  }
  .lane-paused {
    flex: none;
    padding: 0 4px;
    border: 1px dashed var(--track-color);
    border-radius: var(--radius-sm);
    color: var(--track-color);
    font-size: 9px;
  }
  .lane-row.paused :global(svg) {
    opacity: 0.4;
  }
  .add-menu {
    max-height: min(420px, 70vh);
    overflow-y: auto;
    min-width: 200px;
  }
  .menu-group {
    padding: 6px 8px 2px;
    color: var(--text-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-bold);
  }
  .menu-empty {
    padding: 6px 8px;
    color: var(--text-muted);
    font-size: var(--text-sm);
  }
  .menu.add-menu button {
    justify-content: flex-start;
  }
  .add-menu .check {
    display: inline-block;
    width: 16px;
    color: var(--track-color);
  }
  .add-menu button.has {
    color: var(--text-muted);
  }
  .lane-remove {
    flex: none;
    margin-left: auto;
    width: 18px;
    height: 18px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: inherit;
    font-size: var(--text-sm);
    opacity: 0.6;
    cursor: pointer;
  }
  .lane-remove:hover {
    opacity: 1;
    background: rgb(255 255 255 / 0.12);
  }
  .fold {
    flex: none;
    width: 14px;
    height: 18px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--text-default);
    font-size: 11px;
    cursor: pointer;
    transition: transform 0.12s;
  }
  .fold.folded {
    transform: rotate(-90deg);
  }

  /* ---------- Blocks ---------- */
  .block {
    position: absolute;
    top: 3px;
    bottom: 3px;
    display: flex;
    align-items: stretch;
    padding: 4px 6px;
    overflow: hidden;
    border-radius: 5px;
    background: color-mix(in srgb, var(--bank-color, var(--track-color)) 38%, var(--surface-module));
    border: 1px solid color-mix(in srgb, var(--bank-color, var(--track-color)) 80%, black);
    cursor: grab;
    z-index: 1;
  }
  :global(html:not(.dragging)) .block:hover {
    background: color-mix(in srgb, var(--bank-color, var(--track-color)) 50%, var(--surface-module));
  }
  .block.selected {
    border-color: var(--text-strong);
    /* Inside the block: a ring outside it would be cut off at the left edge of the timeline. */
    box-shadow: inset 0 0 0 1px var(--text-strong);
    z-index: 2;
  }
  .block.moving {
    cursor: grabbing;
  }
  .select-box {
    position: absolute;
    z-index: 5;
    border: 1px dashed var(--text-strong);
    background: rgb(255 255 255 / 0.08);
    pointer-events: none;
  }
  .bank-label {
    align-self: flex-start;
    color: var(--text-strong);
    font-size: var(--text-xs);
    font-weight: var(--weight-bold);
    white-space: nowrap;
    pointer-events: none;
  }
  .edge {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 6px;
    cursor: ew-resize;
  }
  .edge.start {
    left: 0;
  }
  .edge.end {
    right: 0;
  }

  /* ---------- Audio tracks ---------- */
  .mini {
    flex: none;
    width: 18px;
    height: 18px;
    padding: 0;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--surface-control);
    color: var(--text-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-bold);
    line-height: 1;
    cursor: pointer;
  }
  .mini:hover {
    background: var(--surface-control-hover);
    color: var(--text-default);
  }
  .mini.mute.on {
    border-color: var(--danger);
    background: color-mix(in srgb, var(--danger) 45%, transparent);
    color: var(--text-strong);
  }
  .mini.solo.on {
    border-color: var(--track-color);
    background: color-mix(in srgb, var(--track-color) 55%, transparent);
    color: var(--text-strong);
  }
  .audio-row {
    background: color-mix(in srgb, var(--track-color) 8%, transparent);
  }
  .drop-hint {
    position: absolute;
    left: 12px;
    top: 50%;
    transform: translateY(-50%);
    color: var(--text-muted);
    font-size: var(--text-sm);
    font-style: italic;
    pointer-events: none;
  }
  .add-audio {
    display: flex;
    align-items: center;
    padding: 0 8px;
    border-left: 3px solid transparent;
  }
  .add-audio button {
    flex: 1;
    height: 24px;
    border: 1px dashed var(--border-strong);
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font-size: var(--text-sm);
    cursor: pointer;
  }
  .add-audio button:hover {
    background: var(--surface-control-hover);
    color: var(--text-strong);
  }
  .audio-row {
    cursor: default;
  }
  .audio-row.drop {
    background: color-mix(in srgb, var(--track-color) 14%, transparent);
  }
  .track.silent .block.audio {
    opacity: 0.4;
  }
  /* Audio clips move by their name strip only; the waveform is for placing the playhead and cuts. */
  .block.audio {
    padding: 0;
    background: color-mix(in srgb, var(--track-color) 34%, var(--surface-module));
    border-color: color-mix(in srgb, var(--track-color) 80%, black);
    cursor: text;
  }
  .block.audio.moving,
  .block.audio.moving .clip-name {
    cursor: grabbing;
  }
  /* Where a cut would go: follows the pointer over the waveform, stays while the menu is open. */
  .split-line {
    position: absolute;
    top: 15px;
    bottom: 0;
    width: 0;
    margin-left: -1px;
    border-left: 1px dashed var(--text-strong);
    pointer-events: none;
    z-index: 1;
  }
  :global(html.dragging) .split-line {
    display: none;
  }
  /* A fade: the part above its line is shaded, over the waveform. */
  .block.audio .fade {
    position: absolute;
    top: 15px;
    height: calc(100% - 15px);
    pointer-events: none;
    overflow: visible;
  }
  .block.audio .fade polygon {
    fill: rgb(0 0 0 / 0.4);
  }
  .block.audio .fade .fade-line {
    fill: none;
    stroke: var(--text-strong);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  /* A wider, invisible line over the fade's line, to grab and bend it. */
  .block.audio .fade .bend-hit {
    fill: none;
    stroke: transparent;
    stroke-width: 10;
    vector-effect: non-scaling-stroke;
    pointer-events: stroke;
    cursor: ns-resize;
  }
  :global(html:not(.dragging)) .block.audio .fade:has(.bend-hit:hover) .fade-line {
    stroke-width: 2;
  }
  /* The fade handles: just under the name strip, at the end of each fade. Shown when the pointer is
     on the clip or the clip is selected; a set fade also shows by its line. */
  .fade-handle {
    position: absolute;
    top: 15px;
    z-index: 3;
    width: 7px;
    height: 7px;
    border: 1px solid var(--text-strong);
    background: color-mix(in srgb, var(--track-color) 60%, var(--surface-module));
    cursor: ew-resize;
    opacity: 0;
  }
  .fade-handle.in.set {
    transform: translateX(-50%);
  }
  .fade-handle.out.set {
    transform: translateX(50%);
  }
  .block.audio:hover .fade-handle,
  .block.audio.selected .fade-handle {
    opacity: 1;
  }
  /* A slightly larger area to grab than the square shows, so the volume strip beside it is not hit. */
  .fade-handle::before {
    content: '';
    position: absolute;
    inset: -4px;
  }
  .fade-handle:hover {
    background: var(--text-strong);
  }
  /* The clip volume strip, just under the name: grab it and drag up or down (as in other DAWs, the
     waveform shows the volume, there is no line). It lights up a little under the pointer. */
  .gain-strip {
    position: absolute;
    left: 8px;
    right: 8px;
    height: 8px;
    z-index: 2;
  }
  :global(html:not(.dragging)) .block.audio:not(:has(.fade-handle:hover)) .gain-strip:hover,
  .gain-strip.active {
    background: rgb(255 255 255 / 0.14);
  }
  /* The clip volume in dB next to the pointer, while it is dragged. */
  .gain-tip {
    position: fixed;
    z-index: 100000;
    padding: 0 5px;
    border-radius: 3px;
    background: rgb(0 0 0 / 0.75);
    color: var(--text-strong);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    line-height: 16px;
    white-space: nowrap;
    pointer-events: none;
  }
  :global(html:not(.dragging)) .block.audio:hover {
    background: color-mix(in srgb, var(--track-color) 46%, var(--surface-module));
  }
  .block.audio.ghost {
    background: color-mix(in srgb, var(--track-color) 30%, transparent);
    border-style: dashed;
    pointer-events: none;
  }
  .block.audio.missing {
    background: repeating-linear-gradient(135deg, rgb(0 0 0 / 0.25) 0 6px, transparent 6px 12px), var(--surface-module);
    border-style: dashed;
  }
  .block.audio .wave {
    position: absolute;
    top: 17px;
    bottom: 2px;
    height: calc(100% - 19px);
    pointer-events: none;
  }
  /* The zero line, behind the waveform. */
  .block.audio::before {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    top: calc(50% + 7px);
    height: 1px;
    background: rgb(255 255 255 / 0.2);
    pointer-events: none;
  }
  .block.audio .wave polygon {
    fill: color-mix(in srgb, var(--track-color) 85%, white);
    opacity: 0.8;
  }
  /* The name sits in a strip above the waveform, so the two do not run into each other. */
  /* Where a looping clip starts its sample part over again. */
  .loop-mark {
    position: absolute;
    top: 15px;
    bottom: 0;
    width: 0;
    border-left: 1px dashed rgb(255 255 255 / 0.35);
    pointer-events: none;
  }
  /* Small signs before the clip's name: reversed, looping. */
  .clip-flag {
    margin-right: 4px;
    pointer-events: none;
  }
  .block.audio .clip-name {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 15px;
    padding: 0 6px;
    overflow: hidden;
    background: rgb(0 0 0 / 0.3);
    color: var(--text-strong);
    font-size: var(--text-xs);
    font-weight: var(--weight-bold);
    line-height: 15px;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: grab;
  }
  :global(html:not(.dragging)) .block.audio .clip-name:hover {
    background: rgb(0 0 0 / 0.45);
  }

  /* ---------- Block menu ---------- */
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 260000;
  }
  .menu {
    position: fixed;
    z-index: 260001;
    min-width: 170px;
    padding: 4px;
    display: flex;
    flex-direction: column;
    background: var(--surface-module);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    box-shadow: 0 10px 30px rgb(0 0 0 / 0.5);
  }
  .menu button {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    height: 28px;
    padding: 0 8px;
    border: none;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-default);
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }
  .menu button:hover {
    background: var(--surface-control-hover);
  }
  .menu button.danger {
    color: var(--danger);
  }
  .menu-caption {
    display: flex;
    justify-content: space-between;
    padding: 4px 8px 2px;
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  .menu-banks {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 3px;
    padding: 2px 4px 4px;
  }
  .menu .menu-banks button {
    justify-content: center;
    height: 24px;
    padding: 0;
    border: 1px solid color-mix(in srgb, var(--bank-color) 60%, transparent);
    background: color-mix(in srgb, var(--bank-color) 18%, transparent);
    font-weight: var(--weight-bold);
  }
  .menu .menu-banks button:hover {
    background: color-mix(in srgb, var(--bank-color) 35%, transparent);
  }
  .menu .menu-banks button.current {
    border-color: var(--text-strong);
    background: color-mix(in srgb, var(--bank-color) 55%, transparent);
    color: var(--text-strong);
  }
  .menu-sep {
    height: 1px;
    margin: 3px 4px;
    background: var(--border-strong);
  }
  kbd {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .loop-shade {
    position: absolute;
    top: 0;
    bottom: 0;
    background: color-mix(in srgb, var(--loop-color) 7%, transparent);
    border-left: 1px solid color-mix(in srgb, var(--loop-color) 50%, transparent);
    border-right: 1px solid color-mix(in srgb, var(--loop-color) 50%, transparent);
    pointer-events: none;
  }
  .end-shade {
    position: absolute;
    top: 0;
    bottom: 0;
    right: 0;
    background: rgb(0 0 0 / 0.28);
    border-left: 2px solid var(--text-strong);
    pointer-events: none;
  }
  .playhead {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    will-change: transform;
    width: 2px;
    margin-left: -1px;
    background: var(--signal-audio);
    pointer-events: none;
  }
</style>
