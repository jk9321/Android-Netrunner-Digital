import { CardInstance } from '../../../types/card';
import { addLog } from '../../../engine/log';
import { dealDamage } from '../../../engine/damage';
import { checkAgendaVictory, removeCard } from '../../../engine/helpers';
import { scoreAfterCost } from '../../../engine/actions/corp';
import { agendaPoints, derez, drawForEffect, loseCredits, noteRevealed, trashInstalledCard, turnFlag, TurnFlag } from '../../../engine/cardEffects';
import { CardScript, EffectContext } from '../../types';
import { cards, cardsQuestion, prompts } from '../../steps';
import { ids, installedCorpCards, isSelf, title, type } from '../../liberation/corp/helpers';

const onScore = (fn: (ctx: EffectContext) => void) => (ctx: EffectContext, e: { card: CardInstance }) => isSelf(ctx, e.card) && fn(ctx);

// Élivágar Bifurcation (Security): When you score this agenda, you may derez 1 installed card.
const elivagarFlow = prompts({
  derez: cards(({ state }, a) => {
    const target = installedCorpCards(state).find(c => c.instanceId === a.ids[0] && c.isRezzed);
    if (!target) return;
    derez(state, target);
    addLog(state, 'corp', `Élivágar Bifurcation: Corp derezzed ${title(target)}.`);
  }),
});

const elivagarBifurcation: CardScript = {
  triggers: {
    agenda_scored: onScore(ctx => {
      const rezzed = installedCorpCards(ctx.state).filter(c => c.isRezzed);
      if (rezzed.length > 0) elivagarFlow.cards(ctx, 'derez', cardsQuestion('corp', 'Élivágar Bifurcation: you may derez 1 installed card.', ids(rezzed), 0, 1));
    }),
  },
  ...elivagarFlow.script,
};

// Midnight-3 Arcology (Expansion): When you score this agenda, draw 3 cards. Skip your discard step
// this turn.
const midnight3Arcology: CardScript = {
  triggers: {
    agenda_scored: onScore(({ state }) => {
      drawForEffect(state, 'corp', 3, 'Midnight-3 Arcology');
      state.turnFlags[TurnFlag.skipDiscard] = 1;
      addLog(state, 'corp', 'Midnight-3 Arcology: the Corp skips their discard step this turn.');
    }),
  },
};

// Blood in the Water (Research): X is equal to the number of cards in the Runner's grip.
const bloodInTheWater: CardScript = {
  liveValue: state => `Advancement requirement ${state.runner.grip.length}`,
  advancementRequirement: state => state.runner.grip.length,
};

// Regenesis (Research): When you score this agenda, if no Corp cards have been added to Archives
// this turn, you may reveal 1 facedown agenda in Archives and add it to your score area.
const facedownAgendas = (state: Parameters<typeof turnFlag>[0]) => state.corp.archives.faceDown.filter(c => type(c) === 'agenda');

const regenesisFlow = prompts({
  add: cards(({ state }, a) => {
    const agenda = facedownAgendas(state).find(c => c.instanceId === a.ids[0]);
    if (!agenda) return;
    removeCard(state.corp.archives.faceDown, agenda);
    agenda.isRezzed = true;
    state.corp.scoreArea.push(agenda);
    state.corp.score += agendaPoints(agenda);
    addLog(state, 'corp', `Regenesis: Corp revealed ${title(agenda)} in Archives and added it to their score area. Total: ${state.corp.score}`);
    noteRevealed(state, 'corp', [agenda]);
    checkAgendaVictory(state);
  }),
});

const regenesis: CardScript = {
  liveValue: state => (turnFlag(state, TurnFlag.corpCardsArchived) > 0 ? 'Corp cards were added to Archives this turn' : 'No Corp cards added to Archives this turn'),
  triggers: {
    agenda_scored: onScore(ctx => {
      if (turnFlag(ctx.state, TurnFlag.corpCardsArchived) > 0) return;
      const agendas = facedownAgendas(ctx.state);
      if (agendas.length > 0) regenesisFlow.cards(ctx, 'add', cardsQuestion('corp', 'Regenesis: you may reveal 1 facedown agenda in Archives and add it to your score area.', ids(agendas), 0, 1));
    }),
  },
  ...regenesisFlow.script,
};

// Artificial Cryptocrash (Initiative): When you score this agenda, the Runner loses 7[credit].
const artificialCryptocrash: CardScript = {
  triggers: {
    agenda_scored: onScore(({ state }) => {
      const lost = loseCredits(state, 'runner', 7);
      addLog(state, 'corp', `Artificial Cryptocrash: the Runner lost ${lost} [credit].`);
    }),
  },
};

// Azef Protocol (Security): As an additional cost to score this agenda, trash 1 of your other
// installed cards. When you score this agenda, do 2 meat damage.
const azefOthers = (ctx: EffectContext) => installedCorpCards(ctx.state).filter(c => !isSelf(ctx, c));

const azefFlow = prompts({
  cost: cards((ctx, a) => {
    const target = azefOthers(ctx).find(c => c.instanceId === a.ids[0]);
    if (!target) return;
    const name = target.isRezzed ? title(target) : 'an installed card';
    trashInstalledCard(ctx.state, target);
    addLog(ctx.state, 'corp', `Corp trashed ${name} to score Azef Protocol.`);
    scoreAfterCost(ctx.state, ctx.card.instanceId);
  }),
});

const azefProtocol: CardScript = {
  scoreCostBlocker: (state, self) =>
    installedCorpCards(state).some(c => c.instanceId !== self.instanceId) ? null : 'Trash 1 of your other installed cards to score Azef Protocol (additional cost)',
  payOwnScoreCost: ctx => azefFlow.cards(ctx, 'cost', cardsQuestion('corp', 'Azef Protocol: trash 1 of your other installed cards to score it.', ids(azefOthers(ctx)), 1, 1)),
  triggers: {
    agenda_scored: onScore(({ state }) => void dealDamage(state, 'meat', 2)),
  },
  ...azefFlow.script,
};

export const midnightSunCorpAgendasScripts: Record<string, CardScript> = {
  '33031': elivagarBifurcation,
  '33032': midnight3Arcology,
  '33039': bloodInTheWater,
  '33040': regenesis,
  '33049': artificialCryptocrash,
  '33058': azefProtocol,
};
