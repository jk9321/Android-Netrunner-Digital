import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import '../src/core';
import { getCardScript, scriptedCardCodes } from '../src/core/scripts';

/**
 * The AI answers some card prompts by card code and step name (src/ai/prompts.ts, src/ai/promptCards.ts). Renaming a step in a
 * card script would drop the AI to its default answer with no error, so every pair it names must be a
 * step that card declares with prompts() (src/core/scripts/steps.ts). Every card declares its steps now
 * (tests/steps.test.ts), so a card that declares none fails here too.
 */

/** The prompt files that name card steps; the card-code constants (PEER_REVIEW and the rest) live in promptCards.ts. */
const PROMPT_FILES = ['prompts.ts', 'promptCards.ts'];
const AI_PROMPTS = PROMPT_FILES.map(f => path.resolve(__dirname, '../src/ai', f));
/** B3 commit 1: the Runner's per-card answers live in the card entries (`promptAnswer`), so their steps are read there. */
const CARD_DIR = path.resolve(__dirname, '../src/ai/cards');
const CARD_FILES = fs.readdirSync(CARD_DIR).filter(f => f.endsWith('.ts')).map(f => path.join(CARD_DIR, f));

/** The (card code, step) pairs an entry's promptAnswer compares against: each step check inside a `'<code>': {` entry. */
function entryStepPairs(file: string): { code: string; step: string; line: number; file: string }[] {
  const pairs: { code: string; step: string; line: number; file: string }[] = [];
  let code: string | null = null;
  fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    const open = line.match(/^ {2}'(\d{5})': \{/);
    if (open) code = open[1];
    else if (/^\S/.test(line)) code = null;
    if (code) for (const m of line.matchAll(/source\.step [!=]== '([^']+)'/g)) pairs.push({ code, step: m[1], line: i + 1, file: path.basename(file) });
  });
  return pairs;
}

/** The (card code, step) pairs a prompt file compares against, read from its source; `named` holds the card-code constants. */
function aiStepPairs(source: string, named: string): { code: string; step: string; line: number }[] {
  const constants = new Map<string, string>();
  for (const m of named.matchAll(/const ([A-Z_]+) = '(\d{5})'/g)) constants.set(m[1], m[2]);
  const codesOn = (line: string): string[] => {
    if (!/cardCode|\bcode\b/.test(line)) return [];
    const literal = [...line.matchAll(/'(\d{5})'/g)].map(m => m[1]);
    const named = [...line.matchAll(/(?:cardCode|code) === ([A-Z_]+)/g)].flatMap(m => constants.get(m[1]) ?? []);
    return [...literal, ...named];
  };
  const pairs: { code: string; step: string; line: number }[] = [];
  let current: string[] = [];
  source.split('\n').forEach((line, i) => {
    // Several cards on one line, each with its own step: (cardCode === 'X' && prompt.source.step === 'y') || ...
    const direct = [...line.matchAll(/cardCode === '(\d{5})' && prompt\.source\.step === '([^']+)'/g)];
    if (direct.length > 1) {
      for (const m of direct) pairs.push({ code: m[1], step: m[2], line: i + 1 });
      return;
    }
    const codes = codesOn(line);
    // A branch for one card: the card code is on its `if` line, its step checks on that line or the next few
    if (codes.length > 0) current = codes;
    else if (/^ {2}(if|\/\/)/.test(line)) current = [];
    for (const m of line.matchAll(/source\.step === '([^']+)'/g)) for (const code of current) pairs.push({ code, step: m[1], line: i + 1 });
  });
  return pairs;
}

describe('AI prompt answers name real steps', () => {
  const sources = AI_PROMPTS.map(f => fs.readFileSync(f, 'utf8'));
  const pairs = [
    ...sources.flatMap((source, i) => aiStepPairs(source, sources.join('\n')).map(p => ({ ...p, file: PROMPT_FILES[i] }))),
    ...CARD_FILES.flatMap(entryStepPairs),
  ];

  it('finds the card and step pairs the AI answers (so the parse has not silently broken)', () => {
    // 20, not 25, since R-C1 CP2 O deleted the Runner's quiet card answers (Strike Fund, Meeting of Minds and others): 22 pairs left.
    // 13, untangle U-M commit 1 (the Corp's quiet blocks: Salvo, Lycian, Warm Reception, Janaína, Lightning Laboratory,
    // Caveat Emptor, Perfect Recall): 15 pairs left
    // 12, R-C2 Part 3 F3 (Jeff's Sourdough rules: Read-Write Share's host pick A5, Methuselah's feed A15)
    // 11, R-D 3a c4 (R-171: Alarm Clock's own answer A6 deleted; its ask is the chain's, priced with the run it begins)
    expect(pairs.length).toBeGreaterThanOrEqual(11);
    expect(pairs).toContainEqual(expect.objectContaining({ code: '34050', step: 'type' }));
    expect(pairs).toContainEqual(expect.objectContaining({ code: '35055', step: 'hide' }));
    // an entry's answer (B3 commit 1)
    expect(pairs).toContainEqual(expect.objectContaining({ code: '36014', step: 'breach', file: 'vantagePoint.ts' }));
  });

  it('every step the AI answers is one its card declares', () => {
    const wrong = pairs.filter(p => {
      const declared = getCardScript(p.code)?.promptSteps;
      return !declared?.includes(p.step);
    });
    expect(wrong.map(p => `src/ai/${PROMPT_FILES.includes(p.file) ? '' : 'cards/'}${p.file}:${p.line} card ${p.code} step '${p.step}'`)).toEqual([]);
  });

  // Audit 2026-11-15 TEST-AISTEP-GENERIC: some steps the AI reads by name alone, for any card ('prevent_damage'; 'bypass'
  // was bypassSkips', deleted by untangle U1c commit 2 with the fenced path: the walk answers a bypass offer); a step no
  // card declares any more would drop those answers to the default with no error.
  it('every step the AI reads by name is declared by at least one card', () => {
    const source = [...AI_PROMPTS, ...CARD_FILES].map(f => fs.readFileSync(f, 'utf8')).join('\n');
    const named = new Set([...source.matchAll(/source\.step [!=]== '([^']+)'/g)].map(m => m[1]));
    // R-C2 Part 1d (R-143): the A16 AirbladeX answer, the last generic 'prevent_damage' reader, is deleted (the prompt chain
    // answers); the parse is checked on a step still read by name ('mode')
    expect(named).not.toContain('prevent_damage');
    expect(named).toContain('mode');
    const declared = new Set(scriptedCardCodes().flatMap(code => getCardScript(code)?.promptSteps ?? []));
    expect([...named].filter(step => !declared.has(step))).toEqual([]);
  });
});
