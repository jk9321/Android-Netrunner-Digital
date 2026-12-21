import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { cardDef, executeAction, getLegalActions, type GameAction, type GameState } from '../src/core';
import { archivedAgendaLoss, evaluate } from '../src/ai/evaluate';
import { serverStake } from '../src/ai/iceValues';
import { simulate } from '../src/ai/promptOutcome';
import { inDecision } from '../src/ai/handValues';
import { asSide } from '../src/ai/pricing';
import { stolenAgendaCost } from '../src/ai/valueModel';

/**
 * Tracker F160 (Jeff 12-15: an agenda in Archives is found, a person checks it; don't load ice onto Archives): the Corp
 * prices an agenda in Archives at the leaf as stolen (evaluate.ts archivedAgendaLoss: the Runner's
 * points; a breach of Archives accesses every card there, CR 7.3.2 and 7.4, facedown cards turned faceup; a card trashed or
 * discarded unseen goes there facedown, 4.4.6b and 5.5.2a, so facedown hides nothing from a breach), and Archives' ice
 * protects no agenda stake (iceValues.ts serverStake). An install over a root agenda trashes it to Archives (CR 8.5.6a); a
 * line that shuffles it back out in the same turn (Spin Doctor) leaves none there and carries no loss.
 * Boards: core-glyph-of-warding v Zahya 101 T15 (Orbital Superiority behind 3 ice, Runner on 6, Phat Gioan Baotixita in HQ,
 * no rescue); std-flower-in-a-hurricane v ESA 404 T6, 1 click (Spin Doctor over Send a Message, then its rez and shuffle).
 * The Runner's frames keep the measured breach rate (pricing.ts runnerFrame; the Runner is frozen).
 */
const read = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const leaf = (s: GameState) => asSide('corp', () => inDecision(s, 'corp', () => evaluate(s, 'corp')));
const title = (s: GameState, id?: string) => { const c = s.corp.hq.find(x => x.instanceId === id); return c ? cardDef(c).title : ''; };

describe('F160: an agenda in Archives is found', () => {
  it('the loss is the Runner\'s points on the clock, whatever Archives\' ice; in the Runner\'s frames, the measured breach rate over the turns left', () => {
    const s = read('f160-glyph-101-t15.json');
    expect(asSide('corp', () => archivedAgendaLoss(s, 2))).toBeCloseTo(stolenAgendaCost(s, 2, 'runner'), 9);
    expect(asSide('runner', () => archivedAgendaLoss(s, 2))).toBeLessThan(stolenAgendaCost(s, 2, 'runner'));
  });

  it('glyph 101 T15, no rescue: Phat Gioan over Orbital Superiority prices below a new remote', { timeout: 120_000 }, () => {
    const s = read('f160-glyph-101-t15.json');
    const installs = (getLegalActions(s, 'corp') as (GameAction & { cardInstanceId?: string; targetServerId?: string })[]).filter(a => a.type === 'INSTALL_CARD' && title(s, a.cardInstanceId) === 'Phật Gioan Baotixita');
    const over = installs.find(a => a.targetServerId === 'remote-4')!;
    const fresh = installs.find(a => !a.targetServerId)!;
    const gain = (a: GameAction) => leaf(simulate(structuredClone(s), a)!) - leaf(s);
    expect(gain(over)).toBeLessThan(gain(fresh));
    const pick = new SimpleCorpAI().chooseAction(structuredClone(s)) as GameAction & { targetServerId?: string };
    expect(pick.type === 'INSTALL_CARD' && pick.targetServerId === 'remote-4').toBe(false);
  });

  it('flower 404 T6: an agenda Spin Doctor shuffles back in the same turn carries no loss', () => {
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
    expect(s.corp.archives.faceDown.some(c => cardDef(c).type_code === 'agenda')).toBe(false);
  });

  it('an agenda in Archives gives Archives\' ice no agenda stake, and the Corp does not ice Archives for it', { timeout: 120_000 }, () => {
    const s = read('f160-glyph-101-t15.json');
    const orbital = s.corp.servers['remote-4'].root.pop()!;
    s.corp.archives.faceDown.push({ ...orbital, isRezzed: false });
    s.corp.clicks = 3;
    s.corp.credits = 5;
    expect(asSide('corp', () => serverStake(s, s.corp.servers.archives))).toBe(0);
    const pick = new SimpleCorpAI().chooseAction(structuredClone(s)) as GameAction & { targetServerId?: string };
    expect(pick.type === 'INSTALL_CARD' && pick.targetServerId === 'archives').toBe(false);
  });
});
