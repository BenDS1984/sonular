/**
 * Translate the user's project (patches of modules with named ports) into the engine's single
 * graph (kinds, port indexes). All patches play together: each module becomes a node with the id
 * "<patch id>/<module id>", and each patch's Channel is a sink on the master bus.
 */
import type { ModuleDefinition } from '../modules/types';
import { audioFadeBends, audioFades, audioGain } from '../patch/audioTracks';
import { FADE_LINEAR, fadePower } from './core/fadeCurve';
import { CHANNEL_TYPE } from '../patch/operations';
import { holdsSteps } from '../patch/timeline';
import type { AudioTrack, Patch, Project } from '../patch/types';
import type { EngineAudioClip, EngineClip, EnginePatch } from './core/types';
import type { EngineLane } from './core/automation';
import { toNormalized } from '../ui/scale';

type DefinitionLookup = (type: string) => ModuleDefinition | undefined;

/** Engine node id of a module in a patch. */
export const nodeIdOf = (patchId: string, moduleId: string) => `${patchId}/${moduleId}`;

const isOn = (v: number | undefined) => (v ?? 0) >= 0.5;

function channelOf(patch: Patch) {
  return patch.modules.find((m) => m.type === CHANNEL_TYPE);
}

/**
 * Which patches are heard: not muted, and, when any channel is soloed, soloed themselves.
 * Several solos can be on at once; mute wins over solo.
 */
export function audiblePatches(project: Project): Set<string> {
  const anySolo = anySoloed(project);
  const heard = new Set<string>();
  for (const p of project.patches) {
    const ch = channelOf(p);
    if (!ch || isOn(ch.params['mute'])) continue;
    if (anySolo && !isOn(ch.params['solo'])) continue;
    heard.add(p.id);
  }
  return heard;
}

/** A patch is watched when it is heard or on screen: only then do its always-rendering modules run. */
function watched(project: Project, heard: Set<string>, patchId: string): boolean {
  return heard.has(patchId) || patchId === project.activePatch;
}

/** Whether any channel, of a patch or an audio track, is soloed. */
function anySoloed(project: Project): boolean {
  return project.patches.some((p) => isOn(channelOf(p)?.params['solo'])) || project.audioTracks.some((t) => t.solo);
}

/** Which audio tracks are heard: the same rules as for the patches' channels. */
export function audibleAudioTracks(project: Project): Set<string> {
  const anySolo = anySoloed(project);
  const heard = new Set<string>();
  for (const t of project.audioTracks) {
    if (t.mute || (anySolo && !t.solo)) continue;
    heard.add(t.id);
  }
  return heard;
}

/** Engine node id of an audio track (its channel on the master bus). */
export const audioNodeId = (trackId: string) => nodeIdOf('audio', trackId);

/** An audio track's sample clips as the engine takes them, sorted by start. */
export function engineAudioClips(track: AudioTrack): EngineAudioClip[] {
  return track.clips
    .map((c) => {
      const clip: EngineAudioClip = { sample: c.sample, start: c.start, end: c.start + c.length, offset: c.offset };
      const { fadeIn, fadeOut } = audioFades(c);
      const bends = audioFadeBends(c);
      if (fadeIn > 0) {
        clip.fadeIn = fadeIn;
        if (bends.in !== FADE_LINEAR) clip.fadeInPower = fadePower(bends.in);
      }
      if (fadeOut > 0) {
        clip.fadeOut = fadeOut;
        if (bends.out !== FADE_LINEAR) clip.fadeOutPower = fadePower(bends.out);
      }
      const gain = audioGain(c);
      if (gain !== 1) clip.gain = gain;
      if (c.reverse) clip.reverse = true;
      if (c.loop) {
        clip.loopStart = c.loop.start;
        clip.loopEnd = c.loop.end;
      }
      return clip;
    })
    .sort((a, b) => a.start - b.start);
}

