/**
 * The .sonular file format: plain, readable JSON with a format name and version number.
 *
 * Reading is forgiving: unknown modules, missing or out-of-range parameters and dangling cables
 * are repaired or dropped with a warning, so a file never fails to open because of one bad
 * entry. Older versions are upgraded step by step through MIGRATIONS.
 */
import { clampFadeBend, FADE_LINEAR } from '../engine/core/fadeCurve';
import { clampTempo, DEFAULT_TEMPO } from '../engine/core/Transport';
import type { ModuleDefinition } from '../modules/types';
import { parseEmbedded, type EmbeddedSample } from '../samples/embedded';
import { ensureChannel } from './operations';
import { AUDIO_MAX_LEVEL, AUDIO_TRACK_HEIGHT, clampAudioHeight, clampClipGain } from './audioTracks';
import { BEATS_PER_BAR, clampBank, clampLaneHeight, emptyTimeline, hasBanks, LANE_HEIGHT, MAX_BEATS, MIN_CLIP_LENGTH } from './timeline';
import type {
  AudioClip,
  AudioTrack,
  AutomationLane,
  Cable,
  Clip,
  ModuleGroup,
  ModuleInstance,
  Patch,
  Project,
  Timeline,
} from './types';

/** Longest name a module, group or audio track can have. */
const MAX_NAME_LENGTH = 40;

export const FILE_FORMAT = 'sonular-project';
/** Format name of version 1 files, which held a single patch. */
const LEGACY_FORMAT = 'sonular-patch';
export const FILE_VERSION = 5;
export const FILE_EXTENSION = '.sonular';

export interface ProjectFile {
  format: typeof FILE_FORMAT;
  version: number;
  savedAt: string;
  project: Project;
  /** The audio files of the samples the project uses (left out when there are none). */
  samples?: EmbeddedSample[];
}

export type DefinitionLookup = (type: string) => ModuleDefinition | undefined;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A clip's loop from a file: a part of the sample in seconds, or nothing when it is not valid. */
function readLoop(v: unknown): { loop?: { start: number; end: number } } {
  if (!isObject(v) || !isFiniteNumber(v['start']) || !isFiniteNumber(v['end'])) return {};
  const start = Math.max(0, v['start']);
  return v['end'] > start ? { loop: { start, end: v['end'] } } : {};
}
const asString = (v: unknown, fallback: string) => (typeof v === 'string' && v.trim() ? v : fallback);

/**
 * Upgrades from version N to N+1, keyed by N. When the format changes, bump FILE_VERSION and add
 * a function here that rewrites the old data into the new shape.
 */
const MIGRATIONS: Record<number, (data: Record<string, unknown>) => Record<string, unknown>> = {
  // 1 → 2: a file held one patch; now it holds a project with a list of patches. The old patch
  // becomes the project's only patch, and its name, tempo and limiter become the project's.
  1: (data) => {
    const old = isObject(data['patch']) ? data['patch'] : {};
    return {
      ...data,
      format: FILE_FORMAT,
      project: {
        // The old default name becomes the new default, so saving still asks for a real name.
        name: old['name'] === 'Untitled patch' ? undefined : old['name'],
        tempo: old['tempo'],
        limiter: old['limiter'],
        activePatch: 'p1',
        patches: [{ id: 'p1', name: 'Patch 1', color: 0, modules: old['modules'], cables: old['cables'], groups: old['groups'], view: old['view'] }],
      },
    };
  },
  // 2 → 3: the Output module became the Channel (the patch's mixer strip). Same id, cables and
  // volume: "volume" is now "level", with the same gain for the same value.
  2: (data) => {
    const project = isObject(data['project']) ? data['project'] : {};
    const patches = Array.isArray(project['patches']) ? project['patches'] : [];
    return {
      ...data,
      project: {
        ...project,
        patches: patches.map((p) => {
          if (!isObject(p) || !Array.isArray(p['modules'])) return p;
          return {
            ...p,
            modules: p['modules'].map((m) => {
              if (!isObject(m) || m['type'] !== 'output') return m;
              const params = isObject(m['params']) ? m['params'] : {};
              return { ...m, type: 'channel', params: { level: params['volume'] ?? 0.5 } };
            }),
          };
        }),
      },
    };
  },
  // 3 → 4: the timeline (blocks, automation, loop, song end) was added. Nothing to rewrite: older
  // files get an empty timeline when read. The version went up so an older Sonular refuses these
  // files instead of opening them and silently dropping the timeline.
  3: (data) => data,
  // 4 → 5: audio tracks were added. Older files get none when read; the version went up so an older
  // Sonular refuses these files instead of silently dropping the tracks.
  4: (data) => data,
};

