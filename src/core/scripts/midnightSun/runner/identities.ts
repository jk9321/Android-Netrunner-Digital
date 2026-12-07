import { GameState } from '../../../types/state';
import { addLog } from '../../../engine/log';
import { firstThisTurn } from '../../../engine/triggers';
import { charge, chargeableCards, currentMark, drawForEffect, identifyMark } from '../../../engine/cardEffects';
import { CardScript } from '../../types';
import { resolveSabotage, sabotageQuestion, SabotageData } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, prompts } from '../../steps';
import { ids, yesNo } from '../../liberation/runner/helpers';

// Esâ Afontov: Eco-Insurrectionist (Cyborg): The first time each turn you suffer core damage, you
// may draw 1 card and sabotage 2. (The Corp trashes 2 cards of their choice from HQ and/or the top
// of R&D.)
const esaFlow = prompts({
  use: choice((ctx, a) => {
    if (a.optionId !== 'yes') return;
    drawForEffect(ctx.state, 'runner', 1, 'Esâ Afontov');
    esaFlow.askIf(ctx, 'sabotage', sabotageQuestion(ctx.state, 2), { x: 2 });
  }),
  sabotage: cards<SabotageData>(({ state }, a, data) => resolveSabotage(state, Number(data.x ?? 2), a.ids)),
});

const esaAfontovEcoInsurrectionist: CardScript = {
  firstEachTurn: { damage_dealt: (_state, e) => e.damage === 'core' && e.amount > 0 },
  triggers: {
    damage_dealt: (ctx, e) => {
      if (e.damage !== 'core' || e.amount <= 0 || !firstThisTurn(ctx.state, ctx.card)) return;
      esaFlow.choice(ctx, 'use', choiceQuestion('runner', 'Esâ Afontov: draw 1 card and sabotage 2?', yesNo('Draw 1 and sabotage 2')));
    },
  },
  ...esaFlow.script,
};

// Nyusha "Sable" Sintashta: Symphonic Prodigy (G-mod): When your turn begins, identify your mark.
// (If you don’t have a mark, a random central server becomes your mark for this turn.) The first
// time each turn you make a successful run on your mark, gain [click].
const nyushaSableSintashtaSymphonicProdigy: CardScript = {
  firstEachTurn: { successful_run: (state, e) => e.server === currentMark(state) },
  triggers: {
    turn_begins: ({ state }, e) => {
      if (e.side === 'runner') identifyMark(state, 'Nyusha "Sable" Sintashta');
    },
    successful_run: ({ state, card }, e) => {
      if (e.server !== currentMark(state) || !firstThisTurn(state, card)) return;
      state.runner.clicks += 1;
      addLog(state, 'runner', 'Runner gained [click] (Nyusha "Sable" Sintashta).');
    },
  },
  liveValue: state => `Mark: ${currentMark(state) ?? 'none'}`,
};

// Captain Padma Isbister: Intrepid Explorer (Cyborg): The first time each turn a run on R&D begins,
// you may charge 1 of your installed cards. (Add 1 power counter to a card that already has one.)
const chargeTargets = (state: GameState) => chargeableCards(state);

const padmaFlow = prompts({
  charge: cards(({ state }, a) => {
    const card = chargeTargets(state).find(c => c.instanceId === a.ids[0]);
    if (card) charge(state, card, 'Captain Padma Isbister');
  }),
});

const captainPadmaIsbisterIntrepidExplorer: CardScript = {
  firstEachTurn: { run_begins: (_state, e) => e.server === 'rd' },
  triggers: {
    run_begins: (ctx, e) => {
      if (e.server !== 'rd' || !firstThisTurn(ctx.state, ctx.card)) return;
      const targets = chargeTargets(ctx.state);
      if (targets.length > 0) padmaFlow.cards(ctx, 'charge', cardsQuestion('runner', 'Captain Padma Isbister: you may charge 1 of your installed cards.', ids(targets), 0, 1));
    },
  },
  ...padmaFlow.script,
};

export const midnightSunRunnerIdentitiesScripts: Record<string, CardScript> = {
  '33001': esaAfontovEcoInsurrectionist,
  '33011': nyushaSableSintashtaSymphonicProdigy,
  '33021': captainPadmaIsbisterIntrepidExplorer,
};
