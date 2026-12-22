/** Shared by the judge check's scripts (record.ts, run.ts): decks, and the look-ahead's own leaf asked on a board. */
import { GameState, SideCode, cardDef } from '../../src/core';
import { corpBoardValue, evaluate, handAndClicks, runnerRigValue, tagsWorth } from '../../src/ai/evaluate';
import { corpPointScale, pointValue, progress, sideCreditValue } from '../../src/ai/valueModel';
import { inDecision } from '../../src/ai/handValues';
import { agentDecision, plan, pricing, withPricing } from '../../src/ai/pricing';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

/** Held-back decks (tracker F324) are left out: they are never traced and drive no fix. */
const HELD = ['A Perfect Flag', 'nobody has to drown', 'Twink by the Pool', 'KhusYUM', 'Up in Arms', 'goodstuff MuslihaT', 'BLUE TSUNAMI'];
export const CORPS = STANDARD_POOL_DECKS.filter(d => d.side === 'corp' && !HELD.some(h => d.name.startsWith(h)));
export const RUNNERS = STANDARD_POOL_DECKS.filter(d => d.side === 'runner' && !HELD.some(h => d.name.startsWith(h)));
export const deckNamed = (name: string) => {
  const deck = STANDARD_POOL_DECKS.find(d => d.name === name);
  if (!deck) throw new Error('no deck ' + name);
  return deck as never;
};

const r2 = (x: number) => Math.round(x * 100) / 100;
/**
 * The leaf in its own pieces (evaluate.ts sideStrength), all from the Corp's view, the Runner's with a minus: [total, Corp credits,
 * Corp hand and clicks, Corp points, Corp board, Runner credits, Runner hand and clicks, Runner points, tags, rig, the rest
 * (counters, core damage, the damage clock)]. Read as a Corp decision on this board, so with the Corp's own price table.
 */
export const leafParts = (s: GameState): number[] =>
  agentDecision('corp', () => inDecision(s, 'corp', () => withPricing({ frozen: true, leaves: [...pricing().leaves, { side: 'corp', plan: plan() }] }, () => {
    const total = evaluate(s, 'corp');
    const v: SideCode = 'corp';
    const p = [sideCreditValue(s, 'corp', v), handAndClicks(s, 'corp', v), pointValue(progress(s, 'corp'), corpPointScale(v)), corpBoardValue(s, v), -sideCreditValue(s, 'runner', v), -handAndClicks(s, 'runner', v), -pointValue(progress(s, 'runner')), tagsWorth(s, v), -runnerRigValue(s)];
    return [total, ...p, total - p.reduce((a, b) => a + b, 0)].map(r2);
  })));
const isAg = (c: { cardCode: string }) => cardDef(c as never).type_code === 'agenda';
/** Plain facts of a board, in FACTS' order. */
export const FACTS = ['turn', 'clicks', 'cr', 'rcr', 'cs', 'rs', 'hq', 'hqAg', 'rd', 'grip', 'tags', 'remAg', 'iceHq', 'iceRd', 'remIce', 'remotes', 'brk', 'iceUp', 'adv'];
export const facts = (s: GameState): number[] => {
  const all = Object.values(s.corp.servers), rem = all.filter(v => v.isRemote);
  return [
    s.turnNumber, s.corp.clicks, s.corp.credits, s.runner.credits, s.corp.score, s.runner.score, s.corp.hq.length, s.corp.hq.filter(isAg).length, s.corp.rd.length,
    s.runner.grip.length, s.runner.tags, rem.filter(v => v.root.some(isAg)).length, s.corp.servers.hq.ice.length, s.corp.servers.rd.ice.length,
    Math.max(0, ...rem.map(v => v.ice.length)), rem.length, s.runner.rig.programs.filter(c => (cardDef(c).keywords ?? '').includes('Icebreaker')).length,
    all.flatMap(v => v.ice).filter(c => c.isRezzed).length, all.flatMap(v => v.root).reduce((n, c) => n + (c.advancementCounters ?? 0), 0),
  ];
};
