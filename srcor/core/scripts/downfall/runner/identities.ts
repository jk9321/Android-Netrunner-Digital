import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { drawForEffect, turnFlag } from '../../../engine/cardEffects';
import { CardScript } from '../../types';
import { choice, choiceQuestion, prompts } from '../../steps';
import { hasKeyword, type, yesNo } from '../../liberation/runner/helpers';

// Az McCaffrey: Mechanical Prodigy (Cyborg): The first job resource, connection resource, or piece
// of hardware you install each turn costs 1[credit] less to install.
const AZ_INSTALLED = 'az-mccaffrey-installed';
const azQualifies = (card: CardInstance) => type(card) === 'hardware' || (type(card) === 'resource' && (hasKeyword(card, 'job') || hasKeyword(card, 'connection')));

const azMcCaffreyMechanicalProdigy: CardScript = {
  liveValue: state => (turnFlag(state, AZ_INSTALLED) ? 'Discount used this turn' : 'Next job, connection or hardware costs 1 [credit] less'),
  turnLimitSpent: state => turnFlag(state, AZ_INSTALLED) > 0,
  modifiers: {
    runnerInstallCost: (state: GameState, _self, installing) => (azQualifies(installing) && !turnFlag(state, AZ_INSTALLED) ? -1 : 0),
  },
  triggers: {
    installed: ({ state }, e) => {
      if (azQualifies(e.card) && type(e.card) !== 'identity') state.turnFlags[AZ_INSTALLED] = 1;
    },
  },
};

// Lat: Ethical Freelancer (Natural): When your discard phase ends, if you have the same number of
// cards in your grip as the Corp has in HQ, you may draw 1 card.
const latFlow = prompts({
  draw: choice(({ state }, a) => {
    if (a.optionId === 'yes') drawForEffect(state, 'runner', 1, 'Lat');
  }),
});
const latEthicalFreelancer: CardScript = {
  triggers: {
    discard_phase_ends: (ctx, e) => {
      if (e.side !== 'runner' || ctx.state.runner.grip.length !== ctx.state.corp.hq.length) return;
      latFlow.choice(ctx, 'draw', choiceQuestion('runner', 'Lat: your grip and HQ have the same number of cards. Draw 1 card?', yesNo('Draw 1 card')));
    },
  },
  ...latFlow.script,
};

export const downfallRunnerIdentitiesScripts: Record<string, CardScript> = {
  '26010': azMcCaffreyMechanicalProdigy,
  '26019': latEthicalFreelancer,
};
