import { shuffleRunnerStack, signalReveal } from '../../../engine/signals';
import { GameState } from '../../../types/state';
import { cardDef } from '../../../cards';
import { addLog } from '../../../engine/log';
import { removeCard } from '../../../engine/helpers';
import { startRun } from '../../../engine/actions/run';
import { dealDamage } from '../../../engine/damage';
import { drawForEffect, turnFlag, TurnFlag } from '../../../engine/cardEffects';
import { RunFlag, runFlagOf } from '../../../engine/flags';
import { CardScript, EffectContext } from '../../types';
import { gainCredits, installableRunnerCards, installRunnerHostChoice } from '../../effects';
import { cards, cardsQuestion, choice, prompts, RunnerHostData } from '../../steps';
import { allServers, ids, place, runQuestion, runSource, title, type } from '../../liberation/runner/helpers';
import { installedCorpCards, returnInstalledToHQ } from '../../liberation/corp/helpers';

/** "Run any server": the run question's answer starts that run, with this event's "if successful" and run-end effects. */
const runAnswer = (ctx: EffectContext, serverId: string, creditHosts?: string[]) => {
  if (serverId === 'no' || ctx.state.activeRun) return;
  startRun(ctx.state, serverId, { source: runSource(ctx), eventCode: ctx.card.cardCode, ...(creditHosts ? { creditHosts } : {}) });
};

// Finality (Run): As an additional cost to play this event, suffer 1 core damage. Run R&D. If
// successful, access 3 additional cards when you breach R&D.
const finality: CardScript = {
  onPlay: ctx => {
    const { state } = ctx;
    // Paying a cost cannot be modified by optional interrupts such as damage prevention (rules 1.16.1a)
    dealDamage(state, 'core', 1, false, { preventionAsked: true });
    if (state.winner) return;
    startRun(state, 'rd', { source: runSource(ctx), eventCode: ctx.card.cardCode });
  },
  onRunSuccessful: ({ state }) => {
    if (state.activeRun) state.activeRun.extraAccesses += 3;
  },
};

// Katorga Breakout (Run): Run any server. If successful, add 1 card from your heap to your grip.
const katorgaFlow = prompts({
  run: choice((ctx, a) => runAnswer(ctx, a.optionId)),
  heap: cards(({ state }, a) => {
    const card = state.runner.heap.find(c => c.instanceId === a.ids[0]);
    if (!card) return;
    removeCard(state.runner.heap, card);
    state.runner.grip.push(card);
    addLog(state, 'runner', `Runner added ${title(card)} from their heap to their grip (Katorga Breakout).`, card.cardCode);
  }),
});

const katorgaBreakout: CardScript = {
  onPlay: ctx => void katorgaFlow.askIf(ctx, 'run', runQuestion(ctx, 'Katorga Breakout', allServers(ctx.state))),
  onRunSuccessful: ctx => {
    // The heap is public, so there is nothing to hide when it is empty
    const heap = ctx.state.runner.heap.filter(c => c.instanceId !== ctx.card.instanceId);
    if (heap.length > 0) katorgaFlow.cards(ctx, 'heap', cardsQuestion('runner', 'Katorga Breakout: add 1 card from your heap to your grip.', ids(heap), 1, 1));
  },
  ...katorgaFlow.script,
};

// Raindrops Cut Stone (Run): Run any server. Whenever a subroutine resolves during that run
// (including a subroutine that ends the run), place 1 power counter on this event. When that run
// ends, draw 1 card for each hosted power counter and gain 3[credit].
// The engine counts the subroutines that resolve during the run (RunFlag.subroutineResolved, which also counts
// replaced and out-of-encounter resolutions); that count stands in for the hosted counters when the run ends.
const raindropsFlow = prompts({ run: choice((ctx, a) => runAnswer(ctx, a.optionId)) });

const raindropsCutStone: CardScript = {
  onPlay: ctx => void raindropsFlow.askIf(ctx, 'run', runQuestion(ctx, 'Raindrops Cut Stone', allServers(ctx.state))),
  onRunEnds: ({ state }, run) => {
    const n = runFlagOf(run, RunFlag.subroutineResolved);
    if (n > 0) drawForEffect(state, 'runner', n, 'Raindrops Cut Stone');
    gainCredits(state, 'runner', 3);
    addLog(state, 'runner', `Runner gained 3 [credit] (Raindrops Cut Stone, ${n} subroutine(s) resolved during the run).`);
  },
  liveValue: (state: GameState) => `${state.activeRun ? runFlagOf(state.activeRun, RunFlag.subroutineResolved) : 0} subroutine(s) resolved this run`,
  ...raindropsFlow.script,
};

