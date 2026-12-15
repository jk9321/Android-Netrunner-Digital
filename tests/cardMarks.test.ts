import { describe, expect, it } from 'vitest';
import '../src/ai';
import { ALL_CARDS } from '../src/core/cards';
import { CARDS } from '../src/ai/cards';
import type { CardAI } from '../src/ai/cards/types';

/**
 * Which Corp cards in the pool carry the per-card facts winNow.ts's bound and corp/lines.ts's two-turn line read
 * (clicksGiven, placesCounters, placesAdvancement turnStart). The facts live only in the card entries; a new card whose
 * text gains clicks or places 2+ advancement counters must be marked or listed below with the reason it isn't.
 */
const corp = ALL_CARDS.filter(c => c.side_code === 'corp');
const marked = (has: (e: CardAI) => boolean) => corp.filter(c => CARDS[c.code] && has(CARDS[c.code])).map(c => `${c.code} ${c.title}`).sort();

/** Cards whose text gains clicks or places 2+ counters but carry no mark, each with why. */
const UNMARKED: Record<string, string> = {
  '30036': 'Luminal Transubstantiation: its clicks come as it is scored, and no agenda can be scored after that this turn',
  '35040': 'Otto Campaign: its clicks come when it empties, as the turn begins, not in the action phase',
  '35057': "Nebula Talent Management: an identity's flip side, not a card one use of which gives the click",
  '35049': 'Sericulture Expansion: places in the discard phase, on a card that cannot be scored this turn',
  '34059': 'Tree Line: places on ice only',
  '33046': 'Mitosis: its counters go on cards that cannot be scored this turn',
};

describe('card-entry marks for the scoring bound and the two-turn line', () => {
  it('lists the cards that carry each mark', () => {
    expect(marked(e => e.clicksGiven !== undefined)).toEqual([
      '26037 Red Level Clearance', '26098 Bass CH1R180G4', '34033 Wage Workers', '34119 Sudden Commandment', '35043 Nanomanagement',
      '35081 Petty Cash', '36026 Méliès City Luxury Line',
    ]);
    expect(marked(e => !!e.placesCounters)).toEqual([
      '26047 Remastered Edition', '26052 Focus Group', '26111 Kakurenbo', '30040 Seamless Launch', '33038 Big Deal', '33042 Moon Pool',
      '33056 Vladisibirsk City Grid', '33119 Shipment from Vladisibirsk', '34037 Greasing the Palm', '34057 Slash and Burn Agriculture',
      '34120 The Holo Man', '34128 Business As Usual', '35066 IP Enforcement', '35067 Touch-ups', '35077 Key Performance Indicators',
      '36053 Flood the Market', '36055 Hype Machine',
    ]);
    expect(marked(e => e.placesAdvancement?.when === 'turnStart')).toEqual(['26112 La Costa Grid']);
  });

  it('every Corp card whose text gains clicks or places 2+ advancement counters is marked or listed with a reason', () => {
    const num = (w: string) => ({ a: 1, an: 1, one: 1, two: 2, three: 3, four: 4 } as Record<string, number>)[w.toLowerCase()] ?? Number(w);
    const missing = corp.filter(c => {
      const e = CARDS[c.code];
      const clicks = /gain (\[click\])+/i.test(c.text ?? '');
      const places = [...(c.stripped_text ?? '').matchAll(/place (?:a total of )?(\d+|an?|one|two|three|four) advancement counters?(?: on each of up to (\d+|two|three|four))?/gi)]
        .some(m => num(m[1]) * (m[2] ? num(m[2]) : 1) >= 2);
      return ((clicks && e?.clicksGiven === undefined) || (places && !e?.placesCounters)) && !UNMARKED[c.code];
    }).map(c => `${c.code} ${c.title}`);
    expect(missing).toEqual([]);
  });

  it('lists no card as unmarked that carries the mark', () => {
    expect(Object.keys(UNMARKED).filter(code => CARDS[code]?.clicksGiven !== undefined || CARDS[code]?.placesCounters)).toEqual([]);
  });
});

/**
 * Every Corp card whose "when your turn begins" text gains or takes credits carries turnIncome (read by knownIncome, the
 * Corp's next-turn money in the Runner's damage clock and the Corp's own lines), or is listed with why it hasn't.
 */
const NO_TURN_INCOME: Record<string, string> = {
  '34050': 'Balanced Coverage: a chance (the top card of R&D must have the named type), not money the Corp can count on',
};

describe('turn-begin income marks', () => {
  it('every Corp card that gains or takes credits as its turn begins has turnIncome or is listed with a reason', () => {
    const missing = corp
      .filter(c => /when your turn begins[^]*?\b(gain|take)\b[^.]*?\[credit\]/i.test(c.text ?? '') && !CARDS[c.code]?.turnIncome && !NO_TURN_INCOME[c.code])
      .map(c => `${c.code} ${c.title}`);
    expect(missing).toEqual([]);
  });

  it('lists no card as without turnIncome that has it', () => {
    expect(Object.keys(NO_TURN_INCOME).filter(code => CARDS[code]?.turnIncome)).toEqual([]);
  });
});

/**
 * placesOn (rules 1.18.2, 1.18.3): every Corp card whose text places advancement counters says where they can land. The
 * test reads card text to find the cards; the AI reads only the mark.
 */
describe('placesOn marks where a card places advancement counters', () => {
  const byClass = (k: string) => marked(e => e.placesOn === k);
  it('lists the cards of each class', () => {
    expect(byClass('any')).toEqual([
      '26047 Remastered Edition', '26052 Focus Group', '26111 Kakurenbo', '26112 La Costa Grid', '26123 Akhet', '30040 Seamless Launch',
      '33038 Big Deal', '33042 Moon Pool', '33046 Mitosis', '34037 Greasing the Palm', '34108 Cohort Guidance Program',
      '34114 Stoke the Embers', '34120 The Holo Man', '35049 Sericulture Expansion',
    ]);
    expect(byClass('advanceable')).toEqual([
      '33048 Pravdivost Consulting: Political Solutions', '33054 Vasilisa', '33056 Vladisibirsk City Grid', '33119 Shipment from Vladisibirsk',
      '34057 Slash and Burn Agriculture', '34124 Hearts and Minds', '34128 Business As Usual', '35047 PT Untaian: Life\'s Building Blocks',
      '35066 IP Enforcement', '35067 Touch-ups', '35076 Syailendra', '35077 Key Performance Indicators', '36053 Flood the Market', '36055 Hype Machine',
    ]);
    expect(byClass('ice')).toEqual(['26122 Wall to Wall', '26127 Cayambe Grid', '34059 Tree Line', '34127 Logjam', '34129 Isaac Liberdade']);
  });

  it('every Corp card whose text places advancement counters carries placesOn', () => {
    // "place N agenda counters ... for each excess advancement counter" (Dividends, Project Yagi-Uda) places no advancement counter.
    const places = (c: (typeof corp)[number]) => /place(?:(?!agenda counter)[^.])*advancement counters?/i.test(c.stripped_text ?? '');
    expect(corp.filter(c => places(c) && !CARDS[c.code]?.placesOn).map(c => `${c.code} ${c.title}`)).toEqual([]);
  });
});
