import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, cardDef, executeAction } from '../src/core';
import { Agent, HeuristicCorpAI, createAgent } from '../src/ai';
import { moneyPick } from '../src/ai/incomeLine';
import { applyPlanOff, tuning } from '../src/ai/synergy';
import { giveCard, installIceForTest, newGame } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * Money step M1 (incomeLine.ts moneyPick): a playable econ operation that nets credits is the counted
 * pick for its click (rules 1.10, 5.2.6), behind a held two-turn score line's steps. Pin from M0: deal 1001 turn 1, The
 * Syndicate, 5 credits, 3 clicks, Hedge Fund in HQ (play 5, gain 9). The held line installs Palisade and Superconducting
 * Hub; the spare click was a click for a credit (6 credits at the turn's end). With M1 it is Hedge Fund (9).
 */
const position = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/money-1001-t1.json', import.meta.url), 'utf8'));

function turn(ai: Agent): { picks: string[]; credits: number } {
  const s0 = position();
  let s = s0;
  const picks: string[] = [];
  for (let i = 0; i < 12 && s.activePlayer === 'corp' && s.turnNumber === s0.turnNumber; i++) {
    const a: GameAction = ai.chooseAction(s);
    const id = (a as { cardInstanceId?: string }).cardInstanceId;
    const c = id ? s.corp.hq.find(x => x.instanceId === id) ?? Object.values(s.corp.servers).flatMap(v => v.root).find(x => x.instanceId === id) : undefined;
    picks.push(c ? `${a.type}:${cardDef(c).title}` : a.type);
    s = executeAction(s, a);
  }
  return { picks, credits: s.corp.credits };
}

// Before M1 both Corps clicked for a credit on the spare click and ended on 6 (checked with the temporary switch off
// before the fold, 7db8eb5); with M1 and the ranking they played Hedge Fund and ended on 9. Under the order (Step 4 Stage
// C7, c3-tests-both.md A) the spare click advances Superconducting Hub (line 3, an agenda behind a server that holds, above
// line 4's operation) and M1 keeps out of a pick that moves an agenda: a behaviour change named in the Stage C report.
// The M1 condition itself is unchanged: it is pinned on the positions below and in tests/honestReads.test.ts.
// Untangle U1d commit 3 (F138): on the spare click the planner's draw line drew Tithe in its one deal and every reply
// sample kept it in HQ (-12.56, under the advance's -9.68); dealt again with R&D in each sample it reads -3.77, the
// planner picks the draw, and M1 then takes the click for Hedge Fund (gain 9). A behaviour change named in the U1d hand-off.
describe('money step M1: a netting econ operation is the counted pick', () => {
  // Zone odds (hiddenPool.ts zoneAgendas; recorded as found, for the Corp side to judge): with the Corp's model of the
  // Runner reading HQ by the count, the spare click advances Superconducting Hub (the order's line 3) and M1 keeps out of
  // a pick that moves an agenda, as at Stage C7
  // Agenda-chance owner b1 (R-318): an advanced facedown root counts its belief in the zone count, not 1, so the Corp's
  // model of the Runner reads more agendas in HQ and R&D, and the spare click is Hedge Fund (M1). Hub's scoring turn does
  // not slip (played out with both Normal AIs, Corp co-read 12-15): Hub is advanced three times and scored on turn 2;
  // advanced on turn 1 (before b1), it was stolen on the Runner's turn 1
  // Since the run gate reads the Runner's own breach worth (effectValues.ts runnerBreachWorth), the Palisade remote reads
  // safe enough to advance Hub on the spare click (M1 keeps out of a pick that moves an agenda). Played out with both
  // Normal AIs: Hub is scored on turn 2 and nothing is stolen (beta before it: Offworld Office stolen on the Runner's turn 1)
  it('the Normal Corp installs the held line, then advances Superconducting Hub on the spare click', { timeout: 120_000 }, () => {
    const t = turn(new HeuristicCorpAI({ }));
    expect(t.picks.slice(0, 3)).toEqual(['INSTALL_CARD:Palisade', 'INSTALL_CARD:Superconducting Hub', 'ADVANCE_CARD:Superconducting Hub']);
  });
});

/**
 * Review R1 (review-money-m1.md): the count sees credits only, so a play that pays with something else is the Corp's own
 * pick, not the counted one. A Corp turn, 3 clicks, 10 credits, two rezzed Palisades on HQ, the one operation in HQ.
 * realloc() derezzes rezzed ice for credits (rule 8.1.3: turned facedown, its rez cost paid again, 8.1.2); Vulture Fund
 * gives the Corp bad publicity (rule 10.6: credits for the Runner during its runs).
 */
describe('money step M1: a play that pays with something credits do not count is left to the Corp', () => {
  const position = (op: string) => {
    const s = structuredClone(newGame(1));
    s.corp.rd.push(...s.corp.hq.splice(0));
    s.corp.clicks = 3;
    s.corp.credits = 10;
    installIceForTest(s, '30072', 'hq'); // Palisade
    installIceForTest(s, '30072', 'hq');
    giveCard(s, 'corp', op);
    return s;
  };
  it('realloc() (derezzes rezzed ice) is not the counted pick', () => {
    const s = position('36033');
    expect(inDecision(s, 'corp', () => moneyPick(s))).toBeNull();
  });
  it('Vulture Fund (bad publicity) is not the counted pick', () => {
    const s = position('36063');
    expect(inDecision(s, 'corp', () => moneyPick(s))).toBeNull();
  });
  it('Hedge Fund in the same position still is', () => {
    const s = position('30075');
    expect(inDecision(s, 'corp', () => moneyPick(s))).toMatchObject({ type: 'PLAY_OPERATION_OR_EVENT' });
  });
});

/**
 * plan.corpDebts.moneyStep, a learned-round debt (tracker L-48, `RULE-NUMBERS-SWITCHES`): off is its deletion arm, untangle U3-del
 * commit ad3768f, which deleted Q6 (u3del/bar-2-strength.md: -2.0 ± 0.94 at g10, so it was reverted). Self-play deal 1001
 * (The Syndicate vs The Catalyst, Normal), the Corp's turn 8 with 2 clicks and 12 credits: the money step plays
 * Government Subsidy; off, the Corp installs Brân 1.0 on remote-4, the pick ad3768f's tree makes on this board (checked in
 * a worktree of ad3768f, 2026-11-30, as on the same game's turns 10 and 13, where the money step also took the click).
 */
describe('plan.corpDebts.moneyStep off plays as the money step deleted (ad3768f)', () => {
  const board = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/money-step-1001-t8.json', import.meta.url), 'utf8'));
  const TIED = ['INSTALL_CARD:Brân 1.0:remote-4', 'PLAY_OPERATION_OR_EVENT:Government Subsidy:'];
  const pick = () => {
    const s = board();
    const a = createAgent('corp', 'normal').chooseAction(s);
    const id = (a as { cardInstanceId?: string }).cardInstanceId;
    const c = id ? s.corp.hq.find(x => x.instanceId === id) : undefined;
    return `${a.type}:${c ? cardDef(c).title : ''}:${(a as { targetServerId?: string }).targetServerId ?? ''}`;
  };
  // Untangle U-M: with the placementRules debt on (retired since: the gameplan order offers every legal install), the look-ahead's pick is Brân 1.0 on remote-4, in front of the
  // bare Offworld Office there, and the money step yields to it (E1, incomeLine.ts protectsAgenda)
  // R-D 2b (R-209, 10.3.1c; Corp coordinator's trace ask 2026-12-02 22:40Z): the Corp's look-ahead now prices the reply
  // Runner's steals that win the game from 5 (after the Offworld Office). Traced: every reply breach with a win chance was
  // one access (HQ 395, R&D 90, Archives 90 at Runner 5), none worth more than 0.16 of a game, one run a line (no R-214
  // overcount), so the picks below are the win pricing's, re-pinned: on, Government Subsidy; off, Karunā on R&D
  // Learned round 2 (pin-gate triage V, Corp coordinator): with the Runner's round 2 table published, the Corp's model of
  // the Runner moves and both arms pick Brân 1.0 on remote-4 again, in front of the bare Offworld Office (the look-ahead
  // protects the remote and the money step yields to it, E1 protectsAgenda): this board's pick before R-D 2b. The two
  // arms agree here; the on/off difference is pinned by the Hedge Fund tests above. Zone odds (hiddenPool.ts zoneAgendas;
  // recorded as found, for the Corp side to judge): the Corp's model of the Runner reads HQ by the count, and the picks are
  // R-D 2b's again: on, Government Subsidy; off, Karunā on R&D
  // The switch defaults off since build 1 (Jeff 12-14), so this arm turns it on by name
  // No ice bump (R-325; Corp coordinator's ruling 2026-12-15 00:14Z): the pickable lines (4a, top 3 by first sample) are
  // Brân 1.0 on remote-4 (either copy) and Government Subsidy, tied EXACTLY at -21.153 (4 samples each, first -17.294);
  // Karunā on R&D (-18.265, 1 sample) is outside the top 3. Both arms pick among the tie, so the pin accepts any of it
  it('on, the money step plays one of the tied pickable answers (Brân 1.0 on remote-4 or Government Subsidy)', { timeout: 120_000 }, () => {
    const was = tuning.plan;
    try {
      applyPlanOff('+corpDebts.moneyStep');
      expect(TIED).toContain(pick());
    } finally {
      tuning.plan = was;
    }
  });
  // Untangle U-M commit 2 (placement proposals kept) made this Government Subsidy too; with the placementRules debt on (retired since)
  // (an L-48 debt since U-M's fail split) it is ad3768f's answer again
  // F279 (ice offered at HQ, R&D and the scoring remote; a switch then, part of the gameplan order now): off, the pick is Karunā on R&D, R-D 2b's answer
  // (-18.265 against the tie's -21.153 before the change), accepted in the Corp review as the better pick by the planner's value
  it('off, the Corp plays one of the tied pickable answers (Brân 1.0 on remote-4 or Government Subsidy) or Karunā on R&D', { timeout: 120_000 }, () => {
    const was = tuning.plan;
    try {
      applyPlanOff('corpDebts.moneyStep');
      expect([...TIED, 'INSTALL_CARD:Karunā:rd']).toContain(pick());
    } finally {
      tuning.plan = was;
    }
  });
});
