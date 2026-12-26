import { addLog } from '../../../engine/log';
import { jackOutByEffect, runEndedByCorp } from '../../../engine/runEnd';
import { firstThisTurn } from '../../../engine/triggers';
import { removeFromGame, removeTags } from '../../../engine/cardEffects';
import { CardScript, EffectContext } from '../../types';
import { gainCredits, installableRunnerCards } from '../../effects';
import { cards, choice, choiceQuestion, prompts } from '../../steps';
import { runnerTurn, type, yesNo } from '../../liberation/runner/helpers';
import { drawForEffect } from '../../../engine/cardEffects';

// Demolisher (Console): +1[mu] The trash cost of each Corp card is lowered by 1[credit]. The first
// time each turn you trash a Corp card, gain 1[credit]. Limit 1 console per player.
const demolisher: CardScript = {
  modifiers: { memory: 1, trashCost: () => -1 },
  firstEachTurn: { runner_trashed_corp_card: () => true },
  triggers: {
    runner_trashed_corp_card: ({ state, card }) => {
      if (!firstThisTurn(state, card)) return;
      gainCredits(state, 'runner', 1);
      addLog(state, 'runner', 'Runner gained 1 [credit] (Demolisher).');
    },
  },
};

// Flip Switch: Use this hardware only during your turn. [trash]: Jack out. [trash]: Remove 1 tag.
// [interrupt] → [trash]: Reduce the base trace strength of a trace to 0.
const onlyYourTurn = ({ state }: EffectContext) => (runnerTurn(state) ? null : 'Use Flip Switch only during your turn');
const flipSwitch: CardScript = {
  reducesTraceBase: true,
  abilities: [
    {
      label: 'Jack out',
      trashSelf: true,
      canUse: ctx => onlyYourTurn(ctx) ?? (ctx.state.activeRun && !ctx.state.activeRun.accessOnly ? null : 'Only during a run'),
      resolve: ({ state }) => jackOutByEffect(state, 'Flip Switch'),
    },
    {
      label: 'Remove 1 tag',
      trashSelf: true,
      canUse: ctx => onlyYourTurn(ctx) ?? (ctx.state.runner.tags > 0 ? null : 'You have no tags'),
      resolve: ({ state }) => {
        removeTags(state, 1);
        addLog(state, 'runner', 'Runner removed 1 tag (Flip Switch).');
      },
    },
  ],
};

// Lucky Charm (Chip): [interrupt] → Remove this hardware from the game: Prevent a Corp card ability
// from ending the run. Use this ability only if you made a successful run on HQ this turn.
const luckyFlow = prompts({
  'prevent-end-run': choice(({ state, card }, a) => {
    if (a.optionId !== 'yes') return runEndedByCorp(state);
    removeFromGame(state, card);
    addLog(state, 'runner', 'Runner removed Lucky Charm from the game to prevent the run from ending.');
  }),
});
const luckyCharm: CardScript = {
  preventsEndRun: state => state.runsThisTurn.some(r => r.server === 'hq' && r.successful),
  ...luckyFlow.script,
};

// Masterwork (v37) (Console): +1[mu] The first time each turn you install a piece of hardware, draw
// 1 card. Whenever a run begins, you may install 1 piece of hardware from your grip, paying
// 1[credit] more. Limit 1 console per player.
const masterworkHardware = (ctx: EffectContext) => installableRunnerCards(ctx.state, ctx.state.runner.grip.filter(c => type(c) === 'hardware'), -1);
const masterworkFlow = prompts({
  install: cards((ctx, a) => {
    const card = masterworkHardware(ctx).find(c => c.instanceId === a.ids[0]);
    if (card) masterworkFlow.installRunnerNoHost(ctx, card.instanceId, -1, a.trashFirst);
  }),
});
const masterworkV37: CardScript = {
  modifiers: { memory: 1 },
  firstEachTurn: { installed: (_state, e) => type(e.card) === 'hardware' },
  triggers: {
    installed: (ctx, e) => {
      if (type(e.card) !== 'hardware' || !firstThisTurn(ctx.state, ctx.card)) return;
      drawForEffect(ctx.state, 'runner', 1, 'Masterwork (v37)');
    },
    run_begins: ctx => {
      const hw = masterworkHardware(ctx);
      if (hw.length > 0) masterworkFlow.runnerInstall(ctx, 'install', { message: 'Masterwork (v37): you may install 1 piece of hardware from your grip, paying 1 [credit] more.', candidateIds: hw.map(c => c.instanceId), min: 0, max: 1 });
    },
  },
  ...masterworkFlow.script,
};

// Supercorridor (Console): +2[mu] You get +1 maximum hand size. When your turn ends, if you and the
// Corp have the same number of credits, you may gain 2[credit]. Limit 1 console per player.
const supercorridorFlow = prompts({
  gain: choice(({ state }, a) => {
    if (a.optionId !== 'yes') return;
    gainCredits(state, 'runner', 2);
    addLog(state, 'runner', 'Runner gained 2 [credit] (Supercorridor).');
  }),
});
const supercorridor: CardScript = {
  modifiers: { memory: 2, handSize: 1 },
  triggers: {
    discard_phase_ends: (ctx, e) => {
      if (e.side !== 'runner' || ctx.state.runner.credits !== ctx.state.corp.credits) return;
      supercorridorFlow.choice(ctx, 'gain', choiceQuestion('runner', 'Supercorridor: you and the Corp have the same number of credits. Gain 2 [credit]?', yesNo('Gain 2 [credit]')));
    },
  },
  ...supercorridorFlow.script,
};


export const downfallRunnerHardwareScripts: Record<string, CardScript> = {
  '26002': demolisher,
  '26013': flipSwitch,
  '26014': luckyCharm,
  '26015': masterworkV37,
  '26023': supercorridor,
};
