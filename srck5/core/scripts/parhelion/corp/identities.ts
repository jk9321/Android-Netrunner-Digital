import { addLog } from '../../../engine/log';
import { dealDamage } from '../../../engine/damage';
import { checkAgendaVictory, turnKey } from '../../../engine/helpers';
import { addCounters, availableCredits, counters, spendCredits } from '../../../engine/cardEffects';
import { CardScript } from '../../types';
import { choice, choiceQuestion, prompts } from '../../steps';

// Thule Subsea: Safety Below (Division): Whenever the Runner steals an agenda, do 1 core damage
// unless they spend [click] and 2[credit].
const thuleFlow = prompts({
  pay: choice(({ state }, a) => {
    if (a.optionId === 'pay' && state.runner.clicks >= 1 && availableCredits(state, 'runner') >= 2) {
      state.runner.clicks -= 1;
      spendCredits(state, 'runner', 2);
      addLog(state, 'runner', 'Runner spent [click] and 2 [credit] (Thule Subsea).');
      return;
    }
    dealDamage(state, 'core', 1);
  }),
});

const thuleSubsea: CardScript = {
  ...thuleFlow.script,
  triggers: {
    agenda_stolen: ctx => {
      const { state } = ctx;
      // Only a Runner who can pay both is asked (rules 1.16.11: a cost that can't be paid in full can't be chosen)
      if (state.runner.clicks < 1 || availableCredits(state, 'runner') < 2) {
        dealDamage(state, 'core', 1);
        return;
      }
      thuleFlow.choice(ctx, 'pay', choiceQuestion('runner', 'Thule Subsea: spend [click] and 2 [credit], or take 1 core damage?', [
        { id: 'pay', label: 'Spend [click] and 2 [credit]', needs: { clicks: 1, credits: 2 } },
        { id: 'no', label: 'Take 1 core damage' },
      ]));
    },
  },
};

// Issuaq Adaptics: Sustaining Diversity (Division): Whenever you score an agenda that you did not
// install or advance this turn, place 1 power counter on this identity. For each hosted power
// counter, you need 1 less agenda point to win the game.
const advancedKey = (id: string) => `issuaq-advanced:${id}`;

const issuaqAdaptics: CardScript = {
  triggers: {
    // The identity is always active, so it sees every advance this turn (rules 1.18.1; placing counters is not advancing, 1.18.2)
    advanced: ({ state }, e) => {
      state.turnFlags[advancedKey(e.card.instanceId)] = 1;
    },
    agenda_scored: ({ state, card }, e) => {
      if (e.card.installedTurn === turnKey(state) || state.turnFlags[advancedKey(e.card.instanceId)]) return;
      addCounters(card, 'power', 1);
      addLog(state, 'corp', `Issuaq Adaptics: 1 power counter (the Corp now needs ${7 - counters(card, 'power')} agenda points to win).`);
      checkAgendaVictory(state); // rules 1.17.2: checked at the next checkpoint
    },
  },
  modifiers: { pointsToWin: (_state, self) => -counters(self, 'power') },
  liveValue: (_state, self) => `Needs ${Math.max(1, 7 - counters(self, 'power'))} agenda points to win`,
};

// Ampère: Cybernetics For Anyone (Corp): Your deck cannot include more than 1 copy of any card.
// Your deck may include up to 2 different agenda cards from each Corp faction.
// Deck-building only: validateDeck (core/deckValidation.ts) reads its text.
const ampere: CardScript = {};

export const parhelionCorpIdentitiesScripts: Record<string, CardScript> = {
  '33095': thuleSubsea,
  '33104': issuaqAdaptics,
  '33128': ampere,
};
