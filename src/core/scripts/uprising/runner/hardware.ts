import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { getCardScript } from '../../index';
import { addLog } from '../../../engine/log';
import { fromSetAside, removeCard, setAside } from '../../../engine/helpers';
import { pushRemovedFromGame, shuffleRunnerStack } from '../../../engine/signals';
import { breakUpToTwoOptions, encounteredIce, markSubroutinesBroken, subroutinesCardCanBreak } from '../../../engine/ice';
import { activeIceScript } from '../../../engine/lostAbilities';
import { abilityPurpose, drawForEffect, removeFromGame, spendCredits, stealthCredits, turnFlag, TurnFlag } from '../../../engine/cardEffects';
import { trashInstalledRunnerCard } from '../../../engine/damage';
import { firstThisTurn } from '../../../engine/triggers';
import { CardScript, EffectContext } from '../../types';
import { gainCredits, installableRunnerCards, installRunnerHostChoice } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, prompts, RunnerHostData } from '../../steps';
import { hasKeyword, ids, isInstalled, title, type, yesNo } from '../../liberation/runner/helpers';

const onInstall = (fn: (ctx: EffectContext) => void) => (ctx: EffectContext, e: { card: { instanceId: string } }) => {
  if (e.card.instanceId === ctx.card.instanceId) fn(ctx);
};
const ownKey = (name: string, card: CardInstance) => `${name}:${card.instanceId}`;
const isRunEvent = (card: CardInstance) => type(card) === 'event' && hasKeyword(card, 'run');

// Devil Charm (Chip): Whenever you encounter a piece of ice, you may remove this hardware from the
// game. If you do, that ice gets −6 strength for the remainder of this run.
const devilFlow = prompts({
  use: choice<{ iceId: string }>(({ state, card }, a, d) => {
    const run = state.activeRun;
    if (a.optionId !== 'yes' || !run || !isInstalled(state, card)) return;
    removeFromGame(state, card);
    (run.iceRunStrength ??= {})[d.iceId] = (run.iceRunStrength[d.iceId] ?? 0) - 6;
    addLog(state, 'runner', 'Runner removed Devil Charm from the game: the encountered ice gets −6 strength for the remainder of this run.');
  }),
});

const devilCharm: CardScript = {
  triggers: {
    encounter_ice: (ctx, e) =>
      devilFlow.choice(ctx, 'use', choiceQuestion('runner', `Devil Charm: remove it from the game to give ${title(e.ice)} −6 strength for this run?`, yesNo('Remove Devil Charm')), { iceId: e.ice.instanceId }),
  },
  ...devilFlow.script,
};

// Gachapon (Chip): [trash]: Set aside the top 6 cards of your stack faceup. You may install 1
// program or virtual resource from among those cards, paying 2[credit] less. Shuffle 3 of the
// remaining cards into your stack, then remove the rest from the game.
type GachaponData = { setAside: string[] };
const gachaponCards = (state: GameState, d: GachaponData) => (state.setAside ?? []).filter(c => d.setAside.includes(c.instanceId));
const gachaponTargets = (state: GameState, d: GachaponData) =>
  installableRunnerCards(state, gachaponCards(state, d).filter(c => type(c) === 'program' || (type(c) === 'resource' && hasKeyword(c, 'virtual'))), 2);

const gachaponFlow = prompts({
  install: cards<GachaponData>((ctx, a, d) => {
    const card = gachaponTargets(ctx.state, d).find(c => c.instanceId === a.ids[0]);
    if (card && !gachaponFlow.installRunner(ctx, card.instanceId, 'host', 2, a.trashFirst, d) && getCardScript(card.cardCode)?.installsOnIce) return;
    gachaponRest(ctx, d);
  }),
  host: choice<RunnerHostData & GachaponData>((ctx, a, d, source) => {
    installRunnerHostChoice(ctx.state, source, a.raw);
    gachaponRest(ctx, d);
  }),
  shuffle: cards<GachaponData>((ctx, a, d) => gachaponFinish(ctx.state, d, a.ids)),
});

function gachaponRest(ctx: EffectContext, d: GachaponData): void {
  const rest = gachaponCards(ctx.state, d);
  if (rest.length <= 3) return gachaponFinish(ctx.state, d, ids(rest));
  gachaponFlow.cards(ctx, 'shuffle', cardsQuestion('runner', 'Gachapon: shuffle 3 of the remaining cards into your stack. The rest are removed from the game.', ids(rest), 3, 3), d);
}

