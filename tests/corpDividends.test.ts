import { describe, expect, it } from 'vitest';
import '../src/ai';
import { CardInstance, GameState, cardDef, executeAction, findCardAnywhere, getLegalActions } from '../src/core';
import { createAgent } from '../src/ai';
import { counterWorth } from '../src/ai/counterValues';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { installCorpForTest, installIceForTest, newGame } from './helpers';

/**
 * Corp Dividends (brief netrunner-ai/fixes/dividends/brief.md rev 1). Rules: 10.13.1 (Dividends N places N agenda
 * counters per advancement counter past the requirement), 10.13.2 (counted as the agenda begins to be scored),
 * 1.17.3b (the Corp need not score at once), 1.17.3c (scoring costs no click). Each card's "when your discard phase
 * ends, you may remove 1 hosted agenda counter" is its own text, so at most one counter a discard phase.
 *
 * Item 1: the discard-phase answer follows a Dividends card's "use" to its own target question (prompts.ts followChain),
 * so "use" is judged on the same footing as "no". Item 2: Sericulture's counter is worth its best installed target, and
 * every Dividends counter waits its turn (paidOneATurn).
 */

const SERICULTURE = '35049';
const EMBEDDED = '35059';
const OFF_THE_BOOKS = '35071';
const OFFWORLD = '30067';
const PALISADE = '30072';
const ICE = [PALISADE, '30073', '30074'];

type Opt = { code?: string; credits?: number; adv?: number; second?: string; score?: number; noOps?: boolean };

/** The probe board: a Dividends agenda at `adv` counters in remote-1 behind 3 rezzed ice, the Corp on 3 clicks, HQ empty, turn 7. */
function probeBoard(o: Opt = {}): { s0: GameState; id: string; second?: string } {
  const s0: GameState = newGame(5);
  s0.turnNumber = 7;
  s0.corp.hq = [];
  s0.corp.clicks = 3;
  s0.corp.credits = o.credits ?? 6;
  s0.runner.credits = 2;
  if (o.score !== undefined) s0.corp.score = o.score;
  const id = installCorpForTest(s0, o.code ?? SERICULTURE, 'remote-1', false);
  findCardAnywhere(s0, id)!.advancementCounters = o.adv ?? 3;
  for (const code of ICE) installIceForTest(s0, code, 'remote-1', true);
  let second: string | undefined;
  if (o.second) {
    second = installCorpForTest(s0, o.second, 'remote-2', false);
    installIceForTest(s0, PALISADE, 'remote-2', true);
  }
  if (o.noOps) s0.corp.rd = s0.corp.rd.filter(c => cardDef(c).type_code !== 'operation');
  return { s0, id, second };
}

type Step = { action: string; card?: string; choice?: string };

/** Plays the Corp's turn with the Normal agent, through its discard phase, and lists what it did. */
function corpTurn(start: GameState): { steps: Step[]; end: GameState } {
  let s = structuredClone(start);
  const agent = createAgent('corp', 'normal');
  const steps: Step[] = [];
  for (let i = 0; i < 16 && s.activePlayer === 'corp' && !s.winner; i++) {
    const p = s.pendingPrompts[0];
    if (p && p.side !== 'corp') break;
    const a = agent.chooseAction(s);
    if (!a) break;
    const card = 'cardInstanceId' in a && a.cardInstanceId ? findCardAnywhere(s, a.cardInstanceId)?.cardCode : undefined;
    const choice = a.type === 'RESOLVE_PROMPT' ? ('optionId' in a.choice ? String(a.choice.optionId) : 'cardInstanceIds' in a.choice ? (a.choice.cardInstanceIds ?? []).map(x => findCardAnywhere(s, x)?.cardCode).join(',') : undefined) : undefined;
    steps.push({ action: a.type, card, choice });
    s = executeAction(s, a);
  }
  return { steps, end: s };
}

const mainSteps = (steps: Step[]) => steps.filter(x => x.action !== 'RESOLVE_PROMPT' && x.action !== 'END_TURN');
const advancesBeforeScore = (steps: Step[], code: string) => {
  const main = mainSteps(steps);
  const at = main.findIndex(x => x.action === 'SCORE_AGENDA' && x.card === code);
  return at < 0 ? -1 : main.slice(0, at).filter(x => x.action === 'ADVANCE_CARD' && x.card === code).length;
};

/** The board after advancing the agenda `k` times and scoring it (forced), the Corp's clicks spent. */
function scoredWith(o: Opt, k: number): { s: GameState; id: string } {
  const { s0, id } = probeBoard(o);
  let s = structuredClone(s0);
  for (let i = 0; i < k; i++) s = executeAction(s, { type: 'ADVANCE_CARD', player: 'corp', cardInstanceId: id, serverId: 'remote-1' });
  s = executeAction(s, getLegalActions(s, 'corp').find(a => a.type === 'SCORE_AGENDA')!);
  s.corp.clicks = 0;
  return { s, id };
}

const worth = (s: GameState, card: CardInstance) => asSide('corp', () => inDecision(s, 'corp', () => counterWorth(s, card, 'agenda')));