export function toEnginePatch(project: Project, getDef: DefinitionLookup): EnginePatch {
  const heard = audiblePatches(project);
  const nodes: EnginePatch['nodes'] = [];
  const connections: EnginePatch['connections'] = [];
  for (const patch of project.patches) {
    const defs = new Map<string, ModuleDefinition>();
    for (const m of patch.modules) {
      const def = getDef(m.type);
      if (!def) continue;
      defs.set(m.id, def);
      const node: EnginePatch['nodes'][number] = { id: nodeIdOf(patch.id, m.id), kind: def.engine, params: { ...m.params }, ...(m.sample ? { sample: m.sample } : {}) };
      if (m.type === CHANNEL_TYPE) node.active = heard.has(patch.id);
      if (!watched(project, heard, patch.id)) node.observed = false;
      if (def.banks) node.clips = engineClips(patch, m.id);
      nodes.push(node);
    }
    for (const c of patch.cables) {
      const from = defs.get(c.from.module);
      const to = defs.get(c.to.module);
      if (!from || !to) continue;
      const fromPort = from.outputs.findIndex((p) => p.id === c.from.port);
      const toPort = to.inputs.findIndex((p) => p.id === c.to.port);
      if (fromPort < 0 || toPort < 0) continue;
      connections.push({
        from: { node: nodeIdOf(patch.id, c.from.module), port: fromPort },
        to: { node: nodeIdOf(patch.id, c.to.module), port: toPort },
      });
    }
  }
  const audioHeard = audibleAudioTracks(project);
  for (const track of project.audioTracks) {
    nodes.push({
      id: audioNodeId(track.id),
      kind: 'native:audiotrack',
      params: { level: track.level, pan: track.pan },
      audioClips: engineAudioClips(track),
      active: audioHeard.has(track.id),
    });
  }
  return { nodes, connections };
}

/**
 * The graph for exporting: as for playback, but only what plays from the timeline is heard. Free
 * patches (which ignore the timeline) are switched off, like muted ones, and a sequencer without
 * blocks stays quiet.
 */
export function toExportPatch(project: Project, getDef: DefinitionLookup): EnginePatch {
  const graph = toEnginePatch(project, getDef);
  const free = new Set(project.patches.filter((p) => p.free).map((p) => p.id));
  for (const node of graph.nodes) {
    const patchId = node.id.slice(0, node.id.indexOf('/'));
    if (node.active !== undefined && free.has(patchId)) node.active = false;
  }
  return graph;
}

/** A block that never plays (it ends before the song begins): a sequencer that follows the timeline but has no blocks. */
const QUIET_BLOCK: EngineClip = { start: -2, end: -1, bank: 0 };

/**
 * A module's timeline blocks as the engine takes them, sorted by start. None for a Free patch: its
 * sequencers then play the pattern chosen on the module. A patch that follows the timeline gives a
 * sequencer without blocks one that never plays, so it stays silent instead of running on its own.
 */
export function engineClips(patch: Patch, moduleId: string): EngineClip[] {
  if (patch.free) return [];
  const clips = patch.clips
    .filter((c) => c.module === moduleId)
    .map((c) => ({ start: c.start, end: c.start + c.length, bank: c.bank }))
    .sort((a, b) => a.start - b.start);
  return clips.length > 0 ? clips : [QUIET_BLOCK];
}

/**
 * Every automation lane of the project as the engine takes it: points as knob positions, sorted
 * by time. None for Free patches, lanes without points, controls that no longer exist, or controls
 * the user took over (`paused`: keys "<patch id>/<module id>:<param>").
 */
export function engineLanes(project: Project, getDef: DefinitionLookup, paused: Record<string, true> = {}): EngineLane[] {
  const lanes: EngineLane[] = [];
  for (const patch of project.patches) {
    if (patch.free) continue;
    for (const l of patch.lanes) {
      const m = patch.modules.find((x) => x.id === l.module);
      const spec = m && getDef(m.type)?.params.find((s) => s.id === l.param);
      if (!spec || l.points.length === 0 || paused[`${patch.id}/${l.module}:${l.param}`]) continue;
      const scale = spec.scale ?? 'linear';
      const points = [...l.points].sort((a, b) => a.time - b.time);
      lanes.push({
        node: nodeIdOf(patch.id, l.module),
        param: l.param,
        times: points.map((pt) => pt.time),
        positions: points.map((pt) => toNormalized(pt.value, spec.min, spec.max, scale)),
        curves: points.map((pt) => pt.curve ?? 0),
        min: spec.min,
        max: spec.max,
        scale,
        // 0 = glide; choices and switches hold each point at their step.
        step: holdsSteps(spec) ? spec.step! : 0,
      });
    }
  }
  return lanes;
}

/** A string that changes only when modules or cables change (not when parameters move). */
export function structureKey(project: Project): string {
  const heard = audiblePatches(project);
  return project.patches
    .map((patch) => {
      const mods = patch.modules.map((m) => `${m.id}/${m.type}/${m.sample ?? ''}`).join(',');
      const cables = patch.cables.map((c) => `${c.from.module}.${c.from.port}>${c.to.module}.${c.to.port}`).join(',');
      return `${patch.id}${watched(project, heard, patch.id) ? '' : '!'}:${mods}|${cables}`;
    })
    .concat(project.audioTracks.map((t) => `audio:${t.id}`))
    .join(';');
}