export function serializeProject(project: Project, now = new Date(), samples: readonly EmbeddedSample[] = []): string {
  const file: ProjectFile = {
    format: FILE_FORMAT,
    version: FILE_VERSION,
    savedAt: now.toISOString(),
    project: {
      name: project.name,
      tempo: project.tempo,
      ...(project.limiter === false ? { limiter: false } : {}),
      masterLevel: project.masterLevel,
      activePatch: project.activePatch,
      timeline: { end: project.timeline.end, loop: { ...project.timeline.loop } },
      audioTracks: project.audioTracks.map((t) => ({
        id: t.id,
        name: t.name,
        color: t.color,
        level: t.level,
        pan: t.pan,
        send1: t.send1,
        send2: t.send2,
        mute: t.mute,
        solo: t.solo,
        ...(t.height ? { height: t.height } : {}),
        clips: t.clips.map((c) => ({
          id: c.id,
          sample: c.sample,
          name: c.name,
          start: c.start,
          length: c.length,
          offset: c.offset,
          ...(c.fadeIn ? { fadeIn: c.fadeIn } : {}),
          ...(c.fadeOut ? { fadeOut: c.fadeOut } : {}),
          ...(c.fadeIn && c.fadeInBend !== undefined ? { fadeInBend: c.fadeInBend } : {}),
          ...(c.fadeOut && c.fadeOutBend !== undefined ? { fadeOutBend: c.fadeOutBend } : {}),
          ...(c.gain !== undefined && c.gain !== 1 ? { gain: c.gain } : {}),
          ...(c.reverse ? { reverse: true } : {}),
          ...(c.loop ? { loop: { start: c.loop.start, end: c.loop.end } } : {}),
        })),
      })),
      patches: project.patches.map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        modules: p.modules.map((m) => ({ id: m.id, type: m.type, x: m.x, y: m.y, params: { ...m.params }, ...(m.name ? { name: m.name } : {}), ...(m.minimized ? { minimized: true } : {}), ...(m.sample ? { sample: m.sample } : {}) })),
        cables: p.cables.map((c) => ({ id: c.id, from: { ...c.from }, to: { ...c.to } })),
        ...(p.groups?.length
          ? { groups: p.groups.map((g) => ({ id: g.id, name: g.name, moduleIds: [...g.moduleIds], collapsed: g.collapsed })) }
          : {}),
        view: { ...p.view, ...(p.view.laneHeights ? { laneHeights: { ...p.view.laneHeights } } : {}) },
        clips: p.clips.map((c) => ({ id: c.id, module: c.module, start: c.start, length: c.length, bank: c.bank })),
        lanes: p.lanes.map((l) => ({ module: l.module, param: l.param, points: l.points.map((pt) => ({ ...pt })) })),
        ...(p.free ? { free: true } : {}),
      })),
    },
    ...(samples.length ? { samples: [...samples] } : {}),
  };
  return JSON.stringify(file, null, 2);
}

export interface ParseResult {
  project: Project;
  /** Human-readable notes about anything that had to be repaired or dropped. */
  warnings: string[];
  /** Samples that came with the file (to be added to the library); empty for the autosaved copy. */
  samples: EmbeddedSample[];
}

export class ProjectFileError extends Error {}

/** Parse and validate a .sonular file. Throws ProjectFileError if it isn't a Sonular file at all. */
export function parseProjectFile(text: string, getDef: DefinitionLookup, fallbackName = 'Untitled project'): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ProjectFileError('This file is not a Sonular project (it is not valid JSON).');
  }
  if (!isObject(data) || (data['format'] !== FILE_FORMAT && data['format'] !== LEGACY_FORMAT)) {
    throw new ProjectFileError('This file is not a Sonular project.');
  }
  let version = data['version'];
  if (!isFiniteNumber(version) || version < 1) throw new ProjectFileError('This file has no valid version.');
  if (version > FILE_VERSION) {
    throw new ProjectFileError('This project was saved by a newer version of Sonular. Update Sonular to open it.');
  }
  let current: Record<string, unknown> = data;
  while (version < FILE_VERSION) {
    const migrate = MIGRATIONS[version];
    if (!migrate) throw new ProjectFileError(`Cannot upgrade files of version ${version}.`);
    current = migrate(current);
    version++;
  }
  return { ...validateProject(current['project'], getDef, fallbackName), samples: parseEmbedded(current['samples']) };
}

