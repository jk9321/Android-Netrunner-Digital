import { describe, expect, it } from 'vitest';
import { ALL_CARDS, CardDefinition } from '../src/core';
import { CARDS } from '../src/ai/cards';
import type { CardAI } from '../src/ai/cards/types';
import { newGame } from './helpers';

/**
 * RULE-PER-CARD-DATA: AI code reads facts on card entries, never card text. These are the text patterns the AI used
 * to read (test-side only now): every card whose printed text says the thing carries the fact on its entry in
 * src/ai/cards/<set>.ts, and no entry carries one its text does not say (a new set without its facts fails here).
 */
const text = (c: CardDefinition) => c.stripped_text ?? '';

type Facts = Pick<CardAI, 'oneUse' | 'runTimed' | 'printedGain' | 'installLoads' | 'damageAtOnce' | 'usableFrom' | 'takesFromRd' | 'mulliganKeep'> & { stealDamage?: number };

function fromText(c: CardDefinition): Facts {
  const out: Facts = {};
  const sd = text(c).match(/when this agenda is (?:scored or )?stolen, do (\d+) (?:net|meat) damage/i);
  if (sd) out.stealDamage = Number(sd[1]);
  if (/when (?:the|this) run ends, trash this program/i.test(text(c))) out.oneUse = true;
  if (/Whenever (?:the Runner (?:approaches|passes|encounters|steals|accesses|breaches)|a run on this server)|When the Runner (?:approaches|breaches|accesses)/i.test(text(c))) out.runTimed = true;
  const gain = /(?:^|\. )Gain (\d+) credits/.exec(text(c));
  if (gain) out.printedGain = Number(gain[1]);
  const load = text(c).match(/When you install this [a-z]+(?:,| and[^,.]*,) (?:load|place) (\d+) ?(?:\[?credits?\]?|(virus|power) counters?)/i);
  if (load) out.installLoads = { n: Number(load[1]), counter: (load[2]?.toLowerCase() ?? 'credit') as 'credit' | 'virus' | 'power' };
  let most = 0;
  for (const m of text(c).matchAll(/[Dd]o (\d+) (?:net|meat|core) damage( plus 1 (?:net |meat )?damage for each)?/g)) most = Math.max(most, Number(m[1]) + (m[2] ? 2 : 0));
  if (most > 0) out.damageAtOnce = most;
  const from = (['HQ', 'Archives'] as const).filter(z => new RegExp(`from ${z}`, 'i').test(text(c)));
  if (from.length) out.usableFrom = [...from];
  if (/\bdraws?\b|R&D/i.test(text(c))) out.takesFromRd = true;
  if (c.side_code === 'runner' && /gain \d+|load \d+/i.test(text(c))) out.mulliganKeep = true;
  return out;
}

/** Agendas whose steal damage the pattern cannot read, priced by hand on the entry (Sting!: X from the score areas). */
const HAND_STEAL_DAMAGE = new Set(['26041']);

describe('card-text facts (RULE-PER-CARD-DATA)', () => {
  it('every card carries exactly the facts its printed text states', () => {
    const state = newGame();
    const wrong: string[] = [];
    for (const card of ALL_CARDS) {
      const entry = CARDS[card.code] ?? {};
      const want = fromText(card);
      const have: Facts = {
        oneUse: entry.oneUse,
        runTimed: entry.runTimed,
        printedGain: entry.printedGain,
        installLoads: entry.installLoads,
        damageAtOnce: entry.damageAtOnce,
        usableFrom: entry.usableFrom,
        takesFromRd: entry.takesFromRd,
        mulliganKeep: entry.mulliganKeep,
        stealDamage: HAND_STEAL_DAMAGE.has(card.code) ? want.stealDamage : entry.stealDamage?.(state),
      };
      for (const key of Object.keys(have) as (keyof Facts)[]) {
        if (JSON.stringify(have[key]) !== JSON.stringify(want[key])) wrong.push(`${card.code} ${card.title} ${key}: entry ${JSON.stringify(have[key])}, text ${JSON.stringify(want[key])}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('a hand-priced steal damage is on its entry', () => {
    for (const code of HAND_STEAL_DAMAGE) expect(CARDS[code]?.stealDamage, code).toBeTypeOf('function');
  });
});