function gachaponFinish(state: GameState, d: GachaponData, shuffled: string[]): void {
  const rest = gachaponCards(state, d);
  for (const c of rest) fromSetAside(state, c);
  const back = rest.filter(c => shuffled.includes(c.instanceId));
  const gone = rest.filter(c => !shuffled.includes(c.instanceId));
  state.runner.stack.push(...back);
  shuffleRunnerStack(state);
  if (gone.length > 0) pushRemovedFromGame(state, 'deck', ...gone);
  addLog(state, 'runner', `Gachapon: ${back.length} card(s) shuffled into the stack${gone.length ? `; ${gone.map(title).join(', ')} removed from the game` : ''}.`);
}

const gachapon: CardScript = {
  abilities: [
    {
      label: 'Set aside the top 6 cards of your stack; install 1 program or virtual resource among them, paying 2 [credit] less',
      trashSelf: true,
      canUse: ({ state }) => (state.runner.stack.length > 0 ? null : 'Your stack is empty'),
      resolve: ctx => {
        const top = ctx.state.runner.stack.splice(0, 6);
        for (const c of top) setAside(ctx.state, c, 'stack');
        addLog(ctx.state, 'runner', `Gachapon set aside ${top.map(title).join(', ')}.`);
        const d = { setAside: ids(top) };
        const targets = gachaponTargets(ctx.state, d);
        if (targets.length === 0) return gachaponRest(ctx, d);
        gachaponFlow.runnerInstall(ctx, 'install', { message: 'Gachapon: you may install 1 program or virtual resource, paying 2 [credit] less.', candidateIds: ids(targets), min: 0, max: 1 }, d);
      },
    },
  ],
  ...gachaponFlow.script,
};

// Keiko (Console - Companion): +2[mu] The first time each turn you install a companion card or
// spend credits from an installed companion card, gain 1[credit]. Limit 1 console per player.
function keikoGain(ctx: EffectContext): void {
  if (!firstThisTurn(ctx.state, ctx.card)) return;
  gainCredits(ctx.state, 'runner', 1);
  addLog(ctx.state, 'runner', 'Runner gained 1 [credit] (Keiko).');
}

const keiko: CardScript = {
  modifiers: { memory: 2 },
  firstEachTurn: {
    installed: (_state, e) => hasKeyword(e.card, 'companion'),
    credits_spent_from_card: (_state, e) => e.side === 'runner' && hasKeyword(e.card, 'companion'),
  },
  triggers: {
    installed: (ctx, e) => {
      if (hasKeyword(e.card, 'companion') && e.card.instanceId !== ctx.card.instanceId) keikoGain(ctx);
    },
    credits_spent_from_card: (ctx, e) => {
      if (e.side === 'runner' && hasKeyword(e.card, 'companion')) keikoGain(ctx);
    },
  },
};

// Boomerang: When you install this hardware, choose 1 installed piece of ice. Use this hardware
// only during encounters with that ice. [trash]: Break up to 2 subroutines. When this run ends, if
// it was successful, you may shuffle 1 copy of Boomerang from your heap into your stack.
const BOOMERANG = '26075';
const boomerangKey = (card: CardInstance) => ownKey('boomerang', card);
const allIce = (state: GameState) => Object.values(state.corp.servers).flatMap(s => s.ice);

const boomerangFlow = prompts({
  target: cards(({ state, card }, a) => {
    const ice = allIce(state).find(c => c.instanceId === a.ids[0]);
    if (!ice) return;
    card.chosenCardId = ice.instanceId;
    addLog(state, 'runner', `Boomerang: Runner chose ${ice.isRezzed ? title(ice) : 'a piece of ice'}.`);
  }),
  break: choice(({ state, card }, a) => {
    const ice = encounteredIce(state);
    if (!ice || a.optionId === 'none') return;
    const chosen = a.optionId.split(',').map(Number);
    if (activeIceScript(state, ice)?.breakRestriction?.(state, ice, card, chosen)) return;
    addLog(state, 'runner', `Runner trashed Boomerang to break ${chosen.length} subroutine(s).`);
    markSubroutinesBroken(state, chosen, card);
  }),
  again: cards(({ state }, a) => {
    const copy = state.runner.heap.find(c => c.instanceId === a.ids[0] && c.cardCode === BOOMERANG);
    if (!copy) return;
    removeCard(state.runner.heap, copy);
    state.runner.stack.push(copy);
    shuffleRunnerStack(state);
    addLog(state, 'runner', 'Runner shuffled Boomerang from the heap into the stack.');
  }),
});

