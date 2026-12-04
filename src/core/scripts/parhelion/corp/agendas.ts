import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { cardDef } from '../../../cards';
import { addLog } from '../../../engine/log';
import { installedRunnerCards, trashInstalledRunnerCard } from '../../../engine/damage';
import { advancementRequirement, drawForEffect, trashInstalledCard } from '../../../engine/cardEffects';
import { CardScript, EffectContext } from '../../types';
import { installCorpChoice } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, InstallData, prompts } from '../../steps';
import { ids, installable, installedCorpCards, isSelf, title, yesNo } from '../../liberation/corp/helpers';

/** "When you score this agenda": the handler runs only for this agenda. */
const onScore = (fn: (ctx: EffectContext) => void) => (ctx: EffectContext, e: { card: CardInstance }) => {
  if (isSelf(ctx, e.card)) fn(ctx);
};

/** "This agenda gets -1 advancement requirement for each X" (rules 9.1.8e: active even while it is inactive). */
function lowersRequirement(by: (state: GameState) => number): Pick<CardScript, 'advancementRequirement' | 'liveValue'> {
  return {
    advancementRequirement: state => -by(state),
    liveValue: (state, self) => `Advancement requirement now ${advancementRequirement(state, self)}`,
  };
}

// Ontological Dependence (Research): This agenda gets -1 advancement requirement for each core
// damage the Runner has taken this game.
const ontologicalDependence: CardScript = lowersRequirement(state => state.runner.coreDamage);

// Hybrid Release (Expansion): When you score this agenda, you may install 1 facedown card from
// Archives.
const hybridFlow = prompts({
  pick: cards((ctx, a) => {
    if (a.ids[0]) hybridFlow.corpInstall(ctx, a.ids[0], 'server');
  }),
  server: choice<InstallData>((ctx, a, _d, source) => void installCorpChoice(ctx.state, source, a.raw)),
});

const hybridRelease: CardScript = {
  triggers: {
    agenda_scored: onScore(ctx => {
      const targets = installable(ctx.state, ctx.state.corp.archives.faceDown);
      // Facedown Archives cards are hidden from the Runner (rules 4.4.6b): asked even when none fits (4.2.2, askEvenIfNone)
      hybridFlow.evenIfNone(
        ctx,
        'corp',
        targets.length > 0,
        () => hybridFlow.cards(ctx, 'pick', cardsQuestion('corp', 'Hybrid Release: you may install 1 facedown card from Archives.', ids(targets), 0, 1)),
        'Hybrid Release: no facedown card in Archives can be installed.',
      );
    }),
  },
  ...hybridFlow.script,
};

// Freedom of Information (Research): This agenda gets -1 advancement requirement for each tag the
// Runner has.
const freedomOfInformation: CardScript = lowersRequirement(state => state.runner.tags);

// Post-Truth Dividend (Initiative): When you score this agenda, you may draw 1 card.
const postTruthFlow = prompts({
  draw: choice(({ state }, a) => {
    if (a.optionId === 'yes') drawForEffect(state, 'corp', 1, 'Post-Truth Dividend');
  }),
});

const postTruthDividend: CardScript = {
  triggers: {
    agenda_scored: onScore(ctx => {
      if (ctx.state.corp.rd.length > 0) postTruthFlow.choice(ctx, 'draw', choiceQuestion('corp', 'Post-Truth Dividend: draw 1 card?', yesNo('Draw 1 card')));
    }),
  },
  ...postTruthFlow.script,
};

// Regulatory Capture (Research): For each bad publicity you have up to 4, this agenda gets −1
// advancement requirement.
const regulatoryCapture: CardScript = lowersRequirement(state => Math.min(4, state.corp.badPublicity));

// Kimberlite Field (Expansion): When you score this agenda, you may trash 1 of your rezzed cards. If
// you do, trash 1 installed Runner card with a printed install cost equal to or less than the
// printed rez cost of the Corp card you trashed.
const printedCost = (card: CardInstance) => cardDef(card).cost ?? 0;
const rezzedCorpCards = (state: GameState) => installedCorpCards(state).filter(c => c.isRezzed);

const kimberliteFlow = prompts({
  mine: cards((ctx, a) => {
    const card = rezzedCorpCards(ctx.state).find(c => c.instanceId === a.ids[0]);
    if (!card) return;
    const limit = printedCost(card);
    trashInstalledCard(ctx.state, card);
    addLog(ctx.state, 'corp', `Corp trashed ${title(card)} (Kimberlite Field).`);
    const targets = installedRunnerCards(ctx.state).filter(c => printedCost(c) <= limit);
    if (targets.length > 0) {
      kimberliteFlow.cards(ctx, 'runner', cardsQuestion('corp', `Kimberlite Field: trash 1 installed Runner card with a printed install cost of ${limit} or less.`, ids(targets), 1, 1));
    }
  }),
  runner: cards(({ state }, a) => {
    const card = installedRunnerCards(state).find(c => c.instanceId === a.ids[0]);
    if (!card) return;
    trashInstalledRunnerCard(state, card);
    addLog(state, 'corp', `Corp trashed ${title(card)} (Kimberlite Field).`);
  }),
});

const kimberliteField: CardScript = {
  triggers: {
    agenda_scored: onScore(ctx => {
      const mine = rezzedCorpCards(ctx.state);
      if (mine.length > 0) kimberliteFlow.cards(ctx, 'mine', cardsQuestion('corp', 'Kimberlite Field: you may trash 1 of your rezzed cards.', ids(mine), 0, 1));
    }),
  },
  ...kimberliteFlow.script,
};

export const parhelionCorpAgendasScripts: Record<string, CardScript> = {
  '33096': ontologicalDependence,
  '33105': hybridRelease,
  '33112': freedomOfInformation,
  '33113': postTruthDividend,
  '33120': regulatoryCapture,
  '33121': kimberliteField,
};
