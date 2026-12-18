import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, getLegalActions } from '../src/core';
import { HeuristicCorpAI } from '../src/ai';
import { corpCandidates } from '../src/ai/corp/candidates';
import { scoringRemote } from '../src/ai/corp/lines';
import { scoringShort } from '../src/ai/corp/placement';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';

/**
 * Ice for the scoring remote (once plan.iceRedirect, step 4 G3'; the redirect went with the corp gameplan fold): the
 * order's scoringRemote section puts ice on the scoring remote (the most ice) first while it does not hold by the count,
 * outermost; its install cost there is 1 credit per ice already protecting it (8.5.11a). Pin: deal 1001 turn 10, The
 * Syndicate, 15 credits, 2 clicks: remote-1 has a rezzed Palisade and an unrezzed card the Runner can pay through;
 * remote-4 holds a bare Regolith Mining License. Whitespace (inst-29) is offered at every server.
 */
const read = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const position = () => read('ice-redirect-1001-t10.json');
const inCorp = <T>(s: GameState, f: () => T): T => asSide('corp', () => inDecision(s, 'corp', () => f()));

describe('the scoring remote section: ice to the scoring remote while it does not hold', () => {
  it('files Whitespace on remote-1, the scoring remote, in its section; remote-4, a new remote and the centrals are offered too', () => {
    const s = position();
    expect(inCorp(s, () => scoringRemote(s)?.id)).toBe('remote-1');
    expect(inCorp(s, () => scoringShort(s)?.id)).toBe('remote-1');
    const ws = inCorp(s, () => corpCandidates(s, getLegalActions(s, 'corp'), { held: null, freeExhausted: false })).filter(c => c.card === 'inst-29');
    const at = (c: { action: GameAction }) => ((c.action as { asNewRemote?: boolean }).asNewRemote ? 'new' : (c.action as { targetServerId?: string }).targetServerId);
    expect(ws[0]).toMatchObject({ section: 'scoringRemote', action: { targetServerId: 'remote-1' } });
    expect(ws.map(at)).toEqual(expect.arrayContaining(['remote-4', 'new', 'hq', 'rd']));
  });

  // Before the redirect both Corps put it on remote-4 (checked with the temporary switch off before the fold, 7e82679)
  // 'the Normal and the Hard Corp play it' (deal 1001 T10): rewritten as ruled (c0-rulings 12:50Z): the order's first
  // candidate is the line-2 Whitespace on remote-1 (tests/corpCandidates.test.ts), and with the look-ahead the Corp plays the
  // Regolith click (known-failing, tests/stageDPins.test.ts 'Stage C, deal 1001 T10')

  it("keeps a two-turn line's own ice where the line puts it (deal 1411 turn 6: Whitespace on a new remote for Orbital Superiority)", () => {
    const chosen = new HeuristicCorpAI({ }).chooseAction(read('ice-redirect-1411-t6.json'));
    expect(chosen).toMatchObject({ cardInstanceId: 'inst-41', asNewRemote: true });
  }, 240_000);
});
