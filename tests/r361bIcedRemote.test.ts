/**
 * The run price's remote agenda chance once the Runner is in (R-361b; step 0 r-d/r361b/step0.md, R-D ruling 2026-12-16
 * 17:14Z, red team adversarial/2026-12-16-rd-r361b/findings.md M1, M2): behind unknown unrezzed ice on a rich Corp's remote
 * (ICE_PASS's richAt gate), the breach part of serverWorth reads remoteAgendaOdds given 'in', A·pa/(A·pa + (1−A)·pn),
 * with pa and pn the measured get-in shares of an agenda and of any other unadvanced root (REMOTE_ROOT_PASS). The
 * shares are population counts: the price never reads the root card's real kind, so two boards that differ only in it
 * price alike, on the Runner's own decision and on the Corp's reply Runner. Advanced cards, bare remotes, rezzed or
 * seen ice and a broke Corp keep today's A.
 */
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { createAgent } from '../src/ai';
import { GameState } from '../src/core';
import { P } from '../src/ai/pricing';
import { K } from '../src/ai/params';
import { REMOTE_ROOT_PASS, remoteRootPass } from '../src/ai/effectValues';
import { remoteAgendaOdds, serverValue } from '../src/ai/runs';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { installCorpForTest, installIceForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision, runRank } from './helpers/pricing';

const OFFWORLD = '30067', REGOLITH = '30071', PALISADE = '30072';

interface Shape { credits?: number; ice?: number; rezzed?: boolean; adv?: number; score?: number; seen?: boolean }

/**
 * Remote 1: `ice` Palisades (unrezzed and unseen unless `rezzed`/`seen`) over `rootCode` facedown, advanced `adv`. The
 * bottom card of R&D becomes the other code of the pair, so the Corp's deck is the same multiset on both boards of a pair.
 */
function remote(rootCode: string, o: Shape = {}): GameState {
  const s = newGame(3);
  s.corp.rd[s.corp.rd.length - 1].cardCode = rootCode === OFFWORLD ? REGOLITH : OFFWORLD;
  for (let i = 0; i < (o.ice ?? 1); i++) {
    const id = installIceForTest(s, PALISADE, 'remote1', o.rezzed ?? false);
    const ice = s.corp.servers.remote1.ice.find(c => c.instanceId === id)!;
    if (o.rezzed) ice.faceUp = true;
    if (o.seen) ice.runnerKnows = true;
  }
  const id = installCorpForTest(s, rootCode, 'remote1');
  s.corp.servers.remote1.root.find(c => c.instanceId === id)!.advancementCounters = o.adv ?? 0;
  startRunnerTurn(s);
  s.corp.credits = o.credits ?? 8;
  s.runner.score = o.score ?? 0;
  return s;
}
const server = (s: GameState) => s.corp.servers.remote1;
const card = (s: GameState) => server(s).root[0];
const odds = (s: GameState, given?: 'in') => inDecision(s, 'runner', () => remoteAgendaOdds(s, server(s), card(s), given));
const bayes = (a: number, pa: number, pn: number) => (a * pa) / (a * pa + (1 - a) * pn);

describe('R-361b: remoteRootPass, the get-in shares by root kind (registry C3)', () => {
  it('one gate, ICE_PASS richAt: undefined for a Corp below unknownIceRichAt (M2)', () => {
    const rich = remote(OFFWORLD, { credits: P(K.unknownIceRichAt) });
    const broke = remote(OFFWORLD, { credits: P(K.unknownIceRichAt) - 1 });
    expect(inDecision(rich, 'runner', () => remoteRootPass(rich, server(rich)))).toBeDefined();
    expect(inDecision(broke, 'runner', () => remoteRootPass(broke, server(broke)))).toBeUndefined();
  });

  it('only unknown ice counts: none for rezzed or seen ice; the 1 and 2+ columns by the unknown count', () => {
    for (const o of [{ rezzed: true }, { seen: true }]) {
      const s = remote(OFFWORLD, o);
      expect(inDecision(s, 'runner', () => remoteRootPass(s, server(s)))).toBeUndefined();
    }
    const one = remote(OFFWORLD, { ice: 1 }), two = remote(OFFWORLD, { ice: 2 }), three = remote(OFFWORLD, { ice: 3 });
    expect(remoteRootPass(one, server(one))).toEqual({ agenda: REMOTE_ROOT_PASS.agenda[0], other: REMOTE_ROOT_PASS.other[0] });
    expect(remoteRootPass(two, server(two))).toEqual({ agenda: REMOTE_ROOT_PASS.agenda[1], other: REMOTE_ROOT_PASS.other[1] });
    expect(remoteRootPass(three, server(three))).toEqual(remoteRootPass(two, server(two)));
  });
});

