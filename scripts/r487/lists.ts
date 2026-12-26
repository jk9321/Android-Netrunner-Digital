import { ALL_CARDS, getCardDefinition } from '../../src/core';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { CARDS } from '../../src/ai/cards';
import { isAdvanceableCode } from '../../src/core/engine/helpers';
const HELD = /khusyum|up-in-arms|goodstuff|blue-tsunami|perfect-flag|nobody|twink/;
const byT = new Map((Array.isArray(ALL_CARDS) ? ALL_CARDS : Object.values(ALL_CARDS) as any[]).map((c: any) => [c.title, c]));
const seen = new Set<string>();
for (const d of STANDARD_POOL_DECKS as any[]) if (d.side === 'corp' && !HELD.test(d.id)) {
  const out: string[] = [];
  for (const [t, n] of Object.entries(d.cards)) { const c: any = byT.get(t); const e: any = CARDS[c.code]; const adv = c.type_code === 'agenda' ? `A${c.advancement_cost}/${c.agenda_points}` : isAdvanceableCode(c.code) && c.type_code !== 'ice' ? 'ADVANCEABLE' : ''; const dm = c.type_code !== 'ice' && /damage/.test(c.text ?? '') ? 'DMG' : ''; const pl = e?.placesCounters ? 'PLACES' : ''; if (adv || dm || pl) { out.push(`${n} ${t} [${c.type_code[0]}${c.cost ?? ''} ${adv} ${dm} ${pl}]`); if (dm || pl || adv === 'ADVANCEABLE') seen.add(c.code); } }
  console.log(d.id, '|', out.join('; '));
}
for (const c of seen) { const d: any = getCardDefinition(c); console.log(c, d.title, '|', String(d.text).replace(/\n/g, ' ')); }