// Concerto (Run): Reveal the top card of your stack and place credits equal to its printed play or
// install cost on this event. Add the revealed card to your grip. Run any server. You can spend
// hosted credits during that run.
const concertoFlow = prompts({ run: choice((ctx, a) => runAnswer(ctx, a.optionId, [ctx.card.instanceId])) });

const concerto: CardScript = {
  paysDuringRuns: true,
  onPlay: ctx => {
    const { state, card } = ctx;
    const top = state.runner.stack.shift();
    if (top) {
      const cost = cardDef(top).cost ?? 0;
      if (cost > 0) place(card, 'credit', cost);
      state.runner.grip.push(top);
      addLog(state, 'runner', `Runner revealed ${title(top)} from the top of their stack, placed ${cost} [credit] on Concerto and added it to their grip.`, top.cardCode);
      signalReveal(state, 'runner', [top]);
    }
    concertoFlow.askIf(ctx, 'run', runQuestion(ctx, 'Concerto', allServers(state)));
  },
  ...concertoFlow.script,
};

// Reprise (Run): Play only if you stole an agenda this turn. Add 1 installed Corp card to HQ. You
// may run any server.
const repriseFlow = prompts({
  bounce: cards((ctx, a) => {
    const { state } = ctx;
    const card = installedCorpCards(state).find(c => c.instanceId === a.ids[0]);
    const name = card?.isRezzed ? title(card) : 'an unrezzed card';
    if (card && returnInstalledToHQ(state, card)) addLog(state, 'runner', `Runner added ${name} to HQ (Reprise).`);
    repriseAskRun(ctx);
  }),
  run: choice((ctx, a) => runAnswer(ctx, a.optionId)),
});

/** "You may run any server" (rules 9.6.9: optional, 'no' declines). */
const repriseAskRun = (ctx: EffectContext) => void repriseFlow.askIf(ctx, 'run', runQuestion(ctx, 'Reprise (you may run any server)', allServers(ctx.state), true));

const reprise: CardScript = {
  canPlay: ({ state }) => (turnFlag(state, TurnFlag.agendasStolen) > 0 ? null : 'Play only if you stole an agenda this turn'),
  onPlay: ctx => {
    const installed = installedCorpCards(ctx.state);
    if (installed.length === 0) return repriseAskRun(ctx);
    repriseFlow.cards(ctx, 'bounce', cardsQuestion('runner', 'Reprise: add 1 installed Corp card to HQ.', ids(installed), 1, 1));
  },
  ...repriseFlow.script,
};

// Spark of Inspiration (Mod): Set aside cards from the top of your stack faceup until you set aside
// a program. You may install that program, paying 10[credit] less. Shuffle the set-aside cards into
// your stack.
// The set-aside cards stay at the top of the stack until the shuffle (nothing can reach them in between).
const sparkFlow = prompts({
  install: cards((ctx, a) => {
    if (a.ids.length > 0) sparkFlow.installRunner(ctx, a.ids[0], 'host', 10, a.trashFirst);
    shuffleRunnerStack(ctx.state);
  }),
  host: choice<RunnerHostData>((ctx, a, _d, source) => void installRunnerHostChoice(ctx.state, source, a.raw)),
});

const sparkOfInspiration: CardScript = {
  onPlay: ctx => {
    const { state } = ctx;
    const at = state.runner.stack.findIndex(c => type(c) === 'program');
    const setAside = at < 0 ? [...state.runner.stack] : state.runner.stack.slice(0, at + 1);
    addLog(state, 'runner', `Runner set aside ${setAside.map(title).join(', ') || 'nothing'} (Spark of Inspiration).`);
    const program = at < 0 ? undefined : state.runner.stack[at];
    const options = program ? installableRunnerCards(state, [program], 10) : [];
    if (options.length === 0) return void shuffleRunnerStack(state);
    sparkFlow.runnerInstall(ctx, 'install', { message: `Spark of Inspiration: you may install ${title(program!)}, paying 10 [credit] less.`, candidateIds: ids(options), min: 0, max: 1 });
  },
  ...sparkFlow.script,
};

export const parhelionRunnerEventsScripts: Record<string, CardScript> = {
  '33066': finality,
  '33067': katorgaBreakout,
  '33068': raindropsCutStone,
  '33075': concerto,
  '33076': reprise,
  '33084': sparkOfInspiration,
};