describe('R-361b: remoteAgendaOdds given \'in\' (registry C1)', () => {
  it('a rich Corp\'s unknown ice over an unadvanced card: Bayes on the pool share, never above it', () => {
    for (const ice of [1, 2]) {
      const s = remote(OFFWORLD, { ice });
      const a = odds(s), pass = remoteRootPass(s, server(s))!;
      expect(odds(s, 'in')).toBeCloseTo(bayes(a, pass.agenda, pass.other), 12);
      expect(odds(s, 'in')).toBeLessThanOrEqual(a);
    }
  });

  it('today\'s A where the gate is shut: broke Corp, rezzed ice, seen ice, bare remote', () => {
    for (const o of [{ credits: 0 }, { rezzed: true }, { seen: true }, { ice: 0 }]) {
      const s = remote(OFFWORLD, o);
      expect(odds(s, 'in')).toBe(odds(s));
    }
  });

  it('an advanced card keeps A unconditioned: rich Corp, unknown ice, Runner at 6 points (M1)', () => {
    const s = remote(OFFWORLD, { adv: 2, score: 6 });
    expect(odds(s, 'in')).toBe(odds(s));
    expect(inDecision(s, 'runner', () => serverValue(s, 'remote1'))).toBeDefined();
  });
});

describe('R-361b: the price never reads the root card\'s real kind (hidden information)', () => {
  const pair = (o: Shape = {}) => [remote(OFFWORLD, o), remote(REGOLITH, o)] as const;

  it('the check, the breach price and the run row: an agenda and an asset in the root price alike', () => {
    for (const o of [{}, { ice: 2 }, { credits: 0 }]) {
      const [ag, as] = pair(o);
      expect(odds(ag, 'in')).toBe(odds(as, 'in'));
      expect(inDecision(ag, 'runner', () => serverValue(ag, 'remote1'))).toBe(inDecision(as, 'runner', () => serverValue(as, 'remote1')));
      expect(inDecision(ag, 'runner', () => runRank(ag, 'remote1'))).toBe(inDecision(as, 'runner', () => runRank(as, 'remote1')));
    }
  });

  it('the Runner\'s decision: the same action on both boards', () => {
    const [ag, as] = pair();
    expect(createAgent('runner').chooseAction(structuredClone(ag))).toEqual(createAgent('runner').chooseAction(structuredClone(as)));
  });

  it('the Corp\'s reply Runner on the Corp\'s real board: the same order, and each run row the same against the top row', () => {
    // The run rows are this seam's; a whole-board term (the Corp's synergy profile, synergy.ts deckProfile, reads the
    // root's real code) moves every row a little in the Corp's frame, so the rows are read against the top row
    const [ag, as] = pair();
    const rank = (s: GameState) => inDecision(s, 'corp', () => new HeuristicRunnerAI({ planner: false }).rankMainActions(s));
    const [ra, rs] = [rank(ag), rank(as)];
    expect(ra.map(r => r.action)).toEqual(rs.map(r => r.action));
    ra.forEach((r, i) => {
      if (r.action.type === 'INITIATE_RUN' && Number.isFinite(r.score)) expect(r.score - ra[0].score).toBeCloseTo(rs[i].score - rs[0].score, 9);
    });
  });
});

describe('R-361b: the Runner\'s choice on a rich Corp\'s iced remote', () => {
  /** newGame(5)'s opening Runner turn, Offworld Office facedown behind an unrezzed Palisade in remote 1. */
  function seed5(corpCredits: number, known = false): GameState {
    const s = newGame(5);
    installIceForTest(s, PALISADE, 'remote1', false);
    installCorpForTest(s, OFFWORLD, 'remote1');
    if (known) s.corp.servers.remote1.root[0].runnerKnows = true;
    startRunnerTurn(s);
    s.corp.credits = corpCredits;
    s.runner.credits = 6;
    return s;
  }
  const choice = (s: GameState) => createAgent('runner').chooseAction(structuredClone(s));
  const runs = (s: GameState, server: string) => expect(choice(s)).toMatchObject({ type: 'INITIATE_RUN', targetServerId: server });

  it('a rich Corp (3 credits) and an unseen card: R&D instead of the remote', () => runs(seed5(3), 'rd'));
  it('controls: the same remote with the Corp broke, or the agenda seen, is run', () => {
    runs(seed5(0), 'remote1');
    runs(seed5(3, true), 'remote1');
  });
});

describe('R-361b: the measured split', () => {
  it('an agenda gets in less often than any other card: the check given \'in\' reads below the pool share', () => {
    expect(REMOTE_ROOT_PASS.agenda[0]).toBeLessThan(REMOTE_ROOT_PASS.other[0]);
    expect(REMOTE_ROOT_PASS.agenda[1]).toBeLessThan(REMOTE_ROOT_PASS.other[1]);
    const s = remote(OFFWORLD);
    expect(odds(s, 'in')).toBeLessThan(odds(s));
  });
});
