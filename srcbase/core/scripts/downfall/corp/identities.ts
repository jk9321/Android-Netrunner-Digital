import { signalReveal } from '../../../engine/signals';
import { addLog } from '../../../engine/log';
import { firstThisTurn } from '../../../engine/triggers';
import { revealInHand } from '../../../engine/helpers';
import { noteRevealed } from '../../../engine/cardEffects';
import { nextInt } from '../../../rng';
import { CardScript } from '../../types';
import { gainCredits } from '../../effects';
import { choice, choiceQuestion, prompts } from '../../steps';
import { title } from '../../liberation/corp/helpers';

// MirrorMorph: Endless Iteration (Division): If the first, second, and third actions you take on
// your turn are each different from one another, when the third action completes, you may gain
// 1[credit] or take another different action, paying [click] less.
// The "another different action, paying [click] less" is a gained [click] (the Corp's next action is not checked to differ).
const mirrorKey = (index: number) => `mirrormorph:${index}:`;
const mirrorMorphFlow = prompts({
  reward: choice(({ state }, a) => {
    if (a.optionId === 'credit') {
      gainCredits(state, 'corp', 1);
      addLog(state, 'corp', 'Corp gained 1 [credit] (MirrorMorph).');
    } else if (a.optionId === 'click') {
      state.corp.clicks += 1;
      addLog(state, 'corp', 'Corp takes another different action, paying [click] less (MirrorMorph).');
    }
  }),
});

const mirrorMorphEndlessIteration: CardScript = {
  triggers: {
    action_finished: (ctx, e) => {
      const { state } = ctx;
      if (e.side !== 'corp' || state.activePlayer !== 'corp' || !e.key || !e.index || e.index > 3) return;
      if (e.index < 3) {
        state.turnFlags[mirrorKey(e.index) + e.key] = 1;
        return;
      }
      const keyOf = (i: number) => Object.keys(state.turnFlags).find(k => k.startsWith(mirrorKey(i)))?.slice(mirrorKey(i).length);
      const keys = [keyOf(1), keyOf(2), e.key];
      if (keys.some(k => k === undefined) || new Set(keys).size !== 3) return;
      mirrorMorphFlow.choice(
        ctx,
        'reward',
        choiceQuestion('corp', 'MirrorMorph: your first 3 actions were different. Gain 1 [credit] or take another different action, paying [click] less?', [
          { id: 'credit', label: 'Gain 1 [credit]' },
          { id: 'click', label: 'Take another different action ([click] less)' },
          { id: 'no', label: 'Neither' },
        ]),
      );
    },
  },
  ...mirrorMorphFlow.script,
};

// Hyoubu Institute: Absolute Clarity (Division): The first time each turn you reveal a card, gain
// 1[credit]. [click]: Reveal 1 card from the grip at random or the top card of the stack.
const hyoubuFlow = prompts({
  reveal: choice(({ state }, a) => {
    const { grip, stack } = state.runner;
    const card = a.optionId === 'grip' ? grip[nextInt(state.rng, grip.length)] : a.optionId === 'stack' ? stack[0] : undefined;
    if (!card) return;
    if (a.optionId === 'grip') revealInHand(state, 'runner', [card]);
    addLog(state, 'corp', `Hyoubu Institute: Corp revealed ${title(card)} from the Runner's ${a.optionId === 'grip' ? 'grip at random' : 'stack'}.`);
    noteRevealed(state, 'corp', [card]);
    signalReveal(state, 'runner', [card]);
  }),
});

const hyoubuInstituteAbsoluteClarity: CardScript = {
  firstEachTurn: { cards_revealed: (_state, e) => e.side === 'corp' },
  triggers: {
    cards_revealed: (ctx, e) => {
      if (e.side !== 'corp' || !firstThisTurn(ctx.state, ctx.card)) return;
      gainCredits(ctx.state, 'corp', 1);
      addLog(ctx.state, 'corp', 'Corp gained 1 [credit] (Hyoubu Institute).');
    },
  },
  abilities: [
    {
      label: 'Reveal 1 card from the grip at random or the top card of the stack',
      clicks: 1,
      canUse: ({ state }) => (state.runner.grip.length + state.runner.stack.length > 0 ? null : 'The grip and stack are empty'),
      resolve: ctx => {
        const options = [
          ...(ctx.state.runner.grip.length > 0 ? [{ id: 'grip', label: 'A random card from the grip' }] : []),
          ...(ctx.state.runner.stack.length > 0 ? [{ id: 'stack', label: 'The top card of the stack' }] : []),
        ];
        hyoubuFlow.choice(ctx, 'reveal', choiceQuestion('corp', 'Hyoubu Institute: reveal which card?', options));
      },
    },
  ],
  ...hyoubuFlow.script,
};

export const downfallCorpIdentitiesScripts: Record<string, CardScript> = {
  '26031': mirrorMorphEndlessIteration,
  '26039': hyoubuInstituteAbsoluteClarity,
};