const boomerang: CardScript = {
  triggers: {
    installed: onInstall(ctx => {
      // A reinstalled Boomerang is a new object: it never keeps an earlier copy's choice (rules 1.12.1)
      delete ctx.card.chosenCardId;
      const ice = allIce(ctx.state);
      if (ice.length > 0) boomerangFlow.cards(ctx, 'target', cardsQuestion('runner', 'Boomerang: choose 1 installed piece of ice. Use Boomerang only during encounters with it.', ids(ice), 1, 1));
    }),
  },
  abilities: [
    {
      label: 'Break up to 2 subroutines',
      trashSelf: true,
      canUse: ctx => {
        const encounter = ctx.state.activeRun?.encounter;
        if (!encounter || ctx.state.activeRun?.phase !== 'encounter_ice' || encounter.resolvingIndex !== null) return 'Only while encountering ice, before subroutines fire';
        if (encounteredIce(ctx.state)?.instanceId !== ctx.card.chosenCardId) return 'Only during encounters with the chosen ice';
        return subroutinesCardCanBreak(ctx.state, ctx.card).length > 0 ? null : 'No subroutine Boomerang can break';
      },
      resolve: ctx => {
        ctx.state.turnFlags[boomerangKey(ctx.card)] = 1;
        boomerangFlow.choice(ctx, 'break', choiceQuestion('runner', 'Boomerang: break which subroutines?', breakUpToTwoOptions(ctx.state, ctx.card)));
      },
    },
  ],
  heapTriggers: {
    run_ends: (ctx, e) => {
      if (!ctx.state.turnFlags[boomerangKey(ctx.card)]) return;
      delete ctx.state.turnFlags[boomerangKey(ctx.card)];
      const copies = ctx.state.runner.heap.filter(c => c.cardCode === BOOMERANG);
      if (e.successful && copies.length > 0)
        boomerangFlow.cards(ctx, 'again', cardsQuestion('runner', 'Boomerang: you may shuffle 1 copy of Boomerang from your heap into your stack.', ids(copies), 0, 1));
    },
  },
  ...boomerangFlow.script,
};

// Mu Safecracker: Spend credits only from stealth cards to use this hardware. Whenever you make a
// successful run on HQ, you may pay 1[credit] to access 1 additional card when you breach HQ.
// Whenever you make a successful run on R&D, you may pay 2[credit] to access 1 additional card when
// you breach R&D.
const muFlow = prompts({
  pay: choice<{ cost: number }>(({ state, card }, a, d) => {
    if (a.optionId !== 'yes' || !state.activeRun || stealthCredits(state, card) < d.cost) return;
    spendCredits(state, 'runner', d.cost, abilityPurpose(card, true));
    state.activeRun.extraAccesses += 1;
    addLog(state, 'runner', `Runner paid ${d.cost} [credit] from stealth cards: access 1 additional card (Mu Safecracker).`);
  }),
});

const muSafecracker: CardScript = {
  triggers: {
    successful_run: (ctx, e) => {
      const cost = e.server === 'hq' ? 1 : e.server === 'rd' ? 2 : 0;
      if (cost === 0 || stealthCredits(ctx.state, ctx.card) < cost) return;
      muFlow.choice(ctx, 'pay', choiceQuestion('runner', `Mu Safecracker: pay ${cost} [credit] from stealth cards to access 1 additional card?`, yesNo(`Pay ${cost} [credit]`)), { cost });
    },
  },
  ...muFlow.script,
};

// Prognostic Q-Loop (Chip): The first time each turn a run begins, you may look at the top 2 cards
// of your stack. Once per turn → 1[credit]: Reveal the top card of your stack. If that card is a
// program or piece of hardware, you may install it.
const qLoopFlow = prompts({
  look: choice(({ state }, a) => {
    if (a.optionId !== 'yes') return;
    const top = state.runner.stack.slice(0, 2);
    addLog(state, 'runner', `Prognostic Q-Loop: the top of the stack is ${top.map(title).join(', ') || 'empty'}.`, undefined, undefined, { from: 'corp', publicMessage: 'Runner looked at the top 2 cards of the stack (Prognostic Q-Loop).' });
  }),
  install: cards((ctx, a) => {
    const top = ctx.state.runner.stack[0];
    if (top && top.instanceId === a.ids[0]) qLoopFlow.installRunner(ctx, top.instanceId, 'host', 0, a.trashFirst);
  }),
  host: choice<RunnerHostData>((ctx, a, _d, source) => void installRunnerHostChoice(ctx.state, source, a.raw)),
});

