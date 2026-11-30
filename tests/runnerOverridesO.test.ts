/**
 * R-C1 CP2 O (brief runner-rework/briefs/rc1-cp2-o-overrides.md rev 1b): the Runner's quiet overrides deleted. Bar 1: a pin
 * for each deleted site's board, read through the prompt chain (prompts.ts scoredAnswer) where the old rule answered.
 * Step 1's trace (r-c1/cp2/o-overrides/step1-trace.md) read the chain's answers on played boards; these pins hold them.
 */
import { describe, expect, it } from 'vitest';
import { answerPrompt } from '../src/ai/prompts';
import { activePrompt, createCardInstance, GameState } from '../src/core';
import { dealNetDamage } from '../src/core/engine/damage';
import { answer, giveCard, keepGoing, newGame, play, startRunnerTurn } from './helpers';

const STRIKE_FUND = '34001';
const MEETING_OF_MINDS = '34076';
const FRIEND_OF_A_FRIEND = '34074'; // a connection
const HANNAH = '34008'; // a connection
const SURE_GAMBLE = '30030';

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