/** Repair a project-shaped value into a valid Project (at least one patch, unique ids). Also used for the autosaved copy. */
export function validateProject(raw: unknown, getDef: DefinitionLookup, fallbackName = 'Untitled project'): Omit<ParseResult, 'samples'> {
  const src = isObject(raw) ? raw : {};
  const warnings: string[] = [];
  const rawPatches = (Array.isArray(src['patches']) ? src['patches'] : []).filter(isObject);
  const valid = (id: unknown): id is string => typeof id === 'string' && /^p\d+$/.test(id);
  const patches: Patch[] = [];
  const ids = new Set<string>();
  for (const [i, rp] of rawPatches.entries()) {
    let id = valid(rp['id']) ? rp['id'] : '';
    if (!id || ids.has(id)) {
      let n = 1;
      while (ids.has(`p${n}`) || rawPatches.some((o) => o['id'] === `p${n}`)) n++;
      id = `p${n}`;
    }
    ids.add(id);
    const name = asString(rp['name'], `Patch ${i + 1}`);
    const color = isFiniteNumber(rp['color']) && rp['color'] >= 0 ? Math.floor(rp['color']) : 0;
    const { modules, cables, groups, view, warnings: w } = validatePatchContent(rp, getDef);
    const patch: Patch = { id, name, color, modules, cables, ...(groups.length ? { groups } : {}), view, clips: [], lanes: [] };
    patch.clips = validateClips(rp['clips'], modules, getDef, w);
    patch.lanes = validateLanes(rp['lanes'], modules, getDef, w);
    if (rp['free'] === true) patch.free = true;
    w.push(...ensureChannel(patch, getDef));
    const prefix = rawPatches.length > 1 ? `${name}: ` : '';
    for (const msg of w) warnings.push(prefix + msg);
    patches.push(patch);
  }
  if (patches.length === 0) {
    const patch: Patch = {
      id: 'p1',
      name: 'Patch 1',
      color: 0,
      modules: [],
      cables: [],
      view: { x: 0, y: 0, zoom: 1 },
      clips: [],
      lanes: [],
    };
    ensureChannel(patch, getDef);
    patches.push(patch);
  }
  const activePatch = valid(src['activePatch']) && ids.has(src['activePatch']) ? src['activePatch'] : patches[0]!.id;

  // Files from before the tempo existed play at the default tempo.
  const tempo = isFiniteNumber(src['tempo']) ? clampTempo(src['tempo']) : DEFAULT_TEMPO;

  // Files from before the master channel existed play at 0 dB, as they did then.
  const ml = src['masterLevel'];
  const masterLevel = isFiniteNumber(ml) ? Math.min(2, Math.max(0, ml)) : 1;

  const timeline = validateTimeline(src['timeline']);

  return {
    project: {
      name: asString(src['name'], fallbackName),
      tempo,
      ...(src['limiter'] === false ? { limiter: false } : {}),
      masterLevel,
      patches,
      activePatch,
      timeline,
      audioTracks: validateAudioTracks(src['audioTracks'], warnings),
    },
    warnings,
  };
}

const clampBeats = (v: number) => Math.min(MAX_BEATS, Math.max(0, v));

/** Song end and loop; files from before the timeline get the defaults. */
function validateTimeline(raw: unknown): Timeline {
  const t = emptyTimeline();
  if (!isObject(raw)) return t;
  if (isFiniteNumber(raw['end'])) t.end = Math.max(1, clampBeats(raw['end']));
  const loop = isObject(raw['loop']) ? raw['loop'] : {};
  let start = isFiniteNumber(loop['start']) ? clampBeats(loop['start']) : t.loop.start;
  let end = isFiniteNumber(loop['end']) ? clampBeats(loop['end']) : t.loop.end;
  // A loop needs some length: an empty or reversed one becomes one bar from its start.
  if (end <= start) {
    start = Math.min(start, MAX_BEATS - BEATS_PER_BAR);
    end = start + BEATS_PER_BAR;
  }
  t.loop = { on: loop['on'] === true, start, end };
  return t;
}

/**
 * Blocks of one patch: only on modules that have banks, inside the song range, with a bank that
 * exists, and never overlapping another block on the same row.
 */