const prognosticQLoop: CardScript = {
  firstEachTurn: { run_begins: () => true },
  triggers: {
    run_begins: ctx => {
      if (!firstThisTurn(ctx.state, ctx.card) || ctx.state.runner.stack.length === 0) return;
      qLoopFlow.choice(ctx, 'look', choiceQuestion('runner', 'Prognostic Q-Loop: look at the top 2 cards of your stack?', yesNo('Look')));
    },
  },
  abilities: [
    {
      label: 'Reveal the top card of your stack; install it if it is a program or hardware',
      credits: 1,
      oncePerTurn: true,
      canUse: ({ state }) => (state.runner.stack.length > 0 ? null : 'Your stack is empty'),
      resolve: ctx => {
        const top = ctx.state.runner.stack[0];
        if (!top) return;
        addLog(ctx.state, 'runner', `Prognostic Q-Loop revealed ${title(top)} from the top of the stack.`);
        if ((type(top) === 'program' || type(top) === 'hardware') && installableRunnerCards(ctx.state, [top]).length > 0)
          qLoopFlow.runnerInstall(ctx, 'install', { message: `Prognostic Q-Loop: you may install ${title(top)}.`, candidateIds: [top.instanceId], min: 0, max: 1 });
      },
    },
  ],
  ...qLoopFlow.script,
};

// Swift (Console - Vehicle): +1[mu] The first time each turn you play a run event, gain [click].
// Limit 1 console per player.
const swift: CardScript = {
  modifiers: { memory: 1 },
  firstEachTurn: { event_played: (_state, e) => isRunEvent(e.card) },
  triggers: {
    event_played: ({ state, card }, e) => {
      if (!isRunEvent(e.card) || !firstThisTurn(state, card)) return;
      state.runner.clicks += 1;
      addLog(state, 'runner', 'Runner gained [click] (Swift).');
    },
  },
};

// Aniccam (Console): +1[mu] The first time each turn an event is trashed (from any location), draw
// 1 card. Limit 1 console per player.
function aniccamDraw(ctx: EffectContext, trashed: CardInstance[]): void {
  if (!trashed.some(c => type(c) === 'event') || !firstThisTurn(ctx.state, ctx.card)) return;
  drawForEffect(ctx.state, 'runner', 1, 'Aniccam');
}

const aniccam: CardScript = {
  modifiers: { memory: 1 },
  firstEachTurn: {
    event_trashed: () => true,
    runner_card_trashed: (_state, e) => type(e.card) === 'event',
    discarded_to_hand_size: (_state, e) => e.cards.some(c => type(c) === 'event'),
  },
  triggers: {
    // A played event is trashed after its play abilities resolve, a run event after its run (rules 8.6.5, 8.6.7g)
    event_trashed: (ctx, e) => aniccamDraw(ctx, [e.card]),
    runner_card_trashed: (ctx, e) => aniccamDraw(ctx, [e.card]),
    discarded_to_hand_size: (ctx, e) => {
      if (e.side === 'runner') aniccamDraw(ctx, e.cards);
    },
  },
};

// Simulchip (Chip): As an additional cost to use this hardware, trash 1 installed program. Ignore
// this cost if an installed program has already been trashed this turn. [trash]: Install 1 program
// from your heap, paying 3[credit] less.
const simulchipTargets = (state: GameState) => installableRunnerCards(state, state.runner.heap.filter(c => type(c) === 'program'), 3);
const costPaid = (state: GameState) => turnFlag(state, TurnFlag.programsTrashed) > 0;

