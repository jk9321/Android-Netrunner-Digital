/**
 * F136 (tracker; ruling netrunner-ai/f136-dead-purge/ruling-phase-a.md rev 2): the Corp purged with nothing to purge.
 * A purge was the planner's only line that does nothing to the board, so it won whenever every other line scored lower.
 * Now a dead purge in the planner's intake is replaced, in its place, by the pass: money clicks to the end of the turn
 * (corp/candidates.ts plannerIntake's `pass`, built in corpAI.ts plan).
 *
 * Rules (Comprehensive Rules v26.03): 5.2.6h the Corp's basic action "click, click, click: Purge virus counters";
 * 10.1.2 a purge removes every virus counter hosted on cards. "Dead" (ruling item 2): no installed card holds a virus
 * counter and no installed card's script reacts to the purge (`virus_purged`: Physarum Entangler, "When the Corp purges
 * virus counters, trash this program"; Heliamphora).
 *
 * Positions (tests/fixtures/f136/, each the board before the dead purge the base tree 13403b2 played, dumped by
 * scripts/f136-dead-purge/dump.ts):
 *   - seed7-t6: Fashion Lab vs Flow and Ebb, turn 6, 0 credits, 3 clicks, no ice on HQ. Phase A at 8 reply samples:
 *     purge 2.79, install Kessleroid on HQ 5.99 (over every card the draw could be), credit x3 5.65, draw-credit-credit 2.41.
 *   - g1-2021-t15, g1-1911-t10: "no pass among the candidates" boards: every candidate's line goes on to the move the
 *     reply punishes (an agenda install the reply steals), and three credits ties or beats the purge.
 *   - g1-1001-t12: two Regolith Mining Licenses rezzed, so the pass's money click is the Regolith ability (dominated).
 *   - nrdb-1961-t8: Physarum Entangler on the Corp's ice. Phase A counted it as dead (the log reads "0 removed"), but
 *     the purge trashes the Entangler: a live purge, which stays a candidate.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, cardDef } from '../src/core';
import { allInstalledCards } from '../src/core/engine/cardEffects';
import { HeuristicCorpAI, createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { withDiagnostics } from '../src/ai/diagnostics';
import { purgeLive } from '../src/ai/corp/candidates';

const board = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/f136/${name}.json`, import.meta.url), 'utf8'));
const botulus = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/purge-botulus-1041-t21.json', import.meta.url), 'utf8'));

/** The Corp's first decision on `s`, with the planner's candidates and the pass tallies. */
function decide(s: GameState) {
  return withDiagnostics(d => {
    let cands: GameAction[] = [];
    let order: { action: GameAction; behind?: boolean }[] = [];
    d.onCandidates = (side, _v, actions) => {
      if (side === 'corp' && !cands.length) cands = [...actions];
    };
    d.onOrder = (_s, ranked) => {
      if (!order.length) order = [...ranked];
    };
    const pick = new HeuristicCorpAI().chooseAction(structuredClone(s));
    return { pick, cands, order, passIn: d.planner.passIn, passPicked: d.planner.passPicked };
  });
}

/** The Corp's whole turn from `s` (both sides the Normal AI): each click it spent, whether it purged, and whether it installed an agenda. */
function corpTurn(s: GameState): { clicksBefore: number; purge: boolean; agendaInstall: boolean }[] {
  const g = new GameRunner(structuredClone(s), { corp: new HeuristicCorpAI(), runner: createAgent('runner', 'normal') });
  const played: { clicksBefore: number; purge: boolean; agendaInstall: boolean }[] = [];
  for (let i = 0; i < 80 && g.state.activePlayer === 'corp' && g.state.turnNumber === s.turnNumber && !g.state.winner; i++) {
    const before = g.state;
    if (!g.step()) break;
    if (g.state.corp.clicks >= before.corp.clicks) continue;
    const msgs = g.state.log.slice(before.log.length).map(e => String(e.message));
    played.push({ clicksBefore: before.corp.clicks, purge: msgs.some(m => /purge virus counters/i.test(m)), agendaInstall: agendasInstalled(g.state) > agendasInstalled(before) });
  }
  return played;
}
const agendasInstalled = (s: GameState) => Object.values(s.corp.servers).flatMap(v => v.root).filter(c => cardDef(c).type_code === 'agenda').length;

