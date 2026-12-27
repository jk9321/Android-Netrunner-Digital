import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { cardDef } from '../../../cards';
import { nextInt } from '../../../rng';
import { addLog } from '../../../engine/log';
import { noteTrashedFromHand, removeCard } from '../../../engine/helpers';
import { shuffleRunnerStack } from '../../../engine/signals';
import { installedRunnerCards, trashInstalledRunnerCard } from '../../../engine/damage';
import { isIcebreaker } from '../../../engine/ice';
import { turnStrengthKey } from '../../../engine/flags';
import { addCounters, counters, drawForEffect, loadCredits, takeHostedCredits } from '../../../engine/cardEffects';
import { firstThisTurn } from '../../../engine/triggers';
import { CardScript, EffectContext } from '../../types';
import { gainCredits, installableRunnerCards, installRunnerHostChoice, linkValue } from '../../effects';
import { cards, cardsQuestion, choice, prompts, RunnerHostData } from '../../steps';
import { hasKeyword, ids, isInstalled, title, type } from '../../liberation/runner/helpers';
import { companionUpkeep, onSteal, placeCredit, runnerTurnBegins } from '../../downfall/runner/resources';

const onInstall = (fn: (ctx: EffectContext) => void) => (ctx: EffectContext, e: { card: { instanceId: string } }) => {
  if (e.card.instanceId === ctx.card.instanceId) fn(ctx);
};
const ownKey = (name: string, card: CardInstance) => `${name}:${card.instanceId}`;

// Mystic Maemi (Companion - Virtual): When your turn begins and whenever you steal an agenda, place
// 1[credit] on this resource. You can spend hosted credits to play events. When your turn ends, if
// there are 3 or more hosted credits, you must trash 1 card from your grip at random or trash this
// resource.
const maemiUpkeep = companionUpkeep('Mystic Maemi', {
  id: 'grip',
  label: 'Trash 1 card from your grip at random',
  can: s => s.runner.grip.length > 0,
  resolve: ({ state }) => {
    const card = state.runner.grip[nextInt(state.rng, state.runner.grip.length)];
    removeCard(state.runner.grip, card);
    state.runner.heap.push(card);
    addLog(state, 'runner', `Runner trashed ${title(card)} from the grip at random (Mystic Maemi).`);
    noteTrashedFromHand(state, [card]);
  },
});
const mysticMaemi: CardScript = {
  paysFor: (_state, _self, purpose) => purpose.kind === 'play' && type(purpose.card) === 'event',
  triggers: {
    turn_begins: runnerTurnBegins(placeCredit('Mystic Maemi')),
    agenda_stolen: onSteal(placeCredit('Mystic Maemi')),
    discard_phase_ends: maemiUpkeep.trigger,
  },
  ...maemiUpkeep.script,
};

// Paladin Poemu (Companion - Virtual): When your turn begins and whenever you steal an agenda,
// place 1[credit] on this resource. You can spend hosted credits to install non-connection cards.
// When your turn ends, if there are 3 or more hosted credits, trash 1 of your installed cards.
const poemuFlow = prompts({
  upkeep: cards(({ state }, a) => {
    const card = installedRunnerCards(state).find(c => c.instanceId === a.ids[0]);
    if (!card) return;
    trashInstalledRunnerCard(state, card);
    addLog(state, 'runner', `Runner trashed ${title(card)} (Paladin Poemu).`);
  }),
});
const paladinPoemu: CardScript = {
  paysFor: (_state, _self, purpose) => purpose.kind === 'install' && !hasKeyword(purpose.card, 'connection'),
  triggers: {
    turn_begins: runnerTurnBegins(placeCredit('Paladin Poemu')),
    agenda_stolen: onSteal(placeCredit('Paladin Poemu')),
    discard_phase_ends: (ctx, e) => {
      if (e.side !== 'runner' || !isInstalled(ctx.state, ctx.card) || counters(ctx.card, 'credit') < 3) return;
      poemuFlow.cards(ctx, 'upkeep', cardsQuestion('runner', 'Paladin Poemu has 3 or more hosted credits: trash 1 of your installed cards.', ids(installedRunnerCards(ctx.state)), 1, 1));
    },
  },
  ...poemuFlow.script,
};

