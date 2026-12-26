import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { cardDef } from '../../../cards';
import { addLog } from '../../../engine/log';
import { removeCard } from '../../../engine/helpers';
import { shuffleRD } from '../../../engine/rdKnowledge';
import { dealDamage, giveTags } from '../../../engine/damage';
import { corpTrashFromHQ, drawForEffect, removeTags } from '../../../engine/cardEffects';
import { CardScript, EffectContext } from '../../types';
import { advanceableInstalled, gainCredits } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, prompts } from '../../steps';
import { archivesCards, ids, takeFromCorpZone, yesNo } from '../../liberation/corp/helpers';
import { pushRemovedFromGame } from '../../../engine/signals';

/** "Remove this operation from the game": it was put in Archives as it was played (engine/actions/play.ts). */
function removeOperationFromGame(state: GameState, card: CardInstance): void {
  if (!removeCard(state.corp.archives.faceUp, card)) return;
  pushRemovedFromGame(state, 'discard', card);
  addLog(state, 'corp', `${cardDef(card).title} was removed from the game.`);
}

const tagged = (state: GameState) => (state.runner.tags > 0 ? null : 'Play only if the Runner is tagged');

// Distributed Tracing (Double - Gray Ops): As an additional cost to play this operation, spend
// [click]. Play only if the Runner stole an agenda during their last turn. Give the Runner 1 tag.
const distributedTracing: CardScript = {
  extraClicks: 1,
  canPlay: ({ state }) => (state.runnerLastTurnStole ? null : 'Play only if the Runner stole an agenda during their last turn'),
  onPlay: ({ state }) => giveTags(state, 1),
};

// Hypoxia (Black Ops): Play only if the Runner is tagged. Do 1 core damage. The Runner gets -1
// allotted [click] for their next turn. Remove this operation from the game.
const hypoxia: CardScript = {
  canPlay: ({ state }) => tagged(state),
  onPlay: ({ state, card }) => {
    dealDamage(state, 'core', 1);
    state.runner.bonusClicksNextTurn = (state.runner.bonusClicksNextTurn ?? 0) - 1;
    addLog(state, 'corp', 'The Runner gets -1 allotted [click] for their next turn (Hypoxia).');
    removeOperationFromGame(state, card);
  },
};

// Simulation Reset: Trash up to 5 cards from HQ. Shuffle that many cards from Archives into R&D.
// Draw that many cards. Remove this operation from the game.
const resetCandidates = (ctx: EffectContext) => archivesCards(ctx.state).filter(c => c.instanceId !== ctx.card.instanceId);

const simulationFlow = prompts({
  trash: cards((ctx, a) => {
    const x = a.ids.length;
    if (x > 0) corpTrashFromHQ(ctx.state, a.ids);
    addLog(ctx.state, 'corp', `Corp trashed ${x} card(s) from HQ (Simulation Reset).`);
    const pool = resetCandidates(ctx);
    const n = Math.min(x, pool.length);
    if (n === 0) return finishReset(ctx, x);
    simulationFlow.cards(ctx, 'shuffle', cardsQuestion('corp', `Simulation Reset: shuffle ${n} card(s) from Archives into R&D.`, ids(pool), n, n, { to: 'rd', from: 'archives' }), { x });
  }),
  shuffle: cards<{ x: number }>((ctx, a, data) => {
    const { state } = ctx;
    const moving = resetCandidates(ctx).filter(c => a.ids.includes(c.instanceId));
    for (const card of moving) {
      takeFromCorpZone(state, card);
      state.corp.rd.push(card);
    }
    shuffleRD(state);
    addLog(state, 'corp', `Corp shuffled ${moving.length} card(s) from Archives into R&D (Simulation Reset).`);
    finishReset(ctx, data.x);
  }),
});

function finishReset(ctx: EffectContext, x: number): void {
  if (x > 0) drawForEffect(ctx.state, 'corp', x, 'Simulation Reset');
  removeOperationFromGame(ctx.state, ctx.card);
}

const simulationReset: CardScript = {
  onPlay: ctx => {
    const hq = ctx.state.corp.hq;
    if (hq.length === 0) return finishReset(ctx, 0);
    simulationFlow.cards(ctx, 'trash', cardsQuestion('corp', 'Simulation Reset: trash up to 5 cards from HQ.', ids(hq), 0, Math.min(5, hq.length)));
  },
  ...simulationFlow.script,
};

// Nonequivalent Exchange (Transaction): Gain 5[credit]. You may have each player gain 2[credit].
const exchangeFlow = prompts({
  both: choice(({ state, card }, a) => {
    if (a.optionId !== 'yes') return;
    gainCredits(state, 'corp', 2, card);
    gainCredits(state, 'runner', 2);
    addLog(state, 'corp', 'Each player gained 2 [credit] (Nonequivalent Exchange).');
  }),
});

const nonequivalentExchange: CardScript = {
  onPlay: ctx => {
    gainCredits(ctx.state, 'corp', 5, ctx.card);
    addLog(ctx.state, 'corp', 'Corp gained 5 [credit] (Nonequivalent Exchange).');
    exchangeFlow.choice(ctx, 'both', choiceQuestion('corp', 'Nonequivalent Exchange: have each player gain 2 [credit]?', yesNo('Each player gains 2 [credit]')));
  },
  ...exchangeFlow.script,
};

// Shipment from Vladisibirsk (Gray Ops): Play only if the Runner has at least 2 tags. Place a
// total of 4 advancement counters on installed cards you can advance.
const shipmentFlow = prompts({
  place: cards<{ left: number }>((ctx, a, data) => {
    const card = advanceableInstalled(ctx.state).find(c => c.instanceId === a.ids[0]);
    if (!card) return;
    card.advancementCounters += 1; // placed, not advanced (rules 1.18.2)
    addLog(ctx.state, 'corp', `Corp placed 1 advancement counter on ${card.isRezzed || card.faceUp ? cardDef(card).title : 'a card'} (Shipment from Vladisibirsk).`);
    if (data.left > 1) askShipment(ctx, data.left - 1);
  }),
});

function askShipment(ctx: EffectContext, left: number): void {
  const targets = advanceableInstalled(ctx.state);
  if (targets.length === 0) return;
  shipmentFlow.cards(ctx, 'place', cardsQuestion('corp', `Shipment from Vladisibirsk: place 1 advancement counter (${left} left to place).`, ids(targets), 1, 1), { left });
}

const shipmentFromVladisibirsk: CardScript = {
  canPlay: ({ state }) => (state.runner.tags >= 2 ? null : 'Play only if the Runner has at least 2 tags'),
  onPlay: ctx => askShipment(ctx, 4),
  ...shipmentFlow.script,
};

// End of the Line (Black Ops): As an additional cost to play this operation, remove 1 tag. Do 4
// meat damage.
const endOfTheLine: CardScript = {
  canPlay: ({ state }) => (state.runner.tags > 0 ? null : 'Needs 1 tag to remove (additional cost)'),
  onPlay: ({ state }) => {
    removeTags(state, 1);
    addLog(state, 'corp', 'Corp removed 1 tag (End of the Line).');
    dealDamage(state, 'meat', 4);
  },
};

export const parhelionCorpOperationsScripts: Record<string, CardScript> = {
  '33100': distributedTracing,
  '33101': hypoxia,
  '33110': simulationReset,
  '33118': nonequivalentExchange,
  '33119': shipmentFromVladisibirsk,
  '33125': endOfTheLine,
};
