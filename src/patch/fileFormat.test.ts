import { describe, expect, it } from 'vitest';
import type { ModuleDefinition } from '../modules/types';
import { FILE_FORMAT, FILE_VERSION, ProjectFileError, fileNameFor, parseProjectFile, serializeProject } from './fileFormat';
import { emptyTimeline } from './timeline';
import type { Project } from './types';

const def = (type: string, inputs: string[], outputs: string[]): ModuleDefinition => ({
  type,
  version: 1,
  title: type,
  category: 'Utilities',
  description: '',
  summary: '',
  signal: 'audio',
  width: 100,
  inputs: inputs.map((id) => ({ id, label: id, signal: 'audio' })),
  outputs: outputs.map((id) => ({ id, label: id, signal: 'audio' })),
  params: [{ id: 'level', label: 'Level', min: 0, max: 1, default: 0.5 }],
  panel: null as unknown as ModuleDefinition['panel'],
  engine: `test:${type}`,
});
/** A sequencer-like module with four banks. */
const seq: ModuleDefinition = {
  ...def('seq', [], ['pitch']),
  params: [
    { id: 'p1', label: '1', min: -24, max: 24, default: 0 },
    { id: 'p2', label: '2', min: -24, max: 24, default: 0 },
    { id: 'rate', label: 'Rate', min: 0, max: 1, default: 0.5 },
  ],
  banks: 4,
};
const DEFS = [def('src', [], ['out']), def('sink', ['L', 'R'], []), seq];
const getDef = (t: string) => DEFS.find((d) => d.type === t);

const sample = (): Project => ({
  audioTracks: [
    {
      id: 'a2',
      name: 'Vocals',
      color: 7,
      level: 1.4,
      pan: -0.5,
      send1: 0.25,
      send2: 0,
      mute: false,
      solo: true,
      clips: [{ id: 'c1', sample: 's1', name: 'Verse', start: 4, length: 8, offset: 1.5, fadeIn: 1, fadeInBend: 0.7, gain: 0.5, reverse: true, loop: { start: 0.5, end: 3 } }],
    },
  ],
  name: 'My drone',
  tempo: 96,
  masterLevel: 0.8,
  activePatch: 'p3',
  patches: [
    {
      id: 'p1',
      name: 'Bass',
      color: 2,
      modules: [
        { id: 'src1', type: 'src', x: 10, y: 20, params: { level: 0.25 } },
        { id: 'sink1', type: 'sink', x: 300, y: 20, params: { level: 1 } },
      ],
      cables: [{ id: 'c1', from: { module: 'src1', port: 'out' }, to: { module: 'sink1', port: 'L' } }],
      view: { x: 5, y: 6, zoom: 0.8, laneHeights: { 'src1:level': 120 } },
      clips: [],
      lanes: [{ module: 'src1', param: 'level', points: [{ time: 0, value: 0, curve: -0.4 }, { time: 8, value: 1 }] }],
    },
    {
      id: 'p3',
      name: 'Pad',
      color: 5,
      modules: [{ id: 'seq1', type: 'seq', x: 0, y: 0, params: { p1: 0, p2: 7, rate: 0.5 } }],
      cables: [],
      view: { x: 0, y: 0, zoom: 1 },
      clips: [
        { id: 'b1', module: 'seq1', start: 0, length: 16, bank: 0 },
        { id: 'b3', module: 'seq1', start: 16, length: 8, bank: 3 },
      ],
      lanes: [],
      free: true,
    },
  ],
  timeline: { end: 96, loop: { on: true, start: 16, end: 32 } },
});

/** A version 1 file: one patch, with the name and tempo on the patch. */
const v1 = (patch: unknown) => JSON.stringify({ format: 'sonular-patch', version: 1, patch });

