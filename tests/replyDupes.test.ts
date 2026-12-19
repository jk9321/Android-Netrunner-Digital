import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { GameAction, GameState } from '../src/core';
import { getCardDefinition } from '../src/core';
import { createAgent } from '../src/ai';
import { withDiagnostics } from '../src/ai/diagnostics';
import { type PlannerAI, endBoardKey, replyRounds } from '../src/ai/turnPlanner';
import type { ReplyBudget } from '../src/ai/runnerReply';
import { newGame } from './helpers';

/**
 * F275: lines that reach one end board are one line of the Corp's reply budget (turnPlanner.ts endBoardKey, replyRounds
 * `key`), so the top-k extras (runnerReply.ts topBudget) go to k distinct boards. Count and trace:
 * netrunner-ai/fixes/corp-1215/lane-c/trace.md.
 */

/** A fresh game, and two copies of one of its R&D cards taken out of R&D (the second under a new instance id). */
function twoCopies() {
  const s: GameState = structuredClone(newGame(1));
  const x = s.corp.rd.shift()!;
  const y = { ...structuredClone(x), instanceId: 'inst-900' };
  return { s, x, y };
}
const remote = (id: string, root: GameState['corp']['hq']) => ({ id, name: id, isRemote: true, ice: [], root }) as unknown as GameState['corp']['servers'][string];