function validateClips(raw: unknown, modules: ModuleInstance[], getDef: DefinitionLookup, warnings: string[]): Clip[] {
  const candidates: Clip[] = [];
  let dropped = 0;
  for (const c of Array.isArray(raw) ? raw : []) {
    const module = isObject(c) ? modules.find((m) => m.id === c['module']) : undefined;
    const def = module && getDef(module.type);
    if (!isObject(c) || !module || !hasBanks(def) || !isFiniteNumber(c['start']) || !isFiniteNumber(c['length'])) {
      dropped++;
      continue;
    }
    const start = clampBeats(c['start']);
    const length = Math.min(MAX_BEATS - start, c['length']);
    if (length < MIN_CLIP_LENGTH) {
      dropped++;
      continue;
    }
    const bank = clampBank(def, isFiniteNumber(c['bank']) ? c['bank'] : 0);
    const id = typeof c['id'] === 'string' ? c['id'] : '';
    candidates.push({ id, module: module.id, start, length, bank });
  }
  // In order of start; a block that begins inside the previous block on its row is dropped.
  candidates.sort((a, b) => a.start - b.start);
  const rowEnd = new Map<string, number>();
  const clips: Clip[] = [];
  for (const c of candidates) {
    if (c.start < (rowEnd.get(c.module) ?? 0)) {
      dropped++;
      continue;
    }
    rowEnd.set(c.module, c.start + c.length);
    clips.push(c);
  }
  // Ids must look like b1, b2, ... and be unique; others get fresh ones past every id in use.
  const ids = new Set<string>();
  for (const c of clips) {
    if (/^b\d+$/.test(c.id) && !ids.has(c.id)) ids.add(c.id);
    else c.id = '';
  }
  let next = Math.max(0, ...[...ids].map((id) => Number(id.slice(1))));
  for (const c of clips) if (!c.id) c.id = `b${++next}`;
  if (dropped) warnings.push(`Removed ${dropped} timeline block${dropped > 1 ? 's' : ''} that could not be placed.`);
  return clips;
}

/** Automation lanes of one patch: one per existing control, points in range and sorted by time. */
function validateLanes(
  raw: unknown,
  modules: ModuleInstance[],
  getDef: DefinitionLookup,
  warnings: string[],
): AutomationLane[] {
  const lanes: AutomationLane[] = [];
  let dropped = 0;
  for (const l of Array.isArray(raw) ? raw : []) {
    const module = isObject(l) ? modules.find((m) => m.id === l['module']) : undefined;
    const spec = isObject(l) && module ? getDef(module.type)?.params.find((p) => p.id === l['param']) : undefined;
    if (!isObject(l) || !module || !spec || lanes.some((o) => o.module === module.id && o.param === spec.id)) {
      dropped++;
      continue;
    }
    const points: AutomationLane['points'] = [];
    for (const pt of Array.isArray(l['points']) ? l['points'] : []) {
      if (!isObject(pt) || !isFiniteNumber(pt['time']) || !isFiniteNumber(pt['value'])) continue;
      const point: AutomationLane['points'][number] = {
        time: clampBeats(pt['time']),
        value: Math.min(spec.max, Math.max(spec.min, pt['value'])),
      };
      const curve = pt['curve'];
      if (isFiniteNumber(curve) && Math.abs(curve) >= 1e-3) point.curve = Math.min(1, Math.max(-1, curve));
      points.push(point);
    }
    points.sort((a, b) => a.time - b.time);
    lanes.push({ module: module.id, param: spec.id, points });
  }
  if (dropped) warnings.push(`Removed ${dropped} automation line${dropped > 1 ? 's' : ''} for controls that do not exist.`);
  return lanes;
}

