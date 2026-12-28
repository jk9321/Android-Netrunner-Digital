import { describe, expect, it } from 'vitest';
import '../src/ai';
import { encounterShare } from '../src/ai/accessRisk';
import { openerWorth } from '../src/ai/counterValues';
import { rigCardLost, runnerRigValue } from '../src/ai/evaluate';
import { heldRelief, iceWorth, trojanRelief } from '../src/ai/iceValues';
import { CardInstance, GameState } from '../src/core';
import { findInstalledCorpCard } from '../src/core/engine/helpers';
import { installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';
import { memoAudit } from '../src/ai/valueModel';
import { inDecision } from './helpers/pricing';

/**
 * A trojan that works at every encounter of its host has one price once the ice is rezzed: the ice's own (iceValues.ts
 * standingCost). Chromatophores: "Host ice gains barrier, code gate, and sentry." Physarum Entangler: "Whenever you
 * encounter host ice, if it is not a barrier, you may pay 1 credit for each subroutine it has. If you do, bypass that
 * ice." (rule 6.5.8a)
 */
const CHROMATOPHORES = '35030', PHYSARUM = '34082', STOWAWAY = '36024', BUZZSAW = '30005', UMBRELLA = '34027';
const PALISADE = '30072'; // Barrier
const WHITESPACE = '30074'; // Code gate, two subroutines

function board(ice: string, server: string, hosted: string[], breakers: string[], rezzed = true): { s: GameState; host: string; trojans: string[] } {
  const s = newGame(5);
  s.stops = { corp: 'ai', runner: 'ai' };
  startRunnerTurn(s);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.credits = 10;
  const host = installIceForTest(s, ice, server);
  iceOf(s, host).isRezzed = rezzed;
  breakers.forEach(code => installProgramForTest(s, code));
  const trojans = hosted.map(code => {
    const id = installProgramForTest(s, code);
    program(s, id).hostedOnId = host;
    return id;
  });
  return { s, host, trojans };
}
const iceOf = (s: GameState, id: string): CardInstance => findInstalledCorpCard(s, id)!.card;
const program = (s: GameState, id: string): CardInstance => s.runner.rig.programs.find(c => c.instanceId === id)!;
const asRunner = <T>(s: GameState, f: () => T): T => inDecision(s, 'runner', f);
const worth = (b: { s: GameState; host: string }) => asRunner(b.s, () => iceWorth(b.s, iceOf(b.s, b.host), 'runner'));
const entry = (b: { s: GameState; trojans: string[] }, i = 0) => asRunner(b.s, () => openerWorth(b.s, program(b.s, b.trojans[i])));

describe('Chromatophores and Physarum Entangler are priced once, by their host', () => {
  // Buzzsaw breaks code gates: it opens Palisade only with Chromatophores on it. Physarum needs no breaker
  const cases = [['Chromatophores', CHROMATOPHORES, PALISADE, [BUZZSAW]], ['Physarum Entangler', PHYSARUM, WHITESPACE, []]] as const;
  for (const [name, code, ice, rig] of cases) {
    it(`${name}: on rezzed ice the price drops and the rig adds nothing of its own`, () => {
      const on = board(ice, 'hq', [code], [...rig]);
      expect(worth(on)).toBeLessThan(worth(board(ice, 'hq', [], [...rig])) - 2);
      expect(entry(on)).toBe(0);
    });

    it(`${name}: losing it gives back what the price drops by`, () => {
      const on = board(ice, 'hq', [code], [...rig]), bare = board(ice, 'hq', [], [...rig]);
      const back = asRunner(on.s, () => heldRelief(on.s, program(on.s, on.trojans[0]), 0));
      expect(back).toBeCloseTo(worth(bare) - worth(on), 9);
      const rigs = asRunner(on.s, () => runnerRigValue(on.s)) - asRunner(bare.s, () => runnerRigValue(bare.s));
      expect(asRunner(on.s, () => rigCardLost(on.s, [program(on.s, on.trojans[0])]))).toBeCloseTo(back + rigs, 9);
    });

    it(`${name}: a second copy on the same ice adds nothing`, () => {
      const two = board(ice, 'hq', [code, code], [...rig]);
      expect(asRunner(two.s, () => heldRelief(two.s, program(two.s, two.trojans[1]), 0))).toBe(0);
      const down = board(ice, 'hq', [code, code], [...rig], false);
      expect(entry(down, 0)).toBeGreaterThan(0);
      expect(entry(down, 1)).toBe(0);
    });

    it(`${name}: on facedown ice a small worth, by how often the Runner gets there, never more than that ice is charged at`, () => {
      const at = (server: string) => board(ice, server, [code], [...rig], false);
      const hq = at('hq');
      expect(entry(hq)).toBeGreaterThan(0);
      expect(entry(hq)).toBeLessThanOrEqual(worth(board(ice, 'hq', [], [...rig], false)));
      const rd = at('rd');
      const share = (b: typeof hq, id: string) => asRunner(b.s, () => encounterShare(b.s, id));
      expect(entry(rd) / share(rd, 'rd')).toBeCloseTo(entry(hq) / share(hq, 'hq'), 2);
      expect(entry(at('remote-9'))).toBe(0); // no run on an empty remote
    });
  }

  it('Chromatophores that no breaker needs moves nothing: neither the price nor the rig', () => {
    const on = board(WHITESPACE, 'hq', [CHROMATOPHORES], [BUZZSAW]);
    expect(worth(on)).toBeCloseTo(worth(board(WHITESPACE, 'hq', [], [BUZZSAW])), 9);
    expect(entry(on)).toBe(0);
    expect(asRunner(on.s, () => heldRelief(on.s, program(on.s, on.trojans[0]), 0))).toBeCloseTo(0, 9);
  });

  it('on facedown ice what any trojan does for Umbrella is no part of it', () => {
    const plain = board(PALISADE, 'hq', [CHROMATOPHORES], [], false), umbrella = board(PALISADE, 'hq', [CHROMATOPHORES], [UMBRELLA], false);
    expect(entry(umbrella)).toBeCloseTo(entry(plain), 9);
  });

  it('two ice that could be the facedown host keep their own prices, asked on one board or each on its own', () => {
    // Buzzsaw opens Palisade only through Chromatophores, and Whitespace without it
    const relief = (b: ReturnType<typeof board>, code: string) => trojanRelief(b.s, program(b.s, b.trojans[0]), { ...iceOf(b.s, b.host), instanceId: `${b.host}~${code}`, cardCode: code }, 0);
    const fresh = () => board(PALISADE, 'hq', [CHROMATOPHORES], [BUZZSAW], false);
    const alone = [WHITESPACE, PALISADE].map(code => { const b = fresh(); return asRunner(b.s, () => relief(b, code)); });
    const b = fresh();
    expect(asRunner(b.s, () => [WHITESPACE, PALISADE].map(code => relief(b, code)))).toEqual(alone);
    expect(alone[0]).toBe(0);
    expect(alone[1]).toBeGreaterThan(0);
  });

  it('what those boards share (tags, damage, scores) is the same number worked out again on each', () => {
    const b = board(PALISADE, 'hq', [CHROMATOPHORES], [BUZZSAW], false);
    memoAudit.reset();
    memoAudit.on = true;
    try {
      expect(entry(b)).toBeGreaterThan(0);
      expect(memoAudit.byName.get('flatline')?.checked ?? 0).toBeGreaterThan(0);
      expect(memoAudit.byName.get('tagLoss')?.checked ?? 0).toBeGreaterThan(0);
      expect([...memoAudit.byName].filter(([, n]) => n.mismatches)).toEqual([]);
    } finally {
      memoAudit.on = false;
      memoAudit.reset();
    }
  });

  it('a trojan that does nothing to its host is no opener', () => {
    const on = board(PALISADE, 'hq', [STOWAWAY], [BUZZSAW]);
    expect(asRunner(on.s, () => trojanRelief(on.s, program(on.s, on.trojans[0]), iceOf(on.s, on.host), 0))).toBe(0);
  });
});
