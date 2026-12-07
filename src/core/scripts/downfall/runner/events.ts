import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { cardDef } from '../../../cards';
import { addLog } from '../../../engine/log';
import { startRun } from '../../../engine/actions/run';
import { replaceBreach, shuffleRunnerStack } from '../../../engine/signals';
import { runnerSeesRd, shuffleRD } from '../../../engine/rdKnowledge';
import { bypassIce } from '../../../engine/ice';
import { installedRunnerCards, trashInstalledRunnerCard, uninstallRunnerCard } from '../../../engine/damage';
import { IDENTITIES_BLANK_RESOLVING, RunFlag, runFlag, setRunFlag } from '../../../engine/flags';
import { drawForEffect, turnFlag, TurnFlag } from '../../../engine/cardEffects';
import { CardScript, EffectContext } from '../../types';
import { gainCredits, installableRunnerCards, installRunnerHostChoice } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, prompts, RunnerHostData } from '../../steps';
import { allServers, ids, runQuestion, runSource, title, type, yesNo } from '../../liberation/runner/helpers';

/** "Run any server": the run question's answer starts that run, with this event's run effects. */
const runAnswer = (ctx: EffectContext, serverId: string, ignoreAdditionalCosts = false) => {
  if (serverId === 'no' || ctx.state.activeRun || !ctx.state.corp.servers[serverId]) return;
  startRun(ctx.state, serverId, { source: runSource(ctx), eventCode: ctx.card.cardCode, ignoreAdditionalCosts });
};

// Isolation: As an additional cost to play this event, trash 1 installed resource. Gain 7[credit].
const isolationFlow = prompts({
  cost: cards(({ state }, a) => {
    const resource = state.runner.rig.resources.find(c => c.instanceId === a.ids[0]);
    if (!resource) return;
    trashInstalledRunnerCard(state, resource);
    gainCredits(state, 'runner', 7);
    addLog(state, 'runner', `Runner trashed ${title(resource)} and gained 7 [credit] (Isolation).`);
  }),
});
const isolation: CardScript = {
  canPlay: ({ state }) => (state.runner.rig.resources.length > 0 ? null : 'Trash 1 installed resource to play Isolation (additional cost): you have none'),
  onPlay: ctx => isolationFlow.cards(ctx, 'cost', cardsQuestion('runner', 'Isolation: trash 1 installed resource.', ids(ctx.state.runner.rig.resources), 1, 1)),
  ...isolationFlow.script,
};

// Always Have a Backup Plan (Run): Run any server. When that run ends, if it was unsuccessful, you
// may run the attacked server again, ignoring any additional costs to run. During the second run,
// whenever you encounter the last piece of ice you encountered during the first run, bypass it.
/** Turn flag naming the last piece of ice encountered during this event's first run. */
const backupKey = (event: CardInstance) => `backup-plan:${event.instanceId}:`;
const backupFlow = prompts({
  run: choice((ctx, a) => runAnswer(ctx, a.optionId)),
  again: choice<{ server: string }>((ctx, a, data) => {
    if (a.optionId !== 'yes') return;
    runAnswer(ctx, data.server, true);
    if (ctx.state.activeRun) setRunFlag(ctx.state.activeRun, RunFlag.backupPlanSecond);
  }),
});
const backupIce = (state: GameState, event: CardInstance) => Object.keys(state.turnFlags).find(k => k.startsWith(backupKey(event)))?.slice(backupKey(event).length);

const alwaysHaveABackupPlan: CardScript = {
  onPlay: ctx => void backupFlow.askIf(ctx, 'run', runQuestion(ctx, 'Always Have a Backup Plan', allServers(ctx.state))),
  triggers: {
    encounter_ice: ({ state, card }, e) => {
      if (runFlag(state, RunFlag.backupPlanSecond)) {
        if (backupIce(state, card) === e.ice.instanceId) bypassIce(state);
        return;
      }
      for (const k of Object.keys(state.turnFlags)) if (k.startsWith(backupKey(card))) delete state.turnFlags[k];
      state.turnFlags[backupKey(card) + e.ice.instanceId] = 1;
    },
  },
  onRunEnds: (ctx, run) => {
    if (run.isSuccessful || runFlag({ ...ctx.state, activeRun: run }, RunFlag.backupPlanSecond) || !ctx.state.corp.servers[run.server]) return;
    backupFlow.choice(ctx, 'again', choiceQuestion('runner', `Always Have a Backup Plan: run ${ctx.state.corp.servers[run.server].name} again, ignoring additional costs?`, yesNo('Run again')), { server: run.server });
  },
  ...backupFlow.script,
};

