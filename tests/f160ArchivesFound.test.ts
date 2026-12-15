import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cardDef, executeAction, getLegalActions, type GameAction, type GameState } from '../src/core';
import { createAgent } from '../src/ai';
import { archivedAgendaLoss, evaluate } from '../src/ai/evaluate';
import { serverStake } from '../src/ai/iceValues';
import { simulate } from '../src/ai/prompts';
import { inDecision } from '../src/ai/handValues';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { stolenAgendaCost } from '../src/ai/valueModel';

/**
 * Tracker F160 (Jeff 12-15: an agenda in Archives is found, a person checks it; don't load ice onto Archives): under
 * plan.archivesFound the Corp prices an agenda in Archives at the leaf as stolen (evaluate.ts archivedAgendaLoss: the Runner's
 * points; a breach of Archives accesses every card there, CR 7.3.2 and 7.4, facedown cards turned faceup; a card trashed or
 * discarded unseen goes there facedown, 4.4.6b and 5.5.2a, so facedown hides nothing from a breach), and Archives' ice
 * protects no agenda stake (iceValues.ts serverStake). An install over a root agenda trashes it to Archives (CR 8.5.6a); a
 * line that shuffles it back out in the same turn (Spin Doctor) leaves none there and carries no loss.
 * Boards: core-glyph-of-warding v Zahya 101 T15 (Orbital Superiority behind 3 ice, Runner on 6, Phat Gioan Baotixita in HQ,
 * no rescue); std-flower-in-a-hurricane v ESA 404 T6, 1 click (Spin Doctor over Send a Message, then its rez and shuffle;
 * under plan.tollStops the Corp now advances Send a Message there, this switch on or off).
 */
const read = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const sw = <T>(on: boolean, f: () => T): T => withPricing({ plan: { ...plan(), archivesFound: on } }, f);
const leaf = (s: GameState) => asSide('corp', () => inDecision(s, 'corp', () => evaluate(s, 'corp')));
const title = (s: GameState, id?: string) => { const c = s.corp.hq.find(x => x.instanceId === id); return c ? cardDef(c).title : ''; };

describe('F160: an agenda in Archives is found (plan.archivesFound)', () => {
  it('the loss is the Runner\'s points on the clock, whatever Archives\' ice; off, the measured breach rate over the turns left', () => {
    const s = read('f160-glyph-101-t15.json');
    expect(sw(true, () => archivedAgendaLoss(s, 2))).toBeCloseTo(stolenAgendaCost(s, 2, 'runner'), 9);
    expect(sw(false, () => archivedAgendaLoss(s, 2))).toBeLessThan(stolenAgendaCost(s, 2, 'runner'));
  });

  it('glyph 101 T15, no rescue: Phat Gioan over Orbital Superiority prices below a new remote (off: above it)', { timeout: 120_000 }, () => {
    const s = read('f160-glyph-101-t15.json');
    const installs = (getLegalActions(s, 'corp') as (GameAction & { cardInstanceId?: string; targetServerId?: string })[]).filter(a => a.type === 'INSTALL_CARD' && title(s, a.cardInstanceId) === 'Phật Gioan Baotixita');
    const over = installs.find(a => a.targetServerId === 'remote-4')!;
    const fresh = installs.find(a => !a.targetServerId)!;
    const gain = (a: GameAction) => leaf(simulate(structuredClone(s), a)!) - leaf(s);
    expect(sw(true, () => gain(over))).toBeLessThan(sw(true, () => gain(fresh)));
    expect(sw(false, () => gain(over))).toBeGreaterThan(sw(false, () => gain(fresh)));
    const pick = createAgent('corp', 'normal').chooseAction(structuredClone(s)) as GameAction & { targetServerId?: string };
    expect(pick.type === 'INSTALL_CARD' && pick.targetServerId === 'remote-4').toBe(false);
  });

  // F160-neutral, not a claim the pick is right: under plan.tollStops both arms advance Send a Message into remote-1, where
  // the Runner (4 clicks, 8 credits next turn) pays both Manegarm tolls (a run click, 2 clicks, 5 credits); F270's to fix
  it('flower 404 T6: the switch does not change the Corp\'s pick', { timeout: 240_000 }, () => {
    const s = read('f160-flower-404-t6c1.json');
    const pick = (on: boolean) => sw(on, () => createAgent('corp', 'normal').chooseAction(structuredClone(s)));
    expect(pick(true)).toEqual(pick(false));
  });

  it('flower 404 T6: an agenda Spin Doctor shuffles back in the same turn carries no loss (the leaf on equals off)', () => {
    let s = read('f160-flower-404-t6c1.json');
    const sam = s.corp.servers['remote-1'].root.find(c => cardDef(c).title === 'Send a Message')!.instanceId;
    const spin = s.corp.hq.find(c => cardDef(c).title === 'Spin Doctor')!.instanceId;
    const act = (f: (a: GameAction & { cardInstanceId?: string; targetServerId?: string }) => boolean) => (s = executeAction(s, getLegalActions(s, 'corp').find(f)!));
    act(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === spin && a.targetServerId === 'remote-1'); // Send a Message to Archives (8.5.6a)
    act(a => a.type === 'REZ_CARD' && a.cardInstanceId === spin);
    expect(s.corp.archives.faceDown.some(c => c.instanceId === sam)).toBe(true);
    act(a => a.type === 'USE_ABILITY' && a.cardInstanceId === spin);
    s = executeAction(s, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: s.pendingPrompts[0].id, choice: { kind: 'effect_cards', cardInstanceIds: [sam] } });
    expect(s.corp.rd.some(c => c.instanceId === sam)).toBe(true);
    expect(sw(true, () => leaf(s))).toBeCloseTo(sw(false, () => leaf(s)), 9);
  });

  it('an agenda in Archives gives Archives\' ice no agenda stake, and the Corp does not ice Archives for it', { timeout: 120_000 }, () => {
    const s = read('f160-glyph-101-t15.json');
    const orbital = s.corp.servers['remote-4'].root.pop()!;
    s.corp.archives.faceDown.push({ ...orbital, isRezzed: false });
    s.corp.clicks = 3;
    s.corp.credits = 5;
    expect(sw(true, () => serverStake(s, s.corp.servers.archives))).toBe(0);
    expect(sw(false, () => serverStake(s, s.corp.servers.archives))).toBeGreaterThan(0);
    const pick = createAgent('corp', 'normal').chooseAction(structuredClone(s)) as GameAction & { targetServerId?: string };
    expect(pick.type === 'INSTALL_CARD' && pick.targetServerId === 'archives').toBe(false);
  });
});