/** Repair the modules, cables, groups and view of one patch. */
function validatePatchContent(
  src: Record<string, unknown>,
  getDef: DefinitionLookup,
): Pick<Patch, 'modules' | 'cables' | 'view'> & { groups: ModuleGroup[]; warnings: string[] } {
  const warnings: string[] = [];

  const modules: ModuleInstance[] = [];
  const seen = new Set<string>();
  const unknownTypes = new Set<string>();
  for (const m of Array.isArray(src['modules']) ? src['modules'] : []) {
    if (!isObject(m) || typeof m['id'] !== 'string' || typeof m['type'] !== 'string') continue;
    const id = m['id'];
    const def = getDef(m['type']);
    if (!def) {
      unknownTypes.add(m['type']);
      continue;
    }
    if (seen.has(id)) {
      warnings.push(`Skipped a duplicate module "${id}".`);
      continue;
    }
    seen.add(id);
    const rawParams = isObject(m['params']) ? m['params'] : {};
    const params: Record<string, number> = {};
    for (const spec of def.params) {
      const v = rawParams[spec.id];
      params[spec.id] = isFiniteNumber(v) ? Math.min(spec.max, Math.max(spec.min, v)) : spec.default;
    }
    modules.push({
      id,
      type: def.type,
      x: isFiniteNumber(m['x']) ? m['x'] : 0,
      y: isFiniteNumber(m['y']) ? m['y'] : 0,
      params,
      ...(typeof m['name'] === 'string' && m['name'].trim() ? { name: m['name'].trim().slice(0, MAX_NAME_LENGTH) } : {}),
      ...(m['minimized'] === true ? { minimized: true } : {}),
      ...(typeof m['sample'] === 'string' && /^[0-9a-f]{64}$/.test(m['sample']) ? { sample: m['sample'] } : {}),
    });
  }
  for (const t of unknownTypes) warnings.push(`Skipped modules of unknown type "${t}".`);

  const byId = new Map(modules.map((m) => [m.id, m]));
  const portExists = (moduleId: unknown, port: unknown, kind: 'in' | 'out') => {
    if (typeof moduleId !== 'string' || typeof port !== 'string') return false;
    const m = byId.get(moduleId);
    const def = m && getDef(m.type);
    return !!def && (kind === 'in' ? def.inputs : def.outputs).some((p) => p.id === port);
  };
  const cables: Cable[] = [];
  const takenInputs = new Set<string>();
  let dropped = 0;
  for (const c of Array.isArray(src['cables']) ? src['cables'] : []) {
    const from = isObject(c) && isObject(c['from']) ? c['from'] : null;
    const to = isObject(c) && isObject(c['to']) ? c['to'] : null;
    if (!from || !to || !portExists(from['module'], from['port'], 'out') || !portExists(to['module'], to['port'], 'in')) {
      dropped++;
      continue;
    }
    const inputKey = `${to['module']}:${to['port']}`;
    if (takenInputs.has(inputKey)) {
      dropped++;
      continue;
    }
    takenInputs.add(inputKey);
    cables.push({
      id: `c${cables.length + 1}`,
      from: { module: from['module'] as string, port: from['port'] as string },
      to: { module: to['module'] as string, port: to['port'] as string },
    });
  }
  if (dropped) warnings.push(`Removed ${dropped} cable${dropped > 1 ? 's' : ''} that pointed nowhere.`);

  // Groups: keep the modules that exist, each in one group only; a group needs two modules.
  const groups: ModuleGroup[] = [];
  const grouped = new Set<string>();
  for (const g of Array.isArray(src['groups']) ? src['groups'] : []) {
    if (!isObject(g) || !Array.isArray(g['moduleIds'])) continue;
    const ids = g['moduleIds'].filter((id): id is string => typeof id === 'string' && byId.has(id) && !grouped.has(id));
    if (ids.length < 2) continue;
    for (const id of ids) grouped.add(id);
    groups.push({
      id: `g${groups.length + 1}`,
      name: asString(g['name'], `Group ${groups.length + 1}`).slice(0, MAX_NAME_LENGTH),
      moduleIds: ids,
      collapsed: g['collapsed'] === true,
    });
  }

  const v = isObject(src['view']) ? src['view'] : {};
  const view = {
    x: isFiniteNumber(v['x']) ? v['x'] : 0,
    y: isFiniteNumber(v['y']) ? v['y'] : 0,
    zoom: isFiniteNumber(v['zoom']) && v['zoom'] > 0 ? v['zoom'] : 1,
  } as Patch['view'];
  if (isObject(v['laneHeights'])) {
    const heights: Record<string, number> = {};
    for (const [key, h] of Object.entries(v['laneHeights'])) {
      if (isFiniteNumber(h) && clampLaneHeight(h) !== LANE_HEIGHT) heights[key] = clampLaneHeight(h);
    }
    if (Object.keys(heights).length > 0) view.laneHeights = heights;
  }

  return { modules, cables, groups, view, warnings };
}

/** File name for downloads: the project name made safe for file systems. */
export function fileNameFor(name: string): string {
  const safe = name.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim() || 'Untitled project';
  return `${safe}${FILE_EXTENSION}`;
}

/**
 * Audio tracks: ids "a<n>" that are unique, levels within the channel range, and clips inside the
 * song range that never overlap another clip of their track.
 */