// Blueberry!™ Diesel: Look at the top 2 cards of your stack. You may add 1 of those cards to the
// bottom of your stack. Draw 2 cards.
const blueberryFlow = prompts({
  bottom: cards(({ state }, a) => {
    const card = state.runner.stack.slice(0, 2).find(c => c.instanceId === a.ids[0]);
    if (card) {
      state.runner.stack.splice(state.runner.stack.indexOf(card), 1);
      state.runner.stack.push(card);
      addLog(state, 'runner', 'Runner added 1 card to the bottom of the stack (Blueberry!™ Diesel).');
    }
    drawForEffect(state, 'runner', 2, 'Blueberry!™ Diesel');
  }),
});
const blueberryDiesel: CardScript = {
  onPlay: ctx => {
    const top = ctx.state.runner.stack.slice(0, 2);
    if (top.length === 0) return drawForEffect(ctx.state, 'runner', 2, 'Blueberry!™ Diesel');
    blueberryFlow.cards(ctx, 'bottom', cardsQuestion('runner', 'Blueberry!™ Diesel: you may add 1 of these cards to the bottom of your stack.', ids(top), 0, 1));
  },
  ...blueberryFlow.script,
};

// In the Groove (Priority): Play only as your first [click]. For the remainder of this turn,
// whenever you install a card with a printed install cost of 1[credit] or greater, draw 1 card or
// gain 1[credit].
const grooveKey = (event: CardInstance) => `in-the-groove:${event.instanceId}`;
const grooveFlow = prompts({
  reward: choice(({ state }, a) => {
    if (a.optionId === 'draw') return drawForEffect(state, 'runner', 1, 'In the Groove');
    gainCredits(state, 'runner', 1);
    addLog(state, 'runner', 'Runner gained 1 [credit] (In the Groove).');
  }),
});
const inTheGroove: CardScript = {
  canPlay: ({ state }) => (turnFlag(state, TurnFlag.actionsFinished) === 0 && state.activePlayer === 'runner' ? null : 'Play In the Groove only as your first [click]'),
  onPlay: ({ state, card }) => {
    state.turnFlags[grooveKey(card)] = 1;
  },
  heapTriggers: {
    installed: (ctx, e) => {
      if (!ctx.state.turnFlags[grooveKey(ctx.card)] || cardDef(e.card).side_code !== 'runner' || (cardDef(e.card).cost ?? 0) < 1) return;
      grooveFlow.choice(ctx, 'reward', choiceQuestion('runner', 'In the Groove: draw 1 card or gain 1 [credit]?', [
        { id: 'draw', label: 'Draw 1 card' },
        { id: 'credit', label: 'Gain 1 [credit]' },
      ]));
    },
  },
  ...grooveFlow.script,
};

// Khusyuk (Run): Run R&D. If successful, instead of breaching R&D, choose an install cost greater
// than 0[credit]. The Corp sets aside the top X cards of R&D faceup, where X is equal to the number
// of your installed cards with that printed install cost, up to 6. Access 1 of the set-aside cards.
// The Corp shuffles the set-aside cards into R&D.
// The set-aside cards stay on top of R&D, faceup to both players, while 1 is accessed; R&D is shuffled as the run ends.
const printedCostCount = (state: GameState, cost: number) => Math.min(6, installedRunnerCards(state).filter(c => (cardDef(c).cost ?? 0) === cost).length);
const khusyukFlow = prompts({
  cost: choice((ctx, a) => {
    const { state } = ctx;
    const x = printedCostCount(state, Number(a.optionId));
    const top = state.corp.rd.slice(0, x);
    addLog(state, 'runner', `Khusyuk: Runner chose install cost ${a.optionId}.`);
    if (top.length === 0 || !state.activeRun) return;
    for (const c of top) runnerSeesRd(state, c);
    setRunFlag(state.activeRun, RunFlag.shuffleRdAtRunEnd);
    addLog(state, 'corp', `Khusyuk: the Corp set aside ${top.map(title).join(', ')} faceup.`);
    khusyukFlow.cards(ctx, 'access', cardsQuestion('runner', 'Khusyuk: access 1 of the set-aside cards.', ids(top), 1, 1));
  }),
  access: cards(({ state }, a) => {
    const run = state.activeRun;
    if (!run || !a.ids[0]) return;
    run.breached = true;
    run.accessQueue.push(a.ids[0]);
  }),
});
const khusyuk: CardScript = {
  onPlay: ctx => {
    startRun(ctx.state, 'rd', { source: runSource(ctx), eventCode: ctx.card.cardCode });
    replaceBreach(ctx.state, 'none');
  },
  onRunSuccessful: ctx => {
    const costs = [...new Set(installedRunnerCards(ctx.state).map(c => cardDef(c).cost ?? 0).filter(n => n > 0))].sort((a, b) => a - b);
    const options = costs.map(n => ({ id: String(n), label: `${n} [credit] (X = ${printedCostCount(ctx.state, n)})` }));
    khusyukFlow.choice(ctx, 'cost', choiceQuestion('runner', 'Khusyuk: choose an install cost greater than 0.', options.length > 0 ? options : [{ id: '1', label: '1 [credit] (X = 0)' }]));
  },
  onRunEnds: ({ state }, run) => {
    if (runFlag({ ...state, activeRun: run }, RunFlag.shuffleRdAtRunEnd)) shuffleRD(state);
  },
  ...khusyukFlow.script,
};