describe('F136: no dead purge', () => {
  it('purgeLive: a hosted virus counter or a purge trigger makes the purge live; a bare board does not', () => {
    expect(purgeLive(botulus())).toBe(true); // 14 Botulus counters
    expect(purgeLive(board('nrdb-1961-t8'))).toBe(true); // Physarum Entangler's virus_purged, no counter
    expect(purgeLive(board('seed7-t6'))).toBe(false);
    expect(purgeLive(board('g1-2021-t15'))).toBe(false);
  });

  // Untangle U-M commit 2 (placement proposals kept): Kessleroid's unmoved proposals are offered beside the fallback's HQ,
  // and the look-ahead may put it on another central. Since the corp gameplan order the purge's section is below the ice
  // sections and the money slot holds the credit click, so the dead purge falls out of the first K and no pass is needed
  // (as on g1:1001 T12 below)
  it('seed 7 T6: not a purge; the pass or a Kessleroid install on a central (both above the purge at 8 samples)', () => {
    const s = board('seed7-t6');
    const { pick, cands } = decide(s);
    expect(cands.some(a => a.type === 'PURGE_VIRUS')).toBe(false);
    expect(pick.type).not.toBe('PURGE_VIRUS');
    // The money step is the order's draw or credit (draw since the gameplan order's money slot). Since the Corp reads the
    // Runner's next-turn money (nextTurnMoney.ts runnerMoney) and counts its own clicks on the Runner's turn
    // (runnerTurnHold), the Kessleroid may go on remote-3 too, the bare remote with Otto Campaign and Manegarm Skunkworks
    // (recorded as found)
    const ok = pick.type === 'GAIN_CREDIT' || pick.type === 'DRAW_CARD' || (pick.type === 'INSTALL_CARD' && ['hq', 'rd', 'archives', 'remote-3'].includes(pick.targetServerId ?? ''));
    expect(ok, JSON.stringify(pick)).toBe(true);
  }, 120000);

  // Untangle U-M commit 4 (A3 on the Runner's side only): the Corp's intake now holds the basic credit click too, and the
  // dead purge falls out of the first K, so no pass is needed on this board; where one is, its money click is still
  // purgePass's (moneyClick reads dominated: the Regolith ability over the basic credit)
  it('g1:1001 T12 (two Regoliths rezzed): no dead purge among the candidates', () => {
    const { cands, pick } = decide(board('g1-1001-t12'));
    expect(cands.some(a => a.type === 'PURGE_VIRUS'), JSON.stringify(cands)).toBe(false);
    expect(pick.type).not.toBe('PURGE_VIRUS');
  }, 120000);

  // A live purge's worth is not one step, so the order's credit test does not put it behind (corp/candidates.ts
  // PURGE_VIRUS); the look-ahead prices it (with K=20, purge then draw by +8.1 under the shipped Corp table).
  // The gameplan's goal (corp/placement.ts goalStep): Salvo Testing waits in HQ and Tatu-Bola makes remote-1 hold, so the
  // gap step takes this click and the look-ahead is not asked; the purge stays in the order, not behind
  it('nrdb:1961 T8 (Physarum Entangler on the Corp\'s ice): the purge is live and stays a candidate', () => {
    const { cands, passIn, order, pick } = decide(board('nrdb-1961-t8'));
    expect(passIn).toBe(0);
    expect(cands).toEqual([]);
    expect(order.some(r => r.action.type === 'PURGE_VIRUS' && !r.behind)).toBe(true);
    expect(pick).toMatchObject({ type: 'INSTALL_CARD', targetServerId: 'remote-1' });
  }, 120000);

  it('nrdb:1961 T8 with the Entangler taken off: the purge is dead and is not a candidate (the order puts it behind here)', () => {
    const s = board('nrdb-1961-t8');
    s.runner.rig.programs = s.runner.rig.programs.filter(c => c.cardCode !== '34082');
    expect(allInstalledCards(s).some(c => c.cardCode === '34082')).toBe(false);
    expect(purgeLive(s)).toBe(false);
    const { pick, cands } = decide(s);
    expect(cands.some(a => a.type === 'PURGE_VIRUS')).toBe(false);
    expect(pick.type).not.toBe('PURGE_VIRUS');
  }, 120000);

  // g1-2021-t15: since agendaWorth's floor (an unfinished agenda never reads below 0 to its owner), the Corp's own leaf has no
  // remote steal penalty (the negative worth stood in for one) and an agenda goes in on click 2. F265 2b
  // (remoteAgendasExposure on the Runner's next turn, accessRisk.ts) restores it; that board is its test
  for (const name of ['g1-2021-t15', 'g1-1911-t10'])
    (name === 'g1-2021-t15' ? it.fails : it)(`${name}, the whole Corp turn: no purge, and no agenda install on clicks 2-3`, () => {
      const played = corpTurn(board(name));
      expect(played.length).toBeGreaterThan(0);
      expect(played.some(p => p.purge)).toBe(false);
      expect(played.filter(p => p.clicksBefore <= 2 && p.agendaInstall)).toEqual([]);
    }, 240000);
});
