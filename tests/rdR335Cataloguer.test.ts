import { beforeEach, describe, expect, it } from 'vitest';
import { activePrompt, cardDef, executeAction, type GameAction, type GameState } from '../src/core';
import { createAgent } from '../src/ai';
import { clearBuildTargets } from '../src/ai/valueModel';
import { answer, installIceForTest, newGame, runnerInstall, startRunnerTurn } from './helpers';

/**
 * Cataloguer (34088) used by the Runner AI: "[click], hosted power counter: Breach R&D" after a successful R&D run this
 * turn, and "the first time each turn you make a successful run on R&D, you may remove 1 hosted power counter: instead
 * of breaching, look at the top 4 cards of R&D and arrange them". The ability's breach is outside a run (rule 6.9.5, no
 * ice passed), priced by the breach owner on the paid board (CardAI.abilityBreach, runnerAI scoreMain); the arrange's
 * worth is the best of the 4 seen, then the ability's breach (CardAI.arrangeInstead, accessPrices.ts arrangeLineWorth, read by the
 * arrange answer and the walk alike).
 */

const CATALOGUER = '34088';

beforeEach(() => clearBuildTargets());

/** The Runner's turn, Cataloguer installed with its 2 power counters, 4 clicks, 8 credits, R&D bare; an agenda 3rd from the top. */
function board(): { s: GameState; cat: string; agenda: string } {
  let s = newGame(3);
  startRunnerTurn(s);
  const [s1, cat] = runnerInstall(s, CATALOGUER);
  s = s1;
  s.runner.clicks = 4;
  s.runner.credits = 8;
  // top 4: non-agenda, non-agenda, agenda, non-agenda, so the plain breach steals nothing
  const agendas = s.corp.rd.filter(c => cardDef(c).type_code === 'agenda');
  const others = s.corp.rd.filter(c => cardDef(c).type_code !== 'agenda');
  const agenda = agendas[0];
  s.corp.rd = [others[0], others[1], agenda, others[2], ...agendas.slice(1), ...others.slice(3)];
  return { s, cat, agenda: agenda.instanceId };
}

const isArrangeAsk = (t: GameState) => {
  const p = activePrompt(t);
  return p?.kind === 'effect_choice' && p.source?.cardCode === CATALOGUER && (p as { options?: { id: string }[] }).options?.some(o => o.id === 'yes');
};

/** Runs R&D, each prompt answered by that side's agent, or the arrange ask by `arrange` when given. */
function runRd(s: GameState, arrange?: 'yes' | 'no'): { t: GameState; asked: boolean; answered?: string } {
  let t = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'rd' });
  let asked = false;
  let answered: string | undefined;
  for (let i = 0; i < 40 && (t.activeRun || activePrompt(t)); i++) {
    if (isArrangeAsk(t)) {
      asked = true;
      if (arrange) {
        answered = arrange;
        t = answer(t, { kind: 'effect_choice', optionId: arrange });
        continue;
      }
      const a = createAgent('runner', 'normal').chooseAction(t);
      answered = a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' ? a.choice.optionId : undefined;
      t = executeAction(t, a);
      continue;
    }
    const side = activePrompt(t)?.side ?? 'runner';
    t = executeAction(t, createAgent(side, 'normal').chooseAction(t));
  }
  return { t, asked, answered };
}

const useOf = (cat: string) => (a: GameAction) => a.type === 'USE_ABILITY' && a.cardInstanceId === cat;

describe('R-335 the Runner uses Cataloguer', () => {
  it('after a successful R&D run with R&D unseen, it arranges and puts the agenda on top', () => {
    const { s, agenda } = board();
    const { t, asked, answered } = runRd(s);
    expect(t.winner).toBeFalsy();
    expect(asked).toBe(true);
    expect(answered).toBe('yes');
    expect(t.corp.rd[0].instanceId).toBe(agenda);
  });

  it('then, a second run stopped (a rezzed Palisade on R&D the rig cannot break), it uses the click breach and steals the agenda', () => {
    const { s, cat, agenda } = board();
    const { t } = runRd(s, 'yes'); // the arrange forced, so this pins the ability's price alone
    expect(t.corp.rd[0].instanceId).toBe(agenda);
    // a constructed board: the first run got in, a second would bounce; the ability's breach passes no ice (rule 6.9.5)
    let u = structuredClone(t);
    installIceForTest(u, '30072', 'rd');
    const turn = u.turnNumber;
    const taken: GameAction[] = [];
    for (let i = 0; i < 60 && !u.winner && u.turnNumber === turn && u.activePlayer === 'runner'; i++) {
      const side = activePrompt(u)?.side ?? 'runner';
      const a = createAgent(side, 'normal').chooseAction(u);
      if (side === 'runner') taken.push(a);
      u = executeAction(u, a);
    }
    expect(taken.some(useOf(cat))).toBe(true);
    expect(u.runner.scoreArea.some(c => c.instanceId === agenda)).toBe(true);
  });

  it('the ability is a breach with no run: priced as R&D\'s breach less its counter, and no ice is walked', () => {
    const { s, cat } = board();
    const { t } = runRd(s, 'yes');
    type Ranker = { rankMainActions(s: GameState): { action: GameAction; score: number }[] };
    const rank = (b: GameState) => (createAgent('runner', 'normal') as unknown as Ranker).rankMainActions(structuredClone(b));
    const rows = (b: GameState) => {
      const ranked = rank(b);
      return {
        use: ranked.find(r => useOf(cat)(r.action))!.score,
        rd: ranked.find(r => r.action.type === 'INITIATE_RUN' && r.action.targetServerId === 'rd')!.score,
      };
    };
    // bare R&D: the ability and a second run reach the same breach; the ability spends a power counter on top
    const bare = rows(t);
    expect(bare.use).toBeGreaterThan(5);
    expect(Math.abs(bare.rd - bare.use - 1.2)).toBeLessThan(0.3);
    // a rezzed Palisade on R&D the rig can't break: the run is stopped, the ability's breach is not (rule 6.9.5)
    const iced = structuredClone(t);
    installIceForTest(iced, '30072', 'rd');
    const behind = rows(iced);
    expect(behind.use).toBeGreaterThan(behind.rd + 5);
    expect(Math.abs(behind.use - bare.use)).toBeLessThan(0.5);
  });

  it('control: breached normally, the unchanged top card already seen, the breach is worth ~0 and not taken', () => {
    const { s, cat } = board();
    const { t, asked } = runRd(s, 'no');
    expect(asked).toBe(true);
    expect(t.winner).toBeFalsy();
    const agent = createAgent('runner', 'normal') as unknown as {
      rankMainActions(s: GameState): { action: GameAction; score: number }[];
      chooseAction(s: GameState): GameAction;
    };
    const ranked = agent.rankMainActions(structuredClone(t));
    const use = ranked.find(r => useOf(cat)(r.action));
    expect(use).toBeDefined();
    expect(use!.score).toBeLessThan(0.5);
    expect(useOf(cat)(agent.chooseAction(structuredClone(t)))).toBe(false);
  });
});
