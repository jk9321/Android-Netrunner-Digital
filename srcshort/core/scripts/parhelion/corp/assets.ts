import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { addLog } from '../../../engine/log';
import { beforeCorpCardUninstalled, locateCorpCard, noteTrashedFromHand, removeCard, revealInHand } from '../../../engine/helpers';
import { shuffleRD } from '../../../engine/rdKnowledge';
import { dealDamage } from '../../../engine/damage';
import { firstThisTurn } from '../../../engine/triggers';
import { addCounters, counters, noteRevealed, takeBadPublicity, trashInstalledCard } from '../../../engine/cardEffects';
import { CardScript, EffectContext } from '../../types';
import { takeFromRD } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, prompts } from '../../steps';
import { ids, isSelf, title, type, yesNo } from '../../liberation/corp/helpers';
import { pushRemovedFromGame, signalReveal } from '../../../engine/signals';

const isInstalled = (state: GameState, card: CardInstance) => Object.values(state.corp.servers).some(s => s.root.includes(card));

/** "When your turn begins, you may trash this asset to ...": the Corp's question, if this asset is still installed. */
const corpTurnBegins = (ask: (ctx: EffectContext) => void) => (ctx: EffectContext, e: { side: string }) => {
  if (e.side === 'corp' && isInstalled(ctx.state, ctx.card)) ask(ctx);
};

/** The Corp trashes this asset itself (Reaper Function, Gaslight). */
function trashSelf(ctx: EffectContext): void {
  trashInstalledCard(ctx.state, ctx.card);
  addLog(ctx.state, 'corp', `Corp trashed ${title(ctx.card)}.`);
}

// Nightmare Archive (Ambush): While the Runner is accessing this asset in R&D, they must reveal it.
// When the Runner accesses this asset, they may add it to their score area as an agenda worth -1
// agenda point. If they do not, do 1 core damage and remove this asset from the game.
const nightmareFlow = prompts({
  access: choice(({ state, card }, a) => {
    const found = locateCorpCard(state, card.instanceId);
    if (!found) return;
    const installed = isInstalled(state, card);
    if (installed) beforeCorpCardUninstalled(state, card);
    removeCard(found.zone, card);
    card.isRezzed = false;
    card.tokens = {};
    card.advancementCounters = 0;
    delete card.faceUp;
    if (a.optionId === 'score') {
      card.asAgendaPoints = -1;
      state.runner.scoreArea.push(card);
      state.runner.score -= 1;
      addLog(state, 'runner', `Nightmare Archive was added to the Runner's score area as an agenda worth -1 point. Total: ${state.runner.score}`);
      return;
    }
    pushRemovedFromGame(state, 'access', card);
    addLog(state, 'corp', 'Nightmare Archive was removed from the game.');
    dealDamage(state, 'core', 1);
  }),
});

const nightmareArchive: CardScript = {
  revealedOnRdAccess: true,
  onAccessed: ctx =>
    nightmareFlow.choice(ctx, 'access', choiceQuestion('runner', 'Nightmare Archive: add it to your score area as an agenda worth -1 point, or take 1 core damage?', [
      { id: 'score', label: 'Add it to my score area (-1 point)' },
      { id: 'damage', label: 'Take 1 core damage' },
    ])),
  ...nightmareFlow.script,
};

// Dr. Vientiane Keeling (Academic): When you rez this asset and when your turn begins, place 1 power
// counter on this asset. The Runner gets -1 maximum hand size for each hosted power counter.
const keelingCounter = ({ state, card }: EffectContext) => {
  addCounters(card, 'power', 1);
  addLog(state, 'corp', `Dr. Vientiane Keeling: 1 power counter (the Runner gets -${counters(card, 'power')} maximum hand size).`);
};

const drVientianeKeeling: CardScript = {
  triggers: {
    rezzed: (ctx, e) => {
      if (isSelf(ctx, e.card)) keelingCounter(ctx);
    },
    turn_begins: (ctx, e) => {
      if (e.side === 'corp') keelingCounter(ctx);
    },
  },
  modifiers: { runnerHandSize: (_state, self) => -counters(self, 'power') },
  liveValue: (_state, self) => `Runner maximum hand size -${counters(self, 'power')}`,
};

// Reaper Function (Hostile): When your turn begins, you may trash this asset to do 2 net damage.
const reaperFlow = prompts({
  use: choice((ctx, a) => {
    if (a.optionId !== 'yes' || !isInstalled(ctx.state, ctx.card)) return;
    trashSelf(ctx);
    dealDamage(ctx.state, 'net', 2);
  }),
});

const reaperFunction: CardScript = {
  triggers: {
    turn_begins: corpTurnBegins(ctx => reaperFlow.choice(ctx, 'use', choiceQuestion('corp', 'Reaper Function: trash it to do 2 net damage?', yesNo('Trash it: 2 net damage')))),
  },
  ...reaperFlow.script,
};