function validateAudioTracks(raw: unknown, warnings: string[]): AudioTrack[] {
  const tracks: AudioTrack[] = [];
  const used = new Set<string>();
  const list = (Array.isArray(raw) ? raw : []).filter(isObject);
  let dropped = 0;
  for (const [i, rt] of list.entries()) {
    let id = typeof rt['id'] === 'string' && /^a\d+$/.test(rt['id']) ? rt['id'] : '';
    if (!id || used.has(id)) {
      let n = 1;
      while (used.has(`a${n}`) || list.some((o) => o['id'] === `a${n}`)) n++;
      id = `a${n}`;
    }
    used.add(id);
    const candidates: AudioClip[] = [];
    for (const c of Array.isArray(rt['clips']) ? rt['clips'] : []) {
      if (!isObject(c) || typeof c['sample'] !== 'string' || !isFiniteNumber(c['start']) || !isFiniteNumber(c['length'])) {
        dropped++;
        continue;
      }
      const start = clampBeats(c['start']);
      const length = Math.min(MAX_BEATS - start, c['length']);
      if (length < MIN_CLIP_LENGTH) {
        dropped++;
        continue;
      }
      candidates.push({
        id: typeof c['id'] === 'string' ? c['id'] : '',
        sample: c['sample'],
        name: asString(c['name'], 'Sample').slice(0, MAX_NAME_LENGTH * 3),
        start,
        length,
        offset: isFiniteNumber(c['offset']) ? Math.max(0, c['offset']) : 0,
        ...(isFiniteNumber(c['fadeIn']) && c['fadeIn'] > 0 ? { fadeIn: Math.min(c['fadeIn'], MAX_BEATS) } : {}),
        ...(isFiniteNumber(c['fadeOut']) && c['fadeOut'] > 0 ? { fadeOut: Math.min(c['fadeOut'], MAX_BEATS) } : {}),
        ...(isFiniteNumber(c['fadeInBend']) && c['fadeInBend'] !== FADE_LINEAR ? { fadeInBend: clampFadeBend(c['fadeInBend']) } : {}),
        ...(isFiniteNumber(c['fadeOutBend']) && c['fadeOutBend'] !== FADE_LINEAR ? { fadeOutBend: clampFadeBend(c['fadeOutBend']) } : {}),
        ...(isFiniteNumber(c['gain']) && c['gain'] !== 1 ? { gain: clampClipGain(c['gain']) } : {}),
        ...(c['reverse'] === true ? { reverse: true as const } : {}),
        ...readLoop(c['loop']),
      });
    }
    candidates.sort((a, b) => a.start - b.start);
    const clips: AudioClip[] = [];
    let end = 0;
    for (const c of candidates) {
      if (c.start < end - 1e-9) {
        dropped++;
        continue;
      }
      end = c.start + c.length;
      clips.push(c);
    }
    let next = 0;
    for (const c of clips) if (/^c\d+$/.test(c.id)) next = Math.max(next, Number(c.id.slice(1)));
    for (const c of clips) if (!/^c\d+$/.test(c.id) || clips.filter((o) => o.id === c.id).length > 1) c.id = `c${++next}`;
    const level = isFiniteNumber(rt['level']) ? Math.min(AUDIO_MAX_LEVEL, Math.max(0, rt['level'])) : 1;
    tracks.push({
      id,
      name: asString(rt['name'], `Audio ${i + 1}`).slice(0, MAX_NAME_LENGTH),
      color: isFiniteNumber(rt['color']) && rt['color'] >= 0 ? Math.floor(rt['color']) : 6,
      level,
      pan: isFiniteNumber(rt['pan']) ? Math.min(1, Math.max(-1, rt['pan'])) : 0,
      send1: isFiniteNumber(rt['send1']) ? Math.min(1, Math.max(0, rt['send1'])) : 0,
      send2: isFiniteNumber(rt['send2']) ? Math.min(1, Math.max(0, rt['send2'])) : 0,
      mute: rt['mute'] === true,
      solo: rt['solo'] === true,
      ...(isFiniteNumber(rt['height']) && clampAudioHeight(rt['height']) > AUDIO_TRACK_HEIGHT ? { height: clampAudioHeight(rt['height']) } : {}),
      clips,
    });
  }
  if (dropped) warnings.push(`Removed ${dropped} audio clip${dropped > 1 ? 's' : ''} that could not be placed.`);
  return tracks;
}