// Penumbral Toolkit (Stealth - Virtual): If you made a successful run on HQ this turn, this
// resource costs 2[credit] less to install. When you install this resource, load 4[credit] onto it.
// When it is empty, trash it. You can spend hosted credits during runs.
const penumbralToolkit: CardScript = {
  installCostModifier: state => (state.runsThisTurn.some(r => r.server === 'hq' && r.successful) ? -2 : 0),
  trashWhenEmpty: true,
  paysDuringRuns: true,
  triggers: { installed: onInstall(({ state, card }) => loadCredits(state, card, 4)) },
};

// The Back (Job - Location): The first time each turn you use a piece of hardware during a run,
// place 1 power counter on this resource. [click], remove this resource from the game: For each
// hosted power counter, choose up to 2 cards in your heap with [trash] abilities. Shuffle the
// chosen cards into your stack.
const hasTrashAbility = (card: CardInstance) => /\[trash\]:/.test(cardDef(card).text ?? '');
const theBackFlow = prompts({
  pick: cards(({ state }, a) => {
    const chosen = state.runner.heap.filter(c => a.ids.includes(c.instanceId) && hasTrashAbility(c));
    for (const c of chosen) removeCard(state.runner.heap, c);
    state.runner.stack.push(...chosen);
    shuffleRunnerStack(state);
    addLog(state, 'runner', `The Back: Runner shuffled ${chosen.length ? chosen.map(title).join(', ') : 'no cards'} into the stack.`);
  }),
});

const theBack: CardScript = {
  firstEachTurn: { ability_used: (state, e) => !!state.activeRun && type(e.card) === 'hardware' },
  liveValue: (_state, card) => `${counters(card, 'power')} power counters`,
  triggers: {
    ability_used: ({ state, card }, e) => {
      if (!state.activeRun || type(e.card) !== 'hardware' || !firstThisTurn(state, card)) return;
      addCounters(card, 'power', 1);
      addLog(state, 'runner', 'The Back: 1 power counter placed on it.');
    },
  },
  abilities: [
    {
      label: 'Shuffle up to 2 cards with [trash] abilities from your heap into your stack for each hosted power counter',
      clicks: 1,
      removeSelfFromGame: true,
      resolve: ctx => {
        const max = Math.min(2 * counters(ctx.card, 'power'), ctx.state.runner.heap.filter(hasTrashAbility).length);
        if (max === 0) return;
        theBackFlow.cards(ctx, 'pick', cardsQuestion('runner', `The Back: choose up to ${max} cards with [trash] abilities in your heap to shuffle into your stack.`, ids(ctx.state.runner.heap.filter(hasTrashAbility)), 0, max));
      },
    },
  ],
  ...theBackFlow.script,
};

// Cybertrooper Talut (Connection - Virtual): +1[link] Whenever you install a non-AI icebreaker,
// that icebreaker gets +2 strength for the remainder of the turn.
const cybertrooperTalut: CardScript = {
  modifiers: { link: 1 },
  triggers: {
    installed: ({ state }, e) => {
      if (!isIcebreaker(e.card) || hasKeyword(e.card, 'AI')) return;
      const key = turnStrengthKey(e.card.instanceId);
      state.turnFlags[key] = (state.turnFlags[key] ?? 0) + 2;
      addLog(state, 'runner', `${title(e.card)} gets +2 strength for the remainder of the turn (Cybertrooper Talut).`);
    },
  },
};

// Pauleʼs Café (Location - Seedy): [click]: Host 1 program or piece of hardware from your grip
// faceup on this resource. 1[credit]: Install 1 hosted card. The first card you install this way
// during each of your turns costs 1[credit] less to install for each unique (♦) connection resource
// you have installed.
const uniqueConnections = (state: GameState) => state.runner.rig.resources.filter(c => cardDef(c).uniqueness && hasKeyword(c, 'connection')).length;
const pauleDiscount = (state: GameState, card: CardInstance) =>
  state.activePlayer === 'runner' && !state.turnFlags[ownKey('paule', card)] ? uniqueConnections(state) : 0;
