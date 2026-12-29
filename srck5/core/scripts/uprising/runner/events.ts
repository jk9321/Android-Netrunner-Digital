import { GameState } from '../../../types/state';
import { addLog } from '../../../engine/log';
import { startRun } from '../../../engine/actions/run';
import { pushRemovedFromGame, shuffleRunnerStack } from '../../../engine/signals';
import { noteTrashedFromHand, removeCard } from '../../../engine/helpers';
import { drawForEffect } from '../../../engine/cardEffects';
import { runFlagOf, setRunFlag } from '../../../engine/flags';
import { CardScript, EffectContext } from '../../types';
import { gainCredits } from '../../effects';
import { cards, cardsQuestion, choice, differentNamesQuestion, prompts } from '../../steps';
import { ids, runQuestion, runSource, title } from '../../liberation/runner/helpers';

/** The run this event started is in progress. */
const ownRun = (ctx: EffectContext) => !!ctx.state.activeRun?.runEffects.some(r => r.instanceId === ctx.card.instanceId);

// Moshing: As an additional cost to play this event, trash 3 cards from your grip. Gain 3[credit]
// and draw 3 cards.
const moshingFlow = prompts({
  cost: cards(({ state }, a) => {
    const trashed = state.runner.grip.filter(c => a.ids.includes(c.instanceId));
    for (const c of trashed) {
      removeCard(state.runner.grip, c);
      state.runner.heap.push(c);
    }
    addLog(state, 'runner', `Runner trashed ${trashed.map(title).join(', ')} from the grip (Moshing).`);
    noteTrashedFromHand(state, trashed);
    gainCredits(state, 'runner', 3);
    addLog(state, 'runner', 'Runner gained 3 [credit] (Moshing).');
    drawForEffect(state, 'runner', 3, 'Moshing');
  }),
});

const moshing: CardScript = {
  canPlay: ({ state, card }) => (state.runner.grip.filter(c => c.instanceId !== card.instanceId).length >= 3 ? null : 'Trash 3 cards from your grip to play Moshing (additional cost)'),
  onPlay: ctx => moshingFlow.cards(ctx, 'cost', cardsQuestion('runner', 'Moshing: trash 3 cards from your grip.', ids(ctx.state.runner.grip), 3, 3)),
  ...moshingFlow.script,
};

// Bravado (Run): Run a server protected by ice. When that run ends, gain 6[credit] plus 1[credit]
// for each piece of ice you passed during that run.
const bravadoKey = (id: string) => `bravado-passed:${id}`;
const icedServers = (state: GameState) => Object.values(state.corp.servers).filter(s => s.ice.length > 0).map(s => s.id);

const bravadoFlow = prompts({
  run: choice((ctx, a) => {
    if (ctx.state.corp.servers[a.optionId] && !ctx.state.activeRun) startRun(ctx.state, a.optionId, { source: runSource(ctx), eventCode: ctx.card.cardCode });
  }),
});

const bravado: CardScript = {
  canPlay: ({ state }) => (icedServers(state).length > 0 ? null : 'No server is protected by ice'),
  onPlay: ctx => void bravadoFlow.askIf(ctx, 'run', runQuestion(ctx, 'Bravado', icedServers(ctx.state))),
  triggers: {
    ice_passed: ctx => {
      const run = ctx.state.activeRun;
      if (run && ownRun(ctx)) setRunFlag(run, bravadoKey(ctx.card.instanceId), runFlagOf(run, bravadoKey(ctx.card.instanceId)) + 1);
    },
  },
  onRunEnds: ({ state, card }, run) => {
    const passed = runFlagOf(run, bravadoKey(card.instanceId));
    gainCredits(state, 'runner', 6 + passed);
    addLog(state, 'runner', `Runner gained ${6 + passed} [credit] (Bravado: 6 plus ${passed} ice passed).`);
  },
  ...bravadoFlow.script,
};

// Harmony AR Therapy: Choose up to 5 cards with different names in your heap. Shuffle those cards
// into your stack. Remove this event from the game.
const harmonyFlow = prompts({
  pick: cards(({ state, card }, a) => {
    // The prompt holds the pick to different names (differentNamesQuestion, rules 2.1.5)
    const chosen = state.runner.heap.filter(c => a.ids.includes(c.instanceId) && c !== card);
    for (const c of chosen) removeCard(state.runner.heap, c);
    state.runner.stack.push(...chosen);
    shuffleRunnerStack(state);
    addLog(state, 'runner', `Harmony AR Therapy: Runner shuffled ${chosen.length ? chosen.map(title).join(', ') : 'no cards'} into the stack.`);
    harmonyDone(state, card);
  }),
});

function harmonyDone(state: GameState, card: EffectContext['card']): void {
  if (!removeCard(state.runner.heap, card)) return;
  pushRemovedFromGame(state, 'discard', card);
  addLog(state, 'runner', 'Harmony AR Therapy was removed from the game.');
}

const harmonyARTherapy: CardScript = {
  onPlay: ctx => {
    const heap = ctx.state.runner.heap.filter(c => c !== ctx.card);
    if (heap.length === 0) return harmonyDone(ctx.state, ctx.card);
    harmonyFlow.cards(ctx, 'pick', differentNamesQuestion('runner', 'Harmony AR Therapy: choose up to 5 cards with different names in your heap to shuffle into your stack.', ids(heap), 0, Math.min(5, heap.length)));
  },
  ...harmonyFlow.script,
};

export const uprisingRunnerEventsScripts: Record<string, CardScript> = {
  '26067': moshing,
  '26074': bravado,
  '26083': harmonyARTherapy,
};
