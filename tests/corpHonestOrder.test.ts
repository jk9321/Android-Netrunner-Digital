import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { CardInstance, GameAction, GameState } from '../src/core';
import { Agent, createAgent } from '../src/ai';
import { breakerScript, iceSubtypes } from '../src/core/engine/ice';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { clearHandCaches } from '../src/ai/handValues';
import { corpSeenGrip } from '../src/ai/oracle';
import { clearDamageThreats } from '../src/ai/effectValues';
import { clearBuildTargets } from '../src/ai/valueModel';
// A namespace import, so that on a tree without the view (beta decad444) only the tests that read it fail

/**
 * ai-corp-honest-order (brief rev 2, "Pins"; red team 2026-11-16 findings 1 and 2): the deciding Corp builds its order
 * of ordinary moves on its own view of the decision (turnPlanner.ts corpDecisionView), not on the real state. Rule
 * 10.2.2a: R&D's order and the cards in the Runner's grip are hidden from the Corp (Jeff: the Normal Corp does not see
 * its own draws; it may know both decklists). So the order, each candidate's line, behind flag and keys, and the
 * planner's pick are the same whatever R&D's order and whichever of the Runner's unseen cards are in its grip.
 *
 * Variants of each fixture: R&D rotated by one and by two, and reversed; the Runner's unseen grip cards swapped with
 * stack cards (same sizes). None of the fixtures has an R&D card both sides know the place of (knownRdSlots), so a
 * rotation re-deals all of R&D. The caches are emptied before every variant (red team finding 4), so no variant is
 * served another's values. plan.hiddenDraws and plan.plannerSeed are on (the honesty holds only with plannerSeed on).
 */
const read = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const honest = <T>(f: () => T): T => withPricing({ plan: { ...plan(), hiddenDraws: true } }, () => asSide('corp', f));
const reset = () => {
  clearHandCaches();
  clearDamageThreats();
  clearBuildTargets();
};
const key = (a: GameAction) => JSON.stringify(Object.fromEntries(Object.entries(a).sort()));
const card = (instanceId: string, cardCode: string) => ({ instanceId, cardCode, isRezzed: false, advancementCounters: 0, tokens: {}, hostedCardIds: [] }) as unknown as CardInstance;

/** The audit's probe (Stage C checkpoint, SC-CORP-DRAW-PEEK): deal 1001 T10 with Mindscaping and Sprint in HQ at 6 credits. */
const drawPlays = (): GameState => {
  const s = read('hidden-draws-1001-t10.json');
  s.corp.credits = 6;
  s.corp.hq.push(card('inst-900', '34045'), card('inst-901', '30041'));
  return s;
};
/**
 * Deal r39 T6: barrier ice shown that no AI breaker on the rig breaks (evaluate.ts:80-85), and the Runner's grip and
 * stack read in the values of the advance and the remote installs.
 */
const shownIce = (): GameState => read('asset-cover-r39-t6.json');
const FIXTURES: [string, () => GameState][] = [
  ['draw plays (deal 1001 T10)', drawPlays],
  ['shown ice (deal r39 T6)', shownIce],
];

function variants(s: GameState): [string, GameState][] {
  const out: [string, GameState][] = [];
  for (const k of [1, 2]) {
    const t = structuredClone(s);
    t.corp.rd = [...t.corp.rd.slice(k), ...t.corp.rd.slice(0, k)];
    out.push([`R&D rotated by ${k}`, t]);
  }
  const r = structuredClone(s);
  r.corp.rd.reverse();
  out.push(['R&D reversed', r]);
  // The Runner's unseen grip: one card swapped for a breaker of a shown ice type from the stack, then every unseen grip
  // card swapped with a stack card
  const known = honest(() => corpSeenGrip(s, 'reply'));
  const unseen = s.runner.grip.map((c, i) => (known.has(c.instanceId) ? -1 : i)).filter(i => i >= 0);
  const faced = new Set(Object.values(s.corp.servers).flatMap(v => v.ice.filter(i => i.isRezzed).flatMap(i => iceSubtypes(i, s))));
  const breaker = s.runner.stack.findIndex(c => {
    const b = breakerScript(c);
    return !!b && (b.breaks === 'any' || faced.has(b.breaks as never));
  });
  if (breaker >= 0 && unseen.length) {
    const b = structuredClone(s);
    [b.runner.grip[unseen[0]], b.runner.stack[breaker]] = [b.runner.stack[breaker], b.runner.grip[unseen[0]]];
    out.push(['grip: a breaker in from the stack', b]);
  }
  const g = structuredClone(s);
  unseen.forEach((i, n) => {
    if (n < g.runner.stack.length) [g.runner.grip[i], g.runner.stack[n]] = [g.runner.stack[n], g.runner.grip[i]];
  });
  out.push(['grip: every unseen card swapped with the stack', g]);
  return out;
}

describe("the deciding Corp's order reads no hidden card (rule 10.2.2a)", () => {

  // Every Corp agent (Corp review R1b): createAgent('corp') (SimpleCorpAI while plan.simpleCorp is on) and the old Corp;
  // the order and key pins above read the old Corp's rankMainActions and stay its own
  const AGENTS: [string, () => Agent][] = [
    ['createAgent', () => createAgent('corp')],
    ['HeuristicCorpAI', () => new SimpleCorpAI()],
  ];
  const pick = (v: GameState, make: () => Agent) => {
    reset();
    return key(honest(() => make().chooseAction(structuredClone(v))));
  };
  for (const [who, make] of AGENTS) {
    for (const [variant] of variants(drawPlays())) {
      it(`${who} makes the same pick through chooseAction: ${variant} (draw plays, deal 1001 T10)`, () => {
        const s = drawPlays();
        expect(pick(variants(s).find(([n]) => n === variant)![1], make)).toBe(pick(s, make));
      }, 600_000);
    }
  }
  for (const [name, make] of FIXTURES) {
    for (const [variant] of variants(make())) {
      it(`createAgent makes the same pick through chooseAction: ${variant} (${name})`, () => {
        const s = make();
        expect(pick(variants(s).find(([n]) => n === variant)![1], AGENTS[0][1])).toBe(pick(s, AGENTS[0][1]));
      }, 600_000);
    }
  }
});
