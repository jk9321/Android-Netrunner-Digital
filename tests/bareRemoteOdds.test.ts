/**
 * The measured bare-remote share is a belief, not a check price (red team
 * /mnt/project-files/adversarial/2026-12-14-bare-remote/findings.md, R1): an unadvanced facedown card in a remote with no
 * ice counts BARE_REMOTE_AGENDA_SHARE of the pool's agenda odds where the Runner reads where the Corp's agendas are
 * (zoneAgendas, so the HQ read), and in the run price unless the Corp could score from it on its next turn
 * (bareLiveThreat), where the pool's share stays so no agenda left bare is a free score (the oracle pin in
 * tests/oracle.test.ts stays green).
 */
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { CardInstance, GameState, getCardDefinition } from '../src/core';
import { BARE_REMOTE_AGENDA_SHARE, onePool, rootAgendaOdds, zoneAgendas } from '../src/ai/hiddenPool';
import { advancedShares, bareLiveThreat, remoteAgendaOdds } from '../src/ai/runs';
import { installIceForTest, newGame, startRunnerTurn } from './helpers';
import { knownIncome } from '../src/ai/nextTurnMoney';

const PALISADE = '30072';
const PUBLIC_HEALTH_PORTAL = '26042';
const isAsset = (c: CardInstance) => getCardDefinition(c.cardCode).type_code === 'asset';

/** Three assets taken from R&D, facedown and unadvanced, each alone in a remote (iced or not), on the Runner's turn. */
function assetsOut(seed: number, iced: boolean): GameState {
  const s = newGame(seed);
  for (let k = 1; k <= 3; k++) {
    const i = s.corp.rd.findIndex(isAsset);
    if (i < 0) throw new Error('no asset in R&D');
    const card = s.corp.rd.splice(i, 1)[0];
    s.corp.servers[`remote-${k}`] = { id: `remote-${k}`, name: `Server ${k}`, isRemote: true, ice: [], root: [card] };
    if (iced) installIceForTest(s, PALISADE, `remote-${k}`, true);
  }
  startRunnerTurn(s);
  return s;
}
const firstRoot = (s: GameState) => s.corp.servers['remote-1'].root[0];

describe('the bare-remote share is the belief (R1)', () => {
  it('three bare assets out raise the HQ agenda read: their share of the agendas is the measured one', () => {
    for (const seed of [1, 2, 3]) {
      const bare = zoneAgendas(assetsOut(seed, false));
      const iced = zoneAgendas(assetsOut(seed, true));
      expect(bare.roots).toBeCloseTo(iced.roots * BARE_REMOTE_AGENDA_SHARE, 9);
      expect(bare.hq, `seed ${seed}`).toBeGreaterThan(iced.hq);
    }
  });

  it('a bare card the Corp could score from next turn keeps the pool share as its check price', () => {
    const s = assetsOut(1, false);
    s.corp.credits = 5;
    const p = onePool(s, 'runner');
    expect(bareLiveThreat(s, p)).toBe(true);
    expect(remoteAgendaOdds(s, s.corp.servers['remote-1'], firstRoot(s))).toBe(rootAgendaOdds(s, p, firstRoot(s)));
  });

  it('one it could not reaches the belief: a broke Corp (Seamless Launch in its pool costs the credit an advance needs)', () => {
    const s = assetsOut(1, false);
    s.corp.credits = 0;
    const p = onePool(s, 'runner');
    expect(bareLiveThreat(s, p)).toBe(false);
    expect(remoteAgendaOdds(s, s.corp.servers['remote-1'], firstRoot(s))).toBeCloseTo(rootAgendaOdds(s, p, firstRoot(s)) * BARE_REMOTE_AGENDA_SHARE, 12);
  });

  it('the threat counts the Corp\'s turn-start income: a broke Corp with a rezzed Public Health Portal can score next turn', () => {
    const broke = assetsOut(1, false);
    broke.corp.credits = 0;
    expect(bareLiveThreat(broke, onePool(broke, 'runner'))).toBe(false);
    const s = structuredClone(broke);
    const portal = { ...firstRoot(s), instanceId: 'inst-portal', cardCode: PUBLIC_HEALTH_PORTAL, isRezzed: true };
    s.corp.servers['remote-4'] = { id: 'remote-4', name: 'Server 4', isRemote: true, ice: [], root: [portal] };
    expect(knownIncome(s)).toBe(2);
    expect(bareLiveThreat(s, onePool(s, 'runner'))).toBe(true);
  });

  it('the threat pays Seamless Launch first and trades clicks for credits: 1 credit is a threat, 0 is not', () => {
    const s = assetsOut(1, false);
    s.corp.credits = 1;
    expect(bareLiveThreat(s, onePool(s, 'runner'))).toBe(true);
  });

  it('an advanced bare card reads the advanceable cards (advancedShares), not the live-threat clause', () => {
    const s = assetsOut(1, false);
    s.corp.credits = 0;
    firstRoot(s).advancementCounters = 1;
    expect(remoteAgendaOdds(s, s.corp.servers['remote-1'], firstRoot(s))).toBe(advancedShares(s).agenda);
  });
});

// R-325 fix A: ice in front adds nothing to an unadvanced root card's agenda share (measured: ideas/odds-recount/report.md
// section 1), so a card behind 1 or 2 ice prices at the pool's share, whatever the Corp's credits
describe('an unadvanced card behind ice prices at the pool share (no ice bump)', () => {
  for (const ice of [1, 2])
    for (const credits of [0, 5])
      it(`${ice} ice, Corp at ${credits}`, () => {
        const s = assetsOut(1, true);
        if (ice === 2) installIceForTest(s, PALISADE, 'remote-1', true);
        s.corp.credits = credits;
        expect(s.corp.servers['remote-1'].ice).toHaveLength(ice);
        const p = onePool(s, 'runner');
        expect(remoteAgendaOdds(s, s.corp.servers['remote-1'], firstRoot(s))).toBe(rootAgendaOdds(s, p, firstRoot(s)));
      });
});
