import { describe, expect, it } from 'vitest';
import { ALL_CARDS, CardDefinition, GameState } from '../src/core';
import { CARDS } from '../src/ai/cards';
import type { CardAI } from '../src/ai/cards/types';
import { AccessHit, AccessZone, accessHit } from '../src/ai/effectValues';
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

/** The access sentence as the AI used to read it ("When the Runner accesses this ...", with the "If" sentences after it). */
function accessFromText(state: GameState, c: CardDefinition, advancements: number, zone: AccessZone): AccessHit {
  const none = { damage: 0, tags: 0, credits: 0 };
  const at = text(c).search(/when the runner accesses this/i);
  if (at < 0) return none;
  const sentences = text(c).slice(at).split(/(?<=\.)\s+/);
  let clause = sentences[0];
  for (let i = 1; i < sentences.length && /^if\b/i.test(sentences[i]); i++) clause += ' ' + sentences[i];
  const where = clause.slice(0, clause.indexOf(',') < 0 ? clause.length : clause.indexOf(','));
  if (/except in archives/i.test(where) && zone === 'archives') return none;
  if (/while it is installed/i.test(where) && zone !== 'remote' && zone !== 'rezzed') return none;
  if (/while it is rezzed/i.test(where) && zone !== 'rezzed') return none;
  const pay = clause.match(/you may pay (\d+) credits?/i);
  if (pay && state.corp.credits < Number(pay[1])) return none;
  const m = clause.match(/do (\d+) (?:net|meat) damage/i);
  const untagged = /if they are tagged, do/i.test(clause) && state.runner.tags === 0;
  const unrezzed = /if this (?:upgrade|asset) is rezzed, do/i.test(clause) && zone !== 'rezzed';
  const x = /do x core damage/i.test(clause) && /x is equal to the number of hosted advancement counters/i.test(text(c)) ? advancements : 0;
  const damage = (m && !untagged && !unrezzed ? Number(m[1]) + (/plus 1 net damage for each hosted advancement counter/i.test(clause) ? advancements : 0) : 0) + x;
  const tags = Number(clause.match(/give (?:the runner|them) (\d+) tags?/i)?.[1] ?? 0) + (/plus 1 tag for each hosted advancement counter/i.test(clause) ? advancements : 0);
  const credits = Number(clause.match(/(?:they|the runner) loses? (\d+) credits?/i)?.[1] ?? 0);
  return { damage, tags, credits };
}

describe('access facts (RULE-PER-CARD-DATA)', () => {
  it("every card's accessHit fact prices an access as its access sentence reads, in every zone, purse and tag count", () => {
    const wrong: string[] = [];
    const base = newGame();
    for (const credits of [0, 1, 2, 3, 4, 10]) {
      for (const tags of [0, 1]) {
        const state = structuredClone(base);
        state.corp.credits = credits;
        state.runner.tags = tags;
        for (const card of ALL_CARDS) {
          for (const zone of ['remote', 'rezzed', 'hq', 'rd', 'archives'] as const) {
            for (const advancements of [0, 1, 3]) {
              const want = accessFromText(state, card, advancements, zone);
              const have = accessHit(state, card.code, advancements, zone);
              if (JSON.stringify(have) !== JSON.stringify(want)) wrong.push(`${card.code} ${card.title} ${zone} adv ${advancements} cr ${credits} tags ${tags}: fact ${JSON.stringify(have)}, text ${JSON.stringify(want)}`);
            }
          }
        }
      }
    }
    expect(wrong.slice(0, 20)).toEqual([]);
  });
});