describe('Corp Dividends: the counter (item 2)', () => {
  it("Sericulture's counter is worth nothing with only ice it can't use installed, and its best target's 2 counters with an agenda to advance", () => {
    const bare = scoredWith({}, 1);
    const card = bare.s.corp.scoreArea.find(c => c.instanceId === bare.id)!;
    expect(card.tokens.agenda).toBe(1); // 10.13.1: 1 excess counter, Dividends 1
    expect(worth(bare.s, card)).toBe(0);
    const target = scoredWith({ second: OFFWORLD }, 1);
    const card2 = target.s.corp.scoreArea.find(c => c.instanceId === target.id)!;
    expect(worth(target.s, card2)).toBeGreaterThan(1);
  });

  it('a Dividends counter waits its turn: each of 3 hosted counters is worth less than a lone one (one use a discard phase)', () => {
    const one = scoredWith({ second: OFFWORLD }, 1);
    const three = scoredWith({ second: OFFWORLD }, 3);
    const c1 = one.s.corp.scoreArea.find(c => c.instanceId === one.id)!;
    const c3 = three.s.corp.scoreArea.find(c => c.instanceId === three.id)!;
    expect(c3.tokens.agenda).toBe(3);
    expect(worth(three.s, c3)).toBeLessThan(worth(one.s, c1));
  });
});

// Each test plays a Corp turn with the planner (1-4 s alone; slower on a loaded runner): a timeout with headroom
describe('Corp Dividends: the discard-phase answer (item 1)', { timeout: 60_000 }, () => {
  it('pin 1b: with only ice it cannot use installed, the Corp keeps its Sericulture counters (answers "no", no counters on Palisade)', () => {
    const { s } = scoredWith({}, 3);
    const { steps, end } = corpTurn(s);
    expect(steps.find(x => x.action === 'RESOLVE_PROMPT')?.choice).toBe('no');
    expect(Object.values(end.corp.servers).flatMap(v => v.ice).every(c => !c.advancementCounters)).toBe(true);
  });

  it('pin 2b: with an agenda to advance, the Corp uses a Sericulture counter on it', () => {
    const { s } = scoredWith({ second: OFFWORLD }, 1);
    const { steps } = corpTurn(s);
    const answers = steps.filter(x => x.action === 'RESOLVE_PROMPT').map(x => x.choice);
    expect(answers).toEqual(['use', OFFWORLD]);
  });

  it('pin 9: Off the Books uses its counter (search R&D, then install)', () => {
    const { s } = scoredWith({ code: OFF_THE_BOOKS }, 1);
    const { steps } = corpTurn(s);
    expect(steps.find(x => x.action === 'RESOLVE_PROMPT')?.choice).toBe('use');
  });
});

// Each test plays a Corp turn with the planner (1-4 s alone; slower on a loaded runner): a timeout with headroom
describe('Corp Dividends: score now or advance first (the root compare, no search change)', { timeout: 60_000 }, () => {
  // Probe board numbers on beta 24d852cc + items 1-2 (planner, 3 clicks): SCORE 39.11, ADVANCE 36.78
  it('pin 1: a Dividends agenda with no installed card to use its counters on is scored now', () => {
    const { steps } = corpTurn(probeBoard().s0);
    expect(mainSteps(steps)[0]).toMatchObject({ action: 'SCORE_AGENDA', card: SERICULTURE });
  });

  // An Offworld Office in remote-2 (0 counters): the Corp advances Offworld (its two-turn line), draws, then advances
  // Sericulture once and scores it (SCORE 37.16, ADVANCE 38.66 at 1 click); a 32-sample compare of adv x0..x3 puts x1 best
  it('pin 2: with an agenda to advance, the Corp advances Sericulture before scoring it', () => {
    const { steps } = corpTurn(probeBoard({ second: OFFWORLD }).s0);
    expect(advancesBeforeScore(steps, SERICULTURE)).toBeGreaterThanOrEqual(1);
  });

  // The click order is free: on 0 credits it may take a credit first, then score the agenda unadvanced this turn
  it('pin 3: with no credit to advance, it scores this turn unadvanced', () => {
    expect(advancesBeforeScore(corpTurn(probeBoard({ credits: 0 }).s0).steps, SERICULTURE)).toBe(0);
  });

  // 3 credits: SCORE 34.75, ADVANCE 31.54 (the advance leaves too little for the Runner turn)
  it('pin 4: on 3 credits it scores now', () => {
    const { steps } = corpTurn(probeBoard({ credits: 3 }).s0);
    expect(mainSteps(steps)[0]).toMatchObject({ action: 'SCORE_AGENDA', card: SERICULTURE });
  });

  // Embedded's counter is worth 0 until the board can price a known top card of R&D (tracker F211, which restores this pin's
  // first half: with a money operation in R&D, it advances first)
  it('pin 5: Embedded Reporting scores now, with or without a money operation in R&D (F211)', () => {
    expect(mainSteps(corpTurn(probeBoard({ code: EMBEDDED }).s0).steps)[0]).toMatchObject({ action: 'SCORE_AGENDA', card: EMBEDDED });
    // With no money operation in R&D the shipped Corp table takes a credit first, then scores it the same turn unadvanced
    expect(advancesBeforeScore(corpTurn(probeBoard({ code: EMBEDDED, noOps: true }).s0).steps, EMBEDDED)).toBe(0);
  });

  it('pin 6: a Dividends score that wins the game is taken now', () => {
    const { steps, end } = corpTurn(probeBoard({ score: 5, second: OFFWORLD }).s0);
    expect(mainSteps(steps)[0]).toMatchObject({ action: 'SCORE_AGENDA', card: SERICULTURE });
    expect(end.winner).toBe('corp');
  });

  it('pin 7: a non-Dividends agenda at its requirement is scored now', () => {
    const { steps } = corpTurn(probeBoard({ code: OFFWORLD, adv: 4 }).s0);
    expect(mainSteps(steps)[0]).toMatchObject({ action: 'SCORE_AGENDA', card: OFFWORLD });
  });
});
