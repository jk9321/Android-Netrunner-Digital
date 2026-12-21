/**
 * Bundle P, the placement wiring fixes of the external review of 2026-11-19 (build brief:
 * /mnt/project-files/netrunner-ai/review-fixes-1119/placement-build/brief.md rev 3; the count and its ruling beside it in
 * placement-count/). The review's own pins are in tests/reviewPins.test.ts, "bundle P".
 *
 * Fix 1 (AI-SCORING-SHORT-DOUBLE-COUNT): lineKeep takes the server a line is on and leaves it out of the pools
 * (rezMoney's `except`, honoured on the next turn too), so scoringShort counts the scoring remote's own holding rez once.
 *
 * Fix 2 (AI-ASSET-COVER-PLANNER-MISMATCH): an asset cover placement's waiting form (no ice pair) is one install, so the
 * candidate is that install (the asset at the iced remote that waits), the move the Corp makes; the ice pair is as before.
 *
 * Rules (Comprehensive Rules v26.03): 6.9.2b the Corp rezzes ice as the Runner approaches it (the holding rez is paid on
 * the Runner's turn, from what the Corp ends its turn on); 8.5.11a an install costs 1 credit per ice already protecting
 * the server; 3.3.1 one agenda or asset in a remote's root.
 */
import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import { rezMoney } from '../src/ai/corp/rezMoney';
import { pwBoard } from './fixtures/placement-wiring/boards';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { installCorpForTest, installIceForTest } from './helpers';

const C = { PALISADE: '30072', OFFWORLD: '30067', SAM: '30069', LYCIAN: '34100', MYCOWEB: '35053', PING: '30055' };
const T = 120_000;
const inCorp = <X>(s: GameState, f: () => X): X => asSide('corp', () => inDecision(s, 'corp', () => f()));

const board = pwBoard;

/** The review pin's board: remote-1 an unrezzed Palisade with Offworld Office in the root, R&D a rezzed Palisade, 1 click. */
const shortBoard = (corp: number) =>
  board(st => {
    installIceForTest(st, C.PALISADE, 'remote-1', false);
    installCorpForTest(st, C.OFFWORLD, 'remote-1');
    installIceForTest(st, C.PALISADE, 'rd', true);
    st.corp.credits = corp;
    st.corp.clicks = 1;
  });

describe('fix 1: the scoring remote\'s own holding rez counted once (rezMoney `except` on the next turn)', () => {

  it('asked with and without except, in both orders, the two answers do not leak into each other (the memo)', { timeout: T }, () => {
    const a = shortBoard(5);
    const b = structuredClone(a);
    const plainFirst = inCorp(a, () => [rezMoney(a), rezMoney(a, { except: 'remote-1' })]);
    const exceptFirst = inCorp(b, () => [rezMoney(b, { except: 'remote-1' }), rezMoney(b)]);
    expect(plainFirst[0]).toEqual(exceptFirst[1]);
    expect(plainFirst[1]).toEqual(exceptFirst[0]);
    expect(plainFirst[0]).not.toEqual(plainFirst[1]);
    // Asked again, each form returns its own memoised answer
    inCorp(a, () => {
      expect(rezMoney(a, { except: 'remote-1' })).toBe(plainFirst[1]);
      expect(rezMoney(a)).toBe(plainFirst[0]);
    });
  });

  it('two staked remotes: only the line\'s own server leaves the pools', { timeout: T }, () => {
    const s = board(st => {
      installIceForTest(st, C.PALISADE, 'remote-1', false);
      installCorpForTest(st, C.OFFWORLD, 'remote-1');
      installIceForTest(st, C.PALISADE, 'remote-2', false);
      installCorpForTest(st, C.SAM, 'remote-2');
      installIceForTest(st, C.PALISADE, 'rd', true);
    });
    const plain = inCorp(s, () => rezMoney(s));
    expect(Object.keys(plain.byServer)).toEqual(['rd', 'remote-1', 'remote-2']);
    const once = inCorp(s, () => rezMoney(s, { except: 'remote-1' }));
    expect(Object.keys(once.byServer)).toEqual(['rd', 'remote-2']);
    expect(once.byServer['remote-2']).toBe(plain.byServer['remote-2']);
    expect(once.byServer.rd).toBe(plain.byServer.rd);
    const other = inCorp(s, () => rezMoney(s, { except: 'remote-2' }));
    expect(Object.keys(other.byServer)).toEqual(['rd', 'remote-1']);
  });

  it('except naming a server that stakes nothing: the plain answer, the same object the memo holds', { timeout: T }, () => {
    const s = shortBoard(5);
    s.corp.servers['remote-2'] = { id: 'remote-2', name: 'remote-2', isRemote: true, ice: [], root: [] };
    installIceForTest(s, C.PALISADE, 'remote-2', true);
    inCorp(s, () => {
      const plain = rezMoney(s);
      expect(rezMoney(s, { except: 'remote-2' })).toBe(plain);
      expect(rezMoney(s, { except: 'hq' })).toBe(plain);
    });
  });
});

// fix 3 (the free install order's memo): deleted with the free install's port chain (untangle U-M commit 5, D7: the
// chain answers Synapse Global's prompts, tests/synapseFreeInstall.test.ts)
