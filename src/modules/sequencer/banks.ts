/**
 * The Sequencer's eight patterns, shown to the user as "Pattern A".."Pattern H" (internally and in
 * patch files they are banks 0..7). Bank 1 keeps the parameter ids it had before patterns existed
 * ("pitch1".."pitch8", "on1".."on8"), so older patches open with their steps in pattern A; banks
 * 2..8 use "b2pitch1", "b2on1", and so on. The parameter "bank" is the pattern chosen on the
 * module (0-based): the one being edited and the one that plays.
 * Every step starts switched off; patch files store each switch, so older patches keep theirs.
 * Each step also has a mod value ("mod1", "b2mod1", ... 0..1, default 1) that goes to the mod output,
 * and a chance ("chance1", "b2chance1", ... 0..1, default 1) that the step plays.
 */
export const SEQUENCER_BANKS = 8;
export const SEQUENCER_STEPS = 8;

/** What each step stores: its note, whether it is on, the mod value it sends, and the chance that it plays. */
export type StepKind = 'pitch' | 'on' | 'mod' | 'chance';
export const STEP_KINDS: readonly StepKind[] = ['pitch', 'on', 'mod', 'chance'];

/** Parameter id of one step's value in a bank (bank 0-based, step 1-based). */
export function stepParam(bank: number, kind: StepKind, step: number): string {
  return bank === 0 ? `${kind}${step}` : `b${bank + 1}${kind}${step}`;
}

/** Parameter id of a bank's length: how many of its steps play before it starts over (1..8, default 8). */
export function lenParam(bank: number): string {
  return bank === 0 ? 'len' : `b${bank + 1}len`;
}

/** Which bank a length parameter id belongs to (0-based), or null for other ids. */
export function parseLenParam(id: string): number | null {
  const m = /^(?:b(\d+))?len$/.exec(id);
  if (!m) return null;
  const bank = m[1] ? Number(m[1]) - 1 : 0;
  if (m[1] && bank < 1) return null;
  return bank >= SEQUENCER_BANKS ? null : bank;
}

/** Which bank, kind and step a parameter id belongs to (all 0-based), or null for other ids. */
export function parseStepParam(id: string): { bank: number; kind: StepKind; step: number } | null {
  const m = /^(?:b(\d+))?(pitch|on|mod|chance)(\d+)$/.exec(id);
  if (!m) return null;
  const bank = m[1] ? Number(m[1]) - 1 : 0;
  const step = Number(m[3]) - 1;
  if (m[1] && bank < 1) return null; // bank 1 has no prefix
  if (bank >= SEQUENCER_BANKS || step < 0 || step >= SEQUENCER_STEPS) return null;
  return { bank, kind: m[2] as StepKind, step };
}

/** All parameter ids of one bank: pitches, switches, mod values, chances, then the length. */
export function bankParams(bank: number): string[] {
  const ids: string[] = [];
  for (const kind of STEP_KINDS) for (let s = 1; s <= SEQUENCER_STEPS; s++) ids.push(stepParam(bank, kind, s));
  ids.push(lenParam(bank));
  return ids;
}

/** Copy one bank's steps into another bank of the same module (in place). */
export function copyBankValues(params: Record<string, number>, from: Record<string, number>, to: number): void {
  for (const kind of STEP_KINDS) {
    for (let s = 1; s <= SEQUENCER_STEPS; s++) {
      const v = from[`${kind}${s}`];
      if (v !== undefined) params[stepParam(to, kind, s)] = v;
    }
  }
  if (from['len'] !== undefined) params[lenParam(to)] = from['len'];
}

/** One bank's steps under bank-1 ids, the form `copyBankValues` takes (a bank clipboard). */
export function readBank(params: Record<string, number>, bank: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const kind of STEP_KINDS) {
    for (let s = 1; s <= SEQUENCER_STEPS; s++) {
      const v = params[stepParam(bank, kind, s)];
      if (v !== undefined) out[`${kind}${s}`] = v;
    }
  }
  const len = params[lenParam(bank)];
  if (len !== undefined) out['len'] = len;
  return out;
}

/**
 * A timeline block with this "bank" does not pick a pattern: the sequencer only runs while the block
 * lasts, and the pattern comes from its pattern knob and pattern input, as without a timeline.
 */
export const BANK_FOLLOW = -1;

/** The letter a bank is shown with: A for bank 0, B for bank 1, ...; M for a block that follows the pattern input. */
export const bankLetter = (bank: number): string => (bank === BANK_FOLLOW ? 'M' : String.fromCharCode(65 + bank));