// Spec Work (Job): As an additional cost to play this event, trash 1 installed program. Gain
// 4[credit] and draw 2 cards.
const specFlow = prompts({
  cost: cards(({ state }, a) => {
    const program = state.runner.rig.programs.find(c => c.instanceId === a.ids[0]);
    if (!program) return;
    trashInstalledRunnerCard(state, program);
    gainCredits(state, 'runner', 4);
    addLog(state, 'runner', `Runner trashed ${title(program)} and gained 4 [credit] (Spec Work).`);
    drawForEffect(state, 'runner', 2, 'Spec Work');
  }),
});
const specWork: CardScript = {
  canPlay: ({ state }) => (state.runner.rig.programs.length > 0 ? null : 'Trash 1 installed program to play Spec Work (additional cost): you have none'),
  onPlay: ctx => specFlow.cards(ctx, 'cost', cardsQuestion('runner', 'Spec Work: trash 1 installed program.', ids(ctx.state.runner.rig.programs), 1, 1)),
  ...specFlow.script,
};

// Direct Access (Run): While you are resolving this event, each playerʼs identity loses all
// abilities. Run any server. When that run ends, you may shuffle this event into your stack.
const directFlow = prompts({
  run: choice((ctx, a) => {
    const { state } = ctx;
    // The identities are blank from the run's initiation (its costs and run-begin abilities, rules 8.6.5) and the
    // run carries it on; set here, not at play, so the server choice stays cancellable
    state.turnFlags[IDENTITIES_BLANK_RESOLVING] = 1;
    try {
      if (a.optionId !== 'no' && !state.activeRun && state.corp.servers[a.optionId])
        startRun(state, a.optionId, { source: runSource(ctx), eventCode: ctx.card.cardCode, identitiesLoseAbilities: true });
    } finally {
      delete state.turnFlags[IDENTITIES_BLANK_RESOLVING];
    }
  }),
  shuffle: choice(({ state, card }, a) => {
    if (a.optionId !== 'yes' || !state.runner.heap.includes(card)) return;
    state.runner.heap.splice(state.runner.heap.indexOf(card), 1);
    state.runner.stack.push(card);
    shuffleRunnerStack(state);
    addLog(state, 'runner', 'Runner shuffled Direct Access into the stack.');
  }),
});
const directAccess: CardScript = {
  onPlay: ctx => void directFlow.askIf(ctx, 'run', runQuestion(ctx, 'Direct Access', allServers(ctx.state))),
  onRunEnds: ctx => {
    if (ctx.state.runner.heap.includes(ctx.card)) directFlow.choice(ctx, 'shuffle', choiceQuestion('runner', 'Direct Access: shuffle it into your stack?', yesNo('Shuffle it into the stack')));
  },
  ...directFlow.script,
};

// Rejig (Mod): As an additional cost to play this event, add 1 installed program or piece of
// hardware to your grip. Install 1 program or piece of hardware from your grip, paying X[credit]
// less. X is equal to the printed install cost of the card you added to your grip.
const rejigReturnable = (state: GameState) => installedRunnerCards(state).filter(c => type(c) === 'program' || type(c) === 'hardware');
const rejigTargets = (state: GameState, x: number) => installableRunnerCards(state, state.runner.grip.filter(c => type(c) === 'program' || type(c) === 'hardware'), x);
const rejigFlow = prompts({
  cost: cards((ctx, a) => {
    const card = rejigReturnable(ctx.state).find(c => c.instanceId === a.ids[0]);
    if (!card) return;
    uninstallRunnerCard(ctx.state, card, 'grip');
    const x = cardDef(card).cost ?? 0;
    addLog(ctx.state, 'runner', `Runner added ${title(card)} to the grip (Rejig).`);
    const targets = rejigTargets(ctx.state, x);
    if (targets.length > 0)
      rejigFlow.runnerInstall(ctx, 'install', { message: `Rejig: install 1 program or piece of hardware from your grip, paying ${x} [credit] less.`, candidateIds: ids(targets), min: 1, max: 1 }, { x });
  }),
  install: cards<{ x: number }>((ctx, a, data) => {
    if (a.ids[0]) rejigFlow.installRunner(ctx, a.ids[0], 'host', data.x, a.trashFirst);
  }),
  host: choice<RunnerHostData>((ctx, a, _data, source) => void installRunnerHostChoice(ctx.state, source, a.raw)),
});
const rejig: CardScript = {
  canPlay: ({ state }) => (rejigReturnable(state).length > 0 ? null : 'Add 1 installed program or piece of hardware to your grip to play Rejig (additional cost): you have none'),
  onPlay: ctx => rejigFlow.cards(ctx, 'cost', cardsQuestion('runner', 'Rejig: add 1 installed program or piece of hardware to your grip.', ids(rejigReturnable(ctx.state)), 1, 1)),
  ...rejigFlow.script,
};

export const downfallRunnerEventsScripts: Record<string, CardScript> = {
  '26001': isolation,
  '26011': alwaysHaveABackupPlan,
  '26012': blueberryDiesel,
  '26020': inTheGroove,
  '26021': khusyuk,
  '26022': specWork,
  '26028': directAccess,
  '26029': rejig,
};