describe('F275: one end board, one reply line', () => {
  it('the key relabels copies of one card: either copy in a place is the same board; copies in different places are not', () => {
    const { s, x, y } = twoCopies();
    const place = (inRemote: typeof x, inHq: typeof x, server = 'remote-9') => {
      const t = structuredClone(s);
      t.corp.hq = [...t.corp.hq, structuredClone(inHq)];
      t.corp.servers[server] = remote(server, [structuredClone(inRemote)]);
      return t;
    };
    const k = (t: GameState, bonus = 0) => endBoardKey(t, undefined, undefined, bonus);
    // x installed and y in HQ reads as y installed and x in HQ
    expect(k(place(x, y))).toBe(k(place(y, x)));
    // Another server, another bonus, or a counter on the installed copy: another board
    expect(k(place(x, y))).not.toBe(k(place(x, y, 'remote-8')));
    expect(k(place(x, y))).not.toBe(k(place(x, y), 1));
    const advanced = place(x, y);
    advanced.corp.servers['remote-9'].root[0].advancementCounters = 1;
    expect(k(place(x, y))).not.toBe(k(advanced));
    // Both copies in one remote against one copy there and one in HQ
    const both = structuredClone(s);
    both.corp.servers['remote-9'] = remote('remote-9', [structuredClone(x), structuredClone(y)]);
    expect(k(both)).not.toBe(k(place(x, y)));
    // The seen arrivals and the redeal set are part of the key, by card
    expect(endBoardKey(place(x, y), [x.instanceId], undefined, 0)).toBe(endBoardKey(place(y, x), [y.instanceId], undefined, 0));
    expect(endBoardKey(place(x, y), [x.instanceId], undefined, 0)).not.toBe(endBoardKey(place(x, y), [y.instanceId], undefined, 0));
  });

  it('replyRounds: a line whose key an earlier line has is that line (its index, no sample played)', () => {
    const played: number[] = [];
    const ai: PlannerAI = {
      rank: () => [],
      answer: () => ({ type: 'END_TURN', player: 'corp' }) as never,
      reply: (st, _leaf, call) => {
        played.push(st.turnNumber);
        return { mean: st.turnNumber, values: Array(call!.range!.count).fill(st.turnNumber), work: 1 };
      },
    };
    // Every new line's sample 0, then nothing
    const once: ReplyBudget = { next: (lines, _s, open) => (open ? lines.flatMap((l, line) => (l.n ? [] : [{ line, from: 0, count: 1 }])) : null) };
    const r = replyRounds(ai, once);
    const at = (turnNumber: number) => ({ turnNumber }) as GameState;
    expect(r.add(at(1), () => 0, undefined, 0, 'a')).toBe(0);
    expect(r.add(at(2), () => 0, undefined, 0, 'a')).toBe(0);
    expect(r.add(at(3), () => 0, undefined, 0, 'b')).toBe(1);
    // No key: always a line of its own (callers that do not key their lines)
    expect(r.add(at(4), () => 0)).toBe(2);
    expect(r.add(at(5), () => 0)).toBe(3);
    const lines = r.close();
    expect(lines.length).toBe(4);
    expect(played).toEqual([1, 3, 4, 5]);
  });

  // Lockstep board (scripts/f275/lockstep.ts, seed 7000 Flower in a Hurricane v I love hate, T2 with 2 clicks): Anoetic Void
  // on HQ and La Costa Grid on a new remote were one end board (the rest of the turn plays the other card); before F275 both
  // took places in the top 3 and the credit click was left out of the extras and the pick. Anoetic Void on HQ now reads
  // one HQ access at R&D's density (effectValues.ts slotAccess: 3.38, not today's 6.25 with Fujii Asset Retrieval held),
  // falls in the order and leaves the planner's candidates, so the board has no pair to merge: the pick is the credit
  // click (the rule's pin is the unit test above). Since the corp gameplan order the Corp builds its scoring remote here
  // instead (Vampyronassa on a new remote, then Fujii Asset Retrieval behind it), beta's credit click then La Costa Grid
  // Since the Corp's steal odds read the Runner's own way past (effectValues.ts passOdds on runs.ts runPrices), Vampyronassa
  // (no end-the-run subroutine: lose 2 credits, 2 net damage) is no wall to a 10-credit Runner, so Fujii Asset Retrieval
  // behind it reads stolen (that line 0.67 -> -11.29): the Corp advanced Charlotte Caçador instead. Since the run gate
  // reads the Runner's own breach worth (effectValues.ts runnerBreachWorth), the Corp builds the scoring remote again:
  // Vampyronassa on a new remote, then Fujii Asset Retrieval behind it (played out with both Normal AIs: Fujii is not
  // stolen on the Runner's next turn; recorded as found)
  it('lockstep board 7000 T2: no Anoetic Void candidate; the pick installs Vampyronassa for a scoring remote', () => {
    const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/f275-flower-7000-t2.json', import.meta.url), 'utf8'));
    const { pick, actions } = decide(s);
    const title = (a: GameAction) => (a.type === 'INSTALL_CARD' ? s.corp.hq.find(c => c.instanceId === a.cardInstanceId)?.cardCode : a.type);
    expect(actions.some(a => title(a) === '30050')).toBe(false);
    expect(pick).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: s.corp.hq.find(c => getCardDefinition(c.cardCode).title === 'Vampyronassa')!.instanceId });
  }, 120000);

  // A board with no repeated end board plays as before: values and pick identical to beta 8885f25 at the merge
  // (scripts/f275/boards.ts); pinned by its pick. Since the corp gameplan order the Corp takes the credit first and then
  // ices R&D twice (Whitespace, Palisade: bare-central ice), where beta iced R&D, then remote-1. With an asset root read as
  // a scoring remote in Corp frames (scoringRemote's assets form: remote-3, two Brân over Urtica Cipher, outranks remote-1's
  // one Tithe) the money step is Regolith Mining License's 3 credits rather than the click's 1, and Palisade guards the bare
  // Regolith remote: the pin is a money click first
  it('a board with no repeated end board keeps its pick (hidden-draws-1001-t10: money first, R&D ice after)', () => {
    const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/hidden-draws-1001-t10.json', import.meta.url), 'utf8'));
    const { pick } = decide(s);
    const regolith = Object.values(s.corp.servers).flatMap(v => v.root).filter(c => getCardDefinition(c.cardCode).title === 'Regolith Mining License').map(c => c.instanceId);
    expect(pick.type === 'GAIN_CREDIT' || (pick.type === 'USE_ABILITY' && regolith.includes(pick.cardInstanceId)), JSON.stringify(pick)).toBe(true);
  }, 120000);
});

/** The Normal Corp's pick on `s` and its look-ahead's candidate values (the first planner decision). */
function decide(s: GameState) {
  return withDiagnostics(d => {
    let seen: { values: number[]; actions: GameAction[] } = { values: [], actions: [] };
    d.onCandidates = (side, values, actions) => {
      if (side === 'corp' && !seen.actions.length) seen = { values: [...values], actions: [...actions] };
    };
    const pick = createAgent('corp', 'normal').chooseAction(structuredClone(s));
    return { pick, ...seen };
  });
}