const pauleTargets = (state: GameState, card: CardInstance) => installableRunnerCards(state, card.hostedCards ?? [], pauleDiscount(state, card));

const pauleFlow = prompts({
  host: cards(({ state, card }, a) => {
    const hosted = state.runner.grip.find(c => c.instanceId === a.ids[0]);
    if (!hosted) return;
    removeCard(state.runner.grip, hosted);
    card.hostedCards = [...(card.hostedCards ?? []), hosted];
    addLog(state, 'runner', `Runner hosted ${title(hosted)} faceup on Pauleʼs Café.`);
  }),
  install: cards((ctx, a) => {
    const target = pauleTargets(ctx.state, ctx.card).find(c => c.instanceId === a.ids[0]);
    if (!target) return;
    const discount = pauleDiscount(ctx.state, ctx.card);
    if (ctx.state.activePlayer === 'runner') ctx.state.turnFlags[ownKey('paule', ctx.card)] = 1;
    pauleFlow.installRunner(ctx, target.instanceId, 'hostIce', discount, a.trashFirst);
  }),
  hostIce: choice<RunnerHostData>((ctx, a, _d, source) => void installRunnerHostChoice(ctx.state, source, a.raw)),
});

const pauleSCafe: CardScript = {
  turnLimitSpent: (state, card) => Boolean(state.turnFlags[ownKey('paule', card)]),
  liveValue: (state, card) => `${pauleDiscount(state, card)} [credit] off the next install`,
  abilities: [
    {
      label: 'Host 1 program or piece of hardware from your grip faceup on this resource',
      clicks: 1,
      canUse: ({ state }) => (state.runner.grip.some(c => type(c) === 'program' || type(c) === 'hardware') ? null : 'No program or hardware in your grip'),
      resolve: ctx =>
        pauleFlow.cards(ctx, 'host', cardsQuestion('runner', 'Pauleʼs Café: host 1 program or piece of hardware from your grip.', ids(ctx.state.runner.grip.filter(c => type(c) === 'program' || type(c) === 'hardware')), 1, 1)),
    },
    {
      label: 'Install 1 hosted card',
      credits: 1,
      canUse: ({ state, card }) => (pauleTargets(state, card).length > 0 ? null : 'No hosted card you can install'),
      resolve: ctx => pauleFlow.runnerInstall(ctx, 'install', { message: 'Pauleʼs Café: install 1 hosted card.', candidateIds: ids(pauleTargets(ctx.state, ctx.card)), min: 1, max: 1 }),
    },
  ],
  ...pauleFlow.script,
};

// Daily Casts: When you install this resource, load 8[credit] onto it. When it is empty, trash it.
// When your turn begins, take 2[credit] from this resource.
const dailyCasts: CardScript = {
  trashWhenEmpty: true,
  triggers: {
    installed: onInstall(({ state, card }) => loadCredits(state, card, 8)),
    turn_begins: runnerTurnBegins(({ state, card }) => void takeHostedCredits(state, card, 2)),
  },
};

// DreamNet (Virtual): The first time each turn you make a successful run, draw 1 card. If your
// identity is digital or you have at least 2[link], also gain 1[credit].
const dreamNet: CardScript = {
  firstEachTurn: { successful_run: () => true },
  triggers: {
    successful_run: ({ state, card }) => {
      if (!firstThisTurn(state, card)) return;
      drawForEffect(state, 'runner', 1, 'DreamNet');
      if (!hasKeyword(state.runner.identity, 'digital') && linkValue(state) < 2) return;
      gainCredits(state, 'runner', 1);
      addLog(state, 'runner', 'Runner gained 1 [credit] (DreamNet).');
    },
  },
};

export const uprisingRunnerResourcesScripts: Record<string, CardScript> = {
  '26072': mysticMaemi,
  '26073': paladinPoemu,
  '26081': penumbralToolkit,
  '26082': theBack,
  '26091': cybertrooperTalut,
  '26092': pauleSCafe,
  '26094': dailyCasts,
  '26095': dreamNet,
};