describe('project files', () => {
  it('round-trips a project with several patches', () => {
    const text = serializeProject(sample(), new Date('2026-01-01T00:00:00Z'));
    const parsed = JSON.parse(text);
    expect(parsed.format).toBe(FILE_FORMAT);
    expect(parsed.version).toBe(FILE_VERSION);
    const { project, warnings } = parseProjectFile(text, getDef);
    expect(warnings).toEqual([]);
    expect(project).toEqual(sample());
  });

  it('keeps the sample a module uses, and the sample files that come with the project', () => {
    const hash = 'ab'.repeat(32);
    const withSample = sample();
    withSample.patches[0]!.modules[0]!.sample = hash;
    const embedded = [{ hash, name: 'Kick', fileName: 'kick.wav', type: 'audio/wav', data: 'AAAA' }];
    const text = serializeProject(withSample, new Date('2026-01-01T00:00:00Z'), embedded);
    const { project, samples } = parseProjectFile(text, getDef);
    expect(project.patches[0]!.modules[0]!.sample).toBe(hash);
    expect(samples).toEqual(embedded);
    // A project without samples writes none, and a made-up reference is dropped.
    expect(JSON.parse(serializeProject(sample())).samples).toBeUndefined();
    const bad = JSON.parse(text);
    bad.project.patches[0].modules[0].sample = 'nonsense';
    expect(parseProjectFile(JSON.stringify(bad), getDef).project.patches[0]!.modules[0]!.sample).toBeUndefined();
  });

  it('keeps the limiter switch: on is the default and is not stored', () => {
    const on = serializeProject(sample());
    expect(JSON.parse(on).project.limiter).toBeUndefined();
    expect(parseProjectFile(on, getDef).project.limiter).toBeUndefined();
    const off = serializeProject({ ...sample(), limiter: false });
    expect(JSON.parse(off).project.limiter).toBe(false);
    expect(parseProjectFile(off, getDef).project.limiter).toBe(false);
  });

  it('opens a version 1 file as a project with one patch', () => {
    const text = v1({
      name: 'Old drone',
      tempo: 90,
      modules: [{ id: 'src1', type: 'src', x: 1, y: 2, params: { level: 0.3 } }],
      cables: [],
      view: { x: 7, y: 8, zoom: 2 },
    });
    const { project, warnings } = parseProjectFile(text, getDef);
    expect(warnings).toEqual([]);
    expect(project).toEqual({
      name: 'Old drone',
      tempo: 90,
      masterLevel: 1,
      activePatch: 'p1',
      patches: [
        {
          id: 'p1',
          name: 'Patch 1',
          color: 0,
          modules: [{ id: 'src1', type: 'src', x: 1, y: 2, params: { level: 0.3 } }],
          cables: [],
          view: { x: 7, y: 8, zoom: 2 },
          clips: [],
          lanes: [],
        },
      ],
      timeline: emptyTimeline(),
      audioTracks: [],
    });
  });

  it('repairs audio tracks: ids, levels and clips that overlap or have no sample', () => {
    const file = JSON.parse(serializeProject(sample()));
    file.project.audioTracks = [
      {
        id: 'a2',
        name: 'Loops',
        level: 9,
        clips: [
          { id: 'c1', sample: 's1', name: 'A', start: 0, length: 8, offset: 0 },
          { id: 'c2', sample: 's1', name: 'A', start: 4, length: 8, offset: 0 },
          { id: 'c3', sample: 's2', name: 'B', start: 8, length: 4, offset: -3 },
          { id: 'c4', start: 20, length: 4 },
        ],
      },
      { id: 'a2', name: '', clips: 'nope' },
    ];
    const { project, warnings } = parseProjectFile(JSON.stringify(file), getDef);
    const [first, second] = project.audioTracks;
    expect(first!.level).toBe(2);
    expect(first!.clips.map((c) => [c.id, c.start])).toEqual([['c1', 0], ['c3', 8]]);
    expect(first!.clips[1]!.offset).toBe(0);
    expect(second!.id).toBe('a1');
    expect(second!.clips).toEqual([]);
    expect(warnings.join(' ')).toMatch(/2 audio clips/);
  });

  it('keeps the height of a taller audio track and ignores a bad one', () => {
    const file = JSON.parse(serializeProject(sample()));
    file.project.audioTracks[0].height = 180;
    file.project.audioTracks.push({ id: 'a3', name: 'B', height: 'tall', clips: [] }, { id: 'a4', name: 'C', height: 10, clips: [] });
    const { project } = parseProjectFile(JSON.stringify(file), getDef);
    expect(project.audioTracks.map((t) => t.height)).toEqual([180, undefined, undefined]);
    const again = parseProjectFile(serializeProject(project), getDef).project;
    expect(again.audioTracks[0]!.height).toBe(180);
  });

  it('opens a version 4 file without audio tracks', () => {
    const file = JSON.parse(serializeProject(sample()));
    delete file.project.audioTracks;
    file.version = 4;
    expect(parseProjectFile(JSON.stringify(file), getDef).project.audioTracks).toEqual([]);
  });

  it('keeps valid bends of automation lines and repairs broken ones', () => {
    const file = JSON.parse(serializeProject(sample()));
    file.project.patches[0].lanes[0].points = [
      { time: 0, value: 0, curve: 5 },
      { time: 4, value: 1, curve: 'bent' },
      { time: 8, value: 0, curve: 0 },
    ];
    const { project } = parseProjectFile(JSON.stringify(file), getDef);
    expect(project.patches[0]!.lanes[0]!.points).toEqual([
      { time: 0, value: 0, curve: 1 },
      { time: 4, value: 1 },
      { time: 8, value: 0 },
    ]);
  });

  it('keeps valid lane heights and drops broken ones', () => {
    const file = JSON.parse(serializeProject(sample()));
    file.project.patches[0].view.laneHeights = { 'src1:level': 9999, 'a:b': 'tall', 'c:d': 10, 'e:f': 80 };
    const { project } = parseProjectFile(JSON.stringify(file), getDef);
    // Clamped to 300; too small means the standard height, which is not stored.
    expect(project.patches[0]!.view.laneHeights).toEqual({ 'src1:level': 300, 'e:f': 80 });
  });

  it('turns the old default name into the new one', () => {
    expect(parseProjectFile(v1({ name: 'Untitled patch' }), getDef).project.name).toBe('Untitled project');
  });

  it('rejects files that are not Sonular projects', () => {
    expect(() => parseProjectFile('not json', getDef)).toThrow(ProjectFileError);
    expect(() => parseProjectFile('{"hello": 1}', getDef)).toThrow(/not a Sonular project/);
  });

  it('refuses files from a newer version', () => {
    const text = JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION + 1, project: {} });
    expect(() => parseProjectFile(text, getDef)).toThrow(/newer version/);
  });

  it('repairs bad content instead of failing', () => {
    const text = v1({
      modules: [
        { id: 'src1', type: 'src', x: 'nope', params: { level: 7, junk: 3 } },
        { id: 'src1', type: 'src', x: 0, y: 0, params: {} },
        { id: 'x1', type: 'mystery', x: 0, y: 0, params: {} },
        { id: 'sink1', type: 'sink', x: 0, y: 0 },
      ],
      cables: [
        { from: { module: 'src1', port: 'out' }, to: { module: 'sink1', port: 'L' } },
        { from: { module: 'src1', port: 'out' }, to: { module: 'sink1', port: 'L' } },
        { from: { module: 'x1', port: 'out' }, to: { module: 'sink1', port: 'R' } },
      ],
    });
    const { project, warnings } = parseProjectFile(text, getDef, 'fallback');
    const patch = project.patches[0]!;
    expect(project.name).toBe('fallback');
    expect(project.tempo).toBe(120); // files from before the tempo existed
    expect(patch.modules.map((m) => m.id)).toEqual(['src1', 'sink1']);
    expect(patch.modules[0]!.params).toEqual({ level: 1 }); // clamped, unknown dropped
    expect(patch.modules[0]!.x).toBe(0);
    expect(patch.modules[1]!.params).toEqual({ level: 0.5 }); // default filled in
    expect(patch.cables).toHaveLength(1);
    expect(warnings.join(' ')).toMatch(/duplicate/);
    expect(warnings.join(' ')).toMatch(/unknown type "mystery"/);
    expect(warnings.join(' ')).toMatch(/2 cables/);
  });

  it('repairs the list of patches', () => {
    const file = (project: unknown) => JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, project });
    // No patches at all: one empty patch.
    const empty = parseProjectFile(file({ name: 'x' }), getDef).project;
    expect(empty.patches.map((p) => p.id)).toEqual(['p1']);
    expect(empty.activePatch).toBe('p1');
    // Duplicate or missing ids get fresh ones; a missing active patch falls back to the first.
    const fixed = parseProjectFile(
      file({ activePatch: 'p9', patches: [{ id: 'p2' }, { id: 'p2' }, { name: 'Lead', color: -3 }] }),
      getDef,
    ).project;
    expect(fixed.patches.map((p) => [p.id, p.name, p.color])).toEqual([
      ['p2', 'Patch 1', 0],
      ['p1', 'Patch 2', 0],
      ['p3', 'Lead', 0],
    ]);
    expect(fixed.activePatch).toBe('p2');
  });

  it('keeps the tempo within range', () => {
    const text = (tempo: unknown) => v1({ tempo });
    expect(parseProjectFile(text(999), getDef).project.tempo).toBe(300);
    expect(parseProjectFile(text(5), getDef).project.tempo).toBe(20);
    expect(parseProjectFile(text('fast'), getDef).project.tempo).toBe(120);
  });

  describe('the timeline', () => {
    const file = (patch: unknown, timeline?: unknown) =>
      JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, project: { patches: [patch], timeline } });
    const seqModule = { id: 'seq1', type: 'seq', x: 0, y: 0, params: { p1: 5, p2: 6 } };

    it('gives files from before the timeline an empty one', () => {
      const v3 = JSON.stringify({ format: FILE_FORMAT, version: 3, project: { patches: [{ modules: [seqModule] }] } });
      const { project, warnings } = parseProjectFile(v3, getDef);
      expect(warnings).toEqual([]);
      expect(project.timeline).toEqual(emptyTimeline());
      expect(project.patches[0]!.clips).toEqual([]);
      expect(project.patches[0]!.lanes).toEqual([]);
    });

    it('drops blocks that cannot be placed and keeps banks in range', () => {
      const { project, warnings } = parseProjectFile(
        file({
          modules: [seqModule, { id: 'src1', type: 'src', x: 0, y: 0, params: {} }],
          clips: [
            { id: 'b2', module: 'seq1', start: 4, length: 4, bank: 9 }, // no bank 10: the last one
            { id: 'b5', module: 'seq1', start: 6, length: 4, bank: 1 }, // overlaps the first
            { id: 'b2', module: 'seq1', start: 8, length: 4, params: {} }, // duplicate id, no bank
            { id: 'b7', module: 'src1', start: 0, length: 4, bank: 0 }, // module without banks
            { id: 'b8', module: 'gone1', start: 0, length: 4, bank: 0 }, // module does not exist
            { id: 'b9', module: 'seq1', start: 20, length: 0, bank: 0 }, // too short
            { id: 'b10', module: 'seq1', start: 12, length: 4, bank: 1.7 },
          ],
        }),
        getDef,
      );
      expect(project.patches[0]!.clips).toEqual([
        { id: 'b2', module: 'seq1', start: 4, length: 4, bank: 3 },
        { id: 'b11', module: 'seq1', start: 8, length: 4, bank: 0 },
        { id: 'b10', module: 'seq1', start: 12, length: 4, bank: 2 },
      ]);
      expect(warnings.join(' ')).toMatch(/Removed 4 timeline blocks/);
    });

    it('keeps one sorted, in-range automation line per existing control', () => {
      const { project, warnings } = parseProjectFile(
        file({
          modules: [seqModule],
          lanes: [
            { module: 'seq1', param: 'rate', points: [{ time: 8, value: 3 }, { time: -2, value: 0.2 }, { time: 'x', value: 1 }] },
            { module: 'seq1', param: 'rate', points: [] }, // second line for the same control
            { module: 'seq1', param: 'nope', points: [] },
            { module: 'gone1', param: 'rate', points: [] },
          ],
        }),
        getDef,
      );
      expect(project.patches[0]!.lanes).toEqual([
        { module: 'seq1', param: 'rate', points: [{ time: 0, value: 0.2 }, { time: 8, value: 1 }] },
      ]);
      expect(warnings.join(' ')).toMatch(/Removed 3 automation lines/);
    });

    it('repairs the song end and loop', () => {
      const timeline = (t: unknown) => parseProjectFile(file({}, t), getDef).project.timeline;
      expect(timeline({ end: -5, loop: { on: true, start: 8, end: 8 } })).toEqual({ end: 1, loop: { on: true, start: 8, end: 12 } });
      expect(timeline({ end: 1e9, loop: { on: 'yes', start: 'a' } })).toEqual({
        end: 999 * 4,
        loop: { on: false, start: 0, end: 16 },
      });
    });
  });

  it('makes safe file names', () => {
    expect(fileNameFor('Bass: take 2/3')).toBe('Bass- take 2-3.sonular');
    expect(fileNameFor('   ')).toBe('Untitled project.sonular');
  });

  describe('the Channel (mixer strip)', () => {
    const CH_DEFS = [...DEFS, { ...def('channel', ['L', 'R'], []), params: [{ id: 'level', label: 'Level', min: 0, max: 2, default: 0.5 }] }];
    const getChDef = (t: string) => CH_DEFS.find((d) => d.type === t);
    // In version 1 and 2 files the strip was the Output module ("volume" 0..1).
    const withOutput = (volume: number, extra: unknown[] = []) =>
      v1({
        modules: [
          { id: 'src1', type: 'src', x: 0, y: 0, params: {} },
          { id: 'output1', type: 'output', x: 400, y: 50, params: { volume } },
          ...extra,
        ],
        cables: [{ from: { module: 'src1', port: 'out' }, to: { module: 'output1', port: 'L' } }],
      });

    it('turns an old Output into the Channel with the same id, place, cables and level', () => {
      const { project, warnings } = parseProjectFile(withOutput(0.3), getChDef);
      const patch = project.patches[0]!;
      expect(warnings).toEqual([]);
      expect(patch.modules[1]).toEqual({ id: 'output1', type: 'channel', x: 400, y: 50, params: { level: 0.3 } });
      expect(patch.cables).toEqual([{ id: 'c1', from: { module: 'src1', port: 'out' }, to: { module: 'output1', port: 'L' } }]);
    });

    it('keeps only the first of several Outputs', () => {
      const { project, warnings } = parseProjectFile(
        withOutput(0.3, [{ id: 'output2', type: 'output', x: 0, y: 300, params: { volume: 1 } }]),
        getChDef,
      );
      expect(project.patches[0]!.modules.map((m) => m.id)).toEqual(['src1', 'output1']);
      expect(warnings.join(' ')).toMatch(/removed 1 extra output module/);
    });

    it('adds a Channel right of the other modules when a patch has none', () => {
      const text = v1({ modules: [{ id: 'src1', type: 'src', x: 10, y: 40, params: {} }] });
      const patch = parseProjectFile(text, getChDef).project.patches[0]!;
      expect(patch.modules[1]).toMatchObject({ type: 'channel', x: 10 + 100 + 60, y: 40, params: { level: 0.5 } });
    });
  });
});