// Gaslight: When your turn begins, you may trash this asset. If you do, search R&D for an operation
// and reveal it. (Shuffle R&D after searching it.) Add that operation to HQ.
const gaslightFlow = prompts({
  use: choice((ctx, a) => {
    if (a.optionId !== 'yes' || !isInstalled(ctx.state, ctx.card)) return;
    trashSelf(ctx);
    const operations = ctx.state.corp.rd.filter(c => type(c) === 'operation');
    // A search may fail to find even when a match exists (rules 8.7.2e)
    gaslightFlow.cards(ctx, 'search', cardsQuestion('corp', 'Gaslight: search R&D for an operation.', ids(operations), 0, 1));
  }),
  search: cards(({ state }, a) => {
    const card = a.ids.length ? takeFromRD(state, a.ids[0]) : undefined;
    if (!card) {
      shuffleRD(state);
      addLog(state, 'corp', 'Corp searched R&D and found nothing (Gaslight).');
      return;
    }
    state.corp.hq.push(card);
    revealInHand(state, 'corp', [card]);
  }),
});

const gaslight: CardScript = {
  triggers: {
    turn_begins: corpTurnBegins(ctx => gaslightFlow.choice(ctx, 'use', choiceQuestion('corp', 'Gaslight: trash it to search R&D for an operation?', yesNo('Trash it and search')))),
  },
  ...gaslightFlow.script,
};

// Vera Ivanovna Shuyskaya (Executive): Whenever an agenda is scored or stolen, you may reveal the
// grip. Trash 1 card revealed this way.
const veraFlow = prompts({
  reveal: choice((ctx, a) => {
    const { state } = ctx;
    if (a.optionId !== 'yes' || state.runner.grip.length === 0) return;
    revealInHand(state, 'runner', [...state.runner.grip]);
    signalReveal(state, 'runner', state.runner.grip);
    addLog(state, 'corp', `Corp revealed the grip (Vera Ivanovna Shuyskaya).`);
    noteRevealed(state, 'corp', state.runner.grip);
    veraFlow.cards(ctx, 'trash', cardsQuestion('corp', 'Vera Ivanovna Shuyskaya: trash 1 card revealed this way.', ids(state.runner.grip), 1, 1));
  }),
  trash: cards(({ state }, a) => {
    const card = state.runner.grip.find(c => c.instanceId === a.ids[0]);
    if (!card) return;
    removeCard(state.runner.grip, card);
    state.runner.heap.push(card);
    addLog(state, 'corp', `Corp trashed ${title(card)} from the grip (Vera Ivanovna Shuyskaya).`);
    noteTrashedFromHand(state, [card]);
  }),
});

const veraAsk = (ctx: EffectContext) => {
  if (ctx.state.runner.grip.length > 0) veraFlow.choice(ctx, 'reveal', choiceQuestion('corp', 'Vera Ivanovna Shuyskaya: reveal the grip and trash 1 card from it?', yesNo('Reveal the grip')));
};

const veraIvanovnaShuyskaya: CardScript = {
  triggers: { agenda_scored: veraAsk, agenda_stolen: veraAsk },
  ...veraFlow.script,
};

// Hostile Architecture (Hostile): The first time each turn the Runner trashes any of your installed
// cards (including this asset), do 2 meat damage.
const hostileArchitecture: CardScript = {
  firstEachTurn: { runner_trashed_corp_card: (_state, e) => e.wasInstalled },
  triggers: {
    runner_trashed_corp_card: (ctx, e) => {
      if (!e.wasInstalled || !firstThisTurn(ctx.state, ctx.card)) return;
      // Trashed itself, it still reacts (rules 9.1.8g), but only if it was rezzed: an unrezzed card has no active abilities
      if (isSelf(ctx, e.card) && !e.wasRezzed) return;
      dealDamage(ctx.state, 'meat', 2);
    },
  },
};

// Superdeep Borehole (Industrial - Liability): When you rez this asset, load 6 bad publicity counters
// onto it. When it is empty, you win the game. When your turn begins, take 1 bad publicity from this asset.
const BP = 'bad-publicity';
const hostedBp = (card: CardInstance) => card.tokens[BP] ?? 0;

const superdeepBorehole: CardScript = {
  triggers: {
    rezzed: ({ state, card }, e) => {
      if (e.card.instanceId !== card.instanceId) return;
      card.tokens[BP] = 6;
      addLog(state, 'corp', 'Superdeep Borehole: 6 bad publicity counters loaded.');
    },
    turn_begins: ({ state, card }, e) => {
      if (e.side !== 'corp' || hostedBp(card) <= 0) return;
      card.tokens[BP] = hostedBp(card) - 1;
      takeBadPublicity(state, 1);
      if (hostedBp(card) > 0 || state.winner) return;
      state.winner = 'corp';
      state.winReason = 'Superdeep Borehole is empty: the Corp wins!';
      addLog(state, 'system', 'Victory: Superdeep Borehole is empty, so the Corp wins the game!');
    },
  },
  liveValue: (_state, self) => `${hostedBp(self)} bad publicity counters left`,
};

export const parhelionCorpAssetsScripts: Record<string, CardScript> = {
  '33097': nightmareArchive,
  '33106': drVientianeKeeling,
  '33107': reaperFunction,
  '33114': gaslight,
  '33115': veraIvanovnaShuyskaya,
  '33122': hostileArchitecture,
  '33123': superdeepBorehole,
};