const simulchipFlow = prompts({
  cost: cards((ctx, a) => {
    const program = ctx.state.runner.rig.programs.find(c => c.instanceId === a.ids[0]);
    if (!program) return;
    trashInstalledRunnerCard(ctx.state, program);
    addLog(ctx.state, 'runner', `Runner trashed ${title(program)} (Simulchip's additional cost).`);
    simulchipInstall(ctx);
  }),
  install: cards((ctx, a) => {
    const card = simulchipTargets(ctx.state).find(c => c.instanceId === a.ids[0]);
    if (card) simulchipFlow.installRunner(ctx, card.instanceId, 'host', 3, a.trashFirst);
  }),
  host: choice<RunnerHostData>((ctx, a, _d, source) => void installRunnerHostChoice(ctx.state, source, a.raw)),
});

function simulchipInstall(ctx: EffectContext): void {
  const targets = simulchipTargets(ctx.state);
  if (targets.length > 0) simulchipFlow.runnerInstall(ctx, 'install', { message: 'Simulchip: install 1 program from your heap, paying 3 [credit] less.', candidateIds: ids(targets), min: 1, max: 1 });
}

const simulchip: CardScript = {
  abilities: [
    {
      label: 'Install 1 program from your heap, paying 3 [credit] less',
      trashSelf: true,
      canUse: ({ state }) => {
        if (state.runner.heap.every(c => type(c) !== 'program')) return 'No program in your heap';
        return costPaid(state) || state.runner.rig.programs.length > 0 ? null : 'Trash 1 installed program to use Simulchip (additional cost)';
      },
      resolve: ctx => {
        if (costPaid(ctx.state)) return simulchipInstall(ctx);
        simulchipFlow.cards(ctx, 'cost', cardsQuestion('runner', 'Simulchip: trash 1 installed program (additional cost).', ids(ctx.state.runner.rig.programs), 1, 1));
      },
    },
  ],
  ...simulchipFlow.script,
};

// Buffer Drive: The first time each turn 1 or more cards are trashed from your grip or stack, you
// may add 1 of those cards to the bottom of your stack. Remove this hardware from the game: Add 1
// card from your heap to the top of your stack.
const bufferFlow = prompts({
  bottom: cards(({ state }, a) => {
    const card = state.runner.heap.find(c => c.instanceId === a.ids[0]);
    if (!card) return;
    removeCard(state.runner.heap, card);
    state.runner.stack.push(card);
    addLog(state, 'runner', `Buffer Drive: Runner added ${title(card)} to the bottom of the stack.`);
  }),
  top: cards(({ state }, a) => {
    const card = state.runner.heap.find(c => c.instanceId === a.ids[0]);
    if (!card) return;
    removeCard(state.runner.heap, card);
    state.runner.stack.unshift(card);
    addLog(state, 'runner', `Buffer Drive: Runner added ${title(card)} to the top of the stack.`);
  }),
});

function bufferTrashed(ctx: EffectContext, trashed: CardInstance[]): void {
  const inHeap = trashed.filter(c => ctx.state.runner.heap.includes(c));
  if (inHeap.length === 0 || !firstThisTurn(ctx.state, ctx.card)) return;
  bufferFlow.cards(ctx, 'bottom', cardsQuestion('runner', 'Buffer Drive: you may add 1 of the trashed cards to the bottom of your stack.', ids(inHeap), 0, 1));
}

const bufferDrive: CardScript = {
  firstEachTurn: {
    runner_card_trashed: (_state, e) => !!e.fromGrip,
    discarded_to_hand_size: (_state, e) => e.side === 'runner',
  },
  triggers: {
    runner_card_trashed: (ctx, e) => {
      if (e.fromGrip) bufferTrashed(ctx, [e.card]);
    },
    discarded_to_hand_size: (ctx, e) => {
      if (e.side === 'runner') bufferTrashed(ctx, e.cards);
    },
  },
  abilities: [
    {
      label: 'Add 1 card from your heap to the top of your stack',
      removeSelfFromGame: true,
      canUse: ({ state }) => (state.runner.heap.length > 0 ? null : 'Your heap is empty'),
      resolve: ctx => bufferFlow.cards(ctx, 'top', cardsQuestion('runner', 'Buffer Drive: add 1 card from your heap to the top of your stack.', ids(ctx.state.runner.heap), 1, 1)),
    },
  ],
  ...bufferFlow.script,
};

export const uprisingRunnerHardwareScripts: Record<string, CardScript> = {
  '26068': devilCharm,
  '26069': gachapon,
  '26070': keiko,
  '26075': boomerang,
  '26076': muSafecracker,
  '26077': prognosticQLoop,
  '26078': swift,
  '26084': aniccam,
  '26085': simulchip,
  '26093': bufferDrive,
};
