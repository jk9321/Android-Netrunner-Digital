/**
 * R-C1 CP2 O (brief runner-rework/briefs/rc1-cp2-o-overrides.md rev 1b): the Runner's quiet overrides deleted. Bar 1: a pin
 * for each deleted site's board, read through the prompt chain (prompts.ts scoredAnswer) where the old rule answered.
 * Step 1's trace (r-c1/cp2/o-overrides/step1-trace.md) read the chain's answers on played boards; these pins hold them.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { answerPrompt, promptAnswers } from '../src/ai/prompts';
import { scoreAnswer, withChainWork } from '../src/ai/promptChain';
import { simulate } from '../src/ai/promptOutcome';
import { createAgent } from '../src/ai';
import { evaluate, runnerRigValue } from '../src/ai/evaluate';
import { accessWorth } from '../src/ai/effectValues';
import { CARDS } from '../src/ai/cards';
import { activePrompt, cardDef, createCardInstance, executeAction, GameAction, GameState, getLegalActions, Prompt } from '../src/core';
import { dealNetDamage } from '../src/core/engine/damage';
import { answer, giveCard, installProgramForTest, keepGoing, newGame, play, startRunnerTurn } from './helpers';

const STRIKE_FUND = '34001';
const MEETING_OF_MINDS = '34076';
const FRIEND_OF_A_FRIEND = '34074'; // a connection
const HANNAH = '34008'; // a connection
const SURE_GAMBLE = '30030';
const READ_WRITE_SHARE = '36022';
const PAULES_CAFE = '26092';
const BLING = '35006';
const MADANI = '35028';
const LEECH = '30008'; // a program

const MARY = '34093';

const choiceOf = (a: ReturnType<typeof answerPrompt>) => (a.type === 'RESOLVE_PROMPT' ? a.choice : undefined);

function playRunner(s: GameState, code: string): GameState {
  if (s.activePlayer !== 'runner') startRunnerTurn(s);
  const id = giveCard(s, 'runner', code);
  s.runner.clicks = Math.max(s.runner.clicks, 1);
  s.runner.credits += 10;
  return play(s, 'runner', id);
}

describe('R-C1 CP2 O: deleted card answers, read through the prompt chain', () => {
  // A13 (Strike Fund: "When this event is trashed from your grip or stack, you may gain 2[credit]"): the entry's "always yes"
  // is gone; the chain takes the 2 credits (count 2: 2 fires, the chain agreed both)
  it('A13 Strike Fund trashed from the grip by net damage: the chain takes the 2 credits', () => {
    const s = newGame();
    giveCard(s, 'runner', STRIKE_FUND);
    s.runner.grip.splice(0, s.runner.grip.length - 1);
    dealNetDamage(s, 1);
    const p = activePrompt(s);
    expect(p && 'source' in p ? p.source : undefined).toMatchObject({ cardCode: STRIKE_FUND, step: 'trashed' });
    expect(choiceOf(answerPrompt(s, 'runner'))).toEqual({ kind: 'effect_choice', optionId: 'yes' });
  });

  // A14 (Meeting of Minds: "Reveal any number of cards with the chosen subtype in your grip. Gain 1[credit] for each card
  // revealed this way."): the entry's "reveal every candidate" is gone; the chain reveals both connections (a credit each)
  it('A14 Meeting of Minds: the chain reveals every connection in the grip', () => {
    let s = newGame();
    const fof = createCardInstance(s, FRIEND_OF_A_FRIEND);
    s.runner.stack.push(fof);
    giveCard(s, 'runner', HANNAH);
    giveCard(s, 'runner', SURE_GAMBLE);
    s = playRunner(s, MEETING_OF_MINDS);
    s = keepGoing(answer(s, { kind: 'effect_choice', optionId: 'connection' }));
    s = keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: [fof.instanceId] }));
    const p = activePrompt(s);
    expect(p && 'source' in p ? p.source : undefined).toMatchObject({ cardCode: MEETING_OF_MINDS, step: 'reveal' });
    const c = choiceOf(answerPrompt(s, 'runner'));
    expect(c && c.kind === 'effect_cards' ? [...c.cardInstanceIds].sort() : c).toEqual(p && p.kind === 'effect_cards' ? [...p.candidateIds].sort() : []);
  });
});

// The hosted-card term (evaluate.ts addRigCard; brief rev 1b, the Corp side's conditions, corp-answer-step1.md item 2): only a
// host whose entry says its cards are played from it (playsHosted: Bling, Madani, Paule's Café) counts them at their held worth
describe('R-C1 CP2 O: hosted Runner cards count only on a host that plays them', () => {
  function shareWith(codes: string[]): GameState {
    const s = newGame();
    startRunnerTurn(s);
    const id = installProgramForTest(s, READ_WRITE_SHARE);
    s.runner.rig.programs.find(p => p.instanceId === id)!.hostedCards = codes.map(c => createCardInstance(s, c));
    return s;
  }

  it('the Runner hosts in the pool: the ones whose hosted cards are played from them carry playsHosted, no other', () => {
    // Every Runner engine script that puts a card in hostedCards, by its card (a new host is read here first)
    const dir = 'src/core/scripts';
    const files = (readdirSync(dir, { recursive: true }) as string[]).filter(f => f.endsWith('.ts') && /runner/.test(f)).map(f => join(dir, f));
    const hosting = files.filter(f => /hostedCards = \[\.\.\.\(card\.hostedCards/.test(readFileSync(f, 'utf8')));
    expect(hosting.length).toBeGreaterThan(0);
    const flagged = Object.entries(CARDS).filter(([, ai]) => ai.playsHosted).map(([code]) => code).sort();
    expect(flagged).toEqual([PAULES_CAFE, BLING, MADANI]);
  });

  it('Read-Write Share: its facedown cards add nothing to the rig, only their count (hosts left of 4; the Runner viewer)', () => {
    expect(runnerRigValue(shareWith([SURE_GAMBLE, LEECH]))).toBe(runnerRigValue(shareWith([LEECH, LEECH])));
    expect(runnerRigValue(shareWith([SURE_GAMBLE]))).toBeLessThan(runnerRigValue(shareWith([])));
    // full at its printed limit, it hosts nothing more: the rig is worth what it is without the share (rev 1 S2)
    const full = shareWith([SURE_GAMBLE, SURE_GAMBLE, LEECH, LEECH]);
    const without = structuredClone(full);
    without.runner.rig.programs = without.runner.rig.programs.filter(p => p.cardCode !== READ_WRITE_SHARE);
    expect(runnerRigValue(full)).toBe(runnerRigValue(without));
  });

  it('hidden info: a Corp-viewer evaluate is equal when only the facedown card on the share differs', () => {
    const a = shareWith([SURE_GAMBLE]);
    const b = shareWith([LEECH]);
    expect(evaluate(a, 'corp')).toBe(evaluate(b, 'corp'));
  });

  it('Madani: a hosted program still counts at its held worth (with the click its free install saves)', () => {
    const s = newGame();
    startRunnerTurn(s);
    const id = createCardInstance(s, MADANI);
    id.isRezzed = true;
    s.runner.rig.hardware.push(id);
    // The hosted copy is made on a copy of the board: a priced board is not edited (R-267's share is kept on the position)
    const hosting = structuredClone(s);
    hosting.runner.rig.hardware.find(c => c.instanceId === id.instanceId)!.hostedCards = [createCardInstance(hosting, LEECH)];
    const bare = runnerRigValue(s);
    expect(runnerRigValue(hosting)).toBeGreaterThan(bare);
  });

  it('Bling: a hosted card still counts at its held worth', () => {
    const s = newGame();
    startRunnerTurn(s);
    const b = createCardInstance(s, BLING);
    b.isRezzed = true;
    s.runner.rig.hardware.push(b);
    const hosting = structuredClone(s);
    hosting.runner.rig.hardware.find(c => c.instanceId === b.instanceId)!.hostedCards = [createCardInstance(hosting, SURE_GAMBLE)];
    const bare = runnerRigValue(s);
    expect(runnerRigValue(hosting)).toBeGreaterThan(bare);
  });
});

// A12 ("Pretty" Mary da Silva: "Whenever you breach R&D, if you are allowed to access 2 or more cards in R&D during this
// breach, you may access 1 additional card"): class D, as Rotary's, its answer reads the access worth, not "always yes"
// (brief rev 1b; the chain plays the breach out on the dealt view, tracker R-173). Since R-181 (CP2 F1) that worth is
// extraAccessWorth (runs.ts: the access price at the limit + 1 less at the limit, traps in); tests/centralTraps.test.ts
describe('R-C1 CP2 O: Mary reads the worth of one more access', () => {
  const extra = { kind: 'effect_choice', source: { cardCode: MARY, step: 'extra' } } as unknown as Prompt;
  const answerOf = (s: GameState) => CARDS[MARY].promptAnswer!({ state: s, side: 'runner', prompt: extra } as never);

  it('takes the extra card while an agenda can be in R&D', () => {
    const s = newGame();
    expect(accessWorth(s, 'rd')).toBeGreaterThan(0);
    expect(answerOf(s)).toEqual({ kind: 'effect_choice', optionId: 'yes' });
  });

  it('declines it once every agenda is scored', () => {
    const s = newGame();
    const zones = [s.corp.rd, s.corp.hq];
    for (const z of zones) for (const c of z.filter(c => cardDef(c).type_code === 'agenda')) {
      z.splice(z.indexOf(c), 1);
      s.corp.scoreArea.push(c);
    }
    expect(accessWorth(s, 'rd')).toBe(0);
    expect(answerOf(s)).toEqual({ kind: 'effect_choice', optionId: 'no' });
  });
});

// A7 (brief rev 1 S3): the free-action floor is 0, not the hand-picked 0.3 (RUNNER_TERMS.freeActionCut): a free action is
// taken when the board improves at all. Coalescence ("Hosted power counter: Gain 2 credits", 38 of the 44 vetoes counted)
describe('R-C1 CP2 O: a free action that improves the board is taken (floor 0)', () => {
  const COALESCENCE = '34089';
  function withCoalescence(credits: number) {
    const s = newGame();
    startRunnerTurn(s);
    s.runner.credits = credits;
    const id = installProgramForTest(s, COALESCENCE);
    s.runner.rig.programs.find(p => p.instanceId === id)!.tokens.power = 2;
    const agent = createAgent('runner', 'normal') as unknown as { scoreMain: (...a: unknown[]) => number; freeActions: { start: (s: GameState, c: number) => void } };
    const v = structuredClone(s);
    agent.freeActions.start(v, v.runner.clicks);
    const use = getLegalActions(structuredClone(s), 'runner').find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === id)!;
    return { s, id, score: agent.scoreMain(v, use, evaluate(v, 'runner'), v) };
  }

  // R-C2 Part 1d (R-143): Coalescence's hook no longer prices its counters a second time (countersWorth does), so a counter
  // spent costs half what it did and its gain clears the floor up to more credits: the floor's two sides moved from 3 and 5
  // credits to 16 and 17. The first pick is no longer pinned: at 3 credits the cash scores 1.78 (was 0.08) and the first
  // pick is now the install (4.32), which the planner's line plays first
  it('at 16 credits its gain improves the board by less than 0.3: above the floor (the old cut vetoed it)', () => {
    const { score } = withCoalescence(16);
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThanOrEqual(0.3);
  });

  it('at 17 credits the board does not improve: not taken', () => {
    expect(withCoalescence(17).score).toBe(-Infinity);
  });
});

// Review R1 (686b61f): the Runner's discard is the chain's (A2), but the chain prices only the first 200 answers of the
// engine's list (itself cut at 256). Past that cap (C(grip, count) > 200) the discard is built one card at a time.
describe('R-C1 CP2 O review R1: a discard past the answer cap is built one card at a time', () => {
  /** The Runner's end of turn with `size` cards in the grip (seed 1's stack in order), at the discard prompt. */
  function discardAt(size: number): GameState {
    let s = newGame(1);
    startRunnerTurn(s);
    s.runner.grip = [...s.runner.grip, ...s.runner.stack].slice(0, size);
    s.runner.stack = s.runner.stack.filter(c => !s.runner.grip.includes(c));
    s.runner.clicks = 0;
    s = executeAction(s, { type: 'END_TURN', player: 'runner' });
    expect(activePrompt(s)).toMatchObject({ kind: 'discard', side: 'runner', count: size - 5 });
    return s;
  }
  const discarded = (a: GameAction) => (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'discard' ? a.choice.cardInstanceIds : []);
  const price = (s: GameState, a: GameAction) => withChainWork(s, at => scoreAnswer(s, activePrompt(s)!, a, simulate(s, a)!, 'runner', undefined, at));

  it('18 cards down to 5 (8,568 answers): it keeps the chain\'s best 5, not the list order\'s', () => {
    const s = discardAt(18);
    const a = answerPrompt(s, 'runner');
    const gone = discarded(a);
    expect(new Set(gone).size).toBe(13);
    const listed = promptAnswers(s, 'runner');
    expect(listed).toHaveLength(200);
    // Every priced answer of the old path discards the grip's first three cards (the list is in combination order)
    const front = s.runner.grip.slice(0, 3).map(c => c.instanceId);
    for (const l of listed) expect(front.every(id => discarded(l).includes(id))).toBe(true);
    // The chain keeps one of them, and its 5 are priced above every answer the old path could reach
    expect(front.some(id => !gone.includes(id))).toBe(true);
    expect(price(s, a)).toBeGreaterThan(Math.max(...listed.map(l => price(s, l))));
  });

  it('under the cap (7 cards down to 5: 21 answers) every answer is still priced, the best kept', () => {
    const s = discardAt(7);
    const listed = promptAnswers(s, 'runner');
    expect(listed).toHaveLength(21);
    expect(price(s, answerPrompt(s, 'runner'))).toBe(Math.max(...listed.map(l => price(s, l))));
  });
});
